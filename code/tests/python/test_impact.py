"""Remote impact analysis preserves review boundaries and incremental evidence."""
from __future__ import annotations

import json
from pathlib import Path
import subprocess
from types import SimpleNamespace

import pytest
import yaml


def git(path, *args):
    process = subprocess.run(["git", "-C", str(path), *args], capture_output=True, text=True, encoding="utf-8")
    assert process.returncode == 0, process.stderr
    return process.stdout.strip()


@pytest.fixture
def project(tmp_path):
    root = tmp_path / "external project"
    root.mkdir()
    manifest = {"schema_version": 2, "project": {"id": "demo", "name": "Demo", "prefix": "DEMO"},
                "assets": {"requirements": "docs/requirements.yaml", "cases": "testcases", "defects": "test_data/defects.yaml"}}
    (root / "TEST_PROJECT.yaml").write_text(yaml.safe_dump(manifest), encoding="utf-8")
    (root / "docs").mkdir()
    (root / "docs/requirements.yaml").write_text(yaml.safe_dump({
        "modules": [{"module_id": "auth", "name": "Auth"}],
        "requirements": [{"requirement_id": "DEMO-AUTH-001", "title": "Login", "module_id": "auth", "status": "active", "acceptance_criteria": []}],
    }), encoding="utf-8")
    (root / "testcases").mkdir()
    (root / "testcases/auth/data").mkdir(parents=True)
    (root / "testcases/auth/data/login.yaml").write_text(yaml.safe_dump({"cases": [{
        "case_id": "demo_auth_login_01", "title": "Login", "module": "auth", "type": "api", "priority": "P0",
        "steps": [], "requirement_ids": ["DEMO-AUTH-001"],
    }]}), encoding="utf-8")
    return SimpleNamespace(project_dir=root, project_id="demo", manifest=manifest, output_dir=root / "reports")


@pytest.fixture
def remote(tmp_path, monkeypatch):
    monkeypatch.setenv("dev_workbench_ALLOW_FILE_REMOTE", "1")
    author = tmp_path / "author"
    author.mkdir()
    git(author, "init", "-b", "main")
    git(author, "config", "user.name", "Test")
    git(author, "config", "user.email", "test@example.invalid")
    (author / "README").write_text("initial", encoding="utf-8")
    git(author, "add", ".")
    git(author, "commit", "-m", "Initial")
    baseline = git(author, "rev-parse", "HEAD")
    (author / "src").mkdir()
    (author / "src/auth.py").write_text("login = True", encoding="utf-8")
    git(author, "add", ".")
    git(author, "commit", "-m", "Update login")
    bare = tmp_path / "remote.git"
    process = subprocess.run(["git", "clone", "--bare", str(author), str(bare)], capture_output=True, text=True)
    assert process.returncode == 0, process.stderr
    git(author, "remote", "add", "origin", str(bare))
    return SimpleNamespace(author=author, url=bare.as_uri(), base=baseline, head=git(author, "rev-parse", "HEAD"), cache=tmp_path / "cache")


def configure(project, remote):
    from dev_workbench.impact import configure_source
    return configure_source(project, {"source": {"url": remote.url, "branch": "main", "scheduleEnabled": True, "scheduleTime": "09:00"},
                                      "mappings": [{"pattern": "src/*", "moduleIds": ["auth"], "requirementIds": ["DEMO-AUTH-001"],
                                                    "caseIds": ["demo_auth_login_01"], "apiIds": []}]})


def test_empty_view_is_read_only_and_defaults_schedule(project):
    from dev_workbench.impact import impact_view
    before = sorted(path.relative_to(project.project_dir) for path in project.project_dir.rglob("*"))
    view = impact_view(project)
    assert view["projectId"] == "demo" and view["source"]["scheduleTime"] == "09:00"
    assert view["analyses"] == view["plans"] == [] and not view["source"]["scheduleEnabled"]
    assert sorted(path.relative_to(project.project_dir) for path in project.project_dir.rglob("*")) == before


