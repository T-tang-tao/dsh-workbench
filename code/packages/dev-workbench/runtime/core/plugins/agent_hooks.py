"""Agent 结果收集插件。

在 pytest 生命周期中收集每个用例的步骤/断言/状态，会话结束时写出 result.json
（以及 env-check.json）。三框架的 Agent 都消费这个稳定产物。
"""
from __future__ import annotations

import os
import time

import pytest

from utils.result_builder import RunResult, classify_failure
from utils.case_schema import canonical_case_id, case_digest, execution_digest, resolve_auth_mode, validate_case
from pathlib import Path
from utils.logger import ConsoleHandler, get_logger, set_case_id

log = get_logger()


def _mark_executed(rr):
    if rr.meta.get("execution_recorded"):
        return
    rr.meta["execution_recorded"] = True
    output = os.environ.get("TEST_OUTPUT_DIR")
    if output and (Path(output) / "run-manifest.json").exists():
        from runner.artifacts import update_run_state
        update_run_state(output, "executed")


def _asset(item):
    callspec = getattr(item, "callspec", None)
    if callspec:
        value = callspec.params.get("business_case", callspec.params.get("case"))
        if isinstance(value, dict):
            return value
    return None


@pytest.hookimpl(hookwrapper=True, tryfirst=True)
def pytest_runtest_protocol(item, nextitem):
    rec = RunResult.instance().recorder(item.nodeid, name=item.name)
    set_case_id(rec.case_id)
    started = time.perf_counter()
    log.info("[用例开始] %s · %s (%s)", rec.case_id, rec.name, rec.priority)
    log.debug("用例实现: %s", item.nodeid)
    try:
        yield
    finally:
        set_case_id(rec.case_id)
        log.log(40 if rec.status in {"error", "fail"} else 20,
                "[用例结束] %s | status=%s executed=%s elapsed=%.3fs%s",
                rec.name, rec.status, rec.executed, time.perf_counter() - started,
                f" | reason={rec.error}" if rec.error else "")
        set_case_id("-")


@pytest.hookimpl(tryfirst=True)
def pytest_runtest_setup(item):
    case = _asset(item)
    if case is not None:
        from security.policy import enforce_case_policy
        enforce_case_policy(case, os.environ.get("TEST_ENV", "test"))


@pytest.hookimpl(tryfirst=True)
def pytest_collection_modifyitems(config, items):
    # Validate before filters and skips can conceal malformed business assets.
    for item in items:
        case = _asset(item)
        if case is not None:
            try:
                root = os.environ.get("TEST_PROJECT_DIR")
                validate_case(case, project_dir=Path(root) if root else None)
            except (ValueError, TypeError) as exc:
                raise pytest.UsageError(f"{item.nodeid}: {exc}") from exc


def pytest_collection_finish(session):
    # A business case can produce several parameterized execution instances.
    # pytest's nodeid identifies each instance and must remain unique in evidence.
    seen_nodeids = set()
    for ordinal, item in enumerate(session.items):
        if item.nodeid in seen_nodeids:
            raise pytest.UsageError(f"duplicate pytest nodeid at selected item {ordinal}")
        seen_nodeids.add(item.nodeid)
    if session.config.option.collectonly:
        return
    rr = RunResult.instance()
    for item in session.items:
        case = _asset(item)
        rec = rr.recorder(item.nodeid, name=item.name)
        if case is not None:
            rec.case_id = canonical_case_id(case["case_id"])
            rec.name = case.get("title", case.get("name", item.name))
            rec.priority = str(case.get("priority", "P2")).upper()
            rec.identity_source = "canonical"
            root = os.environ.get("TEST_PROJECT_DIR")
            rec.case_digest = case_digest(case, project_dir=Path(root) if root else None)
            rec.instance_digest = execution_digest(rec.case_digest, item.nodeid)
            rec.link(case.get("requirement_ids"), case.get("acceptance_criteria"))
            rec.set_auth_mode(resolve_auth_mode(case))
            # 未评审/已停用的用例在收集阶段被 skip；标记范围外，让门禁与
            # 摘要能把它和「范围内漏跑」区分开（见 result_builder.build）。
            rec.out_of_scope = bool(case.get("out_of_scope"))
        else:
            rec.priority = next((level for level in ("P0", "P1", "P2") if item.get_closest_marker(level)), "P2")


def pytest_configure(config):
    if config.option.collectonly:
        return
    get_logger()
    if config.getini("log_cli"):
        # pytest owns live output so progress lines and fixture capture stay coherent.
        log.propagate = True
        for handler in list(log.handlers):
            if isinstance(handler, ConsoleHandler):
                log.removeHandler(handler)
                handler.close()
    log.info("[运行初始化] suite=%s env=%s level=%s | log=%s",
             os.environ.get("TEST_SUITE", "api"), os.environ.get("TEST_ENV", "test"),
             os.environ.get("TEST_LEVEL", "all"),
             str(Path(os.environ["TEST_OUTPUT_DIR"]) / "run.log") if os.environ.get("TEST_OUTPUT_DIR") else "console")
    RunResult.reset()
    rr = RunResult.instance()
    rr.start(
        run_id=os.environ.get("TEST_RUN_ID"),
        project=os.environ.get("TEST_PROJECT"),
        suite=os.environ.get("TEST_SUITE", "api"),
        env=os.environ.get("TEST_ENV", "test"),
        level=os.environ.get("TEST_LEVEL", "all"),
        start=time.strftime("%Y-%m-%d %H:%M:%S"),
        attempt=int(os.environ.get("TEST_ATTEMPT", "1")),
        state="running",
    )
    if not hasattr(config.option, "report"):
        config.addinivalue_line("markers", "report: 报告类型")


