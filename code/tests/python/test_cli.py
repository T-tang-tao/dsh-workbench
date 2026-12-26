"""CLI acceptance tests use external assets and real pytest subprocesses."""
from __future__ import annotations

import json
import io
import os
from pathlib import Path
import subprocess
import sys

import pytest
import yaml

RUNTIME = Path(__file__).resolve().parents[2] / "packages/dev-workbench/runtime"
CLI = RUNTIME / "cli.py"


@pytest.fixture
def assets(tmp_path):
    root = tmp_path / "external workspace"
    project = root / "project/demo"
    tests = project / "testcases"
    tests.mkdir(parents=True)
    (project / "test_data").mkdir()
    def dump(path, value):
        path.write_text(yaml.safe_dump(value), encoding="utf-8")
    dump(root / "DEV_WORKSPACE.yaml", {"schema_version": 2, "projects": {"demo": "project/demo"}})
    dump(project / "TEST_PROJECT.yaml", {
        "schema_version": 2, "project": {"id": "demo", "name": "Demo", "prefix": "DEMO"},
        "execution": {"test_entry": "testcases", "default_env": "alpha", "default_suite": "api"},
        "output": {"directory": "reports"}, "private": {"token": "do-not-expose-project-token"},
    })
    dump(project / "test_data/env-alpha.yaml", {"http": {"base_url": "http://alpha.example"}, "token": "alpha-secret"})
    dump(project / "test_data/env-beta.yaml", {"http": {"base_url": "http://beta.example"}})
    (tests / "conftest.py").write_text("from core.conftest import *\n", encoding="utf-8")
    (tests / "test_native.py").write_text('''import os
from pathlib import Path
import pytest

@pytest.mark.api
@pytest.mark.P0
@pytest.mark.parametrize("value", [1, 2])
def test_native(value):
    assert os.environ["TEST_ENV"] in {"alpha", "beta"}
    assert "TEST_EVIL_INHERITED" not in os.environ
    assert value > 0

@pytest.mark.api
@pytest.mark.P1
def test_failure():
    assert not (Path(os.environ["TEST_PROJECT_DIR"]) / "fail.flag").exists()

@pytest.mark.workflow
@pytest.mark.P0
def test_flow():
    pass
''', encoding="utf-8")
    return root, project


def call(assets, operation, *arguments, contaminated=False):
    root, _ = assets
    environment = dict(os.environ)
    environment.update(PYTHONUTF8="1", PYTHONIOENCODING="utf-8")
    if contaminated:
        environment.update(TEST_EVIL_INHERITED="true", TEST_OUTPUT_DIR=str(root / "poison"), TEST_SELECTED_CASE_IDS='["absent"]')
    result = subprocess.run([sys.executable, str(CLI), operation, "--workspace", str(root),
                             "--project", "demo", "--env", "alpha", "--suite", "api", "--level", "all",
                             "--json", *arguments], text=True, encoding="utf-8", capture_output=True, env=environment)
    try:
        parsed = json.loads(result.stdout)
    except ValueError:
        pytest.fail(f"CLI stdout must be one JSON value; rc={result.returncode}: {result.stdout!r}; stderr={result.stderr}")
    return result, parsed


def DEV_WORKSPACE_project_dtos_exclude_raw_secrets(assets):
    result, workspace = call(assets, "workspace")
    assert result.returncode == 0
    assert workspace["configured"] is True
    assert workspace["projects"][0] == {"id": "demo", "name": "Demo", "path": str(assets[1])}
    result, project = call(assets, "project")
    assert project["defaultEnv"] == "alpha"
    assert [{"id": row["id"], "address": row["address"]} for row in project["environments"]] == [{"id": "alpha", "address": "http://alpha.example"}, {"id": "beta", "address": "http://beta.example"}]
    assert "secret" not in json.dumps(project)
    assert "do-not-expose" not in json.dumps(project)


