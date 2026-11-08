"""方案审阅台账：agent 针对需求或反馈给出的实施方案（新增模块 / 迭代）。

方案是项目级资产，与需求、反馈、缺陷同构但语义独立：
不进入覆盖率分母，不冒充需求，也不直接修改 active 需求。
"""
from __future__ import annotations

from datetime import date, datetime
from pathlib import Path
from typing import Any

from security.paths import ensure_within

from .entity_registry import EntitySpec, check_enum, register, require_field
from .io import load_data, utc_now
# 直连实现模块而非 writes 门面：彻底断掉 writes→write_protocol→entity_registry→实体→writes 回边。
from .lock import write_lock
from .write_protocol import write_ledger


# 方案台账默认落在 docs/功能模块/；其余目录是为历史项目保留的兼容回退。
PROPOSALS_LEDGER_DIRS = ("功能模块", "缺陷管理", "治理", "governance")
VALID_KINDS = {"new-module", "iterate"}
VALID_STATUSES = {"draft", "accepted", "implemented", "rejected"}
# 正文修订通道：模块归属、类型与依据来源不就地翻转，变化视为新方案。
REVISABLE_FIELDS = ("title", "description", "plan", "impact")
EDITABLE_STATUSES = {"draft", "accepted"}


def proposals_ledger_path(project: Path) -> Path:
    """返回项目方案台账路径，支持 TEST_PROJECT.yaml 的 assets.proposals 覆盖。"""
    project = project.resolve()
    manifest = load_data(project / "TEST_PROJECT.yaml", {}) or {}
    assets = (manifest.get("assets") or {}) if isinstance(manifest, dict) else {}
    if isinstance(assets, dict) and "proposals" in assets:
        raw = assets["proposals"]
        if not isinstance(raw, str) or not raw.strip():
            raise ValueError("assets.proposals 必须是项目内路径")
        return ensure_within(project / raw, project, label="assets.proposals")
    for directory in PROPOSALS_LEDGER_DIRS:
        candidate = project / "docs" / directory / "proposals.yaml"
        if candidate.parent.exists():
            return ensure_within(candidate, project, label="proposals")
    return ensure_within(project / "docs" / PROPOSALS_LEDGER_DIRS[0] / "proposals.yaml", project, label="proposals")


def _strings(value: Any) -> list[str]:
    if not isinstance(value, list):
        return []
    return [item.strip() for item in value if isinstance(item, str) and item.strip()]


def list_proposals(project: Path) -> list[dict[str, Any]]:
    """读取全部方案，按 created 倒序；台账不存在时返回空列表。"""
    path = proposals_ledger_path(project)
    data = load_data(path, {"proposals": []}) or {"proposals": []}
    items = data.get("proposals") or []
    if not isinstance(items, list):
        return []
    rows = [item for item in items if isinstance(item, dict)]
    rows.sort(key=lambda item: str(item.get("created", "")), reverse=True)
    return rows


# 方案状态机：已实施/已否决是终态；撤销结论必须新建方案，避免「正文冻结但状态可解冻」。
_PROPOSAL_TRANSITIONS: dict[str, set[str]] = {
    "draft": {"accepted", "rejected", "implemented"},
    "accepted": {"implemented", "rejected"},
    # 已实施可以更正为已否决（历史结论纠错），但已否决/已实施都不能再「解冻」回已采纳。
    "implemented": {"rejected"},
    "rejected": set(),
}


def _known_requirement_ids(project: Path) -> set[str]:
    from .requirements import list_requirements

    return {str(row.get("requirement_id") or "").strip() for row in list_requirements(project)}


def _check_requirement_ids(project: Path, ids: list[str]) -> None:
    known = _known_requirement_ids(project)
    # 台账还没有任何需求时无法判存（新建项目/测试骨架）：跳过存在性校验，不阻断方案草稿。
    if not known:
        return
    unknown = [item for item in ids if item not in known]
    if unknown:
        raise ValueError(f"关联需求编号不存在：{'、'.join(unknown)}")


def _known_feedback_ids(project: Path) -> set[str]:
    from .feedback import list_feedback

    return {str(row.get("feedback_id") or "").strip() for row in list_feedback(project)}


def _check_feedback_ids(project: Path, ids: list[str]) -> None:
    known = _known_feedback_ids(project)
    # 反馈台账为空时无法判存（新建项目常见）：跳过存在性校验，不阻断方案草稿。
    if not known:
        return
    unknown = [item for item in ids if item not in known]
    if unknown:
        raise ValueError(f"关联反馈编号不存在：{'、'.join(unknown)}")


def _next_proposal_id(existing: list[dict[str, Any]]) -> str:
    prefix = f"PROP-{date.today().strftime('%Y%m%d')}-"
    sequence = 1
    used = {str(item.get("proposal_id", "")) for item in existing if isinstance(item, dict)}
    while f"{prefix}{sequence:03d}" in used:
        sequence += 1
    return f"{prefix}{sequence:03d}"


