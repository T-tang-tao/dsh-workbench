"""Workspace-wide cockpit projection: one read-only view over every accessible project.

The cockpit answers three questions for the workspace dashboard -- how far the
accessible projects are, what is still open, and what looks risky. Three rules
shape this module:

1. Numbers are never invented. A project whose assets cannot be read keeps a
   row with `summary=None` and its own errors; every aggregate that would have
   to include it becomes `None` (unknown) instead of counting it as zero.
2. The scan scope is the same accessible project set as the project settings
   page (`projects.workspace_view`). A registration whose manifest cannot be
   read is skipped and disclosed as a warning, never as a project row.
3. Pending items reuse the exact predicates of `assets.asset_view`, so the
   per-project open counts can never drift from the project screens.
"""
from __future__ import annotations

from datetime import datetime
from pathlib import Path

from runner.project import project_context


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
SOURCE_LABELS = {"feedback": "Issues", "defect": "缺陷管理", "proposal": "方案审阅", "cases": "用例评审"}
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
    invalid_case_ids = sum(str(problem).lstrip().startswith("case_id 格式不合规:") for problem in errors)
    if invalid_case_ids:
        risks.append(f"{invalid_case_ids} 条用例编号有误")
    if len(errors) > invalid_case_ids:
        risks.append(f"{len(errors) - invalid_case_ids} 项资产读取错误")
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
    """Project every accessible project of one workspace."""
    from dev_workbench.assets import asset_view
    from dev_workbench.projects import workspace_view

    # 项目配置页与驾驶舱共用同一份快照：只包含已登记、启用且项目清单可读的项目，
    # 不可读的登记项在那里只作为 warning 披露，这里不能再把它变回一行「项目」。
    accessible = workspace_view(workspace)
    root = Path(accessible["workspaceRoot"])
    rows, todos, errors = [], [], []
    warnings = list(accessible.get("warnings") or [])
    included, summaries = [], []
    for item in sorted(accessible["projects"], key=lambda row: row["id"]):
        key = item["id"]
        try:
            context = project_context(Path(item["path"]), workspace_root=root)
        except (ValueError, OSError) as exc:
            # 两次读取之间清单被并发替换时仍不能让整页失败：与项目配置页同样跳过并披露。
            warnings.append(f"项目 {key} 无法读取，已跳过：{exc}")
            continue
        included.append(key)
        try:
            view = asset_view(context)
        except (ValueError, OSError) as exc:
            # 清单可读、资产不可读：项目本身仍可访问，保留行并让指标保持未知，
            # 其他项目继续参与汇总。
            errors.append(f"{key}: {exc}")
            rows.append({"id": key, "name": _project_name(context), "path": str(context.project_dir), "summary": None,
                         "pending": None, "risks": [], "errors": [str(exc)], "warnings": []})
            summaries.append(None)
            continue
        project_todos = _todos(context, view)
        rows.append({"id": context.project_id, "name": _project_name(context), "path": str(context.project_dir),
                     "summary": view["summary"], "pending": len(project_todos), "risks": _risks(view),
                     "errors": list(view["errors"]), "warnings": list(view["warnings"])})
        todos.extend(project_todos)
        summaries.append(view["summary"])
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
        "warnings": warnings,
    }