def operation_input(assets, operation, payload=None):
    root, _ = assets
    result = subprocess.run([sys.executable, str(CLI), operation, "--workspace", str(root), "--project", "demo", "--input", "--json"],
                            input=json.dumps(payload or {}), text=True, encoding="utf-8", capture_output=True)
    return result, json.loads(result.stdout)


def test_file_protocol_round_trip_uses_the_shared_runtime(assets, monkeypatch):
    import base64
    import hashlib
    monkeypatch.setenv("TSTWB_STATE_DIR", str(assets[0] / "transfer-state"))
    content = "附件测试".encode("utf-8")
    result, session = operation_input(assets, "upload-begin", {"name": "attachment.txt", "size": len(content), "type": "text/plain", "sha256": hashlib.sha256(content).hexdigest()})
    assert result.returncode == 0, session
    transfer = {"uploadId": session["uploadId"]}
    result, session = operation_input(assets, "upload-chunk", {**transfer, "offset": 0, "data": base64.b64encode(content).decode()})
    assert result.returncode == 0 and session["offset"] == len(content)
    result, view = operation_input(assets, "upload-finish", transfer)
    assert result.returncode == 0 and view["files"][0]["name"] == "attachment.txt"
    version = view["files"][0]["revision"]
    result, chunk = operation_input(assets, "file-chunk", {"name": "attachment.txt", "expectedRevision": version, "offset": 0, "length": 256 * 1024})
    assert result.returncode == 0 and chunk["eof"]
    assert base64.b64decode(chunk["data"]) == content
    result, view = operation_input(assets, "delete-file", {"name": "attachment.txt", "expectedRevision": version})
    assert result.returncode == 0 and not view["files"]


def test_file_protocol_keeps_large_reads_under_the_cli_capture_limit(assets, monkeypatch):
    import base64
    import hashlib
    monkeypatch.setenv("TSTWB_STATE_DIR", str(assets[0] / "large-transfer-state"))
    content = bytes(range(256)) * 12288
    size = 2 * 1024 * 1024
    result, session = operation_input(assets, "upload-begin", {"name": "large.bin", "size": len(content), "type": "application/octet-stream", "sha256": hashlib.sha256(content).hexdigest()})
    assert result.returncode == 0, session
    transfer = {"uploadId": session["uploadId"]}
    for offset in range(0, len(content), size):
        piece = content[offset:offset + size]
        result, session = operation_input(assets, "upload-chunk", {**transfer, "offset": offset, "data": base64.b64encode(piece).decode()})
        assert result.returncode == 0, session
    result, view = operation_input(assets, "upload-finish", transfer)
    assert result.returncode == 0, view
    version = view["files"][0]["revision"]
    result, chunk = operation_input(assets, "file-chunk", {"name": "large.bin", "expectedRevision": version, "offset": 0})
    assert result.returncode == 0 and not chunk["eof"] and chunk["nextOffset"] == size
    assert len(base64.b64decode(chunk["data"])) == size
    result, chunk = operation_input(assets, "file-chunk", {"name": "large.bin", "expectedRevision": version, "offset": size})
    assert result.returncode == 0 and chunk["eof"]
    assert len(base64.b64decode(chunk["data"])) == len(content) - size


def test_malformed_environment_remains_listed_and_editor_reads_plain_unexpanded_yaml(assets):
    raw = "http:\n  base_url: http://${SERVICE_HOST}:8000\ntoken: editor-secret\ncustom:\n  keep: 7\n"
    path = assets[1] / "test_data/env-beta.yaml"
    path.write_bytes(raw.encode("utf-8"))
    result, document = operation_input(assets, "environment-document", {"id": "beta"})
    assert result.returncode == 0 and document["raw"] == raw
    data = json.loads(document["dataJson"])
    assert data["token"] == "editor-secret"
    assert "${SERVICE_HOST}" in data["http"]["base_url"]
    result, view = operation_input(assets, "environment-operation", {"operation": "save", "id": "beta", "raw": raw + "new: true\n", "expectedRevision": document["revision"]})
    assert result.returncode == 0, view
    assert "custom" in path.read_text(encoding="utf-8")
    path.write_text("http: [broken", encoding="utf-8")
    result, project = call(assets, "project")
    assert result.returncode == 0
    assert next(row for row in project["environments"] if row["id"] == "beta")["error"]


