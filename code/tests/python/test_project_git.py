from __future__ import annotations

from pathlib import Path
import subprocess

import pytest

from workbench.project import init_project
from dev_workbench.project_git import git_topology


def git(cwd: Path, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run(["git", *args], cwd=str(cwd), capture_output=True, text=True, check=True)



def create_git_repository(path: Path) -> None:
    path.mkdir(parents=True)
    git(path, "init", "-b", "main")
    git(path, "config", "user.name", "Workbench Test")
    git(path, "config", "user.email", "workbench-test@example.invalid")
    (path / "README.md").write_text("initial\n", encoding="utf-8")
    git(path, "add", "README.md")
    git(path, "commit", "-m", "initial")
    git(path, "remote", "add", "origin", "https://example.test/org/repo.git")


def test_git_status_reports_root_code_and_workspace(tmp_path: Path):
    root = tmp_path / "demo"
    init_project(None, root / "workspace", "demo", "Demo", "DEMO", None,
                 empty=True, project_root="..")
    (root / "code").mkdir()

    result = git_topology(root, {"action": "status"})

    assert result["topology"] in {"single", "dual", "skip", "preserve"}
    assert result["topology"] == "skip"
    assert result["root"]["isRepository"] is False
    assert result["code"]["isRepository"] is False
    assert "workspace" in result


def test_git_init_creates_repository_and_reports_branch(tmp_path: Path):
    root = tmp_path / "demo"
    info = root / "workspace"
    init_project(None, info, "demo", "Demo", "DEMO", None, empty=True, project_root="..")
    (root / "code").mkdir()

    result = git_topology(root, {"action": "init", "target": "code"})

    assert result["topology"] == "dual"
    assert result["target"]["isRepository"] is True
    # 前端用同一次返回替换整张拓扑卡片，三个槽位必须齐全。
    for slot in ("root", "code", "workspace"):
        assert slot in result
    assert (root / "code" / ".git").is_dir()


def test_git_init_project_root_switches_topology_to_single(tmp_path: Path):
    root = tmp_path / "demo"
    root.mkdir()

    result = git_topology(root, {"action": "init", "target": "root"})

    assert result["topology"] == "single"
    assert result["root"]["isRepository"] is True
    assert result["target"]["path"].endswith("demo")


def test_git_rejects_targets_outside_the_allowed_slots(tmp_path: Path):
    root = tmp_path / "demo"
    root.mkdir()
    outside = tmp_path / "outside"
    outside.mkdir()

    with pytest.raises(ValueError):
        git_topology(root, {"action": "set-remote", "target": "../outside",
                            "remoteUrl": "https://example.test/repo.git"})
    assert not (outside / ".git").exists()


def test_git_set_remote_adds_origin(tmp_path: Path):
    root = tmp_path / "demo"
    root.mkdir()
    git(root, "init")

    result = git_topology(root, {"action": "set-remote", "target": "root",
                                 "remoteUrl": "https://example.test/repo.git"})

    assert result["target"]["remote"] == "https://example.test/repo.git"


def test_git_status_recognizes_linked_worktree_branch_remote_and_dirty_state(tmp_path: Path):
    main = tmp_path / "main"
    create_git_repository(main)
    worktree = tmp_path / "demo" / "code"
    worktree.parent.mkdir()
    git(main, "worktree", "add", "-b", "feature/worktree", str(worktree))

    assert (worktree / ".git").is_file()
    clean = git_topology(worktree, {"action": "status"})
    assert clean["root"]["isRepository"] is True
    assert clean["root"]["branch"] == "feature/worktree"
    assert clean["root"]["remote"] == "https://example.test/org/repo.git"
    assert clean["root"]["dirty"] is False

    (worktree / "new-file.txt").write_text("changed\n", encoding="utf-8")
    dirty = git_topology(worktree, {"action": "status"})
    assert dirty["root"]["isRepository"] is True
    assert dirty["root"]["dirty"] is True


def test_git_topology_recognizes_linked_worktree_in_code_slot(tmp_path: Path):
    main = tmp_path / "main"
    create_git_repository(main)
    root = tmp_path / "demo"
    root.mkdir()
    code = root / "code"
    git(main, "worktree", "add", "-b", "feature/code-slot", str(code))

    result = git_topology(root, {"action": "status"})

    assert (code / ".git").is_file()
    assert result["topology"] == "dual"
    assert result["root"]["isRepository"] is False
    assert result["code"]["isRepository"] is True
    assert result["code"]["branch"] == "feature/code-slot"
    assert result["code"]["remote"] == "https://example.test/org/repo.git"


def test_git_init_does_not_reinitialize_an_existing_linked_worktree(tmp_path: Path):
    main = tmp_path / "main"
    create_git_repository(main)
    root = tmp_path / "demo"
    root.mkdir()
    code = root / "code"
    git(main, "worktree", "add", "-b", "feature/init-slot", str(code))

    result = git_topology(root, {"action": "init", "target": "code"})

    assert (code / ".git").is_file()
    assert result["topology"] == "dual"
    assert result["target"]["isRepository"] is True
    assert result["target"]["branch"] == "feature/init-slot"
    assert result["target"]["remote"] == "https://example.test/org/repo.git"
