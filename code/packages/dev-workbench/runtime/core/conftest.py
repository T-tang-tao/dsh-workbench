"""全局 fixture（四环节标准实现）。

作用域约定：session（环境/鉴权/DB/SSH）> class（模块数据）> function（用例数据/清理）。
用例内禁止出现初始化代码，一律走 fixture；清理由 case_context 保证执行（失败也执行）。
"""
from __future__ import annotations

import json
import os
import sys
from dataclasses import dataclass
from typing import Any, Dict

import pytest
import yaml

from utils.config import load_env
from utils.case_schema import canonical_case_id
from utils.logger import get_logger, set_case_id
from utils.probe import ProbeCheckResult, run_http_probe
from utils.result_builder import RunResult

log = get_logger()


def _probe_to_dict(result: ProbeCheckResult) -> Dict[str, Any]:
    """把 ``ProbeCheckResult`` 投影成 ``env-check.json`` 兼容字段。"""
    return {
        "name": result.name,
        "passed": result.passed,
        "detail": result.detail,
        "deprecated": result.deprecated,
        "contract": result.contract,
        "request": result.request,
    }

# 加载 Agent 结果收集插件（plugins/agent_hooks.py）
pytest_plugins = ["plugins.agent_hooks"]


def pytest_collection_modifyitems(config, items):
    """按 TEST_LEVEL 与 TEST_SUITE 筛选 case 字段，非数据驱动回退到 marker。"""
    level = os.environ.get("TEST_LEVEL", "all")
    suite = os.environ.get("TEST_SUITE", "all")
    raw_ids = os.environ.get("TEST_SELECTED_CASE_IDS")
    selected_ids = set(json.loads(raw_ids)) if raw_ids is not None else None
    if level == "all" and suite == "all" and selected_ids is None:
        return
    selected = []
    deselected = []
    for item in items:
        callspec = getattr(item, "callspec", None)
        case = None
        if callspec:
            case = callspec.params.get("business_case", callspec.params.get("case"))
        if isinstance(case, dict):
            level_matched = level == "all" or str(case.get("priority", "")).upper() == level
            suite_matched = suite == "all" or str(case.get("type", "")).lower() == suite
        else:
            level_matched = level == "all" or item.get_closest_marker(level) is not None
            # Legacy tests often have no suite marker. Keep them selected; markers opt into filtering.
            suite_markers = {name for name in ("api", "workflow", "ui", "perf") if item.get_closest_marker(name) is not None}
            suite_matched = suite == "all" or not suite_markers or suite in suite_markers
        case_matched = selected_ids is None or (
            isinstance(case, dict) and canonical_case_id(str(case.get("case_id", ""))) in selected_ids
        )
        (selected if level_matched and suite_matched and case_matched else deselected).append(item)
    items[:] = selected
    if deselected:
        config.hook.pytest_deselected(items=deselected)
    if selected_ids is not None:
        matched_ids = {
            canonical_case_id(str(case["case_id"]))
            for item in selected
            if (callspec := getattr(item, "callspec", None))
            and isinstance((case := callspec.params.get("business_case", callspec.params.get("case"))), dict)
            and "case_id" in case
        }
        missing = selected_ids - matched_ids
        if missing:
            raise pytest.UsageError(f"测试套中用例未匹配当前 suite/level: {', '.join(sorted(missing))}")


# ---------------------------------------------------------------------------
# 环节① 初始化：环境加载 + 门禁
# ---------------------------------------------------------------------------
def _env_check_gate(env: Dict[str, Any]) -> Dict[str, Any]:
    """env-check 门禁：校验必要配置与可达性。返回 {passed, checks[]}。

    探活逻辑全部交给 ``utils.probe.run_http_probe``（issue #29）：
    - 环境契约 ``http.probe`` 显式声明 → 按契约执行；
    - 契约整段缺失 → 兼容 fallback 到 ``GET /health``，但 ``deprecated=True``；
    - 契约字段缺失或非法 → 直接 FAIL，明确失败原因。
    """
    from utils.readiness import check_environment
    return check_environment(env, probe=True, env_name=os.environ.get("TEST_ENV", "test"))