def test_rerun_refuses_deleted_original_environment_even_when_another_is_available(assets):
    (assets[1] / "fail.flag").write_text("fail", encoding="utf-8")
    result, run = call(assets, "run", "--run-id", "before-env-removal")
    assert result.returncode != 0 and run["archiveComplete"]
    (assets[1] / "test_data/env-alpha.yaml").unlink()
    result, rerun = call(assets, "run", "--env", "beta", "--run-id", "after-env-removal", "--rerun-failed", "before-env-removal")
    assert result.returncode != 0 and not rerun["effectivePass"]
    assert "original environment" in str(rerun["errors"])
    assert not (assets[1] / "reports/after-env-removal").exists()


def test_analyze_rejects_credential_bound_to_another_repository_before_fetch(assets, monkeypatch):
    from dev_workbench import cli, credentials, impact
    root, project = assets
    source = {"url": "https://git.example.test/team/new.git", "branch": "main", "scheduleEnabled": False,
              "scheduleTime": "09:00", "credentialId": credentials.credential_id(root, "demo", "https://git.example.test/team/old.git")}
    (project / "test_data/impact.json").write_text(json.dumps({"source": source}), encoding="utf-8")
    def reject_fetch(*args, **kwargs):
        pytest.fail("A credential bound to another repository must be rejected before Git fetch")
    monkeypatch.setattr(impact, "analyze", reject_fetch)
    monkeypatch.setattr(sys, "stdin", io.StringIO("{}"))
    args = cli.parser().parse_args(["analyze-changes", "--workspace", str(root), "--project", "demo", "--input"])
    with pytest.raises(ValueError, match="remote repository"):
        cli.dispatch(args, [])


@pytest.mark.parametrize("requested_remote", ["https://git.example.test/team/previous.git", ""])
def test_credential_write_rejects_repository_changed_since_ui_loaded(assets, monkeypatch, requested_remote):
    from dev_workbench import cli, credentials
    root, project = assets
    configured_remote = "https://git.example.test/team/current.git"
    (project / "test_data/impact.json").write_text(json.dumps({"source": {"url": configured_remote}}), encoding="utf-8")
    def unexpected_write(*args, **kwargs):
        pytest.fail("A stale UI request must not write a credential for the previous repository")
    monkeypatch.setattr(credentials, "store_credential", unexpected_write)
    monkeypatch.setattr(sys, "stdin", io.StringIO(json.dumps({
        "remoteUrl": requested_remote, "username": "engineer", "token": "secret-value",
    })))
    args = cli.parser().parse_args(["credential-set", "--workspace", str(root), "--project", "demo", "--input"])
    with pytest.raises(ValueError):
        cli.dispatch(args, [])


def test_credential_write_binds_normalized_current_remote_and_returns_no_secret(assets, monkeypatch):
    from dev_workbench import cli, credentials
    root, project = assets
    remote = "https://git.example.test/team/current.git"
    (project / "test_data/impact.json").write_text(json.dumps({"source": {"url": remote}}), encoding="utf-8")
    class Vault:
        def __init__(self):
            self.values = {}
        def write(self, key, value):
            self.values[key] = value
        def read(self, key):
            return self.values.get(key)
    vault = Vault()
    monkeypatch.setattr(credentials, "_backend", lambda: vault)
    monkeypatch.setattr(sys, "stdin", io.StringIO(json.dumps({
        "remoteUrl": "https://GIT.EXAMPLE.TEST:443/team/current.git/", "username": "engineer", "token": "secret-value",
    })))
    args = cli.parser().parse_args(["credential-set", "--workspace", str(root), "--project", "demo", "--input"])
    result, status = cli.dispatch(args, [])
    assert status == 0 and result["configured"] is True
    assert result["credentialId"] == credentials.credential_id(root, "demo", remote)
    assert "secret-value" not in json.dumps(result)
    assert credentials.read_credential(root, "demo", remote) == {"username": "engineer", "token": "secret-value"}