def test_plan_view_projects_latest_run_with_matching_plan_id(project):
    from dev_workbench.impact import with_plan_runs
    directory = project.output_dir / "run-1"
    directory.mkdir(parents=True)
    (directory / "run-manifest.json").write_text(json.dumps({
        "schema_version": 1,
        "identity": {"run_id": "run-1", "project": "demo", "suite": "api", "env": "alpha"},
        "plan_id": "PLAN-1",
        "state": "completed",
    }), encoding="utf-8")
    view = with_plan_runs(project, {"plans": [{"id": "PLAN-1"}, {"id": "PLAN-2"}]})
    assert view["plans"][0]["runIds"] == ["run-1"]
    assert view["plans"][0]["latestRun"]["runId"] == "run-1"
    assert view["plans"][0]["latestRun"]["archiveComplete"] is False
    assert view["plans"][0]["latestRun"]["effectivePass"] is False
    assert view["plans"][1]["runIds"] == [] and view["plans"][1]["latestRun"] is None


@pytest.mark.parametrize("url", ["C:/repo", "../repo", "file:///tmp/remote.git", "https://user:secret@example.test/repo.git", "https://example.test/repo.git?token=secret"])
def test_source_rejects_local_paths_and_embedded_secrets(project, monkeypatch, url):
    from dev_workbench.impact import configure_source
    monkeypatch.delenv("dev_workbench_ALLOW_FILE_REMOTE", raising=False)
    with pytest.raises(ValueError):
        configure_source(project, {"source": {"url": url, "branch": "main"}})
    assert not (project.project_dir / "test_data/impact.json").exists()


def test_mapping_rejects_unknown_asset_and_stale_writes(project, remote):
    from dev_workbench.impact import configure_source
    view = configure(project, remote)
    with pytest.raises(ValueError, match="missing"):
        configure_source(project, {"mappings": [{"pattern": "src/*", "moduleIds": ["missing"]}]})
    with pytest.raises(ValueError, match="revision"):
        configure_source(project, {"expectedRevision": "stale", "source": view["source"]})


def test_repository_change_clears_bound_credential_reference_and_scan_cursor(project, remote):
    from dev_workbench.impact import configure_source
    original = configure(project, remote)
    original["cursor"] = "a" * 40
    (project.project_dir / "test_data").mkdir(exist_ok=True)
    (project.project_dir / "test_data/impact.json").write_text(json.dumps({
        "source": {**original["source"], "credentialId": "vault-repo-bound"}, "mappings": original["mappings"],
        "cursor": original["cursor"], "lastSuccessAt": "2026-10-22T09:00:00+08:00"
    }), encoding="utf-8")
    changed = configure_source(project, {"source": {"url": "https://git.example.test/another/repository.git", "branch": "main"}})
    assert changed["source"]["credentialId"] == ""
    assert changed["cursor"] == ""
    assert changed["lastSuccessAt"] == ""


def test_remote_analysis_creates_mapped_draft_and_advances_cursor_once(project, remote):
    from dev_workbench.impact import analyze, impact_view, save_plan
    configure(project, remote)
    view = analyze(project, remote.cache, delayed=True)
    assert not view["errors"]
    analysis = view["analyses"][0]
    assert analysis["base"] == remote.base and analysis["head"] == remote.head and analysis["delayed"]
    assert analysis["files"] == [{"path": "src/auth.py", "status": "A"}]
    assert "+login = True" in analysis["diffPreview"] and not analysis["diffTruncated"]
    assert analysis["matches"][0]["source"] == "mapping" and analysis["status"] == "complete"
    assert view["cursor"] == remote.head and analysis["unmapped"] == []
    plan = view["plans"][0]
    assert plan["status"] == "draft" and plan["caseIds"] == ["demo_auth_login_01"]
    assert plan["requirementIds"] == ["DEMO-AUTH-001"]
    assert not (project.project_dir / "reports").exists()
    again = analyze(project, remote.cache)
    assert len(again["analyses"]) == len(again["plans"]) == 1
    reviewed = save_plan(project, {"id": plan["id"], "status": "reviewed"}, impact_view(project)["revision"])
    assert reviewed["plans"][0]["reviewedAt"] and reviewed["plans"][0]["status"] == "reviewed"
    assert reviewed["plans"][0]["runIds"] == []
    with pytest.raises(ValueError, match="review it again"):
        save_plan(project, {"id": plan["id"], "notes": "Changed after approval"})
    draft = save_plan(project, {"id": plan["id"], "status": "draft", "notes": "Update coverage"})
    assert draft["plans"][0]["status"] == "draft" and draft["plans"][0]["reviewedAt"] == ""
    assert all(not path.name == "auth.py" for path in remote.cache.rglob("*"))


