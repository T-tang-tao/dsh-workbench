"""需求台账的读写、ID 生成与实体校验。

本模块只负责「数据形状」：路径解析、ID 生成、行级校验与变更流水追加。
原子写、revision/CAS、journal 等写协议由 :mod:`workbench.writes` 承担，
避免 read-modify-write 逻辑散落在两个模块里。
"""
from __future__ import annotations

import re
from datetime import date
from pathlib import Path
from typing import Any, Iterable

from .catalog import (
    COVERAGE_STATUSES,
    _catalog_requirements_path,
    _extract_prefix,
    _validate_id_format,
)
from .entity_registry import EntitySpec, register
from .io import WriteError, load_data

VALID_PRIORITIES = ("P0", "P1", "P2")
VALID_RISKS = ("low", "medium", "high")
VALID_REQUIREMENT_STATUSES = COVERAGE_STATUSES
VALID_AC_STATUSES = COVERAGE_STATUSES
# 新建需求的验收标准必须是「给定…当…则…」句式；既有 active 需求只做 warning，
# 否则历史台账里不合句式的 AC 会让整条需求无法再被任何写工具更新。
AC_TEXT_PATTERN = re.compile(r"给定.*?当.*?则", re.S)
DEFAULT_PREFIX = "REQ"
_AC_NUMBER_RE = re.compile(r"-AC-(\d+)$")


def requirements_ledger_path(project: Path | str) -> Path:
    """解析需求台账路径：``assets.requirements`` 优先，退化为既有目录约定。"""

    return _catalog_requirements_path(Path(project).resolve())


def load_requirements_ledger(project: Path | str) -> tuple[Path, dict[str, Any]]:
    """读取需求台账，返回 ``(path, data)``；缺失时返回可直接写入的空骨架。"""

    path = requirements_ledger_path(project)
    data = load_data(path, None)
    if not isinstance(data, dict):
        data = {}
    if not isinstance(data.get("requirements"), list):
        data["requirements"] = []
    return path, data


def requirement_rows(data: dict[str, Any]) -> list[dict[str, Any]]:
    rows = data.get("requirements")
    if not isinstance(rows, list):
        return []
    return [row for row in rows if isinstance(row, dict)]


def list_requirements(project: Path | str) -> list[dict[str, Any]]:
    _, data = load_requirements_ledger(project)
    return requirement_rows(data)


def project_prefix(project: Path | str) -> str:
    prefix = _extract_prefix(Path(project).resolve())
    return prefix or DEFAULT_PREFIX


def module_ids(data: dict[str, Any]) -> list[str]:
    modules = data.get("modules")
    if not isinstance(modules, list):
        return []
    ids: list[str] = []
    for item in modules:
        if isinstance(item, dict):
            value = str(item.get("module_id") or "").strip()
            if value:
                ids.append(value)
    return ids


def _ascii_domain(module_id: str) -> str:
    """把 module_id 归一成 ASCII domain 段；中文等非 ASCII 模块退化为 ``REQ``。"""

    domain = re.sub(r"[^A-Za-z0-9]+", "", str(module_id or "")).upper()
    if not domain:
        return "REQ"
    if not domain[0].isalpha():
        domain = f"R{domain}"
    return domain


def _next_sequence(existing: Iterable[str], head: str) -> int:
    pattern = re.compile(rf"^{re.escape(head)}-(\d+)$")
    highest = 0
    for value in existing:
        match = pattern.match(str(value or ""))
        if match:
            highest = max(highest, int(match.group(1)))
    return highest + 1


def generate_requirement_id(project: Path | str, module_id: str, rows: Iterable[dict[str, Any]]) -> str:
    """生成 ``<PREFIX>-<DOMAIN>-<NNN>`` 形态的新需求 ID。"""

    prefix = project_prefix(project)
    domain = _ascii_domain(module_id)
    existing = [str(row.get("requirement_id") or "") for row in rows]
    sequence = _next_sequence(existing, f"{prefix}-{domain}")
    return f"{prefix}-{domain}-{sequence:03d}"


def next_ac_id(requirement_id: str, used: Iterable[str] = ()) -> str:
    """生成需求下属的 ``<requirement_id>-AC-<NNN>`` 验收标准 ID。"""

    highest = 0
    for value in used:
        match = _AC_NUMBER_RE.search(str(value or ""))
        if match:
            highest = max(highest, int(match.group(1)))
    return f"{requirement_id}-AC-{highest + 1:03d}"


def _entry_text(entry: Any) -> str:
    if isinstance(entry, str):
        return entry.strip()
    if isinstance(entry, dict):
        return str(entry.get("text") or "").strip()
    return ""