@pytest.fixture(scope="session")
def env(request):
    env_name = os.environ.get("TEST_ENV", "test")
    project_dir = os.environ.get("TEST_PROJECT_DIR")
    from pathlib import Path
    from utils.config import missing_variables
    from utils.readiness import check_environment, environment_load_failure
    from runner.artifacts import update_run_state
    output = os.environ.get("TEST_OUTPUT_DIR")
    if output and (Path(output) / "run-manifest.json").exists():
        update_run_state(output, "env-check")
    try:
        log.info("[环境检查] 开始 | env=%s project_dir=%s", env_name, project_dir)
        cfg = load_env(env_name, project_dir)
        gate = check_environment(cfg, probe=True, env_name=env_name, missing_variables=missing_variables())
        for check in gate["checks"]:
            log.log(20 if check["passed"] else 40, "[环境检查] %s %s [%s] %s",
                    "PASS" if check["passed"] else "FAIL", check["name"],
                    check.get("category", "unknown"), check.get("detail", ""))
    except (OSError, ValueError, yaml.YAMLError) as exc:
        gate = environment_load_failure(exc, probe=True)
        RunResult.instance().set_env_check(gate)
        # YAML parser exceptions include source excerpts; retain safe diagnostics only.
        raise RuntimeError("env-check 环境文件无法加载") from None
    RunResult.instance().set_env_check(gate)
    if not gate["passed"]:
        failed = [c for c in gate["checks"] if not c["passed"]]
        details = [f"{check['name']} ({check.get('category', 'unknown')}): {check.get('detail', '未提供详情')}" for check in failed]
        log.error("env-check 门禁未通过：%s", "; ".join(details))
        if os.environ.get("TEST_STRICT_GATE", "1") == "1":
            # pytest-native：抛普通异常让 pytest 把整个 session 标 error，
            # 不再调用 pytest.exit（pytest.exit 是 CLI 工具 API，fixture 内调用
            # 是反 pytest 模式，会让 contract test 难以覆盖）。
            raise RuntimeError(f"env-check 门禁失败：{'; '.join(details)}。详见本次 reports/{os.environ.get('TEST_RUN_ID', '<run_id>')}/env-check.json")
    return cfg


@pytest.fixture(scope="session")
def auth(env):
    """鉴权：静态 token 或登录接口获取。401 时由 http_client 自动刷新。

    实现见 ``utils.auth.build_auth_from_env``；本 fixture 与 contract test
    共享同一工厂（避免 fixture / test 实现漂移导致单方回归但测试仍通过）。
    """
    from utils.auth import build_auth_from_env

    return build_auth_from_env(env)


@pytest.fixture(scope="session")
def http(env, auth):
    from utils.http_client import HTTPClient

    return HTTPClient.from_env(env, auth=auth)


@pytest.fixture
def http_anonymous(env):
    """无 auth 注入的 HTTPClient，每个 case 独立 session。

    用途：被测接口就是登录接口本身（避免 fixture 提前隐式调用登录 URL）、
    验收"未登录访问被拒"等场景。anonymous 客户端不会触发
    ``auth.headers()``（``_build_headers`` 仅当 ``self.auth`` 真值时才调用）。

    scope 强制 function-level（不接受 session/module）：
      - HTTPClient.from_env(env, auth=None) 会自动 ``requests.Session()``
      - 若 fixture 是 session 级，整个 pytest run 只构造一次 anon client，
        cookie jar 在 case 间共享 → "未登录"case 可能带着上一个登录 case
        的 Set-Cookie，产生顺序依赖
      - 改 function 后每个 case 拿到独立 session,teardown 主动 close,
        防止连接泄漏 + 保证 case 级隔离
    """
    from utils.http_client import HTTPClient

    client = HTTPClient.from_env(env, auth=None)
    yield client
    client.close()


@pytest.fixture(scope="session")
def db(env):
    if not env.get("db"):
        yield None
        return
    from utils.db_client import DBClient

    client = DBClient.from_env(env)
    client.connect()
    yield client
    client.close()


@pytest.fixture(scope="session")
def ssh(env):
    if os.environ.get("TEST_ENV", "test").lower() == "prod":
        yield None
        return
    if not env.get("ssh"):
        yield None
        return
    from utils.ssh_client import SSHClient

    client = SSHClient.from_env(env)
    client.connect()
    yield client
    client.close()