def test_module_entry_is_equivalent_to_file_entry(assets):
    process = subprocess.run([sys.executable, "-m", "dev_workbench", "workspace", "--workspace", str(assets[0]), "--json"],
                             cwd=RUNTIME, text=True, encoding="utf-8", capture_output=True)
    assert process.returncode == 0, process.stderr
    assert json.loads(process.stdout)["projects"][0]["id"] == "demo"


def test_collect_real_parameterized_items_filters_and_never_archives(assets):
    result, collection = call(assets, "collect", "--level", "P0", contaminated=True)
    assert result.returncode == 0, result.stderr
    assert len(collection["items"]) == 2
    assert {item["nodeid"].split("::")[-1] for item in collection["items"]} == {"test_native[1]", "test_native[2]"}
    assert all(item["caseId"] == "" and item["priority"] == "P0" for item in collection["items"])
    assert not (assets[1] / "reports").exists()
    assert not (assets[0] / "poison").exists()
    assert not list(assets[1].rglob("result.json"))


def test_selected_native_nodeid_runs_once_and_records_actual_cli(assets):
    _, collected = call(assets, "collect")
    nodeid = next(item["nodeid"] for item in collected["items"] if item["nodeid"].endswith("test_native[2]"))
    process, result = call(assets, "run", "--run-id", "selected-native", "--nodeid", nodeid, contaminated=True)
    assert process.returncode == 0, process.stderr
    assert result["archiveComplete"] and result["effectivePass"]
    evidence = json.loads((Path(result["outputDir"]) / "result.json").read_text(encoding="utf-8"))
    assert evidence["summary"]["executed"] == 1
    assert evidence["cases"][0]["nodeid"].endswith("test_native[2]")
    metadata = json.loads((Path(result["outputDir"]) / "metadata.json").read_text(encoding="utf-8"))
    assert metadata["argv"][-2:] == ["--nodeid", nodeid]
    manifest = json.loads((Path(result["outputDir"]) / "run-manifest.json").read_text(encoding="utf-8"))
    assert result["projectId"] == manifest["identity"]["project"] == "demo"
    assert result["env"] == manifest["identity"]["env"] == "alpha"
    assert result["runId"] == manifest["identity"]["run_id"] == "selected-native"
    assert result["envRevision"] == manifest["env_revision"] == metadata["envRevision"]
    assert len(result["envRevision"]) == 64
    assert not list(assets[0].rglob("run.yaml"))


def test_all_explicit_selection_targets_must_match(assets):
    process, result = call(assets, "run", "--run-id", "missing-selection", "--nodeid", "test_native.py::test_native[1]", "--case", "not_real")
    assert process.returncode != 0
    assert not result["effectivePass"]
    assert result["errors"]


def test_keyword_empty_selection_fails_and_preserves_evidence(assets):
    process, result = call(assets, "run", "--run-id", "zero-tests", "--keyword", "no_match_at_all")
    assert process.returncode != 0
    assert result["effectivePass"] is False


