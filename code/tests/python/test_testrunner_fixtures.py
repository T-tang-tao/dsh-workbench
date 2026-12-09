"""fixture 插件与引擎缺失时的 fail/skip 语义。"""

from __future__ import annotations

import pytest


def test_fixture_plugin_exposes_engine_fixtures():
    from testrunner import fixtures

    assert hasattr(fixtures, "perf")


def test_gate_fails_explicit_suite_and_skips_all(monkeypatch):
    from testrunner.fixtures import _gate

    monkeypatch.setenv("TEST_SUITE", "perf")
    with pytest.raises(pytest.fail.Exception, match="不可用"):
        _gate("perf", "引擎不可用")
    monkeypatch.setenv("TEST_SUITE", "all")
    with pytest.raises(pytest.skip.Exception, match="不可用"):
        _gate("perf", "引擎不可用")
