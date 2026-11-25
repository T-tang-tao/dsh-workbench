"""产品文档人工评审：只改 frontmatter 评审字段与状态。"""
from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

import pytest

from dev_workbench.product_doc_review import review_product_document


@pytest.fixture
def clean_report(monkeypatch):
    monkeypatch.setattr("dev_workbench.product_docs.product_doc_report", lambda context: {
        "available": True, "errors": [],
        "modules": [{"moduleId": "auth", "exists": True, "state": "draft", "status": "draft", "issues": []}],
    })

DOC = """---
title: 认证产品文档
type: product-document
doc_id: PD-auth-001
module_id: auth
status: draft
version: v0.1
updated: 2026-11-26
requirements: []
---

# 认证产品文档

## 1. 背景与问题

正文。
"""


def context(tmp_path: Path) -> SimpleNamespace:
    project = tmp_path / "workspace"
    path = project / "docs/功能模块/auth/产品文档.md"
    path.parent.mkdir(parents=True)
    path.write_text(DOC, encoding="utf-8")
    return SimpleNamespace(project_dir=project, project_root=project.parent, manifest={})


def doc_path(context: SimpleNamespace) -> Path:
    return context.project_dir / "docs/功能模块/auth/产品文档.md"


def test_pass_writes_reviewer_conclusion_and_active(tmp_path, clean_report):
    ctx = context(tmp_path)
    path = doc_path(ctx)
    stat = path.stat()
    result = review_product_document(ctx, {
        "moduleId": "auth",
        "docPath": "docs/功能模块/auth/产品文档.md",
        "reviewer": "张三",
        "conclusion": "pass",
        "note": "评审通过",
        "expectedBytes": stat.st_size,
        "expectedMtime": int(stat.st_mtime),
    })
    assert result["ok"] is True
    assert result["status"] == "active"
    text = path.read_text(encoding="utf-8")
    assert "status: active" in text
    assert "reviewed_by: 张三" in text
    assert "review_conclusion: 通过" in text
    assert "review_note: 评审通过" in text
    assert "正文。" in text


def test_return_keeps_draft_even_for_a_previous_active_doc(tmp_path, clean_report):
    ctx = context(tmp_path)
    path = doc_path(ctx)
    path.write_text(DOC.replace("status: draft", "status: active"), encoding="utf-8")
    result = review_product_document(ctx, {
        "moduleId": "auth",
        "docPath": "docs/功能模块/auth/产品文档.md",
        "reviewer": "李四",
        "conclusion": "return",
    })
    assert result["ok"] is True
    assert result["status"] == "draft"
    text = path.read_text(encoding="utf-8")
    assert "status: draft" in text
    assert "review_conclusion: 退回" in text


def test_conflict_and_module_mismatch_do_not_write(tmp_path):
    ctx = context(tmp_path)
    path = doc_path(ctx)
    before = path.read_bytes()
    conflict = review_product_document(ctx, {
        "moduleId": "auth",
        "docPath": "docs/功能模块/auth/产品文档.md",
        "reviewer": "张三",
        "conclusion": "pass",
        "expectedBytes": 1,
    })
    assert conflict["ok"] is False
    assert conflict["errorCode"] == "DOC_CONFLICT"
    mismatch = review_product_document(ctx, {
        "moduleId": "billing",
        "docPath": "docs/功能模块/auth/产品文档.md",
        "reviewer": "张三",
        "conclusion": "pass",
    })
    assert mismatch["ok"] is False
    assert mismatch["errorCode"] == "MODULE_MISMATCH"
    assert path.read_bytes() == before


def test_machine_errors_block_review(tmp_path, monkeypatch):
    ctx = context(tmp_path)
    monkeypatch.setattr("dev_workbench.product_docs.product_doc_report", lambda context: {
        "available": True, "errors": [],
        "modules": [{"moduleId": "auth", "exists": True, "state": "invalid", "status": "draft", "issues": [{"level": "error", "code": "PD8"}]}],
    })
    result = review_product_document(ctx, {
        "moduleId": "auth",
        "docPath": "docs/功能模块/auth/产品文档.md",
        "reviewer": "张三",
        "conclusion": "pass",
    })
    assert result["ok"] is False
    assert result["errorCode"] == "DOC_MACHINE_ERROR"


def test_requires_reviewer_and_valid_conclusion(tmp_path):
    ctx = context(tmp_path)
    no_reviewer = review_product_document(ctx, {
        "moduleId": "auth",
        "docPath": "docs/功能模块/auth/产品文档.md",
        "conclusion": "pass",
    })
    assert no_reviewer["ok"] is False
    assert no_reviewer["errorCode"] == "REVIEWER_REQUIRED"
    bad = review_product_document(ctx, {
        "moduleId": "auth",
        "docPath": "docs/功能模块/auth/产品文档.md",
        "reviewer": "张三",
        "conclusion": "maybe",
    })
    assert bad["ok"] is False
    assert bad["errorCode"] == "CONCLUSION_INVALID"
