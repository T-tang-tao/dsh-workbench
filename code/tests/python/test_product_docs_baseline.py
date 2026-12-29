"""基线产品文档覆盖投影：真实临时 Git 仓库，不 mock git。"""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import yaml

from dev_workbench.product_docs_baseline import product_docs_baseline
from fixture_workspace import build_workspace
from ledger_fixture import write_requirements

RUNTIME = Path(__file__).resolve().parents[2] / "packages/dev-workbench/runtime"
AUTHOR = ("-c", "user.name=Test", "-c", "user.email=test@example.com")
MODULE_DIR = "docs/功能模块/网关"


def git(root: Path, *arguments: str) -> str:
    result = subprocess.run(
        ["git", "-C", str(root), *arguments],
        check=True,
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    return (result.stdout or "").strip()


def make_context(tmp_path: Path, *, baseline: str = "master", modules: list[dict] | None = None) -> SimpleNamespace:
    root = tmp_path / "repo"
    assets = root / "workspace"
    code = root / "code"
    assets.mkdir(parents=True)
    code.mkdir(parents=True)
    (assets / "TEST_PROJECT.yaml").write_text(yaml.safe_dump({
        "schema_version": 2,
        "project": {"id": "demo", "name": "Demo", "prefix": "DEMO"},
        "source": {"repo": "code"},
        "assets": {"requirements": "docs/功能模块/requirements.yaml"},
        "collaboration": {"mode": "git", "baseline_branch": baseline},
    }, allow_unicode=True, sort_keys=False), encoding="utf-8")
    write_requirements(assets / "docs/功能模块/requirements.yaml", {
        "modules": modules or [{"module_id": "网关", "name": "网关", "docs": MODULE_DIR, "status": "draft"}],
        "requirements": [],
    })
    git(root, "init", "-b", "master")
    git(root, "add", ".")
    git(root, *AUTHOR, "commit", "-m", "initial")
    manifest = {
        "collaboration": {"mode": "git", "baseline_branch": baseline},
        "source": {"repo": "code"},
        "assets": {"requirements": "docs/功能模块/requirements.yaml"},
    }
    return SimpleNamespace(project_id="demo", project_dir=assets, project_root=root, manifest=manifest)


def write_doc(assets: Path, content: str, *, directory: str = MODULE_DIR) -> Path:
    path = assets / directory / "产品文档.md"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")
    return path


def document(status: str = "active", version: str = "v0.1", requirements: tuple[str, ...] = ("DEMO-001",)) -> str:
    return (
        "---\n"
        "title: 网关产品文档\n"
        "type: product-document\n"
        "doc_id: PD-网关-001\n"
        "module_id: 网关\n"
        f"status: {status}\n"
        f"version: {version}\n"
        "updated: 2026-11-27\n"
        "requirements: [" + ", ".join(requirements) + "]\n"
        "---\n\n"
        "## 1. 背景与问题\n网关负责鉴权。\n"
    )


def module(view: dict) -> dict:
    return next(item for item in view["modules"] if item["moduleId"] == "网关")


def test_baseline_reports_active_document_even_after_current_file_is_removed(tmp_path: Path) -> None:
    context = make_context(tmp_path)
    path = write_doc(context.project_dir, document())
    git(context.project_root, "add", ".")
    git(context.project_root, *AUTHOR, "commit", "-m", "active doc")
    path.unlink()

    view = product_docs_baseline(context)

    assert view["available"] is True
    assert view["baseline"] == "master"
    row = module(view)
    assert row["exists"] is True
    assert row["state"] == "active"
    assert row["version"] == "v0.1"
    assert row["requirements"] == ["DEMO-001"]
    assert row["error"] == ""


def test_baseline_reports_missing_document(tmp_path: Path) -> None:
    context = make_context(tmp_path)

    view = product_docs_baseline(context)

    assert view["available"] is True
    row = module(view)
    assert row["exists"] is False
    assert row["state"] == "missing"
    assert row["version"] == ""


def test_baseline_reports_invalid_frontmatter(tmp_path: Path) -> None:
    context = make_context(tmp_path)
    write_doc(context.project_dir, document(status="bogus"))
    git(context.project_root, "add", ".")
    git(context.project_root, *AUTHOR, "commit", "-m", "bad doc")

    view = product_docs_baseline(context)

    row = module(view)
    assert row["exists"] is True
    assert row["state"] == "invalid"
    assert "status" in row["error"]


def test_baseline_unavailable_when_baseline_branch_is_missing(tmp_path: Path) -> None:
    context = make_context(tmp_path, baseline="release")

    view = product_docs_baseline(context)

    assert view["available"] is False
    assert "基线分支 release 不存在" in view["errors"][0]
    row = module(view)
    assert row["state"] == "unavailable"
    assert row["exists"] is False
    assert row["error"]


def test_cli_product_docs_baseline_projects_git_document(tmp_path: Path) -> None:
    workspace = build_workspace(tmp_path / "ws")
    project = workspace / "project/demo"
    write_requirements(project / "docs/requirements.yaml", {
        "modules": [{"module_id": "网关", "name": "网关", "docs": "docs/功能模块/网关", "status": "draft"}],
        "requirements": [],
    })
    write_doc(project, document(), directory="docs/功能模块/网关")
    git(workspace, "init", "-b", "master")
    git(workspace, "add", ".")
    git(workspace, *AUTHOR, "commit", "-m", "initial")

    process = subprocess.run(
        [sys.executable, str(RUNTIME / "cli.py"), "product-docs-baseline", "--workspace", str(workspace), "--project", "demo", "--json"],
        text=True,
        encoding="utf-8",
        capture_output=True,
        env={**os.environ, "PYTHONUTF8": "1"},
    )
    assert process.returncode == 0, process.stderr
    view = json.loads(process.stdout)
    assert view["available"] is True
    row = next(item for item in view["modules"] if item["moduleId"] == "网关")
    assert row["state"] == "active"
    assert row["version"] == "v0.1"


def test_unspecified_document_baseline_uses_main_in_independent_repo(tmp_path):
    context = make_context(tmp_path, baseline="master")
    context.manifest["collaboration"].pop("baseline_branch")
    assets = context.project_dir
    git(assets, "init", "-b", "main")
    path = write_doc(assets, document())
    git(assets, "add", ".")
    git(assets, *AUTHOR, "commit", "-m", "docs baseline")
    git(assets, "checkout", "-b", "work/edit-doc")
    path.write_text(document(version="v0.2"), encoding="utf-8")
    before = git(assets, "status", "--porcelain=v2", "--branch")
    from dev_workbench.document_baseline import document_baseline
    coverage = product_docs_baseline(context)
    comparison = document_baseline(context, path.relative_to(assets).as_posix())
    assert (coverage["available"], coverage["baseline"], module(coverage)["version"]) == (True, "main", "v0.1")
    assert (comparison["available"], comparison["baseline"], comparison["version"], comparison["changed"]) == (True, "main", "v0.1", True)
    assert git(assets, "status", "--porcelain=v2", "--branch") == before
    assert git(context.project_root, "branch", "--show-current") == "master"


def test_explicit_missing_document_baseline_is_not_replaced_by_main(tmp_path):
    context = make_context(tmp_path, baseline="release")
    git(context.project_root, "branch", "-m", "main")
    path = write_doc(context.project_dir, document())
    git(context.project_root, "add", ".")
    git(context.project_root, *AUTHOR, "commit", "-m", "docs")
    from dev_workbench.document_baseline import document_baseline
    coverage = product_docs_baseline(context)
    comparison = document_baseline(context, path.relative_to(context.project_dir).as_posix())
    assert (coverage["available"], coverage["baseline"]) == (False, "release")
    assert (comparison["available"], comparison["baseline"]) == (False, "release")


def test_unspecified_baseline_prefers_verified_remote_default_over_legacy_master(tmp_path):
    context = make_context(tmp_path)
    context.manifest["collaboration"].pop("baseline_branch")
    root = context.project_root
    write_doc(context.project_dir, document(version="v0.3"))
    git(root, "checkout", "-b", "docs-stable")
    git(root, "add", ".")
    git(root, *AUTHOR, "commit", "-m", "stable docs")
    git(root, "update-ref", "refs/remotes/origin/docs-stable", "HEAD")
    git(root, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/docs-stable")
    git(root, "checkout", "master")
    coverage = product_docs_baseline(context)
    assert (coverage["baseline"], module(coverage)["version"]) == ("docs-stable", "v0.3")


def test_unspecified_document_baseline_never_uses_current_work_branch(tmp_path):
    context = make_context(tmp_path)
    context.manifest["collaboration"].pop("baseline_branch")
    root = context.project_root
    git(root, "branch", "-m", "work/only")
    path = write_doc(context.project_dir, document())
    git(root, "add", ".")
    git(root, *AUTHOR, "commit", "-m", "work-in-progress")
    from dev_workbench.document_baseline import document_baseline
    coverage = product_docs_baseline(context)
    comparison = document_baseline(context, path.relative_to(context.project_dir).as_posix())
    assert (coverage["available"], coverage["baseline"], module(coverage)["state"]) == (False, "", "unavailable")
    assert (comparison["available"], comparison["baseline"]) == (False, "")
    assert "未确认" in comparison["errors"][0]