def test_mapping_edit_reanalyses_the_same_range(project, remote):
    """补录映射后重新分析同一提交范围必须重算（页面验收 F504）。"""
    from dev_workbench.impact import analyze, configure_source
    configure(project, remote)
    first = analyze(project, remote.cache, base=remote.base)
    assert not first["errors"]
    assert len(first["analyses"]) == 1
    assert first["analyses"][0]["mappingFingerprint"]
    # 只补一条映射，仓库与提交范围都没变：旧分析不能继续复用。
    configure_source(project, {"mappings": [
        {"pattern": "src/*", "moduleIds": ["auth"], "requirementIds": ["DEMO-AUTH-001"],
         "caseIds": ["demo_auth_login_01"], "apiIds": []},
        {"pattern": "README", "moduleIds": ["auth"]},
    ]})
    second = analyze(project, remote.cache, base=remote.base)
    assert not second["errors"]
    assert len(second["analyses"]) == 2
    assert second["analyses"][0]["id"] != first["analyses"][0]["id"]
    assert second["analyses"][0]["mappingFingerprint"] != first["analyses"][0]["mappingFingerprint"]
    assert any("影响映射已更新" in item for item in second["warnings"])


def test_plan_version_label_persists_and_changes_require_fresh_review(project, remote):
    from dev_workbench.impact import analyze, impact_view, save_plan
    configure(project, remote)
    plan = analyze(project, remote.cache)["plans"][0]

    saved = save_plan(project, {"id": plan["id"], "version": "  release-2026.10  "})
    assert saved["plans"][0]["version"] == "release-2026.10"
    assert impact_view(project)["plans"][0]["version"] == "release-2026.10"
    reviewed = save_plan(project, {"id": plan["id"], "status": "reviewed"})
    with pytest.raises(ValueError, match="review it again"):
        save_plan(project, {"id": plan["id"], "version": "release-2026.11"})
    assert impact_view(project)["plans"] == reviewed["plans"]

    draft = save_plan(project, {"id": plan["id"], "version": "release-2026.11", "status": "draft"})
    assert draft["plans"][0]["version"] == "release-2026.11"
    assert draft["plans"][0]["status"] == "draft"
    assert draft["plans"][0]["reviewedAt"] == ""


@pytest.mark.parametrize("version", [None, 42, "", "   ", "x" * 201])
def test_invalid_plan_version_preserves_saved_plan(project, remote, version):
    from dev_workbench.impact import analyze, impact_view, save_plan
    configure(project, remote)
    plan = analyze(project, remote.cache)["plans"][0]
    asset = project.project_dir / "test_data/impact.json"
    before = asset.read_bytes()

    with pytest.raises(ValueError, match="version"):
        save_plan(project, {"id": plan["id"], "version": version, "notes": "Must not be saved"})

    assert asset.read_bytes() == before
    assert impact_view(project)["plans"][0] == plan


def test_unmapped_change_waits_for_agent_and_suggestions_preserve_origin(project, remote):
    from dev_workbench.impact import analyze, save_suggestions
    configure(project, remote)
    analyze(project, remote.cache)
    (remote.author / "unmapped.py").write_text("changed = True", encoding="utf-8")
    git(remote.author, "add", ".")
    git(remote.author, "commit", "-m", "Unmapped change")
    git(remote.author, "push", "origin", "main")
    view = analyze(project, remote.cache)
    current = view["analyses"][0]
    assert current["unmapped"] == ["unmapped.py"] and current["status"] == "pending-agent"
    view = save_suggestions(project, current["id"], [{"path": "unmapped.py", "moduleIds": ["auth"], "rationale": "Uses login contract"}])
    assert view["analyses"][0]["suggestions"][0]["source"] == "agent"
    assert view["analyses"][0]["suggestions"][0]["rationale"] == "Uses login contract"
    assert view["analyses"][0]["status"] == "complete" and view["plans"][0]["status"] == "draft"
    assert view["plans"][0]["caseIds"] == ["demo_auth_login_01"]


def test_rewritten_history_records_failure_without_advancing_cursor(project, remote):
    from dev_workbench.impact import analyze
    configure(project, remote)
    previous = analyze(project, remote.cache)
    git(remote.author, "checkout", "--orphan", "rewritten")
    git(remote.author, "commit", "-m", "New unrelated root")
    git(remote.author, "push", "--force", "origin", "HEAD:main")
    failed = analyze(project, remote.cache)
    assert failed["cursor"] == previous["cursor"] and failed["errors"] and failed["lastError"]
    assert failed["lastSuccessAt"] == previous["lastSuccessAt"]
    assert failed["plans"] == previous["plans"]


