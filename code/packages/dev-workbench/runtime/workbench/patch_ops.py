"""纯 patch 算子：字段别名、patch 形状校验、CAS、冻结/状态机委派与 diff。

从 ``writes.py`` 抽出。本模块不做 I/O、不取锁、不写 journal——只把「一行台账 +
一组变更」算成「合法 / 非法」与「新行」。实体之间的差异由
:mod:`workbench.entity_registry` 提供，协议编排在 :mod:`workbench.write_protocol`。
"""
from __future__ import annotations

from typing import Any

from .entity_registry import EntitySpec
from .io import WriteError

_FIELD_ALIASES = {
    "requirementId": "requirement_id",
    "moduleId": "module_id",
    "acceptanceCriteria": "acceptance_criteria",
    "addAcceptanceCriteria": "add_acceptance_criteria",
    "removeAcceptanceCriteria": "remove_acceptance_criteria",
    "linkedRequirementIds": "linked_requirement_ids",
    "linkedFeedbackIds": "linked_feedback_ids",
    "regressionCaseIds": "regression_case_ids",
    "caseIds": "case_ids",
    "impactCaseIds": "impact_case_ids",
    "requirementIds": "requirement_ids",
    "acId": "ac_id",
    "externalUrl": "external_url",
    "updatedAt": "updated_at",
    "discoveredIn": "discovered_in",
}

_SYSTEM_FIELDS = {"revision", "updated", "updated_by", "updatedAt"}

# 三个 AC 入口写入同一张列表，只共享一套 diff 口径。
_AC_FIELDS = frozenset(
    {"acceptance_criteria", "add_acceptance_criteria", "remove_acceptance_criteria"}
)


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


def _normalize_ac_entries(value: Any, *, field: str = "acceptance_criteria") -> list[dict[str, Any]]:
    if not isinstance(value, list):
        raise WriteError(
            "VALIDATION",
            f"{field} 必须是数组",
            {"errors": [{"field": field, "code": "invalid_type", "message": "必须是数组"}]},
        )
    entries: list[dict[str, Any]] = []
    for item in value:
        if isinstance(item, str):
            entries.append({"text": item})
            continue
        if not isinstance(item, dict):
            raise WriteError(
                "VALIDATION",
                f"{field} 条目必须是对象或字符串",
                {"errors": [{"field": field, "code": "invalid_type", "message": "条目必须是对象"}]},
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
        if name in ("acceptance_criteria", "add_acceptance_criteria"):
            normalized[name] = _normalize_ac_entries(value, field=name)
        elif name == "remove_acceptance_criteria":
            if not isinstance(value, list):
                raise WriteError(
                    "VALIDATION",
                    "remove_acceptance_criteria 必须是数组",
                    {
                        "errors": [
                            {
                                "field": "remove_acceptance_criteria",
                                "code": "invalid_type",
                                "message": "必须是 ac_id 字符串数组",
                            }
                        ]
                    },
                )
            normalized[name] = [str(item).strip() for item in value if str(item).strip()]
        else:
            normalized[name] = value
    return normalized


def _check_patch_shape(spec: EntitySpec, changes: dict[str, Any]) -> None:
    """拒绝未知字段与非法字段类型。"""

    allowed = spec.patch_fields
    errors: list[dict[str, str]] = []
    for field, value in changes.items():
        if field not in allowed:
            errors.append(
                {
                    "field": field,
                    "code": "unknown_field",
                    "message": (
                        f"{spec.entity_name} 不支持写入字段 {field}；"
                        f"可写字段：{', '.join(sorted(allowed))}"
                    ),
                }
            )
            continue
        if field in spec.string_fields and not isinstance(value, str):
            errors.append({"field": field, "code": "invalid_type", "message": f"{field} 必须是字符串"})
        if field in spec.list_fields and not isinstance(value, list):
            errors.append({"field": field, "code": "invalid_type", "message": f"{field} 必须是数组"})
    if errors:
        raise WriteError(
            "VALIDATION",
            f"{spec.entity_name} 写入字段不合法",
            {"entity": spec.entity_name, "errors": errors},
        )


def _apply_changes(
    spec: EntitySpec,
    target: dict[str, Any],
    changes: dict[str, Any],
    *,
    entity_id: str,
) -> None:
    """把变更落到既有行；实体差异（AC 合并等）由 ``spec.apply_changes`` 处理。"""

    spec.apply_changes(target, changes, entity_id=entity_id)


def _frozen_violation(
    spec: EntitySpec,
    target: dict[str, Any],
    changes: dict[str, Any],
    entity_id: str,
) -> dict[str, str] | None:
    return spec.frozen_violation(target, changes, entity_id)


def _status_transition_problem(
    spec: EntitySpec, target: dict[str, Any], changes: dict[str, Any]
) -> tuple[str, str] | None:
    return spec.status_transition_problem(target, changes)


def _diff_rows(before: dict[str, Any], after: dict[str, Any], changes: dict[str, Any]) -> list[dict[str, Any]]:
    diff: list[dict[str, Any]] = []
    ac_diffed = False
    for field in changes:
        if field in _AC_FIELDS:
            # 三个 AC 入口改的是同一张列表，diff 只按 ac_id 算一次。
            if ac_diffed:
                continue
            ac_diffed = True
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
