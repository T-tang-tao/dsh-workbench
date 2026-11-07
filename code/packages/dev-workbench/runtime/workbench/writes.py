"""写协议（P0）：原子写台账、revision CAS、幂等重放与 journal。

对外 API（契约 §2.2）：
- :func:`journal_path`
- :func:`write_ledger`
- :func:`patch_entity`
- :func:`preview_patch`
- :func:`validate_entity`
- :func:`create_requirement`
- :func:`update_requirement`
- :func:`write_lock`（供 feedback/proposals/defects 复用同一把项目级写锁）

设计要点：
- 所有「读 → CAS → dump → 原子写 → 自检 → journal」都在项目级写锁内完成，
  锁文件是 ``<project>/.index/write.lock``（跨进程排他，进程内可重入）。
- 写后回读必须与写前数据 ``==``；不等则用备份文本恢复并抛 ``VALIDATION``。
- journal 每行一条 JSON，额外携带 ``result`` 以便同 ``idempotencyKey`` 重放时
  返回第一次的结果而不重复写盘。
"""
from __future__ import annotations

import copy
import hashlib
import json
import os
import threading
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable

import yaml

from .io import WriteError, atomic_write_text, dump_yaml, load_data, utc_now

WRITE_OPERATIONS = (
    "requirement-create",
    "requirement-update",
    "entity-patch",
    "write-preview",
    "validate-entity",
)

IDEMPOTENCY_WINDOW = 500
LOCK_TIMEOUT_SECONDS = 2.0
LOCK_POLL_SECONDS = 0.02

LOCK_FILE_NAME = "write.lock"
JOURNAL_FILE_NAME = "writes.jsonl"
JOURNAL_MAX_BYTES = 1024 * 1024
JOURNAL_KEEP_LINES = 500

_ENTITY_BY_KEY = {
    "requirements": "requirement",
    "feedback": "feedback",
    "proposals": "proposal",
    "defects": "defect",
}

_FIELD_ALIASES = {
    "requirementId": "requirement_id",
    "moduleId": "module_id",
    "acceptanceCriteria": "acceptance_criteria",
    "linkedRequirementIds": "linked_requirement_ids",
    "linkedFeedbackIds": "linked_feedback_ids",
    "regressionCaseIds": "regression_case_ids",
    "caseIds": "case_ids",
    "requirementIds": "requirement_ids",
    "acId": "ac_id",
    "externalUrl": "external_url",
    "updatedAt": "updated_at",
    "discoveredIn": "discovered_in",
}

_SYSTEM_FIELDS = {"revision", "updated", "updated_by", "updatedAt"}

# 可写字段白名单：字段名写错必须报错，不能「写成功但没写对」。
_PATCH_FIELDS: dict[str, frozenset[str]] = {
    "requirement": frozenset(
        {"title", "module_id", "priority", "risk", "source", "description", "status", "acceptance_criteria"}
    ),
    "feedback": frozenset(
        {"title", "description", "severity", "status", "module", "source", "linked_requirement_id"}
    ),
    "proposal": frozenset(
        {
            "title",
            "description",
            "kind",
            "status",
            "plan",
            "impact",
            "module",
            "source",
            "linked_requirement_ids",
            "linked_feedback_ids",
        }
    ),
    "defect": frozenset(
        {
            "title",
            "severity",
            "status",
            "module_id",
            "module",
            "expected",
            "actual",
            "evidence",
            "external_url",
            "requirement_ids",
            "case_ids",
            "regression_case_ids",
        }
    ),
}

_STRING_FIELDS = frozenset(
    {
        "title",
        "description",
        "severity",
        "status",
        "module",
        "module_id",
        "linked_requirement_id",
        "kind",
        "plan",
        "impact",
        "expected",
        "actual",
        "external_url",
        "source",
        "priority",
        "risk",
    }
)

_LIST_FIELDS = frozenset(
    {
        "linked_requirement_ids",
        "linked_feedback_ids",
        "evidence",
        "requirement_ids",
        "case_ids",
        "regression_case_ids",
    }
)

# 需求状态推进规则（F11）：状态变更必须带 expectedRevision（代表人工确认过当前版本），
# 且只允许下表中的迁移；写工具不再能用一次盲写把草稿直接标成 active。
_REQUIREMENT_STATUS_TRANSITIONS: dict[str, frozenset[str]] = {
    "draft": frozenset({"active", "deferred"}),
    "active": frozenset({"draft", "deferred"}),
    "deferred": frozenset({"draft", "active"}),
}

_LOCK_STATE = threading.local()


# ---------------------------------------------------------------------------
# 路径与锁
# ---------------------------------------------------------------------------
def journal_path(project: Path | str) -> Path:
    """返回 ``<project>/.index/writes.jsonl``。"""

    return Path(project).resolve() / ".index" / JOURNAL_FILE_NAME


def _project_for(path: Path) -> Path | None:
    current = Path(path).resolve()
    for parent in (current.parent, *current.parents):
        if (parent / "TEST_PROJECT.yaml").exists():
            return parent
    return None


def _acquire(stream: Any, project: Path) -> None:
    deadline = time.monotonic() + LOCK_TIMEOUT_SECONDS
    while True:
        try:
            if os.name == "nt":
                import msvcrt

                stream.seek(0)
                msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            return
        except OSError:
            if time.monotonic() >= deadline:
                raise WriteError(
                    "LOCKED",
                    f"项目 {project.name} 的写锁被占用，请稍后重试",
                    {"path": str(project / ".index" / LOCK_FILE_NAME)},
                ) from None
            time.sleep(LOCK_POLL_SECONDS)


def _release(stream: Any) -> None:
    try:
        if os.name == "nt":
            import msvcrt

            stream.seek(0)
            msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl

            fcntl.flock(stream.fileno(), fcntl.LOCK_UN)
    except OSError:
        pass


