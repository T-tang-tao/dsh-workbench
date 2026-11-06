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
from .io import load_data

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
    return {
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
