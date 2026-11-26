"""Release-ledger projection: requirement join, merge derivation and unknown handling."""
from __future__ import annotations

import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

import pytest
import yaml

from ledger_fixture import write_requirements

RUNTIME = Path(__file__).resolve().parents[2] / "packages/dev-workbench/runtime"


def write_yaml(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(yaml.safe_dump(value, allow_unicode=True, sort_keys=False), encoding="utf-8")


def call_releases(workspace: Path) -> dict:
    process = subprocess.run(
        [sys.executable, str(RUNTIME / "cli.py"), "releases", "--workspace", str(workspace), "--project", "demo", "--json"],
        text=True, encoding="utf-8", capture_output=True,
        env={**os.environ, "PYTHONUTF8": "1"},
    )
    assert process.returncode == 0, process.stderr
    return json.loads(process.stdout)


@pytest.fixture
def release_project(tmp_path):
    workspace = tmp_path / "ws"
    project = workspace / "project/demo"
    write_yaml(workspace / "DEV_WORKSPACE.yaml", {"schema_version": 2, "projects": {"demo": "project/demo"}})
    write_yaml(project / "TEST_PROJECT.yaml", {
        "schema_version": 2,
        "project": {"id": "demo", "name": "Demo", "prefix": "DEMO"},
        "collaboration": {
            "mode": "git", "baseline_branch": "master", "integration_branch": "dev",
            "work_branch_pattern": "work/<task-id>-<name>",
        },
        "execution": {"test_entry": "testcases"},
        "output": {"directory": "reports"},
        "assets": {"requirements": "docs/requirements.yaml"},
    })
    write_requirements(project / "docs/requirements.yaml", {
        "modules": [{"module_id": "auth", "name": "账号认证", "docs": "docs/功能模块/auth", "status": "active"}],
        "requirements": [
            {"requirement_id": "DEMO-REL-001", "title": "登录", "module_id": "auth", "risk": "medium", "status": "active",
             "description": "合法账号可以登录", "acceptance_criteria": [{"ac_id": "DEMO-REL-001-AC-001", "text": "进入工作台", "status": "active"}]},
            {"requirement_id": "DEMO-REL-002", "title": "退出", "module_id": "auth", "risk": "low", "status": "draft",
             "description": "可以退出", "acceptance_criteria": [{"ac_id": "DEMO-REL-002-AC-001", "text": "回到登录页", "status": "draft"}]},
        ],
        "traceability": {"coverage_statuses": ["active"]},
    })
    return workspace, project


def release_ledger(release_id: str, requirements: list[dict], *, status: str = "draft", target: str = "dev") -> dict:
    return {
        "schema_version": 1,
        "releases": [{
            "release_id": release_id,
            "name": release_id,
            "status": status,
            "target_branch": target,
            "baseline_branch": "master",
            "requirements": requirements,
        }],
    }


def git(project: Path, *args: str) -> None:
    subprocess.run(["git", "-C", str(project), *args], check=True, capture_output=True, text=True)


def init_repo(project: Path) -> None:
    git(project, "init")
    git(project, "config", "user.email", "tester@example.test")
    git(project, "config", "user.name", "Tester")
    (project / "app.txt").write_text("init\n", encoding="utf-8")
    git(project, "add", "-A")
    git(project, "commit", "-m", "init")
    git(project, "branch", "-M", "master")
    git(project, "checkout", "-b", "dev")


def test_missing_ledger_is_empty_state(release_project):
    workspace, _ = release_project
    view = call_releases(workspace)
    assert view["ledgerFound"] is False
    assert view["releases"] == []
    assert view["errors"] == []


def test_invalid_status_unknown_and_duplicate_requirements_are_reported(release_project):
    workspace, project = release_project
    write_yaml(project / "docs/功能模块/releases.yaml", release_ledger(
        "DEMO-REL-001",
        [
            {"requirement_id": "DEMO-REL-001", "feature_branch": "work/rel-001-login"},
            {"requirement_id": "DEMO-REL-001", "feature_branch": "work/rel-001-login"},
            {"requirement_id": "DEMO-GHOST-001", "feature_branch": "work/ghost"},
        ],
        status="bogus",
    ))
    view = call_releases(workspace)
    joined = " ".join(view["errors"])
    assert "RELEASE_LEDGER_INVALID" in joined
    assert "RELEASE_REQUIREMENT_DUPLICATE" in joined
    assert "RELEASE_REQUIREMENT_UNKNOWN" in joined


def test_git_unavailable_keeps_unknown_without_fabricating_zero(release_project):
    workspace, project = release_project
    write_yaml(project / "docs/功能模块/releases.yaml", release_ledger(
        "DEMO-REL-001",
        [{"requirement_id": "DEMO-REL-001", "feature_branch": "work/rel-001-login"}],
    ))
    view = call_releases(workspace)
    assert view["git"]["available"] is False
    release = view["releases"][0]
    assert release["requirements"][0]["mergeStatus"] == "unknown"
    assert release["mergedCount"] == 0
    assert release["unknownCount"] == 1
    assert any("RELEASE_GIT_UNAVAILABLE" in warning for warning in view["warnings"])


@pytest.mark.skipif(shutil.which("git") is None, reason="git is required")
def test_unfetched_remote_is_unknown_not_not_started(release_project):
    workspace, project = release_project
    init_repo(project)
    write_yaml(project / "docs/功能模块/releases.yaml", release_ledger(
        "DEMO-REL-001",
        [{"requirement_id": "DEMO-REL-001", "feature_branch": "work/rel-001-login"}],
    ))
    view = call_releases(workspace)
    assert view["git"]["available"] is True
    assert view["git"]["refsFetched"] is False
    row = view["releases"][0]["requirements"][0]
    assert row["mergeStatus"] == "unknown"
    assert any(blocker["code"] == "RELEASE_REF_NOT_FETCHED" for blocker in row["blockers"])


@pytest.mark.skipif(shutil.which("git") is None, reason="git is required")
def test_merged_feature_branch_reports_commit_and_baseline_state(release_project):
    workspace, project = release_project
    init_repo(project)
    git(project, "checkout", "-b", "work/rel-001-login")
    (project / "login.txt").write_text("login\n", encoding="utf-8")
    git(project, "add", "-A")
    git(project, "commit", "-m", "feature")
    git(project, "checkout", "dev")
    git(project, "merge", "--no-ff", "work/rel-001-login", "-m", "merge feature")
    write_yaml(project / "docs/功能模块/releases.yaml", release_ledger(
        "DEMO-REL-001",
        [{"requirement_id": "DEMO-REL-001", "feature_branch": "work/rel-001-login", "target_branch": "dev"}],
        status="active",
    ))
    view = call_releases(workspace)
    row = view["releases"][0]["requirements"][0]
    assert row["mergeStatus"] == "merged"
    assert row["mergeCommit"]
    assert row["inBaseline"] is False
    assert row["title"] == "登录"
    assert view["releases"][0]["mergedCount"] == 1
    assert view["releases"][0]["inBaselineCount"] == 0