def build_acceptance_criteria(
    requirement_id: str,
    entries: Iterable[Any],
    *,
    existing: Iterable[dict[str, Any]] = (),
) -> list[dict[str, Any]]:
    """把外部入参（字符串或 AC 字典）转成规范 AC 列表。"""

    existing_rows = [row for row in existing if isinstance(row, dict)]
    used = [str(row.get("ac_id") or "") for row in existing_rows]
    criteria: list[dict[str, Any]] = []
    for entry in entries or []:
        text = _entry_text(entry)
        supplied_id = ""
        status = "draft"
        if isinstance(entry, dict):
            supplied_id = str(entry.get("ac_id") or entry.get("acId") or "").strip()
            status = str(entry.get("status") or "draft").strip() or "draft"
        ac_id = supplied_id or next_ac_id(requirement_id, used)
        used.append(ac_id)
        criteria.append({"ac_id": ac_id, "text": text, "status": status})
    return criteria


def _error(field: str, code: str, message: str) -> dict[str, str]:
    return {"field": field, "code": code, "message": message}


def validate_requirement_row(
    row: dict[str, Any],
    *,
    modules: Iterable[str] = (),
    prefix: str | None = None,
    strict_ac_text: bool = False,
) -> tuple[list[dict[str, str]], list[dict[str, str]]]:
    """校验一条需求行，返回 ``(errors, warnings)``。

    ``strict_ac_text`` 为真时 AC 必须是「给定…当…则…」句式（新建需求用）；
    否则只记 warning，保证历史台账仍可被写工具更新。
    """

    errors: list[dict[str, str]] = []
    warnings: list[dict[str, str]] = []

    requirement_id = str(row.get("requirement_id") or "").strip()
    id_error = _validate_id_format(requirement_id, "requirement", prefix)
    if id_error:
        errors.append(_error("requirement_id", "invalid_id", id_error))

    title = str(row.get("title") or "").strip()
    if not title:
        errors.append(_error("title", "required", "title 不能为空"))

    module_id = str(row.get("module_id") or "").strip()
    if not module_id:
        errors.append(_error("module_id", "required", "module_id 不能为空"))
    else:
        known = [str(value) for value in modules if value]
        if known and module_id not in known:
            errors.append(_error("module_id", "unknown_module", f"模块不存在：{module_id}"))

    priority = str(row.get("priority") or "").strip()
    if not priority:
        errors.append(_error("priority", "required", "priority 不能为空"))
    elif priority not in VALID_PRIORITIES:
        errors.append(_error("priority", "invalid_enum", f"priority 必须是 {'/'.join(VALID_PRIORITIES)}：{priority!r}"))

    risk = str(row.get("risk") or "").strip()
    if not risk:
        errors.append(_error("risk", "required", "risk 不能为空"))
    elif risk not in VALID_RISKS:
        errors.append(_error("risk", "invalid_enum", f"risk 必须是 {'/'.join(VALID_RISKS)}：{risk!r}"))

    status = str(row.get("status") or "").strip()
    if not status:
        errors.append(_error("status", "required", "status 不能为空"))
    elif status not in VALID_REQUIREMENT_STATUSES:
        errors.append(_error("status", "invalid_enum", f"status 非法：{status!r}"))

    description = str(row.get("description") or "").strip()
    if not description:
        warnings.append(_error("description", "empty", "description 为空，建议补齐四段正文"))

    criteria = row.get("acceptance_criteria")
    if not isinstance(criteria, list) or not criteria:
        errors.append(_error("acceptance_criteria", "required", "acceptance_criteria 至少需要 1 条"))
        return errors, warnings

    for index, criterion in enumerate(criteria):
        field = f"acceptance_criteria[{index}]"
        if not isinstance(criterion, dict):
            errors.append(_error(field, "invalid_type", "acceptance_criteria 条目必须是对象"))
            continue
        ac_id = str(criterion.get("ac_id") or "").strip()
        ac_error = _validate_id_format(ac_id, "ac", prefix)
        if ac_error:
            errors.append(_error(f"{field}.ac_id", "invalid_id", ac_error))
        elif requirement_id and not ac_id.startswith(f"{requirement_id}-AC-"):
            errors.append(_error(f"{field}.ac_id", "invalid_id", f"ac_id 必须挂在需求 {requirement_id} 下：{ac_id!r}"))
        text = str(criterion.get("text") or "").strip()
        if not text:
            errors.append(_error(f"{field}.text", "required", "AC 正文不能为空"))
        elif strict_ac_text and not AC_TEXT_PATTERN.search(text):
            errors.append(_error(f"{field}.text", "invalid_format", "AC 正文必须写成「给定…当…则…」"))
        elif not strict_ac_text and not AC_TEXT_PATTERN.search(text):
            warnings.append(_error(f"{field}.text", "format_warning", "AC 正文不是「给定…当…则…」句式"))
        ac_status = str(criterion.get("status") or "").strip()
        if not ac_status:
            errors.append(_error(f"{field}.status", "required", "AC status 不能为空"))
        elif ac_status not in VALID_AC_STATUSES:
            errors.append(_error(f"{field}.status", "invalid_enum", f"AC status 非法：{ac_status!r}"))

    return errors, warnings


