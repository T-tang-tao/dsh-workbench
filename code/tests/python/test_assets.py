"""Read-only asset projections preserve design, automation and evidence boundaries."""
from __future__ import annotations

import csv
import io
import json
import os
from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace

import pytest
import yaml

from ledger_fixture import write_requirements

RUNTIME = Path(__file__).resolve().parents[2] / "packages/dev-workbench/runtime"


def write_yaml(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(yaml.safe_dump(value, allow_unicode=True, sort_keys=False), encoding="utf-8")


def write_design(path, rows):
    path.parent.mkdir(parents=True, exist_ok=True)
    text = io.StringIO(newline="")
    writer = csv.writer(text)
    writer.writerow(["所属系统", "所属模块", "业务场景", "case_id", "前置条件", "操作步骤", "预期结果", "级别", "类型", "阶段", "实际状态"])
    writer.writerows(rows)
    path.write_text(text.getvalue(), encoding="utf-8-sig")


@pytest.fixture
def asset_project(tmp_path):
    workspace = tmp_path / "中文 external workspace"
    project = workspace / "project/demo"
    write_yaml(workspace / "DEV_WORKSPACE.yaml", {"schema_version": 2, "projects": {"demo": "project/demo"}})
    write_yaml(project / "TEST_PROJECT.yaml", {
        "schema_version": 2, "project": {"id": "demo", "name": "Demo", "prefix": "DEMO"},
        "execution": {"test_entry": "testcases"}, "output": {"directory": "reports"},
        "assets": {"requirements": "docs/requirements.yaml", "cases": "testcases", "defects": "docs/custom/issues.yaml"},
    })
    write_requirements(project / "docs/requirements.yaml", {
        "modules": [{"module_id": "auth", "name": "账号认证", "docs": "docs/功能模块/auth", "status": "active"}],
        "requirements": [
            {"requirement_id": "DEMO-AUTH-001", "title": "登录", "module_id": "auth", "risk": "high", "status": "active", "description": "合法账号可以登录", "source": "https://example.test/req/1", "acceptance_criteria": [{"ac_id": "DEMO-AUTH-001-AC-001", "text": "进入工作台", "status": "active"}]},
            {"requirement_id": "DEMO-DATA-001", "title": "导出", "module_id": "data", "risk": "high", "status": "active", "acceptance_criteria": [{"ac_id": "DEMO-DATA-001-AC-001", "text": "下载文件", "status": "active"}]},
            {"requirement_id": "DEMO-AUTH-002", "title": "延后范围", "module_id": "auth", "risk": "low", "status": "deferred", "acceptance_criteria": [{"ac_id": "DEMO-AUTH-002-AC-001", "text": "未来验证", "status": "deferred"}]},
        ], "traceability": {"coverage_statuses": ["active"], "fail_high_risk_zero_coverage": True},
    })
    implementation = project / "testcases/auth/test_login.py"
    implementation.parent.mkdir(parents=True)
    implementation.write_text("def test_login():\n    pass\n", encoding="utf-8")
    write_yaml(project / "testcases/auth/data/login.yaml", {"cases": [{
        "case_id": "demo_auth_login_01", "title": "登录接口", "module": "auth", "priority": "P0", "type": "api",
        "execution_model": "pytest", "inputs": {}, "expectations": {},
        "automation": {"status": "automated", "implementation": "testcases/auth/test_login.py"},
        "requirement_ids": ["DEMO-AUTH-001"], "acceptance_criteria": ["DEMO-AUTH-001-AC-001"],
    }]})
    design = project / "docs/功能模块/auth/02-用例管理/功能用例.csv"
    write_design(design, [
        ["Demo", "auth", "登录成功", "demo_auth_login_01", "已注册账号", "输入账号\n点击登录", "进入工作台", "P0", "功能", "回归", "未执行"],
        ["Demo", "auth", "账号锁定", "demo_auth_lock_02", "", "多次输入错误密码", "账号锁定", "P1", "功能", "设计", "待评审"],
    ])
    write_yaml(project / "docs/custom/issues.yaml", {"defects": [{
        "defect_id": "DFT-001", "title": "导出空文件", "severity": "high", "status": "new",
        "requirement_ids": ["DEMO-DATA-001"], "case_ids": [], "regression_case_ids": [],
        "discovered_in": "export-run", "expected": "包含记录", "actual": "空文件", "evidence": ["reports/export-run/result.json"],
    }]})
    write_yaml(project / "docs/功能模块/defects.yaml", {"defects": [{"defect_id": "DECOY", "title": "wrong ledger"}]})
    return workspace, project


def call_assets(asset_project, *extra):
    return subprocess.run([sys.executable, str(RUNTIME / "cli.py"), "assets", "--workspace", str(asset_project[0]), "--project", "demo", "--json", *extra],
                          text=True, encoding="utf-8", capture_output=True, env={**os.environ, "PYTHONUTF8": "1"})


def _append_changes(asset_project, changes):
    """在需求台账上层追加 changes，用于验证变更流水投影。"""
    path = asset_project[1] / "docs/requirements.yaml"
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    data["changes"] = changes
    write_requirements(path, data)


def test_assets_warns_about_functional_cases_without_requirement_links(asset_project):
    process = call_assets(asset_project)
    assert process.returncode == 0, process.stderr
    view = json.loads(process.stdout)
    warnings = " ".join(view["warnings"])
    assert "CASE_WITHOUT_REQUIREMENT" in warnings
    assert "demo_auth_lock_02" in warnings


def test_assets_keeps_zero_coverage_warnings_inside_the_coverage_denominator(asset_project):
    process = call_assets(asset_project)
    assert process.returncode == 0, process.stderr
    view = json.loads(process.stdout)
    warnings = " ".join(view["warnings"])
    assert "DEMO-DATA-001" in warnings
    assert "DEMO-AUTH-002" not in warnings
    assert "DEMO-AUTH-002-AC-001" not in warnings


def test_assets_projects_requirement_change_log_and_last_updated(asset_project):
    _append_changes(asset_project, [
        {"date": "2026-10-21", "requirement_id": "DEMO-AUTH-001", "actor": "需求分析师", "action": "created",
         "from": "", "to": "draft", "summary": "登记登录需求", "source": "用户确认"},
        {"date": "2026-10-23", "requirement_id": "DEMO-AUTH-001", "actor": "评审人", "action": "activated",
         "from": "draft", "to": "active", "summary": "评审通过进入基线", "source": "评审会"},
    ])
    process = call_assets(asset_project)
    assert process.returncode == 0, process.stderr
    view = json.loads(process.stdout)
    assert view["changes"] == [
        {"date": "2026-10-21", "requirementId": "DEMO-AUTH-001", "actor": "需求分析师", "action": "created",
         "from": "", "to": "draft", "summary": "登记登录需求", "source": "用户确认"},
        {"date": "2026-10-23", "requirementId": "DEMO-AUTH-001", "actor": "评审人", "action": "activated",
         "from": "draft", "to": "active", "summary": "评审通过进入基线", "source": "评审会"},
    ]
    requirement = next(row for row in view["requirements"] if row["id"] == "DEMO-AUTH-001")
    assert requirement["updatedAt"] == "2026-10-23"
    assert view["errors"] == []


def test_assets_tolerates_malformed_change_log_with_warnings_only(asset_project):
    _append_changes(asset_project, [
        {"date": "2026/10/21", "requirement_id": "DEMO-GHOST-001", "action": "renamed", "summary": ""},
        "not-an-object",
    ])
    process = call_assets(asset_project)
    assert process.returncode == 0, process.stderr
    view = json.loads(process.stdout)
    assert view["errors"] == []
    joined = " ".join(view["warnings"])
    assert "changes 第 1 条" in joined
    assert "DEMO-GHOST-001" in joined
    assert "changes 第 2 条" in joined


def _set_requirement_code_impact(asset_project, requirement_id, value):
    """在需求台账上给指定需求写遗留 code_impact，用于验证该字段已被忽略。"""
    path = asset_project[1] / "docs/requirements.yaml"
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    for row in data["requirements"]:
        if row["requirement_id"] == requirement_id:
            row["code_impact"] = value
    write_requirements(path, data)


def test_assets_ignores_legacy_requirement_code_impact(asset_project):
    """需求级 code_impact 与项目级研发模式都已删除：遗留台账字段不参与投影，也不出现 codeImpact。"""
    _set_requirement_code_impact(asset_project, "DEMO-DATA-001", " none ")
    process = call_assets(asset_project)
    assert process.returncode == 0, process.stderr
    view = json.loads(process.stdout)
    assert all("codeImpact" not in row for row in view["requirements"])
    assert view["errors"] == []


def test_assets_without_change_log_reports_empty_list(asset_project):
    process = call_assets(asset_project)
    assert process.returncode == 0, process.stderr
    view = json.loads(process.stdout)
    assert view["changes"] == []
    assert all(row["updatedAt"] == "" for row in view["requirements"])


def test_assets_exposes_real_requirements_design_steps_and_full_manifest_defects(asset_project):
    process = call_assets(asset_project)
    assert process.returncode == 0, process.stderr
    view = json.loads(process.stdout)
    assert view["projectId"] == "demo"
    assert view["requirements"][0] == {
        "id": "DEMO-AUTH-001", "title": "登录", "description": "合法账号可以登录", "module": "auth", "risk": "high", "status": "active",
        "revision": 0,
        "source": "https://example.test/req/1", "caseIds": ["demo_auth_login_01"], "updatedAt": "",
        "acceptanceCriteria": [{"id": "DEMO-AUTH-001-AC-001", "text": "进入工作台", "caseIds": ["demo_auth_login_01"]}],
    }
    assert len(view["functionalCases"]) == 2
    first = view["functionalCases"][0]
    assert first["caseId"] == "demo_auth_login_01" and first["title"] == "登录成功"
    assert first["steps"] == "输入账号\n点击登录" and first["expected"] == "进入工作台"
    assert first["source"].endswith("02-用例管理/功能用例.csv:2")
    assert first["implemented"] and not view["functionalCases"][1]["implemented"]
    assert view["defects"] == [{"id": "DFT-001", "title": "导出空文件", "module": "data", "severity": "high", "status": "new", "revision": 0, "expected": "包含记录", "actual": "空文件", "runId": "export-run", "caseIds": [], "regressionCaseIds": [], "requirementIds": ["DEMO-DATA-001"], "evidence": ["reports/export-run/result.json"], "source": "docs/custom/issues.yaml"}]


def test_assets_summary_respects_audit_denominators_and_does_not_count_csv_as_automation(asset_project):
    process = call_assets(asset_project)
    assert process.returncode == 0, process.stderr
    view = json.loads(process.stdout)
    assert view["summary"] == {"requirements": 2, "coveredRequirements": 1, "acceptanceCriteria": 2, "coveredAcceptanceCriteria": 1,
                               "highRiskUncovered": 2, "functionalCases": 2, "automationCases": 1, "implementedCases": 1, "openDefects": 1,
                               "pendingReviews": 2, "apiDefinitions": 0, "apiCases": 0, "businessScenarios": 0, "testPlans": 0, "defects": 1,
                               "openFeedback": 0, "openProposals": 0}
    auth = next(module for module in view["modules"] if module["id"] == "auth")
    assert auth == {"id": "auth", "name": "账号认证", "requirements": 1, "requirementsTotal": 2, "draftRequirements": 1, "coveredRequirements": 1, "functionalCases": 2, "automationCases": 1, "implementedCases": 1, "declared": True}


def test_module_rows_mark_declared_modules(asset_project):
    process = call_assets(asset_project)
    assert process.returncode == 0, process.stderr
    view = json.loads(process.stdout)
    rows = {row["id"]: row for row in view["modules"]}
    # 台账声明过的模块带 declared=True。
    assert rows["auth"]["declared"] is True
    # 只在需求/用例 module 字段里被引用的模块保留计数，但不进模块树与模块筛选。
    assert rows["data"]["declared"] is False



def test_assets_projects_proposals_ledger_without_touching_coverage(asset_project):
    project = asset_project[1]
    write_yaml(project / "docs/功能模块/proposals.yaml", {"proposals": [
        {"proposal_id": "PROP-20261023-001", "title": "拆分结算模块", "description": "订单与结算耦合过深",
         "module": "结算", "kind": "new-module", "status": "draft", "plan": "拆出独立模块", "impact": "订单",
         "source": "反馈 FB-20261023-001", "linked_requirement_ids": ["DEMO-DATA-001"],
         "linked_feedback_ids": ["FB-20261023-001"], "created": "2026-10-23", "updated_at": "2026-11-02",
         "revisions": [{"at": "2026-11-02", "fields": ["plan", "impact"], "summary": "补齐实施步骤"}]},
        {"proposal_id": "PROP-20261023-002", "title": "迭代登录模块", "description": "登录态续期",
         "module": "auth", "kind": "iterate", "status": "implemented", "created": "2026-10-23", "updated_at": "2026-10-23"},
    ]})
    process = call_assets(asset_project)
    assert process.returncode == 0, process.stderr
    view = json.loads(process.stdout)
    assert len(view["proposals"]) == 2
    first = next(row for row in view["proposals"] if row["id"] == "PROP-20261023-001")
    assert first["kind"] == "new-module" and first["status"] == "draft"
    assert first["linkedRequirementIds"] == ["DEMO-DATA-001"]
    assert first["linkedFeedbackIds"] == ["FB-20261023-001"]
    assert first["source"] == "反馈 FB-20261023-001"
    # 修订记录只投影日期、字段名与说明；旧台账没有该字段时按空数组带出。
    assert first["revisions"] == [{"at": "2026-11-02", "fields": ["plan", "impact"], "summary": "补齐实施步骤"}]
    second = next(row for row in view["proposals"] if row["id"] == "PROP-20261023-002")
    assert second["source"].endswith("docs/功能模块/proposals.yaml")
    assert second["revisions"] == []
    assert view["summary"]["openProposals"] == 1
    # 方案是独立资产：不改写需求覆盖率口径。
    assert view["summary"]["requirements"] == 2
    assert view["summary"]["coveredRequirements"] == 1


def test_assets_without_proposals_ledger_stays_quiet(asset_project):
    process = call_assets(asset_project)
    assert process.returncode == 0, process.stderr
    view = json.loads(process.stdout)
    assert view["proposals"] == []
    assert not any("proposals.yaml" in message for message in view["warnings"])


def test_assets_quality_gates_share_the_catalog_definition(asset_project):
    """门禁与审计/状态报告同源：资产快照直接带 catalog.apply_gates 的失败项，页面不复算阈值。"""
    from dev_workbench.assets import asset_view
    from runner.project import project_context
    from workbench.catalog import apply_gates, audit

    project = asset_project[1]
    view = asset_view(project_context(project))
    expected = apply_gates(audit(project), project)
    assert view["qualityGates"]["failures"] == expected
    # 夹具里 DEMO-DATA-001 是高风险 active 且零用例：门禁必须报出来，而不是悄悄通过。
    assert any("DEMO-DATA-001" in message for message in expected)


def test_api_only_requirement_coverage_matches_project_and_module_without_covering_acceptance_criteria(asset_project):
    from runner.project import project_context
    from dev_workbench.assets import asset_view
    from dev_workbench.automation import save_asset

    context = project_context(asset_project[1])
    from dev_workbench.automation import automation_view
    revision = automation_view(context)["revision"]
    saved = save_asset(context, "api", {
        "id": "data-export", "name": "导出", "module": "data", "method": "GET", "path": "/export",
        "requestSchemaJson": "{}", "responseSchemaJson": "{}", "source": "manual", "deprecated": False,
    }, revision)
    save_asset(context, "api-case", {
        "caseId": "demo_api_export_01", "title": "导出 API", "module": "data", "apiId": "data-export",
        "priority": "P1", "requirementIds": ["DEMO-DATA-001"], "functionalCaseIds": [],
        "inputJson": "{}", "assertionsJson": "[]", "reviewed": True, "enabled": True,
    }, saved["revision"])

    view = asset_view(context)
    requirement = next(row for row in view["requirements"] if row["id"] == "DEMO-DATA-001")
    data = next(row for row in view["modules"] if row["id"] == "data")
    auth = next(row for row in view["modules"] if row["id"] == "auth")
    assert requirement["caseIds"] == ["demo_api_export_01"]
    assert requirement["acceptanceCriteria"][0]["caseIds"] == []
    # F610：只有需求级关联、AC 全空时，需求不算覆盖（需求覆盖不再独立于验收标准覆盖）。
    assert view["summary"]["coveredRequirements"] == 1
    assert view["summary"]["highRiskUncovered"] == 1
    assert view["summary"]["acceptanceCriteria"] == 2
    assert view["summary"]["coveredAcceptanceCriteria"] == 1
    assert data["coveredRequirements"] == 0
    assert data["automationCases"] == 1
    assert auth["coveredRequirements"] == 1


def test_project_coverage_retains_active_deferred_audit_denominator(asset_project):
    from runner.project import project_context
    from dev_workbench.assets import asset_view

    context = project_context(asset_project[1])
    view = asset_view(context)
    auth = next(row for row in view["modules"] if row["id"] == "auth")

    assert view["summary"]["requirements"] == 2
    assert view["summary"]["coveredRequirements"] == 1
    assert view["requirements"][-1]["id"] == "DEMO-AUTH-002"
    assert view["requirements"][-1]["caseIds"] == []
    assert auth["requirements"] == 1
    assert auth["coveredRequirements"] == 1


def test_audit_without_declared_traceability_keeps_draft_out_of_the_denominator(asset_project):
    """未声明 traceability.coverage_statuses 时按规格默认只把 active 计入分母。"""
    from workbench.catalog import audit

    project = asset_project[1]
    path = project / "docs/requirements.yaml"
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    data.pop("traceability")
    data["requirements"].append({
        "requirement_id": "DEMO-AUTH-003", "title": "未评审草稿", "module_id": "auth", "risk": "low",
        "status": "draft", "acceptance_criteria": [{"ac_id": "DEMO-AUTH-003-AC-001", "text": "待评审确认", "status": "draft"}],
    })
    write_requirements(path, data)

    report = audit(project)

    assert report["errors"] == []
    assert report["coverage_policy"]["coverage_statuses"] == ["active"]
    assert report["summary"]["requirements"] == 4
    assert report["summary"]["requirement_denominator"] == 2
    assert report["summary"]["acceptance_criteria_denominator"] == 2
    assert {row["requirement_id"]: row["included"] for row in report["matrix"]} == {
        "DEMO-AUTH-001": True,
        "DEMO-DATA-001": True,
        "DEMO-AUTH-002": False,
        "DEMO-AUTH-003": False,
    }
    draft = next(row for row in report["matrix"] if row["requirement_id"] == "DEMO-AUTH-003")
    assert draft["exclusion_reason"] == "status excluded by coverage_statuses"


def test_functional_design_links_cover_requirements_without_counting_as_automation(asset_project):
    from runner.project import project_context
    from dev_workbench.assets import asset_view

    project = asset_project[1]
    design = project / "docs/功能模块/auth/02-用例管理/功能用例.csv"
    text = io.StringIO(newline="")
    writer = csv.writer(text)
    writer.writerow(["所属模块", "业务场景", "case_id", "操作步骤", "预期结果", "需求id"])
    writer.writerow(["auth", "登录成功", "demo_auth_login_01", "输入账号", "进入工作台", "DEMO-AUTH-001"])
    writer.writerow(["data", "导出设计", "demo_auth_lock_02", "准备导出", "下载文件", "DEMO-DATA-001"])
    design.write_text(text.getvalue(), encoding="utf-8-sig")

    view = asset_view(project_context(project))
    data = next(row for row in view["modules"] if row["id"] == "data")
    requirement = next(row for row in view["requirements"] if row["id"] == "DEMO-DATA-001")

    assert "demo_auth_lock_02" in requirement["caseIds"]
    # F610：功能用例只关联需求、未关联 AC 时，需求级覆盖也不能记满。
    assert view["summary"]["coveredRequirements"] == 1
    assert view["summary"]["highRiskUncovered"] == 1
    assert view["summary"]["automationCases"] == 1
    assert data["coveredRequirements"] == 0
    assert data["automationCases"] == 0


def test_acceptance_criteria_denominator_counts_declared_ac_without_status_filter(asset_project):
    """F610：AC 全为 draft（不在 coverage_statuses）时分母仍是台账声明的 2，不能退化成 0/0。"""
    from runner.project import project_context
    from dev_workbench.assets import asset_view

    project = asset_project[1]
    path = project / "docs/requirements.yaml"
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    for requirement in data["requirements"]:
        for criterion in requirement.get("acceptance_criteria", []):
            criterion["status"] = "draft"
    write_requirements(path, data)

    view = asset_view(project_context(project))
    summary = view["summary"]

    assert summary["acceptanceCriteria"] == 2
    assert summary["coveredAcceptanceCriteria"] == 1
    assert summary["coveredRequirements"] == 1
    assert summary["coveredAcceptanceCriteria"] < summary["acceptanceCriteria"]


@pytest.mark.parametrize(("case_module", "file_module", "expected"), [
    (None, "auth", "auth"),
    ("explicit", "auth", "explicit"),
    (None, None, ""),
])
def test_static_case_modules_inherit_file_metadata_without_changing_execution_payload(asset_project, case_module, file_module, expected):
    from runner.project import project_context
    from dev_workbench.assets import asset_view
    from dev_workbench.cli import project_view
    from utils.case_schema import case_digest
    from workbench.catalog import load_catalog

    project = asset_project[1]
    path = project / "testcases/auth/data/login.yaml"
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    case = data["cases"][0]
    case.pop("module")
    if case_module is not None:
        case["module"] = case_module
    if file_module is not None:
        data["meta"] = {"module": file_module}
    write_yaml(path, data)
    before = path.read_bytes()
    # A defect without its own module follows the exact linked case metadata.
    defect_path = project / "docs/custom/issues.yaml"
    write_yaml(defect_path, {"defects": [{"defect_id": "DFT-MODULE", "case_ids": [case["case_id"]]}]})

    context = project_context(project)
    assert project_view(context)["cases"][0]["module"] == expected
    assets = asset_view(context)
    assert assets["defects"][0]["module"] == expected
    assert assets["summary"]["automationCases"] == assets["summary"]["implementedCases"] == 1
    if expected:
        module = next(row for row in assets["modules"] if row["id"] == expected)
        assert module["automationCases"] == module["implementedCases"] == 1
    else:
        # A module-looking case ID is not a declaration of module membership.
        assert all(row["automationCases"] == row["implementedCases"] == 0 for row in assets["modules"])
    raw = load_catalog(project).cases[0]
    assert {key: value for key, value in raw.items() if key != "_source"} == case
    assert case_digest(raw, project_dir=project) == case_digest(case, project_dir=project)
    assert path.read_bytes() == before


def test_assets_resolved_defects_stay_open_until_regression_closes_them(asset_project):
    path = asset_project[1] / "docs/custom/issues.yaml"
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    issue = data["defects"][0]
    issue.update(module_id="regression", status="resolved")
    data["defects"].append({"defect_id": "DFT-002", "title": "已核验", "status": "closed"})
    write_yaml(path, data)
    process = call_assets(asset_project)
    assert process.returncode == 0, process.stderr
    view = json.loads(process.stdout)
    assert view["defects"][0]["module"] == "regression"
    assert view["summary"]["openDefects"] == 1


@pytest.fixture
def visual_defect_project(asset_project):
    from runner.project import project_context
    from dev_workbench.automation import save_asset

    project = asset_project[1]
    manifest_path = project / "TEST_PROJECT.yaml"
    manifest = yaml.safe_load(manifest_path.read_text(encoding="utf-8"))
    manifest["assets"].update(apis="docs/contracts/endpoints.json", api_cases="docs/regression/api.yaml",
                              scenarios="docs/regression/scenarios.yaml")
    write_yaml(manifest_path, manifest)
    context = project_context(project)
    save_asset(context, "api", {
        "id": "health", "name": "Health", "module": "auth", "method": "GET", "path": "/health",
        "requestSchemaJson": "{}", "responseSchemaJson": "{}", "source": "manual", "deprecated": False,
    })
    common = {"title": "Health regression", "module": "auth", "priority": "P1",
              "requirementIds": [], "functionalCaseIds": [], "reviewed": True, "enabled": True}
    save_asset(context, "api-case", {
        **common, "caseId": "demo_api_health_01", "apiId": "health", "inputJson": "{}", "assertionsJson": "[]",
    })
    save_asset(context, "scenario", {
        **common, "caseId": "demo_flow_health_01", "variablesJson": "{}", "cleanupSteps": [],
        "steps": [{"id": "health", "apiId": "health", "inputJson": "{}", "assertionsJson": "[]"}],
    })
    write_yaml(project / "docs/custom/issues.yaml", {"defects": [{
        "defect_id": "DFT-VISUAL", "title": "Health regression", "status": "resolved",
        "case_ids": ["demo_auth_login_01", "demo_api_health_01", "demo_flow_health_01"],
        "regression_case_ids": ["demo_api_health_01", "demo_flow_health_01"],
    }]})
    return context


def test_defects_accept_visual_api_and_scenario_references_without_changing_execution_cases(visual_defect_project):
    from dev_workbench.assets import asset_view
    from utils.case_schema import case_digest
    from workbench.catalog import audit, load_catalog

    context = visual_defect_project
    project = context.project_dir
    before = {path.relative_to(project): path.read_bytes() for path in project.rglob("*") if path.is_file()}
    case = load_catalog(project).cases[0]
    digest = case_digest(case, project_dir=project)

    report = audit(project)
    view = asset_view(context)

    assert report["errors"] == []
    assert view["errors"] == []
    assert report["defects"][0]["regression_cases"] == ["demo_api_health_01", "demo_flow_health_01"]
    assert view["defects"][0]["caseIds"] == ["demo_auth_login_01", "demo_api_health_01", "demo_flow_health_01"]
    assert report["summary"]["cases"] == 1
    assert report["summary"]["automated_cases"] == 1
    assert load_catalog(project).cases == [case]
    assert case_digest(load_catalog(project).cases[0], project_dir=project) == digest
    assert {path.relative_to(project): path.read_bytes() for path in project.rglob("*") if path.is_file()} == before


def test_defects_still_report_missing_cases_when_visual_assets_are_present(visual_defect_project):
    from workbench.catalog import audit

    project = visual_defect_project.project_dir
    write_yaml(project / "docs/custom/issues.yaml", {"defects": [{
        "defect_id": "DFT-MISSING", "title": "Unknown regression", "status": "resolved",
        "case_ids": ["demo_api_health_01", "demo_absent_01"],
        "regression_case_ids": ["demo_flow_health_01", "demo_absent_02"],
    }]})

    assert audit(project)["errors"] == [
        "缺陷 DFT-MISSING 关联不存在的用例: demo_absent_01",
        "缺陷 DFT-MISSING 回归用例不存在: demo_absent_02",
    ]


def test_invalid_visual_definition_cannot_satisfy_defect_reference(visual_defect_project):
    from workbench.catalog import audit

    project = visual_defect_project.project_dir
    path = project / "docs/regression/api.yaml"
    value = yaml.safe_load(path.read_text(encoding="utf-8"))
    value["apiCases"][0]["apiId"] = "missing-api"
    write_yaml(path, value)

    errors = audit(project)["errors"]
    assert any("missing-api" in error for error in errors)
    assert any("demo_api_health_01" in error and "关联不存在的用例" in error for error in errors)


def test_audit_reports_visual_identity_collision_with_static_execution_case(visual_defect_project):
    from workbench.catalog import audit

    project = visual_defect_project.project_dir
    path = project / "docs/regression/api.yaml"
    value = yaml.safe_load(path.read_text(encoding="utf-8"))
    value["apiCases"][0]["caseId"] = "demo_auth_login_01"
    write_yaml(path, value)

    assert "重复用例 ID: demo_auth_login_01" in audit(project)["errors"]


def test_assets_skips_archives_and_cache_design_copies_and_writes_nothing(asset_project):
    project = asset_project[1]
    for relative in ("reports/old/02-用例管理", "docs/.cache/02-用例管理", "docs/.venv/02-用例管理"):
        write_design(project / relative / "功能用例.csv", [["", "auth", "copy", "demo_copy_99", "", "", "", "P2", "", "", ""]])
    before = {path.relative_to(project).as_posix(): path.read_bytes() for path in project.rglob("*") if path.is_file()}
    process = call_assets(asset_project)
    assert process.returncode == 0, process.stderr
    assert len(json.loads(process.stdout)["functionalCases"]) == 2
    after = {path.relative_to(project).as_posix(): path.read_bytes() for path in project.rglob("*") if path.is_file()}
    assert after == before
    assert not list(project.rglob("result.json"))


def test_assets_preserves_duplicate_and_invalid_designs_with_diagnostics(asset_project):
    write_design(asset_project[1] / "docs/功能模块/other/02-用例管理/功能用例.csv", [
        ["", "auth", "duplicate", "demo_auth_login_01", "", "", "", "P2", "", "", ""],
        ["", "auth", "missing identity", "", "", "", "", "P2", "", "", ""],
        ["", "auth", "invalid identity", "bad id", "", "", "", "P2", "", "", ""],
    ])
    process = call_assets(asset_project)
    assert process.returncode == 0, process.stderr
    view = json.loads(process.stdout)
    assert len(view["functionalCases"]) == 5
    assert any("重复" in error and "demo_auth_login_01" in error for error in view["errors"])
    assert any("case_id" in error and "missing" in error for error in view["errors"])
    assert any("bad id" in error for error in view["errors"])


def test_assets_designs_manifest_is_authoritative_and_supports_custom_csv_locations(asset_project):
    project = asset_project[1]
    manifest = yaml.safe_load((project / "TEST_PROJECT.yaml").read_text(encoding="utf-8"))
    manifest["assets"]["designs"] = ["specifications/测试设计.csv"]
    write_yaml(project / "TEST_PROJECT.yaml", manifest)
    write_design(project / "specifications/测试设计.csv", [["", "auth", "自定义设计", "demo_custom_03", "", "", "", "P1", "功能", "", "未执行"]])
    process = call_assets(asset_project)
    assert process.returncode == 0, process.stderr
    rows = json.loads(process.stdout)["functionalCases"]
    assert len(rows) == 1 and rows[0]["caseId"] == "demo_custom_03"
    assert rows[0]["source"] == "specifications/测试设计.csv:2"


def test_assets_never_indexes_designs_under_declared_archive_or_venv_roots(asset_project):
    project = asset_project[1]
    manifest = yaml.safe_load((project / "TEST_PROJECT.yaml").read_text(encoding="utf-8"))
    manifest["assets"]["designs"] = ["reports", "docs/.venv"]
    write_yaml(project / "TEST_PROJECT.yaml", manifest)
    for directory in ("reports", "docs/.venv"):
        write_design(project / directory / "功能用例.csv", [["", "auth", "copy", "demo_copy_99", "", "", "", "P2", "", "", ""]])
    process = call_assets(asset_project)
    assert process.returncode == 0, process.stderr
    assert json.loads(process.stdout)["functionalCases"] == []


def test_assets_reads_conventional_test_design_directory_without_counting_arbitrary_csv(asset_project):
    project = asset_project[1]
    row = [["", "auth", "边界条件", "demo_edge_03", "", "", "", "P2", "", "", ""]]
    write_design(project / "docs/测试用例/边界.csv", row)
    write_design(project / "docs/financial-data.csv", row)
    process = call_assets(asset_project)
    assert process.returncode == 0, process.stderr
    assert len(json.loads(process.stdout)["functionalCases"]) == 3


def test_assets_project_root_output_does_not_hide_design_assets(asset_project):
    project = asset_project[1]
    manifest = yaml.safe_load((project / "TEST_PROJECT.yaml").read_text(encoding="utf-8"))
    manifest["output"]["directory"] = "."
    write_yaml(project / "TEST_PROJECT.yaml", manifest)
    process = call_assets(asset_project)
    assert process.returncode == 0, process.stderr
    assert len(json.loads(process.stdout)["functionalCases"]) == 2


def test_assets_reports_missing_explicit_design_source(asset_project):
    project = asset_project[1]
    manifest = yaml.safe_load((project / "TEST_PROJECT.yaml").read_text(encoding="utf-8"))
    manifest["assets"]["designs"] = "docs/typo/功能用例.csv"
    write_yaml(project / "TEST_PROJECT.yaml", manifest)
    process = call_assets(asset_project)
    assert process.returncode == 0, process.stderr
    view = json.loads(process.stdout)
    assert view["functionalCases"] == []
    assert any("docs/typo/功能用例.csv" in error and "不存在" in error for error in view["errors"])


def test_assets_uses_requirement_file_as_source_fallback_and_resolves_unique_module_names(asset_project):
    project = asset_project[1]
    write_design(project / "docs/功能模块/auth/02-用例管理/功能用例.csv", [["", "账号认证", "登录", "demo_auth_login_01", "", "", "", "P0", "", "", ""]])
    process = call_assets(asset_project)
    assert process.returncode == 0, process.stderr
    view = json.loads(process.stdout)
    assert view["requirements"][1]["source"] == "docs/requirements.yaml"
    assert view["functionalCases"][0]["module"] == "auth"
    assert {module["id"] for module in view["modules"]} == {"auth", "data"}


@pytest.mark.parametrize("asset", ["requirements", "defects", "designs"])
def test_assets_rejects_manifest_asset_paths_outside_project(asset_project, asset):
    manifest = asset_project[1] / "TEST_PROJECT.yaml"
    data = yaml.safe_load(manifest.read_text(encoding="utf-8"))
    data["assets"][asset] = "../outside.yaml"
    write_yaml(manifest, data)
    process = call_assets(asset_project)
    assert process.returncode != 0
    assert "允许目录" in " ".join(json.loads(process.stdout)["errors"])


def test_static_project_and_assets_do_not_import_pytest(asset_project):
    script = '''import importlib.abc, json, sys
sys.path[:0] = [sys.argv[1], sys.argv[1] + '/core']
class RejectPytest(importlib.abc.MetaPathFinder):
    def find_spec(self, fullname, path=None, target=None):
        if fullname == 'pytest' or fullname.startswith('_pytest'):
            raise RuntimeError('static query imported pytest')
sys.meta_path.insert(0, RejectPytest())
from dev_workbench.cli import main
raise SystemExit(main(sys.argv[2:]))
'''
    for operation in ("project", "assets"):
        process = subprocess.run([sys.executable, "-c", script, str(RUNTIME), operation, "--workspace", str(asset_project[0]), "--project", "demo", "--json"], capture_output=True, text=True, encoding="utf-8")
        assert process.returncode == 0, process.stderr


def test_defect_ledger_lookup_uses_manifest_asset_and_checks_boundaries(asset_project):
    from workbench.defects import defect_ledger_path
    project = asset_project[1]
    assert defect_ledger_path(project) == project / "docs/custom/issues.yaml"
    manifest = yaml.safe_load((project / "TEST_PROJECT.yaml").read_text(encoding="utf-8"))
    manifest["assets"]["defects"] = "../outside.yaml"
    write_yaml(project / "TEST_PROJECT.yaml", manifest)
    with pytest.raises(ValueError, match="允许目录"):
        defect_ledger_path(project)


def test_history_page_only_inspects_requested_page(asset_project, monkeypatch):
    from runner.project import project_context
    from dev_workbench import cli
    context = project_context(asset_project[1])
    for number in range(8):
        directory = context.output_dir / f"run-{number}"
        directory.mkdir(parents=True)
        (directory / "run-manifest.json").write_text(json.dumps({"identity": {"run_id": directory.name}}))
        os.utime(directory, ns=(number * 1000000000, number * 1000000000))
    inspected = []
    monkeypatch.setattr(cli, "run_view", lambda directory, project_id: inspected.append(directory.name) or {"runId": directory.name})
    page = cli.history_page(context, 2, 3)
    assert page == {"items": [{"runId": "run-5"}, {"runId": "run-4"}, {"runId": "run-3"}], "offset": 2, "limit": 3, "total": 8}
    assert inspected == ["run-5", "run-4", "run-3"]


@pytest.mark.parametrize(("offset", "limit"), [(-1, 10), (0, 0), (0, 101)])
def test_history_page_rejects_invalid_page_ranges(asset_project, offset, limit):
    from runner.project import project_context
    from dev_workbench import cli
    with pytest.raises(ValueError):
        cli.history_page(project_context(asset_project[1]), offset, limit)


def test_history_page_cli_returns_typed_empty_page_without_creating_reports(asset_project):
    process = subprocess.run([sys.executable, str(RUNTIME / "cli.py"), "history-page", "--workspace", str(asset_project[0]),
                              "--project", "demo", "--offset", "0", "--limit", "15", "--json"],
                             capture_output=True, text=True, encoding="utf-8")
    assert process.returncode == 0, process.stderr
    assert json.loads(process.stdout) == {"items": [], "offset": 0, "limit": 15, "total": 0}
    assert not (asset_project[1] / "reports").exists()


@pytest.mark.parametrize("identity", [None, [], "corrupt identity", {"run_id": [], "env": 1, "suite": False}])
def test_history_page_keeps_corrupt_manifest_diagnostics_instead_of_crashing(asset_project, identity):
    from runner.project import project_context
    from dev_workbench import cli
    context = project_context(asset_project[1])
    directory = context.output_dir / "corrupt"
    directory.mkdir(parents=True)
    (directory / "run-manifest.json").write_text(json.dumps({"identity": identity}), encoding="utf-8")
    page = cli.history_page(context, 0, 10)
    assert page["total"] == 1
    row = page["items"][0]
    assert row["runId"] == "corrupt"
    assert not row["archiveComplete"] and not row["effectivePass"] and row["errors"]


def test_artifact_locates_custom_archive_without_inspecting_other_runs(asset_project, monkeypatch):
    from runner.project import project_context
    from dev_workbench import cli
    context = project_context(asset_project[1])
    for name, identity in (("unrelated", "other"), ("nested/custom-dir", "wanted")):
        directory = context.output_dir / name
        directory.mkdir(parents=True)
        (directory / "run-manifest.json").write_text(json.dumps({"identity": {"run_id": identity, "project": "demo"}}), encoding="utf-8")
        (directory / "notes.txt").write_text(identity, encoding="utf-8")
    monkeypatch.setattr(cli, "history", lambda *_: pytest.fail("artifact must not inspect complete history"))
    inspect_target = cli.run_view
    inspected = []
    def inspect_once(directory, project_id):
        inspected.append(directory.name)
        return inspect_target(directory, project_id)
    monkeypatch.setattr(cli, "run_view", inspect_once)
    view = cli.artifact(SimpleNamespace(run_id="wanted", name="notes.txt"), context)
    assert {key: view[key] for key in ("name", "content", "contentType")} == {"name": "notes.txt", "content": "wanted", "contentType": "text/plain"}
    assert inspected == ["custom-dir"]
    assert view["run"]["runId"] == "wanted"
    assert not view["run"]["archiveComplete"] and not view["run"]["effectivePass"]


def test_artifact_rejects_wrong_project_identity_and_ambiguous_archives(asset_project):
    from runner.project import project_context
    from dev_workbench import cli
    context = project_context(asset_project[1])
    directory = context.output_dir / "wrong-project"
    directory.mkdir(parents=True)
    manifest = directory / "run-manifest.json"
    manifest.write_text(json.dumps({"identity": {"run_id": "wanted", "project": "other"}}), encoding="utf-8")
    (directory / "notes.txt").write_text("other project", encoding="utf-8")
    with pytest.raises(ValueError, match="archive"):
        cli.artifact(SimpleNamespace(run_id="wanted", name="notes.txt"), context)
    manifest.write_text(json.dumps({"identity": {"run_id": "wanted", "project": "demo"}}), encoding="utf-8")
    duplicate = context.output_dir / "duplicate"
    duplicate.mkdir()
    (duplicate / "run-manifest.json").write_text(manifest.read_text(encoding="utf-8"), encoding="utf-8")
    with pytest.raises(ValueError, match="archive"):
        cli.artifact(SimpleNamespace(run_id="wanted", name="notes.txt"), context)


def test_artifact_skips_unrelated_archives_with_corrupt_identity(asset_project):
    from runner.project import project_context
    from dev_workbench import cli
    context = project_context(asset_project[1])
    for name, identity in (("corrupt", []), ("target", {"run_id": "wanted", "project": "demo"})):
        directory = context.output_dir / name
        directory.mkdir(parents=True)
        (directory / "run-manifest.json").write_text(json.dumps({"identity": identity}), encoding="utf-8")
        (directory / "notes.txt").write_text(name, encoding="utf-8")
    view = cli.artifact(SimpleNamespace(run_id="wanted", name="notes.txt"), context)
    assert view["content"] == "target" and view["run"]["runId"] == "wanted"


@pytest.mark.parametrize("relative", ["wanted", "nested/output/wanted"])
@pytest.mark.parametrize("manifest", ['{"identity": []}', '{"identity": null}', '{broken-json'])
def test_artifact_reads_exact_named_damaged_archive_and_marks_current_evidence_invalid(asset_project, relative, manifest):
    from runner.artifacts import find_run_directory
    from runner.project import project_context
    from dev_workbench import cli
    context = project_context(asset_project[1])
    directory = context.output_dir / relative
    directory.mkdir(parents=True)
    (directory / "run-manifest.json").write_text(manifest, encoding="utf-8")
    original = '{"schema_version": 3, "case_results": "original evidence"}'
    (directory / "result.json").write_text(original, encoding="utf-8")
    view = cli.artifact(SimpleNamespace(run_id="wanted", name="result.json"), context)
    assert view["content"] == original
    assert view["run"]["runId"] == "wanted" and view["run"]["outputDir"] == str(directory)
    assert not view["run"]["archiveComplete"] and not view["run"]["effectivePass"]
    assert view["run"]["state"] == "incomplete" and view["run"]["errors"]
    # Damaged-evidence browsing must not loosen the formal rerun identity lookup.
    with pytest.raises(ValueError, match="archive"):
        find_run_directory(context.output_dir, "wanted", "demo")


def test_artifact_damaged_archive_selection_is_exact_and_ambiguous_names_are_rejected(asset_project):
    from runner.project import project_context
    from dev_workbench import cli
    context = project_context(asset_project[1])
    for relative in ("wanted-1", "nested/wanted-10"):
        directory = context.output_dir / relative
        directory.mkdir(parents=True)
        (directory / "run-manifest.json").write_text('{"identity": []}', encoding="utf-8")
        (directory / "result.json").write_text('{"schema_version": 3}', encoding="utf-8")
    with pytest.raises(ValueError, match="archive"):
        cli.artifact(SimpleNamespace(run_id="wanted", name="result.json"), context)
    for relative in ("wanted", "duplicate/wanted"):
        directory = context.output_dir / relative
        directory.mkdir(parents=True)
        (directory / "run-manifest.json").write_text('{"identity": []}', encoding="utf-8")
        (directory / "result.json").write_text('{"schema_version": 3}', encoding="utf-8")
    with pytest.raises(ValueError, match="archive"):
        cli.artifact(SimpleNamespace(run_id="wanted", name="result.json"), context)


def test_proposal_cli_returns_consistent_projected_rows(asset_project):
    workspace, project = asset_project

    def call(operation, payload=None):
        args = [sys.executable, str(RUNTIME / "cli.py"), operation, "--workspace", str(workspace), "--project", "demo", "--json"]
        if payload is not None:
            args.append("--input")
        result = subprocess.run(args, input=json.dumps(payload) if payload is not None else None,
                                text=True, encoding="utf-8", capture_output=True,
                                env={**os.environ, "PYTHONUTF8": "1"})
        assert result.returncode == 0, result.stderr or result.stdout
        return json.loads(result.stdout)

    created = call("create-proposal", {"title": "Plan", "description": "Description", "plan": "Initial development plan", "linkedRequirementIds": ["DEMO-AUTH-001"]})
    assert created["id"].startswith("PROP-")
    assert created["linkedRequirementIds"] == ["DEMO-AUTH-001"]
    assert created["plan"] == "Initial development plan"
    assert created["linkedFeedbackIds"] == [] and created["revisions"] == []
    assert created["source"] == "docs/功能模块/proposals.yaml"
    # 写操作返回带 ok 标记的统一信封，未传 expectedRevision 时另带 warnings；读取投影不带信封字段。
    envelope = {"ok", "warnings"}

    def row_of(value):
        return {key: item for key, item in value.items() if key not in envelope}

    assert call("proposals")["proposals"] == [row_of(created)]
    revised = call("revise-proposal", {"proposalId": created["id"], "plan": "Step one", "summary": "Expand plan"})
    assert revised["revisions"][0]["fields"] == ["plan"]
    updated = call("update-proposal", {"proposalId": created["id"], "status": "accepted"})
    assert updated["status"] == "accepted" and updated["plan"] == "Step one"
    assert call("proposals")["proposals"] == [row_of(updated)]
    stored = yaml.safe_load((project / "docs/功能模块/proposals.yaml").read_text(encoding="utf-8"))["proposals"][0]
    assert stored["proposal_id"] == created["id"] and "id" not in stored
    assert stored["plan"] == "Step one" and stored["linked_requirement_ids"] == ["DEMO-AUTH-001"]


@pytest.mark.parametrize("identity", [{"run_id": "other", "project": "demo"}, {"run_id": "wanted", "project": "other"}, {"run_id": [], "project": "other"}])
def test_artifact_named_directory_cannot_override_conflicting_manifest_identity(asset_project, identity):
    from runner.project import project_context
    from dev_workbench import cli
    context = project_context(asset_project[1])
    directory = context.output_dir / "wanted"
    directory.mkdir(parents=True)
    (directory / "run-manifest.json").write_text(json.dumps({"identity": identity}), encoding="utf-8")
    (directory / "result.json").write_text('{"schema_version": 3}', encoding="utf-8")
    with pytest.raises(ValueError, match="mismatch"):
        cli.artifact(SimpleNamespace(run_id="wanted", name="result.json"), context)


def test_formal_archive_case_proof_uses_only_verified_executed_passes(asset_project):
    from dev_workbench import cli
    from runner.artifacts import atomic_json, finalize_run, initialize_run
    from runner.project import project_context
    from utils.result_builder import RunResult

    context = project_context(asset_project[1])
    identity = {"run_id": "case-proof", "project": "demo", "suite": "api", "env": "test"}
    directory = context.output_dir / identity["run_id"]
    initialize_run(directory, identity, env_revision="a" * 64)
    RunResult.reset()
    result = RunResult.instance()
    result.start(**identity, level="all", start="now")
    result.add_case({"case_id": "C-1", "name": "verified", "status": "success", "steps": [],
                     "requirement_ids": ["REQ-1"], "acceptance_criteria": ["REQ-1-AC-001"]})
    result.add_case({"case_id": "C-2", "name": "skipped", "status": "skipped", "steps": [],
                     "requirement_ids": ["REQ-2"], "acceptance_criteria": ["REQ-2-AC-001"]})
    result.write(str(directory))
    atomic_json(directory / "env-check.json", {**identity, "passed": True, "scope": "not_required",
                 "checks": [], "probe_executed": False})
    inspection = finalize_run(directory, 0)
    assert inspection["archive_complete"] and inspection["effective_pass"], inspection["errors"]
    view = cli.artifact(SimpleNamespace(run_id="case-proof", name="run-manifest.json"), context)["run"]
    assert view["passedCases"] == [{"caseId": "C-1", "acceptanceCriteria": ["REQ-1-AC-001"], "requirementIds": ["REQ-1"]}]
    assert "passedCases" not in cli.run_view(directory, "demo")
    (directory / "result.json").write_text("{}", encoding="utf-8")
    damaged = cli.artifact(SimpleNamespace(run_id="case-proof", name="run-manifest.json"), context)["run"]
    assert damaged["archiveComplete"] is False and "passedCases" not in damaged


@pytest.mark.parametrize("absolute", [False, True])
def test_artifact_path_violation_hides_local_paths(asset_project, absolute):
    from runner.project import project_context
    from security.paths import PathViolation
    from dev_workbench import cli

    context = project_context(asset_project[1])
    directory = context.output_dir / "wanted"
    directory.mkdir(parents=True)
    (directory / "run-manifest.json").write_text(
        json.dumps({"identity": {"run_id": "wanted", "project": "demo"}}), encoding="utf-8"
    )
    outside = context.output_dir / "private-fixture.txt"
    outside.write_text("SYNTHETIC-OUTSIDE-CONTENT", encoding="utf-8")
    requested = str(outside) if absolute else "../private-fixture.txt"
    with pytest.raises(PathViolation) as failure:
        cli.artifact(SimpleNamespace(run_id="wanted", name=requested), context)
    message = str(failure.value)
    assert message == "Artifact path must stay inside the run archive"
    assert str(context.output_dir) not in message
    assert str(outside) not in message
    assert "private-fixture.txt" not in message
    assert "SYNTHETIC-OUTSIDE-CONTENT" not in message
