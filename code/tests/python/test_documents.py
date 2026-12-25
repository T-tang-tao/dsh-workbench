"""Read-only product document listing stays inside the project design roots."""
from __future__ import annotations

from pathlib import Path

import pytest
import yaml


def fixtures(tmp_path):
    """Build a workspace project whose docs come from docs/ and a module declaration."""
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "DEV_WORKSPACE.yaml").write_text("schema_version: 2\nprojects: {}\n", encoding="utf-8")
    project = tmp_path / "外部 project"
    (project / "docs/功能模块/01-示例模块").mkdir(parents=True)
    (project / "test_data").mkdir()
    (project / "testcases").mkdir()
    (project / "TEST_PROJECT.yaml").write_text(yaml.safe_dump({
        "schema_version": 2, "project": {"id": "demo", "name": "Demo", "prefix": "DEMO"},
        "execution": {"output": "reports"}, "private": {}, "assets": {}}, allow_unicode=True), encoding="utf-8")
    (project / "test_data/env-alpha.yaml").write_text("schema_version: 2\n", encoding="utf-8")
    ledger = project / "docs/功能模块/requirements.yaml"
    ledger.write_text(yaml.safe_dump({"schema_version": 2, "modules": [{"module_id": "示例模块", "name": "示例模块",
                                                                       "docs": "docs/功能模块/01-示例模块"}],
                                      "requirements": [], "changes": []}, allow_unicode=True), encoding="utf-8")
    (project / "docs/PROJECT.md").write_text("---\ntitle: 项目说明\n---\n\n# 项目说明\n\n正文\n", encoding="utf-8")
    (project / "docs/功能模块/01-示例模块/README.md").write_text("# 示例模块设计\n\n说明\n", encoding="utf-8")
    (workspace / "DEV_WORKSPACE.yaml").write_text(yaml.safe_dump(
        {"schema_version": 2, "projects": {"demo": str(project)}}, allow_unicode=True), encoding="utf-8")
    return workspace


def resolve(workspace, tmp_path):
    from runner.project import resolve_project
    from utils.config import load_env  # noqa: F401  (import parity with the CLI path)
    return resolve_project(project="demo", workspace=workspace)


def test_lists_project_and_module_documents(monkeypatch, tmp_path):
    from dev_workbench.documents import list_documents
    workspace = fixtures(tmp_path)
    view = list_documents(resolve(workspace, tmp_path))
    paths = [item["path"] for item in view["documents"]]
    assert paths == ["docs/PROJECT.md", "docs/功能模块/01-示例模块/README.md"]
    by_path = {item["path"]: item for item in view["documents"]}
    assert by_path["docs/PROJECT.md"]["title"] == "项目说明"
    assert by_path["docs/PROJECT.md"]["module"] == "docs"
    assert by_path["docs/功能模块/01-示例模块/README.md"]["title"] == "示例模块设计"
    assert by_path["docs/功能模块/01-示例模块/README.md"]["module"] == "示例模块"
    assert view["roots"] == ["docs", "docs/功能模块/01-示例模块"]
    assert view["errors"] == []


def test_reads_one_document_and_rejects_escapes(tmp_path):
    from dev_workbench.documents import read_document
    workspace = fixtures(tmp_path)
    context = resolve(workspace, tmp_path)
    view = read_document(context, {"path": "docs/功能模块/01-示例模块/README.md"})
    assert view["title"] == "示例模块设计" and view["truncated"] is False
    assert "说明" in view["content"]
    for bad in ({"path": "../escape.md"}, {"path": "docs/PROJECT.md/../../x.md"}, {"path": ""},
                {"path": "docs/PROJECT.md.txt"}, {"path": "C:/Windows/system.md"}):
        with pytest.raises((ValueError, OSError)):
            read_document(context, bad)
    with pytest.raises((ValueError, OSError)):
        read_document(context, {"path": "docs/missing.md"})


