"""产品文档提交到当前分支：真实临时仓库，不 push。"""
from __future__ import annotations

import subprocess
from pathlib import Path
from types import SimpleNamespace

from dev_workbench.product_doc_commit import commit_product_document


def git(root: Path, *arguments: str) -> str:
    result = subprocess.run(["git", "-C", str(root), *arguments], check=True, capture_output=True, text=True, encoding="utf-8")
    return (result.stdout or "").strip()


def context(tmp_path: Path) -> SimpleNamespace:
    project = tmp_path / "repo" / "workspace"
    doc = project / "docs/功能模块/auth/产品文档.md"
    doc.parent.mkdir(parents=True)
    doc.write_text("---\ntitle: 认证\n---\n\n# 认证\n", encoding="utf-8")
    git(project, "init", "-b", "master")
    git(project, "config", "user.name", "Test")
    git(project, "config", "user.email", "test@example.com")
    git(project, "add", ".")
    git(project, "commit", "-m", "initial")
    return SimpleNamespace(project_dir=project)


def doc_path(ctx: SimpleNamespace) -> Path:
    return ctx.project_dir / "docs/功能模块/auth/产品文档.md"


def test_commit_only_the_selected_document(tmp_path):
    ctx = context(tmp_path)
    path = doc_path(ctx)
    path.write_text(path.read_text(encoding="utf-8") + "\nreviewed\n", encoding="utf-8")
    result = commit_product_document(ctx, {
        "moduleId": "auth",
        "docPath": "docs/功能模块/auth/产品文档.md",
        "message": "docs: review auth",
    })
    assert result["ok"] is True, result
    assert result["branch"] == "master"
    assert result["short"]
    assert result["files"] == ["workspace/docs/功能模块/auth/产品文档.md"] or result["files"] == ["docs/功能模块/auth/产品文档.md"]
    assert git(ctx.project_dir, "log", "-1", "--format=%s") == "docs: review auth"


def test_no_changes_and_empty_message_are_rejected(tmp_path):
    ctx = context(tmp_path)
    no_change = commit_product_document(ctx, {"moduleId": "auth", "docPath": "docs/功能模块/auth/产品文档.md", "message": "docs: noop"})
    assert no_change["ok"] is False
    assert no_change["errorCode"] == "NO_CHANGES"
    no_message = commit_product_document(ctx, {"moduleId": "auth", "docPath": "docs/功能模块/auth/产品文档.md", "message": ""})
    assert no_message["ok"] is False
    assert no_message["errorCode"] == "MESSAGE_REQUIRED"


def test_rejects_path_escape(tmp_path):
    ctx = context(tmp_path)
    result = commit_product_document(ctx, {"moduleId": "auth", "docPath": "../../escape.md", "message": "docs: escape"})
    assert result["ok"] is False
    assert result["errorCode"] == "DOC_PATH_ESCAPE"