def test_history_validates_evidence_and_artifact_boundaries(assets):
    process, result = call(assets, "run", "--run-id", "history-one", "--keyword", "test_native")
    assert process.returncode == 0, process.stderr
    _, history = call(assets, "history")
    assert history[0]["runId"] == "history-one" and history[0]["archiveComplete"]
    _, artifact = call(assets, "artifact", "--run-id", "history-one", "--name", "result.json")
    assert json.loads(artifact["content"])["run_id"] == "history-one"
    assert artifact["run"]["archiveComplete"] and artifact["run"]["effectivePass"]
    original_result = artifact["content"]
    bad, _ = call(assets, "artifact", "--run-id", "history-one", "--name", "../../TEST_PROJECT.yaml")
    assert bad.returncode != 0
    (Path(result["outputDir"]) / "result.json").write_text("{}", encoding="utf-8")
    _, history = call(assets, "history")
    assert not history[0]["archiveComplete"] and not history[0]["effectivePass"]
    _, artifact = call(assets, "artifact", "--run-id", "history-one", "--name", "result.json")
    assert not artifact["run"]["archiveComplete"] and not artifact["run"]["effectivePass"]
    assert artifact["run"]["errors"]
    (Path(result["outputDir"]) / "result.json").write_text(original_result, encoding="utf-8")
    manifest_path = Path(result["outputDir"]) / "run-manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["identity"] = []
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
    process, artifact = call(assets, "artifact", "--run-id", "history-one", "--name", "result.json")
    assert process.returncode == 0, process.stderr
    assert artifact["content"] == original_result
    assert artifact["run"]["runId"] == "history-one"
    assert not artifact["run"]["archiveComplete"] and not artifact["run"]["effectivePass"]
    assert any("manifest identity" in error for error in artifact["run"]["errors"])


def test_run_records_plan_source_and_history_replays_it(assets):
    process, result = call(assets, "run", "--run-id", "plan-bound", "--keyword", "test_native", "--plan-id", "PLAN-1")
    assert process.returncode == 0, process.stderr
    assert result["planId"] == "PLAN-1"
    manifest = json.loads((Path(result["outputDir"]) / "run-manifest.json").read_text(encoding="utf-8"))
    assert manifest["plan_id"] == "PLAN-1"
    assert manifest["identity"]["run_id"] == "plan-bound"
    _, history = call(assets, "history")
    row = next(item for item in history if item["runId"] == "plan-bound")
    assert row["planId"] == "PLAN-1"


def test_failure_rerun_uses_exact_historical_nodeid_and_refuses_overwrite(assets):
    (assets[1] / "fail.flag").touch()
    process, first = call(assets, "run", "--run-id", "failed-first", "--keyword", "test_failure")
    assert process.returncode == 1, process.stderr
    assert first["archiveComplete"] and not first["effectivePass"]
    (assets[1] / "fail.flag").unlink()
    process, rerun = call(assets, "run", "--run-id", "retry-only", "--rerun-failed", "failed-first")
    assert process.returncode == 0, process.stderr
    evidence = json.loads((Path(rerun["outputDir"]) / "result.json").read_text(encoding="utf-8"))
    assert evidence["summary"]["executed"] == 1
    process, _ = call(assets, "run", "--run-id", "retry-only")
    assert process.returncode != 0


def test_environment_is_explicit_and_collect_errors_are_structured(assets):
    process, result = call(assets, "collect", "--env", "absent")
    assert process.returncode != 0 and result["errors"]
    process, result = call(assets, "run", "--run-id", "beta-run", "--env", "beta", "--keyword", "test_native")
    assert process.returncode == 0, process.stderr
    evidence = json.loads((Path(result["outputDir"]) / "result.json").read_text(encoding="utf-8"))
    assert evidence["env"] == "beta"


def add_asset_cases(assets):
    source = '''import pytest

CASES = [
    {"case_id": "demo_auth_login_01", "title": "Exact first", "module": "auth", "type": "api", "priority": "P0", "steps": []},
    {"case_id": "demo_auth_login_010", "title": "Similar ID", "type": "api", "priority": "P0", "steps": []},
]

@pytest.mark.parametrize("case", CASES, ids=[case["case_id"] for case in CASES])
def test_asset(case):
    assert case["case_id"].startswith("demo_")
'''
    (assets[1] / "testcases/test_assets.py").write_text(source, encoding="utf-8")


