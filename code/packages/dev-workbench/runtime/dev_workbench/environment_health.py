"""环境健康检测：HTTP / 数据库 / SSH 检查，供页面、执行门禁与 CLI 共用。

契约见 ``code/docs/archive/design/environment-management.md``：
- 环境文件仍是唯一真相源，``checks[]`` 缺失时把 ``http.base_url`` + ``http.probe``
  投影成 ``main-http``，不回写文件；
- 所有检查并发执行，整体预算 15 秒；单项超时按 ``fail`` + ``timeout``；
- ``passed`` 仅当所有 ``required`` 项为 ``pass``；检测期间环境文件变化则 ``stale``；
- 结果统一脱敏，证据不含响应正文与密码。
"""
from __future__ import annotations

import importlib.util
import re
import threading
import time
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

from security.redaction import redact
from utils.config import load_env
from testrunner.api.db_client import DBClient
from utils.probe import ProbeConfigError, probe_url, resolve_probe_spec
from testrunner.api.ssh_client import SSHClient

from dev_workbench.environments import environment_fingerprint

BUDGET_SECONDS = 15.0
_ID = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
_TYPES = {"http", "database", "ssh"}
_DRIVERS = {"sqlite": "sqlite3", "mysql": "pymysql", "postgres": "psycopg2", "dm": "dmPython", "redis": "redis"}