def new_requirement_row(
    *,
    requirement_id: str,
    payload: dict[str, Any],
    actor: str,
    updated: str,
) -> dict[str, Any]:
    """按台账既有字段顺序构造一条新需求行。"""

    priority = str(payload.get("priority") or "P1").strip().upper() or "P1"
    risk = str(payload.get("risk") or "medium").strip().lower() or "medium"
    status = str(payload.get("status") or "draft").strip().lower() or "draft"
    entries = payload.get("acceptanceCriteria")
    if entries is None:
        entries = payload.get("acceptance_criteria")
    criteria = build_acceptance_criteria(requirement_id, entries or [])
    row: dict[str, Any] = {
        "requirement_id": requirement_id,
        "title": str(payload.get("title") or "").strip(),
        "module_id": str(payload.get("moduleId") or payload.get("module_id") or "").strip(),
        "priority": priority,
        "risk": risk,
        "status": status,
        "source": str(payload.get("source") or "").strip(),
        "description": str(payload.get("description") or "").strip(),
        "acceptance_criteria": criteria,
        "revision": 1,
        "updated": updated,
        "updated_by": actor,
    }
    impact = payload.get("impactCaseIds")
    if impact is None:
        impact = payload.get("impact_case_ids")
    if impact is not None:
        row["impact_case_ids"] = normalize_impact_case_ids(impact)
    return row


def append_change(
    data: dict[str, Any],
    *,
    requirement_id: str,
    actor: str,
    action: str,
    from_status: str = "",
    to_status: str = "",
    summary: str = "",
    source: str = "",
) -> None:
    """向需求台账的 ``changes`` 追加上层变更流水（仅需求实体使用）。"""

    changes = data.get("changes")
    if not isinstance(changes, list):
        return
    changes.append(
        {
            "date": date.today().isoformat(),
            "requirement_id": requirement_id,
            "actor": actor,
            "action": action,
            "from": from_status or "",
            "to": to_status or "",
            "summary": summary or "",
            "source": source or "",
        }
    )


def requirement_by_id(rows: Iterable[dict[str, Any]], requirement_id: str) -> dict[str, Any] | None:
    for row in rows:
        if str(row.get("requirement_id") or "") == requirement_id:
            return row
    return None


# ---------------------------------------------------------------------------
# 实体契约：写协议经注册中心调用这里，而不是在协议里判 ``entity == "requirement"``
# ---------------------------------------------------------------------------

REQUIREMENT_STATUS_TRANSITIONS: dict[str, frozenset[str]] = {
    "draft": frozenset({"active", "deferred"}),
    "active": frozenset({"draft", "deferred"}),
    "deferred": frozenset({"draft", "active"}),
}


def merge_acceptance_criteria(
    target: dict[str, Any],
    incoming: list[dict[str, Any]],
    *,
    requirement_id: str,
) -> None:
    """更新既有验收标准（只更新，绝不追加）。

    每个条目都必须带 ``ac_id``：缺了就是 ``VALIDATION``，指向第几条；出现 ``id``
    而没有 ``ac_id`` 时额外点名「疑似把 id 当成 ac_id」。``ac_id`` 在台账里查不到是
    ``NOT_FOUND``。历史上这里对无 ``ac_id`` 的条目静默生成新 id，于是「更新这些
    AC」被当成「追加 6 条 AC」写进台账还不报错——2026-11-10 事故的直接机制。
    要新增只能走 :func:`append_acceptance_criteria`（``addAcceptanceCriteria``）。
    """

    existing = target.get("acceptance_criteria")
    if not isinstance(existing, list):
        existing = []
    index: dict[str, dict[str, Any]] = {
        str(item.get("ac_id") or ""): item for item in existing if isinstance(item, dict)
    }
    for position, item in enumerate(incoming, start=1):
        ac_id = str(item.get("ac_id") or "").strip()
        if not ac_id:
            hint = "（发现了 id 字段：疑似把 id 当成 ac_id）" if "id" in item else ""
            message = (
                f"第 {position} 条验收标准缺少 ac_id{hint}；"
                "acceptanceCriteria 只更新已有条目，新增请用 addAcceptanceCriteria"
            )
            raise WriteError(
                "VALIDATION",
                message,
                {
                    "entityId": requirement_id,
                    "errors": [
                        {
                            "field": "acceptance_criteria.ac_id",
                            "code": "required",
                            "message": message,
                            "index": position,
                        }
                    ],
                },
            )
        current = index.get(ac_id)
        if current is None:
            raise WriteError(
                "NOT_FOUND",
                f"验收标准不存在：{ac_id}；新增请用 addAcceptanceCriteria",
                {"ac_id": ac_id, "entityId": requirement_id, "index": position},
            )
        for field, value in item.items():
            if field == "ac_id":
                continue
            if field == "text":
                value = str(value or "").strip()
            current[field] = value
    target["acceptance_criteria"] = existing


