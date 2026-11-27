"""引擎可用性检测与错误提示。"""

from __future__ import annotations

import pytest


def test_capabilities_shape_and_driver_ids(monkeypatch):
    from testrunner import availability

    rows = {row["id"]: row for row in availability.capabilities()}
    assert set(rows) == {"pytest", "locust"}
    assert rows["pytest"]["suites"] == ["api", "workflow", "all"]
    assert rows["locust"]["suites"] == ["perf"]
    for row in rows.values():
        assert isinstance(row["available"], bool)
        assert row["executable"]


def test_availability_uses_find_spec(monkeypatch):
    from testrunner import availability

    monkeypatch.setattr(availability, "_has", lambda name: name in {"pytest"})
    assert availability.perf_status().available is False
    assert availability.pytest_status().available is True


def test_missing_message_has_install_command():
    from testrunner.availability import EngineStatus, missing_message

    status = EngineStatus("locust", "Locust 性能", False, ("perf",), "python -m pip install locust")
    message = missing_message(status)
    assert "python -m pip install locust" in message
    assert "Locust 性能" in message


@pytest.mark.parametrize("suite,attr", [("perf", "perf_status")])
def test_ensure_suite_rejects_missing_driver(monkeypatch, suite, attr):
    from dev_workbench import engines
    from testrunner import availability

    status = getattr(availability, attr)()
    if status.available:
        pytest.skip(f"{suite} 驱动已安装，无法复现缺失路径")
    with pytest.raises(ValueError, match="引擎不可用"):
        engines.ensure_suite(suite)
