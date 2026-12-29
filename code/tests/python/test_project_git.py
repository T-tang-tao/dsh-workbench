from __future__ import annotations

from pathlib import Path
import subprocess

import pytest

from workbench.project import init_project
from dev_workbench.project_git import git_topology


def git(cwd: Path, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run(["git", *args], cwd=str(cwd), capture_output=True, text=True, check=True)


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


def test_git_status_detects_linked_worktree(tmp_path: Path):
    main = tmp_path / "main"
    main.mkdir()
    git(main, "init")
    git(main, "config", "user.email", "tester@example.test")
    git(main, "config", "user.name", "Tester")
    (main / "README.md").write_text("hello", encoding="utf-8")
    git(main, "add", ".")
    git(main, "commit", "-m", "init")
    worktree = tmp_path / "wt"
    git(main, "worktree", "add", "-b", "feature", str(worktree))

    assert (worktree / ".git").is_file()

    result = git_topology(worktree, {"action": "status"})

    assert result["root"]["isRepository"] is True
    assert result["root"]["branch"] == "feature"
    assert result["topology"] == "single"


def test_git_status_does_not_treat_a_subdirectory_as_its_own_repository(tmp_path: Path):
    root = tmp_path / "repo"
    root.mkdir()
    git(root, "init")
    (root / "code").mkdir()
    (root / "workspace").mkdir()

    result = git_topology(root, {"action": "status"})

    assert result["root"]["isRepository"] is True
    assert result["code"]["isRepository"] is False
    assert result["workspace"]["isRepository"] is False
    assert result["topology"] == "single"


def test_git_status_detects_linked_worktree(tmp_path: Path):
    main = tmp_path / "main"
    main.mkdir()
    git(main, "init")
    git(main, "config", "user.email", "tester@example.test")
    git(main, "config", "user.name", "Tester")
    (main / "README.md").write_text("hello", encoding="utf-8")
    git(main, "add", ".")
    git(main, "commit", "-m", "init")
    worktree = tmp_path / "wt"
    git(main, "worktree", "add", "-b", "feature", str(worktree))

    assert (worktree / ".git").is_file()

    result = git_topology(worktree, {"action": "status"})

    assert result["root"]["isRepository"] is True
    assert result["root"]["branch"] == "feature"
    assert result["topology"] == "single"


def test_git_status_does_not_treat_a_subdirectory_as_its_own_repository(tmp_path: Path):
    root = tmp_path / "repo"
    root.mkdir()
    git(root, "init")
    (root / "code").mkdir()
    (root / "workspace").mkdir()

    result = git_topology(root, {"action": "status"})

    assert result["root"]["isRepository"] is True
    assert result["code"]["isRepository"] is False
    assert result["workspace"]["isRepository"] is False
    assert result["topology"] == "single"


@pytest.mark.parametrize("remote", [
    "https://user:token@example.test/repo.git",
    "https://token@example.test/repo.git",
    "https://example.test/repo.git?access_token=secret",
    "https://example.test/repo.git#frag",
    "ssh://git:secret@example.test/repo.git",
])
def test_git_set_remote_rejects_embedded_credentials(tmp_path: Path, remote: str):
    root = tmp_path / "demo"
    root.mkdir()
    git(root, "init")

    with pytest.raises(ValueError):
        git_topology(root, {"action": "set-remote", "target": "root", "remoteUrl": remote})

    assert git(root, "remote").stdout.strip() == ""


@pytest.mark.parametrize("remote", [
    "https://example.test/org/repo.git",
    "ssh://git@example.test/org/repo.git",
    "git@example.test:org/repo.git",
])
def test_git_set_remote_accepts_credential_free_forms(tmp_path: Path, remote: str):
    root = tmp_path / "demo"
    root.mkdir()
    git(root, "init")

    result = git_topology(root, {"action": "set-remote", "target": "root", "remoteUrl": remote})

    assert result["target"]["remote"] == remote


def test_git_status_redacts_credentials_left_in_a_legacy_remote(tmp_path: Path):
    root = tmp_path / "demo"
    root.mkdir()
    git(root, "init")
    git(root, "remote", "add", "origin", "https://user:token@example.test/repo.git")

    result = git_topology(root, {"action": "status"})

    assert result["root"]["remote"] == "https://***@example.test/repo.git"
    assert "token" not in str(result)


@pytest.mark.parametrize("remote", [
    "https://user:token@example.test/repo.git",
    "https://token@example.test/repo.git",
    "https://example.test/repo.git?access_token=secret",
    "https://example.test/repo.git#frag",
    "ssh://git:secret@example.test/repo.git",
])
def test_git_set_remote_rejects_embedded_credentials(tmp_path: Path, remote: str):
    root = tmp_path / "demo"
    root.mkdir()
    git(root, "init")

    with pytest.raises(ValueError):
        git_topology(root, {"action": "set-remote", "target": "root", "remoteUrl": remote})

    assert git(root, "remote").stdout.strip() == ""


@pytest.mark.parametrize("remote", [
    "https://example.test/org/repo.git",
    "ssh://git@example.test/org/repo.git",
    "git@example.test:org/repo.git",
])
def test_git_set_remote_accepts_credential_free_forms(tmp_path: Path, remote: str):
    root = tmp_path / "demo"
    root.mkdir()
    git(root, "init")

    result = git_topology(root, {"action": "set-remote", "target": "root", "remoteUrl": remote})

    assert result["target"]["remote"] == remote


def test_git_status_redacts_credentials_left_in_a_legacy_remote(tmp_path: Path):
    root = tmp_path / "demo"
    root.mkdir()
    git(root, "init")
    git(root, "remote", "add", "origin", "https://user:token@example.test/repo.git")

    result = git_topology(root, {"action": "status"})

    assert result["root"]["remote"] == "https://***@example.test/repo.git"
    assert "token" not in str(result)


def test_git_status_does_not_claim_clean_when_status_fails(tmp_path: Path, monkeypatch):
    import dev_workbench.project_git as module
    root = tmp_path / "demo"
    root.mkdir()
    git(root, "init")
    original_run = module.subprocess.run
    def fake_run(args, **kwargs):
        if args[1:] == ["status", "--porcelain"]:
            return subprocess.CompletedProcess(args, 128, stdout="", stderr="status failed")
        return original_run(args, **kwargs)
    monkeypatch.setattr(module.subprocess, "run", fake_run)
    result = git_topology(root, {"action": "status"})
    assert result["root"]["isRepository"] is True
    assert result["root"]["dirty"] is None