def test_skips_symlinks_and_ignored_directories(tmp_path):
    from dev_workbench.documents import list_documents
    workspace = fixtures(tmp_path)
    project = tmp_path / "外部 project"
    (project / "docs/node_modules").mkdir()
    (project / "docs/node_modules/dep.md").write_text("# dep\n", encoding="utf-8")
    outside = tmp_path / "outside.md"
    outside.write_text("# 秘密\n", encoding="utf-8")
    link = project / "docs/linked.md"
    try:
        link.symlink_to(outside)
    except (OSError, NotImplementedError):
        pytest.skip("symlinks are unavailable on this platform")
    view = list_documents(resolve(workspace, tmp_path))
    paths = [item["path"] for item in view["documents"]]
    assert "docs/node_modules/dep.md" not in paths
    assert "docs/linked.md" not in paths


def test_truncates_documents_over_the_read_limit(tmp_path):
    from dev_workbench import documents
    workspace = fixtures(tmp_path)
    project = tmp_path / "外部 project"
    (project / "docs/big.md").write_text("# 大文档\n" + "x" * 600, encoding="utf-8")
    monkey = getattr(documents, "MAX_DOCUMENT_BYTES")
    try:
        documents.MAX_DOCUMENT_BYTES = 300
        view = documents.read_document(resolve(workspace, tmp_path), {"path": "docs/big.md"})
    finally:
        documents.MAX_DOCUMENT_BYTES = monkey
    assert view["truncated"] is True and len(view["content"]) <= 300


def test_frontmatter_title_wins_over_heading_and_body_title_lines(tmp_path):
    """frontmatter 的 title 是文档自报名，优先于一级标题；正文里的 title: 不算元数据。"""
    from dev_workbench.documents import list_documents
    workspace = fixtures(tmp_path)
    project = tmp_path / "外部 project"
    # CRLF + 只有 frontmatter title、没有一级标题：读盘保留 \\r，标题仍必须取到
    (project / "docs/功能模块/01-示例模块/产品文档.md").write_bytes(
        "---\r\ntitle: 示例模块产品文档\r\ntype: product-document\r\n---\r\n\r\n正文\r\n".encode("utf-8"))
    # frontmatter 无 title，正文里出现 title: 行：不得被当成元数据
    (project / "docs/正文标题.md").write_text("# 真正标题\n\ntitle: 假标题\n", encoding="utf-8")
    by_path = {item["path"]: item for item in list_documents(resolve(workspace, tmp_path))["documents"]}
    assert by_path["docs/功能模块/01-示例模块/产品文档.md"]["title"] == "示例模块产品文档"
    assert by_path["docs/正文标题.md"]["title"] == "真正标题"


def test_functional_csv_configuration_does_not_hide_product_documents(tmp_path):
    from dev_workbench.documents import list_documents
    workspace = fixtures(tmp_path)
    project = tmp_path / "外部 project"
    manifest_path = project / "TEST_PROJECT.yaml"
    manifest = yaml.safe_load(manifest_path.read_text(encoding="utf-8"))
    manifest["assets"]["designs"] = "docs/functional.csv"
    manifest_path.write_text(yaml.safe_dump(manifest, allow_unicode=True), encoding="utf-8")
    (project / "docs/functional.csv").write_text("case_id,title\n", encoding="utf-8")
    view = list_documents(resolve(workspace, tmp_path))
    assert [item["path"] for item in view["documents"]] == ["docs/PROJECT.md", "docs/功能模块/01-示例模块/README.md"]
    assert view["errors"] == []
    assert view["roots"] == ["docs", "docs/功能模块/01-示例模块"]


def test_explicit_design_directory_is_additional_and_missing_design_does_not_hide_docs(tmp_path):
    from dev_workbench.documents import list_documents
    workspace = fixtures(tmp_path)
    project = tmp_path / "外部 project"
    manifest_path = project / "TEST_PROJECT.yaml"
    manifest = yaml.safe_load(manifest_path.read_text(encoding="utf-8"))
    manifest["assets"]["designs"] = ["spec", "missing.csv"]
    manifest_path.write_text(yaml.safe_dump(manifest, allow_unicode=True), encoding="utf-8")
    (project / "spec").mkdir()
    (project / "spec/design.md").write_text("# design\n", encoding="utf-8")
    view = list_documents(resolve(workspace, tmp_path))
    assert {item["path"] for item in view["documents"]} == {"docs/PROJECT.md", "docs/功能模块/01-示例模块/README.md", "spec/design.md"}
    assert any("missing.csv" in error for error in view["errors"])
