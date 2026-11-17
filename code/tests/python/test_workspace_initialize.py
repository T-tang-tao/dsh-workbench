from pathlib import Path

import pytest

from dev_workbench.projects import initialize_workspace, workspace_view


def test_initialize_workspace_creates_empty_manifest(tmp_path: Path):
    view = initialize_workspace(tmp_path)
    manifest = tmp_path / "DEV_WORKSPACE.yaml"
    assert manifest.exists()
    assert "schema_version: 1" in manifest.read_text(encoding="utf-8")
    assert view["projects"] == []
    assert view["revision"]


def test_initialize_workspace_is_idempotent(tmp_path: Path):
    first = initialize_workspace(tmp_path)
    before = (tmp_path / "DEV_WORKSPACE.yaml").read_text(encoding="utf-8")
    second = initialize_workspace(tmp_path)
    assert (tmp_path / "DEV_WORKSPACE.yaml").read_text(encoding="utf-8") == before
    assert second["revision"] == first["revision"]


def test_read_path_does_not_create_manifest(tmp_path: Path):
    with pytest.raises(Exception):
        workspace_view(tmp_path)
    assert not (tmp_path / "DEV_WORKSPACE.yaml").exists()