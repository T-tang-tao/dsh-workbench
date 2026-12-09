"""本地基线快进：真实 bare 远端，不切换工作分支。"""
from __future__ import annotations

import subprocess
from pathlib import Path
from types import SimpleNamespace

from dev_workbench.sync_baseline import sync_baseline


def git(root: Path, *arguments: str) -> str:
    result = subprocess.run(["git", "-C", str(root), *arguments], check=True, capture_output=True, text=True, encoding="utf-8")
    return (result.stdout or "").strip()


def setup(tmp_path: Path) -> tuple[SimpleNamespace, Path, Path]:
    remote = tmp_path / "remote.git"
    remote.mkdir()
    git(remote, "init", "--bare", "-b", "master")
    seed = tmp_path / "seed"
    seed.mkdir()
    git(seed, "init", "-b", "master")
    git(seed, "config", "user.name", "Test")
    git(seed, "config", "user.email", "test@example.com")
    (seed / "README.md").write_text("one\n", encoding="utf-8")
    git(seed, "add", ".")
    git(seed, "commit", "-m", "one")
    git(seed, "remote", "add", "origin", str(remote))
    git(seed, "push", "origin", "master")
    local = tmp_path / "local"
    subprocess.run(["git", "clone", str(remote), str(local)], check=True, capture_output=True)
    git(local, "config", "user.name", "Test")
    git(local, "config", "user.email", "test@example.com")
    git(local, "checkout", "-b", "work/demo")
    project = local / "workspace"
    project.mkdir()
    return SimpleNamespace(project_dir=project, project_root=local, manifest={"collaboration": {"baseline_branch": "master"}}), remote, local


def test_syncs_local_baseline_without_switching_current_branch(tmp_path):
    ctx, remote, local = setup(tmp_path)
    (ctx.project_dir / "README.md").write_text("work\n", encoding="utf-8")
    git(local, "add", ".")
    git(local, "commit", "-m", "work")
    other = tmp_path / "other"
    subprocess.run(["git", "clone", str(remote), str(other)], check=True, capture_output=True)
    git(other, "config", "user.name", "Test")
    git(other, "config", "user.email", "test@example.com")
    (other / "README.md").write_text("two\n", encoding="utf-8")
    git(other, "add", ".")
    git(other, "commit", "-m", "two")
    git(other, "push", "origin", "master")

    result = sync_baseline(ctx)

    assert result["ok"] is True, result
    assert result["baseline"] == "master"
    assert git(local, "rev-parse", "master") == git(remote, "rev-parse", "master")
    assert git(local, "rev-parse", "--abbrev-ref", "HEAD") == "work/demo"


def test_rejects_diverged_baseline(tmp_path):
    ctx, remote, local = setup(tmp_path)
    git(local, "checkout", "master")
    (local / "local.txt").write_text("local\n", encoding="utf-8")
    git(local, "add", ".")
    git(local, "commit", "-m", "local only")
    other = tmp_path / "other"
    subprocess.run(["git", "clone", str(remote), str(other)], check=True, capture_output=True)
    git(other, "config", "user.name", "Test")
    git(other, "config", "user.email", "test@example.com")
    (other / "remote.txt").write_text("remote\n", encoding="utf-8")
    git(other, "add", ".")
    git(other, "commit", "-m", "remote only")
    git(other, "push", "origin", "master")
    git(local, "checkout", "work/demo")

    result = sync_baseline(ctx)

    assert result["ok"] is False
    assert result["errorCode"] == "BASELINE_DIVERGED"
