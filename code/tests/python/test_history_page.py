"""F30：宿主经 stdin 传分页参数时，history-page 必须真的分页（此前只读命令行 flag）。"""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest
import yaml

RUNTIME = Path(__file__).resolve().parents[2] / "packages/dev-workbench/runtime"
CLI = RUNTIME / "cli.py"


def write_yaml(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(yaml.safe_dump(value, allow_unicode=True, sort_keys=False), encoding="utf-8")


def call(workspace: Path, payload: dict) -> tuple[int, dict]:
    environment = dict(os.environ)
    environment["PYTHONPATH"] = str(RUNTIME) + os.pathsep + str(RUNTIME / "core")
    environment["PYTHONIOENCODING"] = "utf-8"
    proc = subprocess.run(
        [sys.executable, str(CLI), "history-page", "--workspace", str(workspace), "--project", "demo", "--json", "--input"],
        input=json.dumps(payload),
        capture_output=True,
        text=True,
        encoding="utf-8",
        env=environment,
        cwd=str(RUNTIME),
    )
    return proc.returncode, json.loads(proc.stdout)


def run_dir(reports: Path, run_id: str, *, broken: bool = False) -> None:
    directory = reports / run_id
    directory.mkdir(parents=True, exist_ok=True)
    if broken:
        (directory / "run-manifest.json").write_text("{ not json", encoding="utf-8")
        return
    (directory / "run-manifest.json").write_text(json.dumps({
        "schema_version": 1,
        "identity": {"run_id": run_id, "project": "demo", "suite": "all", "env": "test"},
        "state": "completed",
        "archive_complete": True,
        "history": [],
        "artifacts": {},
        "pytest_exit_code": 0,
    }), encoding="utf-8")
    (directory / "result.json").write_text(json.dumps({"schema_version": 1, "state": "completed"}), encoding="utf-8")


@pytest.fixture
def workspace(tmp_path):
    root = tmp_path / "workspace"
    project = root / "project" / "demo"
    write_yaml(root / "DEV_WORKSPACE.yaml", {"schema_version": 2, "projects": {"demo": "project/demo"}})
    write_yaml(project / "TEST_PROJECT.yaml", {
        "schema_version": 2,
        "project": {"id": "demo", "name": "Demo", "prefix": "DEMO"},
    })
    reports = project / "reports"
    for run_id in ("run-20261107T010000Z-aaaaaaaa", "run-20261107T010100Z-bbbbbbbb", "run-20261107T010200Z-cccccccc"):
        run_dir(reports, run_id)
    return root


def test_payload_offset_and_limit_are_honoured(workspace):
    code, first = call(workspace, {"offset": 0, "limit": 1})
    assert code == 0
    assert first["total"] == 3
    assert len(first["items"]) == 1

    code, second = call(workspace, {"offset": 1, "limit": 1})
    assert code == 0
    assert len(second["items"]) == 1
    assert second["items"][0]["runId"] != first["items"][0]["runId"]

    code, all_items = call(workspace, {"offset": 0, "limit": 100})
    assert code == 0
    assert len(all_items["items"]) == 3


def test_invalid_limit_is_rejected(workspace):
    code, payload = call(workspace, {"offset": 0, "limit": 0})
    assert code != 0
    assert payload.get("errors")


def test_broken_manifest_is_listed_as_incomplete(workspace):
    run_dir(workspace / "project/demo/reports", "run-20261107T010300Z-dddddddd", broken=True)
    code, payload = call(workspace, {"offset": 0, "limit": 10})

    assert code == 0
    assert payload["total"] == 4
    broken = next(item for item in payload["items"] if item["runId"].endswith("dddddddd"))
    assert broken["archiveComplete"] is False
    assert broken["effectivePass"] is False