@pytest.hookimpl(hookwrapper=True, tryfirst=True)
def pytest_runtest_makereport(item, call):
    """Map the finalized pytest report without hiding fixture/root-cause errors."""
    outcome = yield
    report = outcome.get_result()
    rr = RunResult.instance()
    rec = rr.recorder(item.nodeid, name=item.name)
    exc_type = call.excinfo.typename if call.excinfo is not None else None
    if report.when == "call":
        rec.executed = True
        _mark_executed(rr)
        duration = getattr(report, "duration", None)
        if duration is None:
            duration = getattr(call, "duration", None)
        if duration is not None:
            rec.duration = round(float(duration), 6)

    if report.when == "setup":
        if report.failed:
            rec.status = "error"
            # 只取异常消息，不写 ExceptionInfo 的 repr（形如 <ExceptionInfo RuntimeError('...') tblen=32>）。
            rec.error = (str(call.excinfo.value) if call.excinfo else str(report.longrepr))[:300]
        elif report.skipped:
            rec.status = "skipped"
            rec.failure_class = ""
            rec.error = str(call.excinfo.value)[:300] if call.excinfo else "skipped"
    elif report.when == "teardown":
        rec.finalized = True
        if report.failed:
            rec.status = "error"
            rec.error = str(call.excinfo.value)[:300] if call.excinfo else str(report.longrepr)[:300]
        elif report.skipped and rec.status not in ("fail", "error"):
            rec.status = "skipped"
            rec.failure_class = ""
            rec.error = str(call.excinfo.value)[:300] if call.excinfo else "skipped"
    elif report.when == "call":
        if report.skipped:
            rec.status = "skipped"
            rec.failure_class = ""
            rec.error = str(call.excinfo.value)[:300] if call.excinfo else "skipped"
        elif report.failed:
            if call.excinfo is None:
                rec.status = "fail"
                rec.error = str(report.longrepr)[:300]
            elif rec.status != "error":
                # executor 已记录的 error 是根因；薄壳 assert 不能把网络/脚本错误降级。
                rec.status = "fail" if exc_type in ("AssertionError", "assertion-check") else "error"
                rec.error = str(call.excinfo.value)[:300]

    if rec.status in ("fail", "error"):
        rec.failure_class = classify_failure(
            status=rec.status,
            error=rec.error,
            exc_type=exc_type,
            env_check=rr.env_check,
            assert_results=rec.assert_results,
        )


def pytest_sessionfinish(session, exitstatus):
    if session.config.option.collectonly:
        return
    rr = RunResult.instance()
    # Preserve the lifecycle outcome instead of always reporting "completed".
    if exitstatus == 0:
        rr.meta["state"] = "completed"
    elif exitstatus == 2:
        rr.meta["state"] = "cancelled"
    else:
        rr.meta["state"] = "failed"
    # 按收集顺序补齐用例
    for item in session.items:
        rec = rr.registry.get(item.nodeid)
        if rec is not None:
            if not rec.finalized:
                rec.status = "incomplete"
                rec.failure_class = ""
            rr.add_case(rec.to_dict())
    summary = rr.build().get("summary", {})
    log.info("[运行汇总] selected=%s executed=%s success=%s fail=%s error=%s skipped=%s | pytest_exit=%s",
             summary.get("selected"), summary.get("executed"), summary.get("success"),
             summary.get("fail"), summary.get("error"), summary.get("skipped"), exitstatus)
    out_dir = os.environ.get("TEST_OUTPUT_DIR")
    if out_dir:
        path = rr.write(out_dir)
        reporter = session.config.pluginmanager.get_plugin("terminalreporter")
        if reporter:
            reporter.write_line(f"result.json 已写出：{path}")


def pytest_terminal_summary(terminalreporter, exitstatus, config):
    if config.option.collectonly:
        return
    rr = RunResult.instance()
    summary = rr.build().get("summary", {})
    terminalreporter.write_sep("=", "测试 Agent 结果汇总")
    terminalreporter.write_line(
        f"  用例总数={summary.get('all')} 成功={summary.get('success')} "
        f"失败={summary.get('fail')} 错误={summary.get('error')} "
        f"通过率={summary.get('pass_rate')}"
    )
    out = os.environ.get("TEST_OUTPUT_DIR")
    if out:
        terminalreporter.write_line(f"  result.json: {out}/result.json")
