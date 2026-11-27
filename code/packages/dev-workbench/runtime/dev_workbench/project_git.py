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


def _is_git_worktree(path: Path) -> bool:
    """Use Git's own worktree detection; linked worktrees store .git as a file."""
    return path.is_dir() and _run(path, "rev-parse", "--is-inside-work-tree").strip() == "true"


def _state(path: Path) -> dict:
    repository = _is_git_worktree(path)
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


def _topology(root: Path, root_state: dict) -> str:
    if root_state["isRepository"]:
        return "single"
    if _is_git_worktree(root / "code") or _is_git_worktree(root / "workspace"):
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
        if not _is_git_worktree(target):
            _must(target, "init")
        return _view(root, target_name)
    if action == "set-remote":
        remote = str(payload.get("remoteUrl") or "").strip()
        if not remote.startswith(("http://", "https://", "ssh://", "git@")):
            raise ValueError("远端地址格式不正确")
        target.mkdir(parents=True, exist_ok=True)
        if not _is_git_worktree(target):
            _must(target, "init")
        if _run(target, "remote", "get-url", "origin").strip():
            _must(target, "remote", "set-url", "origin", remote)
        else:
            _must(target, "remote", "add", "origin", remote)
        return _view(root, target_name)
    raise ValueError("未知的 Git 操作")
