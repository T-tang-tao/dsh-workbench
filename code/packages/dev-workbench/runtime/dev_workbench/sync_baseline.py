"""把本地基线分支快进到 origin 上的基线（PR 合并后的本地同步）。

不切换工作区、不修改当前工作分支；当前分支正好是基线时才做 ff-only 合并。
"""
from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Any, Callable

from dev_workbench.collaboration import _clean, _repo_root

DEFAULT_BASELINE = "master"
TIMEOUT_SECONDS = 120

GitRunner = Callable[[Path, list[str]], tuple[int, str, str]]


def _git(root: Path, arguments: list[str]) -> tuple[int, str, str]:
    result = subprocess.run(
        ["git", "-C", str(root), *arguments], capture_output=True, text=True,
        encoding="utf-8", errors="replace", timeout=TIMEOUT_SECONDS, check=False,
    )
    return result.returncode, result.stdout.strip(), result.stderr.strip()


def _first_line(value: str) -> str:
    lines = [line for line in value.splitlines() if line.strip()]
    return lines[0] if lines else ""


def sync_baseline(context: Any, payload: dict[str, Any] | None = None, *, git_runner: GitRunner | None = None) -> dict[str, Any]:
    project = Path(getattr(context, "project_dir")).resolve()
    root, error = _repo_root(project)
    if root is None:
        return {"ok": False, "errorCode": "NOT_GIT_REPOSITORY", "errorMessage": error}
    manifest = getattr(context, "manifest", None) or {}
    config = manifest.get("collaboration") if isinstance(manifest, dict) else {}
    baseline = str((config or {}).get("baseline_branch") or DEFAULT_BASELINE).strip() or DEFAULT_BASELINE
    run = git_runner or _git
    code, branch, stderr = run(root, ["rev-parse", "--abbrev-ref", "HEAD"])
    if code != 0 or not branch:
        return {"ok": False, "errorCode": "BRANCH_UNKNOWN", "errorMessage": f"无法读取当前分支：{_clean(_first_line(stderr))}"}
    branch = branch.strip()
    code, _, stderr = run(root, ["fetch", "origin", baseline])
    if code != 0:
        return {"ok": False, "errorCode": "FETCH_FAILED", "errorMessage": f"拉取基线失败：{_clean(_first_line(stderr))}"}
    code, remote_sha, stderr = run(root, ["rev-parse", "--verify", f"refs/remotes/origin/{baseline}"])
    if code != 0 or not remote_sha:
        return {"ok": False, "errorCode": "BASELINE_MISSING", "errorMessage": f"origin 上没有基线分支 {baseline}"}
    code, local_sha, _ = run(root, ["rev-parse", "--verify", f"refs/heads/{baseline}"])
    if code == 0 and local_sha == remote_sha:
        return {"ok": True, "baseline": baseline, "branch": branch, "head": remote_sha, "already": True}
    if code == 0 and local_sha:
        ancestor = run(root, ["merge-base", "--is-ancestor", local_sha, remote_sha])
        if ancestor[0] != 0:
            return {"ok": False, "errorCode": "BASELINE_DIVERGED", "errorMessage": f"本地基线 {baseline} 与 origin 已分叉，需人工处理"}
    if branch == baseline:
        dirty = run(root, ["status", "--porcelain"])
        if dirty[0] != 0:
            return {"ok": False, "errorCode": "STATUS_UNKNOWN", "errorMessage": "无法读取工作区状态"}
        if dirty[1].strip():
            return {"ok": False, "errorCode": "DIRTY_WORKTREE", "errorMessage": "当前在基线分支且有未提交改动，先提交或清理"}
        code, _, stderr = run(root, ["merge", "--ff-only", f"origin/{baseline}"])
        if code != 0:
            return {"ok": False, "errorCode": "FF_FAILED", "errorMessage": f"基线快进失败：{_clean(_first_line(stderr))}"}
    else:
        code, _, stderr = run(root, ["update-ref", f"refs/heads/{baseline}", remote_sha])
        if code != 0:
            return {"ok": False, "errorCode": "UPDATE_REF_FAILED", "errorMessage": f"更新本地基线失败：{_clean(_first_line(stderr))}"}
    return {"ok": True, "baseline": baseline, "branch": branch, "head": remote_sha, "already": False}