def test_canonical_case_selection_is_exact_and_unions_with_nodeid(assets):
    add_asset_cases(assets)
    process, result = call(assets, "run", "--run-id", "exact-case", "--case", "demo_auth_login_01")
    assert process.returncode == 0, process.stderr
    evidence = json.loads((Path(result["outputDir"]) / "result.json").read_text(encoding="utf-8"))
    assert [case["case_id"] for case in evidence["cases"]] == ["demo_auth_login_01"]
    process, result = call(assets, "run", "--run-id", "union-case", "--case", "demo_auth_login_01", "--nodeid", "test_native.py::test_native[2]")
    assert process.returncode == 0, process.stderr
    evidence = json.loads((Path(result["outputDir"]) / "result.json").read_text(encoding="utf-8"))
    assert evidence["summary"]["executed"] == 2


def test_collection_includes_explicit_and_native_modules(assets):
    add_asset_cases(assets)
    module = assets[1] / "testcases/accounts"
    module.mkdir()
    (module / "test_account.py").write_text("def test_account():\n    pass\n", encoding="utf-8")
    process, result = call(assets, "collect")
    assert process.returncode == 0, process.stderr
    case = next(item for item in result["items"] if item["caseId"] == "demo_auth_login_01")
    native = next(item for item in result["items"] if item["title"] == "test_account")
    assert case["module"] == "auth"
    assert native["module"] == "accounts"


def test_every_selected_case_must_survive_keyword_filter(assets):
    add_asset_cases(assets)
    process, result = call(assets, "run", "--run-id", "filtered-case", "--case", "demo_auth_login_01", "--keyword", "test_native")
    assert process.returncode != 0
    assert not result["effectivePass"]


def test_failed_rerun_finds_custom_output_and_rejects_corruption(assets):
    (assets[1] / "fail.flag").touch()
    process, result = call(assets, "run", "--run-id", "custom-fail", "--output", "reports/nested/custom", "--keyword", "test_failure")
    assert process.returncode == 1, process.stderr
    (assets[1] / "fail.flag").unlink()
    process, rerun = call(assets, "run", "--run-id", "custom-retry", "--rerun-failed", "custom-fail")
    assert process.returncode == 0, process.stderr
    (Path(result["outputDir"]) / "env-check.json").write_text("{}", encoding="utf-8")
    process, rerun = call(assets, "run", "--run-id", "corrupt-retry", "--rerun-failed", "custom-fail")
    assert process.returncode != 0 and not rerun["effectivePass"]


def test_native_collection_digest_tracks_fixture_and_helper_changes(assets):
    _, first = call(assets, "collect", "--keyword", "test_native")
    (assets[1] / "testcases/helper.py").write_text("VALUE = 1\n", encoding="utf-8")
    _, second = call(assets, "collect", "--keyword", "test_native")
    assert first["items"][0]["digest"] != second["items"][0]["digest"]


def test_import_error_collection_has_diagnostics_and_no_results(assets):
    (assets[1] / "testcases/test_broken.py").write_text("import a_module_that_does_not_exist\n", encoding="utf-8")
    process, result = call(assets, "collect")
    assert process.returncode != 0 and result["errors"]
    assert not (assets[1] / "reports").exists()


def test_collection_uses_project_fixture_boundary(assets):
    (assets[0] / "conftest.py").write_text("raise RuntimeError('unrelated parent conftest must not load')\n", encoding="utf-8")
    process, result = call(assets, "collect")
    assert process.returncode == 0, process.stderr
    assert len(result["items"]) == 3