def append_acceptance_criteria(
    target: dict[str, Any],
    incoming: list[dict[str, Any]],
    *,
    requirement_id: str,
) -> None:
    """追加验收标准：唯一允许「没有 ``ac_id`` 就生成新 id」的通道。

    带 ``ac_id`` 且已存在的条目按更新处理（幂等重放同一份 payload 不会翻倍）；
    其余追加到列表尾部，``status`` 缺省 ``draft``。
    """

    existing = target.get("acceptance_criteria")
    if not isinstance(existing, list):
        existing = []
    index: dict[str, dict[str, Any]] = {
        str(item.get("ac_id") or ""): item for item in existing if isinstance(item, dict)
    }
    for position, item in enumerate(incoming, start=1):
        ac_id = str(item.get("ac_id") or "").strip()
        if not ac_id:
            ac_id = next_ac_id(requirement_id, index.keys())
        current = index.get(ac_id)
        if current is not None:
            for field, value in item.items():
                if field == "ac_id":
                    continue
                if field == "text":
                    value = str(value or "").strip()
                current[field] = value
            continue
        text = str(item.get("text") or "").strip()
        if not text:
            message = f"第 {position} 条追加的验收标准缺少 text"
            raise WriteError(
                "VALIDATION",
                message,
                {
                    "entityId": requirement_id,
                    "errors": [
                        {
                            "field": "add_acceptance_criteria.text",
                            "code": "required",
                            "message": message,
                            "index": position,
                        }
                    ],
                },
            )
        created = {
            "ac_id": ac_id,
            "text": text,
            "status": str(item.get("status") or "draft"),
        }
        existing.append(created)
        index[ac_id] = created
    target["acceptance_criteria"] = existing


def remove_acceptance_criteria(
    target: dict[str, Any],
    remove: list[str],
    *,
    requirement_id: str,
) -> None:
    """按 ``ac_id`` 删除验收标准：整笔原子，错一个 id 就一条都不删。

    两条护栏（2026-11-10 需求）：

    * 未命中的 id 一律 ``NOT_FOUND`` 并列出全部缺失 id —— 「删一半」比「没删」更难排查；
    * 删后为空一律 ``VALIDATION`` —— AC 列表为空的需求在 R8、用例追溯与覆盖率里都是坏数据。
    """

    existing = target.get("acceptance_criteria")
    existing = existing if isinstance(existing, list) else []
    wanted = [str(item).strip() for item in remove if str(item).strip()]
    if not wanted:
        return
    present = {str(item.get("ac_id") or "") for item in existing if isinstance(item, dict)}
    missing = [ac_id for ac_id in wanted if ac_id not in present]
    if missing:
        raise WriteError(
            "NOT_FOUND",
            f"验收标准不存在：{'、'.join(missing)}",
            {"entityId": requirement_id, "acIds": missing, "missing": missing},
        )
    doomed = set(wanted)
    keep = [item for item in existing if str(item.get("ac_id") or "") not in doomed]
    if not keep:
        raise WriteError(
            "VALIDATION",
            "不能删除全部验收标准：AC 列表为空的需求会破坏 R8、用例追溯与覆盖率",
            {
                "entityId": requirement_id,
                "acIds": wanted,
                "errors": [
                    {
                        "field": "acceptance_criteria",
                        "code": "empty_after_removal",
                        "message": "删除后验收标准为空，整笔拒绝",
                    }
                ],
            },
        )
    target["acceptance_criteria"] = keep