def test_atomic_persist_failure_leaves_prior_cursor_and_plan(project, remote, monkeypatch):
    from dev_workbench import impact
    configure(project, remote)
    prior = impact.impact_view(project)
    def fail_replace(*_):
        raise OSError("disk full")
    monkeypatch.setattr(impact.os, "replace", fail_replace)
    with pytest.raises(OSError, match="disk full"):
        impact.analyze(project, remote.cache)
    view = impact.impact_view(project)
    assert view["cursor"] == prior["cursor"] and view["plans"] == []


def test_first_root_commit_establishes_baseline_without_misleading_plan(project, remote):
    from dev_workbench.impact import analyze
    git(remote.author, "push", "--force", "origin", f"{remote.base}:main")
    configure(project, remote)
    view = analyze(project, remote.cache)
    assert view["cursor"] == remote.base and view["plans"] == [] and view["warnings"]


def test_host_scan_state_stays_outside_external_assets(project, remote, tmp_path, monkeypatch):
    from dev_workbench.impact import analyze, impact_view
    state_root = tmp_path / "host-state"
    monkeypatch.setenv("TSTWB_STATE_DIR", str(state_root))
    configure(project, remote)
    view = analyze(project, remote.cache)
    external = json.loads((project.project_dir / "test_data/impact.json").read_text(encoding="utf-8"))
    assert external["plans"] and external["analyses"]
    assert "cursor" not in external and "lastError" not in external
    assert impact_view(project)["cursor"] == view["cursor"] == remote.head
    assert any(remote.head in path.read_text(encoding="utf-8") for path in state_root.glob("*.json"))


def test_host_scan_and_cli_share_the_external_asset_writer_lock(project, tmp_path, monkeypatch):
    from dev_workbench import impact

    monkeypatch.setenv("TSTWB_STATE_DIR", str(tmp_path / "host-state"))
    lock_file = project.project_dir / "test_data/impact.json.lock"
    with impact._locked(project):
        assert lock_file.is_file()
        with pytest.raises(ValueError, match="busy"):
            with impact._locked(project):
                pass


def test_scan_recovers_after_abandoned_lock_file(project, remote):
    from dev_workbench.impact import configure_source
    directory = project.project_dir / "test_data"
    directory.mkdir()
    (directory / "impact.json.lock").write_text("abandoned process", encoding="utf-8")
    view = configure_source(project, {"source": {"url": remote.url, "branch": "main"}})
    assert view["source"]["url"] == remote.url


def test_git_credentials_never_reach_arguments_cache_or_error_assets(project, remote, monkeypatch):
    from dev_workbench import impact
    secret = "PAT-very-secret-token-78913"
    configure(project, remote)
    original = impact.subprocess.run
    commands = []
    def record(arguments, **options):
        commands.append(arguments)
        return original(arguments, **options)
    monkeypatch.setattr(impact.subprocess, "run", record)
    view = impact.analyze(project, remote.cache, token=secret, username="git-user")
    assert view["cursor"] == remote.head
    assert secret not in json.dumps(commands)
    assert secret not in (project.project_dir / "test_data/impact.json").read_text(encoding="utf-8")
    assert all(secret.encode() not in path.read_bytes() for path in remote.cache.rglob("*") if path.is_file())


def test_remote_commit_metadata_and_preview_redact_configured_credential(project, remote):
    from dev_workbench.impact import analyze

    secret = "PAT-remote-output-must-not-leak-98132"
    configure(project, remote)
    initial = analyze(project, remote.cache)
    assert not initial["errors"]
    (remote.author / "src/credential.txt").write_text(f"payload={secret}\n", encoding="utf-8")
    git(remote.author, "add", ".")
    git(remote.author, "commit", "-m", f"Refresh {secret}")
    git(remote.author, "push", "origin", "main")

    view = analyze(project, remote.cache, token=secret)

    assert not view["errors"]
    assert secret not in json.dumps(view)
    assert secret not in (project.project_dir / "test_data/impact.json").read_text(encoding="utf-8")


