"""项目级「不需要开发」开关：清单存储、revision 守卫与视图 / 资产投影。"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

import pytest
import yaml

from dev_workbench.project_settings import DEVELOPMENT_MODES, manifest_revision, project_development, save_project_settings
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


def test_project_development_is_required_when_manifest_omits_it(settings_project):
    assert DEVELOPMENT_MODES == ("required", "none")
    assert project_development(project_context(manifest_path(settings_project)).manifest) == "required"


@pytest.mark.parametrize("value", ["", "required", "module", "NONE?", None, 1])
def test_project_development_falls_back_to_required_for_unknown_values(settings_project, value):
    manifest = {**project_context(manifest_path(settings_project)).manifest, "project": {"id": "demo", "development": value}}
    assert project_development(manifest) == "required"


def test_project_development_reads_none_case_insensitively(settings_project):
    manifest = {**project_context(manifest_path(settings_project)).manifest, "project": {"development": " NONE "}}
    assert project_development(manifest) == "none"


def test_save_project_settings_rejects_unknown_development_mode(settings_project):
    before = manifest_path(settings_project).read_bytes()
    with pytest.raises(ValueError) as error:
        save_project_settings(project_context(manifest_path(settings_project)), {"development": "partial", "expectedRevision": None})
    assert "required" in str(error.value) and "none" in str(error.value)
    assert manifest_path(settings_project).read_bytes() == before


def test_save_project_settings_rejects_stale_revision_without_touching_manifest(settings_project):
    path = manifest_path(settings_project)
    before = path.read_bytes()
    stale = "0" * 64
    with pytest.raises(ValueError) as error:
        save_project_settings(project_context(path), {"development": "none", "expectedRevision": stale})
    message = str(error.value)
    assert stale in message and hashlib.sha256(before).hexdigest() in message
    assert path.read_bytes() == before


def test_save_project_settings_persists_development_and_keeps_other_keys(settings_project):
    path = manifest_path(settings_project)
    original = yaml.safe_load(path.read_text(encoding="utf-8"))
    result = save_project_settings(project_context(path), {"development": "none", "expectedRevision": hashlib.sha256(path.read_bytes()).hexdigest()})
    written = yaml.safe_load(path.read_text(encoding="utf-8"))
    assert result == {"development": "none", "revision": manifest_revision(path)}
    assert result["revision"] == hashlib.sha256(path.read_bytes()).hexdigest()
    assert list(written) == list(original)
    assert all(written[key] == original[key] for key in original if key != "project")
    assert written["project"] == {**original["project"], "development": "none"}
    assert written["schema_version"] == 2 and written["project"]["id"] == "demo" and written["project"]["name"] == "Demo"
    assert written["assets"] == MANIFEST["assets"] and written["execution"] == MANIFEST["execution"]


def test_project_view_reports_development_and_manifest_revision(settings_project):
    path = manifest_path(settings_project)
    rc, view = call(settings_project, "project")
    assert rc == 0, view
    assert view["development"] == "required"
    assert view["revision"] == hashlib.sha256(path.read_bytes()).hexdigest()

    rc, view = call(settings_project, "project-settings", {"development": "none", "expectedRevision": view["revision"]})
    assert rc == 0, view
    assert view["development"] == "none"
    assert view["revision"] == hashlib.sha256(path.read_bytes()).hexdigest()
    assert yaml.safe_load(path.read_text(encoding="utf-8"))["project"]["development"] == "none"
    assert view["project"]["id"] == "demo"


def test_project_settings_operation_reports_value_error_as_error_output(settings_project):
    rc, view = call(settings_project, "project-settings", {"development": "partial"})
    assert rc == 2
    assert "required" in " ".join(view["errors"]) and "none" in " ".join(view["errors"])


def test_assets_uses_project_development_as_default_code_impact(settings_project):
    path = manifest_path(settings_project)
    save_project_settings(project_context(path), {"development": "none", "expectedRevision": None})
    rc, view = call(settings_project, "assets")
    assert rc == 0, view
    impact = {row["id"]: row["codeImpact"] for row in view["requirements"]}
    # 项目级 none 只改缺省值：显式 code_impact 仍然优先。
    assert impact == {"DEMO-AUTH-001": "module", "DEMO-AUTH-002": "none"}