# ---------------------------------------------------------------------------
# 环节②/③/④ 支撑：用例级上下文 + 记录器
# ---------------------------------------------------------------------------
@pytest.fixture(autouse=True)
def case_context(request):
    """用例级：注入 case_id 到日志；结束后执行 cleanup（失败也执行）。"""
    nodeid = request.node.nodeid
    set_case_id(nodeid)
    yield
    # cleanup 由用例调用 recorder.cleanup(...) 声明，这里统一 flush 日志即可
    set_case_id("-")


@pytest.fixture
def recorder(request):
    """返回本用例的 CaseRecorder（对接 result.json）。用例内可覆盖 case_id。"""
    rr = RunResult.instance()
    rec = rr.recorder(request.node.nodeid, name=request.node.name)

    def _set_case_id(cid):
        rec.case_id = canonical_case_id(cid)
        set_case_id(rec.case_id)

    rec.set_case_id = _set_case_id  # type: ignore
    rec.set_auth_mode(rec.auth_mode)  # 默认值；case_runner 会按 case 覆盖
    return rec


@dataclass(frozen=True)
class CaseResult:
    passed: bool
    message: str
    raw: dict[str, Any]


def _failure_message(recorder) -> str:
    lines = [f"用例 {recorder.case_id} 失败"]
    for assertion in recorder.assert_results:
        if not assertion["passed"]:
            lines.append(
                f"  [{assertion['layer']}] {assertion['expr']} {assertion['op']} "
                f"expected={assertion['expected']} actual={assertion['actual']}"
            )
    return "\n".join(lines)


@pytest.fixture
def case_runner(env, http, http_anonymous, db, ssh, recorder):
    """Execute a structured case while test modules only express the business assertion.

    根据 case["auth"] 选择 HTTPClient：
      - "anonymous" → http_anonymous（不触发登录，验未登录 / 登录接口本身）
      - "authenticated" → http（默认；按 env 配置自动登录）

    结果通过 ``recorder.set_auth_mode(mode)`` 写入 result.json。
    """
    from utils.case_schema import resolve_auth_mode
    from utils.context import RunContext
    from utils.executor import execute_case

    clients = {"authenticated": http, "anonymous": http_anonymous}

    def run(case: dict[str, Any]) -> CaseResult:
        recorder.set_case_id(case["case_id"])
        mode = resolve_auth_mode(case)
        recorder.set_auth_mode(mode)
        raw = execute_case(
            case,
            http=clients[mode],
            db=db,
            ssh=ssh,
            ctx=RunContext(env),
            recorder=recorder,
            short_circuit_l1=True,
        )
        passed = raw["status"] == "success"
        return CaseResult(passed=passed, message="" if passed else _failure_message(recorder), raw=raw)

    return run


# ---------------------------------------------------------------------------
# 运行中进度：每个 case 完成时输出结构化日志，前端正则匹配后实时展示进度
# ---------------------------------------------------------------------------
@pytest.hookimpl(hookwrapper=True, tryfirst=True)
def pytest_runtest_makereport(item, call):
    """每个 case 结束后输出 [CASE_RESULT] 行，供前端实时统计完成数。

    日志格式：[CASE_RESULT] case_id=<canonical|nodeid> status=<outcome> priority=<P0|P1|P2>
    - canonical_case_id 优先；原生 pytest case 没有时回退 nodeid
    - outcome: success / fail / error / skipped / pass_flaky / incomplete
    - 前端不依赖此行判断 pass/fail，只用来算"已有多少 case 完成"，最终结果仍以 result.json 为准
    """
    outcome = yield
    report = outcome.get_result()
    if report.when == "call" and report.failed:
        status = "fail"
    elif report.when == "setup" and report.failed:
        status = "error"
    elif report.skipped:
        status = "skipped"
    elif report.passed:
        status = "success"
    else:
        status = "incomplete"

    callspec = getattr(item, "callspec", None)
    case = None
    if callspec:
        case = callspec.params.get("business_case", callspec.params.get("case"))
    if isinstance(case, dict):
        case_id = canonical_case_id(str(case.get("case_id") or item.nodeid))
        priority = str(case.get("priority", "P2")).upper()
    else:
        case_id = item.nodeid
        priority = next(
            (str(name).upper() for name in ("P0", "P1", "P2") if item.get_closest_marker(name)),
            "P2",
        )

    # 结构化事件输出到 stderr（与 pytest 默认输出同流，Host 的 subprocess 捕获到日志文件）
    print(f"[CASE_RESULT] case_id={case_id} status={status} priority={priority}", file=sys.stderr, flush=True)