def test_api_mapping_selects_api_cases_and_business_scenarios(project, remote):
    from dev_workbench.automation import save_asset
    from dev_workbench.impact import analyze, configure_source
    save_asset(project, "api", {"id": "api.login", "name": "Login", "method": "POST", "path": "/login", "module": "auth"})
    save_asset(project, "api-case", {"caseId": "demo_api_login_01", "title": "API login", "apiId": "api.login", "module": "auth",
                                     "inputJson": "{}", "assertionsJson": "[]", "reviewed": True})
    save_asset(project, "scenario", {"caseId": "demo_business_login_01", "title": "Business login", "module": "auth", "reviewed": True,
                                     "steps": [{"id": "login", "apiId": "api.login", "inputJson": "{}", "extractsJson": "{}", "assertionsJson": "[]"}]})
    configure_source(project, {"source": {"url": remote.url, "branch": "main"}, "mappings": [{"pattern": "src/*", "apiIds": ["api.login"]}]})
    view = analyze(project, remote.cache)
    assert not view["errors"]
    assert view["plans"][0]["caseIds"] == ["demo_api_login_01", "demo_business_login_01"]


def test_automation_missing_requirement_blocks_misleading_plan(project, remote):
    from dev_workbench.automation import save_asset
    from dev_workbench.impact import analyze
    configure(project, remote)
    save_asset(project, "api", {"id": "api.login", "name": "Login", "method": "POST", "path": "/login"})
    save_asset(project, "api-case", {"caseId": "demo_api_login_01", "title": "API login", "apiId": "api.login", "requirementIds": ["DEMO-MISSING-001"]})
    view = analyze(project, remote.cache)
    assert view["plans"] == [] and view["cursor"] == ""
    assert any("DEMO-MISSING-001" in error for error in view["errors"])


def test_diff_preview_is_bounded_and_never_invokes_repository_textconv(project, remote):
    from dev_workbench.impact import analyze
    configure(project, remote)
    initial = analyze(project, remote.cache)
    (remote.author / "src/auth.py").write_text("a = 1\n" * 30000, encoding="utf-8")
    (remote.author / ".gitattributes").write_text("*.py diff=malicious\n", encoding="utf-8")
    git(remote.author, "add", ".")
    git(remote.author, "commit", "-m", "Large changes")
    git(remote.author, "push", "origin", "main")
    view = analyze(project, remote.cache)
    analysis = view["analyses"][0]
    assert not view["errors"] and analysis["base"] == initial["cursor"]
    assert analysis["diffTruncated"] and len(analysis["diffPreview"].encode("utf-8")) <= 65536


def test_binary_diff_preview_does_not_block_impact_analysis(project, remote):
    from dev_workbench.impact import analyze, configure_source

    configure_source(project, {"source": {"url": remote.url, "branch": "main"},
                              "mappings": [{"pattern": "assets/*", "moduleIds": ["auth"]}]})
    initial = analyze(project, remote.cache)
    assert not initial["errors"]
    (remote.author / "assets").mkdir()
    (remote.author / "assets/image.bin").write_bytes(b"\x00\xff\xfe\x80binary-payload")
    git(remote.author, "add", ".")
    git(remote.author, "commit", "-m", "Add binary asset")
    git(remote.author, "push", "origin", "main")

    view = analyze(project, remote.cache)

    assert not view["errors"]
    assert view["plans"][0]["moduleIds"] == ["auth"]
    assert "Binary files" in view["analyses"][0]["diffPreview"]


def test_analyze_can_target_an_external_delivery_branch(project, remote):
    from dev_workbench.impact import analyze, configure_source

    configure_source(project, {"source": {"url": remote.url, "branch": "main"}, "mappings": []})
    initial = analyze(project, remote.cache)
    assert not initial["errors"]
    git(remote.author, "checkout", "-b", "feature/order-export")
    (remote.author / "order_export.py").write_text("export = True\n", encoding="utf-8")
    git(remote.author, "add", ".")
    git(remote.author, "commit", "-m", "External delivery")
    git(remote.author, "push", "origin", "feature/order-export")

    view = analyze(project, remote.cache, branch_override="feature/order-export")

    assert not view["errors"]
    assert view["analyses"][0]["branch"] == "feature/order-export"
    invalid = analyze(project, remote.cache, branch_override="bad branch")
    assert invalid["errors"]
    assert "分析分支" in invalid["errors"][0]
