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


@pytest.mark.parametrize("remote", [
    "https://user:token@example.test/org/repo.git",
    "https://token@example.test/org/repo.git",
    "http://user:password@example.test/org/repo.git",
    "https://example.test/org/repo.git?access_token=secret",
    "https://example.test/org/repo.git#secret",
    "ssh://git:password@example.test/org/repo.git",
    "ssh://git@example.test/org/repo.git?token=secret",
])
def test_git_set_remote_rejects_embedded_credentials_or_url_parameters(tmp_path: Path, remote: str):
    root = tmp_path / "demo"
    root.mkdir()

    with pytest.raises(ValueError) as error:
        git_topology(root, {"action": "set-remote", "target": "root", "remoteUrl": remote})

    assert "secret" not in str(error.value)
    assert "token" not in str(error.value)
    assert not (root / ".git").exists()


@pytest.mark.parametrize("remote", [
    "https://example.test/org/repo.git",
    "ssh://git@example.test/org/repo.git",
    "ssh://git@example.test:2222/org/repo.git",
    "git@example.test:org/repo.git",
    "git@example.test:/absolute/org/repo.git",
])
def test_git_set_remote_accepts_supported_credential_free_http_and_ssh_urls(tmp_path: Path, remote: str):
    root = tmp_path / "demo"
    root.mkdir()

    result = git_topology(root, {"action": "set-remote", "target": "root", "remoteUrl": remote})

    assert result["target"]["remote"] == remote


def test_git_status_redacts_credentials_from_a_legacy_https_remote(tmp_path: Path):
    root = tmp_path / "demo"
    root.mkdir()
    git(root, "init")
    git(root, "remote", "add", "origin", "https://legacy-user:legacy-token@example.test/org/repo.git")

    result = git_topology(root, {"action": "status"})

    assert result["root"]["remote"] == "https://example.test/org/repo.git"
    assert "legacy-user" not in str(result)
    assert "legacy-token" not in str(result)


def test_git_status_redacts_query_and_fragment_from_a_legacy_remote(tmp_path: Path):
    root = tmp_path / "demo"
    root.mkdir()
    git(root, "init")
    git(root, "remote", "add", "origin", "https://example.test/org/repo.git?token=legacy-secret#fragment")

    result = git_topology(root, {"action": "status"})

    assert result["root"]["remote"] == "https://example.test/org/repo.git"
    assert "legacy-secret" not in str(result)
    assert "fragment" not in str(result)


def test_git_status_hides_unparseable_legacy_remote(tmp_path: Path):
    root = tmp_path / "demo"
    root.mkdir()
    git(root, "init")
    git(root, "remote", "add", "origin", "file:///tmp/private-path")

    result = git_topology(root, {"action": "status"})

    assert result["root"]["remote"] == "[远端地址已隐藏]"