def create_proposal(
    project: Path,
    fields: dict[str, Any],
    *,
    actor: str = "agent:dsh",
    tool: str = "dsh_dev_create_proposal",
    idempotency_key: str | None = None,
) -> dict[str, Any]:
    """新建一条方案，返回写入后的完整条目（原子写 + journal）。"""
    title = (fields.get("title") or "").strip()
    if not title:
        raise ValueError("方案标题不能为空")
    description = (fields.get("description") or "").strip()
    if not description:
        raise ValueError("方案描述不能为空")
    kind = fields.get("kind") or "iterate"
    if kind not in VALID_KINDS:
        raise ValueError(f"kind 必须是 new-module/iterate，收到 {kind}")
    linked_requirements = _strings(fields.get("linkedRequirementIds"))
    _check_requirement_ids(project, linked_requirements)
    linked_feedback = _strings(fields.get("linkedFeedbackIds"))
    _check_feedback_ids(project, linked_feedback)
    path = proposals_ledger_path(project)
    today = date.today().isoformat()
    with write_lock(project):
        data = load_data(path, {"proposals": []}) or {"proposals": []}
        items = data.setdefault("proposals", [])
        if not isinstance(items, list):
            items = []
            data["proposals"] = items
        proposal = {
            "proposal_id": _next_proposal_id(items),
            "title": title,
            "description": description,
            "module": (fields.get("module") or "").strip(),
            "kind": kind,
            "status": "draft",
            "plan": (fields.get("plan") or "").strip(),
            "impact": (fields.get("impact") or "").strip(),
            "source": (fields.get("source") or "").strip(),
            "linked_requirement_ids": linked_requirements,
            "linked_feedback_ids": linked_feedback,
            "created": today,
            "updated_at": today,
            "revision": 1,
            "updated": utc_now(),
            "updated_by": actor,
        }
        items.append(proposal)
        write_ledger(
            path,
            key="proposals",
            rows=items,
            actor=actor,
            tool=tool,
            idempotency_key=idempotency_key,
            summary=f"新建方案 {proposal['proposal_id']}",
            project=project,
            entity="proposal",
            entity_id=str(proposal["proposal_id"]),
            op="create",
            from_revision=0,
            to_revision=1,
            result={
                "ok": True,
                "entity": "proposal",
                "entityId": str(proposal["proposal_id"]),
                "revision": 1,
                "row": proposal,
            },
        )
    return proposal


def update_proposal_status(
    project: Path,
    proposal_id: str,
    status: str,
    linked_requirement_ids: list[str] | None = None,
    *,
    actor: str = "agent:dsh",
    tool: str = "dsh_dev_update_proposal",
    expected_revision: int | None = None,
    idempotency_key: str | None = None,
) -> dict[str, Any]:
    """更新方案状态，可选回填关联需求 ID 列表；找不到时抛 KeyError。"""
    from .io import WriteError

    if status not in VALID_STATUSES:
        raise ValueError(f"status 必须是 draft/accepted/implemented/rejected，收到 {status}")
    path = proposals_ledger_path(project)
    with write_lock(project):
        data = load_data(path, {"proposals": []}) or {"proposals": []}
        items = data.get("proposals") or []
        if not isinstance(items, list):
            raise KeyError(proposal_id)
        target = _find_proposal(items, proposal_id)
        current_status = str(target.get("status") or "draft")
        if status != current_status and status not in _PROPOSAL_TRANSITIONS.get(current_status, set()):
            raise ValueError(f"方案状态不能从「{current_status}」改为「{status}」；已实施/已否决是终态，如需继续请新建方案")
        if linked_requirement_ids is not None:
            _check_requirement_ids(project, _strings(linked_requirement_ids))
        current = _revision_of(target)
        if expected_revision is not None and int(expected_revision) != current:
            raise WriteError(
                "CONFLICT",
                f"revision 冲突：当前 {current}，请求 {expected_revision}",
                {"currentRevision": current, "expectedRevision": int(expected_revision), "entityId": proposal_id},
            )
        target["status"] = status
        if linked_requirement_ids is not None:
            target["linked_requirement_ids"] = _strings(linked_requirement_ids)
        target["updated_at"] = datetime.now().astimezone().date().isoformat()
        target["revision"] = current + 1
        target["updated"] = utc_now()
        target["updated_by"] = actor
        write_ledger(
            path,
            key="proposals",
            rows=items,
            actor=actor,
            tool=tool,
            idempotency_key=idempotency_key,
            summary=f"方案 {proposal_id} 状态改为 {status}",
            project=project,
            entity="proposal",
            entity_id=str(proposal_id),
            op="status",
            from_revision=current,
            to_revision=current + 1,
            result={
                "ok": True,
                "entity": "proposal",
                "entityId": str(proposal_id),
                "revision": current + 1,
                "row": target,
            },
        )
    return target


