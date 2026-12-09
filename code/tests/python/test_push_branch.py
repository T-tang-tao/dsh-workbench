"""推送资产仓库当前分支：真实本地远端，不建 PR。"""
from __future__ import annotations

import subprocess
from pathlib import Path
from types import SimpleNamespace

from dev_workbench.git_branch_push import push_current_branch


def git(root: Path, *arguments: str) -> str:
    result = subprocess.run(["git", "-C", str(root), *arguments], check=True, capture_output=True, text=True, encoding="utf-8")
    return (result.stdout or "").strip()


def context(tmp_path: Path) -> SimpleNamespace:
    remote = tmp_path / "remote.git"
    remote.mkdir()
    git(remote, "init", "--bare")
    project = tmp_path / "repo" / "workspace"
    project.mkdir(parents=True)
    (project / "README.md").write_text("assets\n", encoding="utf-8")
    git(project, "init", "-b", "master")
    git(project, "config", "user.name", "Test")
    git(project, "config", "user.email", "test@example.com")
    git(project, "add", ".")
    git(project, "commit", "-m", "initial")
    git(project, "remote", "add", "origin", str(remote))
    return SimpleNamespace(project_dir=project, project_root=project.parent, manifest={"collaboration": {"baseline_branch": "master"}})


def test_pushes_work_branch_to_origin(tmp_path):
    ctx = context(tmp_path)
    git(ctx.project_dir, "checkout", "-b", "work/demo")
    (ctx.project_dir / "change.md").write_text("change\n", encoding="utf-8")
    git(ctx.project_dir, "add", ".")
    git(ctx.project_dir, "commit", "-m", "change")
    result = push_current_branch(ctx, {})
    assert result["ok"] is True
    assert result["branch"] == "work/demo"
    remote = tmp_path / "remote.git"
    assert git(remote, "rev-parse", "work/demo")


def test_refuses_baseline_and_missing_remote(tmp_path):
    ctx = context(tmp_path)
    baseline = push_current_branch(ctx, {})
    assert baseline["ok"] is False
    assert baseline["errorCode"] == "BASELINE_BRANCH"
    git(ctx.project_dir, "checkout", "-b", "work/demo")
    git(ctx.project_dir, "remote", "remove", "origin")
    missing = push_current_branch(ctx, {})
    assert missing["ok"] is False
    assert missing["errorCode"] == "REMOTE_MISSING"
