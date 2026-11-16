"""写入协议主管线：写台账、CAS、幂等重放与 journal 编排。

对外契约不变，``workbench.writes`` 仍是唯一门面（见 :mod:`workbench.writes`）。
台账文本经 :func:`workbench.ledger_io.dump_ledger_text` 生成；它内部的 ``_dump_yaml``
仍回读 ``writes`` 门面属性，保证既有测试对 ``monkeypatch.setattr(writes, "dump_yaml", ...)``
的打桩仍然生效。
"""
from __future__ import annotations

import copy
from pathlib import Path
from typing import Any, Iterable

from .io import WriteError, atomic_write_text, utc_now

from .journal import _append_journal, _find_idempotent
from .lock import _project_for, write_lock

from .entity_registry import entity_for_key, get_entity

from .ledger_io import (
    dump_ledger_text,
    header_comment_block,
    header_comment_block_kept,
    _load_ledger,
    _match_row,
    _restore,
    _revision,
    _rows,
    _sha256,
    _verify_written,
    canonical_module_value,
)
from .ledger_normalize import normalization_warnings
from .patch_ops import (
    _apply_changes,
    _check_cas,
    _check_patch_shape,
    _frozen_violation,
    _jsonable,
    _normalize_changes,
    _status_transition_problem,
)




WRITE_OPERATIONS = (
    "requirement-create",
    "requirement-update",
    "module-create",
    "entity-patch",
    "write-preview",
    "validate-entity",
    "ledger-normalize",
)



# 模块是台账里唯一没有 revision 的实体：只允许这三种状态，避免页面按未知状态渲染。
_MODULE_STATUSES: frozenset[str] = frozenset({"draft", "active", "deferred"})



# ---------------------------------------------------------------------------
# 路径与锁
# ---------------------------------------------------------------------------








# ---------------------------------------------------------------------------
# 序列化 / 校验辅助
# ---------------------------------------------------------------------------






























# ---------------------------------------------------------------------------
# 变更归一化
# ---------------------------------------------------------------------------












# ---------------------------------------------------------------------------
# 行级校验
# ---------------------------------------------------------------------------
def _ledger_data_for_entity(project: Path, entity: str) -> tuple[Path, dict[str, Any]]:
    spec = get_entity(entity)
    path = spec.ledger_path(project)
    return path, _load_ledger(path, spec.yaml_key)


# ---------------------------------------------------------------------------
# journal 与幂等
# ---------------------------------------------------------------------------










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
    resolved = entity_for_key(key) if not entity else None
    entity_name = entity or (resolved.entity_name if resolved is not None else "")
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
            text = dump_ledger_text(data, text_before)
            atomic_write_text(target, text)
            _verify_written(target, data)
            if not header_comment_block_kept(text_before, text):
                raise WriteError(
                    "VALIDATION",
                    "写入丢掉了台账头部注释块，已回滚",
                    {"path": str(target), "header": header_comment_block(text_before)},
                )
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
    summary: str = "",
) -> dict[str, Any]:
    if entity == "requirement":
        raise WriteError(
            "REQUIREMENT_VERSION_REQUIRED",
            "需求写入必须使用不可变版本入口，禁止通过通用 patch 修改需求",
            {"entity": entity, "entityId": entity_id},
        )
    path = spec.ledger_path(project)
    with write_lock(project):
        replayed = _find_idempotent(
            project, idempotency_key or "", entity=entity, entity_id=entity_id, op=op
        )
        if replayed is not None:
            return replayed
        data = _load_ledger(path, spec.yaml_key)
        rows = _rows(data, spec.yaml_key)
        target = _match_row(rows, spec.id_field, entity_id)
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
        _check_patch_shape(spec, normalized)
        for key in ("module", "module_id"):
            if key in normalized:
                normalized[key] = canonical_module_value(project, normalized[key])
        problem = _status_transition_problem(spec, target, normalized)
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
        violation = _frozen_violation(spec, target, normalized, entity_id)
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
        _apply_changes(spec, target, normalized, entity_id=entity_id)
        new_revision = current + 1
        target["revision"] = new_revision
        target["updated"] = utc_now()
        target["updated_by"] = actor
        errors, warnings = spec.validate_row(target, project)
        if errors:
            raise WriteError(
                "VALIDATION",
                f"{entity} 校验失败",
                {"entity": entity, "entityId": entity_id, "errors": errors, "warnings": warnings},
            )
        updates: dict[str, Any] = {}
        if entity == "requirement":
            # 老台账可能没有 changes 段：补一段再追加，避免变更历史被静默丢弃。
            if not isinstance(data.get("changes"), list):
                data["changes"] = []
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
            key=spec.yaml_key,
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








