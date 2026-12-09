"""为资产仓库当前分支创建 GitHub PR（不合并）。

人工确认标题/正文后调用；只 `gh pr create`，不 merge、不 push 代码。
默认使用本机 gh；测试可注入 runner，避免真实网络与登录状态。
"""
from __future__ import annotations

import json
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


def _checks(raw: Any) -> list[dict[str, str]]:
    if not isinstance(raw, list):
        return []
    rows = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or item.get("context") or item.get("__typename") or "check")
        conclusion = str(item.get("conclusion") or item.get("state") or item.get("status") or "").upper()
        state = "pass" if conclusion in {"SUCCESS", "NEUTRAL", "SKIPPED"} else "fail" if conclusion in {"FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"} else "pending"
        rows.append({"name": name, "state": state})
    return rows


def _status_from_row(row: dict[str, Any]) -> dict[str, Any]:
    state = str(row.get("state") or "OPEN").upper()
    return {
        "number": int(row.get("number") or 0),
        "url": str(row.get("url") or ""),
        "state": state if state in {"OPEN", "CLOSED", "MERGED"} else "OPEN",
        "mergeable": str(row.get("mergeable") or ""),
        "reviewDecision": str(row.get("reviewDecision") or ""),
        "checks": _checks(row.get("statusCheckRollup")),
    }


def pr_blockers(status: dict[str, Any]) -> list[str]:
    blockers: list[str] = []
    if status["state"] == "MERGED":
        return ["PR 已经合并，无需重复合入"]
    if status["state"] != "OPEN":
        blockers.append(f"PR 状态是 {status['state']}，只有 OPEN 的 PR 可以合并")
    if status["mergeable"] == "CONFLICTING":
        blockers.append("PR 与基线存在冲突，需要先解决并重新推送")
    if status["reviewDecision"] == "CHANGES_REQUESTED":
        blockers.append("PR 评审要求修改，先处理评审意见")
    failing = [item["name"] for item in status["checks"] if item["state"] == "fail"]
    pending = [item["name"] for item in status["checks"] if item["state"] == "pending"]
    if failing:
        blockers.append(f"检查未通过：{'、'.join(failing)}")
    if pending:
        blockers.append(f"检查尚未完成：{'、'.join(pending)}")
    return blockers


def pull_request_status(
    context: Any,
    payload: dict[str, Any] | None = None,
    *,
    git_runner: GitRunner | None = None,
    gh_runner: GhRunner | None = None,
) -> dict[str, Any]:
    project = Path(getattr(context, "project_dir")).resolve()
    root, error = _repo_root(project)
    if root is None:
        return {"ok": False, "errorCode": "NOT_GIT_REPOSITORY", "errorMessage": error}
    run_git = git_runner or _git
    code, branch, stderr = run_git(root, ["rev-parse", "--abbrev-ref", "HEAD"])
    if code != 0 or not branch:
        return {"ok": False, "errorCode": "BRANCH_UNKNOWN", "errorMessage": f"无法读取当前分支：{_clean(_first_line(stderr))}"}
    branch = branch.strip()
    if branch == "HEAD":
        return {"ok": False, "errorCode": "DETACHED_HEAD", "errorMessage": "当前是分离 HEAD，无法确定 PR"}
    run_gh = gh_runner or _gh
    code, output, stderr = run_gh(root, ["pr", "list", "--head", branch, "--state", "all", "--json", "number,url,state,mergeable,reviewDecision,statusCheckRollup"])
    if code != 0:
        return {"ok": False, "errorCode": "GH_PR_STATUS_FAILED", "errorMessage": f"读取 PR 状态失败：{_clean(_first_line(stderr) or _first_line(output))}"}
    try:
        rows = json.loads(output or "[]")
    except json.JSONDecodeError:
        return {"ok": False, "errorCode": "GH_PR_STATUS_INVALID", "errorMessage": "gh 返回的 PR 状态不是合法 JSON"}
    if not isinstance(rows, list) or not rows:
        return {"ok": False, "errorCode": "PR_NOT_FOUND", "errorMessage": f"分支 {branch} 还没有 PR"}
    status = _status_from_row(rows[0])
    return {"ok": True, "branch": branch, **status, "blockers": pr_blockers(status)}


def merge_pull_request(
    context: Any,
    payload: dict[str, Any] | None = None,
    *,
    git_runner: GitRunner | None = None,
    gh_runner: GhRunner | None = None,
) -> dict[str, Any]:
    status = pull_request_status(context, payload, git_runner=git_runner, gh_runner=gh_runner)
    if not status.get("ok"):
        return status
    if status.get("blockers"):
        return {"ok": False, "errorCode": "PR_BLOCKED", "errorMessage": "；".join(status["blockers"]), "blockers": status["blockers"]}
    number = int(status["number"])
    root, error = _repo_root(Path(getattr(context, "project_dir")).resolve())
    if root is None:
        return {"ok": False, "errorCode": "NOT_GIT_REPOSITORY", "errorMessage": error}
    run_gh = gh_runner or _gh
    code, output, stderr = run_gh(root, ["pr", "merge", str(number), "--merge"])
    if code != 0:
        return {"ok": False, "errorCode": "GH_PR_MERGE_FAILED", "errorMessage": f"合并 PR 失败：{_clean(_first_line(stderr) or _first_line(output))}"}
    return {"ok": True, "number": number, "url": status["url"], "output": _clean(output, 1000)}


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
