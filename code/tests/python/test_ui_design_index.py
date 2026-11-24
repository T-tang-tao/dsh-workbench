from __future__ import annotations

from types import SimpleNamespace

import pytest
import yaml

from dev_workbench.ui_design import write_index
from workbench.io import WriteError


def context(tmp_path):
    return SimpleNamespace(project_dir=tmp_path, project_root=tmp_path, manifest={"assets": {"ui_design": "docs/ui-design"}})


def payload(**overrides):
    value = {
        "designId": "UI-TEST001",
        "designVersion": 1,
        "manifestChecksum": "a" * 64,
        "workId": "work-1",
        "artifactId": "artifact-1",
        "artifactVersion": 1,
        "artifactRevision": 2,
        "decisionId": "decision-1",
        "screenIds": ["SCR-A"],
        "requirementRefs": ["DEV_WORKBENCH-REQ-017"],
        "sourceRef": "work://work-1/artifacts/artifact-1",
    }
    value.update(overrides)
    return value


def test_writes_and_replays_index_entry(tmp_path):
    ctx = context(tmp_path)
    first = write_index(ctx, payload())
    assert first["ok"] is True
    assert first["replayed"] is False
    assert first["revision"] == 1
    index_path = tmp_path / "docs" / "ui-design" / "index.yaml"
    data = yaml.safe_load(index_path.read_text(encoding="utf-8"))
    assert data["designs"][0]["designId"] == "UI-TEST001"
    assert data["designs"][0]["status"] == "approved"

    replay = write_index(ctx, payload())
    assert replay["replayed"] is True
    assert replay["revision"] == 1


def test_conflicts_on_same_version_with_different_checksum(tmp_path):
    ctx = context(tmp_path)
    write_index(ctx, payload())
    with pytest.raises(WriteError) as error:
        write_index(ctx, payload(manifestChecksum="b" * 64))
    assert error.value.code == "CONFLICT"


def test_newer_version_increments_entry_revision(tmp_path):
    ctx = context(tmp_path)
    write_index(ctx, payload())
    second = write_index(ctx, payload(designVersion=2, manifestChecksum="b" * 64))
    assert second["replayed"] is False
    assert second["revision"] == 2
    data = yaml.safe_load((tmp_path / "docs" / "ui-design" / "index.yaml").read_text(encoding="utf-8"))
    assert data["designs"][0]["version"] == 2
    assert data["designs"][0]["manifestChecksum"] == "b" * 64


def test_older_version_is_rejected(tmp_path):
    ctx = context(tmp_path)
    write_index(ctx, payload(designVersion=2, manifestChecksum="b" * 64))
    with pytest.raises(WriteError) as error:
        write_index(ctx, payload(designVersion=1))
    assert error.value.code == "CONFLICT"