def normalize_impact_case_ids(value: Any, *, field: str = "impact_case_ids") -> list[str]:
    """需求影响用例列表：逐项校验「非空字符串」，报错指出第几项。

    这里只判形状，不查用例是否存在——存在性归 ``audit``（写入口放行、审计出
    ``[INVALID_REF]``），否则新建需求时无法引用尚未落盘的用例。
    """

    if not isinstance(value, list):
        raise WriteError(
            "VALIDATION",
            f"{field} 必须是数组",
            {
                "errors": [
                    {
                        "field": field,
                        "code": "invalid_type",
                        "message": "必须是 case_id 字符串数组",
                    }
                ]
            },
        )
    entries: list[str] = []
    errors: list[dict[str, str]] = []
    for index, item in enumerate(value):
        slot = f"{field}[{index}]"
        if not isinstance(item, str):
            errors.append(
                {
                    "field": slot,
                    "code": "invalid_type",
                    "message": f"第 {index + 1} 项必须是 case_id 字符串",
                }
            )
            continue
        text = item.strip()
        if not text:
            errors.append({"field": slot, "code": "empty", "message": f"第 {index + 1} 项为空"})
            continue
        entries.append(text)
    if errors:
        raise WriteError("VALIDATION", f"{field} 元素不合法", {"errors": errors})
    return entries


class _RequirementEntity(EntitySpec):
    """需求台账实体：AC 合并、正文冻结与状态机都归这里。"""

    entity_name = "requirement"
    yaml_key = "requirements"
    id_field = "requirement_id"
    supports_acceptance_criteria = True
    patch_fields = frozenset(
        {
            "title",
            "module_id",
            "priority",
            "risk",
            "source",
            "description",
            "status",
            "acceptance_criteria",
            "add_acceptance_criteria",
            "remove_acceptance_criteria",
            "impact_case_ids",
        }
    )

    def ledger_path(self, project: Path) -> Path:
        return requirements_ledger_path(project)

    def validate_row(
        self,
        row: dict[str, Any],
        project: Path,
        provided: set[str] | None = None,
    ) -> tuple[list[dict[str, str]], list[dict[str, str]]]:
        _, data = load_requirements_ledger(project)
        return validate_requirement_row(
            row,
            modules=module_ids(data),
            prefix=project_prefix(project),
            strict_ac_text=False,
        )

    def status_transition_problem(
        self, target: dict[str, Any], changes: dict[str, Any]
    ) -> tuple[str, str] | None:
        if "status" not in changes:
            return None
        before = str(target.get("status") or "draft")
        after = str(changes.get("status") or "")
        if after == before:
            return None
        allowed = REQUIREMENT_STATUS_TRANSITIONS.get(before)
        if allowed is None or after not in allowed:
            allowed_text = "/".join(sorted(allowed or [])) or "（无）"
            return (
                "invalid_transition",
                f"需求状态不允许 {before} → {after}；允许：{before} → {allowed_text}",
            )
        return None

    def frozen_violation(
        self, target: dict[str, Any], changes: dict[str, Any], entity_id: str
    ) -> dict[str, str] | None:
        """active 需求正文冻结：改 description 或既有 AC 的 text 都拒绝。"""

        if str(target.get("status") or "") != "active":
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
        removals = changes.get("remove_acceptance_criteria")
        if isinstance(removals, list) and removals:
            return {
                "field": "acceptance_criteria",
                "message": f"需求 {entity_id} 已 active，验收标准冻结，不能删除 AC",
            }
        return None

    def assign(
        self,
        target: dict[str, Any],
        field: str,
        value: Any,
        *,
        entity_id: str,
    ) -> None:
        requirement_id = str(target.get("requirement_id") or entity_id)
        if field == "acceptance_criteria":
            # 更新通道：只改有 ac_id 的既有条目，绝不静默追加。
            merge_acceptance_criteria(
                target,
                value if isinstance(value, list) else [],
                requirement_id=requirement_id,
            )
            return
        if field == "add_acceptance_criteria":
            # 追加通道：全局唯一允许生成新 ac_id 的入口。
            append_acceptance_criteria(
                target,
                value if isinstance(value, list) else [],
                requirement_id=requirement_id,
            )
            return
        if field == "remove_acceptance_criteria":
            remove_acceptance_criteria(
                target,
                value if isinstance(value, list) else [],
                requirement_id=requirement_id,
            )
            return
        if field == "impact_case_ids":
            target[field] = normalize_impact_case_ids(value)
            return
        super().assign(target, field, value, entity_id=entity_id)


REQUIREMENT_ENTITY = register(_RequirementEntity())
