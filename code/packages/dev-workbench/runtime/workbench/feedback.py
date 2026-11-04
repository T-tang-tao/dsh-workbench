from __future__ import annotations

from datetime import date
from pathlib import Path
from typing import Any

from security.paths import ensure_within

from .io import load_data, write_yaml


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


def create_feedback(project: Path, fields: dict[str, Any]) -> dict[str, Any]:
    """新建一条反馈，返回写入后的完整条目。"""
    title = (fields.get("title") or "").strip()
    if not title:
        raise ValueError("Issue 标题不能为空")
    description = (fields.get("description") or "").strip()
    if not description:
        raise ValueError("Issue 描述不能为空")
    severity = fields.get("severity") or "medium"
    if severity not in VALID_SEVERITIES:
        raise ValueError(f"severity 必须是 low/medium/high，收到 {severity}")
    path = feedback_ledger_path(project)
    data = load_data(path, {"feedback": []}) or {"feedback": []}
    items = data.setdefault("feedback", [])
    if not isinstance(items, list):
        items = []
        data["feedback"] = items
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
    }
    items.append(feedback)
    write_yaml(path, data)
    return feedback


def update_feedback_status(
    project: Path,
    feedback_id: str,
    status: str,
    linked_requirement_id: str | None = None,
) -> dict[str, Any]:
    """更新反馈状态，可选回填关联需求 ID；找不到时抛 KeyError。"""
    if status not in VALID_STATUSES:
        raise ValueError(f"status 必须是 open/converted/closed，收到 {status}")
    path = feedback_ledger_path(project)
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
    target["status"] = status
    if linked_requirement_id is not None:
        target["linked_requirement_id"] = linked_requirement_id
    write_yaml(path, data)
    return target
