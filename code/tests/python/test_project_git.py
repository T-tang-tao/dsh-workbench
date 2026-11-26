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
