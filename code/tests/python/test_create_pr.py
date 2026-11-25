"""创建 PR：用注入 runner 验证参数与拒绝路径，不依赖 gh 登录。"""
from __future__ import annotations

import json
import subprocess
from pathlib import Path
from types import SimpleNamespace

from dev_workbench.git_pr import create_pull_request, merge_pull_request, pull_request_status


def context(tmp_path: Path) -> SimpleNamespace:
    project = tmp_path / "repo" / "workspace"
    project.mkdir(parents=True)
    subprocess.run(["git", "-C", str(project), "init", "-b", "master"], check=True, capture_output=True)
    return SimpleNamespace(project_dir=project, project_root=project.parent, manifest={"collaboration": {"baseline_branch": "master"}})


def runners(branch: str = "work/demo", pushed: bool = True):
    calls: list[list[str]] = []

    def git_runner(root: Path, arguments: list[str]):
        if arguments == ["rev-parse", "--abbrev-ref", "HEAD"]:
            return 0, branch, ""
        if arguments[:2] == ["rev-parse", "--verify"]:
            return (0, "abc", "") if pushed else (1, "", "missing")
        return 0, "", ""

    def gh_runner(root: Path, arguments: list[str]):
        calls.append(arguments)
        return 0, "https://github.com/acme/repo/pull/12", ""

    return git_runner, gh_runner, calls


def test_creates_pr_with_baseline_and_returns_number(tmp_path):
    ctx = context(tmp_path)
    git_runner, gh_runner, calls = runners()
    result = create_pull_request(ctx, {"title": "docs: update", "body": "body"}, git_runner=git_runner, gh_runner=gh_runner)
    assert result["ok"] is True, result
    assert result["number"] == 12
    assert result["base"] == "master"
    assert result["branch"] == "work/demo"
    assert calls[0][:2] == ["pr", "create"]
    assert "--base" in calls[0] and "master" in calls[0]


def test_rejects_baseline_unpushed_and_empty_title(tmp_path):
    ctx = context(tmp_path)
    git_runner, gh_runner, _ = runners(branch="master")
    baseline = create_pull_request(ctx, {"title": "x"}, git_runner=git_runner, gh_runner=gh_runner)
    assert baseline["errorCode"] == "BASELINE_BRANCH"
    git_runner, gh_runner, _ = runners(pushed=False)
    unpushed = create_pull_request(ctx, {"title": "x"}, git_runner=git_runner, gh_runner=gh_runner)
    assert unpushed["errorCode"] == "BRANCH_NOT_PUSHED"
    git_runner, gh_runner, _ = runners()
    empty = create_pull_request(ctx, {"title": ""}, git_runner=git_runner, gh_runner=gh_runner)
    assert empty["errorCode"] == "TITLE_REQUIRED"


def _pr_json(state="OPEN", mergeable="MERGEABLE", checks=None):
    return json.dumps([{
        "number": 12,
        "url": "https://github.com/acme/repo/pull/12",
        "state": state,
        "mergeable": mergeable,
        "reviewDecision": "",
        "statusCheckRollup": checks or [{"name": "ci", "conclusion": "SUCCESS"}],
    }])


def test_reads_pr_status_and_merges_when_clear(tmp_path):
    ctx = context(tmp_path)
    git_runner, _, _ = runners()
    calls: list[list[str]] = []

    def gh_runner(root: Path, arguments: list[str]):
        calls.append(arguments)
        if arguments[0:2] == ["pr", "list"]:
            return 0, _pr_json(), ""
        return 0, "merged", ""

    status = pull_request_status(ctx, git_runner=git_runner, gh_runner=gh_runner)
    assert status["ok"] is True and status["number"] == 12 and status["blockers"] == []
    merged = merge_pull_request(ctx, git_runner=git_runner, gh_runner=gh_runner)
    assert merged["ok"] is True and merged["number"] == 12
    assert any(call[:3] == ["pr", "merge", "12"] for call in calls)


def test_pr_blockers_stop_merge(tmp_path):
    ctx = context(tmp_path)
    git_runner, _, _ = runners()
    calls: list[list[str]] = []

    def gh_runner(root: Path, arguments: list[str]):
        calls.append(arguments)
        return 0, _pr_json(mergeable="CONFLICTING", checks=[{"name": "ci", "conclusion": "FAILURE"}]), ""

    status = pull_request_status(ctx, git_runner=git_runner, gh_runner=gh_runner)
    assert status["ok"] is True
    assert any("冲突" in item for item in status["blockers"])
    blocked = merge_pull_request(ctx, git_runner=git_runner, gh_runner=gh_runner)
    assert blocked["ok"] is False
    assert blocked["errorCode"] == "PR_BLOCKED"
    assert not any(call[:2] == ["pr", "merge"] for call in calls)
