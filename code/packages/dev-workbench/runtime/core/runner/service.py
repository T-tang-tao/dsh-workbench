from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

from utils.logger import get_logger

from runner.spec import RunSpec
from runner.run_config import RunConfig
from security.ids import generate_run_id, validate_run_id
from security.paths import ensure_within, resolve_output_dir


log = get_logger("test-agent.runner")

_CASE_STATUSES = ("success", "fail", "error", "skipped", "pass_flaky", "incomplete")


def _resolve_rerun(config: RunConfig) -> tuple[tuple[str, ...], tuple[str, ...]] | None:
    """定位旧失败项；没有失败项时不创建新运行。"""
    context = config.context
    previous_id = validate_run_id(config.rerun_failed)
    from runner.artifacts import inspect_run, find_run_directory
    previous_dir = find_run_directory(context.output_dir, previous_id, context.project_id)
    inspection = inspect_run(previous_dir, expected={"run_id": previous_id, "project": context.project_id})
    if not inspection["archive_complete"]:
        raise ValueError(f"上次运行归档缺失或不完整: {previous_id}")
    previous = inspection["result"]
    if not has_consistent_result(previous, previous_id, context.project_id):
        raise ValueError(f"上次运行结果缺失或不完整: {previous_id}")
    failed = [case for case in previous["cases"] if case["status"] in {"fail", "error"}]
    if not failed:
        log.info("未找到 %s 的失败用例，无需重跑", previous_id)
        return None
    nodeids = failed_nodeids(previous)
    resolved = resolve_failed_nodeids(nodeids, context.project_dir, context.suite_entry(config.suite))
    if len(nodeids) == len(failed):
        return (), resolved
    case_ids = failed_case_ids(previous)
    if len(case_ids) != len(failed):
        raise ValueError(f"上次运行的失败用例缺少可重跑标识: {previous_id}")
    return case_ids, ()


def prepare_run(config: RunConfig, *, core_dir: Path) -> RunSpec | None:
    """将已加载的配置转换成执行规格，不创建目录或启动 pytest。"""
    context = config.context
    run_id = validate_run_id(config.run_id) if config.run_id else generate_run_id(context.project_id, config.suite)
    requested = Path(config.output) if config.output else None
    if requested is not None and not requested.is_absolute():
        requested = context.project_dir / requested
    output_dir = resolve_output_dir(context.output_dir, requested, None if requested is not None else run_id)
    rerun = _resolve_rerun(config) if config.rerun_failed else ((), ())
    if rerun is None:
        return None
    from dev_workbench.environments import environment_fingerprint
    spec = RunSpec(
        run_id=run_id, project=context.project_id, suite=config.suite, env=config.env,
        level=config.level, report=config.report, project_dir=context.project_dir,
        test_entry=context.suite_entry(config.suite), output_root=context.output_dir.resolve(),
        output_dir=output_dir, core_dir=core_dir, keyword=config.keyword,
        selected_case_ids=config.case_ids, failed_case_ids=rerun[0], failed_nodeids=rerun[1],
        selected_nodeids=config.nodeids,
        manifest_path=context.manifest_path, plan_id=config.plan_id,
        env_revision=environment_fingerprint(context),
        environment_override=config.environment_override,
    )
    if not (spec.test_entry.is_dir() or spec.test_entry.is_file()):
        raise ValueError(f"execution.test_entry 不存在: {spec.test_entry}")
    return spec


def build_pytest_argv(spec: RunSpec) -> list[str]:
    targets = [str(spec.test_entry)]
    from dev_workbench.automation import automation_case_paths
    for path in automation_case_paths(spec.project_dir):
        if path.is_file() and (spec.test_entry.is_file() or not path.is_relative_to(spec.test_entry.resolve())):
            targets.append(str(path))
    argv = ["-c", str(spec.core_dir / "pytest.ini"), *targets, "--rootdir", str(spec.project_dir), "--confcutdir", str(spec.project_dir), "-p", "no:cacheprovider", "-p", "core.conftest", "-p", "dev_workbench.pytest_adapter", "-p", "testrunner.fixtures", "--import-mode=importlib", "--no-header",
            "-o", "log_cli=true", "-o", "log_cli_level=INFO",
            "-o", "log_cli_format=%(asctime)s [%(levelname)s] %(message)s",
            "-o", "log_cli_date_format=%H:%M:%S"]
    keyword = spec.keyword
    if keyword:
        argv += ["-k", keyword]
    if spec.report == "allure":
        argv += ["--alluredir", str(spec.output_dir / "allure-report")]
    elif spec.report == "html":
        argv += ["--html", str(spec.output_dir / "report.html"), "--self-contained-html"]
    return argv


