"""Workspace cockpit: one read-only view over every accessible project.

The cockpit deliberately differs from `overview` in one rule: a project whose
assets cannot be read makes the affected aggregates *unknown* (None) instead of
zero. A registration whose project manifest cannot be read is not a project at
all: it is skipped exactly like the project settings page does, and only
disclosed as a warning. These tests pin that scope, the todo buckets shared with
`asset_view`, and the CLI wiring.
"""
from __future__ import annotations

import csv
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

import pytest
import yaml

from test_assets import asset_project, write_design, write_yaml  # noqa: F401  (fixtures/helpers reused)
from ledger_fixture import write_requirements

RUNTIME = Path(__file__).resolve().parents[2] / "packages/dev-workbench/runtime"

CASES_HEADER = ["所属系统", "所属模块", "业务场景", "case_id", "前置条件", "操作步骤", "预期结果", "级别", "类型", "阶段", "实际状态", "评审状态"]


def write_review_state_design(path, rows):
    """功能用例 CSV with the review column `write_design` does not emit."""
    path.parent.mkdir(parents=True, exist_ok=True)
    text = io.StringIO(newline="")
    writer = csv.writer(text)
    writer.writerow(CASES_HEADER)
    writer.writerows(rows)
    path.write_text(text.getvalue(), encoding="utf-8-sig")


def register_project(workspace, key, relative):
    manifest = workspace / "DEV_WORKSPACE.yaml"
    data = yaml.safe_load(manifest.read_text(encoding="utf-8"))
    data["projects"][key] = relative
    write_yaml(manifest, data)


def metrics():
    from dev_workbench.cockpit import METRICS

    return METRICS


def project_row(result, project_id):
    return next(row for row in result["projects"] if row["id"] == project_id)


@pytest.fixture
def cockpit_workspace(asset_project):
    """`demo` from the shared fixture plus a `beta` project with every ledger."""
    workspace, _demo = asset_project
    beta = workspace / "project/beta"
    write_yaml(beta / "TEST_PROJECT.yaml", {
        "schema_version": 2, "project": {"id": "beta", "name": "Beta", "prefix": "BETA"},
        "execution": {"test_entry": "testcases"}, "output": {"directory": "reports"},
    })
    write_requirements(beta / "docs/功能模块/requirements.yaml", {
        "modules": [{"module_id": "auth", "name": "账号认证", "docs": "docs/功能模块/auth", "status": "active"}],
        "requirements": [{
            "requirement_id": "BETA-AUTH-001", "title": "登录", "module_id": "auth", "risk": "high",
            "status": "active", "description": "合法账号可以登录",
            "acceptance_criteria": [{"ac_id": "BETA-AUTH-001-AC-001", "text": "进入系统", "status": "active"}],
        }],
    })
    # One automation case links the requirement, so beta's coverage is a real
    # number instead of a uniformly-zero project.
    write_yaml(beta / "testcases/auth/data/login.yaml", {"cases": [{
        "case_id": "beta_auth_login_01", "title": "登录接口", "module": "auth", "priority": "P0", "type": "api",
        "execution_model": "pytest", "inputs": {}, "expectations": {},
        "requirement_ids": ["BETA-AUTH-001"], "acceptance_criteria": ["BETA-AUTH-001-AC-001"],
    }]})
    write_review_state_design(beta / "docs/功能模块/auth/02-用例管理/功能用例.csv", [
        ["Beta", "auth", "登录成功", "beta_auth_login_01", "已注册", "输入账号", "进入系统", "P0", "功能", "回归", "未执行", "已评审"],
        ["Beta", "auth", "账号锁定", "beta_auth_lock_02", "", "多次输错密码", "账号锁定", "P1", "功能", "设计", "待评审", "待评审"],
    ])
    write_yaml(beta / "docs/功能模块/feedback.yaml", {"feedback": [
        {"feedback_id": "FB-20261023-001", "title": "反馈一", "description": "登录后跳转不稳", "module": "auth",
         "severity": "high", "status": "open", "created": "2026-10-23"},
        {"feedback_id": "FB-20261023-002", "title": "反馈二", "module": "auth", "severity": "low",
         "status": "converted", "created": "2026-10-22"},
    ]})
    write_yaml(beta / "docs/功能模块/proposals.yaml", {"proposals": [
        {"proposal_id": "PROP-20261023-001", "title": "方案一", "description": "拆分结算模块", "module": "auth",
         "kind": "iterate", "status": "draft", "created": "2026-10-23", "updated_at": "2026-10-24"},
        {"proposal_id": "PROP-20261023-002", "title": "方案二", "module": "auth", "kind": "new-module",
         "status": "rejected", "created": "2026-10-20", "updated_at": "2026-10-21"},
    ]})
    write_yaml(beta / "docs/功能模块/defects.yaml", {"defects": [
        {"defect_id": "DFT-20261023-001", "title": "缺陷一", "module": "auth", "severity": "medium",
         "status": "new", "expected": "跳转成功", "actual": "白屏"},
        {"defect_id": "DFT-20261023-002", "title": "缺陷二", "module": "auth", "severity": "low", "status": "closed"},
    ]})
    register_project(workspace, "beta", "project/beta")
    return workspace, beta


