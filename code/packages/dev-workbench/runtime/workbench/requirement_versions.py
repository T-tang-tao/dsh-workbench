"""P0 requirement version authority.

The JSON document beside ``requirements.yaml`` is authoritative for requirement
versions, approvals, activations and execution eligibility.  The YAML ledger is
a compatibility projection.  Every mutation is serialized by the existing
project write lock and requires a revision CAS.
"""
from __future__ import annotations

import copy
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .io import WriteError, atomic_write_text, load_data, utc_now, write_json
from .journal import _append_journal
from .ledger_io import (
    _restore,
    canonical_module_value,
    dump_ledger_text,
    header_comment_block,
    header_comment_block_kept,
)
from .lock import write_lock

CONTENT_HASH_FORMAT = "requirement-content-v1"
STATE_FILE_NAME = "requirement-versions.json"
STATE_SCHEMA_VERSION = 2
EVENT_GENESIS_HASH = "0" * 64
CONTENT_FIELDS = (
    "title",
    "moduleId",
    "priority",
    "risk",
    "source",
    "description",
    "acceptanceCriteria",
)


def _state_path(project: Path | str) -> Path:
    from .requirements import requirements_ledger_path

    return requirements_ledger_path(project).parent / ".state" / STATE_FILE_NAME


def _empty_state() -> dict[str, Any]:
    return {
        "schemaVersion": STATE_SCHEMA_VERSION,
        "projectionPending": False,
        "projectionPendingIds": [],
        "requirements": {},
        "idempotency": {},
        "events": [],
        "eventCount": 0,
        "eventHeadHash": EVENT_GENESIS_HASH,
        "referenceReservations": {},
        "tombstones": {},
    }


def _load_state(project: Path | str) -> dict[str, Any]:
    path = _state_path(project)
    data = load_data(path, None)
    if data is None:
        return _empty_state()
    if not isinstance(data, dict):
        raise WriteError("STATE_SCHEMA_INVALID", "需求版本状态文件必须是 JSON 对象", {"path": str(path)})
    state = copy.deepcopy(data)
    _validate_state(state, path=path)
    return state


def _save_state(project: Path | str, state: dict[str, Any]) -> None:
    path = _state_path(project)
    _validate_state(state, path=path)
    write_json(path, state)


def _json_copy(value: Any) -> Any:
    return copy.deepcopy(value)


def _normal_text(value: Any) -> str:
    if value is None:
        return ""
    return str(value).replace("\r\n", "\n").replace("\r", "\n")


def _normalize_content(content: dict[str, Any]) -> dict[str, Any]:
    criteria = content.get("acceptanceCriteria")
    normalized_criteria: list[dict[str, str]] = []
    if isinstance(criteria, list):
        for item in criteria:
            if isinstance(item, str):
                normalized_criteria.append({"acId": "", "text": _normal_text(item)})
                continue
            if not isinstance(item, dict):
                continue
            normalized_criteria.append(
                {
                    "acId": _normal_text(item.get("acId") or item.get("ac_id")).strip(),
                    "text": _normal_text(item.get("text")),
                }
            )
    return {
        "title": _normal_text(content.get("title")),
        "moduleId": _normal_text(content.get("moduleId") or content.get("module_id")).strip(),
        "priority": _normal_text(content.get("priority")).strip(),
        "risk": _normal_text(content.get("risk")).strip(),
        "source": _normal_text(content.get("source")),
        "description": _normal_text(content.get("description")),
        "acceptanceCriteria": normalized_criteria,
    }


