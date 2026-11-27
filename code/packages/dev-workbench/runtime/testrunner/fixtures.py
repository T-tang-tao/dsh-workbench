"""托管 pytest 运行的测试引擎 fixture 插件。

`perf` 在函数内惰性导入可选依赖，保证 API 测试在未安装 Locust 时仍可
收集与执行。显式 `--suite perf` 缺依赖时直接失败；`--suite all` 下对相应
用例标记跳过，明确是“未验证”而不是通过。
"""

from __future__ import annotations

import os

import pytest

from .availability import missing_message, perf_status


def _gate(suite: str, message: str) -> None:
    if os.environ.get("TEST_SUITE") == suite:
        pytest.fail(message, pytrace=False)
    pytest.skip(message)


@pytest.hookimpl(hookwrapper=True, tryfirst=True)
def pytest_runtest_makereport(item, call):
    outcome = yield
    report = outcome.get_result()
    setattr(item, "rep_" + report.when, report)


@pytest.fixture
def perf(env, request, recorder):
    status = perf_status()
    if not status.available:
        _gate("perf", missing_message(status))
    from .perf import PerfConfigError, PerfRunner

    try:
        return PerfRunner(env, os.environ.get("TEST_ENV"), recorder=recorder, nodeid=request.node.nodeid)
    except PerfConfigError as exc:
        _gate("perf", f"性能配置不可用：{exc}")
