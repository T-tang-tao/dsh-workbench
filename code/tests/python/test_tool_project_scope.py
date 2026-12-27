from __future__ import annotations

import json
import shutil

import pytest
import yaml

from fixture_workspace import build_workspace
from runner.project import resolve_project
from dev_workbench.overview import overview


def test_bound_tool_scope_rejects_reused_identity(tmp_path, monkeypatch):
    first, second = tmp_path / "a", tmp_path / "b"
    build_workspace(first)
    build_workspace(second)
    original = first / "project/demo"
    scope = {"workspaceRoot": str(first), "projects": [
        {"id": "demo", "projectRoot": str(original), "projectPath": str(original)}
    ]}
    monkeypatch.setenv("TSTWB_TOOL_PROJECT_SCOPE", json.dumps(scope))
    assert resolve_project(workspace=first, project="demo").project_dir == original.resolve()
    with pytest.raises(ValueError, match="scope"):
        resolve_project(workspace=second, project="demo")

    replacement = first / "project/replacement"
    shutil.copytree(original, replacement)
    manifest = replacement / "TEST_PROJECT.yaml"
    data = yaml.safe_load(manifest.read_text(encoding="utf-8"))
    data["project"]["root"] = "../demo"
    manifest.write_text(yaml.safe_dump(data), encoding="utf-8")
    (first / "DEV_WORKSPACE.yaml").write_text(
        yaml.safe_dump({"schema_version": 2, "projects": {"demo": "project/replacement"}}, sort_keys=False),
        encoding="utf-8",
    )
    # Same workspace, ID and code root, but a different registered asset directory.
    with pytest.raises(ValueError, match="scope"):
        resolve_project(workspace=first, project="demo")
    result = overview(first, ["demo"])
    assert not result["projects"]
    assert any("scope" in error for error in result["errors"])

    monkeypatch.delenv("TSTWB_TOOL_PROJECT_SCOPE")
    assert resolve_project(workspace=first, project="demo").project_dir == replacement.resolve()


def test_malformed_tool_scope_fails_closed(tmp_path, monkeypatch):
    root = tmp_path / "workspace"
    build_workspace(root)
    monkeypatch.setenv("TSTWB_TOOL_PROJECT_SCOPE", "{}")
    with pytest.raises(ValueError, match="scope"):
        resolve_project(workspace=root, project="demo")
