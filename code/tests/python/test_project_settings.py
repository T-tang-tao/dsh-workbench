"""项目级设置：项目约定检查与清单 revision 投影。"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

import pytest
import yaml

from dev_workbench.project_settings import (
    PROJECT_CONVENTIONS,
    project_conventions,
)
from runner.project import project_context

CLI = Path(__file__).resolve().parents[2] / "packages/dev-workbench/runtime/cli.py"


def write_yaml(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(yaml.safe_dump(value, allow_unicode=True, sort_keys=False), encoding="utf-8")


MANIFEST = {
    "schema_version": 2, "project": {"id": "demo", "name": "Demo", "prefix": "DEMO"},
    "execution": {"test_entry": "testcases"}, "output": {"directory": "reports"},
    "assets": {"requirements": "docs/requirements.yaml", "cases": "testcases"},
}


@pytest.fixture
def settings_project(tmp_path):
    workspace = tmp_path / "workspace"
    project = workspace / "project/demo"
    write_yaml(workspace / "DEV_WORKSPACE.yaml", {"schema_version": 2, "projects": {"demo": "project/demo"}})
    write_yaml(project / "TEST_PROJECT.yaml", MANIFEST)
    write_yaml(project / "docs/requirements.yaml", {
        "modules": [{"module_id": "auth", "name": "账号认证", "docs": "docs/功能模块/auth", "status": "active"}],
        "requirements": [
            {"requirement_id": "DEMO-AUTH-001", "title": "登录", "module_id": "auth", "risk": "high", "status": "active",
             "description": "合法账号可以登录", "code_impact": "module",
             "acceptance_criteria": [{"ac_id": "DEMO-AUTH-001-AC-001", "text": "进入工作台", "status": "active"}]},
            {"requirement_id": "DEMO-AUTH-002", "title": "首页文案", "module_id": "auth", "risk": "low", "status": "active",
             "description": "首页文案调整",
             "acceptance_criteria": [{"ac_id": "DEMO-AUTH-002-AC-001", "text": "文案更新", "status": "active"}]},
        ],
        "traceability": {"coverage_statuses": ["active"], "fail_high_risk_zero_coverage": True},
    })
    return workspace, project


def manifest_path(settings_project):
    return settings_project[1] / "TEST_PROJECT.yaml"


def call(settings_project, operation, payload=None):
    command = [sys.executable, str(CLI), operation, "--workspace", str(settings_project[0]), "--project", "demo", "--json"]
    if payload is not None:
        command.append("--input")
    result = subprocess.run(command, input=json.dumps(payload) if payload is not None else None, capture_output=True,
                            text=True, encoding="utf-8", env={**os.environ, "PYTHONUTF8": "1"})
    return result.returncode, json.loads(result.stdout)


def test_project_view_reports_manifest_revision_without_development_mode(settings_project):
    path = manifest_path(settings_project)
    rc, view = call(settings_project, "project")
    assert rc == 0, view
    # 项目级研发模式已删除：视图不再投影 development，revision 仍用于项目元数据指纹。
    assert "development" not in view
    assert view["revision"] == hashlib.sha256(path.read_bytes()).hexdigest()
    assert view["project"]["id"] == "demo"


def test_legacy_project_development_field_is_ignored(settings_project):
    path = manifest_path(settings_project)
    manifest = yaml.safe_load(path.read_text(encoding="utf-8"))
    manifest["project"]["development"] = "none"
    write_yaml(path, manifest)

    rc, view = call(settings_project, "project")
    assert rc == 0, view
    assert "development" not in view

    rc, assets = call(settings_project, "assets")
    assert rc == 0, assets
    # 旧清单字段只被忽略：既不参与投影，也不产生 codeImpact。
    assert all("codeImpact" not in row for row in assets["requirements"])


def test_conventions_are_checked_against_project_root_and_assets(settings_project):
    _, project = settings_project
    # 项目根就是清单所在目录：README.md 与 AGENTS.md 落在项目根。
    (project / "README.md").write_text("# Demo\n", encoding="utf-8")
    (project / "AGENTS.md").write_text("# Demo 规则\n", encoding="utf-8")
    (project / "docs/产品文档模板.md").write_text("---\ntitle: 模板\n---\n", encoding="utf-8")

    view = project_conventions(project_context(manifest_path(settings_project)))

    assert PROJECT_CONVENTIONS == (("README.md", "root"), ("AGENTS.md", "root"), ("docs/产品文档模板.md", "assets"))
    assert view == {"ok": True, "present": ["README.md", "AGENTS.md", "docs/产品文档模板.md"],
                    "missing": [], "checked": ["README.md", "AGENTS.md", "docs/产品文档模板.md"]}


def test_conventions_report_each_missing_file(settings_project):
    _, project = settings_project
    (project / "README.md").write_text("# Demo\n", encoding="utf-8")

    view = project_conventions(project_context(manifest_path(settings_project)))

    assert view["ok"] is False
    assert view["present"] == ["README.md"]
    assert view["missing"] == ["AGENTS.md", "docs/产品文档模板.md"]
    assert view["checked"] == ["README.md", "AGENTS.md", "docs/产品文档模板.md"]


def test_conventions_degrade_to_error_instead_of_raising():
    class Broken:
        @property
        def project_root(self):
            raise RuntimeError("清单已损坏")

        @property
        def project_dir(self):
            return Path(".")

    view = project_conventions(Broken())

    assert view["ok"] is False and view["missing"] == [] and "清单已损坏" in view["error"]


def test_project_view_exposes_conventions(settings_project):
    _, project = settings_project
    rc, view = call(settings_project, "project")
    assert rc == 0, view
    assert view["conventions"]["ok"] is False
    assert view["conventions"]["missing"] == ["README.md", "AGENTS.md", "docs/产品文档模板.md"]

    for relative in ("README.md", "AGENTS.md", "docs/产品文档模板.md"):
        (project / relative).parent.mkdir(parents=True, exist_ok=True)
        (project / relative).write_text("# Demo\n", encoding="utf-8")

    rc, view = call(settings_project, "project")
    assert rc == 0, view
    assert view["conventions"] == {"ok": True, "present": ["README.md", "AGENTS.md", "docs/产品文档模板.md"],
                                   "missing": [], "checked": ["README.md", "AGENTS.md", "docs/产品文档模板.md"]}
