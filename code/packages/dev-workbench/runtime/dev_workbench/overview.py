"""Multi-project projections and explicit functional-case review sidecars."""
from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

from runner.artifacts import atomic_json
from runner.project import project_context, workspace_projects
from security.paths import ensure_within
from workbench.io import load_data


def review_path(context):
    raw = (context.manifest.get("assets") or {}).get("reviews", "test_data/functional-reviews.json")
    if not isinstance(raw, str) or not raw:
        raise ValueError("assets.reviews must be a project-relative path")
    return ensure_within(context.project_dir / raw, context.project_dir, label="assets.reviews")


def reviews(context):
    path = review_path(context)
    if not path.is_file():
        return {}
    value = load_data(path, {})
    if not isinstance(value, dict) or any(not isinstance(key, str) or not isinstance(status, bool) for key, status in value.items()):
        raise ValueError("Functional review sidecar must map case IDs to booleans")
    return value


def review_functional(context, case_ids, reviewed, actor="human:review"):
    """把评审结论写回功能用例 CSV 的「评审状态」列（P1：CSV 是唯一真相源）。

    历史 sidecar（`test_data/functional-reviews.json`）只作为缺列时的兜底，
    不再由本函数写入；`assets` 会在 sidecar 仍存在时给出废弃告警。
    """
    from dev_workbench.assets import asset_view
    from workbench.case_reviews import apply_reviews
    from workbench.io import atomic_write_text

    if not isinstance(reviewed, bool) or not isinstance(case_ids, list) or not case_ids or any(not isinstance(value, str) for value in case_ids):
        raise ValueError("caseIds and reviewed are required")
    view = asset_view(context)
    known = {row["caseId"]: row["source"].rsplit(":", 1)[0] for row in view["functionalCases"]}
    missing = set(case_ids) - set(known)
    if missing:
        raise ValueError("Functional case IDs do not exist in this project")
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    grouped: dict[str, dict[str, bool]] = {}
    for case_id in case_ids:
        grouped.setdefault(known[case_id], {})[case_id] = reviewed
    for source, updates in grouped.items():
        path = ensure_within(context.project_dir / source, context.project_dir, label="function cases")
        with path.open(encoding="utf-8", newline="") as stream:
            text = stream.read()
        new_text, changed = apply_reviews(text, updates, actor=actor, date=today)
        if changed:
            atomic_write_text(path, new_text)
    return asset_view(context)


def overview(workspace: Path, project_ids):
    """Aggregate every requested project that the workspace still registers.

    The dashboard hands us a selection that can drift from the workspace: a
    browser tab keeps a stale choice, or another window removes a project.
    Unregistered IDs are therefore ignored (listed in ignoredProjectIds) instead
    of failing the whole projection. Likewise, a registered project whose
    directory or TEST_PROJECT.yaml disappeared must only add one entry to
    errors -- the remaining projects still aggregate normally. Only a malformed
    payload is a hard error.
    """
    from dev_workbench.assets import asset_view
    from dev_workbench.cli import project_row
    registered = workspace_projects(workspace)
    if not isinstance(project_ids, list) or any(not isinstance(key, str) for key in project_ids):
        raise ValueError("Overview 的 projectIds 必须是字符串数组")
    selected: list[str] = []
    ignored: list[str] = []
    for raw in project_ids:
        bucket = selected if raw in registered else ignored
        if raw not in bucket:
            bucket.append(raw)
    rows, errors, total = [], [], {}
    for key in selected:
        try:
            context = project_context(registered[key])
            view = asset_view(context)
            row = {"project": project_row(context), "summary": view["summary"], "errors": view["errors"], "warnings": view["warnings"]}
        except (ValueError, OSError) as exc:
            errors.append(f"{key}: {exc}")
            continue
        rows.append(row)
        errors.extend(f"{key}: {message}" for message in view["errors"])
        for metric, count in view["summary"].items():
            total[metric] = total.get(metric, 0) + count
    for metric in ("requirements", "coveredRequirements", "acceptanceCriteria", "coveredAcceptanceCriteria", "highRiskUncovered", "functionalCases", "automationCases", "implementedCases", "openDefects", "pendingReviews", "apiDefinitions", "apiCases", "businessScenarios", "testPlans", "defects"):
        total.setdefault(metric, 0)
    return {"projectIds": selected, "ignoredProjectIds": ignored, "projects": rows, "summary": total,
            "generatedAt": datetime.now().astimezone().isoformat(timespec="seconds"), "errors": errors}