def test_collection_evaluates_pytest_skip_markers_without_running_tests(assets):
    (assets[1] / "testcases/test_skips.py").write_text('''import sys
import pytest

@pytest.mark.skipif(True, reason="literal")
def test_literal():
    raise AssertionError("collection must not execute")

@pytest.mark.skipif(condition=True, reason="keyword")
def test_keyword():
    raise AssertionError("collection must not execute")

@pytest.mark.skipif("sys.platform == sys.platform", reason="string")
def test_string():
    raise AssertionError("collection must not execute")

@pytest.mark.skipif(False, reason="false first")
@pytest.mark.skipif(True, reason="true inherited")
def test_multiple():
    raise AssertionError("collection must not execute")

@pytest.mark.skipif(False, reason="never")
def test_not_skipped():
    pass
''', encoding="utf-8")
    process, result = call(assets, "collect", "--keyword", "test_skips")
    assert process.returncode == 0, process.stderr
    cases = {item["title"]: item for item in result["items"]}
    assert {name for name, item in cases.items() if item["skipped"]} == {"test_literal", "test_keyword", "test_string", "test_multiple"}
    assert cases["test_keyword"]["skipReason"] == "keyword"
    assert cases["test_string"]["skipReason"] == "string"
    assert cases["test_multiple"]["skipReason"] == "true inherited"
    assert not (assets[1] / "reports").exists()


def test_legacy_runner_entry_delegates_to_parameterized_cli(assets):
    root, _ = assets
    result = subprocess.run([sys.executable, str(RUNTIME / "core/runner/run.py"), "--workspace", str(root),
                             "--project", "demo", "--env", "alpha", "--suite", "api", "--level", "P0",
                             "--run-id", "legacy-parameter-entry", "--keyword", "test_native", "--json"],
                            text=True, encoding="utf-8", capture_output=True)
    assert result.returncode == 0, result.stderr
    payload = json.loads(result.stdout)
    assert payload["archiveComplete"] and payload["effectivePass"]


@pytest.mark.parametrize("report", ["html", "allure"])
def test_additional_reports_keep_verified_json_evidence(assets, report):
    process, result = call(assets, "run", "--run-id", f"report-{report}", "--report", report, "--keyword", "test_native")
    assert process.returncode == 0, process.stderr
    directory = Path(result["outputDir"])
    assert result["archiveComplete"] and result["effectivePass"]
    assert (directory / "result.json").is_file()
    assert (directory / "report.html").is_file() if report == "html" else list((directory / "allure-report").glob("*-result.json"))


@pytest.mark.parametrize(("report", "module", "package"), [("html", "pytest_html", "pytest-html"), ("allure", "allure_pytest", "allure-pytest")])
def test_unavailable_report_dependency_fails_explicitly_before_archiving(assets, monkeypatch, report, module, package):
    import importlib.util
    from runner.project import resolve_project
    from dev_workbench.cli import configuration, parser
    existing = importlib.util.find_spec
    monkeypatch.setattr(importlib.util, "find_spec", lambda name: None if name == module else existing(name))
    args = parser().parse_args(["run", "--workspace", str(assets[0]), "--project", "demo", "--report", report])
    context = resolve_project(project="demo", workspace=assets[0])
    with pytest.raises(ValueError, match=package):
        configuration(args, context)
    assert not (assets[1] / "reports").exists()


@pytest.mark.parametrize("operation", [
    "product-doc-review", "product-doc-commit", "push-branch",
    "create-pr", "pr-merge", "sync-baseline",
])
def test_legacy_project_mutation_requires_project_lease(assets, monkeypatch, operation):
    from dev_workbench import cli
    from dev_workbench.projects import project_lease
    from workbench.io import WriteError

    root, project = assets
    calls = []

    def effect(args, argv, workspace, payload, context):
        # No Git or document mutation is executed: observe the real dispatch boundary.
        calls.append((args.operation, context.project_dir))
        with pytest.raises(ValueError, match="busy"):
            with project_lease(root, "demo"):
                pytest.fail("Project mutation reached its effect without a held lease")
        return {"ok": True}, 0

    monkeypatch.setattr(cli, "dispatch_project", effect)
    monkeypatch.setattr(cli, "WRITE_LEASE_SECONDS", 0)
    args = cli.parser().parse_args([operation, "--workspace", str(root), "--project", "demo"])
    with project_lease(root, "demo"):
        with pytest.raises(WriteError) as exc:
            cli.dispatch(args, [])
        assert exc.value.code == "LOCKED"
        assert calls == []
    assert cli.dispatch(args, []) == ({"ok": True}, 0)
    assert calls == [(operation, project.resolve())]


