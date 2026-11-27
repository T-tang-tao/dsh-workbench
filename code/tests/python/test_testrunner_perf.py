"""性能参数、统计 CSV 解析与阈值断言。"""

from __future__ import annotations

from pathlib import Path
import os
import sys

import pytest

CSV_HEADER = (
    "Type,Name,Request Count,Failure Count,Median Response Time,Average Response Time,"
    "Min Response Time,Max Response Time,Average Content Size,Requests/s,Failures/s,"
    "50%,66%,75%,80%,90%,95%,98%,99%,99.9%,99.99%,100%"
)


def _stats_csv(path: Path, *, requests: int = 100, failures: int = 1) -> Path:
    row = (
        f"GET,Aggregated,{requests},{failures},50,60,10,200,100,10.0,0.1,"
        "50,60,70,80,90,100,120,130,150,190,200"
    )
    path.write_text(CSV_HEADER + "\n" + row + "\n", encoding="utf-8")
    return path


def test_duration_and_parameter_validation():
    from testrunner.perf.config import PerfConfigError, load_perf_config, validate_params

    config = load_perf_config({"http": {"base_url": "http://x"}, "perf": {"max_users": 10, "max_duration_s": 60}}, "test")
    assert validate_params(users=2, spawn_rate=1, duration="30s", config=config).duration_s == 30
    with pytest.raises(PerfConfigError, match="duration"):
        validate_params(users=2, spawn_rate=1, duration="5m", config=config)
    with pytest.raises(PerfConfigError, match="users"):
        validate_params(users=0, spawn_rate=1, duration=10, config=config)
    default = load_perf_config({"http": {"base_url": "http://x"}}, "test")
    assert validate_params(users=2, spawn_rate=1, duration="5m", config=default).duration_s == 300
    with pytest.raises(PerfConfigError, match="duration"):
        validate_params(users=1, spawn_rate=1, duration="10h", config=default)


def test_perf_prod_gate():
    from testrunner.perf.config import PerfConfigError, load_perf_config

    with pytest.raises(PerfConfigError, match="prod"):
        load_perf_config({"http": {"base_url": "http://x"}}, "prod")
    config = load_perf_config({"http": {"base_url": "http://x"}, "perf": {"allow_prod": True}}, "prod")
    assert config.allow_prod is True


def test_parse_stats_csv(tmp_path):
    from testrunner.perf.runner import _parse_stats

    stats = _parse_stats(_stats_csv(tmp_path / "perf_stats.csv"), 10)
    assert stats.requests == 100
    assert stats.failures == 1
    assert stats.error_rate == pytest.approx(0.01)
    assert stats.rps == pytest.approx(10.0)
    assert stats.p95_ms == pytest.approx(100.0)
    assert stats.p99_ms == pytest.approx(130.0)


def test_parse_stats_rejects_zero_requests(tmp_path):
    from testrunner.perf.runner import PerfError, _parse_stats

    with pytest.raises(PerfError, match="零请求"):
        _parse_stats(_stats_csv(tmp_path / "perf_stats.csv", requests=0, failures=0), 10)


def test_assert_thresholds_pass_and_fail():
    from testrunner.perf.stats import PerfStats, assert_thresholds

    stats = PerfStats(100, 1, 0.01, 10.0, 60.0, 50.0, 10.0, 200.0, 100.0, 130.0, 10)
    assert_thresholds(stats, {"p95_ms": 100, "error_rate": 0.01, "min_rps": 10})
    with pytest.raises(AssertionError, match="error_rate"):
        assert_thresholds(stats, {"error_rate": 0.001})
    with pytest.raises(AssertionError, match="p95_ms"):
        assert_thresholds(stats, {"p95_ms": 90})
    with pytest.raises(ValueError, match="不支持"):
        assert_thresholds(stats, {"p90_ms": 10})
    with pytest.raises(ValueError, match="非空"):
        assert_thresholds(stats, {})


def test_runner_command_and_environment(monkeypatch, tmp_path):
    from testrunner.perf.runner import PerfRunner

    monkeypatch.setenv("TEST_PROJECT_DIR", str(tmp_path))
    runner = PerfRunner({"http": {"base_url": "http://x"}}, "test")
    from testrunner.perf.config import PerfParams

    params = PerfParams(users=2, spawn_rate=1.0, duration_s=10)
    command = runner._command(locustfile=tmp_path / "locustfile.py", params=params, csv_prefix=tmp_path / "perf")
    assert command[:3] == [sys.executable, "-m", "locust"]
    assert "--headless" in command
    assert "-u" in command and command[command.index("-u") + 1] == "2"
    assert "-t" in command and command[command.index("-t") + 1] == "10s"
    assert "--only-summary" in command
    assert "--exit-code-on-error" in command

    environment = runner._environment()
    assert environment["TEST_PROJECT_DIR"] == str(tmp_path)
    runtime = Path(__file__).resolve().parents[2] / "packages/dev-workbench/runtime"
    assert str(runtime) in environment["PYTHONPATH"].split(os.pathsep)


def test_user_ref_and_scenario_file(tmp_path, monkeypatch):
    from testrunner.perf.runner import PerfError, _user_ref

    monkeypatch.setenv("TEST_PROJECT_DIR", str(tmp_path))
    scenario = tmp_path / "scenario.py"
    scenario.write_text("class User: pass\n", encoding="utf-8")
    path, name = _user_ref("scenario.py:User")
    assert path == scenario.resolve() and name == "User"
    with pytest.raises(PerfError, match="path:Class"):
        _user_ref("scenario.py")