def build_environment(spec: RunSpec, environ: dict[str, str] | None = None) -> dict[str, str]:
    env = {key: value for key, value in (os.environ if environ is None else environ).items() if not key.startswith("TEST_")}
    env.update({
        "TEST_RUN_ID": spec.run_id,
        "TEST_PROJECT": spec.project,
        "TEST_SUITE": spec.suite,
        "TEST_ENV": spec.env,
        "TEST_LEVEL": spec.level,
        "TEST_OUTPUT_DIR": str(spec.output_dir),
        "TEST_PROJECT_DIR": str(spec.project_dir),
        "TEST_RUNNER_ROOT": str(spec.core_dir.parent),
        "TEST_ATTEMPT": str(spec.attempt),
        "PYTHONUTF8": "1",
        "PYTHONIOENCODING": "utf-8",
        "dev_workbench_RUNTIME": "1",
        "dev_workbench_CASE_IDS": json.dumps(spec.selected_case_ids or spec.failed_case_ids),
        "dev_workbench_NODEIDS": json.dumps(spec.selected_nodeids or spec.failed_nodeids),
        "dev_workbench_ENTRY": str(spec.test_entry),
    })
    if spec.manifest_path:
        env["TEST_PROJECT_MANIFEST"] = str(spec.manifest_path)
    if spec.environment_override:
        # pytest 内部门禁降级为告警；运行仍标记 environment_passed=false。
        env["TEST_ENV_OVERRIDE"] = "1"
    python_path = [str(spec.core_dir.parent), str(spec.core_dir)]
    if env.get("PYTHONPATH"):
        python_path.append(env["PYTHONPATH"])
    env["PYTHONPATH"] = os.pathsep.join(python_path)
    return env


def run_pytest(spec: RunSpec) -> int:
    """在独立进程执行 pytest；调试器通过子进程跟踪进入用例。"""
    argv = build_pytest_argv(spec)
    environment = build_environment(spec)
    return subprocess.run(
        [sys.executable, "-m", "pytest", *argv],
        cwd=spec.core_dir, env=environment, stdout=sys.stderr, stderr=sys.stderr,
    ).returncode


def load_result(path: Path) -> dict[str, Any] | None:
    if not path.exists():
        return None
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        raise ValueError(f"结果文件不可读: {path}: {exc}") from exc
    if not isinstance(value, dict):
        raise ValueError(f"结果文件格式错误: {path}")
    return value


def _summary_counts(summary: Any) -> dict[str, int] | None:
    if not isinstance(summary, dict):
        return None
    counts: dict[str, int] = {}
    for key in ("all", *_CASE_STATUSES):
        value = summary.get(key, 0 if key in {"pass_flaky", "incomplete"} else None)
        if type(value) is not int or value < 0:
            return None
        counts[key] = value
    if counts["all"] != sum(counts[key] for key in _CASE_STATUSES):
        return None
    return counts


def determine_exit_code(pytest_rc: int, summary: dict[str, Any] | None) -> int:
    counts = _summary_counts(summary)
    if counts is None:
        return 2
    all_count = counts["all"]
    executed = summary.get("executed", sum(counts[key] for key in ("success", "fail", "error", "pass_flaky")))
    if type(executed) is not int or executed < 0 or executed > all_count:
        return 2
    if counts["incomplete"]:
        return 2
    if all_count == 0 or executed == 0:
        return 2
    if pytest_rc not in (0, 1):
        return 2
    if counts["fail"] + counts["error"] > 0:
        return 1
    if summary.get("p0_skipped", 0):
        return 1
    if pytest_rc == 0:
        return 0
    return 1


