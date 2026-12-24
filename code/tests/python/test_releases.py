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


def release_ledger_many(*rows: dict) -> dict:
    return {"schema_version": 1, "releases": list(rows)}


def release_row(release_id: str, requirements: list[dict], *, status: str = "draft") -> dict:
    return {
        "release_id": release_id,
        "name": release_id,
        "status": status,
        "target_branch": "dev",
        "baseline_branch": "master",
        "requirements": requirements,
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


def call_operation(workspace: Path, operation: str, payload: dict) -> dict:
    process = subprocess.run(
        [sys.executable, str(RUNTIME / "cli.py"), operation, "--workspace", str(workspace), "--project", "demo", "--input", "--json"],
        input=json.dumps(payload), text=True, encoding="utf-8", capture_output=True,
        env={**os.environ, "PYTHONUTF8": "1"},
    )
    assert process.returncode == 0, process.stderr
    return json.loads(process.stdout)


def plan_payload(**patch) -> dict:
    return {
        "expectedRevision": 0,
        "idempotencyKey": "plan-001",
        "releaseId": "DEMO-REL-002",
        "name": "信息架构与测试闭环",
        "targetBranch": "dev",
        "baselineBranch": "master",
        "owner": "测试负责人",
        "plannedAt": "2026-12-10",
        "requirements": [{"requirementId": "DEMO-REL-001", "featureBranch": "work/rel-001-login"}],
        **patch,
    }


def test_save_release_plan_creates_draft_and_bumps_revision(release_project):
    workspace, project = release_project
    view = call_operation(workspace, "save-release-plan", plan_payload())
    assert view["ok"] is True
    assert view["revision"] == 1
    assert view["releases"][0]["status"] == "draft"
    written = yaml.safe_load((project / "docs/功能模块/releases.yaml").read_text(encoding="utf-8"))
    assert written["revision"] == 1
    assert written["releases"][0]["release_id"] == "DEMO-REL-002"


def test_save_release_plan_rejects_stale_revision(release_project):
    workspace, _ = release_project
    call_operation(workspace, "save-release-plan", plan_payload())
    view = call_operation(workspace, "save-release-plan", plan_payload(idempotencyKey="plan-002"))
    assert view["error"]["code"] == "RELEASE_LEDGER_CONFLICT"


def test_save_release_plan_rejects_unknown_and_duplicate_requirements(release_project):
    workspace, _ = release_project
    unknown = call_operation(workspace, "save-release-plan", plan_payload(
        requirements=[{"requirementId": "DEMO-GHOST-001"}],
    ))
    assert unknown["error"]["code"] == "RELEASE_REQUIREMENT_UNKNOWN"
    duplicate = call_operation(workspace, "save-release-plan", plan_payload(
        requirements=[{"requirementId": "DEMO-REL-001"}, {"requirementId": "DEMO-REL-001"}],
    ))
    assert duplicate["error"]["code"] == "RELEASE_REQUIREMENT_DUPLICATE"


def test_save_release_plan_replays_same_idempotency_key(release_project):
    workspace, _ = release_project
    first = call_operation(workspace, "save-release-plan", plan_payload())
    second = call_operation(workspace, "save-release-plan", plan_payload())
    assert first["revision"] == second["revision"] == 1


def test_save_release_plan_cannot_change_status(release_project):
    workspace, project = release_project
    write_yaml(project / "docs/功能模块/releases.yaml", release_ledger(
        "DEMO-REL-001", [{"requirement_id": "DEMO-REL-001"}], status="active",
    ))
    view = call_operation(workspace, "save-release-plan", plan_payload(
        releaseId="DEMO-REL-001", status="released", expectedRevision=0,
    ))
    assert view["error"]["code"] == "RELEASE_STATUS_HUMAN_ONLY"


def status_payload(**patch) -> dict:
    return {
        "expectedRevision": 0,
        "idempotencyKey": "status-001",
        "releaseId": "DEMO-REL-001",
        "status": "active",
        "actor": "human",
        **patch,
    }


def test_set_release_status_requires_human(release_project):
    workspace, project = release_project
    write_yaml(project / "docs/功能模块/releases.yaml", release_ledger(
        "DEMO-REL-001", [{"requirement_id": "DEMO-REL-001"}],
    ))
    view = call_operation(workspace, "set-release-status", status_payload(actor="agent:dsh"))
    assert view["error"]["code"] == "RELEASE_STATUS_HUMAN_ONLY"


def test_set_release_status_active_requires_requirements(release_project):
    workspace, project = release_project
    write_yaml(project / "docs/功能模块/releases.yaml", release_ledger("DEMO-REL-001", []))
    view = call_operation(workspace, "set-release-status", status_payload())
    assert view["error"]["code"] == "RELEASE_LEDGER_INVALID"


def test_set_release_status_released_requires_confirmation(release_project):
    workspace, project = release_project
    write_yaml(project / "docs/功能模块/releases.yaml", release_ledger(
        "DEMO-REL-001", [{"requirement_id": "DEMO-REL-001"}], status="active",
    ))
    view = call_operation(workspace, "set-release-status", status_payload(status="released"))
    assert view["error"]["code"] == "RELEASE_STATUS_CONFIRM_REQUIRED"


@pytest.mark.skipif(shutil.which("git") is None, reason="git not available")
def test_release_requires_evidence_bound_to_a_commit_in_baseline(release_project):
    workspace, project = release_project
    init_repo(project)
    git(project, 'remote', 'add', 'origin', 'https://github.com/acme/demo.git')
    ledger_path = project / "docs/功能模块/releases.yaml"
    write_yaml(ledger_path, release_ledger(
        "DEMO-REL-001", [{"requirement_id": "DEMO-REL-001"}], status="active",
    ))
    ledger = yaml.safe_load(ledger_path.read_text(encoding='utf-8'))
    ledger['releases'][0]['repository'] = 'acme/demo'
    write_yaml(ledger_path, ledger)
    base = subprocess.check_output(["git", "-C", str(project), "rev-parse", "master"], text=True).strip()
    git(project, "commit", "--allow-empty", "-m", "not integrated")
    dev = subprocess.check_output(["git", "-C", str(project), "rev-parse", "dev"], text=True).strip()
    request = status_payload(status="released", confirmed=True)
    evidence = {"commit": dev, "artifactRef": "manual:dev-workbench.tgz", "artifactSha256": "a" * 64, "verificationRef": "acceptance:001"}
    missing = call_operation(workspace, "set-release-status", request)
    assert missing["error"]["code"] == "RELEASE_EVIDENCE_REQUIRED"
    mismatch = call_operation(workspace, "set-release-status", {**request, "evidence": evidence})
    assert mismatch["error"]["code"] == "RELEASE_EVIDENCE_BASELINE"
    assert yaml.safe_load(ledger_path.read_text(encoding="utf-8"))["releases"][0]["status"] == "active"
    done = call_operation(workspace, "set-release-status", {**request, "evidence": {**evidence, "commit": base}})
    assert done["releases"][0]["status"] == "released"
    proof = call_releases(workspace)["releases"][0]["evidence"]
    assert proof["commit"] == proof["baselineCommit"] == base
    assert proof["artifactSha256"] == "a" * 64
    assert proof["verificationRef"] == "acceptance:001"
    assert proof['repository'] == 'acme/demo'
    git(project, 'remote', 'set-url', 'origin', 'https://github.com/acme/other.git')
    immutable = call_operation(workspace, 'save-release-plan', plan_payload(releaseId='DEMO-REL-001',expectedRevision=1,idempotencyKey='published-repo-edit',repository='acme/other',actor='human'))
    assert immutable['error']['code'] == 'RELEASE_REPOSITORY_IMMUTABLE'
    assert call_releases(workspace)['releases'][0]['evidence'] == proof


def test_set_release_status_appends_change_without_touching_requirements(release_project):
    workspace, project = release_project
    write_yaml(project / "docs/功能模块/releases.yaml", release_ledger(
        "DEMO-REL-001", [{"requirement_id": "DEMO-REL-001"}],
    ))
    view = call_operation(workspace, "set-release-status", status_payload())
    assert view["ok"] is True
    assert view["revision"] == 1
    written = yaml.safe_load((project / "docs/功能模块/releases.yaml").read_text(encoding="utf-8"))
    assert written["releases"][0]["status"] == "active"
    assert written["releases"][0]["requirements"][0]["requirement_id"] == "DEMO-REL-001"
    assert written["changes"][-1]["to"] == "active"


def test_ledger_revision_defaults_to_zero(release_project):
    workspace, _ = release_project
    assert call_releases(workspace)["revision"] == 0


def test_ledger_revision_is_projected(release_project):
    workspace, project = release_project
    ledger = release_ledger("DEMO-REL-001", [{"requirement_id": "DEMO-REL-001"}])
    ledger["revision"] = 3
    write_yaml(project / "docs/功能模块/releases.yaml", ledger)
    assert call_releases(workspace)["revision"] == 3


def test_join_release_requirement_appends_and_bumps_revision(release_project):
    workspace, project = release_project
    write_yaml(project / "docs/功能模块/releases.yaml", release_ledger("DEMO-REL-001", []))
    view = call_operation(workspace, "join-release-requirement", {
        "releaseId": "DEMO-REL-001",
        "requirementId": "DEMO-REL-002",
    })
    assert view["ok"] is True
    assert view["releaseJoined"] is True
    assert view["revision"] == 1
    written = yaml.safe_load((project / "docs/功能模块/releases.yaml").read_text(encoding="utf-8"))
    assert written["releases"][0]["requirements"] == [{"requirement_id": "DEMO-REL-002"}]
    assert written["changes"][-1]["action"] == "requirement_added"
    assert written["changes"][-1]["requirement_id"] == "DEMO-REL-002"


def test_join_release_requirement_is_idempotent(release_project):
    workspace, project = release_project
    write_yaml(project / "docs/功能模块/releases.yaml", release_ledger("DEMO-REL-001", []))
    payload = {"releaseId": "DEMO-REL-001", "requirementId": "DEMO-REL-002"}
    first = call_operation(workspace, "join-release-requirement", payload)
    second = call_operation(workspace, "join-release-requirement", payload)
    assert first["revision"] == second["revision"] == 1
    assert second["replayed"] is True


def test_join_release_requirement_rejects_unknown_release(release_project):
    workspace, project = release_project
    write_yaml(project / "docs/功能模块/releases.yaml", release_ledger("DEMO-REL-001", []))
    view = call_operation(workspace, "join-release-requirement", {
        "releaseId": "DEMO-GHOST-001",
        "requirementId": "DEMO-REL-002",
    })
    assert view["error"]["code"] == "RELEASE_NOT_FOUND"


def test_join_release_requirement_rejects_archived_release(release_project):
    workspace, project = release_project
    write_yaml(project / "docs/功能模块/releases.yaml", release_ledger(
        "DEMO-REL-001", [], status="archived",
    ))
    view = call_operation(workspace, "join-release-requirement", {
        "releaseId": "DEMO-REL-001",
        "requirementId": "DEMO-REL-002",
    })
    assert view["error"]["code"] == "RELEASE_STATUS_LOCKED"


def test_join_release_requirement_rejects_other_release_owner(release_project):
    workspace, project = release_project
    write_yaml(project / "docs/功能模块/releases.yaml", release_ledger_many(
        release_row("DEMO-REL-001", [{"requirement_id": "DEMO-REL-002"}]),
        release_row("DEMO-REL-002", []),
    ))
    view = call_operation(workspace, "join-release-requirement", {
        "releaseId": "DEMO-REL-002",
        "requirementId": "DEMO-REL-002",
    })
    assert view["error"]["code"] == "RELEASE_REQUIREMENT_ALREADY_ASSIGNED"
    assert view["error"]["detail"]["releaseId"] == "DEMO-REL-001"


def test_save_release_plan_rejects_cross_release_requirement(release_project):
    workspace, project = release_project
    write_yaml(project / "docs/功能模块/releases.yaml", release_ledger_many(
        release_row("DEMO-REL-001", [{"requirement_id": "DEMO-REL-001"}]),
    ))
    view = call_operation(workspace, "save-release-plan", plan_payload(
        releaseId="DEMO-REL-002",
        requirements=[{"requirementId": "DEMO-REL-001"}],
    ))
    assert view["error"]["code"] == "RELEASE_REQUIREMENT_ALREADY_ASSIGNED"

# Append to test_releases.py after P10 full. These test only synthetic ledgers.
def test_release_repository_registration_is_human_explicit_and_preserved(release_project):
    workspace, project = release_project
    first = call_operation(workspace, "save-release-plan", plan_payload(repository="Acme/Demo", actor="human"))
    assert first["ok"] is True and first["releases"][0]["repository"] == "acme/demo"
    path=project / "docs/治理模块/releases.yaml"
    # Use release_view's actual ledger path rather than a guessed localized directory.
    path=Path(first["ledgerPath"])
    if not path.is_absolute(): path=project/path
    before=path.read_bytes()
    denied = call_operation(workspace, "save-release-plan", plan_payload(expectedRevision=1,idempotencyKey="repo-change-denied",repository="acme/other",actor="agent:dsh"))
    assert denied["error"]["code"] == "RELEASE_REPOSITORY_HUMAN_ONLY"
    assert path.read_bytes()==before
    for field, value in [('targetBranch','other'),('baselineBranch','other'),('owner','other-owner')]:
        denied = call_operation(workspace,'save-release-plan',plan_payload(expectedRevision=1,idempotencyKey='scope-denied-'+field,**{field:value}))
        assert denied['error']['code'] == 'RELEASE_GIT_TARGET_HUMAN_ONLY'
        assert path.read_bytes()==before
    preserved = call_operation(workspace,"save-release-plan",plan_payload(expectedRevision=1,idempotencyKey="repo-preserve"))
    assert preserved["ok"] is True and preserved["releases"][0]["repository"] == "acme/demo"

@pytest.mark.parametrize("repository",["https://github.com/acme/demo","acme/demo/extra","../demo","acme/..","token@github.com/acme/demo"])
def test_release_repository_rejects_noncanonical_identity(release_project, repository):
    workspace, _=release_project
    result=call_operation(workspace,"save-release-plan",plan_payload(repository=repository, actor="human"))
    assert result["error"]["code"] == "RELEASE_REPOSITORY_INVALID"

@pytest.mark.skipif(shutil.which("git") is None, reason="git is required")
def test_registered_repository_uses_exact_configured_source_not_asset_repo(release_project):
    workspace, project = release_project
    init_repo(project)
    git(project, "remote", "add", "origin", "https://github.com/acme/assets.git")
    git(project, 'branch', 'work/rel-001-login')
    code = project / "code"
    code.mkdir()
    init_repo(code)
    git(code, "remote", "add", "origin", "git@github.com:Acme/Demo.git")
    manifest_path = project / "TEST_PROJECT.yaml"
    manifest = yaml.safe_load(manifest_path.read_text(encoding="utf-8"))
    manifest["source"] = {"repo": "code"}
    write_yaml(manifest_path, manifest)
    legacy = call_operation(workspace, "save-release-plan", plan_payload())
    assert legacy["releases"][0]["repositoryStatus"] == "unregistered"
    assert legacy["releases"][0]["repositoryObserved"] == "acme/demo"
    conflict = call_operation(workspace, "save-release-plan", plan_payload(expectedRevision=1, idempotencyKey="repo-mismatch", repository="acme/assets", actor="human"))
    assert conflict["error"]["code"] == "RELEASE_REPOSITORY_MISMATCH"
    registered = call_operation(workspace, "save-release-plan", plan_payload(expectedRevision=1, idempotencyKey="repo-register", repository="acme/demo", actor="human"))
    assert registered["releases"][0]["repositoryStatus"] == "confirmed"
    assert registered['releases'][0]['mergedCount'] == 0  # same feature name only in asset repo
    git(code, 'branch', 'work/rel-001-login')
    assert call_releases(workspace)['releases'][0]['mergedCount'] == 1
    git(code, "remote", "set-url", "origin", "https://github.com/acme/other.git")
    changed = call_releases(workspace)["releases"][0]
    assert changed["repository"] == "acme/demo" and changed["repositoryStatus"] == "mismatch"
    assert changed["repositoryObserved"] == "acme/other"
    assert changed['mergedCount'] == 0 and changed['unknownCount'] == 1
    git(code, 'config', '--add', 'remote.origin.url', 'https://github.com/acme/demo.git')
    assert call_releases(workspace)['releases'][0]['repositoryStatus'] == 'unavailable'
    manifest["source"] = {"repo": "code/subdir"}
    (code / "subdir").mkdir()
    write_yaml(manifest_path, manifest)
    assert call_releases(workspace)["releases"][0]["repositoryStatus"] == "unavailable"

@pytest.mark.skipif(shutil.which("git") is None, reason="git is required")
def test_registered_repository_does_not_confirm_an_aliased_source_path(release_project):
    workspace, project = release_project
    init_repo(project)
    code = project / "code"
    code.mkdir(); init_repo(code)
    git(code, "remote", "add", "origin", "https://github.com/acme/demo.git")
    alias = project / "source-alias"
    try:
        if os.name == "nt":
            # Both junction target and link are inside the synthetic tmp_path.
            subprocess.run(["cmd.exe", "/d", "/c", "mklink", "/J", str(alias), str(code)], check=True, capture_output=True)
        else:
            alias.symlink_to(code, target_is_directory=True)
    except (OSError, subprocess.CalledProcessError):
        pytest.skip("directory alias unavailable on this host")
    manifest_path = project / "TEST_PROJECT.yaml"
    manifest = yaml.safe_load(manifest_path.read_text(encoding="utf-8"))
    manifest["source"] = {"repo": "code"}; write_yaml(manifest_path, manifest)
    registered = call_operation(workspace, "save-release-plan", plan_payload(repository="acme/demo", actor="human"))
    assert registered["releases"][0]["repositoryStatus"] == "confirmed"
    manifest["source"] = {"repo": "source-alias"}; write_yaml(manifest_path, manifest)
    assert alias.resolve() == code.resolve()
    assert call_releases(workspace)["releases"][0]["repositoryStatus"] == "unavailable"