@pytest.mark.parametrize("operation", ["product-docs-baseline", "pr-status"])
def test_legacy_project_read_remains_available_while_project_lease_held(assets, monkeypatch, operation):
    from dev_workbench import cli
    from dev_workbench.projects import project_lease

    root, project = assets
    calls = []
    def read(args, argv, workspace, payload, context):
        calls.append((args.operation, context.project_dir))
        return {"ok": True}, 0

    monkeypatch.setattr(cli, "dispatch_project", read)
    monkeypatch.setattr(cli, "WRITE_LEASE_SECONDS", 0)
    args = cli.parser().parse_args([operation, "--workspace", str(root), "--project", "demo"])
    with project_lease(root, "demo"):
        assert cli.dispatch(args, []) == ({"ok": True}, 0)
    assert calls == [(operation, project.resolve())]


@pytest.mark.parametrize("operation", [
    "product-doc-review", "product-doc-commit", "push-branch",
    "create-pr", "pr-merge", "sync-baseline",
])
def test_legacy_project_lock_failure_keeps_flat_remote_result(assets, monkeypatch, capsys, operation):
    from dev_workbench import cli
    from dev_workbench.projects import project_lease

    root, _ = assets
    def unexpected_effect(*args):
        pytest.fail("Locked project must never reach an effect handler")

    monkeypatch.setattr(cli, "dispatch_project", unexpected_effect)
    monkeypatch.setattr(cli, "WRITE_LEASE_SECONDS", 0)
    with project_lease(root, "demo"):
        assert cli.main([operation, "--workspace", str(root), "--project", "demo", "--json"]) == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload["ok"] is False
    assert payload["errorCode"] == "LOCKED"
    assert payload["errorMessage"]
    assert "error" not in payload


def test_legacy_project_document_review_respects_cross_process_lease(assets):
    from dev_workbench.projects import project_lease

    root, _ = assets
    # Empty synthetic request cannot write a document, even if the lease gate regresses.
    with project_lease(root, "demo"):
        locked, payload = operation_input(assets, "product-doc-review", {})
        assert locked.returncode == 0
        assert payload["ok"] is False and payload["errorCode"] == "LOCKED"
    available, payload = operation_input(assets, "product-doc-review", {})
    assert available.returncode == 0
    assert payload["ok"] is False and payload["errorCode"] == "MODULE_REQUIRED"


@pytest.mark.parametrize("action", ["init", "set-remote"])
def test_project_git_topology_mutations_respect_cross_process_lease(assets, action):
    from dev_workbench.projects import project_lease
    from runner.project import resolve_project

    root, _ = assets
    project_root = resolve_project(workspace=root, project="demo").project_root
    request = {"action": action, "target": "root", "remoteUrl": "https://example.test/org/repo.git"}
    with project_lease(root, "demo"):
        rc, status = operation_input(assets, "project-git", {"action": "status"})
        assert rc.returncode == 0 and status["root"]["isRepository"] is False
        locked, error = operation_input(assets, "project-git", request)
        assert locked.returncode != 0
        assert "busy" in str(error["errors"])
        assert not (project_root / ".git").exists()
    result, state = operation_input(assets, "project-git", request)
    assert result.returncode == 0 and state["root"]["isRepository"] is True
    assert (project_root / ".git").exists()
    if action == "set-remote":
        assert state["root"]["remote"] == request["remoteUrl"]
