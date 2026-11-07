"""批次 25（round-5 页面验收）：缺陷回归校验、场景校验文案、探活状态、覆盖分母。"""
from __future__ import annotations

import socket

import pytest
import responses
import yaml

from fixture_workspace import build_workspace


def dump(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(yaml.safe_dump(value, allow_unicode=True, sort_keys=False), encoding="utf-8")


def write_env(project, base_url: str) -> None:
    dump(project / "test_data/env-mock.yaml", {
        "http": {"base_url": base_url, "probe": {"path": "/health", "method": "GET", "expected_status": [200]}},
    })


def closed_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


@pytest.fixture
def workspace(tmp_path):
    return build_workspace(tmp_path / "ws")


@pytest.fixture
def defect_project(tmp_path):
    root = build_workspace(tmp_path / "defects")
    project = root / "project/demo"
    design = project / "docs/功能模块/auth/功能用例.csv"
    design.parent.mkdir(parents=True, exist_ok=True)
    design.write_text("用例编号,标题\nFX-001,登录成功\n", encoding="utf-8-sig")
    dump(project / "automation/api-cases.yaml", {"apiCases": [{"caseId": "AUTO-001"}]})
    dump(project / "test_data/defects.yaml", {"defects": [{
        "defect_id": "DFT-20260101-001", "title": "登录失败", "module_id": "auth", "severity": "high",
        "status": "verified", "expected": "可登录", "actual": "报错", "evidence": [], "external_url": "",
        "requirement_ids": [], "case_ids": [], "regression_case_ids": [], "discovered_in": None,
        "created": "2026-01-01",
    }]})
    return root


# ---------------------------------------------------------------------------
# F612：业务场景缺步骤时先报「至少一个步骤」，缺编号才报「场景编号不能为空」。
# ---------------------------------------------------------------------------


def test_scenario_without_steps_reports_missing_steps_not_case_id(workspace):
    from dev_workbench.automation import automation_view, save_asset
    from runner.project import project_context

    context = project_context(workspace / "project/demo")
    with pytest.raises(ValueError) as excinfo:
        save_asset(context, "scenario", {"caseId": "", "title": "结算流程", "steps": [], "cleanupSteps": []})

    assert str(excinfo.value) == "业务场景至少需要一个步骤（引用已登记接口）"
    assert automation_view(context)["scenarios"] == []


def test_scenario_with_steps_but_without_identity_reports_scenario_id(workspace):
    from dev_workbench.automation import save_asset
    from runner.project import project_context

    context = project_context(workspace / "project/demo")
    with pytest.raises(ValueError) as excinfo:
        save_asset(context, "scenario", {
            "caseId": "   ", "title": "结算流程", "steps": [{"apiId": "any"}], "cleanupSteps": [],
        })

    assert "场景编号不能为空" in str(excinfo.value)
    assert "用例编号不能为空" not in str(excinfo.value)


def test_api_case_without_identity_keeps_case_id_label(workspace):
    from dev_workbench.automation import save_asset
    from runner.project import project_context

    context = project_context(workspace / "project/demo")
    with pytest.raises(ValueError) as excinfo:
        save_asset(context, "api-case", {"caseId": "", "title": "导出"})

    assert "用例编号不能为空" in str(excinfo.value)


# ---------------------------------------------------------------------------
# F613：探活执行后状态必须由探活结果决定，而不是被静态提醒拉回「待确认」。
# ---------------------------------------------------------------------------


def test_doctor_without_probe_keeps_warn_and_says_unverified(workspace):
    from workbench.project import doctor

    project = workspace / "project/demo"
    data = doctor(project / "TEST_PROJECT.yaml", probe=False)

    assert data["status"] == "WARN"
    assert any("尚未执行 --probe" in message for message in data["warnings"])
    assert not any(check["category"] == "service" for check in data["environment"]["checks"])


def test_doctor_probe_failure_maps_to_fail_with_service_reason(workspace):
    from workbench.project import doctor

    project = workspace / "project/demo"
    write_env(project, f"http://127.0.0.1:{closed_port()}")
    data = doctor(project / "TEST_PROJECT.yaml", probe=True)

    assert data["environment"]["probe_executed"] is True
    assert data["status"] == "FAIL"
    assert any(check["category"] == "service" and not check["passed"] for check in data["environment"]["checks"])
    assert any("环境 service" in message for message in data["errors"])


@responses.activate
def test_doctor_probe_success_maps_to_pass(workspace):
    from workbench.project import doctor

    project = workspace / "project/demo"
    write_env(project, "http://readiness.test")
    responses.add(responses.GET, "http://readiness.test/health", status=200)
    data = doctor(project / "TEST_PROJECT.yaml", probe=True)

    assert data["environment"]["probe_verified"] is True
    assert data["status"] == "PASS"
    assert len(responses.calls) == 1


# ---------------------------------------------------------------------------
# F615：关闭缺陷时回归用例必须能在功能用例台账或自动化资产中找到。
# ---------------------------------------------------------------------------


def test_close_defect_rejects_unknown_regression_case_without_writing(defect_project):
    from workbench.defects import update_defect_status

    project = defect_project / "project/demo"
    ledger = project / "test_data/defects.yaml"
    before = ledger.read_text(encoding="utf-8")

    with pytest.raises(ValueError) as excinfo:
        update_defect_status(project, "DFT-20260101-001", "closed", ["FX-404"])

    assert "回归用例不存在" in str(excinfo.value)
    assert "FX-404" in str(excinfo.value)
    assert ledger.read_text(encoding="utf-8") == before


def test_close_defect_accepts_functional_and_automation_regression_cases(defect_project):
    from workbench.defects import update_defect_status

    project = defect_project / "project/demo"
    row = update_defect_status(project, "DFT-20260101-001", "closed", ["FX-001", "AUTO-001"])

    assert row["status"] == "closed"
    assert row["regression_case_ids"] == ["FX-001", "AUTO-001"]


def test_close_defect_still_requires_non_empty_regression_cases(defect_project):
    from workbench.defects import update_defect_status

    project = defect_project / "project/demo"
    with pytest.raises(ValueError) as excinfo:
        update_defect_status(project, "DFT-20260101-001", "closed", [])

    assert "关闭缺陷前必须沉淀回归用例" in str(excinfo.value)


# ---------------------------------------------------------------------------
# F622：audit 的「用例存在性」必须合并功能用例 CSV —— 页面能从功能用例里选到
# 的 ID，保存后不能再被 audit 判成「不存在」，否则一保存就常驻「部分数据无法读取」。
# ---------------------------------------------------------------------------


def test_audit_accepts_functional_case_csv_as_regression_reference(defect_project):
    from workbench.catalog import audit

    project = defect_project / "project/demo"
    ledger = project / "test_data/defects.yaml"
    data = yaml.safe_load(ledger.read_text(encoding="utf-8"))
    data["defects"][0]["status"] = "verified"
    data["defects"][0]["regression_case_ids"] = ["FX-001"]
    dump(ledger, data)

    report = audit(project)

    assert not any("回归用例不存在" in message for message in report["errors"])


def test_audit_still_rejects_unknown_regression_reference(defect_project):
    from workbench.catalog import audit

    project = defect_project / "project/demo"
    ledger = project / "test_data/defects.yaml"
    data = yaml.safe_load(ledger.read_text(encoding="utf-8"))
    data["defects"][0]["status"] = "verified"
    data["defects"][0]["regression_case_ids"] = ["FX-404"]
    dump(ledger, data)

    report = audit(project)

    assert any("回归用例不存在" in message for message in report["errors"])
