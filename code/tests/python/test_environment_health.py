"""环境健康检测契约：投影、required、stale、脱敏与配置错误。"""
from __future__ import annotations

from pathlib import Path

import pytest

from fixture_workspace import build_workspace
from runner.project import resolve_project
import dev_workbench.environment_health as health


@pytest.fixture
def workspace(tmp_path):
    return build_workspace(tmp_path / "workspace")


def context(workspace):
    return resolve_project(workspace=Path(workspace), project="demo")


def test_missing_checks_projects_main_http(workspace):
    checks = health.normalize_checks(
        {"http": {"base_url": "http://127.0.0.1:1", "probe": {"path": "/health", "expected_status": 200}}}
    )
    assert [item["id"] for item in checks] == ["main-http"]
    assert checks[0]["required"] is True
    assert checks[0]["spec"]["url"] == "http://127.0.0.1:1/health"
    assert checks[0]["spec"]["source"] == "legacy"
    assert not checks[0]["configError"]


def test_empty_checks_and_missing_base_url_are_config_errors(workspace):
    missing = health.normalize_checks({"checks": []})
    assert missing[0]["id"] == "main-http"
    assert "http.base_url" in missing[0]["configError"]


def test_explicit_checks_default_required_and_validate_ids(workspace):
    checks = health.normalize_checks({"checks": [
        {"id": "api", "type": "http", "url": "http://example.test/health"},
        {"id": "db", "type": "database", "driver": "mysql", "required": False},
    ]})
    assert [item["required"] for item in checks] == [True, False]

    invalid = health.normalize_checks({"checks": [
        {"id": "dup", "type": "http"},
        {"id": "dup", "type": "ssh"},
        {"id": "bad id", "type": "http"},
        {"id": "kind", "type": "unknown"},
        {"id": "flag", "type": "http", "required": "yes"},
    ]})
    assert "重复" in invalid[1]["configError"]
    assert "id" in invalid[2]["configError"]
    assert "类型" in invalid[3]["configError"]
    assert "required" in invalid[4]["configError"]


def test_required_failure_blocks_optional_does_not(workspace, monkeypatch):
    env = {"variables": {}, "accounts": {}, "checks": [
        {"id": "req", "type": "http", "url": "http://example.test/health"},
        {"id": "opt", "type": "ssh", "host": "h", "username": "u", "required": False},
    ]}
    monkeypatch.setattr(health, "load_env", lambda name, project: env)
    monkeypatch.setattr(health, "environment_fingerprint", lambda context: "rev")
    monkeypatch.setattr(health, "_run_check", lambda item, env, env_name: health._result(
        item["id"], item["name"], item["type"], item["required"],
        "pass" if item["id"] == "req" else "fail", "", "ok"))

    result = health.collect_health(context(workspace), "mock")
    assert result["passed"] is True
    assert result["stale"] is False

    env["checks"][0]["id"] = "req-fail"
    monkeypatch.setattr(health, "_run_check", lambda item, env, env_name: health._result(
        item["id"], item["name"], item["type"], item["required"], "fail", "unreachable", "down"))
    assert health.collect_health(context(workspace), "mock")["passed"] is False


def test_revision_change_marks_stale(workspace, monkeypatch):
    revisions = iter(["before", "after"])
    monkeypatch.setattr(health, "load_env", lambda name, project: {
        "variables": {}, "accounts": {}, "checks": [{"id": "api", "type": "http", "url": "http://example.test"}]})
    monkeypatch.setattr(health, "environment_fingerprint", lambda context: next(revisions))
    monkeypatch.setattr(health, "_run_check", lambda item, env, env_name: health._result(
        item["id"], item["name"], item["type"], item["required"], "pass", "", "ok"))
    result = health.collect_health(context(workspace), "mock")
    assert result["stale"] is True
    assert result["passed"] is False