def _now() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def _result(check_id: str, name: str, kind: str, required: bool, status: str, category: str,
            detail: str, duration_ms: int = 0, evidence: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    return {"id": check_id, "name": name, "type": kind, "required": required, "status": status,
            "category": category, "detail": detail, "durationMs": max(0, int(duration_ms)),
            "evidence": evidence or {}}


def _invalid(check_id: str, name: str, kind: str, required: bool, detail: str) -> Dict[str, Any]:
    return {"id": check_id, "name": name, "type": kind, "required": required, "spec": {},
            "configError": detail}


def _project_main_http(env: Dict[str, Any]) -> List[Dict[str, Any]]:
    http = env.get("http") if isinstance(env.get("http"), dict) else {}
    base = http.get("base_url")
    if not isinstance(base, str) or not base.strip():
        return [_invalid("main-http", "主接口", "http", True, "缺少 http.base_url")]
    try:
        probe, _ = resolve_probe_spec(env)
    except ProbeConfigError as exc:
        return [_invalid("main-http", "主接口", "http", True, f"探活契约非法：{exc}")]
    assert probe is not None
    return [{"id": "main-http", "name": "主接口", "type": "http", "required": True, "configError": "", "spec": {
        "url": base.rstrip("/") + probe.path, "method": probe.method,
        "expected_status": list(probe.expected_status), "timeout": probe.timeout,
        "allow_redirects": probe.allow_redirects, "source": "legacy",
    }}]


def normalize_checks(env: Dict[str, Any]) -> List[Dict[str, Any]]:
    """把 ``env.checks`` 归一为带 ``spec`` 与 ``configError`` 的列表；缺失/空数组做兼容投影。"""
    raw = env.get("checks") if isinstance(env, dict) else None
    if raw is None or raw == []:
        return _project_main_http(env if isinstance(env, dict) else {})
    if not isinstance(raw, list):
        return [_invalid("checks", "监控项", "http", True, "checks 必须是数组")]
    result: List[Dict[str, Any]] = []
    seen: set[str] = set()
    for index, item in enumerate(raw):
        fallback = f"check-{index + 1}"
        if not isinstance(item, dict):
            result.append(_invalid(fallback, fallback, "http", True, "监控项必须是对象"))
            continue
        check_id = str(item.get("id") or "").strip() or fallback
        error = ""
        if not str(item.get("id") or "").strip():
            error = "监控项缺少 id"
        elif not _ID.fullmatch(check_id):
            error = "监控项 id 只能使用字母、数字、下划线或连字符（最长 80）"
        elif check_id in seen:
            error = f"监控项 id 重复：{check_id}"
        seen.add(check_id)
        kind = str(item.get("type") or "").strip().lower()
        if not error and kind not in _TYPES:
            error = f"不支持的监控项类型：{kind or '空'}"
        required = item.get("required", True)
        if not error and not isinstance(required, bool):
            error = "required 必须是布尔值"
        result.append({"id": check_id, "name": str(item.get("name") or check_id), "type": kind,
                       "required": required if isinstance(required, bool) else True,
                       "spec": item, "configError": error})
    return result


def _config_errors(env: Dict[str, Any]) -> List[str]:
    errors: List[str] = []
    if not isinstance(env, dict):
        return ["环境配置必须是对象"]
    accounts = env.get("accounts")
    if accounts is not None:
        if not isinstance(accounts, dict):
            errors.append("accounts 必须是对象")
        else:
            for key, value in accounts.items():
                if not isinstance(value, dict):
                    errors.append(f"accounts.{key} 必须是对象")
    variables = env.get("variables")
    if variables is not None:
        if not isinstance(variables, dict):
            errors.append("variables 必须是对象")
        else:
            for key, value in variables.items():
                if value is None:
                    errors.append(f"variables.{key} 不能为 null")
                elif isinstance(value, list):
                    errors.append(f"variables.{key} 不允许数组")
                elif isinstance(value, dict):
                    for sub, item in value.items():
                        if item is None or isinstance(item, (dict, list)):
                            errors.append(f"variables.{key}.{sub} 只允许标量值")
    checks = env.get("checks")
    if checks is not None and not isinstance(checks, list):
        errors.append("checks 必须是数组")
    return errors


def _driver_available(module: str) -> bool:
    try:
        return importlib.util.find_spec(module) is not None
    except (ImportError, ValueError):
        return False


def _account(env: Dict[str, Any], spec: Dict[str, Any]) -> Dict[str, Any]:
    accounts = env.get("accounts") if isinstance(env.get("accounts"), dict) else {}
    ref = spec.get("account")
    value = accounts.get(str(ref)) if isinstance(ref, str) and ref else None
    return value if isinstance(value, dict) else {}


def _timeout(spec: Dict[str, Any], default: float) -> float:
    try:
        value = float(spec.get("timeout", default))
    except (TypeError, ValueError):
        return default
    return value if value > 0 else default


def _check_http(spec: Dict[str, Any], env: Dict[str, Any]) -> Tuple[bool, str, str, Dict[str, Any]]:
    http = env.get("http") if isinstance(env.get("http"), dict) else {}
    base = http.get("base_url") if isinstance(http.get("base_url"), str) else ""
    raw_url = spec.get("url")
    if isinstance(raw_url, str) and raw_url.strip():
        url = raw_url.strip()
    elif base:
        url = base.rstrip("/") + str(spec.get("path") or "/health")
    else:
        raise ProbeConfigError("HTTP 检查缺少 url，且环境没有 http.base_url")
    result = probe_url(url, method=str(spec.get("method") or "GET"),
                       expected_status=spec.get("expected_status", 200),
                       timeout=_timeout(spec, float(http.get("timeout") or 5)),
                       allow_redirects=bool(spec.get("allow_redirects", False)))
    return result.passed, result.category or "status_mismatch", result.detail, {
        "request": result.request, "response": result.response}


def _check_database(spec: Dict[str, Any], env: Dict[str, Any]) -> Tuple[Optional[bool], str, str, Dict[str, Any]]:
    db = env.get("db") if isinstance(env.get("db"), dict) else {}
    driver = str(spec.get("driver") or db.get("type") or "").strip().lower()
    if not driver:
        return None, "", "未配置数据库驱动，跳过检查", {}
    module = _DRIVERS.get(driver)
    if module is None:
        raise ValueError(f"不支持的数据库驱动：{driver}")
    if not _driver_available(module):
        raise ValueError(f"数据库驱动未安装：{module}（pip install -e \".[drivers]\"）")
    account = _account(env, spec)
    host = spec.get("host") or account.get("host") or db.get("host") or "127.0.0.1"
    port = int(spec.get("port") or account.get("port") or db.get("port") or (6379 if driver == "redis" else 3306))
    database = spec.get("database") or account.get("database") or db.get("database") or ""
    username = account.get("username") or spec.get("user") or db.get("user")
    password = account.get("password") if account.get("password") is not None else spec.get("password", db.get("password"))
    timeout = _timeout(spec, 5)
    evidence = {"database": {"driver": driver, "host": host, "port": port}}
    if driver == "redis":
        import redis  # type: ignore

        client = redis.Redis(host=host, port=port, password=password,
                             db=int(database or 0), socket_connect_timeout=timeout, socket_timeout=timeout)
        try:
            client.ping()
        finally:
            client.close()
        return True, "", "PING 成功", evidence
    params: Dict[str, Any] = {"type": driver, "host": host, "port": port, "database": database}
    if username:
        params["user"] = username
    if password is not None:
        params["password"] = password
    with DBClient.from_env({"db": params}) as client:
        client.query(str(spec.get("probe") or "SELECT 1"))
    return True, "", "只读探活通过", evidence


def _df_percent(text: str) -> Optional[float]:
    lines = [line for line in text.splitlines() if line.strip()]
    for line in lines[1:]:
        parts = line.split()
        if len(parts) >= 5 and parts[4].endswith("%"):
            try:
                return float(parts[4].rstrip("%"))
            except ValueError:
                return None
    return None


def _memory_percent(text: str) -> Optional[float]:
    for line in text.splitlines():
        if line.lower().startswith("mem:"):
            parts = line.split()
            if len(parts) >= 3:
                try:
                    total, used = float(parts[1]), float(parts[2])
                    return used / total * 100 if total else None
                except (ValueError, ZeroDivisionError):
                    return None
    return None


def _load_average(text: str) -> Optional[float]:
    parts = text.split()
    try:
        return float(parts[0]) if parts else None
    except ValueError:
        return None


def _metric_text(key: str, value: float) -> str:
    return f"load={value:.2f}" if key == "load" else f"{key}={value:.1f}%"


def _check_ssh(spec: Dict[str, Any], env: Dict[str, Any], env_name: str) -> Tuple[Optional[bool], str, str, Dict[str, Any]]:
    if env_name.lower() == "prod":
        return None, "", "prod 环境不执行 SSH 检查", {}
    account = _account(env, spec)
    host = spec.get("host") or account.get("host")
    username = account.get("username") or spec.get("username")
    if not host or not username:
        return None, "", "缺少 SSH 主机或用户名，跳过检查", {}
    params: Dict[str, Any] = {"host": host, "port": int(spec.get("port") or account.get("port") or 22),
                              "username": username, "timeout": int(_timeout(spec, 10))}
    password = account.get("password") if account.get("password") is not None else spec.get("password")
    if password is not None:
        params["password"] = password
    if spec.get("key_filename"):
        params["key_filename"] = spec["key_filename"]
    thresholds = spec.get("thresholds") if isinstance(spec.get("thresholds"), dict) else {}
    evidence = {"ssh": {"host": params["host"], "port": params["port"]}, "thresholds": thresholds}
    with SSHClient.from_env({"ssh": params}) as client:
        if not thresholds:
            rc, _, _ = client.run("echo ok", timeout=int(_timeout(spec, 10)))
            return rc == 0, "" if rc == 0 else "unreachable", f"rc={rc}", evidence
        values: Dict[str, float] = {}
        rc, out, _ = client.run("df -P /")
        if rc != 0:
            raise ValueError("磁盘用量命令执行失败")
        disk = _df_percent(out)
        if disk is None:
            raise ValueError("无法解析磁盘用量")
        values["disk_percent"] = disk
        rc, out, _ = client.run("free")
        if rc != 0:
            raise ValueError("内存用量命令执行失败")
        memory = _memory_percent(out)
        if memory is None:
            raise ValueError("无法解析内存用量")
        values["memory_percent"] = memory
        rc, out, _ = client.run("cat /proc/loadavg")
        if rc != 0:
            raise ValueError("负载命令执行失败")
        load = _load_average(out)
        if load is None:
            raise ValueError("无法解析负载")
        values["load"] = load
        exceeded = [_metric_text(key, value) for key, value in values.items()
                    if key in thresholds and value > float(thresholds[key])]
        detail = " / ".join(_metric_text(key, value) for key, value in values.items())
        if exceeded:
            return False, "threshold_exceeded", f"{detail}（超过阈值：{'、'.join(exceeded)}）", evidence
        return True, "", detail, evidence


def _run_check(item: Dict[str, Any], env: Dict[str, Any], env_name: str) -> Dict[str, Any]:
    started = time.monotonic()
    check_id, name, kind, required = item["id"], item["name"], item["type"], item["required"]
    if item.get("configError"):
        return _result(check_id, name, kind, required, "error", "config_invalid", item["configError"])
    try:
        if kind == "http":
            passed, category, detail, evidence = _check_http(item["spec"], env)
        elif kind == "database":
            passed, category, detail, evidence = _check_database(item["spec"], env)
        elif kind == "ssh":
            passed, category, detail, evidence = _check_ssh(item["spec"], env, env_name)
        else:
            raise ValueError(f"不支持的监控项类型：{kind}")
    except ProbeConfigError as exc:
        return _result(check_id, name, kind, required, "error", "config_invalid", str(exc),
                       (time.monotonic() - started) * 1000)
    except Exception as exc:  # 检查本身跑不起来：缺依赖、配置非法、连接异常
        detail = redact(f"{type(exc).__name__}: {str(exc)[:300]}")
        category = "config_invalid" if isinstance(exc, (ValueError, ImportError)) else "unreachable"
        return _result(check_id, name, kind, required, "error", category, detail,
                       (time.monotonic() - started) * 1000)
    duration = (time.monotonic() - started) * 1000
    if passed is None:
        return _result(check_id, name, kind, required, "skipped", "", detail, duration, evidence)
    return _result(check_id, name, kind, required, "pass" if passed else "fail",
                   category if not passed else "", detail, duration, evidence)


def _run_all(checks: List[Dict[str, Any]], env: Dict[str, Any], env_name: str,
             started: float) -> List[Dict[str, Any]]:
    deadline = started + BUDGET_SECONDS
    slots: List[Optional[Dict[str, Any]]] = [None] * len(checks)
    threads: List[threading.Thread] = []

    def target(index: int, item: Dict[str, Any]) -> None:
        try:
            slots[index] = _run_check(item, env, env_name)
        except BaseException as exc:  # 线程内绝不外泄
            slots[index] = _result(item["id"], item["name"], item["type"], item["required"],
                                   "error", "config_invalid", f"{type(exc).__name__}: {str(exc)[:200]}")

    for index, item in enumerate(checks):
        thread = threading.Thread(target=target, args=(index, item), daemon=True)
        thread.start()
        threads.append(thread)
    for thread in threads:
        thread.join(max(0.0, deadline - time.monotonic()))
    results: List[Dict[str, Any]] = []
    for index, item in enumerate(checks):
        value = slots[index]
        if value is None:
            results.append(_result(item["id"], item["name"], item["type"], item["required"],
                                   "fail", "timeout", f"检查超过 {BUDGET_SECONDS:.0f} 秒预算",
                                   BUDGET_SECONDS * 1000))
        else:
            results.append(value)
    return results


def _fingerprint(context: Any) -> str:
    try:
        return environment_fingerprint(context)
    except Exception:
        return ""


def collect_health(context: Any, env_name: str) -> Dict[str, Any]:
    """执行一次完整环境健康检测；结论供页面、门禁与 CLI 共用。"""
    started = time.monotonic()
    revision = _fingerprint(context)
    try:
        env = load_env(env_name, str(context.project_dir))
    except Exception as exc:
        payload = {"projectId": context.project_id, "env": env_name, "envRevision": revision,
                   "checkedAt": _now(), "durationMs": int((time.monotonic() - started) * 1000),
                   "stale": False, "passed": False, "configErrors": [f"环境文件无法加载：{type(exc).__name__}"],
                   "checks": [_result("environment", "环境文件", "http", True, "error", "config_invalid",
                                      f"环境文件无法加载：{type(exc).__name__}")]}
        return redact(payload)
    if not isinstance(env, dict):
        env = {}
    config_errors = _config_errors(env)
    checks = _run_all(normalize_checks(env), env, env_name, started)
    stale = revision != _fingerprint(context)
    passed = (not stale and not config_errors
              and all(check["status"] == "pass" for check in checks if check["required"]))
    payload = {"projectId": context.project_id, "env": env_name, "envRevision": revision,
               "checkedAt": _now(), "durationMs": int((time.monotonic() - started) * 1000),
               "stale": stale, "passed": passed, "configErrors": config_errors, "checks": checks}
    return redact(payload)
