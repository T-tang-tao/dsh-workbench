"""性能执行器：用 Locust CLI 子进程跑场景，再解析 CSV 统计。"""

from __future__ import annotations

import csv
import inspect
import json
import logging
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from typing import Any

from .. import evidence
from .config import PerfConfig, load_perf_config, validate_params
from .stats import PerfStats, assert_thresholds

log = logging.getLogger("testrunner.perf")


class PerfError(RuntimeError):
    """性能执行失败（不是断言失败）。"""


def _runtime_root() -> Path:
    return Path(__file__).resolve().parents[2]


def _project_dir() -> Path:
    raw = os.environ.get("TEST_PROJECT_DIR")
    if not raw:
        raise PerfError("缺少 TEST_PROJECT_DIR，无法解析性能场景路径")
    return Path(raw).resolve()


def _user_ref(user: Any) -> tuple[Path, str]:
    if isinstance(user, str):
        path_text, separator, class_name = user.partition(":")
        if not separator or not class_name.strip():
            raise PerfError("user 参数必须是 'path:Class' 形式")
        path = Path(path_text)
        if not path.is_absolute():
            path = _project_dir() / path
        path = path.resolve()
        if not path.is_file():
            raise PerfError(f"性能场景文件不存在：{path}")
        return path, class_name.strip()
    if inspect.isclass(user):
        path = Path(inspect.getfile(user)).resolve()
        if not path.is_file():
            raise PerfError(f"性能场景类所在文件不存在：{path}")
        return path, user.__name__
    raise PerfError("user 参数必须是 'path:Class' 字符串或 Locust 用户类")


def _locust_code(path: Path, class_name: str) -> str:
    return (
        "import importlib.util, sys\n"
        f"spec = importlib.util.spec_from_file_location('testrunner_perf_scenario', r'{path.as_posix()}')\n"
        "module = importlib.util.module_from_spec(spec)\n"
        "sys.modules['testrunner_perf_scenario'] = module\n"
        "spec.loader.exec_module(module)\n"
        f"User = getattr(module, {class_name!r})\n"
    )


def _to_float(row: dict[str, str], key: str) -> float:
    value = (row.get(key) or "0").strip().replace(",", "")
    try:
        return float(value)
    except ValueError:
        raise PerfError(f"Locust 统计缺少数值列：{key}") from None


def _to_int(row: dict[str, str], key: str) -> int:
    return int(_to_float(row, key))


def _parse_stats(path: Path, duration_s: int) -> PerfStats:
    if not path.is_file():
        raise PerfError("Locust 未生成统计 CSV，拒绝把零证据判为通过")
    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        rows = list(csv.DictReader(handle))
    if not rows:
        raise PerfError("Locust 统计 CSV 为空")
    aggregated = next((row for row in rows if (row.get("Name") or "").strip() == "Aggregated"), None)
    if aggregated is None:
        raise PerfError("Locust 统计 CSV 缺少 Aggregated 行")
    requests = _to_int(aggregated, "Request Count")
    failures = _to_int(aggregated, "Failure Count")
    if requests <= 0:
        raise PerfError("Locust 请求数为 0，零请求不能判为通过")
    return PerfStats(
        requests=requests,
        failures=failures,
        error_rate=failures / requests,
        rps=_to_float(aggregated, "Requests/s"),
        avg_ms=_to_float(aggregated, "Average Response Time"),
        median_ms=_to_float(aggregated, "Median Response Time"),
        min_ms=_to_float(aggregated, "Min Response Time"),
        max_ms=_to_float(aggregated, "Max Response Time"),
        p95_ms=_to_float(aggregated, "95%"),
        p99_ms=_to_float(aggregated, "99%"),
        duration_s=duration_s,
    )


class PerfRunner:
    def __init__(self, env: dict[str, Any], env_name: str | None = None, *, recorder: Any = None, nodeid: str = ""):
        self.config: PerfConfig = load_perf_config(env, env_name)
        self.recorder = recorder
        self.nodeid = nodeid

    def _command(self, *, locustfile: Path, params: PerfParams, csv_prefix: Path) -> list[str]:
        return [
            sys.executable, "-m", "locust", "-f", str(locustfile),
            "--headless", "-u", str(params.users), "-r", str(params.spawn_rate),
            "-t", f"{params.duration_s}s", "--host", self.config.base_url,
            "--csv", str(csv_prefix), "--only-summary", "--loglevel", "WARNING",
            "--exit-code-on-error", "0", "--stop-timeout", "10",
        ]

    def _artifact_dir(self):
        return evidence.case_dir(self.nodeid) if self.nodeid else None

    def _attach(self, directory: Path | None, files: list[Path]) -> None:
        if directory is None:
            return
        for path in files:
            evidence.attach(self.recorder, path)

    def run(self, user: Any, *, users: Any, spawn_rate: Any, duration: Any,
            expectations: dict[str, Any]) -> PerfStats:
        params = validate_params(users=users, spawn_rate=spawn_rate, duration=duration, config=self.config)
        path, class_name = _user_ref(user)
        timeout = params.duration_s + 60
        with tempfile.TemporaryDirectory(prefix="dsh-perf-") as temporary:
            root = Path(temporary)
            locustfile = root / "locustfile.py"
            locustfile.write_text(_locust_code(path, class_name), encoding="utf-8")
            csv_prefix = root / "perf"
            command = self._command(locustfile=locustfile, params=params, csv_prefix=csv_prefix)
            env = self._environment()
            process = subprocess.Popen(command, cwd=str(_project_dir()), env=env,
                                       stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                                       encoding="utf-8", errors="replace")
            try:
                output, _ = process.communicate(timeout=timeout)
            except subprocess.TimeoutExpired:
                process.kill()
                output, _ = process.communicate()
                raise PerfError(f"性能执行超时（>{timeout}s），已停止任务") from None
            stats_path = Path(f"{csv_prefix}_stats.csv")
            failures_path = Path(f"{csv_prefix}_failures.csv")
            stats = _parse_stats(stats_path, params.duration_s)
            directory = self._artifact_dir()
            if directory is not None:
                if stats_path.is_file():
                    evidence.write_text(directory / "locust-stats.csv", stats_path.read_text(encoding="utf-8-sig"))
                if failures_path.is_file():
                    evidence.write_text(directory / "locust-failures.csv", failures_path.read_text(encoding="utf-8-sig"))
                evidence.write_text(directory / "locust.log", output or "")
                evidence.write_text(directory / "perf-summary.json",
                                    json.dumps({"user": f"{path.as_posix()}:{class_name}", "params": params.__dict__,
                                                "stats": stats.to_dict(), "exitCode": process.returncode},
                                               ensure_ascii=False, indent=2))
                self._attach(directory, [directory / "locust-stats.csv", directory / "locust-failures.csv",
                                         directory / "locust.log", directory / "perf-summary.json"])
            if process.returncode not in (0, 1):
                raise PerfError(f"Locust 退出码 {process.returncode}：{(output or '')[-800:]}")
            assert_thresholds(stats, expectations)
            return stats

    def _environment(self) -> dict[str, str]:
        env = {key: value for key, value in os.environ.items() if key not in {"PYTHONPATH"}}
        runtime = _runtime_root()
        project = _project_dir()
        env.update({
            "TEST_PROJECT_DIR": str(project),
            "TEST_ENV": os.environ.get("TEST_ENV", "test"),
            "PYTHONUTF8": "1",
            "PYTHONIOENCODING": "utf-8",
            "PYTHONPATH": os.pathsep.join([str(runtime), str(runtime / "core"), str(project)]),
        })
        return env
