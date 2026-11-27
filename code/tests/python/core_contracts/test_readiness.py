from __future__ import annotations

import importlib.util

import pytest
import responses


def environment():
    return {"http": {"base_url": "http://readiness.test", "probe": {"path": "/ready", "expected_status": 200}}}


def test_readiness_without_probe_is_explicitly_unverified():
    from utils.readiness import check_environment
    report = check_environment(environment(), probe=False)
    assert report["passed"] is True
    assert report["status"] == "unverified"
    assert report["probe_requested"] is False
    assert report["probe_verified"] is False
    assert report["config_fingerprint"]
    assert report["generated_at"]
    assert all({"name", "category", "passed", "detail"} <= check.keys() for check in report["checks"])


@responses.activate
def test_readiness_probe_is_real_evidence_not_file_presence():
    from utils.readiness import check_environment
    responses.add(responses.GET, "http://readiness.test/ready", status=200)
    report = check_environment(environment(), probe=True)
    assert len(responses.calls) == 1
    assert report["passed"] is True
    assert report["status"] == "ready"
    assert report["probe_requested"] is True
    assert report["probe_verified"] is True


@responses.activate
def test_failed_probe_is_environment_service_failure():
    from utils.readiness import check_environment
    responses.add(responses.GET, "http://readiness.test/ready", status=503)
    report = check_environment(environment(), probe=True)
    assert report["passed"] is False
    assert report["status"] == "blocked"
    assert any(not check["passed"] and check["category"] == "service" for check in report["checks"])


@pytest.mark.parametrize("config", [{"http": []}, {"http": {"base_url": ""}}, {"db": "bad"}])
def test_malformed_configuration_is_a_separate_blocker(config):
    from utils.readiness import check_environment
    report = check_environment(config)
    assert report["passed"] is False
    assert report["status"] == "blocked"
    assert any(not check["passed"] and check["category"] == "configuration" for check in report["checks"])


def test_missing_required_variables_are_credential_blockers():
    from utils.readiness import check_environment
    report = check_environment(environment(), missing_variables=("WORKBENCH_MISSING_PASSWORD",))
    assert report["passed"] is False
    assert any(not check["passed"] and check["category"] == "credential" and "WORKBENCH_MISSING_PASSWORD" in str(check) for check in report["checks"])


def test_database_probe_preserves_sanitized_error_detail(monkeypatch):
    from utils.readiness import check_environment
    from testrunner.api import db_client

    class BrokenClient:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def query(self, _sql):
            raise RuntimeError("connection refused for password=secret-value")

    monkeypatch.setattr(db_client.DBClient, "from_env", lambda _env: BrokenClient())
    config = environment()
    config["db"] = {"type": "sqlite", "database": ":memory:"}
    report = check_environment(config, probe=True)
    failure = next(row for row in report["checks"] if row["name"] == "db.connect")
    assert failure["passed"] is False
    assert "RuntimeError: connection refused" in failure["detail"]
    assert "secret-value" not in failure["detail"]


def test_dm_driver_absence_is_not_a_business_failure(monkeypatch):
    from utils.readiness import check_environment
    find_spec = importlib.util.find_spec
    monkeypatch.setattr("utils.readiness.importlib.util.find_spec",
                        lambda name: None if name == "dmPython" else find_spec(name))
    config = environment()
    config["db"] = {"type": "dm", "host": "localhost", "port": 5236, "user": "qa", "password": "fixture-only"}
    report = check_environment(config)
    assert report["passed"] is False
    assert any(not check["passed"] and check["category"] == "driver" and "dmPython" in check["detail"] for check in report["checks"])


def test_environment_file_variables_support_dotenv_and_defaults(tmp_path, monkeypatch):
    from utils.readiness import environment_readiness
    monkeypatch.delenv("READINESS_SECRET", raising=False)
    data = tmp_path / "test_data"
    data.mkdir()
    (data / "env-mock.yaml").write_text(
        "http:\n  base_url: http://readiness.test\n  probe:\n    path: /ready\n    expected_status: 200\n"
        "accounts:\n  qa:\n    password: ${READINESS_SECRET}\n    username: ${READINESS_NAME:-qa}\n", encoding="utf-8"
    )
    blocked = environment_readiness(tmp_path, "mock")
    assert blocked["passed"] is False
    assert any("READINESS_SECRET" in str(check) and not check["passed"] for check in blocked["checks"])
    (data / ".env").write_text("READINESS_SECRET=fixture-only\n", encoding="utf-8")
    resolved = environment_readiness(tmp_path, "mock")
    assert resolved["passed"] is True
    assert resolved["status"] == "unverified"


def test_invalid_environment_yaml_is_structured_configuration_blocker(tmp_path):
    from utils.readiness import environment_readiness
    data = tmp_path / "test_data"
    data.mkdir()
    (data / "env-mock.yaml").write_text("http: [\n", encoding="utf-8")
    report = environment_readiness(tmp_path, "mock")
    assert report["status"] == "blocked"
    assert report["passed"] is False
    assert any(not row["passed"] and row["category"] == "configuration" for row in report["checks"])


def test_ssh_without_username_is_credential_blocker(monkeypatch):
    from utils.readiness import check_environment
    monkeypatch.setattr("utils.readiness.importlib.util.find_spec", lambda name: object())
    config = environment()
    config["ssh"] = {"host": "localhost"}
    report = check_environment(config)
    assert report["status"] == "blocked"
    assert any(not row["passed"] and row["category"] == "credential" and "username" in row["name"] for row in report["checks"])


def test_non_string_database_type_is_configuration_blocker():
    from utils.readiness import check_environment
    config = environment()
    config["db"] = {"type": []}
    report = check_environment(config)
    assert report["status"] == "blocked"
    assert any(not row["passed"] and row["category"] == "configuration" for row in report["checks"])