def _find_proposal(items: list[Any], proposal_id: str) -> dict[str, Any]:
    for item in items:
        if isinstance(item, dict) and str(item.get("proposal_id")) == proposal_id:
            return item
    raise KeyError(proposal_id)


def _revision_of(row: dict[str, Any]) -> int:
    try:
        return int(row.get("revision") or 0)
    except (TypeError, ValueError):
        return 0


def revise_proposal(
    project: Path,
    proposal_id: str,
    fields: dict[str, Any],
    summary: str = "",
    *,
    actor: str = "agent:dsh",
    tool: str = "dsh_dev_revise_proposal",
    expected_revision: int | None = None,
    idempotency_key: str | None = None,
) -> dict[str, Any]:
    """修订方案正文（title/description/plan/impact），追加字段级修订记录。

    只在 draft/accepted 状态可用；implemented/rejected 已冻结。没有实际变化时
    拒绝写入，不制造空修订记录；title/description 修订后不能为空。
    """
    path = proposals_ledger_path(project)
    with write_lock(project):
        from .io import WriteError

        data = load_data(path, {"proposals": []}) or {"proposals": []}
        items = data.get("proposals") or []
        if not isinstance(items, list):
            raise KeyError(proposal_id)
        target = _find_proposal(items, proposal_id)
        status = str(target.get("status") or "")
        if expected_revision is not None:
            current_revision = _revision_of(target)
            if int(expected_revision) != current_revision:
                raise WriteError(
                    "CONFLICT",
                    f"revision 冲突：当前 {current_revision}，请求 {expected_revision}",
                    {"currentRevision": current_revision, "expectedRevision": int(expected_revision), "entityId": proposal_id},
                )
        if status not in EDITABLE_STATUSES:
            raise ValueError(f"状态 {status or '未填写'} 的方案不可修订正文：只有 draft/accepted 可改")
        changes: dict[str, str] = {}
        for field in REVISABLE_FIELDS:
            if field not in fields:
                continue
            raw = fields.get(field)
            if not isinstance(raw, str):
                raise ValueError(f"{field} 必须是字符串")
            value = raw.strip()
            if field in {"title", "description"} and not value:
                raise ValueError(f"{field} 修订后不能为空")
            if value != str(target.get(field) or "").strip():
                changes[field] = value
        if not changes:
            raise ValueError("没有实际变化的可修订字段")
        target.update(changes)
        changed_fields = [field for field in REVISABLE_FIELDS if field in changes]
        today = date.today().isoformat()
        revisions = target.get("revisions")
        if not isinstance(revisions, list):
            revisions = []
        revisions.append(
            {
                "at": today,
                "fields": changed_fields,
                "summary": summary.strip() or f"已更新 {'、'.join(changed_fields)}",
            }
        )
        target["revisions"] = revisions
        target["updated_at"] = today
        current = _revision_of(target)
        target["revision"] = current + 1
        target["updated"] = utc_now()
        target["updated_by"] = actor
        write_ledger(
            path,
            key="proposals",
            rows=items,
            actor=actor,
            tool=tool,
            idempotency_key=idempotency_key,
            summary=f"修订方案 {proposal_id}：{'、'.join(changed_fields)}",
            project=project,
            entity="proposal",
            entity_id=str(proposal_id),
            op="revise",
            from_revision=current,
            to_revision=current + 1,
            result={
                "ok": True,
                "entity": "proposal",
                "entityId": str(proposal_id),
                "revision": current + 1,
                "row": target,
            },
        )
    return target


class _ProposalEntity(EntitySpec):
    """proposal 台账实体：字段白名单与行级校验。"""

    entity_name = "proposal"
    yaml_key = "proposals"
    id_field = "proposal_id"
    patch_fields = frozenset(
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
    )

    def ledger_path(self, project: Path) -> Path:
        return proposals_ledger_path(project)

    def validate_row(
        self,
        row: dict[str, Any],
        project: Path,
        provided: set[str] | None = None,
    ) -> tuple[list[dict[str, str]], list[dict[str, str]]]:
        errors: list[dict[str, str]] = []
        warnings: list[dict[str, str]] = []
        require_field(row, errors, "title", "title 不能为空", provided=provided)
        if not str(row.get("description") or "").strip():
            warnings.append({"field": "description", "code": "empty", "message": "description 为空"})
        check_enum(row, errors, warnings, "kind", VALID_KINDS, provided=provided, allow_empty=True)
        check_enum(row, errors, warnings, "status", VALID_STATUSES, provided=provided)
        return errors, warnings


PROPOSAL_ENTITY = register(_ProposalEntity())