def compute_content_hash(content: dict[str, Any]) -> str:
    """Return the SHA-256 of the canonical requirement content."""

    canonical = _normalize_content(content)
    payload = json.dumps(canonical, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def _intent_hash(payload: dict[str, Any]) -> str:
    intent = {key: value for key, value in payload.items() if key != "idempotencyKey"}
    encoded = json.dumps(intent, ensure_ascii=False, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def _canonical_hash(value: Any) -> str:
    encoded = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def _event_hash(event: dict[str, Any]) -> str:
    return _canonical_hash({key: value for key, value in event.items() if key != "payloadHash"})


def _idempotency_record_hash(intent_hash: str, result: Any) -> str:
    return _canonical_hash({"intentHash": intent_hash, "result": result})


def _schema_invalid(message: str, path: Path, **detail: Any) -> WriteError:
    return WriteError("STATE_SCHEMA_INVALID", message, {"path": str(path), **detail})


def _event_invalid(message: str, *, event_index: int | None = None, **detail: Any) -> WriteError:
    payload = {key: value for key, value in detail.items() if value is not None}
    if event_index is not None:
        payload["eventIndex"] = event_index
    return WriteError("EVENT_LOG_INVALID", message, payload)


def _projection_invalid(message: str, requirement_id: str | None = None, **detail: Any) -> WriteError:
    payload = {key: value for key, value in detail.items() if value is not None}
    if requirement_id:
        payload["requirementId"] = requirement_id
    return WriteError("STATE_PROJECTION_INVALID", message, payload)


def _validate_idempotency(state: dict[str, Any]) -> None:
    entries = state.get("idempotency")
    if not isinstance(entries, dict):
        raise _schema_invalid("idempotency 必须是 JSON 对象", _state_path_from_detail(state))
    for key, entry in entries.items():
        if not isinstance(key, str) or not isinstance(entry, dict):
            raise WriteError("IDEMPOTENCY_RECORD_INVALID", "幂等记录结构无效", {"idempotencyKey": key})
        intent_hash = entry.get("intentHash")
        record_hash = entry.get("recordHash")
        if (
            not isinstance(intent_hash, str)
            or len(intent_hash) != 64
            or not isinstance(entry.get("result"), dict)
            or record_hash != _idempotency_record_hash(intent_hash, entry.get("result"))
        ):
            raise WriteError(
                "IDEMPOTENCY_RECORD_INVALID",
                "幂等记录摘要不一致",
                {"idempotencyKey": key},
            )


def _state_path_from_detail(state: dict[str, Any]) -> Path:
    stored = state.get("_statePath")
    return Path(stored) if isinstance(stored, str) else Path(STATE_FILE_NAME)


def _new_projected_requirement(requirement_id: str) -> dict[str, Any]:
    return {
        "requirementId": requirement_id,
        "revision": 0,
        "activeVersionId": None,
        "latestVersionId": None,
        "versions": {},
        "executionEligibility": {},
    }


def _project_events(state: dict[str, Any], path: Path) -> dict[str, Any]:
    events = state.get("events")
    if not isinstance(events, list):
        raise _schema_invalid("events 必须是 JSON 数组", path)
    if state.get("eventCount") != len(events):
        raise _event_invalid("事件数量与状态锚点不一致")

    projected: dict[str, dict[str, Any]] = {}
    previous_hash = EVENT_GENESIS_HASH
    for index, event in enumerate(events):
        if not isinstance(event, dict):
            raise _event_invalid("事件必须是 JSON 对象", event_index=index)
        sequence = index + 1
        expected_event_id = f"RVE-{sequence:08d}"
        if event.get("sequence") != sequence or event.get("eventId") != expected_event_id:
            raise _event_invalid("事件序号或 ID 不连续", event_index=index)
        if event.get("previousEventHash") != previous_hash:
            raise _event_invalid("事件前序 Hash 不连续", event_index=index)
        payload_hash = event.get("payloadHash")
        if not isinstance(payload_hash, str) or payload_hash != _event_hash(event):
            raise _event_invalid("事件载荷 Hash 不一致", event_index=index)

        event_type = event.get("type")
        requirement_id = event.get("requirementId")
        requirement_revision = event.get("requirementRevision")
        if not isinstance(event_type, str) or not isinstance(requirement_id, str) or not requirement_id:
            raise _event_invalid("事件缺少 type 或 requirementId", event_index=index)
        if isinstance(requirement_revision, bool) or not isinstance(requirement_revision, int):
            raise _event_invalid("事件缺少有效 requirementRevision", event_index=index)
        if not isinstance(event.get("actor"), str) or not isinstance(event.get("occurredAt"), str):
            raise _event_invalid("事件缺少 actor 或 occurredAt", event_index=index)

        req = projected.get(requirement_id)
        if event_type in {"draft.created", "draft.restored"}:
            if req is None:
                if event_type != "draft.created" or requirement_revision != 1:
                    raise _event_invalid("新需求必须从 Draft 1 开始", event_index=index)
                req = _new_projected_requirement(requirement_id)
                projected[requirement_id] = req
            if requirement_revision != req["revision"] + 1:
                raise _event_invalid("Draft 事件 revision 不连续", event_index=index)
            version_id = event.get("requirementVersionId")
            content_hash = event.get("contentHash")
            source_version_id = event.get("sourceVersionId")
            base_version_id = event.get("baseVersionId")
            if base_version_id is not None and (event_type != "draft.created" or base_version_id != req.get("latestVersionId") or base_version_id not in req["versions"]):
                raise _event_invalid("修订基线与最新版本不一致", event_index=index)
            created_by = event.get("createdBy")
            created_at = event.get("createdAt")
            legacy_confirmed = event.get("legacyMigrationConfirmed")
            if (
                not isinstance(version_id, str)
                or not version_id
                or version_id in req["versions"]
                or not isinstance(content_hash, str)
                or event.get("contentHashFormat") != CONTENT_HASH_FORMAT
                or not isinstance(created_by, str)
                or not isinstance(created_at, str)
                or not isinstance(legacy_confirmed, bool)
            ):
                raise _event_invalid("Draft 事件载荷不完整或版本 ID 重复", event_index=index)
            if event_type == "draft.created" and source_version_id is not None:
                raise _event_invalid("draft.created 不得携带来源版本", event_index=index)
            if event_type == "draft.restored":
                source = req["versions"].get(source_version_id) if isinstance(source_version_id, str) else None
                if source is None or source.get("contentHash") != content_hash:
                    raise _event_invalid("draft.restored 来源版本或内容 Hash 无效", event_index=index)
            version = {
                "requirementVersionId": version_id,
                "requirementId": requirement_id,
                "contentHash": content_hash,
                "contentHashFormat": event.get("contentHashFormat"),
                "status": "draft",
                "createdAt": created_at,
                "createdBy": created_by,
                "sourceVersionId": source_version_id,
                "baseVersionId": base_version_id,
                "legacyMigrationConfirmed": legacy_confirmed,
                "approvals": [],
                "activation": None,
                "supersededByVersionId": None,
                "supersededAt": None,
            }
            req["versions"][version_id] = version
            req["revision"] = requirement_revision
            req["latestVersionId"] = version_id
            previous_hash = payload_hash
            continue

        if req is None:
            raise _event_invalid("生命周期事件引用了未知需求", event_index=index)
        version_id = event.get("requirementVersionId")
        version = req["versions"].get(version_id) if isinstance(version_id, str) else None
        if version is None:
            raise _event_invalid("生命周期事件引用了未知版本", event_index=index)
        if event.get("contentHash") != version.get("contentHash"):
            raise _event_invalid("生命周期事件的内容 Hash 与版本不一致", event_index=index)

        if event_type == "approval.recorded":
            if requirement_revision != req["revision"] + 1 or version.get("status") not in {"draft", "review"}:
                raise _event_invalid("审批事件 revision 或版本状态无效", event_index=index)
            approval_id = event.get("approvalId")
            reviewer = event.get("reviewer")
            reason = event.get("reason")
            approved_at = event.get("approvedAt")
            if (
                event.get("decision") != "approved"
                or not isinstance(approval_id, str)
                or any(item.get("approvalId") == approval_id for item in version["approvals"])
                or not isinstance(reviewer, str)
                or not reviewer
                or not isinstance(reason, str)
                or not isinstance(approved_at, str)
            ):
                raise _event_invalid("审批事件载荷无效或 approvalId 重复", event_index=index)
            version["approvals"].append(
                {
                    "approvalId": approval_id,
                    "decision": "approved",
                    "requirementId": requirement_id,
                    "requirementVersionId": version_id,
                    "contentHash": version["contentHash"],
                    "requirementRevision": requirement_revision,
                    "reviewer": reviewer,
                    "reason": reason,
                    "approvedAt": approved_at,
                }
            )
            version["status"] = "review"
            req["revision"] = requirement_revision
        elif event_type == "version.activated":
            if requirement_revision != req["revision"] + 1 or version.get("status") != "review":
                raise _event_invalid("启用事件 revision 或版本状态无效", event_index=index)
            approval_id = event.get("approvalId")
            if not any(item.get("approvalId") == approval_id for item in version["approvals"]):
                raise _event_invalid("启用事件引用了未知审批", event_index=index)
            previous_version_id = event.get("previousVersionId")
            if previous_version_id != req["activeVersionId"]:
                raise _event_invalid("启用事件的 previousVersionId 与 Active 指针不一致", event_index=index)
            if previous_version_id:
                previous = req["versions"].get(previous_version_id)
                if previous is None or previous.get("status") != "active":
                    raise _event_invalid("启用事件引用了无效的旧 Active 版本", event_index=index)
                previous["status"] = "superseded"
                previous["supersededByVersionId"] = version_id
                previous["supersededAt"] = event.get("supersededAt")
            activated_at = event.get("activatedAt")
            activated_by = event.get("activatedBy")
            if not isinstance(activated_at, str) or not isinstance(activated_by, str):
                raise _event_invalid("启用事件缺少 activatedAt 或 activatedBy", event_index=index)
            version["status"] = "active"
            version["activation"] = {
                "activatedAt": activated_at,
                "activatedBy": activated_by,
                "approvalId": approval_id,
                "evidence": _json_copy(event.get("evidence")),
            }
            req["activeVersionId"] = version_id
            req["latestVersionId"] = version_id
            req["revision"] = requirement_revision
        elif event_type == "activation.delivery_pending":
            if requirement_revision != req["revision"]:
                raise _event_invalid("待投递事件 revision 不匹配", event_index=index)
            if req["activeVersionId"] != version_id:
                raise _event_invalid("待投递事件目标不是当前 Active 版本", event_index=index)
            if event.get("deliveryProvider") != "superagent":
                raise _event_invalid("待投递事件 provider 无效", event_index=index)
        else:
            raise _event_invalid("未知生命周期事件类型", event_index=index, eventType=event_type)
        previous_hash = payload_hash

    if state.get("eventHeadHash") != previous_hash:
        raise _event_invalid("事件头 Hash 与状态锚点不一致")
    return projected


def _validate_state(state: dict[str, Any], *, path: Path) -> None:
    if state.get("schemaVersion") != STATE_SCHEMA_VERSION:
        raise _schema_invalid("需求版本状态 schemaVersion 不受支持", path)
    if not isinstance(state.get("projectionPending"), bool):
        raise _schema_invalid("projectionPending 必须是布尔值", path)
    for field in ("requirements", "idempotency", "referenceReservations", "tombstones"):
        if not isinstance(state.get(field), dict):
            raise _schema_invalid(f"{field} 必须是 JSON 对象", path)
    pending_ids = state.get("projectionPendingIds")
    if pending_ids is not None and (not isinstance(pending_ids, list) or any(not isinstance(item, str) or item not in state["requirements"] for item in pending_ids)
        or len(set(pending_ids)) != len(pending_ids) or bool(pending_ids) != state["projectionPending"]):
        raise _schema_invalid("projectionPendingIds 与需求或待投影状态不一致", path)
    if not isinstance(state.get("events"), list):
        raise _schema_invalid("events 必须是 JSON 数组", path)
    if isinstance(state.get("eventCount"), bool) or not isinstance(state.get("eventCount"), int):
        raise _schema_invalid("eventCount 必须是非负整数", path)
    if not isinstance(state.get("eventHeadHash"), str) or len(state["eventHeadHash"]) != 64:
        raise _schema_invalid("eventHeadHash 必须是 SHA256", path)

    _validate_idempotency({**state, "_statePath": str(path)})
    projected = _project_events(state, path)
    actual_requirements = state["requirements"]
    if set(actual_requirements) != set(projected):
        raise _projection_invalid("需求集合与事件投影不一致")

    lifecycle_fields = (
        "requirementVersionId",
        "requirementId",
        "contentHash",
        "contentHashFormat",
        "status",
        "createdAt",
        "createdBy",
        "sourceVersionId",
        "baseVersionId",
        "legacyMigrationConfirmed",
        "approvals",
        "activation",
        "supersededByVersionId",
        "supersededAt",
    )
    for requirement_id, expected in projected.items():
        actual = actual_requirements.get(requirement_id)
        if not isinstance(actual, dict):
            raise _projection_invalid("需求投影结构无效", requirement_id)
        for field in ("requirementId", "revision", "activeVersionId", "latestVersionId"):
            if actual.get(field) != expected[field]:
                raise _projection_invalid(f"需求投影字段 {field} 与事件不一致", requirement_id, field=field)
        if not isinstance(actual.get("versions"), dict) or not isinstance(actual.get("executionEligibility"), dict):
            raise _projection_invalid("需求版本或执行资格容器无效", requirement_id)
        if set(actual["versions"]) != set(expected["versions"]):
            raise _projection_invalid("版本集合与事件投影不一致", requirement_id)
        for version_id, expected_version in expected["versions"].items():
            actual_version = actual["versions"].get(version_id)
            if not isinstance(actual_version, dict):
                raise _projection_invalid("版本投影结构无效", requirement_id, requirementVersionId=version_id)
            _assert_version_intact(actual_version)
            if actual_version.get("requirementVersionId") != version_id:
                raise _projection_invalid("版本 ID 与键不一致", requirement_id, requirementVersionId=version_id)
            for field in lifecycle_fields:
                if actual_version.get(field) != expected_version.get(field):
                    raise _projection_invalid(
                        f"版本生命周期字段 {field} 与事件投影不一致",
                        requirement_id,
                        requirementVersionId=version_id,
                        field=field,
                    )


def _idempotency_result(state: dict[str, Any], key: str, intent_hash: str) -> dict[str, Any] | None:
    if not key:
        return None
    entry = state["idempotency"].get(key)
    if not isinstance(entry, dict):
        return None
    if entry.get("intentHash") != intent_hash:
        raise WriteError(
            "IDEMPOTENCY_CONFLICT",
            "同一幂等键携带了不同请求内容",
            {"idempotencyKey": key},
        )
    result = _json_copy(entry.get("result"))
    if isinstance(result, dict):
        result["replayed"] = True
        return result
    return None


def _remember_idempotency(
    state: dict[str, Any], key: str, intent_hash: str, result: dict[str, Any]
) -> None:
    if not key:
        return
    stored = _json_copy(result)
    stored["replayed"] = False
    state["idempotency"][key] = {
        "intentHash": intent_hash,
        "result": stored,
        "recordHash": _idempotency_record_hash(intent_hash, stored),
    }


def _expected_revision(payload: dict[str, Any], *, missing_code: str = "REVISION_REQUIRED") -> int:
    value = payload.get("expectedRevision")
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise WriteError(
            missing_code,
            "expectedRevision 必须是大于等于 0 的整数",
            {"errors": [{"field": "expectedRevision", "code": "required", "message": "缺少有效 expectedRevision"}]},
        )
    return value


def _idempotency_key(payload: dict[str, Any]) -> str:
    key = str(payload.get("idempotencyKey") or "").strip()
    if not key:
        raise WriteError(
            "IDEMPOTENCY_REQUIRED",
            "idempotencyKey 不能为空",
            {"errors": [{"field": "idempotencyKey", "code": "required", "message": "缺少 idempotencyKey"}]},
        )
    return key


def _check_revision(current: int, expected: int, requirement_id: str) -> None:
    if current != expected:
        raise WriteError(
            "CAS_CONFLICT",
            f"需求 {requirement_id} 的 revision 已变化",
            {"requirementId": requirement_id, "expectedRevision": expected, "currentRevision": current},
        )


def _assert_version_intact(version: dict[str, Any]) -> None:
    content = version.get("content")
    version_id = str(version.get("requirementVersionId") or "")
    if not isinstance(content, dict) or compute_content_hash(content) != version.get("contentHash"):
        raise WriteError(
            "VERSION_IMMUTABLE",
            "历史版本内容与不可变 Hash 不一致",
            {"requirementVersionId": version_id},
        )


def _raise_deleted_if_tombstoned(state: dict[str, Any], requirement_id: str) -> None:
    tombstone = state.get("tombstones", {}).get(requirement_id)
    if isinstance(tombstone, dict):
        raise WriteError(
            "REQUIREMENT_DELETED",
            f"需求已删除：{requirement_id}",
            {"requirementId": requirement_id, "tombstone": _json_copy(tombstone)},
        )


def _content_from_row(row: dict[str, Any]) -> dict[str, Any]:
    entries = row.get("acceptance_criteria")
    criteria: list[dict[str, str]] = []
    if isinstance(entries, list):
        for item in entries:
            if isinstance(item, dict):
                criteria.append(
                    {
                        "acId": str(item.get("ac_id") or item.get("acId") or "").strip(),
                        "text": str(item.get("text") or ""),
                    }
                )
    return _normalize_content(
        {
            "title": row.get("title"),
            "moduleId": row.get("module_id") or row.get("moduleId"),
            "priority": row.get("priority"),
            "risk": row.get("risk"),
            "source": row.get("source"),
            "description": row.get("description"),
            "acceptanceCriteria": criteria,
        }
    )


def _row_from_content(requirement_id: str, content: dict[str, Any], *, status: str, revision: int, actor: str) -> dict[str, Any]:
    normalized = _normalize_content(content)
    return {
        "requirement_id": requirement_id,
        "title": normalized["title"].strip(),
        "module_id": normalized["moduleId"],
        "priority": normalized["priority"],
        "risk": normalized["risk"],
        "status": status,
        "source": normalized["source"].strip(),
        "description": normalized["description"].strip(),
        "acceptance_criteria": [
            {"ac_id": item["acId"], "text": item["text"].strip(), "status": status}
            for item in normalized["acceptanceCriteria"]
        ],
        "revision": revision,
        "updated": utc_now(),
        "updated_by": actor,
    }

def _ledger_parts(project: Path | str) -> tuple[Path, dict[str, Any]]:
    from .requirements import load_requirements_ledger

    return load_requirements_ledger(project)


def _yaml_row(project: Path | str, requirement_id: str) -> dict[str, Any] | None:
    from .requirements import requirement_by_id, requirement_rows

    _, data = _ledger_parts(project)
    return requirement_by_id(requirement_rows(data), requirement_id)


def _canonical_content(project: Path | str, content: dict[str, Any]) -> dict[str, Any]:
    from .ledger_io import canonical_module_value

    normalized = _normalize_content(content)
    if normalized["moduleId"]:
        normalized["moduleId"] = canonical_module_value(Path(project), normalized["moduleId"])
    return normalized


def _validate_content(
    project: Path | str, requirement_id: str, content: dict[str, Any], *, strict_ac_text: bool
) -> tuple[list[dict[str, str]], list[dict[str, str]]]:
    from .requirements import module_ids, project_prefix, validate_requirement_row

    _, data = _ledger_parts(project)
    row = _row_from_content(requirement_id, content, status="draft", revision=1, actor="validator")
    return validate_requirement_row(
        row,
        modules=module_ids(data),
        prefix=project_prefix(project),
        strict_ac_text=strict_ac_text,
    )


def _raise_validation(requirement_id: str, errors: list[dict[str, str]], warnings: list[dict[str, str]]) -> None:
    raise WriteError(
        "VALIDATION",
        "需求版本校验失败",
        {"entity": "requirement", "entityId": requirement_id, "errors": errors, "warnings": warnings},
    )


def _all_requirement_ids(project: Path | str, state: dict[str, Any]) -> list[str]:
    from .requirements import list_requirements

    values = {str(row.get("requirement_id") or "") for row in list_requirements(project)}
    values.update(str(key) for key in state["requirements"])
    return sorted(value for value in values if value)


def _next_version_id(req_state: dict[str, Any], requirement_id: str) -> str:
    number = 1
    while f"RV-{requirement_id}-{number:04d}" in req_state.get("versions", {}):
        number += 1
    return f"RV-{requirement_id}-{number:04d}"


def _append_event(
    state: dict[str, Any], event_type: str, requirement_id: str, actor: str, **fields: Any
) -> dict[str, Any]:
    sequence = len(state["events"]) + 1
    reserved = {"eventId", "sequence", "type", "requirementId", "actor", "occurredAt", "previousEventHash", "payloadHash"}
    overlap = reserved.intersection(fields)
    if overlap:
        raise WriteError("VALIDATION", "事件字段与保留字段冲突", {"fields": sorted(overlap)})
    event = {
        "eventId": f"RVE-{sequence:08d}",
        "sequence": sequence,
        "type": event_type,
        "requirementId": requirement_id,
        "actor": actor,
        "occurredAt": utc_now(),
        "previousEventHash": state["eventHeadHash"],
        **fields,
    }
    event["payloadHash"] = _event_hash(event)
    state["events"].append(event)
    state["eventCount"] = sequence
    state["eventHeadHash"] = event["payloadHash"]
    return event


def _new_version(
    req_state: dict[str, Any],
    requirement_id: str,
    content: dict[str, Any],
    *,
    actor: str,
    source_version_id: str | None,
    legacy_migration_confirmed: bool,
) -> dict[str, Any]:
    version_id = _next_version_id(req_state, requirement_id)
    canonical = _normalize_content(content)
    version = {
        "requirementVersionId": version_id,
        "requirementId": requirement_id,
        "content": canonical,
        "contentHash": compute_content_hash(canonical),
        "contentHashFormat": CONTENT_HASH_FORMAT,
        "status": "draft",
        "createdAt": utc_now(),
        "createdBy": actor,
        "sourceVersionId": source_version_id,
        "legacyMigrationConfirmed": legacy_migration_confirmed,
        "approvals": [],
        "activation": None,
        "supersededByVersionId": None,
        "supersededAt": None,
    }
    req_state.setdefault("versions", {})[version_id] = version
    return version


def _change_content(
    requirement_id: str,
    base: dict[str, Any],
    changes: dict[str, Any],
    *,
    strict_ac_text: bool,
) -> dict[str, Any]:
    from .requirements import (
        append_acceptance_criteria,
        merge_acceptance_criteria,
        remove_acceptance_criteria,
    )

    if not isinstance(changes, dict) or not changes:
        raise WriteError(
            "VALIDATION",
            "changes 不能为空",
            {"errors": [{"field": "changes", "code": "required", "message": "至少提供一个字段"}]},
        )
    if "status" in changes:
        raise WriteError(
            "REQUIREMENT_VERSION_REQUIRED",
            "需求状态只能通过版本评审和启用流程推进",
            {"requirementId": requirement_id, "field": "status"},
        )
    content = _normalize_content(base)
    allowed = {"title", "moduleId", "module_id", "priority", "risk", "source", "description"}
    ac_keys = {
        "acceptanceCriteria",
        "acceptance_criteria",
        "addAcceptanceCriteria",
        "add_acceptance_criteria",
        "removeAcceptanceCriteria",
        "remove_acceptance_criteria",
    }
    unknown = sorted(set(changes) - allowed - ac_keys)
    if unknown:
        raise WriteError(
            "VALIDATION",
            f"不支持的版本字段：{'、'.join(unknown)}",
            {"requirementId": requirement_id, "fields": unknown},
        )
    for field in ("title", "priority", "risk", "source", "description"):
        if field in changes:
            content[field] = _normal_text(changes[field])
    for field in ("moduleId", "module_id"):
        if field in changes:
            content["moduleId"] = _normal_text(changes[field]).strip()
    target = {
        "acceptance_criteria": [
            {"ac_id": item["acId"], "text": item["text"]} for item in content["acceptanceCriteria"]
        ]
    }

    def incoming(value: Any, *, allow_strings: bool = False) -> list[dict[str, Any]]:
        if not isinstance(value, list):
            return []
        result: list[dict[str, Any]] = []
        for item in value:
            if isinstance(item, str):
                result.append({"text": item})
            elif isinstance(item, dict):
                converted = dict(item)
                if "acId" in converted:
                    converted["ac_id"] = converted.pop("acId")
                result.append(converted)
        return result

    criteria = changes.get("acceptanceCriteria", changes.get("acceptance_criteria"))
    if criteria is not None:
        merge_acceptance_criteria(target, incoming(criteria), requirement_id=requirement_id)
    additions = changes.get("addAcceptanceCriteria", changes.get("add_acceptance_criteria"))
    if additions is not None:
        append_acceptance_criteria(
            target, incoming(additions, allow_strings=True), requirement_id=requirement_id
        )
    removals = changes.get("removeAcceptanceCriteria", changes.get("remove_acceptance_criteria"))
    if removals is not None:
        if not isinstance(removals, list):
            removals = []
        remove_acceptance_criteria(
            target, [str(item).strip() for item in removals], requirement_id=requirement_id
        )
    content["acceptanceCriteria"] = [
        {"acId": str(item.get("ac_id") or ""), "text": _normal_text(item.get("text"))}
        for item in target["acceptance_criteria"]
    ]
    return _normalize_content(content)


def _projection_row(req_state: dict[str, Any]) -> dict[str, Any] | None:
    versions = req_state.get("versions") if isinstance(req_state.get("versions"), dict) else {}
    version_id = req_state.get("activeVersionId") or req_state.get("latestVersionId")
    version = versions.get(version_id) if version_id else None
    if not isinstance(version, dict):
        # Latest insertion order is the fallback when a partially written state is read.
        values = [item for item in versions.values() if isinstance(item, dict)]
        version = values[-1] if values else None
    if isinstance(version, dict):
        _assert_version_intact(version)
        return version
    return None


def _pending_projection_ids(state: dict[str, Any]) -> set[str]:
    # A historical global pending bit has no owner; conservatively retain all known candidates.
    return set(state.get("projectionPendingIds", state["requirements"] if state.get("projectionPending") else []))


def _set_pending_projection_ids(state: dict[str, Any], ids: set[str]) -> None:
    state["projectionPendingIds"] = sorted(ids)
    state["projectionPending"] = bool(ids)


def _projection_event(state: dict[str, Any], requirement_id: str) -> dict[str, Any] | None:
    return next((event for event in reversed(state["events"]) if event.get("requirementId") == requirement_id
                 and event.get("type") in {"draft.created", "draft.restored", "approval.recorded", "version.activated"}), None)


def _project(
    project: Path | str,
    state: dict[str, Any],
    *,
    actor: str,
    event_type: str,
    changed_requirement_id: str,
) -> str | None:
    from .requirements import append_change

    path, data = _ledger_parts(project)
    rows = data.get("requirements")
    if not isinstance(rows, list):
        rows = []
        data["requirements"] = rows
    old_text = path.read_text(encoding="utf-8") if path.exists() else None
    projected = 0
    for requirement_id, req_state in state["requirements"].items():
        if requirement_id != changed_requirement_id:
            continue
        version = _projection_row(req_state)
        if not isinstance(version, dict):
            continue
        status = "active" if req_state.get("activeVersionId") == version.get("requirementVersionId") else "draft"
        replacement = _row_from_content(
            requirement_id,
            version["content"],
            status=status,
            revision=int(req_state.get("revision") or 0),
            actor=actor,
        )
        current = next(
            (
                row
                for row in rows
                if isinstance(row, dict) and str(row.get("requirement_id") or "") == requirement_id
            ),
            None,
        )
        was_present = current is not None
        preserve_legacy_active = (
            isinstance(current, dict)
            and str(current.get("status") or "") == "active"
            and not req_state.get("activeVersionId")
            and event_type != "version.activated"
        )
        if current is None:
            rows.append(replacement)
        elif not preserve_legacy_active:
            # Version content owns AC identity, text and status; other row metadata
            # belongs to the requirement ledger and must survive a projection.
            previous_criteria = {
                str(item.get("ac_id") or ""): item
                for item in (current.get("acceptance_criteria") or [])
                if isinstance(item, dict) and item.get("ac_id")
            }
            replacement["acceptance_criteria"] = [
                {**copy.deepcopy(previous_criteria.get(item["ac_id"], {})), **item}
                for item in replacement["acceptance_criteria"]
            ]
            current.update(replacement)
        if requirement_id == changed_requirement_id:
            if not isinstance(data.get("changes"), list):
                data["changes"] = []
            if event_type == "version.activated":
                action = "activated"
            elif event_type == "approval.recorded":
                action = "reviewed"
            elif event_type == "draft.restored":
                action = "restored"
            elif preserve_legacy_active:
                action = "drafted"
            else:
                action = "updated" if was_present else "created"
            event = _projection_event(state, requirement_id)
            event_id = event.get("eventId") if event else None
            if not event_id or not any(isinstance(change, dict) and change.get("version_event_id") == event_id for change in data["changes"]):
                append_change(
                    data,
                    requirement_id=requirement_id,
                    actor=actor,
                    action=action,
                    to_status=status,
                    summary=event_type,
                )
                if event_id:
                    data["changes"][-1]["version_event_id"] = event_id
        projected += 1
    if not projected:
        return None
    try:
        text = dump_ledger_text(data, old_text)
        if not header_comment_block_kept(old_text, text):
            raise WriteError(
                "VALIDATION",
                "写入丢掉了台账头部注释块，已回滚",
                {"path": str(path), "header": header_comment_block(old_text)},
            )
        atomic_write_text(path, text)
        verified_text = path.read_text(encoding="utf-8")
        verified = load_data(path, {})
        if not isinstance(verified, dict) or not isinstance(verified.get("requirements"), list):
            raise ValueError("投影回读失败")
        if not header_comment_block_kept(old_text, verified_text):
            raise WriteError(
                "VALIDATION",
                "写入丢掉了台账头部注释块，已回滚",
                {"path": str(path), "header": header_comment_block(old_text)},
            )
    except WriteError:
        _restore(path, old_text)
        raise
    except (OSError, ValueError) as error:
        _restore(path, old_text)
        return f"需求版本已提交，但 requirements.yaml 投影失败，待补偿：{error}"
    return None


def _commit(
    project: Path | str,
    state: dict[str, Any],
    result: dict[str, Any],
    *,
    actor: str,
    event_type: str,
    requirement_id: str,
    idempotency_key: str,
) -> dict[str, Any]:
    path, _ = _ledger_parts(project)
    before_text = path.read_text(encoding="utf-8") if path.exists() else None
    before_data = load_data(path, {}) if path.exists() else {}
    before_rows = before_data.get("requirements") if isinstance(before_data, dict) else []
    existed_before = isinstance(before_rows, list) and any(
        isinstance(row, dict) and str(row.get("requirement_id") or "") == requirement_id
        for row in before_rows
    )
    pending_ids = _pending_projection_ids(state)
    pending_ids.add(requirement_id)
    _set_pending_projection_ids(state, pending_ids)
    state_path = _state_path(project)
    state_before = state_path.read_text(encoding="utf-8") if state_path.exists() else None
    try:
        _save_state(project, state)
        warning = _project(
            project,
            state,
            actor=actor,
            event_type=event_type,
            changed_requirement_id=requirement_id,
        )
    except WriteError:
        _restore(state_path, state_before)
        raise
    if warning:
        result["warnings"] = [warning]
        return result
    pending_ids.discard(requirement_id)
    _set_pending_projection_ids(state, pending_ids)
    _save_state(project, state)
    result.setdefault("warnings", [])
    after_text = path.read_text(encoding="utf-8") if path.exists() else ""
    operation = {
        "draft.created": "update" if existed_before else "create",
        "draft.restored": "update",
        "approval.recorded": "approve",
        "version.activated": "activate",
    }.get(event_type, event_type)
    revision = int(result.get("revision") or 0)
    _append_journal(
        Path(project).resolve(),
        {
            "ts": utc_now(),
            "actor": actor,
            "tool": event_type,
            "op": operation,
            "entity": "requirement",
            "entityId": requirement_id,
            "fromRevision": max(revision - 1, 0),
            "toRevision": revision,
            "sha256Before": hashlib.sha256((before_text or "").encode("utf-8")).hexdigest(),
            "sha256After": hashlib.sha256(after_text.encode("utf-8")).hexdigest(),
            "summary": event_type,
            "idempotencyKey": idempotency_key,
            "forced": False,
            "result": _json_copy(result),
        },
    )
    return result

def _repair_projection_for_replay(project: Path, state: dict[str, Any], replay: dict[str, Any]) -> dict[str, Any]:
    requirement_id = replay.get("requirementId")
    pending_ids = _pending_projection_ids(state)
    if requirement_id not in pending_ids:
        return replay
    event = _projection_event(state, requirement_id)
    if not event:
        raise WriteError("PROJECTION_PENDING", "未找到待补偿版本事件", {"requirementId": requirement_id})
    warning = _project(project, state, actor=event["actor"], event_type=event["type"], changed_requirement_id=requirement_id)
    if warning:
        replay["warnings"] = [warning]
        return replay
    pending_ids.discard(requirement_id)
    _set_pending_projection_ids(state, pending_ids)
    _save_state(project, state)
    return replay


def create_draft(
    project: Path | str,
    payload: dict[str, Any],
    *,
    actor: str = "agent:dsh",
    tool: str = "requirement_version_create_draft",
) -> dict[str, Any]:
    """Create one immutable content snapshot from one successful business save."""

    from .requirements import (
        generate_requirement_id,
        new_requirement_row,
        requirement_by_id,
        requirement_rows,
    )

    project_path = Path(project).resolve()
    request = copy.deepcopy(payload) if isinstance(payload, dict) else {}
    if request.get("status") not in {None, "", "draft"}:
        raise WriteError(
            "REQUIREMENT_VERSION_REQUIRED",
            "需求状态只能通过版本评审和启用流程推进",
            {"field": "status"},
        )
    key = _idempotency_key(request)
    intent_hash = _intent_hash(request)
    expected = _expected_revision(request)
    with write_lock(project_path):
        state = _load_state(project_path)
        replay = _idempotency_result(state, key, intent_hash)
        if replay is not None:
            return _repair_projection_for_replay(project_path, state, replay)
        _, ledger = _ledger_parts(project_path)
        yaml_rows = requirement_rows(ledger)
        requirement_id = str(request.get("requirementId") or "").strip()
        changes = request.get("changes")
        is_update = isinstance(changes, dict)
        # Native tool serializers can populate every optional update field with
        # its empty schema default. Only an unambiguously new request (no ID,
        # no base, revision zero) may ignore these exact placeholders. Never
        # erase intentional changes, including clearing fields of existing IDs.
        if is_update and not requirement_id and request.get("baseVersionId") in (None, "") and expected == 0:
            empty_defaults = {
                "title": "", "moduleId": "", "description": "", "priority": "", "risk": "", "source": "",
                "acceptanceCriteria": [], "addAcceptanceCriteria": [], "removeAcceptanceCriteria": [],
            }
            if all(field in empty_defaults and value == empty_defaults[field] for field, value in changes.items()):
                is_update = False
        if requirement_id and (requirement_id in state["requirements"] or requirement_by_id(yaml_rows, requirement_id)):
            if not is_update:
                if request.get("baseVersionId") is not None or expected > 0:
                    raise WriteError(
                        "VALIDATION",
                        "修订已有需求必须将变更字段放入 changes，保留 requirementId、baseVersionId、expectedRevision 和 idempotencyKey。",
                        {"entity": "requirement", "entityId": requirement_id,
                         "errors": [{"field": "changes", "code": "required", "message": "修订已有需求需提供 changes 对象。"}]},
                    )
                raise WriteError(
                    "VALIDATION",
                    f"需求 ID 已存在：{requirement_id}",
                    {
                        "entity": "requirement",
                        "entityId": requirement_id,
                        "errors": [
                            {
                                "field": "requirement_id",
                                "code": "duplicate",
                                "message": f"需求 ID 已存在：{requirement_id}",
                            }
                        ],
                    },
                )
        elif is_update:
            raise WriteError("NOT_FOUND", f"requirement 不存在：{requirement_id}", {"requirementId": requirement_id})

        if not is_update:
            module_hint = canonical_module_value(
                project_path,
                str(request.get("moduleId") or request.get("module_id") or "").strip(),
            )
            synthetic_rows = list(yaml_rows) + [
                {"requirement_id": value} for value in _all_requirement_ids(project_path, state)
            ]
            if not requirement_id:
                requirement_id = generate_requirement_id(project_path, module_hint, synthetic_rows)
            from .doc_gate import enforce_requirement_doc_gate
            enforce_requirement_doc_gate(project_path, module_hint)
            if expected != 0:
                _check_revision(0, expected, requirement_id)
            request = _canonical_content(project_path, request)
            row = new_requirement_row(
                requirement_id=requirement_id,
                payload={**request, "status": "draft"},
                actor=actor,
                updated=utc_now(),
            )
            content = _canonical_content(project_path, _content_from_row(row))
            errors, warnings = _validate_content(project_path, requirement_id, content, strict_ac_text=True)
            if requirement_by_id(synthetic_rows, requirement_id) is not None:
                errors.append(
                    {"field": "requirement_id", "code": "duplicate", "message": f"需求 ID 已存在：{requirement_id}"}
                )
            if errors:
                _raise_validation(requirement_id, errors, warnings)
            req_state = {
                "requirementId": requirement_id,
                "revision": 1,
                "activeVersionId": None,
                "latestVersionId": None,
                "versions": {},
                "executionEligibility": {},
            }
            version = _new_version(
                req_state,
                requirement_id,
                content,
                actor=actor,
                source_version_id=None,
                legacy_migration_confirmed=False,
            )
            req_state["latestVersionId"] = version["requirementVersionId"]
            state["requirements"][requirement_id] = req_state
            _append_event(
                state,
                "draft.created",
                requirement_id,
                actor,
                requirementVersionId=version["requirementVersionId"],
                requirementRevision=1,
                contentHash=version["contentHash"],
                contentHashFormat=version["contentHashFormat"],
                createdAt=version["createdAt"],
                createdBy=version["createdBy"],
                sourceVersionId=version["sourceVersionId"],
                legacyMigrationConfirmed=version["legacyMigrationConfirmed"],
                tool=tool,
            )
            result: dict[str, Any] = {
                "ok": True,
                "entity": "requirement",
                "entityId": requirement_id,
                "requirementId": requirement_id,
                "requirementVersionId": version["requirementVersionId"],
            "versionId": version["requirementVersionId"],
                "versionId": version["requirementVersionId"],
                "revision": 1,
                "replayed": False,
                "version": _json_copy(version),
                "row": _row_from_content(requirement_id, content, status="draft", revision=1, actor=actor),
                "warnings": warnings,
            }
            _remember_idempotency(state, key, intent_hash, result)
            return _commit(
                project_path,
                state,
                result,
                actor=actor,
                event_type="draft.created",
                requirement_id=requirement_id,
                idempotency_key=key,
            )

        req_state = state["requirements"].get(requirement_id)
        legacy = not isinstance(req_state, dict)
        requested_base = request.get("baseVersionId")
        base_version_id = None
        if legacy:
            row = requirement_by_id(yaml_rows, requirement_id)
            if row is None:
                raise WriteError(
                    "NOT_FOUND",
                    f"requirement 不存在：{requirement_id}",
                    {"requirementId": requirement_id},
                )
            req_state = {
                "requirementId": requirement_id,
                "revision": 0,
                "activeVersionId": None,
                "latestVersionId": None,
                "versions": {},
                "executionEligibility": {},
            }
            base = _content_from_row(row)
            if requested_base is not None:
                raise WriteError("CAS_CONFLICT", "尚无版本，不能指定修订基线", {"requirementId": requirement_id})
        else:
            base_version_id = req_state.get("latestVersionId")
            version = req_state.get("versions", {}).get(base_version_id)
            if not isinstance(version, dict):
                raise WriteError("NOT_FOUND", f"需求 {requirement_id} 尚无版本内容", {"requirementId": requirement_id})
            _assert_version_intact(version)
            base = version["content"]
        current_revision = int(req_state.get("revision") or 0)
        _check_revision(current_revision, expected, requirement_id)
        if not legacy:
            # Old clients can still edit an unambiguous single version with its exact revision.
            # Once versions diverge, a base ID must be explicit and equal the current latest candidate.
            if requested_base is None and len(req_state.get("versions", {})) > 1:
                raise WriteError("BASE_VERSION_REQUIRED", "存在多个需求版本，请指定最新修订基线 baseVersionId", {"requirementId": requirement_id, "latestVersionId": base_version_id})
            if requested_base is not None and requested_base != base_version_id:
                raise WriteError("CAS_CONFLICT", "修订基线已变化，请重新读取最新版本", {"requirementId": requirement_id, "latestVersionId": base_version_id, "baseVersionId": requested_base})
        content = _change_content(requirement_id, base, changes, strict_ac_text=False)
        content = _canonical_content(project_path, content)
        from .doc_gate import enforce_requirement_doc_gate
        enforce_requirement_doc_gate(project_path, str(content.get("moduleId") or base.get("moduleId") or ""))
        errors, warnings = _validate_content(project_path, requirement_id, content, strict_ac_text=False)
        if errors:
            _raise_validation(requirement_id, errors, warnings)
        new_revision = current_revision + 1
        version = _new_version(
            req_state,
            requirement_id,
            content,
            actor=actor,
            source_version_id=None,
            legacy_migration_confirmed=legacy,
        )
        if base_version_id is not None:
            version["baseVersionId"] = base_version_id
        req_state["revision"] = new_revision
        req_state["latestVersionId"] = version["requirementVersionId"]
        req_state.setdefault("executionEligibility", {})
        state["requirements"][requirement_id] = req_state
        _append_event(
            state,
            "draft.created",
            requirement_id,
            actor,
            requirementVersionId=version["requirementVersionId"],
            requirementRevision=new_revision,
            contentHash=version["contentHash"],
            contentHashFormat=version["contentHashFormat"],
            createdAt=version["createdAt"],
            createdBy=version["createdBy"],
            sourceVersionId=version["sourceVersionId"],
            **({"baseVersionId": base_version_id} if base_version_id is not None else {}),
            legacyMigrationConfirmed=version["legacyMigrationConfirmed"],
            tool=tool,
        )
        result = {
            "ok": True,
            "entity": "requirement",
            "entityId": requirement_id,
            "requirementId": requirement_id,
            "requirementVersionId": version["requirementVersionId"],
            "versionId": version["requirementVersionId"],
            "revision": new_revision,
            "replayed": False,
            "version": _json_copy(version),
            "row": _row_from_content(requirement_id, content, status="draft", revision=new_revision, actor=actor),
            "warnings": warnings,
        }
        _remember_idempotency(state, key, intent_hash, result)
        return _commit(
            project_path,
            state,
            result,
            actor=actor,
            event_type="draft.created",
            requirement_id=requirement_id,
            idempotency_key=key,
        )


def _workspace_visible_version(
    project: Path | str, requirement_id: str, state: dict[str, Any], req_state: dict[str, Any]
) -> str | None:
    # The workspace catalog reads this ledger, not the immutable versions store.
    if requirement_id in _pending_projection_ids(state):
        return None
    from .requirements import requirement_rows

    _, ledger = _ledger_parts(project)
    rows = [row for row in requirement_rows(ledger) if row.get("requirement_id") == requirement_id]
    projected = _projection_row(req_state)
    if len(rows) != 1 or not isinstance(projected, dict):
        return None
    row = rows[0]
    version_id = projected["requirementVersionId"]
    status = "active" if req_state.get("activeVersionId") == version_id else "draft"
    if row.get("revision") != req_state.get("revision") or row.get("status") != status:
        return None
    if _canonical_content(project, _content_from_row(row)) != _canonical_content(project, projected["content"]):
        return None
    return version_id


def list_versions(
    project: Path | str,
    requirement_id: str,
    cursor: str | None = None,
    limit: int = 50,
) -> dict[str, Any]:
    requirement_id = str(requirement_id or "").strip()
    if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 100:
        raise WriteError(
            "VALIDATION",
            "limit 必须是 1 到 100 的整数",
            {"field": "limit", "value": limit},
        )
    state = _load_state(project)
    req_state = state["requirements"].get(requirement_id)
    if isinstance(req_state, dict):
        versions = req_state.get("versions") if isinstance(req_state.get("versions"), dict) else {}
        ordered = sorted(
            (item for item in versions.values() if isinstance(item, dict)),
            key=lambda item: (str(item.get("createdAt") or ""), str(item.get("requirementVersionId") or "")),
        )
        for version in ordered:
            _assert_version_intact(version)
        offset = 0
        if cursor is not None:
            cursor = str(cursor).strip()
            if not cursor:
                raise WriteError("VALIDATION", "cursor 不能为空字符串", {"field": "cursor"})
            try:
                offset = int(cursor)
            except ValueError as error:
                raise WriteError("VALIDATION", "cursor 无效", {"field": "cursor", "value": cursor}) from error
            if offset < 0 or offset > len(ordered):
                raise WriteError("VALIDATION", "cursor 超出范围", {"field": "cursor", "value": cursor})
        page = ordered[offset : offset + limit]
        receipts = _load_activation_receipts(project, state)
        next_offset = offset + len(page)
        return {
            "ok": True,
            "requirementId": requirement_id,
            "revision": int(req_state.get("revision") or 0),
            "activeVersionId": req_state.get("activeVersionId"),
            "latestVersionId": req_state.get("latestVersionId"),
            "workspaceVisibleVersionId": _workspace_visible_version(project, requirement_id, state, req_state),
            "legacyUnversioned": False,
            "versionUnconfirmed": False,
            "versions": [_activation_delivery_view(state, item, receipts) for item in page],
            "nextCursor": str(next_offset) if next_offset < len(ordered) else None,
        }
    if _yaml_row(project, requirement_id) is not None:
        _raise_deleted_if_tombstoned(state, requirement_id)
        return {
            "ok": True,
            "requirementId": requirement_id,
            "revision": 0,
            "activeVersionId": None,
            "latestVersionId": None,
            "legacyUnversioned": True,
            "versionUnconfirmed": True,
            "versions": [],
            "nextCursor": None,
        }
    _raise_deleted_if_tombstoned(state, requirement_id)
    raise WriteError("NOT_FOUND", f"requirement 不存在：{requirement_id}", {"requirementId": requirement_id})


def get_version(project: Path | str, requirement_id: str, version_id: str) -> dict[str, Any]:
    state = _load_state(project)
    requirement_id = str(requirement_id or "").strip()
    req_state = state["requirements"].get(requirement_id)
    if not isinstance(req_state, dict):
        if _yaml_row(project, requirement_id) is not None:
            raise WriteError(
                "LEGACY_VERSION_UNCONFIRMED",
                "历史需求尚无已确认的版本依据",
                {"requirementId": requirement_id, "versionUnconfirmed": True},
            )
        _raise_deleted_if_tombstoned(state, requirement_id)
        raise WriteError("NOT_FOUND", f"requirement 不存在：{requirement_id}", {"requirementId": requirement_id})
    version = req_state.get("versions", {}).get(str(version_id or "").strip())
    if not isinstance(version, dict):
        raise WriteError(
            "NOT_FOUND",
            f"需求版本不存在：{version_id}",
            {"requirementId": requirement_id, "requirementVersionId": version_id},
        )
    _assert_version_intact(version)
    return _activation_delivery_view(state, version, _load_activation_receipts(project, state))


def compare(project: Path | str, from_version_id: str, to_version_id: str) -> dict[str, Any]:
    state = _load_state(project)
    requirement_id, _, before = _find_version(state, from_version_id)
    target_requirement_id, _, after = _find_version(state, to_version_id)
    if target_requirement_id != requirement_id:
        raise WriteError(
            "VALIDATION",
            "只能比较同一需求的版本",
            {"fromRequirementId": requirement_id, "toRequirementId": target_requirement_id},
        )
    before_content = _normalize_content(before["content"])
    after_content = _normalize_content(after["content"])
    changed_fields = [field for field in CONTENT_FIELDS if before_content.get(field) != after_content.get(field)]
    return {
        "ok": True,
        "requirementId": requirement_id,
        "fromVersionId": from_version_id,
        "toVersionId": to_version_id,
        "changedFields": changed_fields,
        "before": before_content,
        "after": after_content,
        "sameContent": before.get("contentHash") == after.get("contentHash"),
    }


def restore_as_draft(
    project: Path | str,
    source_version_id: str,
    payload: dict[str, Any],
    *,
    actor: str = "agent:dsh",
    tool: str = "requirement_version_restore_as_draft",
) -> dict[str, Any]:
    project_path = Path(project).resolve()
    request = copy.deepcopy(payload) if isinstance(payload, dict) else {}
    key = _idempotency_key(request)
    intent_hash = _intent_hash(request)
    with write_lock(project_path):
        state = _load_state(project_path)
        replay = _idempotency_result(state, key, intent_hash)
        if replay is not None:
            return _repair_projection_for_replay(project_path, state, replay)
        requirement_id, req_state, source = _find_version(state, source_version_id)
        current = int(req_state.get("revision") or 0)
        expected = _expected_revision(request)
        _check_revision(current, expected, requirement_id)
        from .doc_gate import enforce_requirement_doc_gate
        enforce_requirement_doc_gate(project_path, str((source.get("content") or {}).get("moduleId") or ""))
        version = _new_version(
            req_state,
            requirement_id,
            source["content"],
            actor=actor,
            source_version_id=source_version_id,
            legacy_migration_confirmed=False,
        )
        req_state["revision"] = current + 1
        req_state["latestVersionId"] = version["requirementVersionId"]
        state["requirements"][requirement_id] = req_state
        _append_event(
            state,
            "draft.restored",
            requirement_id,
            actor,
            requirementVersionId=version["requirementVersionId"],
            requirementRevision=current + 1,
            contentHash=version["contentHash"],
            contentHashFormat=version["contentHashFormat"],
            createdAt=version["createdAt"],
            createdBy=version["createdBy"],
            sourceVersionId=source_version_id,
            legacyMigrationConfirmed=version["legacyMigrationConfirmed"],
            reason=str(request.get("reason") or ""),
            tool=tool,
        )
        result = {
            "ok": True,
            "requirementId": requirement_id,
            "requirementVersionId": version["requirementVersionId"],
            "versionId": version["requirementVersionId"],
            "revision": current + 1,
            "replayed": False,
            "version": _json_copy(version),
            "row": _row_from_content(
                requirement_id, version["content"], status="draft", revision=current + 1, actor=actor
            ),
            "warnings": [],
        }
        _remember_idempotency(state, key, intent_hash, result)
        return _commit(
            project_path,
            state,
            result,
            actor=actor,
            event_type="draft.restored",
            requirement_id=requirement_id,
            idempotency_key=key,
        )


def _parse_instant(value: Any) -> datetime | None:
    text = str(value or "").strip()
    if not text:
        return None
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _find_version(
    state: dict[str, Any], version_id: str
) -> tuple[str, dict[str, Any], dict[str, Any]]:
    normalized_id = str(version_id or "").strip()
    for requirement_id, req_state in state["requirements"].items():
        version = req_state.get("versions", {}).get(normalized_id)
        if isinstance(version, dict):
            _assert_version_intact(version)
            return requirement_id, req_state, version
    raise WriteError(
        "NOT_FOUND",
        f"需求版本不存在：{normalized_id}",
        {"requirementVersionId": normalized_id},
    )


def _approved_binding(
    requirement_id: str, version: dict[str, Any]
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    approval = next(
        (
            item
            for item in reversed(version.get("approvals", []))
            if isinstance(item, dict)
            and item.get("decision") == "approved"
            and item.get("contentHash") == version.get("contentHash")
        ),
        None,
    )
    if approval is None:
        return None, {
            "ok": False,
            "errorCode": "APPROVAL_REQUIRED",
            "message": "启用前必须存在绑定当前内容 Hash 的人工批准",
            "requirementId": requirement_id,
            "requirementVersionId": version["requirementVersionId"],
            "versionId": version["requirementVersionId"],
        }
    return approval, None


def _check_evidence(
    requirement_id: str, req_state: dict[str, Any], version: dict[str, Any], evidence: Any
) -> dict[str, Any] | None:
    if not isinstance(evidence, dict) or not evidence:
        return {
            "ok": False,
            "errorCode": "IMPACT_ANALYSIS_REQUIRED",
            "message": "启用前必须完成影响分析",
            "requirementId": requirement_id,
            "requirementVersionId": version["requirementVersionId"],
            "versionId": version["requirementVersionId"],
        }
    required_evidence = (
        "complete",
        "checkedAt",
        "validUntil",
        "requirementRevision",
        "contentHash",
        "productAssetRevision",
        "testCaseRevision",
    )
    missing = [key for key in required_evidence if key not in evidence]
    if missing or evidence.get("complete") is not True:
        return {
            "ok": False,
            "errorCode": "IMPACT_ANALYSIS_REQUIRED",
            "message": "影响分析证据不完整",
            "missingFields": missing,
            "requirementId": requirement_id,
            "requirementVersionId": version["requirementVersionId"],
            "versionId": version["requirementVersionId"],
        }
    checked_at = _parse_instant(evidence.get("checkedAt"))
    valid_until = _parse_instant(evidence.get("validUntil"))
    now = datetime.now(timezone.utc)
    if checked_at is None or valid_until is None or checked_at > now or valid_until <= checked_at or valid_until <= now:
        return {
            "ok": False,
            "errorCode": "IMPACT_ANALYSIS_STALE",
            "message": "影响分析时间无效或已经过期",
            "requirementId": requirement_id,
            "requirementVersionId": version["requirementVersionId"],
            "versionId": version["requirementVersionId"],
        }
    if evidence.get("requirementRevision") != req_state.get("revision") or evidence.get("contentHash") != version.get("contentHash"):
        return {
            "ok": False,
            "errorCode": "IMPACT_ANALYSIS_STALE",
            "message": "影响分析未绑定当前需求修订和内容 Hash",
            "requirementId": requirement_id,
            "requirementVersionId": version["requirementVersionId"],
            "versionId": version["requirementVersionId"],
        }
    if not str(evidence.get("productAssetRevision") or "").strip() or not str(evidence.get("testCaseRevision") or "").strip():
        return {
            "ok": False,
            "errorCode": "IMPACT_ANALYSIS_REQUIRED",
            "message": "影响分析缺少产品资产或测试用例修订依据",
            "requirementId": requirement_id,
            "requirementVersionId": version["requirementVersionId"],
            "versionId": version["requirementVersionId"],
        }
    return None


def _probe_execution_references(project: Path | str, requirement_id: str) -> dict[str, Any]:
    """Trusted internal probe.

    P0 has no SuperAgent reference-registration API yet, so the default must fail
    closed. P1 replaces this adapter with an authenticated reference lookup.
    """
    return {
        "status": "unknown",
        "source": "p0-no-execution-ledger",
        "checkedAt": utc_now(),
        "references": [],
        "projectId": Path(project).name,
        "requirementId": requirement_id,
    }


def _check_execution_references(
    project: Path | str, requirement_id: str, version: dict[str, Any]
) -> dict[str, Any] | None:
    try:
        result = _probe_execution_references(project, requirement_id)
    except Exception as error:
        return {
            "ok": False,
            "errorCode": "EXECUTION_REFERENCE_UNKNOWN",
            "message": f"外部执行引用探测失败：{error}",
            "requirementId": requirement_id,
            "requirementVersionId": version["requirementVersionId"],
            "versionId": version["requirementVersionId"],
        }
    # 从未登记外部执行引用的新项目（P0 无执行账本）视为「无引用」，不应恒拒绝；
    # 只有探测失败、来源不可信或确实还存在引用时才 fail-closed。
    absent_ledger = (
        isinstance(result, dict)
        and result.get("status") == "unknown"
        and result.get("source") == "p0-no-execution-ledger"
        and isinstance(result.get("references"), list)
        and not result.get("references")
        and bool(_parse_instant(result.get("checkedAt")))
    )
    if absent_ledger:
        return None
    if (
        not isinstance(result, dict)
        or result.get("status") != "known"
        or not str(result.get("source") or "").strip()
        or not _parse_instant(result.get("checkedAt"))
        or not isinstance(result.get("references"), list)
        or result.get("references")
    ):
        return {
            "ok": False,
            "errorCode": "EXECUTION_REFERENCE_UNKNOWN",
            "message": "外部执行引用未知或仍然存在，拒绝启用",
            "requirementId": requirement_id,
            "requirementVersionId": version["requirementVersionId"],
            "versionId": version["requirementVersionId"],
            "referenceResult": result,
        }
    return None


def approve(
    project: Path | str,
    version_id: str,
    payload: dict[str, Any],
    *,
    actor: str = "human:reviewer",
    tool: str = "requirement_version_approve",
) -> dict[str, Any]:
    """Approve one immutable version and bind the approval to its content hash."""

    project_path = Path(project).resolve()
    request = copy.deepcopy(payload) if isinstance(payload, dict) else {}
    key = _idempotency_key(request)
    intent_hash = _intent_hash(request)
    with write_lock(project_path):
        state = _load_state(project_path)
        replay = _idempotency_result(state, key, intent_hash)
        if replay is not None:
            return _repair_projection_for_replay(project_path, state, replay)
        requirement_id, req_state, version = _find_version(state, version_id)
        current = int(req_state.get("revision") or 0)
        _check_revision(current, _expected_revision(request), requirement_id)
        if version.get("status") not in {"draft", "review"}:
            raise WriteError(
                "CONFLICT",
                "只有 Draft 或 Review 版本可以审批",
                {"requirementId": requirement_id, "requirementVersionId": version_id, "status": version.get("status")},
            )
        if request.get("decision") != "approved":
            raise WriteError(
                "APPROVAL_REQUIRED",
                "审批决定必须为 approved",
                {"requirementId": requirement_id, "requirementVersionId": version_id},
            )
        reviewer = str(request.get("reviewer") or actor or "").strip()
        reason = str(request.get("reason") or "").strip()
        if not reviewer or not reason:
            raise WriteError(
                "VALIDATION",
                "审批必须记录 reviewer 和 reason",
                {"requirementId": requirement_id, "requirementVersionId": version_id},
            )
        if request.get("contentHash") and request.get("contentHash") != version.get("contentHash"):
            raise WriteError(
                "CONFLICT",
                "审批内容 Hash 与版本不一致",
                {"requirementId": requirement_id, "requirementVersionId": version_id},
            )
        new_revision = current + 1
        approved_at = utc_now()
        approval = {
            "approvalId": f"RVA-{len(state['events']) + 1:08d}",
            "decision": "approved",
            "requirementId": requirement_id,
            "requirementVersionId": version_id,
            "contentHash": version["contentHash"],
            "requirementRevision": new_revision,
            "reviewer": reviewer,
            "reason": reason,
            "approvedAt": approved_at,
        }
        version.setdefault("approvals", []).append(approval)
        version["status"] = "review"
        req_state["revision"] = new_revision
        _append_event(
            state,
            "approval.recorded",
            requirement_id,
            actor,
            requirementVersionId=version_id,
            requirementRevision=new_revision,
            contentHash=version["contentHash"],
            approvalId=approval["approvalId"],
            decision=approval["decision"],
            reviewer=approval["reviewer"],
            reason=approval["reason"],
            approvedAt=approval["approvedAt"],
            tool=tool,
        )
        result = {
            "ok": True,
            "requirementId": requirement_id,
            "requirementVersionId": version_id,
            "revision": new_revision,
            "replayed": False,
            "approval": _json_copy(approval),
            "version": _json_copy(version),
            "warnings": [],
        }
        _remember_idempotency(state, key, intent_hash, result)
        return _commit(
            project_path,
            state,
            result,
            actor=actor,
            event_type="approval.recorded",
            requirement_id=requirement_id,
            idempotency_key=key,
        )


def activation_preflight(project: Path | str, version_id: str) -> dict[str, Any]:
    """Return a fail-closed activation decision without changing state."""

    state = _load_state(project)
    requirement_id, req_state, version = _find_version(state, version_id)
    if version.get("status") != "review":
        return {
            "ok": False,
            "errorCode": "CONFLICT",
            "message": "只有 Review 版本可以启用",
            "requirementId": requirement_id,
            "requirementVersionId": version_id,
            "status": version.get("status"),
        }
    approval, failure = _approved_binding(requirement_id, version)
    if failure is not None:
        return failure
    failure = _check_execution_references(project, requirement_id, version)
    if failure is not None:
        return failure
    return {
        "ok": True,
        "requirementId": requirement_id,
        "requirementVersionId": version_id,
        "revision": req_state.get("revision"),
        "contentHash": version.get("contentHash"),
        "approvalId": approval.get("approvalId") if approval else None,
    }


def _receipt_id_valid(value: Any) -> bool:
    return isinstance(value, str) and len(value) == 64 and all(char in "0123456789abcdef" for char in value)


def _activation_receipt_path(project: Path | str) -> Path:
    # Additive sidecar deliberately leaves schema-v2 lifecycle events unchanged:
    # older Workbench versions can still read the exact same requirement ledger.
    return _state_path(project).with_name("requirement-activation-receipts.json")


def _receipt_hash(record: dict[str, Any]) -> str:
    body = {key: value for key, value in record.items() if key != "recordHash"}
    return hashlib.sha256(json.dumps(body, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")).hexdigest()


def _load_activation_receipts(project: Path | str, state: dict[str, Any]) -> dict[str, Any]:
    path = _activation_receipt_path(project)
    data = load_data(path, None)
    if data is None:
        return {}
    pending = {event["eventId"]: event for event in state["events"] if event.get("type") == "activation.delivery_pending"}
    if not isinstance(data, dict) or data.get("schemaVersion") != 1 or not isinstance(data.get("receipts"), dict):
        raise WriteError("DELIVERY_RECEIPT_INVALID", "启用投递回执文件格式无效，请修复后重试", {"path": str(path)})
    for event_id, receipt in data["receipts"].items():
        event = pending.get(event_id)
        if (not event or not isinstance(receipt, dict) or receipt.get("eventId") != event_id
                or any(receipt.get(key) != event.get(key) for key in
                       ("payloadHash", "requirementId", "requirementVersionId", "requirementRevision"))
                or not _receipt_id_valid(receipt.get("receiptId"))
                or receipt.get("recordHash") != _receipt_hash(receipt)):
            raise WriteError("DELIVERY_RECEIPT_INVALID", "启用投递回执与事件链不一致，请修复后重试", {"eventId": event_id})
    return data["receipts"]


def _save_activation_receipts(project: Path | str, receipts: dict[str, Any]) -> None:
    write_json(_activation_receipt_path(project), {"schemaVersion": 1, "receipts": receipts})


def _activation_pending_events(state: dict[str, Any], receipts: dict[str, Any]) -> list[dict[str, Any]]:
    return [event for event in state["events"] if event.get("type") == "activation.delivery_pending" and event["eventId"] not in receipts]


def _activation_delivery_view(state: dict[str, Any], version: dict[str, Any], receipts: dict[str, Any]) -> dict[str, Any]:
    view = _json_copy(version)
    if not isinstance(view.get("activation"), dict):
        return view
    pending = next((event for event in state["events"] if event.get("type") == "activation.delivery_pending"
                    and event.get("requirementId") == version.get("requirementId")
                    and event.get("requirementVersionId") == version.get("requirementVersionId")), None)
    if pending:
        ack = receipts.get(pending["eventId"])
        view["activation"].update(deliveryEventId=pending["eventId"], deliveryEventHash=pending["payloadHash"],
                                  deliveryPending=ack is None, receiptId=ack.get("receiptId") if ack else None)
    return view


def _activation_result_delivery(project: Path | str, state: dict[str, Any], result: dict[str, Any]) -> dict[str, Any]:
    version = result.get("version")
    if not isinstance(version, dict):
        return result
    version = _activation_delivery_view(state, version, _load_activation_receipts(project, state))
    activation = version.get("activation")
    if isinstance(activation, dict) and "deliveryPending" in activation:
        result["version"] = version
        result["eventDeliveryPending"] = activation["deliveryPending"]
        result["deliveryEventId"] = activation["deliveryEventId"]
        result["deliveryEventHash"] = activation["deliveryEventHash"]
        result["deliveryReceiptId"] = activation["receiptId"]
        if not activation["deliveryPending"]:
            result["warnings"] = [warning for warning in result.get("warnings", [])
                                  if not str(warning).startswith(("SuperAgent 执行绑定和事件投递", "启用事件尚未收到 SuperAgent"))]
    return result


def recover_activation_deliveries(project: Path | str) -> dict[str, Any]:
    """Recover relevant projection writes, then return only ready events to the Host receiver."""
    project_path = Path(project).resolve()
    if not _state_path(project_path).exists():
        return {"ok": True, "events": [], "projectionPendingIds": [], "warnings": []}
    with write_lock(project_path):
        state = _load_state(project_path)
        pending = _activation_pending_events(state, _load_activation_receipts(project_path, state))
        warnings: list[str] = []
        for requirement_id in sorted({event["requirementId"] for event in pending}.intersection(_pending_projection_ids(state))):
            try:
                repaired = _repair_projection_for_replay(project_path, state, {"requirementId": requirement_id})
                warnings.extend(repaired.get("warnings", []))
            except WriteError as error:
                warnings.append(f"{requirement_id} 投影待修复：{error.message}")
        blocked = _pending_projection_ids(state)
        ready = [event for event in pending if event["requirementId"] not in blocked]
        return {"ok": True, "events": [_json_copy(event) for event in ready[:100]], "projectionPendingIds": sorted(blocked), "warnings": warnings}


def acknowledge_activation_delivery(project: Path | str, payload: dict[str, Any]) -> dict[str, Any]:
    """Acknowledge only an exact event after the SuperAgent Host has durably recorded it."""
    project_path = Path(project).resolve()
    with write_lock(project_path):
        state = _load_state(project_path)
        receipts = _load_activation_receipts(project_path, state)
        pending = next((event for event in state["events"] if event.get("type") == "activation.delivery_pending"
                        and event.get("eventId") == payload.get("eventId")), None)
        receipt_id = payload.get("receiptId")
        if (not pending or payload.get("payloadHash") != pending["payloadHash"]
                or payload.get("requirementId") != pending["requirementId"]
                or payload.get("requirementVersionId") != pending["requirementVersionId"]
                or payload.get("requirementRevision") != pending["requirementRevision"]
                or not _receipt_id_valid(receipt_id)):
            raise WriteError("DELIVERY_RECEIPT_CONFLICT", "启用回执与待投递事件不一致", {"eventId": payload.get("eventId")})
        existing = receipts.get(pending["eventId"])
        if existing:
            if existing.get("receiptId") != receipt_id:
                raise WriteError("DELIVERY_RECEIPT_CONFLICT", "同一启用事件不能绑定另一回执", {"eventId": pending["eventId"]})
            return {"ok": True, "eventId": pending["eventId"], "payloadHash": pending["payloadHash"], "receiptId": receipt_id, "replayed": True}
        if pending["requirementId"] in _pending_projection_ids(state):
            raise WriteError("PROJECTION_PENDING", "需求投影未恢复，不能确认启用投递", {"requirementId": pending["requirementId"]})
        record = {key: pending[key] for key in ("eventId", "payloadHash", "requirementId", "requirementVersionId", "requirementRevision")}
        record.update(receiptId=receipt_id, receivedAt=utc_now())
        record["recordHash"] = _receipt_hash(record)
        receipts[pending["eventId"]] = record
        _save_activation_receipts(project_path, receipts)
        return {"ok": True, "eventId": pending["eventId"], "payloadHash": pending["payloadHash"], "receiptId": receipt_id, "replayed": False}


def activate(
    project: Path | str,
    version_id: str,
    payload: dict[str, Any],
    *,
    actor: str = "human:reviewer",
    tool: str = "requirement_version_activate",
) -> dict[str, Any]:
    """Atomically move the active pointer after an explicit human approval."""

    project_path = Path(project).resolve()
    request = copy.deepcopy(payload) if isinstance(payload, dict) else {}
    key = _idempotency_key(request)
    legacy_hash = _intent_hash(request)
    intent_hash = _intent_hash({"action": "activate", "requirementVersionId": version_id, "request": request})
    with write_lock(project_path):
        state = _load_state(project_path)
        entry = state["idempotency"].get(key)
        if (isinstance(entry, dict) and entry.get("intentHash") == legacy_hash
                and isinstance(entry.get("result"), dict) and "previousVersionId" in entry["result"]
                and entry["result"].get("requirementVersionId") == version_id):
            replay = _idempotency_result(state, key, legacy_hash)
        else:
            replay = _idempotency_result(state, key, intent_hash)
        if replay is not None:
            return _activation_result_delivery(project_path, state, _repair_projection_for_replay(project_path, state, replay))
        requirement_id, req_state, version = _find_version(state, version_id)
        current = int(req_state.get("revision") or 0)
        _check_revision(current, _expected_revision(request), requirement_id)
        from .doc_gate import enforce_requirement_doc_gate
        enforce_requirement_doc_gate(project_path, str((version.get("content") or {}).get("moduleId") or ""), activation=True)
        if version.get("status") != "review":
            raise WriteError(
                "CONFLICT",
                "只有 Review 版本可以启用",
                {"requirementId": requirement_id, "requirementVersionId": version_id, "status": version.get("status")},
            )
        approval, failure = _approved_binding(requirement_id, version)
        if failure is None:
            failure = _check_evidence(requirement_id, req_state, version, request.get("evidence"))
        if failure is None:
            failure = _check_execution_references(project_path, requirement_id, version)
        if failure is not None:
            raise WriteError(
                str(failure["errorCode"]),
                str(failure["message"]),
                {key: value for key, value in failure.items() if key not in {"ok", "errorCode", "message"}},
            )
        activated_at = utc_now()
        approval_id = approval.get("approvalId") if approval else None
        previous_active_id = req_state.get("activeVersionId")
        if previous_active_id and previous_active_id != version_id:
            previous = req_state.get("versions", {}).get(previous_active_id)
            if isinstance(previous, dict):
                previous["status"] = "superseded"
                previous["supersededByVersionId"] = version_id
                previous["supersededAt"] = activated_at
        new_revision = current + 1
        version["status"] = "active"
        version["activation"] = {
            "activatedAt": activated_at,
            "activatedBy": actor,
            "approvalId": approval_id,
            "evidence": _json_copy(request.get("evidence")),
        }
        req_state["activeVersionId"] = version_id
        req_state["latestVersionId"] = version_id
        req_state["revision"] = new_revision
        _append_event(
            state,
            "version.activated",
            requirement_id,
            actor,
            requirementVersionId=version_id,
            requirementRevision=new_revision,
            previousVersionId=previous_active_id,
            contentHash=version.get("contentHash"),
            approvalId=approval_id,
            activatedAt=version["activation"]["activatedAt"],
            activatedBy=version["activation"]["activatedBy"],
            supersededAt=version["activation"]["activatedAt"] if previous_active_id else None,
            evidence=_json_copy(version["activation"]["evidence"]),
            tool=tool,
        )
        delivery_event = _append_event(
            state,
            "activation.delivery_pending",
            requirement_id,
            actor,
            requirementVersionId=version_id,
            requirementRevision=new_revision,
            previousVersionId=previous_active_id,
            contentHash=version.get("contentHash"),
            deliveryProvider="superagent",
        )
        result = {
            "ok": True,
            "requirementId": requirement_id,
            "requirementVersionId": version_id,
            "previousVersionId": previous_active_id,
            "revision": new_revision,
            "replayed": False,
            "version": _json_copy(version),
            "eventDeliveryPending": True,
            "deliveryEventId": delivery_event["eventId"],
            "deliveryEventHash": delivery_event["payloadHash"],
            "warnings": [
                "启用事件尚未收到 SuperAgent 持久回执，宿主将继续重试"
            ],
        }
        _remember_idempotency(state, key, intent_hash, result)
        return _commit(
            project_path,
            state,
            result,
            actor=actor,
            event_type="version.activated",
            requirement_id=requirement_id,
            idempotency_key=key,
        )
