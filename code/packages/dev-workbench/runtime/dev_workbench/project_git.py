"""Bounded Git topology reads and low-risk actions inside one project root."""
from __future__ import annotations

import subprocess
from pathlib import Path

from runner.project import resolve_project
from security.paths import ensure_within


def _run(cwd: Path, *args: str) -> str:
    result = subprocess.run(
        ["git", *args], cwd=str(cwd), capture_output=True, text=True,
        encoding="utf-8", errors="replace", timeout=60,
    )
    return result.stdout if result.returncode == 0 else ""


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
        remote = _run(path, "remote", "get-url", "origin").strip()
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


def project_git(workspace, project_id: str, payload: dict) -> dict:
    """CLI entry: resolve the registered project root, then read or change Git topology."""
    context = resolve_project(project=project_id, workspace=workspace)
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
        remote = str(payload.get("remoteUrl") or "").strip()
        if not remote.startswith(("http://", "https://", "ssh://", "git@")):
            raise ValueError("远端地址格式不正确")
        target.mkdir(parents=True, exist_ok=True)
        if not _is_repository(target):
            _must(target, "init")
        if _run(target, "remote", "get-url", "origin").strip():
            _must(target, "remote", "set-url", "origin", remote)
        else:
            _must(target, "remote", "add", "origin", remote)
        return _view(root, target_name)
    raise ValueError("未知的 Git 操作")