def evaluate_run_result(spec: RunSpec, pytest_rc: int, inspection: dict[str, Any]) -> int:
    """核对本次归档及门禁，输出诊断并返回最终退出码。"""
    def fail(message: str) -> int:
        log.error(f"[run] {message}")
        return 2

    if not inspection["archive_complete"]:
        return fail(f"运行归档不完整: {inspection['errors']}")
    try:
        result = load_result(spec.output_dir / "result.json")
        env_check = load_result(spec.output_dir / "env-check.json")
    except ValueError as exc:
        return fail(str(exc))
    if not has_consistent_result(result, spec.run_id, spec.project) \
       or result.get("suite") != spec.suite or result.get("env") != spec.env:
        return fail("结果文件缺失或与本次运行不一致，按门禁失败处理")
    if env_check and not env_check.get("passed", False):
        log.error("[run] 环境门禁失败:")
        for check in env_check.get("checks", []):
            if not check.get("passed", False):
                log.error(f"  - {check.get('name', 'unknown')} [{check.get('category', 'unknown')}]: "
                      f"{check.get('detail', '无详细信息')}")
        log.error(f"[run] 详细证据: {spec.output_dir / 'env-check.json'}")
    if pytest_rc == 0 and result.get("state") not in (None, "completed"):
        return fail(f"结果状态未完成: {result['state']}")
    final_rc = determine_exit_code(pytest_rc, result["summary"])
    if final_rc == 0 and not inspection["effective_pass"]:
        return 1
    if final_rc == 2:
        summary = result["summary"]
        executed = summary.get("executed", sum(summary.get(key, 0) for key in ("success", "fail", "error", "pass_flaky")))
        message = "未执行任何匹配用例，按门禁失败处理" if executed == 0 else f"pytest 异常退出（退出码 {pytest_rc}），按门禁失败处理"
        return fail(message)
    return final_rc


def has_consistent_result(result: dict[str, Any] | None, run_id: str, project: str) -> bool:
    if not isinstance(result, dict) or result.get("run_id") != run_id or result.get("project") != project:
        return False
    counts = _summary_counts(result.get("summary"))
    cases = result.get("cases")
    if counts is None or counts["all"] == 0 or not isinstance(cases, list) or len(cases) != counts["all"]:
        return False
    actual = dict.fromkeys(_CASE_STATUSES, 0)
    for case in cases:
        if not isinstance(case, dict) or not case.get("case_id") or case.get("status") not in actual:
            return False
        actual[case["status"]] += 1
    return all(actual[key] == counts[key] for key in _CASE_STATUSES)


def resolve_failed_nodeids(nodeids: tuple[str, ...], project_dir: Path, test_entry: Path) -> tuple[str, ...]:
    if test_entry.is_dir():
        suite_root = test_entry
    elif test_entry.is_file():
        suite_root = test_entry.parent
    else:
        raise ValueError(f"当前测试入口不存在: {test_entry}")
    resolved_nodeids: list[str] = []
    for nodeid in nodeids:
        file_part, separator, selector = nodeid.partition("::")
        raw = Path(file_part)
        candidates = [raw] if raw.is_absolute() else [suite_root / raw, project_dir / raw]
        target = next((path.resolve() for path in candidates if path.is_file()), None)
        if target is None:
            raise ValueError(f"重跑目标文件不存在: {file_part}")
        from dev_workbench.automation import automation_case_paths
        if target not in automation_case_paths(project_dir):
            ensure_within(target, suite_root, label="rerun target")
            if test_entry.is_file() and target != test_entry.resolve():
                raise ValueError(f"重跑目标不属于当前测试入口: {target}")
        resolved_nodeids.append(f"{target}{separator}{selector}")
    return tuple(resolved_nodeids)


def failed_case_ids(result: dict[str, Any]) -> tuple[str, ...]:
    return tuple(
        str(case["case_id"])
        for case in result.get("cases", [])
        if isinstance(case, dict) and case.get("status") in {"fail", "error"} and case.get("case_id")
    )


def failed_nodeids(result: dict[str, Any]) -> tuple[str, ...]:
    return tuple(
        str(case["nodeid"])
        for case in result.get("cases", [])
        if isinstance(case, dict)
        and case.get("status") in {"fail", "error"}
        and case.get("nodeid")
    )