def test_result_is_redacted_and_evidence_has_no_body(workspace, monkeypatch):
    monkeypatch.setattr(health, "load_env", lambda name, project: {
        "variables": {}, "accounts": {"admin": {"username": "admin", "password": "secret"}},
        "checks": [{"id": "api", "type": "http", "url": "http://example.test"}]})
    monkeypatch.setattr(health, "environment_fingerprint", lambda context: "rev")
    monkeypatch.setattr(health, "_run_check", lambda item, env, env_name: health._result(
        item["id"], item["name"], item["type"], item["required"], "fail",
        "auth_failed", "password=secret", evidence={"response": {"status": 401}}))
    result = health.collect_health(context(workspace), "mock")
    assert "secret" not in str(result)
    assert "password=[REDACTED]" in result["checks"][0]["detail"]
    assert "body" not in result["checks"][0]["evidence"]


def test_invalid_variables_are_config_errors(workspace, monkeypatch):
    monkeypatch.setattr(health, "load_env", lambda name, project: {
        "variables": {"nested": {"deep": {"x": 1}}, "list": [1]}, "accounts": {},
        "checks": [{"id": "api", "type": "http", "url": "http://example.test"}]})
    monkeypatch.setattr(health, "environment_fingerprint", lambda context: "rev")
    monkeypatch.setattr(health, "_run_check", lambda item, env, env_name: health._result(
        item["id"], item["name"], item["type"], item["required"], "pass", "", "ok"))
    result = health.collect_health(context(workspace), "mock")
    assert result["passed"] is False
    assert any("variables" in item for item in result["configErrors"])


def test_load_failure_returns_structured_result(workspace, monkeypatch):
    def fail(name, project):
        raise ValueError("broken yaml")

    monkeypatch.setattr(health, "load_env", fail)
    monkeypatch.setattr(health, "environment_fingerprint", lambda context: "rev")
    result = health.collect_health(context(workspace), "mock")
    assert result["passed"] is False
    assert result["checks"][0]["category"] == "config_invalid"


def test_env_health_dispatch_returns_result(workspace, monkeypatch):
    from dev_workbench.cli import dispatch, parser

    monkeypatch.setattr(health, "collect_health", lambda context, env: {
        "projectId": context.project_id, "env": env, "envRevision": "rev", "checkedAt": "now",
        "durationMs": 1, "stale": False, "passed": True, "configErrors": [], "checks": []})
    args = parser().parse_args(["env-health", "--workspace", str(workspace), "--project", "demo", "--env", "mock"])
    payload, rc = dispatch(args, [])
    assert rc == 0
    assert payload["env"] == "mock"
    assert payload["passed"] is True


def test_initialize_run_records_override_and_revision(tmp_path):
    from runner.artifacts import initialize_run

    manifest = initialize_run(
        tmp_path / "run",
        {"run_id": "r1", "project": "demo", "suite": "api", "env": "mock"},
        environment_override={"reason": "人工排查后放行", "envRevision": "rev", "at": "now"},
        env_revision="rev",
    )
    assert manifest["env_revision"] == "rev"
    assert manifest["environment_override"]["reason"] == "人工排查后放行"


def _spec(tmp_path, override=None):
    from runner.spec import RunSpec

    return RunSpec(
        run_id="r1", project="demo", suite="api", env="mock", level="all", report="json",
        project_dir=tmp_path, test_entry=tmp_path / "tests", output_root=tmp_path / "reports",
        output_dir=tmp_path / "reports" / "r1", core_dir=tmp_path / "core",
        env_revision="rev", environment_override=override,
    )


def test_build_environment_marks_manual_override(tmp_path):
    from runner.service import build_environment

    plain = build_environment(_spec(tmp_path), {})
    assert "TEST_ENV_OVERRIDE" not in plain
    overridden = build_environment(_spec(tmp_path, {"reason": "人工排查后放行"}), {})
    assert overridden["TEST_ENV_OVERRIDE"] == "1"
