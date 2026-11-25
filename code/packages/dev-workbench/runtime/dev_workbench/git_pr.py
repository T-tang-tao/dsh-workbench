"""为资产仓库当前分支创建 GitHub PR（不合并）。

人工确认标题/正文后调用；只 `gh pr create`，不 merge、不 push 代码。
默认使用本机 gh；测试可注入 runner，避免真实网络与登录状态。
"""
from __future__ import annotations

import re
import subprocess
from pathlib import Path
from typing import Any, Callable

from dev_workbench.collaboration import _clean, _repo_root

DEFAULT_BASELINE = "master"
TIMEOUT_SECONDS = 120

GitRunner = Callable[[Path, list[str]], tuple[int, str, str]]
GhRunner = Callable[[Path, list[str]], tuple[int, str, str]]


def _git(root: Path, arguments: list[str]) -> tuple[int, str, str]:
    result = subprocess.run(
        ["git", "-C", str(root), *arguments], capture_output=True, text=True,
        encoding="utf-8", errors="replace", timeout=TIMEOUT_SECONDS, check=False,
    )
    return result.returncode, result.stdout.strip(), result.stderr.strip()


def _gh(cwd: Path, arguments: list[str]) -> tuple[int, str, str]:
    result = subprocess.run(
        ["gh", *arguments], cwd=str(cwd), capture_output=True, text=True,
        encoding="utf-8", errors="replace", timeout=TIMEOUT_SECONDS, check=False,
    )
    return result.returncode, result.stdout.strip(), result.stderr.strip()


def _first_line(value: str) -> str:
    lines = [line for line in value.splitlines() if line.strip()]
    return lines[0] if lines else ""


def create_pull_request(
    context: Any,
    payload: dict[str, Any],
    *,
    git_runner: GitRunner | None = None,
    gh_runner: GhRunner | None = None,
) -> dict[str, Any]:
    project = Path(getattr(context, "project_dir")).resolve()
    root, error = _repo_root(project)
    if root is None:
        return {"ok": False, "errorCode": "NOT_GIT_REPOSITORY", "errorMessage": error}
    manifest = getattr(context, "manifest", None) or {}
    config = manifest.get("collaboration") if isinstance(manifest, dict) else {}
    baseline = str((config or {}).get("baseline_branch") or DEFAULT_BASELINE).strip() or DEFAULT_BASELINE
    title = str(payload.get("title") or "").strip()
    body = str(payload.get("body") or "").strip()
    if not title:
        return {"ok": False, "errorCode": "TITLE_REQUIRED", "errorMessage": "PR 标题不能为空"}
    run_git = git_runner or _git
    code, branch, stderr = run_git(root, ["rev-parse", "--abbrev-ref", "HEAD"])
    if code != 0 or not branch:
        return {"ok": False, "errorCode": "BRANCH_UNKNOWN", "errorMessage": f"无法读取当前分支：{_clean(_first_line(stderr))}"}
    branch = branch.strip()
    if branch == "HEAD":
        return {"ok": False, "errorCode": "DETACHED_HEAD", "errorMessage": "当前是分离 HEAD，先切到工作分支"}
    if branch == baseline:
        return {"ok": False, "errorCode": "BASELINE_BRANCH", "errorMessage": f"当前在基线分支 {baseline}，不能直接创建到基线的 PR"}
    code, _, _ = run_git(root, ["rev-parse", "--verify", f"refs/remotes/origin/{branch}"])
    if code != 0:
        return {"ok": False, "errorCode": "BRANCH_NOT_PUSHED", "errorMessage": "当前分支还没有推送到 origin，先推送再创建 PR"}
    run_gh = gh_runner or _gh
    code, output, stderr = run_gh(root, ["pr", "create", "--base", baseline, "--head", branch, "--title", title, "--body", body])
    if code != 0:
        return {"ok": False, "errorCode": "GH_PR_FAILED", "errorMessage": f"创建 PR 失败：{_clean(_first_line(stderr) or _first_line(output))}"}
    url = (output.splitlines()[-1].strip() if output else "")
    if not url:
        return {"ok": False, "errorCode": "GH_PR_NO_URL", "errorMessage": "gh 没有返回 PR 地址"}
    match = re.search(r"/pull/(\d+)", url)
    return {"ok": True, "branch": branch, "base": baseline, "url": url, "number": int(match.group(1)) if match else None}
