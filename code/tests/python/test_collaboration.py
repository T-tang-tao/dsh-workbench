"""只读 Git 协作投影：真实临时仓库，不 mock git。"""
from __future__ import annotations

import subprocess
from pathlib import Path
from types import SimpleNamespace

from dev_workbench.collaboration import collaboration_view, document_history
from dev_workbench.document_baseline import document_baseline, document_version

AUTHOR = ("-c", "user.name=Test", "-c", "user.email=test@example.com")


def git(root: Path, *arguments: str) -> str:
    result = subprocess.run(
        ["git", "-C", str(root), *arguments],
        check=True,
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    return (result.stdout or "").strip()


def make_context(tmp_path: Path, collaboration: dict, *, remote: str = "") -> SimpleNamespace:
    root = tmp_path / "repo"
    assets = root / "workspace"
    code = root / "code"
    assets.mkdir(parents=True)
    code.mkdir(parents=True)
    (assets / "README.md").write_text("assets\n", encoding="utf-8")
    (code / "README.md").write_text("code\n", encoding="utf-8")
    git(root, "init", "-b", "master")
    git(root, "add", ".")
    git(root, *AUTHOR, "commit", "-m", "initial")
    if remote:
        git(root, "remote", "add", "origin", remote)
    manifest = {"collaboration": collaboration, "source": {"repo": "code"}}
    return SimpleNamespace(project_id="demo", project_dir=assets, project_root=root, manifest=manifest)


def test_unified_repository_reports_branch_baseline_ahead_and_dirty(tmp_path):
    context = make_context(tmp_path, {
        "mode": "git",
        "baseline_branch": "master",
        "integration_branch": "dev",
    }, remote="https://user:secret@example.com/acme/demo.git")
    root = context.project_root
    git(root, "checkout", "-b", "work/demo")
    (context.project_dir / "change.md").write_text("change\n", encoding="utf-8")
    git(root, "add", ".")
    git(root, *AUTHOR, "commit", "-m", "change")
    (context.project_dir / "dirty.md").write_text("dirty\n", encoding="utf-8")

    view = collaboration_view(context)

    assert view["available"] is True
    assert view["mode"] == "git"
    assert view["baselineBranch"] == "master"
    assert view["integrationBranch"] == "dev"
    assert len(view["repos"]) == 1
    repo = view["repos"][0]
    assert repo["kinds"] == ["assets", "code"]
    assert repo["branch"] == "work/demo"
    assert repo["baseline"] == "master"
    assert repo["head"]
    assert repo["dirty"] is True
    assert repo["changedCount"] == 1
    assert repo["changed"] == ["workspace/dirty.md"]
    assert repo["ahead"] == 1
    assert repo["behind"] == 0
    assert repo["merged"] is False
    assert repo["remote"] == "https://example.com/acme/demo.git"
    assert "secret" not in repo["remote"]
    assert repo["error"] == ""


def test_merged_branch_is_flagged_without_deleting_it(tmp_path):
    context = make_context(tmp_path, {"mode": "git", "baseline_branch": "master"})
    git(context.project_root, "checkout", "-b", "work/merged")
    view = collaboration_view(context)
    assert view["repos"][0]["merged"] is True
    assert view["repos"][0]["branch"] == "work/merged"
    assert (context.project_root / ".git/refs/heads/work/merged").exists()


def test_local_mode_does_not_touch_git(tmp_path):
    context = make_context(tmp_path, {"mode": "local"})
    view = collaboration_view(context)
    assert view["available"] is False
    assert view["mode"] == "local"
    assert view["repos"] == []
    assert "collaboration.mode=git" in view["reason"]


def test_missing_baseline_is_reported_instead_of_zero_ahead(tmp_path):
    context = make_context(tmp_path, {"mode": "git", "baseline_branch": "missing"})
    view = collaboration_view(context)
    assert view["available"] is True
    repo = view["repos"][0]
    assert "基线分支 missing 不存在" in repo["error"]
    assert repo["ahead"] is None
    assert repo["behind"] is None
    assert view["errors"]


def test_configured_git_without_repository_keeps_error_visible(tmp_path):
    context = make_context(tmp_path, {"mode": "git"})
    # 资产目录与代码目录都不在 Git 仓库里时，页面仍要拿到可展示的错误。
    context.manifest["source"] = {"repo": ""}
    context.project_root = tmp_path / "not-a-repo"
    context.project_root.mkdir()
    (context.project_root / "workspace").mkdir()
    context.project_dir = context.project_root / "workspace"
    view = collaboration_view(context)
    assert view["available"] is True
    assert view["repos"] == []
    assert view["errors"]


def test_document_history_lists_commits_and_degrades_for_untracked(tmp_path):
    context = make_context(tmp_path, {"mode": "git"})
    history = document_history(context.project_dir, "README.md")
    assert history["available"] is True
    assert history["commits"]
    assert history["commits"][0]["author"] == "Test"
    untracked = context.project_dir / "untracked.md"
    untracked.write_text("untracked\n", encoding="utf-8")
    empty = document_history(context.project_dir, "untracked.md")
    assert empty["available"] is True
    assert empty["commits"] == []
    missing = document_history(context.project_dir, "../../escape.md")
    assert missing["available"] is False
    assert missing["errors"]
    old = document_version(context, "README.md", history["commits"][0]["hash"])
    assert old["available"] is True
    assert old["content"] == "assets"
    invalid = document_version(context, "README.md", "not-a-commit")
    assert invalid["available"] is False


def test_document_baseline_compares_working_tree_with_baseline(tmp_path):
    context = make_context(tmp_path, {"mode": "git", "baseline_branch": "master"})
    (context.project_dir / "README.md").write_text("changed\n", encoding="utf-8")
    result = document_baseline(context, "README.md")
    assert result["available"] is True
    assert result["exists"] is True
    assert result["baseline"] == "master"
    assert result["changed"] is True
    assert "-assets" in result["patch"] and "+changed" in result["patch"]
    escaped = document_baseline(context, "../../escape.md")
    assert escaped["available"] is False
