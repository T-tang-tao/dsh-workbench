"""Workspace-wide cockpit projection: one read-only view over every registered project.

The cockpit answers three questions for the workspace dashboard -- how far the
registered projects are, what is still open, and what looks risky. Two rules
shape this module:

1. Numbers are never invented. A project whose assets cannot be read keeps a
   row with `summary=None` and its own errors; every aggregate that would have
   to include it becomes `None` (unknown) instead of counting it as zero.
2. Pending items reuse the exact predicates of `assets.asset_view`, so the
   per-project open counts can never drift from the project screens.
"""
from __future__ import annotations

from datetime import datetime
from pathlib import Path

from runner.project import project_context, workspace_projects


# Same metric vocabulary as assets.asset_view()["summary"]; a total is only a
# number when every project it covers actually reports that metric.
METRICS = (
    "requirements", "coveredRequirements", "acceptanceCriteria", "coveredAcceptanceCriteria",
    "highRiskUncovered", "functionalCases", "automationCases", "implementedCases",
    "pendingReviews", "apiDefinitions", "apiCases", "businessScenarios", "testPlans",
    "defects", "openDefects", "openFeedback", "openProposals",
)

# Ledger predicates copied verbatim from assets.py so both projections agree.
CLOSED_FEEDBACK = {"converted", "closed"}
CLOSED_PROPOSALS = {"implemented", "rejected"}
CLOSED_DEFECTS = {"closed", "已关闭"}

SOURCE_ORDER = ("feedback", "defect", "proposal", "cases")
SOURCE_LABELS = {"feedback": "问题反馈", "defect": "缺陷管理", "proposal": "方案审阅", "cases": "用例评审"}
SOURCE_SECTIONS = {"feedback": "feedback", "defect": "defects", "proposal": "proposals", "cases": "cases"}


def _text(value) -> str:
    return value if isinstance(value, str) else ""


def _project_name(context) -> str:
    project = context.manifest.get("project") or {}
    name = project.get("name") if isinstance(project, dict) else None
    return str(name) if name else context.project_id


def _todo(source, project_id, project_name, row, status, priority, at, at_label):
    return {
        "id": _text(row.get("id")),
        "title": _text(row.get("title")),
        "source": source,
        "sourceLabel": SOURCE_LABELS[source],
        "projectId": project_id,
        "projectName": project_name,
        "module": _text(row.get("module")),
        "status": status,
        "priority": priority,
        "at": at,
        "atLabel": at_label,
        "section": SOURCE_SECTIONS[source],
    }


def _todos(context, view) -> list:
    project_id, project_name = context.project_id, _project_name(context)
    rows = []
    for item in view["feedback"]:
        status = _text(item.get("status"))
        if status in CLOSED_FEEDBACK:
            continue
        rows.append(_todo("feedback", project_id, project_name, item, status, _text(item.get("severity")),
                          _text(item.get("created")), "创建"))
    for item in view["defects"]:
        status = _text(item.get("status"))
        if status.lower() in CLOSED_DEFECTS:
            continue
        # The defect ledger carries no timestamp field; it stays empty instead
        # of being guessed from a file mtime.
        rows.append(_todo("defect", project_id, project_name, item, status, _text(item.get("severity")), "", ""))
    for item in view["proposals"]:
        status = _text(item.get("status"))
        if status in CLOSED_PROPOSALS:
            continue
        updated = _text(item.get("updatedAt")) or _text(item.get("created"))
        rows.append(_todo("proposal", project_id, project_name, item, status, "", updated, "更新"))
    pending = sum(not row["reviewed"] for row in view["functionalCases"])
    if pending:
        rows.append({
            "id": f"cases:{project_id}",
            "title": f"{pending} 个功能用例待评审",
            "source": "cases",
            "sourceLabel": SOURCE_LABELS["cases"],
            "projectId": project_id,
            "projectName": project_name,
            "module": "",
            "status": "pending",
            "priority": "",
            "at": "",
            "atLabel": "",
            "section": SOURCE_SECTIONS["cases"],
            "counter": pending,
        })
    return rows


def _risks(view) -> list:
    summary = view.get("summary") or {}
    risks = []
    high = summary.get("highRiskUncovered")
    if isinstance(high, int) and high > 0:
        risks.append(f"{high} 条高风险需求未覆盖用例")
    open_defects = summary.get("openDefects")
    if isinstance(open_defects, int) and open_defects > 0:
        risks.append(f"{open_defects} 个缺陷未关闭")
    errors = view.get("errors") or []
    if errors:
        risks.append(f"{len(errors)} 项资产读取错误")
    return risks


def _totals(summaries) -> dict:
    """Sum only metrics every included project reports; anything else is unknown."""
    totals = {}
    for metric in METRICS:
        if any(not isinstance(summary, dict) or metric not in summary for summary in summaries):
            totals[metric] = None
        else:
            totals[metric] = sum(summary[metric] for summary in summaries)
    return totals


def cockpit(workspace: Path) -> dict:
    """Project every registered, enabled project of one workspace."""
    from dev_workbench.assets import asset_view
    registered = workspace_projects(workspace)
    rows, todos, errors = [], [], []
    included, summaries = [], []
    for key in sorted(registered):
        manifest_path = registered[key]
        try:
            context = project_context(manifest_path)
            view = asset_view(context)
        except (ValueError, OSError) as exc:
            # One broken project must not blank the dashboard: it keeps a row
            # with summary=None and the other projects keep aggregating.
            errors.append(f"{key}: {exc}")
            rows.append({"id": key, "name": key, "path": str(manifest_path.parent), "summary": None,
                         "pending": None, "risks": [], "errors": [str(exc)], "warnings": []})
            summaries.append(None)
            continue
        project_todos = _todos(context, view)
        rows.append({"id": context.project_id, "name": _project_name(context), "path": str(context.project_dir),
                     "summary": view["summary"], "pending": len(project_todos), "risks": _risks(view),
                     "errors": list(view["errors"]), "warnings": list(view["warnings"])})
        todos.extend(project_todos)
        summaries.append(view["summary"])
        included.append(context.project_id)
    todos.sort(key=lambda row: (row["projectName"], SOURCE_ORDER.index(row["source"])))
    summary = {
        "projects": len(included),
        # TEST_PROJECT.yaml declares no lifecycle or archive state, so an
        # "active projects" count would be invented. It stays unknown.
        "activeProjects": None,
        "pending": len(todos) if all(isinstance(item, dict) for item in summaries) else None,
    }
    summary.update(_totals(summaries))
    return {
        "generatedAt": datetime.now().astimezone().isoformat(timespec="seconds"),
        "projectIds": included,
        "ignoredProjectIds": [],
        "projects": rows,
        "todos": todos,
        "summary": summary,
        "errors": errors,
        "warnings": [],
    }
