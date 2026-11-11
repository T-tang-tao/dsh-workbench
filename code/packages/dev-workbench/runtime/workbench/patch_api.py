"""patch 入口：实体补丁写入、写入预览与字段校验。

三个入口共用同一套形状校验 / 冻结校验 / 状态机 / CAS 语义，因此放在一起；
底层原子写入仍由 :func:`workbench.write_protocol._patch_row` 完成。
"""
from __future__ import annotations

import copy
from pathlib import Path
from typing import Any

from .entity_registry import get_entity
from .io import WriteError
from .ledger_io import _expected_revision, _load_ledger, _match_row, _revision, _rows
from .patch_ops import (
    _apply_changes,
    _check_patch_shape,
    _diff_rows,
    _jsonable,
    _normalize_changes,
    _status_transition_problem,
)
from .write_protocol import _patch_row


def _reject_requirement_patch(entity: str, entity_id: str | None = None) -> None:
    """Keep requirement writes behind the immutable-version service."""

    if entity != "requirement":
        return
    raise WriteError(
        "REQUIREMENT_VERSION_REQUIRED",
        "需求写入必须使用 requirement-versions 不可变版本入口",
        {
            "entity": "requirement",
            "entityId": str(entity_id or ""),
            "recommendedOperation": "requirement-versions",
        },
    )


def _error_entries(error: WriteError) -> list[dict[str, Any]]:
    """把 ``WriteError`` 摊平成预览/校验的 ``errors`` 条目（形状与其它校验错误一致）。"""

    detail = error.detail or {}
    entries = detail.get("errors")
    if isinstance(entries, list) and entries:
        return [dict(item) for item in entries if isinstance(item, dict)]
    return [{"field": "", "code": error.code, "message": error.message}]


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
    _reject_requirement_patch(entity_name, entity_id)
    if not entity_id:
        raise WriteError(
            "VALIDATION",
            "entityId 不能为空",
            {"errors": [{"field": "entityId", "code": "required", "message": "entityId 不能为空"}]},
        )
    spec = get_entity(entity_name)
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
    _reject_requirement_patch(entity_name, entity_id)
    if not entity_id:
        raise WriteError(
            "VALIDATION",
            "entityId 不能为空",
            {"errors": [{"field": "entityId", "code": "required", "message": "entityId 不能为空"}]},
        )
    spec = get_entity(entity_name)
    path = spec.ledger_path(project_path)
    data = _load_ledger(path, spec.yaml_key)
    target = _match_row(_rows(data, spec.yaml_key), spec.id_field, entity_id)
    if target is None:
        raise WriteError("NOT_FOUND", f"{entity_name} 不存在：{entity_id}", {"entity": entity_name, "entityId": entity_id})
    current = _revision(target)
    expected = _expected_revision(expected_revision)
    normalized = _normalize_changes(changes)
    if normalized:
        _check_patch_shape(spec, normalized)
    candidate = copy.deepcopy(target)
    apply_error: WriteError | None = None
    if normalized:
        try:
            _apply_changes(spec, candidate, normalized, entity_id=entity_id)
        except WriteError as error:
            apply_error = error
    errors, warnings = spec.validate_row(candidate, project_path)
    problem = _status_transition_problem(spec, target, normalized)
    if apply_error is not None:
        errors = _error_entries(apply_error) + errors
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
    _reject_requirement_patch(entity_name, entity_id)
    spec = get_entity(entity_name)
    entity_id = str(entity_id or "").strip()
    path = spec.ledger_path(project_path)
    data = _load_ledger(path, spec.yaml_key)
    row = _match_row(_rows(data, spec.yaml_key), spec.id_field, entity_id) if entity_id else None
    if entity_id and row is None:
        raise WriteError(
            "NOT_FOUND",
            f"{entity_name} 不存在：{entity_id}",
            {"entity": entity_name, "entityId": entity_id},
        )
    candidate = copy.deepcopy(row) if row is not None else {}
    normalized = _normalize_changes(changes)
    apply_error: WriteError | None = None
    if normalized:
        try:
            _apply_changes(spec, candidate, normalized, entity_id=entity_id)
        except WriteError as error:
            apply_error = error
    # 没有既有行时只校验「真的写进来的字段」：否则 validate-entity 会要求调用方
    # 伪造整个实体（status 等），把"检查我这几个字段"变成"先造一整行"。
    provided = set(normalized) if (row is None and normalized) else None
    shape_errors: list[dict[str, str]] = []
    if normalized:
        # 让 validate-entity 与真正写入用同一套形状校验：否则「校验通过」的入参
        # 一到 entity-patch 就被拒，调用方会以为 validate 不可信。
        try:
            _check_patch_shape(spec, normalized)
        except WriteError as error:
            shape_errors = list((error.detail or {}).get("errors") or [])
    errors, warnings = spec.validate_row(candidate, project_path, provided)
    errors = shape_errors + errors
    if apply_error is not None:
        errors = _error_entries(apply_error) + errors
    return {
        "ok": not errors,
        "entity": entity_name,
        "entityId": entity_id,
        "errors": errors,
        "warnings": warnings,
    }
