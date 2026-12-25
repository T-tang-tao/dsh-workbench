from __future__ import annotations

from datetime import date
import re
from pathlib import Path
from typing import Any

from security.paths import ensure_within

from .entity_registry import EntitySpec, check_enum, register, require_field
from .io import WriteError, load_data, utc_now
# 直连实现模块而非 writes 门面：彻底断掉 writes→write_protocol→entity_registry→实体→writes 回边。
from .lock import write_lock
from .write_protocol import write_ledger


# 反馈台账是项目级资产，默认落在 docs/功能模块/；其余是历史项目的兼容回退。
FEEDBACK_LEDGER_DIRS = ("功能模块", "缺陷管理", "治理", "governance")
VALID_STATUSES = {"open", "converted", "closed"}
VALID_SEVERITIES = {"low", "medium", "high"}
# 旧台账曾使用 analyzing；读取时归一为待处理，写回只允许三态。
LEGACY_STATUSES = {"analyzing": "open"}


def normalize_feedback_status(value: Any) -> str:
    """把历史状态归一为当前三态；未知值按 open 处理，避免页面显示脏值。"""
    raw = str(value or "").strip()
    return LEGACY_STATUSES.get(raw, raw if raw in VALID_STATUSES else "open")



def feedback_ledger_path(project: Path) -> Path:
    """返回项目反馈台账路径，支持 TEST_PROJECT.yaml 的 assets.feedback 覆盖。"""
    project = project.resolve()
    manifest = load_data(project / "TEST_PROJECT.yaml", {}) or {}
    assets = (manifest.get("assets") or {}) if isinstance(manifest, dict) else {}
    if isinstance(assets, dict) and "feedback" in assets:
        raw = assets["feedback"]
        if not isinstance(raw, str) or not raw.strip():
            raise ValueError("assets.feedback 必须是项目内路径")
        return ensure_within(project / raw, project, label="assets.feedback")
    for directory in FEEDBACK_LEDGER_DIRS:
        candidate = project / "docs" / directory / "feedback.yaml"
        if candidate.parent.exists():
            return ensure_within(candidate, project, label="feedback")
    return ensure_within(project / "docs" / FEEDBACK_LEDGER_DIRS[0] / "feedback.yaml", project, label="feedback")


def list_feedback(project: Path) -> list[dict[str, Any]]:
    """读取全部反馈，按 created 倒序；台账不存在时返回空列表。"""
    path = feedback_ledger_path(project)
    data = load_data(path, {"feedback": []}) or {"feedback": []}
    items = data.get("feedback") or []
    if not isinstance(items, list):
        return []
    rows = [item for item in items if isinstance(item, dict)]
    rows = [{**item, "status": normalize_feedback_status(item.get("status"))} for item in rows]
    rows.sort(key=lambda item: str(item.get("created", "")), reverse=True)
    return rows


def _next_feedback_id(existing: list[dict[str, Any]]) -> str:
    prefix = f"FB-{date.today().strftime('%Y%m%d')}-"
    sequence = 1
    used = {str(item.get("feedback_id", "")) for item in existing if isinstance(item, dict)}
    while f"{prefix}{sequence:03d}" in used:
        sequence += 1
    return f"{prefix}{sequence:03d}"


_ISSUE_KEY = re.compile(r"github:([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)\#([1-9][0-9]*)", re.IGNORECASE)
_ISSUE_SOURCE = re.compile(r"GitHub ([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)\#([1-9][0-9]*)", re.IGNORECASE)


def _canonical_issue_key(value: Any, pattern: re.Pattern[str]) -> str | None:
    match = pattern.fullmatch(value.strip()) if isinstance(value, str) else None
    return f"github:{match.group(1).lower()}#{match.group(2)}" if match else None


def feedback_external_key(item: dict[str, Any]) -> str | None:
    if item.get("external_key"):
        return _canonical_issue_key(item["external_key"], _ISSUE_KEY)
    return _canonical_issue_key(item.get("source"), _ISSUE_SOURCE)