def test_cockpit_distinguishes_invalid_case_ids_from_read_errors():
    from dev_workbench.cockpit import _risks

    assert _risks({"errors": ["case_id 格式不合规: 'short'"]}) == ["1 条用例编号有误"]
    assert _risks({"errors": ["case_id 格式不合规: 'short'", "CSV 读取失败"]}) == [
        "1 条用例编号有误", "1 项资产读取错误",
    ]


def test_cockpit_groups_every_open_ledger_row_into_todos(cockpit_workspace):
    from dev_workbench.cockpit import cockpit

    workspace, _beta = cockpit_workspace
    result = cockpit(workspace)

    assert result["projectIds"] == ["beta", "demo"]
    assert result["ignoredProjectIds"] == []
    assert result["errors"] == []
    assert result["summary"]["projects"] == 2
    assert result["summary"]["activeProjects"] is None

    beta_todos = [row for row in result["todos"] if row["projectId"] == "beta"]
    demo_todos = [row for row in result["todos"] if row["projectId"] == "demo"]
    assert [row["source"] for row in beta_todos] == ["feedback", "defect", "proposal", "cases"]
    assert [row["source"] for row in demo_todos] == ["defect", "cases"]
    # Sorting is by project name, then by the fixed source order.
    assert result["todos"] == beta_todos + demo_todos

    feedback, defect, proposal, cases = beta_todos
    assert feedback["id"] == "FB-20261023-001"
    # 页面在 2927cfc 由「问题反馈」改名为「Issues」，驾驶舱来源标签跟随页面名称。
    assert (feedback["sourceLabel"], feedback["section"]) == ("Issues", "feedback")
    assert (feedback["priority"], feedback["at"], feedback["atLabel"]) == ("high", "2026-10-23", "创建")

    assert defect["id"] == "DFT-20261023-001"
    assert (defect["sourceLabel"], defect["section"]) == ("缺陷管理", "defects")
    # The defect ledger has no timestamp field, so nothing is guessed for it.
    assert (defect["priority"], defect["at"], defect["atLabel"]) == ("medium", "", "")

    assert proposal["id"] == "PROP-20261023-001"
    assert (proposal["sourceLabel"], proposal["section"]) == ("方案审阅", "proposals")
    assert (proposal["priority"], proposal["at"], proposal["atLabel"]) == ("", "2026-10-24", "更新")

    assert cases["id"] == "cases:beta"
    assert cases["title"] == "1 个功能用例待评审"
    assert (cases["sourceLabel"], cases["section"], cases["counter"]) == ("用例评审", "cases", 1)
    assert demo_todos[1]["counter"] == 2

    # pending is the size of the todo list, per project and in total.
    assert project_row(result, "beta")["pending"] == len(beta_todos) == 4
    assert project_row(result, "demo")["pending"] == len(demo_todos) == 2
    assert result["summary"]["pending"] == len(result["todos"]) == 6