@contextmanager
def write_lock(project: Path | str):
    """项目级写锁；同一线程内可重入（嵌套调用共享同一把锁）。"""

    project_path = Path(project).resolve()
    depth = int(getattr(_LOCK_STATE, "depth", 0) or 0)
    if depth and getattr(_LOCK_STATE, "project", None) == project_path:
        _LOCK_STATE.depth = depth + 1
        try:
            yield project_path
        finally:
            _LOCK_STATE.depth = depth
        return
    directory = project_path / ".index"
    directory.mkdir(parents=True, exist_ok=True)
    lock_file = directory / LOCK_FILE_NAME
    with lock_file.open("a+b") as stream:
        if stream.tell() == 0:
            stream.write(b"0")
            stream.flush()
        _acquire(stream, project_path)
        _LOCK_STATE.depth = 1
        _LOCK_STATE.project = project_path
        try:
            yield project_path
        finally:
            _LOCK_STATE.depth = 0
            _LOCK_STATE.project = None
            _release(stream)


# ---------------------------------------------------------------------------
# 序列化 / 校验辅助
# ---------------------------------------------------------------------------
def _jsonable(value: Any) -> Any:
    if isinstance(value, dict):
        return {str(key): _jsonable(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_jsonable(item) for item in value]
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    isoformat = getattr(value, "isoformat", None)
    if callable(isoformat):
        return isoformat()
    return str(value)


def _sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _restore(path: Path, text_before: str | None) -> None:
    try:
        if text_before is None:
            path.unlink(missing_ok=True)
        else:
            atomic_write_text(path, text_before)
    except OSError:
        pass


def _verify_written(path: Path, expected: dict[str, Any]) -> None:
    try:
        reloaded = load_data(path, None)
    except Exception as exc:  # YAML 被写成非法文档时同样要回滚，不能半途抛栈
        raise WriteError(
            "VALIDATION",
            f"写入后回读失败，已按备份恢复：{exc}",
            {"path": str(path)},
        ) from exc
    if reloaded != expected:
        raise WriteError(
            "VALIDATION",
            "写入后回读校验失败，已按备份恢复",
            {"path": str(path)},
        )


def ledger_line_stats(path: Path) -> dict[str, int]:
    """台账文本形态统计：行数、注释行数、块标量数。"""

    try:
        text = Path(path).read_text(encoding="utf-8")
    except OSError:
        return {"lines": 0, "comments": 0, "blocks": 0}
    lines = text.splitlines()
    return {
        "lines": len(lines),
        "comments": sum(1 for line in lines if line.lstrip().startswith("#")),
        "blocks": sum(1 for line in lines if line.rstrip().endswith((": |", ": |-"))),
    }


def _comment_lines(text: str | None) -> int:
    return sum(1 for line in (text or "").splitlines() if line.lstrip().startswith("#"))


def normalization_warnings(path: Path, text: str | None = None) -> list[str]:
    """写前告警：台账若还有注释行，首次整份重写会把它们抹掉。"""

    comments = _comment_lines(text) if text is not None else ledger_line_stats(path)["comments"]
    stats = {"comments": comments}
    if not stats["comments"]:
        return []
    return [
        f"台账 {Path(path).name} 尚有 {stats['comments']} 行注释：首次写入会把整份文件归一化，"
        "建议先运行 ledger-normalize 做一次性无逻辑变更提交"
    ]


def normalize_ledger(project: Path | str, entity: str, *, actor: str = "agent:dsh") -> dict[str, Any]:
    """把一份台账按当前 Dumper 归一化写回（不改业务字段），返回前后统计。"""

    project_path = Path(project).resolve()
    entity_name = str(entity or "").strip().lower() or "requirement"
    if entity_name == "all":
        # 四本台账一起归一化：真实工作区首次接入写协议时用它做一次性无逻辑变更提交，
        # 之后每次写入才只改被编辑的那几行。
        results = [normalize_ledger(project_path, name, actor=actor) for name in ("requirement", "feedback", "proposal", "defect")]
        return {
            "ok": True,
            "entity": "all",
            "entityId": "",
            "revision": 0,
            "replayed": False,
            "changed": any(item.get("changed") for item in results),
            "actor": actor,
            "results": results,
        }
    spec = _spec(entity_name)
    path = spec["path"](project_path)
    if not path.exists():
        raise WriteError("NOT_FOUND", f"台账不存在：{path}", {"entity": entity_name, "path": str(path)})
    before = ledger_line_stats(path)
    text_before = path.read_text(encoding="utf-8")
    data = _load_ledger(path, spec["key"])
    text_after = dump_yaml(data)
    changed = text_after != text_before
    if changed:
        # 归一化只允许改文本形态，不允许改语义：先把产物重新 parse 一遍比对，
        # 不等就拒绝写入（把"格式化"和"丢数据"彻底分开）。
        try:
            reparsed = yaml.safe_load(text_after)
        except yaml.YAMLError as error:
            raise WriteError(
                "VALIDATION",
                f"归一化产物不可解析，已拒绝写入：{error}",
                {"entity": entity_name, "path": str(path)},
            ) from None
        if reparsed != data:
            raise WriteError(
                "VALIDATION",
                "归一化会改变数据语义，已拒绝写入",
                {"entity": entity_name, "path": str(path)},
            )
        with write_lock(project_path):
            atomic_write_text(path, text_after)
            _verify_written(path, data)
    after = ledger_line_stats(path)
    before_lines = text_before.splitlines()
    after_lines = text_after.splitlines()
    unchanged = len(set(before_lines) & set(after_lines)) / max(1, len(before_lines))
    return {
        "ok": True,
        "entity": entity_name,
        "entityId": "",
        "revision": 0,
        "replayed": False,
        "changed": changed,
        "actor": actor,
        "path": str(path),
        "before": before,
        "after": after,
        "unchangedRatio": round(unchanged, 4),
    }


def _load_ledger(path: Path, key: str) -> dict[str, Any]:
    data = load_data(path, None)
    if not isinstance(data, dict):
        data = {}
    if not isinstance(data.get(key), list):
        data[key] = []
    return data


def _rows(data: dict[str, Any], key: str) -> list[dict[str, Any]]:
    rows = data.get(key)
    return rows if isinstance(rows, list) else []


def _match_row(rows: Iterable[Any], id_field: str, entity_id: str) -> dict[str, Any] | None:
    for row in rows:
        if isinstance(row, dict) and str(row.get(id_field) or "") == entity_id:
            return row
    return None


def _revision(row: dict[str, Any]) -> int:
    try:
        return int(row.get("revision") or 0)
    except (TypeError, ValueError):
        return 0


def _expected_revision(value: Any) -> int | None:
    if value is None or value == "":
        return None
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise WriteError(
            "VALIDATION",
            f"expectedRevision 必须是非负整数：{value!r}",
            {"errors": [{"field": "expectedRevision", "code": "invalid_type", "message": "expectedRevision 必须是非负整数"}]},
        )
    return int(value)


def canonical_module_value(project: Path | str, value: Any) -> Any:
    """把模块显示名收敛成模块 ID（orders），未声明模块原样保留。

    assets 投影（dev_workbench/assets.py）已做同样的归一；这里再兜一层，
    避免页面下拉里同时存在「订单」与「orders」时，写入落成显示名并让模块树
    冒出幽灵模块。
    """
    if not isinstance(value, str):
        return value
    text_value = value.strip()
    if not text_value:
        return value
    from .requirements import load_requirements_ledger

    try:
        _, data = load_requirements_ledger(project)
    except Exception:
        return value
    declared: dict[str, str] = {}
    for item in data.get("modules") or []:
        if not isinstance(item, dict):
            continue
        module_id = str(item.get("module_id") or "").strip()
        name = str(item.get("name") or "").strip()
        if module_id and name:
            declared[name] = module_id
    return declared.get(text_value, value)


def _check_cas(
    expected: int | None,
    current: int,
    force: bool,
    *,
    entity: str,
    entity_id: str,
    changes: dict[str, Any],
) -> None:
    if force:
        # 人工修复通道：显式跳过 CAS，由 journal 的 forced 字段留痕。
        return
    if expected is None:
        raise WriteError(
            "REVISION_REQUIRED",
            "缺少 expectedRevision：请先 write-preview 读取当前 revision 后再写",
            {"entity": entity, "entityId": entity_id, "currentRevision": current},
        )
    if expected != current:
        raise WriteError(
            "CONFLICT",
            f"revision 冲突：当前 {current}，请求 {expected}",
            {
                "currentRevision": current,
                "expectedRevision": expected,
                "entity": entity,
                "entityId": entity_id,
                "changes": _jsonable(changes),
            },
        )


def _spec(entity: str) -> dict[str, Any]:
    name = str(entity or "").strip().lower()
    if name == "requirement":
        from .requirements import requirements_ledger_path

        return {"entity": name, "path": requirements_ledger_path, "key": "requirements", "id_field": "requirement_id"}
    if name == "feedback":
        from .feedback import feedback_ledger_path

        return {"entity": name, "path": feedback_ledger_path, "key": "feedback", "id_field": "feedback_id"}
    if name == "proposal":
        from .proposals import proposals_ledger_path

        return {"entity": name, "path": proposals_ledger_path, "key": "proposals", "id_field": "proposal_id"}
    if name == "defect":
        from .defects import defect_ledger_path

        return {"entity": name, "path": defect_ledger_path, "key": "defects", "id_field": "defect_id"}
    raise WriteError(
        "VALIDATION",
        f"未知实体类型：{entity!r}",
        {
            "errors": [
                {
                    "field": "entity",
                    "code": "invalid_enum",
                    "message": "entity 必须是 requirement / feedback / proposal / defect",
                }
            ]
        },
    )


# ---------------------------------------------------------------------------
# 变更归一化
# ---------------------------------------------------------------------------
def _normalize_ac_entries(value: Any) -> list[dict[str, Any]]:
    if not isinstance(value, list):
        raise WriteError(
            "VALIDATION",
            "acceptance_criteria 必须是数组",
            {"errors": [{"field": "acceptance_criteria", "code": "invalid_type", "message": "必须是数组"}]},
        )
    entries: list[dict[str, Any]] = []
    for item in value:
        if isinstance(item, str):
            entries.append({"text": item})
            continue
        if not isinstance(item, dict):
            raise WriteError(
                "VALIDATION",
                "acceptance_criteria 条目必须是对象或字符串",
                {"errors": [{"field": "acceptance_criteria", "code": "invalid_type", "message": "条目必须是对象"}]},
            )
        entries.append({_FIELD_ALIASES.get(str(key), str(key)): item_value for key, item_value in item.items()})
    return entries


def _normalize_changes(changes: Any) -> dict[str, Any]:
    if changes is None:
        return {}
    if not isinstance(changes, dict):
        raise WriteError(
            "VALIDATION",
            "changes 必须是对象",
            {"errors": [{"field": "changes", "code": "invalid_type", "message": "changes 必须是对象"}]},
        )
    normalized: dict[str, Any] = {}
    for field, value in changes.items():
        name = _FIELD_ALIASES.get(str(field), str(field))
        if name in _SYSTEM_FIELDS:
            continue
        if name == "acceptance_criteria":
            normalized[name] = _normalize_ac_entries(value)
        else:
            normalized[name] = value
    return normalized


def _check_patch_shape(entity: str, changes: dict[str, Any]) -> None:
    """拒绝未知字段与非法字段类型。"""

    allowed = _PATCH_FIELDS.get(entity, frozenset())
    errors: list[dict[str, str]] = []
    for field, value in changes.items():
        if field not in allowed:
            errors.append(
                {
                    "field": field,
                    "code": "unknown_field",
                    "message": f"{entity} 不支持写入字段 {field}；可写字段：{', '.join(sorted(allowed))}",
                }
            )
            continue
        if field in _STRING_FIELDS and not isinstance(value, str):
            errors.append({"field": field, "code": "invalid_type", "message": f"{field} 必须是字符串"})
        if field in _LIST_FIELDS and not isinstance(value, list):
            errors.append({"field": field, "code": "invalid_type", "message": f"{field} 必须是数组"})
    if errors:
        raise WriteError("VALIDATION", f"{entity} 写入字段不合法", {"entity": entity, "errors": errors})


def _merge_acceptance_criteria(
    target: dict[str, Any],
    incoming: list[dict[str, Any]],
    *,
    allow_new: bool,
    requirement_id: str,
) -> None:
    from .requirements import next_ac_id

    existing = target.get("acceptance_criteria")
    if not isinstance(existing, list):
        existing = []
    index: dict[str, dict[str, Any]] = {
        str(item.get("ac_id") or ""): item for item in existing if isinstance(item, dict)
    }
    for item in incoming:
        ac_id = str(item.get("ac_id") or "").strip()
        if not ac_id:
            if not allow_new:
                raise WriteError(
                    "VALIDATION",
                    "AC 缺少 ac_id",
                    {"errors": [{"field": "acceptance_criteria.ac_id", "code": "required", "message": "AC 缺少 ac_id"}]},
                )
            ac_id = next_ac_id(requirement_id, index.keys())
        if ac_id in index:
            current = index[ac_id]
            for field, value in item.items():
                if field == "ac_id":
                    continue
                if field == "text":
                    value = str(value or "").strip()
                current[field] = value
            continue
        if not allow_new:
            raise WriteError(
                "NOT_FOUND",
                f"验收标准不存在：{ac_id}",
                {"ac_id": ac_id, "entityId": requirement_id},
            )
        created = {
            "ac_id": ac_id,
            "text": str(item.get("text") or "").strip(),
            "status": str(item.get("status") or "draft"),
        }
        existing.append(created)
        index[ac_id] = created
    target["acceptance_criteria"] = existing


def _frozen_violation(entity: str, target: dict[str, Any], changes: dict[str, Any], entity_id: str) -> dict[str, str] | None:
    """active 需求正文冻结：改 description 或既有 AC 的 text 都拒绝。"""

    if entity != "requirement" or str(target.get("status") or "") != "active":
        return None
    if "description" in changes:
        before = str(target.get("description") or "").strip()
        after = str(changes.get("description") or "").strip()
        if before != after:
            return {
                "field": "description",
                "message": f"需求 {entity_id} 已 active，正文冻结，不能修改 description",
            }
    incoming = changes.get("acceptance_criteria")
    if isinstance(incoming, list):
        existing = {
            str(item.get("ac_id") or ""): item
            for item in target.get("acceptance_criteria") or []
            if isinstance(item, dict)
        }
        for item in incoming:
            ac_id = str(item.get("ac_id") or "").strip()
            current = existing.get(ac_id)
            if current is None:
                continue
            before = str(current.get("text") or "").strip()
            after = str(item.get("text", before) or "").strip()
            if before != after:
                return {
                    "field": f"acceptance_criteria[{ac_id}].text",
                    "message": f"需求 {entity_id} 已 active，验收标准正文冻结，不能修改 {ac_id} 的 text",
                }
    return None


def _apply_changes(
    target: dict[str, Any],
    changes: dict[str, Any],
    *,
    entity: str,
    entity_id: str,
    id_field: str,
    allow_new_acs: bool,
) -> None:
    for field, value in changes.items():
        if field == id_field:
            if str(value or "") != str(target.get(id_field) or ""):
                raise WriteError(
                    "VALIDATION",
                    f"不允许通过 patch 修改 {id_field}",
                    {"errors": [{"field": id_field, "code": "immutable", "message": "实体 ID 不可修改"}]},
                )
            continue
        if field == "acceptance_criteria":
            _merge_acceptance_criteria(
                target,
                value,
                allow_new=allow_new_acs,
                requirement_id=str(target.get("requirement_id") or entity_id),
            )
            continue
        target[field] = value.strip() if isinstance(value, str) else value


# ---------------------------------------------------------------------------
# 行级校验
# ---------------------------------------------------------------------------
def _validate_row(
    entity: str,
    row: dict[str, Any],
    project: Path,
    provided: set[str] | None = None,
) -> tuple[list[dict[str, str]], list[dict[str, str]]]:
    """校验一行数据。

    ``provided`` 非空时表示「只校验调用方真的写进来的字段」：用于没有既有行
    的部分校验（例如 feedback 只想检查 title 类型），此时不把未提供的必填
    字段判成错误——否则每次都要伪造一整行才能验证一个字段。
    """

    errors: list[dict[str, str]] = []
    warnings: list[dict[str, str]] = []

    def required_field(field: str) -> bool:
        return provided is None or field in provided

    def require(field: str, message: str) -> None:
        if not required_field(field):
            return
        if not str(row.get(field) or "").strip():
            errors.append({"field": field, "code": "required", "message": message})

    def check_enum(field: str, valid: Any, *, allow_empty: bool = False) -> None:
        if provided is not None and field not in provided:
            return
        value = str(row.get(field) or "")
        if value in valid:
            return
        if allow_empty and not value:
            # 老台账条目可能没有这个字段（例如 2025 年前的方案没有 kind），
            # 只提示不阻断，避免历史数据无法回写。
            warnings.append({"field": field, "code": "empty", "message": f"{field} 未填写"})
            return
        errors.append({"field": field, "code": "invalid_enum", "message": f"{field} 非法：{value!r}"})

    if entity == "requirement":
        from .requirements import (
            module_ids,
            project_prefix,
            validate_requirement_row,
        )

        _, data = _ledger_data_for_entity(project, entity)
        return validate_requirement_row(
            row,
            modules=module_ids(data),
            prefix=project_prefix(project),
            strict_ac_text=False,
        )
    if entity == "feedback":
        from .feedback import VALID_SEVERITIES, VALID_STATUSES

        require("title", "title 不能为空")
        if not str(row.get("description") or "").strip():
            warnings.append({"field": "description", "code": "empty", "message": "description 为空"})
        check_enum("severity", VALID_SEVERITIES, allow_empty=True)
        check_enum("status", VALID_STATUSES)
        return errors, warnings
    if entity == "proposal":
        from .proposals import VALID_KINDS, VALID_STATUSES

        require("title", "title 不能为空")
        if not str(row.get("description") or "").strip():
            warnings.append({"field": "description", "code": "empty", "message": "description 为空"})
        check_enum("kind", VALID_KINDS, allow_empty=True)
        check_enum("status", VALID_STATUSES)
        return errors, warnings
    if entity == "defect":
        from .defects import VALID_SEVERITIES, VALID_STATUSES

        require("title", "title 不能为空")
        for field in ("expected", "actual"):
            if not str(row.get(field) or "").strip():
                warnings.append({"field": field, "code": "empty", "message": f"{field} 为空"})
        check_enum("severity", VALID_SEVERITIES, allow_empty=True)
        check_enum("status", VALID_STATUSES)
        return errors, warnings
    return errors, warnings


def _ledger_data_for_entity(project: Path, entity: str) -> tuple[Path, dict[str, Any]]:
    spec = _spec(entity)
    path = spec["path"](project)
    return path, _load_ledger(path, spec["key"])


# ---------------------------------------------------------------------------
# journal 与幂等
# ---------------------------------------------------------------------------
def _read_journal(project: Path) -> list[dict[str, Any]]:
    """读主 journal 与最近两个轮转归档段（归档在前，时间顺序与写入一致）。"""

    path = journal_path(project)
    try:
        archives = sorted(path.parent.glob("writes-archive-*.jsonl"))[-2:]
    except OSError:
        archives = []
    texts: list[str] = []
    for archive in archives:
        try:
            texts.append(archive.read_text(encoding="utf-8"))
        except OSError:
            continue
    if path.exists():
        try:
            texts.append(path.read_text(encoding="utf-8"))
        except OSError:
            pass
    entries: list[dict[str, Any]] = []
    for text in texts:
        for line in text.splitlines()[-IDEMPOTENCY_WINDOW:]:
            line = line.strip()
            if not line:
                continue
            try:
                entry = json.loads(line)
            except json.JSONDecodeError:
                continue
            if isinstance(entry, dict):
                entries.append(entry)
    return entries


def _append_journal(project: Path, entry: dict[str, Any]) -> None:
    path = journal_path(project)
    existing = ""
    if path.exists():
        try:
            existing = path.read_text(encoding="utf-8")
        except OSError:
            existing = ""
    if existing and not existing.endswith("\n"):
        existing += "\n"
    if len(existing.encode("utf-8")) > JOURNAL_MAX_BYTES:
        existing = _rotate_journal(path, existing)
    line = json.dumps(entry, ensure_ascii=False, separators=(",", ":"))
    atomic_write_text(path, f"{existing}{line}\n")


def journal_archive_path(project: Path | str, stamp: str | None = None) -> Path:
    """轮转后的归档段：``.index/writes-archive-<YYYYMM>.jsonl``。"""

    base = journal_path(project).parent
    month = stamp or datetime.now(timezone.utc).strftime("%Y%m")
    return base / f"writes-archive-{month}.jsonl"


def _rotate_journal(path: Path, existing: str) -> str:
    """把超出上限的旧行搬进归档段，主文件只留最近 JOURNAL_KEEP_LINES 行。"""

    lines = [line for line in existing.splitlines() if line.strip()]
    if len(lines) <= JOURNAL_KEEP_LINES:
        return existing
    moved, keep = lines[:-JOURNAL_KEEP_LINES], lines[-JOURNAL_KEEP_LINES:]
    archive = journal_archive_path(path.parent.parent)
    try:
        previous = archive.read_text(encoding="utf-8") if archive.exists() else ""
    except OSError:
        previous = ""
    if previous and not previous.endswith("\n"):
        previous += "\n"
    atomic_write_text(archive, f"{previous}{chr(10).join(moved)}\n")
    return chr(10).join(keep) + "\n"


def _find_idempotent(
    project: Path,
    key: str,
    *,
    entity: str,
    entity_id: str | None,
    op: str,
) -> dict[str, Any] | None:
    if not key:
        return None
    for entry in reversed(_read_journal(project)):
        if str(entry.get("idempotencyKey") or "") != key:
            continue
        if str(entry.get("entity") or "") != entity:
            continue
        if str(entry.get("op") or "") != op:
            continue
        if entity_id is not None and str(entry.get("entityId") or "") != entity_id:
            continue
        payload = entry.get("result")
        if not isinstance(payload, dict):
            payload = {
                "ok": True,
                "entity": entity,
                "entityId": str(entry.get("entityId") or ""),
                "revision": int(entry.get("toRevision") or 0),
            }
        payload.setdefault("row", {})
        replayed = copy.deepcopy(payload)
        replayed["replayed"] = True
        return replayed
    return None


# ---------------------------------------------------------------------------
# 台账写入
# ---------------------------------------------------------------------------
def write_ledger(
    path: Path | str,
    *,
    key: str,
    rows: Iterable[dict[str, Any]],
    actor: str,
    tool: str,
    idempotency_key: str | None = None,
    summary: str = "",
    project: Path | str | None = None,
    entity: str | None = None,
    entity_id: str | None = None,
    op: str = "write",
    from_revision: int = 0,
    to_revision: int = 0,
    forced: bool = False,
    result: dict[str, Any] | None = None,
    updates: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """原子写一份台账，并追加 journal；返回与 CLI 成功响应同形状的结果。"""

    target = Path(path)
    project_path = Path(project).resolve() if project is not None else _project_for(target)
    if project_path is None:
        raise WriteError(
            "VALIDATION",
            "无法定位项目根目录（缺少 TEST_PROJECT.yaml），写台账必须显式传 project",
            {"path": str(target)},
        )
    entity_name = entity or _ENTITY_BY_KEY.get(key, "")
    with write_lock(project_path):
        text_before = target.read_text(encoding="utf-8") if target.exists() else None
        data = _load_ledger(target, key)
        data[key] = list(rows)
        for row in data[key]:
            if isinstance(row, dict):
                for field in ("module", "module_id"):
                    if field in row:
                        row[field] = canonical_module_value(project_path, row[field])
        for other_key, value in (updates or {}).items():
            data[other_key] = value
        try:
            text = dump_yaml(data)
            atomic_write_text(target, text)
            _verify_written(target, data)
        except WriteError:
            _restore(target, text_before)
            raise
        except OSError as exc:
            _restore(target, text_before)
            raise WriteError("VALIDATION", f"写台账失败：{exc}", {"path": str(target)}) from exc
        payload = copy.deepcopy(result) if isinstance(result, dict) else {}
        payload.setdefault("ok", True)
        if entity_name:
            payload.setdefault("entity", entity_name)
        payload.setdefault("entityId", entity_id or "")
        payload.setdefault("revision", int(to_revision or 0))
        payload.setdefault("replayed", False)
        notes = normalization_warnings(target, text_before)
        if notes:
            payload["warnings"] = list(payload.get("warnings") or []) + notes
        entry = {
            "ts": utc_now(),
            "actor": actor,
            "tool": tool,
            "op": op,
            "entity": entity_name,
            "entityId": entity_id or "",
            "fromRevision": int(from_revision or 0),
            "toRevision": int(to_revision or 0),
            "sha256Before": _sha256(text_before) if text_before is not None else "",
            "sha256After": _sha256(text),
            "summary": summary,
            "idempotencyKey": idempotency_key or "",
            "forced": bool(forced),
            "result": _jsonable(payload),
        }
        _append_journal(project_path, entry)
        return payload


# ---------------------------------------------------------------------------
# 单实体 patch
# ---------------------------------------------------------------------------
def _status_transition_problem(
    entity: str, target: dict[str, Any], changes: dict[str, Any]
) -> tuple[str, str] | None:
    """返回 (错误码, 消息) 或 None；只检查需求的 status 迁移。"""

    if entity != "requirement" or "status" not in changes:
        return None
    before = str(target.get("status") or "draft")
    after = str(changes.get("status") or "")
    if after == before:
        return None
    allowed = _REQUIREMENT_STATUS_TRANSITIONS.get(before)
    if allowed is None or after not in allowed:
        allowed_text = "/".join(sorted(allowed or [])) or "（无）"
        return (
            "invalid_transition",
            f"需求状态不允许 {before} → {after}；允许：{before} → {allowed_text}",
        )
    return None


def _patch_row(
    project: Path,
    *,
    spec: dict[str, Any],
    entity: str,
    entity_id: str,
    changes: dict[str, Any],
    expected_revision: int | None,
    actor: str,
    tool: str,
    idempotency_key: str | None,
    force: bool,
    op: str,
    allow_new_acs: bool,
    summary: str = "",
) -> dict[str, Any]:
    path = spec["path"](project)
    with write_lock(project):
        replayed = _find_idempotent(
            project, idempotency_key or "", entity=entity, entity_id=entity_id, op=op
        )
        if replayed is not None:
            return replayed
        data = _load_ledger(path, spec["key"])
        rows = _rows(data, spec["key"])
        target = _match_row(rows, spec["id_field"], entity_id)
        if target is None:
            raise WriteError(
                "NOT_FOUND",
                f"{entity} 不存在：{entity_id}",
                {"entity": entity, "entityId": entity_id},
            )
        current = _revision(target)
        normalized = _normalize_changes(changes)
        if not normalized:
            raise WriteError(
                "VALIDATION",
                "changes 不能为空",
                {"errors": [{"field": "changes", "code": "required", "message": "至少提供一个字段"}]},
            )
        _check_patch_shape(entity, normalized)
        for key in ("module", "module_id"):
            if key in normalized:
                normalized[key] = canonical_module_value(project, normalized[key])
        problem = _status_transition_problem(entity, target, normalized)
        if problem is not None:
            raise WriteError(
                "VALIDATION",
                problem[1],
                {
                    "entity": entity,
                    "entityId": entity_id,
                    "errors": [{"field": "status", "code": problem[0], "message": problem[1]}],
                },
            )
        if (
            entity == "requirement"
            and "status" in normalized
            and expected_revision is None
            and not force
        ):
            raise WriteError(
                "REVISION_REQUIRED",
                "需求状态变更必须带 expectedRevision：状态只能由人工确认后推进",
                {"entity": entity, "entityId": entity_id, "currentRevision": current},
            )
        _check_cas(
            expected_revision,
            current,
            force,
            entity=entity,
            entity_id=entity_id,
            changes=normalized,
        )
        violation = _frozen_violation(entity, target, normalized, entity_id)
        if violation is not None:
            raise WriteError(
                "FROZEN",
                violation["message"],
                {
                    "field": violation["field"],
                    "entity": entity,
                    "entityId": entity_id,
                    "currentRevision": current,
                },
            )
        before_status = str(target.get("status") or "")
        _apply_changes(
            target,
            normalized,
            entity=entity,
            entity_id=entity_id,
            id_field=spec["id_field"],
            allow_new_acs=allow_new_acs,
        )
        new_revision = current + 1
        target["revision"] = new_revision
        target["updated"] = utc_now()
        target["updated_by"] = actor
        errors, warnings = _validate_row(entity, target, project)
        if errors:
            raise WriteError(
                "VALIDATION",
                f"{entity} 校验失败",
                {"entity": entity, "entityId": entity_id, "errors": errors, "warnings": warnings},
            )
        updates: dict[str, Any] = {}
        if entity == "requirement" and isinstance(data.get("changes"), list):
            from .requirements import append_change

            after_status = str(target.get("status") or "")
            action = "activated" if after_status == "active" and before_status != "active" else "updated"
            append_change(
                data,
                requirement_id=entity_id,
                actor=actor,
                action=action,
                from_status=before_status,
                to_status=after_status,
                summary=summary or f"{op} 需求 {entity_id}",
            )
            updates["changes"] = data["changes"]
        payload = {
            "ok": True,
            "entity": entity,
            "entityId": entity_id,
            "revision": new_revision,
            "replayed": False,
            "row": target,
        }
        return write_ledger(
            path,
            key=spec["key"],
            rows=rows,
            actor=actor,
            tool=tool,
            idempotency_key=idempotency_key,
            summary=summary or f"{entity} {entity_id} {op}",
            project=project,
            entity=entity,
            entity_id=entity_id,
            op=op,
            from_revision=current,
            to_revision=new_revision,
            forced=bool(force),
            result=payload,
            updates=updates,
        )


def patch_entity(
    project: Path | str,
    *,
    entity: str,
    entity_id: str,
    changes: dict[str, Any],
    expected_revision: int | None = None,
    actor: str = "agent:dsh",
    tool: str = "entity_patch",
    idempotency_key: str | None = None,
    force: bool = False,
) -> dict[str, Any]:
    """按 revision CAS 修改单个实体，写后自检并记 journal。"""

    project_path = Path(project).resolve()
    entity_name = str(entity or "").strip().lower()
    entity_id = str(entity_id or "").strip()
    if not entity_id:
        raise WriteError(
            "VALIDATION",
            "entityId 不能为空",
            {"errors": [{"field": "entityId", "code": "required", "message": "entityId 不能为空"}]},
        )
    spec = _spec(entity_name)
    return _patch_row(
        project_path,
        spec=spec,
        entity=entity_name,
        entity_id=entity_id,
        changes=changes,
        expected_revision=_expected_revision(expected_revision),
        actor=actor,
        tool=tool,
        idempotency_key=idempotency_key,
        force=force,
        op="patch",
        allow_new_acs=True,
    )


def preview_patch(
    project: Path | str,
    *,
    entity: str,
    entity_id: str,
    changes: dict[str, Any],
    expected_revision: int | None = None,
) -> dict[str, Any]:
    """只读预览一次 patch：返回当前 revision、字段级 diff 与是否会冲突。"""

    project_path = Path(project).resolve()
    entity_name = str(entity or "").strip().lower()
    entity_id = str(entity_id or "").strip()
    if not entity_id:
        raise WriteError(
            "VALIDATION",
            "entityId 不能为空",
            {"errors": [{"field": "entityId", "code": "required", "message": "entityId 不能为空"}]},
        )
    spec = _spec(entity_name)
    path = spec["path"](project_path)
    data = _load_ledger(path, spec["key"])
    target = _match_row(_rows(data, spec["key"]), spec["id_field"], entity_id)
    if target is None:
        raise WriteError("NOT_FOUND", f"{entity_name} 不存在：{entity_id}", {"entity": entity_name, "entityId": entity_id})
    current = _revision(target)
    expected = _expected_revision(expected_revision)
    normalized = _normalize_changes(changes)
    if normalized:
        _check_patch_shape(entity_name, normalized)
    candidate = copy.deepcopy(target)
    if normalized:
        _apply_changes(
            candidate,
            normalized,
            entity=entity_name,
            entity_id=entity_id,
            id_field=spec["id_field"],
            allow_new_acs=True,
        )
    errors, warnings = _validate_row(entity_name, candidate, project_path)
    problem = _status_transition_problem(entity_name, target, normalized)
    if problem is not None:
        errors.insert(0, {"field": "status", "code": problem[0], "message": problem[1]})
    elif entity_name == "requirement" and "status" in normalized and expected is None:
        warnings.append("需求状态变更需要带 expectedRevision（状态只能由人工确认后推进）")
    return {
        "ok": True,
        "entity": entity_name,
        "entityId": entity_id,
        "wouldConflict": expected is not None and expected != current,
        "currentRevision": current,
        "before": _jsonable(target),
        "after": _jsonable(candidate),
        "diff": _diff_rows(target, candidate, normalized),
        "errors": errors,
        "warnings": warnings,
    }


def _diff_rows(before: dict[str, Any], after: dict[str, Any], changes: dict[str, Any]) -> list[dict[str, Any]]:
    diff: list[dict[str, Any]] = []
    for field in changes:
        if field == "acceptance_criteria":
            old_items = {
                str(item.get("ac_id") or ""): item
                for item in before.get("acceptance_criteria") or []
                if isinstance(item, dict)
            }
            new_items = {
                str(item.get("ac_id") or ""): item
                for item in after.get("acceptance_criteria") or []
                if isinstance(item, dict)
            }
            for ac_id, new_item in new_items.items():
                old_item = old_items.get(ac_id)
                if old_item is None:
                    diff.append(
                        {
                            "field": f"acceptance_criteria[{ac_id}]",
                            "before": None,
                            "after": _jsonable(new_item),
                        }
                    )
                    continue
                for key in new_item:
                    if _jsonable(old_item.get(key)) != _jsonable(new_item.get(key)):
                        diff.append(
                            {
                                "field": f"acceptance_criteria[{ac_id}].{key}",
                                "before": _jsonable(old_item.get(key)),
                                "after": _jsonable(new_item.get(key)),
                            }
                        )
            continue
        old_value = _jsonable(before.get(field))
        new_value = _jsonable(after.get(field))
        if old_value != new_value:
            diff.append({"field": field, "before": old_value, "after": new_value})
    return diff


def validate_entity(
    project: Path | str,
    *,
    entity: str,
    entity_id: str | None = None,
    changes: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """校验实体（可叠加待写入 changes），不写盘、不要求 revision。"""

    project_path = Path(project).resolve()
    entity_name = str(entity or "").strip().lower()
    spec = _spec(entity_name)
    entity_id = str(entity_id or "").strip()
    path = spec["path"](project_path)
    data = _load_ledger(path, spec["key"])
    row = _match_row(_rows(data, spec["key"]), spec["id_field"], entity_id) if entity_id else None
    if entity_id and row is None:
        raise WriteError(
            "NOT_FOUND",
            f"{entity_name} 不存在：{entity_id}",
            {"entity": entity_name, "entityId": entity_id},
        )
    candidate = copy.deepcopy(row) if row is not None else {}
    normalized = _normalize_changes(changes)
    if normalized:
        _apply_changes(
            candidate,
            normalized,
            entity=entity_name,
            entity_id=entity_id,
            id_field=spec["id_field"],
            allow_new_acs=True,
        )
    # 没有既有行时只校验「真的写进来的字段」：否则 validate-entity 会要求调用方
    # 伪造整个实体（status 等），把"检查我这几个字段"变成"先造一整行"。
    provided = set(normalized) if (row is None and normalized) else None
    shape_errors: list[dict[str, str]] = []
    if normalized:
        # 让 validate-entity 与真正写入用同一套形状校验：否则「校验通过」的入参
        # 一到 entity-patch 就被拒，调用方会以为 validate 不可信。
        try:
            _check_patch_shape(entity_name, normalized)
        except WriteError as error:
            shape_errors = list((error.detail or {}).get("errors") or [])
    errors, warnings = _validate_row(entity_name, candidate, project_path, provided)
    errors = shape_errors + errors
    return {
        "ok": not errors,
        "entity": entity_name,
        "entityId": entity_id,
        "errors": errors,
        "warnings": warnings,
    }


# ---------------------------------------------------------------------------
# 需求专用创建 / 更新
# ---------------------------------------------------------------------------
def _ledger_with_defaults(project: Path) -> tuple[Path, dict[str, Any]]:
    from .requirements import load_requirements_ledger

    return load_requirements_ledger(project)


def create_requirement(
    project: Path | str,
    payload: dict[str, Any],
    *,
    actor: str = "agent:dsh",
    tool: str = "requirement_create",
) -> dict[str, Any]:
    """新建需求：校验 ID/模块/AC 后追加台账、changes 与 journal。"""

    from .requirements import (
        append_change,
        generate_requirement_id,
        module_ids,
        new_requirement_row,
        project_prefix,
        requirement_by_id,
        requirement_rows,
        validate_requirement_row,
    )

    project_path = Path(project).resolve()
    payload = payload if isinstance(payload, dict) else {}
    idempotency_key = str(payload.get("idempotencyKey") or "").strip()
    with write_lock(project_path):
        replayed = _find_idempotent(
            project_path, idempotency_key, entity="requirement", entity_id=None, op="create"
        )
        if replayed is not None:
            return replayed
        path, data = _ledger_with_defaults(project_path)
        rows = requirement_rows(data)
        modules = module_ids(data)
        prefix = project_prefix(project_path)
        requirement_id = str(payload.get("requirementId") or "").strip()
        if not requirement_id:
            module_id = str(payload.get("moduleId") or payload.get("module_id") or "").strip()
            requirement_id = generate_requirement_id(project_path, module_id, rows)
        row = new_requirement_row(
            requirement_id=requirement_id,
            payload=payload,
            actor=actor,
            updated=utc_now(),
        )
        errors, warnings = validate_requirement_row(
            row, modules=modules, prefix=prefix, strict_ac_text=True
        )
        if requirement_by_id(rows, requirement_id) is not None:
            errors.append(
                {
                    "field": "requirement_id",
                    "code": "duplicate",
                    "message": f"需求 ID 已存在：{requirement_id}",
                }
            )
        for field in ("title", "module_id", "description"):
            if not str(row.get(field) or "").strip():
                errors.append({"field": field, "code": "required", "message": f"{field} 不能为空"})
        if errors:
            raise WriteError(
                "VALIDATION",
                "需求校验失败",
                {"entity": "requirement", "entityId": requirement_id, "errors": errors, "warnings": warnings},
            )
        rows.append(row)
        updates: dict[str, Any] = {}
        if isinstance(data.get("changes"), list):
            append_change(
                data,
                requirement_id=requirement_id,
                actor=actor,
                action="created",
                from_status="",
                to_status=str(row.get("status") or ""),
                summary=str(payload.get("summary") or f"新建需求 {requirement_id}"),
                source=str(payload.get("source") or ""),
            )
            updates["changes"] = data["changes"]
        result = {
            "ok": True,
            "entity": "requirement",
            "entityId": requirement_id,
            "revision": 1,
            "replayed": False,
            "row": row,
            "warnings": warnings,
        }
        return write_ledger(
            path,
            key="requirements",
            rows=rows,
            actor=actor,
            tool=tool,
            idempotency_key=idempotency_key or None,
            summary=f"新建需求 {requirement_id}",
            project=project_path,
            entity="requirement",
            entity_id=requirement_id,
            op="create",
            from_revision=0,
            to_revision=1,
            result=result,
            updates=updates,
        )


def update_requirement(
    project: Path | str,
    payload: dict[str, Any],
    *,
    actor: str = "agent:dsh",
    tool: str = "requirement_update",
) -> dict[str, Any]:
    """更新需求：可选字段 + 追加 AC，走 revision CAS / 冻结校验 / journal。"""

    project_path = Path(project).resolve()
    payload = payload if isinstance(payload, dict) else {}
    requirement_id = str(payload.get("requirementId") or "").strip()
    if not requirement_id:
        raise WriteError(
            "VALIDATION",
            "requirementId 不能为空",
            {"errors": [{"field": "requirementId", "code": "required", "message": "requirementId 不能为空"}]},
        )
    changes: dict[str, Any] = {}
    for field in ("title", "status", "priority", "risk", "description", "source"):
        if field in payload:
            changes[field] = payload[field]
    criteria = payload.get("acceptanceCriteria")
    if criteria is None:
        criteria = payload.get("acceptance_criteria")
    if isinstance(criteria, list) and criteria:
        changes["acceptance_criteria"] = criteria
    additions = payload.get("addAcceptanceCriteria")
    if isinstance(additions, list) and additions:
        merged = list(changes.get("acceptance_criteria") or [])
        for item in additions:
            if isinstance(item, str):
                merged.append({"text": item})
            elif isinstance(item, dict):
                merged.append(item)
        changes["acceptance_criteria"] = merged
    idempotency_key = str(payload.get("idempotencyKey") or "").strip()
    spec = _spec("requirement")
    return _patch_row(
        project_path,
        spec=spec,
        entity="requirement",
        entity_id=requirement_id,
        changes=changes,
        expected_revision=_expected_revision(payload.get("expectedRevision")),
        actor=actor,
        tool=tool,
        idempotency_key=idempotency_key or None,
        force=bool(payload.get("force")),
        op="update",
        allow_new_acs=True,
        summary=str(payload.get("summary") or ""),
    )