def create_feedback(
    project: Path,
    fields: dict[str, Any],
    *,
    actor: str = "agent:dsh",
    tool: str = "dsh_dev_create_feedback",
    idempotency_key: str | None = None,
) -> dict[str, Any]:
    """新建一条反馈，返回写入后的完整条目（原子写 + revision + journal）。"""
    title = (fields.get("title") or "").strip()
    if not title:
        raise ValueError("Issue 标题不能为空")
    description = (fields.get("description") or "").strip()
    if not description:
        raise ValueError("Issue 描述不能为空")
    severity = fields.get("severity") or "medium"
    if severity not in VALID_SEVERITIES:
        raise ValueError(f"severity 必须是 low/medium/high，收到 {severity}")
    external_key = None
    if fields.get("externalKey") is not None:
        external_key = _canonical_issue_key(fields.get("externalKey"), _ISSUE_KEY)
        if not external_key or _canonical_issue_key(fields.get("source"), _ISSUE_SOURCE) != external_key:
            raise WriteError("VALIDATION", "GitHub 外部键与反馈来源仓库或编号不一致", {"field": "externalKey"})
    path = feedback_ledger_path(project)
    with write_lock(project):
        data = load_data(path, {"feedback": []}) or {"feedback": []}
        items = data.setdefault("feedback", [])
        if not isinstance(items, list):
            items = []
            data["feedback"] = items
        if external_key:
            matches = [row for row in items if isinstance(row, dict) and feedback_external_key(row) == external_key]
            if len(matches) > 1:
                raise WriteError("CONFLICT", "同一 GitHub Issue 已关联多条反馈，请先核对历史记录", {"externalKey": external_key})
            if matches:
                # The authoritative project ledger is also the receipt. A lost
                # Host response, cache eviction or changed upstream title never duplicates/overwrites it.
                return {**matches[0], "replayed_external": True}
        feedback = {
            "feedback_id": _next_feedback_id(items),
            "title": title,
            "description": description,
            "module": (fields.get("module") or "").strip(),
            "severity": severity,
            "status": "open",
            "source": (fields.get("source") or "").strip(),
            "linked_requirement_id": "",
            "created": date.today().isoformat(),
            "revision": 1,
            "updated": utc_now(),
            "updated_by": actor,
        }
        if external_key:
            feedback["external_key"] = external_key
        items.append(feedback)
        write_ledger(
            path,
            key="feedback",
            rows=items,
            actor=actor,
            tool=tool,
            idempotency_key=idempotency_key,
            summary=f"新建反馈 {feedback['feedback_id']}",
            project=project,
            entity="feedback",
            entity_id=str(feedback["feedback_id"]),
            op="create",
            from_revision=0,
            to_revision=1,
            result={
                "ok": True,
                "entity": "feedback",
                "entityId": str(feedback["feedback_id"]),
                "revision": 1,
                "row": feedback,
            },
        )
    return feedback


def update_feedback_status(
    project: Path,
    feedback_id: str,
    status: str,
    linked_requirement_id: str | None = None,
    *,
    actor: str = "agent:dsh",
    tool: str = "dsh_dev_update_feedback",
    expected_revision: int | None = None,
    idempotency_key: str | None = None,
) -> dict[str, Any]:
    """更新反馈状态，可选回填关联需求 ID；找不到时抛 KeyError。"""
    if status not in VALID_STATUSES:
        raise ValueError(f"status 必须是 open/converted/closed，收到 {status}")
    path = feedback_ledger_path(project)
    with write_lock(project):
        data = load_data(path, {"feedback": []}) or {"feedback": []}
        items = data.get("feedback") or []
        if not isinstance(items, list):
            raise KeyError(feedback_id)
        target = None
        for item in items:
            if isinstance(item, dict) and str(item.get("feedback_id")) == feedback_id:
                target = item
                break
        if target is None:
            raise KeyError(feedback_id)
        try:
            current = int(target.get("revision") or 0)
        except (TypeError, ValueError):
            current = 0
        if expected_revision is not None and int(expected_revision) != current:
            raise WriteError(
                "CONFLICT",
                f"revision 冲突：当前 {current}，请求 {expected_revision}",
                {"currentRevision": current, "expectedRevision": int(expected_revision), "entityId": feedback_id},
            )
        if status == "converted":
            from .requirements import list_requirements

            linked = linked_requirement_id if linked_requirement_id is not None else target.get("linked_requirement_id")
            known = {row.get("requirement_id") for row in list_requirements(project)}
            if not isinstance(linked, str) or not linked.strip() or linked not in known:
                raise ValueError("已转需求必须关联当前项目已登记的需求编号")
        target["status"] = status
        if linked_requirement_id is not None:
            target["linked_requirement_id"] = linked_requirement_id
        target["revision"] = current + 1
        target["updated"] = utc_now()
        target["updated_by"] = actor
        write_ledger(
            path,
            key="feedback",
            rows=items,
            actor=actor,
            tool=tool,
            idempotency_key=idempotency_key,
            summary=f"反馈 {feedback_id} 状态改为 {status}",
            project=project,
            entity="feedback",
            entity_id=str(feedback_id),
            op="status",
            from_revision=current,
            to_revision=current + 1,
            result={
                "ok": True,
                "entity": "feedback",
                "entityId": str(feedback_id),
                "revision": current + 1,
                "row": target,
            },
        )
    return target


class _FeedbackEntity(EntitySpec):
    """feedback 台账实体：字段白名单与行级校验。"""

    entity_name = "feedback"
    yaml_key = "feedback"
    id_field = "feedback_id"
    patch_fields = frozenset(
        {"title", "description", "severity", "status", "module", "source", "linked_requirement_id"}
    )

    def ledger_path(self, project: Path) -> Path:
        return feedback_ledger_path(project)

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
        check_enum(
            row, errors, warnings, "severity", VALID_SEVERITIES, provided=provided, allow_empty=True
        )
        check_enum(row, errors, warnings, "status", VALID_STATUSES, provided=provided)
        return errors, warnings


FEEDBACK_ENTITY = register(_FeedbackEntity())