def test_cockpit_totals_are_the_sum_of_every_project_summary(cockpit_workspace):
    from dev_workbench.cockpit import cockpit

    workspace, _beta = cockpit_workspace
    result = cockpit(workspace)

    for metric in metrics():
        expected = sum(row["summary"][metric] for row in result["projects"])
        assert result["summary"][metric] == expected, metric

    assert result["summary"]["defects"] == 3
    assert result["summary"]["openDefects"] == 2
    assert result["summary"]["openFeedback"] == 1
    assert result["summary"]["openProposals"] == 1
    assert result["summary"]["pendingReviews"] == 3


def test_cockpit_open_counts_reuse_the_asset_projection_predicates(cockpit_workspace):
    from runner.project import project_context
    from dev_workbench.assets import asset_view
    from dev_workbench.cockpit import cockpit

    workspace, beta = cockpit_workspace
    result = cockpit(workspace)
    beta_view = asset_view(project_context(beta))

    beta_row = project_row(result, "beta")
    assert beta_row["summary"] == beta_view["summary"]
    assert beta_row["name"] == "Beta"
    assert beta_row["warnings"] == list(beta_view["warnings"])
    assert beta_row["errors"] == list(beta_view["errors"])
    # Risks only ever restate real numbers, never an invented "behind schedule".
    # `highRiskUncovered` counts high-risk requirements *and* high-risk
    # acceptance criteria without coverage (assets.py:310-319), so beta reports
    # 2: one requirement plus its acceptance criterion.
    assert beta_row["summary"]["highRiskUncovered"] == 2
    assert beta_row["summary"]["openDefects"] == 1
    assert beta_row["risks"] == ["2 条高风险需求未覆盖用例", "1 个缺陷未关闭"]
    assert project_row(result, "demo")["risks"] == ["2 条高风险需求未覆盖用例", "1 个缺陷未关闭"]


def test_cockpit_reports_true_zero_when_a_ledger_file_is_absent(asset_project):
    """A missing proposals.yaml is a real 0, not an unknown value."""
    from dev_workbench.cockpit import cockpit

    workspace, project = asset_project
    assert not (project / "docs/功能模块/proposals.yaml").exists()
    assert not (project / "docs/功能模块/feedback.yaml").exists()

    result = cockpit(workspace)
    summary = result["summary"]
    assert all(metric in summary for metric in metrics())
    assert summary["openProposals"] == 0
    assert summary["openFeedback"] == 0
    assert summary["activeProjects"] is None
    assert summary["projects"] == 1
    assert summary["pending"] == 2


def test_cockpit_skips_an_unreadable_registration_and_only_discloses_it_as_a_warning(cockpit_workspace):
    from dev_workbench.cockpit import cockpit

    workspace, _beta = cockpit_workspace
    register_project(workspace, "ghost", "project/ghost")  # directory never created

    result = cockpit(workspace)
    # 与项目配置页同一个真相源：不可读的登记项不生成行、不计入项目总数。
    assert [row["id"] for row in result["projects"]] == ["beta", "demo"]
    assert result["projectIds"] == ["beta", "demo"]
    assert result["errors"] == []
    assert len(result["warnings"]) == 1
    assert result["warnings"][0].startswith("项目 ghost 无法读取，已跳过：")
    assert "项目清单不存在或格式错误" in result["warnings"][0]
    # 被跳过的登记项不参与汇总，可访问项目的指标仍是真实和而不是未知。
    for metric in metrics():
        assert isinstance(result["summary"][metric], int), metric
    assert result["summary"]["pending"] == len(result["todos"]) == 6
    assert result["summary"]["projects"] == 2
    assert result["summary"]["activeProjects"] is None
    assert project_row(result, "demo")["pending"] == 2


