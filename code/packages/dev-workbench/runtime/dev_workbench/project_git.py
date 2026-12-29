"""Bounded Git topology reads and low-risk actions inside one project root."""
from __future__ import annotations

import re
import subprocess
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

from runner.project import resolve_project
from security.paths import ensure_within


def _run_checked(cwd: Path, *args: str) -> str | None:
    result = subprocess.run(
        ["git", *args], cwd=str(cwd), capture_output=True, text=True,
        encoding="utf-8", errors="replace", timeout=60,
    )
    return result.stdout if result.returncode == 0 else None


def _run(cwd: Path, *args: str) -> str:
    return _run_checked(cwd, *args) or ""


_HTTP_SCHEMES = {"http", "https"}
_SSH_SCHEMES = {"ssh", "git+ssh"}
_SCP_REMOTE = re.compile(r"^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[^\s]+$")


def redact_remote(value: str) -> str:
    """Strip credential material before a remote leaves the host.

    历史 remote 可能是 `https://user:token@host/...`，即使新写入已被拦截，
    读取路径也必须脱敏：状态接口和 UI 都不该看到令牌。
    """
    remote = (value or "").strip()
    if not remote:
        return ""
    if "://" in remote:
        try:
            parsed = urlsplit(remote)
        except ValueError:
            return "***"
        host = parsed.hostname or ""
        try:
            port = parsed.port
        except ValueError:
            port = None
        if port:
            host = f"{host}:{port}"
        # SSH 的用户名（通常是 git）不是凭据；HTTP(S) 的用户名一律视为令牌。
        userinfo = ""
        if parsed.password:
            userinfo = "***@"
        elif parsed.username and parsed.scheme.lower() in _HTTP_SCHEMES:
            userinfo = "***@"
        elif parsed.username:
            userinfo = f"{parsed.username}@"
        return urlunsplit((parsed.scheme, f"{userinfo}{host}", parsed.path, "", ""))
    userinfo, separator, rest = remote.partition("@")
    if separator and ":" in userinfo:
        return f"***@{rest}"
    return remote


def normalize_remote_url(value) -> str:
    """Validate a Git remote and reject credential-bearing forms.

    HTTP(S) 与 SSH 的凭据必须走系统凭据库；URL 内嵌用户名/密码/令牌会被
    `git remote get-url` 原样回显，等于把令牌写进项目配置和页面。
    """
    if not isinstance(value, str) or not value.strip():
        raise ValueError("请先填写远端仓库地址")
    remote = value.strip()
    if any(char in remote for char in ("\n", "\r", "\x00", " ")):
        raise ValueError("远端地址格式不正确")
    if "://" in remote:
        parsed = urlsplit(remote)
        scheme = parsed.scheme.lower()
        if scheme not in _HTTP_SCHEMES | _SSH_SCHEMES:
            raise ValueError("远端地址只支持 http(s)、ssh 或 git@host:path 形式")
        if not parsed.hostname:
            raise ValueError("远端地址缺少主机名")
        if parsed.password:
            raise ValueError("远端地址不能包含密码")
        if scheme in _HTTP_SCHEMES and parsed.username:
            raise ValueError("远端地址不能包含用户名或令牌；请改用系统凭据")
        if parsed.query or parsed.fragment:
            raise ValueError("远端地址不能包含查询参数或片段")
        if not parsed.path.strip("/"):
            raise ValueError("远端地址必须包含仓库路径")
        return remote
    if _SCP_REMOTE.match(remote):
        return remote
    raise ValueError("远端地址格式不正确")



def _toplevel(path: Path) -> Path | None:
    """用 Git 自身判断目录是否为工作树根。

    linked worktree 的 `.git` 是文件而不是目录，只靠类型判断会把合法工作树
    误报成非仓库；同时要求 toplevel 等于该目录本身，避免把位于仓库内部的
    子目录（例如单仓里的 code/）当成独立仓库。
    """
    if not path.is_dir():
        return None
    output = _run(path, "rev-parse", "--show-toplevel").strip()
    if not output:
        return None
    try:
        top = Path(output).resolve()
    except OSError:
        return None
    return top if top == path.resolve() else None


def _is_repository(path: Path) -> bool:
    return _toplevel(path) is not None


def _state(path: Path) -> dict:
    repository = _is_repository(path)
    branch = ""
    remote = ""
    dirty = None
    if repository:
        branch = _run(path, "rev-parse", "--abbrev-ref", "HEAD").strip()
        remote = redact_remote(_run(path, "remote", "get-url", "origin").strip())
        status = _run_checked(path, "status", "--porcelain")
        dirty = None if status is None else bool(status.strip())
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


def project_git(workspace, project_id: str, payload: dict) -> dict:
    """CLI entry: resolve the registered project root, then read or change Git topology."""
    context = resolve_project(project=project_id, workspace=workspace)
    if payload.get("action") in {"init", "set-remote"}:
        from dev_workbench.projects import project_lease
        with project_lease(workspace, context.project_id):
            # Re-read the registration after acquiring the same lease as removal.
            context = resolve_project(project=project_id, workspace=workspace)
            return git_topology(context.project_root, payload)
    return git_topology(context.project_root, payload)


def _topology(root_state: dict, code_state: dict, workspace_state: dict) -> str:
    if root_state["isRepository"]:
        return "single"
    if code_state["isRepository"] or workspace_state["isRepository"]:
        return "dual"
    return "skip"


def _view(root: Path, target_name: str | None = None) -> dict:
    """Read all three slots so the page can replace its view with one response."""
    root_state = _state(root)
    code_state = _state(root / "code")
    workspace_state = _state(root / "workspace")
    view = {
        "topology": _topology(root_state, code_state, workspace_state),
        "root": root_state, "code": code_state, "workspace": workspace_state,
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
        if not _is_repository(target):
            _must(target, "init")
        return _view(root, target_name)
    if action == "set-remote":
        remote = normalize_remote_url(payload.get("remoteUrl"))
        target.mkdir(parents=True, exist_ok=True)
        if not _is_repository(target):
            _must(target, "init")
        if _run(target, "remote", "get-url", "origin").strip():
            _must(target, "remote", "set-url", "origin", remote)
        else:
            _must(target, "remote", "add", "origin", remote)
        return _view(root, target_name)
    raise ValueError("未知的 Git 操作")
