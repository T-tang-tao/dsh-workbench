"""Shared environment configuration, driver and read-only probe evidence."""
from __future__ import annotations

import hashlib
import importlib.util
import json
import re
from dataclasses import asdict
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse
from typing import Any

import yaml

from security.redaction import redact
from utils.probe import resolve_probe_spec, run_http_probe


def check_environment(env: Any, *, probe: bool = False, env_name: str = "test",
                      missing_variables=None, config_fingerprint=None) -> dict[str, Any]:
    checks: list[dict[str, Any]] = []
    def add(name, category, passed, detail):
        checks.append({"name": name, "category": category, "passed": bool(passed), "detail": detail})
    generated = datetime.now(timezone.utc).isoformat()
    fingerprint = config_fingerprint or hashlib.sha256(json.dumps(env, sort_keys=True, default=str).encode()).hexdigest()
    if not isinstance(env, dict):
        add("environment", "configuration", False, "环境配置必须是对象")
        env = {}
    for section in ("http", "db", "ssh", "accounts"):
        if section in env and not isinstance(env[section], dict):
            add(section, "configuration", False, f"{section} 必须是对象")
    http = env.get("http") if isinstance(env.get("http"), dict) else {}
    base = http.get("base_url")
    parsed = urlparse(base) if isinstance(base, str) else None
    base_url_ok = bool(parsed and parsed.scheme in {"http", "https"} and parsed.netloc)
    if base_url_ok:
        base_url_detail = "有效 HTTP 地址"
    elif not (isinstance(base, str) and base.strip()):
        base_url_detail = "缺少有效 http.base_url"
    else:
        base_url_detail = f"http.base_url 不是有效的 HTTP 地址：{base.strip()}（需要 http:// 或 https:// 开头并包含主机名）"
    add("http.base_url", "configuration", base_url_ok, base_url_detail)
    if http and base:
        try:
            resolve_probe_spec(env)
            add("http.probe.contract", "configuration", True, "只读探活契约有效")
        except (ValueError, TypeError, AttributeError) as exc:
            add("http.probe.contract", "configuration", False, str(exc))
    for variable in missing_variables or []:
        add(f"variable.{variable}", "credential", False, f"必需环境变量未设置: {variable}")
    drivers = {"sqlite": "sqlite3", "mysql": "pymysql", "postgres": "psycopg2", "dm": "dmPython"}
    db = env.get("db") if isinstance(env.get("db"), dict) else {}
    if db:
        kind = db.get("type", "sqlite")
        module = drivers.get(kind) if isinstance(kind, str) else None
        add("db.type", "configuration", module is not None, "已支持的数据库类型" if module else "不支持的数据库类型")
        if module:
            try:
                available = importlib.util.find_spec(module) is not None
            except (ValueError, ImportError):
                available = False
            add("db.driver", "driver", available, module + (" 可用" if available else " 未安装"))
        if kind != "sqlite":
            for name in ("user", "password"):
                add(f"db.{name}", "credential", bool(db.get(name)), f"db.{name} 已配置" if db.get(name) else f"缺少 db.{name}")
    ssh = env.get("ssh") if isinstance(env.get("ssh"), dict) else {}
    if ssh:
        add("ssh.driver", "driver", importlib.util.find_spec("paramiko") is not None, "paramiko")
        add("ssh.host", "configuration", bool(ssh.get("host")), "SSH 主机已配置" if ssh.get("host") else "缺少 ssh.host")
        username = ssh.get("username")
        add("ssh.username", "credential", isinstance(username, str) and bool(username.strip()), "SSH 用户已配置" if isinstance(username, str) and username.strip() else "缺少有效 ssh.username")
    executed = False
    if probe and all(check["passed"] for check in checks):
        executed = True
        for result in run_http_probe(env):
            row = asdict(result)
            row["category"] = "service"
            checks.append(row)
        if db:
            try:
                from testrunner.api.db_client import DBClient
                with DBClient.from_env(env) as client:
                    client.query("SELECT 1")
                add("db.connect", "service", True, "只读数据库探活通过")
            except Exception as exc:
                detail = redact(f"{type(exc).__name__}: {exc}")
                add("db.connect", "service", False, str(detail)[:500])
        if ssh and env_name.lower() != "prod":
            try:
                from testrunner.api.ssh_client import SSHClient
                with SSHClient.from_env(env) as client:
                    rc, _, _ = client.run("echo ok")
                add("ssh.connect", "service", rc == 0, f"rc={rc}")
            except Exception as exc:
                add("ssh.connect", "service", False, type(exc).__name__)
    passed = all(check["passed"] for check in checks)
    verified = executed and passed
    return redact({"status": "blocked" if not passed else ("ready" if verified else "unverified"),
                   "passed": passed, "probe_requested": probe, "probe_executed": executed,
                   "probe_verified": verified, "verified_at": generated if verified else None,
                   "generated_at": generated, "config_fingerprint": fingerprint,
                   "missing_variables": list(missing_variables or []), "checks": checks})


def environment_load_failure(exc: Exception, *, probe=False) -> dict[str, Any]:
    """Record a configuration blocker without echoing parser input or credentials."""
    report = check_environment({}, probe=probe)
    detail = f"环境文件无法加载: {type(exc).__name__}"
    mark = getattr(exc, "problem_mark", None)
    if mark is not None:
        detail += f" (line {mark.line + 1}, column {mark.column + 1})"
    report["checks"].append({"name": "environment.file", "category": "configuration", "passed": False, "detail": detail})
    return report


def environment_readiness(project_dir: Path | str, env_name: str, *, probe=False):
    from utils.config import load_env, missing_variables
    if not isinstance(env_name, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]*", env_name):
        return check_environment({}, missing_variables=["invalid environment ID"], probe=probe)
    try:
        env = load_env(env_name, str(project_dir))
        return check_environment(env, probe=probe, env_name=env_name, missing_variables=missing_variables())
    except (ValueError, OSError, yaml.YAMLError) as exc:
        return environment_load_failure(exc, probe=probe)
