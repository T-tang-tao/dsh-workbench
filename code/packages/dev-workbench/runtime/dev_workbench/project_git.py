"""Bounded Git topology reads and low-risk actions inside one project root."""
from __future__ import annotations

import re
import subprocess
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

from runner.project import resolve_project
from security.paths import ensure_within


_SCP_REMOTE = re.compile(r"^(?P<user>[A-Za-z0-9._-]+)@(?P<host>[A-Za-z0-9.-]+):(?P<path>[^?#\s]+)$")
_HIDDEN_REMOTE = "[远端地址已隐藏]"


def _remote_parts(remote: str):
    value = str(remote or "").strip()
    if not value or any(ord(char) < 32 or char.isspace() for char in value):
        raise ValueError("远端地址格式不正确")
    # SCP-like SSH syntax is distinct from an URL; allow the conventional SSH user,
    # but never accept a password-bearing userinfo section.
    scp = _SCP_REMOTE.fullmatch(value)
    if scp:
        if not scp.group("path"):
            raise ValueError("远端地址格式不正确")
        return "scp", value, scp.groupdict()

    try:
        parsed = urlsplit(value)
        scheme = parsed.scheme.lower()
        hostname = parsed.hostname
        port = parsed.port
    except ValueError:
        raise ValueError("远端地址格式不正确") from None

    if scheme in {"http", "https"}:
        if not hostname or parsed.username is not None or parsed.password is not None:
            raise ValueError("HTTP(S) 远端地址不能包含用户名或密码")
        if parsed.query or parsed.fragment or not parsed.path.strip("/"):
            raise ValueError("HTTP(S) 远端地址不能包含查询参数、片段，且必须包含仓库路径")
        # Validate port and force malformed IPv6/authority strings to fail closed.
        _ = port
        return scheme, value, {"host": hostname, "port": port, "path": parsed.path}

    if scheme == "ssh":
        if not hostname or parsed.password is not None or parsed.query or parsed.fragment or not parsed.path.strip("/"):
            raise ValueError("SSH 远端地址不能包含密码、查询参数或片段，且必须包含仓库路径")
        _ = port
        return scheme, value, {"host": hostname, "port": port, "path": parsed.path}

    raise ValueError("远端地址仅支持 HTTP(S) 或 SSH")


def _validate_remote(remote: str) -> str:
    """Validate a supported Git remote without allowing HTTP tokens in URL userinfo."""
    return _remote_parts(remote)[1]


def _redact_remote(remote: str) -> str:
    """Render a safe remote, including for legacy Git configs written before validation."""
    value = str(remote or "").strip()
    if not value:
        return ""
    try:
        return _validate_remote(value)
    except ValueError:
        pass

    try:
        parsed = urlsplit(value)
        scheme = parsed.scheme.lower()
        if scheme in {"http", "https", "ssh"} and parsed.hostname:
            host = parsed.hostname.lower()
            if ":" in host and not host.startswith("["):
                host = f"[{host}]"
            port = parsed.port
            if port:
                host = f"{host}:{port}"
            path = parsed.path
            if path:
                # Drop the entire userinfo, query and fragment; keep only the repository location.
                return urlunsplit((scheme, host, path, "", ""))
    except ValueError:
        pass
    return _HIDDEN_REMOTE


def _run(cwd: Path, *args: str) -> str:
    result = subprocess.run(
        ["git", *args], cwd=str(cwd), capture_output=True, text=True,
        encoding="utf-8", errors="replace", timeout=60,
    )
    return result.stdout if result.returncode == 0 else ""


def _state(path: Path) -> dict:
    repository = path.is_dir() and (path / ".git").is_dir()
    branch = ""
    remote = ""
    dirty = None
    if repository:
        branch = _run(path, "rev-parse", "--abbrev-ref", "HEAD").strip()
        raw_remote = _run(path, "remote", "get-url", "origin").strip()
        remote = _redact_remote(raw_remote)
        dirty = bool(_run(path, "status", "--porcelain").strip())
    return {
        "path": str(path), "isRepository": repository, "branch": branch,
        "remote": remote, "dirty": dirty,
    }


def _must(cwd: Path, *args: str) -> None:
    result = subprocess.run(
        ["git", *args], cwd=str(cwd), capture_output=True, text=True,
        encoding="utf-8", errors="replace", timeout=60,
    )
    if result.returncode != 0:
        raise ValueError(f"git {' '.join(args)} 失败：{(result.stderr or '').strip()}")


def _must_remote(cwd: Path, *args: str) -> None:
    """Run a remote mutation without returning arguments or stderr that may contain a secret."""
    try:
        _must(cwd, *args)
    except Exception:
        raise ValueError("Git 远端配置失败；远端参数和命令输出已隐藏") from None


def project_git(workspace, project_id: str, payload: dict) -> dict:
    """CLI entry: resolve the registered project root, then read or change Git topology."""
    context = resolve_project(project=project_id, workspace=workspace)
    return git_topology(context.project_root, payload)


def _topology(root: Path, root_state: dict) -> str:
    if root_state["isRepository"]:
        return "single"
    if (root / "code" / ".git").is_dir() or (root / "workspace" / ".git").is_dir():
        return "dual"
    return "skip"


def _view(root: Path, target_name: str | None = None) -> dict:
    """Read all three slots so the page can replace its view with one response."""
    root_state = _state(root)
    view = {
        "topology": _topology(root, root_state),
        "root": root_state, "code": _state(root / "code"), "workspace": _state(root / "workspace"),
    }
    if target_name:
        view["target"] = view[target_name]
    return view


def git_topology(project_root: Path, payload: dict) -> dict:
    action = payload.get("action") or "status"
    root = Path(project_root).resolve()
    if action == "status":
        return _view(root)
    target_name = payload.get("target") or "root"
    if target_name not in {"root", "code", "workspace"}:
        raise ValueError("Git 目标只能是 root、code 或 workspace")
    target = root if target_name == "root" else root / target_name
    ensure_within(target, root, label="Git 目标目录")
    if action == "init":
        target.mkdir(parents=True, exist_ok=True)
        if not (target / ".git").is_dir():
            _must(target, "init")
        return _view(root, target_name)
    if action == "set-remote":
        remote = _validate_remote(payload.get("remoteUrl"))
        target.mkdir(parents=True, exist_ok=True)
        if not (target / ".git").is_dir():
            _must(target, "init")
        if _run(target, "remote", "get-url", "origin").strip():
            _must_remote(target, "remote", "set-url", "origin", remote)
        else:
            _must_remote(target, "remote", "add", "origin", remote)
        return _view(root, target_name)
    raise ValueError("未知的 Git 操作")