def test_cockpit_drops_a_project_as_soon_as_its_registration_is_removed(cockpit_workspace):
    from dev_workbench.cockpit import cockpit

    workspace, beta = cockpit_workspace
    manifest = workspace / "DEV_WORKSPACE.yaml"
    data = yaml.safe_load(manifest.read_text(encoding="utf-8"))
    del data["projects"]["beta"]
    write_yaml(manifest, data)
    assert beta.is_dir()  # 只取消登记，不依赖删除目录

    result = cockpit(workspace)
    # 驾驶舱只读 DEV_WORKSPACE.yaml：登记项删掉后立即不再扫描，也不留下警告。
    assert result["projectIds"] == ["demo"]
    assert [row["id"] for row in result["projects"]] == ["demo"]
    assert result["warnings"] == []
    assert result["errors"] == []
    assert result["summary"]["projects"] == 1
    assert all(row["projectId"] != "beta" for row in result["todos"])


def test_cockpit_treats_an_asset_read_failure_as_unknown_and_keeps_the_rest(cockpit_workspace):
    from dev_workbench.cockpit import cockpit

    workspace, _beta = cockpit_workspace
    broken = workspace / "project/broken"
    shutil.copytree(workspace / "project/demo", broken)
    manifest = yaml.safe_load((broken / "TEST_PROJECT.yaml").read_text(encoding="utf-8"))
    manifest["project"].update(id="broken", name="Broken")
    manifest["assets"]["feedback"] = 3  # non-string ledger path: asset_view raises ValueError
    write_yaml(broken / "TEST_PROJECT.yaml", manifest)
    register_project(workspace, "broken", "project/broken")

    result = cockpit(workspace)
    broken_row = project_row(result, "broken")
    assert broken_row["summary"] is None
    assert broken_row["errors"] == ["assets.feedback 必须是项目内路径"]
    assert result["errors"] == ["broken: assets.feedback 必须是项目内路径"]
    # 清单可读的 broken 仍是可访问项目：保留行并计入项目总数，只是指标未知。
    assert result["projectIds"] == ["beta", "broken", "demo"]
    assert result["summary"]["projects"] == 3
    for metric in metrics():
        assert result["summary"][metric] is None, metric
    assert result["summary"]["pending"] is None
    assert result["warnings"] == []
    assert project_row(result, "beta")["summary"]["openProposals"] == 1


def test_cockpit_counts_only_registered_enabled_projects(asset_project):
    from dev_workbench.cockpit import cockpit

    workspace, _project = asset_project
    manifest = workspace / "DEV_WORKSPACE.yaml"
    data = yaml.safe_load(manifest.read_text(encoding="utf-8"))
    data["projects"]["disabled"] = {"path": "project/disabled", "enabled": False}
    write_yaml(manifest, data)

    result = cockpit(workspace)
    assert result["projectIds"] == ["demo"]
    assert [row["id"] for row in result["projects"]] == ["demo"]
    assert result["errors"] == []


def test_cli_cockpit_operation_returns_the_workspace_json(cockpit_workspace):
    workspace, _beta = cockpit_workspace
    process = subprocess.run(
        [sys.executable, str(RUNTIME / "cli.py"), "cockpit", "--workspace", str(workspace), "--json"],
        text=True, encoding="utf-8", capture_output=True,
        env={**os.environ, "PYTHONUTF8": "1", "PYTHONIOENCODING": "utf-8"},
    )
    assert process.returncode == 0, process.stderr
    payload = json.loads(process.stdout)
    assert set(payload) == {"generatedAt", "projectIds", "ignoredProjectIds", "projects", "todos", "summary", "errors", "warnings"}
    assert payload["projectIds"] == ["beta", "demo"]
    assert payload["summary"]["pending"] == len(payload["todos"])
    assert payload["summary"]["activeProjects"] is None
    assert payload["generatedAt"]
