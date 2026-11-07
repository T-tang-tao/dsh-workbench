import json
import os
import subprocess
import sys
from pathlib import Path

import pytest
import yaml

RUNTIME = Path(__file__).resolve().parents[2] / "packages" / "dev-workbench" / "runtime"


def cli_env():
    env = dict(os.environ)
    env["PYTHONPATH"] = str(RUNTIME) + os.pathsep + str(RUNTIME / "core")
    env["PYTHONUTF8"] = "1"
    return env


def dump(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(yaml.safe_dump(value, allow_unicode=True, sort_keys=False), encoding="utf-8")


@pytest.fixture()
def project(tmp_path):
    root = tmp_path / "workspace"
    project_dir = root / "project" / "demo"
    dump(root / "DEV_WORKSPACE.yaml", {"schema_version": 2, "projects": {"demo": "project/demo"}})
    dump(project_dir / "TEST_PROJECT.yaml", {
        "schema_version": 2,
        "project": {"id": "demo", "name": "Demo", "prefix": "DEMO"},
        "assets": {
            "requirements": "docs/功能模块/requirements.yaml",
            "feedback": "docs/功能模块/feedback.yaml",
            "proposals": "docs/功能模块/proposals.yaml",
            "defects": "docs/功能模块/defects.yaml",
            "designs": "docs/功能模块",
        },
    })
    dump(project_dir / "docs/功能模块/requirements.yaml", {
        "modules": [{"module_id": "orders", "name": "订单", "status": "active"}],
        "changes": [],
        "requirements": [
            {"requirement_id": "DEMO-ORDERS-001", "title": "下单", "module_id": "订单", "priority": "P0",
             "risk": "high", "status": "draft", "source": "", "description": "下单",
             "acceptance_criteria": [{"ac_id": "DEMO-ORDERS-001-AC-001", "text": "给定库存，当提交，则返回单号",
                                      "status": "draft"}]},
        ],
        "traceability": {},
    })
    dump(project_dir / "docs/功能模块/feedback.yaml", {"feedback": [
        {"feedback_id": "FB-20260101-001", "title": "显示名模块", "description": "正文", "module": "订单",
         "severity": "low", "status": "open", "source": "", "linked_requirement_id": "", "created": "2026-01-01"},
        {"feedback_id": "FB-20260101-002", "title": "自定义模块", "description": "正文", "module": "custom-x",
         "severity": "low", "status": "open", "source": "", "linked_requirement_id": "", "created": "2026-01-01"},
    ]})
    dump(project_dir / "docs/功能模块/proposals.yaml", {"proposals": [
        {"proposal_id": "PROP-20260101-001", "title": "方案", "description": "正文", "module": "订单",
         "kind": "iterate", "status": "draft", "plan": "", "impact": "", "source": "",
         "linked_requirement_ids": [], "linked_feedback_ids": [], "created": "2026-01-01"},
    ]})
    dump(project_dir / "docs/功能模块/defects.yaml", {"defects": []})
    return root


def assets(project_root):
    result = subprocess.run(
        [sys.executable, "-m", "dev_workbench.cli", "assets",
         "--workspace", str(project_root), "--project", "demo", "--json"],
        capture_output=True, text=True, encoding="utf-8", env=cli_env(),
    )
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)


def test_module_display_name_is_canonicalized_to_module_id(project):
    view = assets(project)
    ids = [row["id"] for row in view["modules"]]
    # 声明过的模块只出现一次：显示名「订单」不得再生成一条未声明模块。
    assert ids.count("orders") == 1
    assert "订单" not in ids
    modules = {row["id"]: row for row in view["modules"]}
    assert modules["orders"]["name"] == "订单"
    assert modules["orders"]["declared"] is True


def test_rows_with_display_name_module_are_reported_as_module_id(project):
    view = assets(project)
    assert [row["module"] for row in view["feedback"]] == ["orders", "custom-x"]
    assert view["proposals"][0]["module"] == "orders"
    assert view["requirements"][0]["module"] == "orders"


def test_unknown_module_is_kept_as_undeclared_row(project):
    view = assets(project)
    modules = {row["id"]: row for row in view["modules"]}
    assert modules["custom-x"]["declared"] is False


def test_entity_patch_writes_module_id_when_display_name_is_given(project):
    payload = {
        "projectId": "demo",
        "entity": "feedback",
        "entityId": "FB-20260101-001",
        "expectedRevision": 0,
        "changes": {"module": "订单"},
    }
    result = subprocess.run(
        [sys.executable, "-m", "dev_workbench.cli", "entity-patch",
         "--workspace", str(project), "--project", "demo", "--input", "--json"],
        input=json.dumps(payload, ensure_ascii=False), capture_output=True, text=True, encoding="utf-8",
        env=cli_env(),
    )
    body = json.loads(result.stdout)
    assert body["ok"] is True, body
    ledger = yaml.safe_load(
        (project / "project/demo/docs/功能模块/feedback.yaml").read_text(encoding="utf-8")
    )
    modules = {row["feedback_id"]: row["module"] for row in ledger["feedback"]}
    assert modules["FB-20260101-001"] == "orders"

