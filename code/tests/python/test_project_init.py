"""Transactional project initialization tests against real workspaces and Git repos."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import pytest
import yaml

import dev_workbench.project_acquire as project_acquire
import dev_workbench.project_init as project_init
from dev_workbench.project_init import (
    cancel_project_init,
    execute_project_init,
    get_project_init_status,
    prepare_project_init,
)
from dev_workbench.projects import preview_project
from runner.project import project_context
from security.paths import PathViolation
from workbench.project import init_project


@pytest.fixture
def workspace(tmp_path: Path) -> Path:
    root = tmp_path / "workspace"
    root.mkdir()
    (root / "DEV_WORKSPACE.yaml").write_text("schema_version: 2\nprojects: {}\n", encoding="utf-8")
    return root


def revision(root: Path) -> str:
    return hashlib.sha256((root / "DEV_WORKSPACE.yaml").read_bytes()).hexdigest()


def registered_ids(root: Path) -> list[str]:
    data = yaml.safe_load((root / "DEV_WORKSPACE.yaml").read_text(encoding="utf-8"))
    return sorted(data.get("projects", {}))


def snapshot(root: Path) -> dict[str, bytes]:
    return {
        path.relative_to(root).as_posix(): path.read_bytes()
        for path in root.rglob("*")
        if path.is_file() and ".git" not in path.parts
    }


def prepare(root: Path, init_id: str, **draft) -> dict:
    return prepare_project_init(root, {
        "initId": init_id,
        "expectedRevision": revision(root),
        "draft": {"projectId": "demo", "name": "Demo", **draft},
    })


def execute(root: Path, prepared: dict, key: str = "confirm-1") -> dict:
    return execute_project_init(root, {
        "initId": prepared["initId"],
        "planDigest": prepared["planDigest"],
        "expectedRevision": prepared["expectedRevision"],
        "idempotencyKey": key,
    })


def git(path: Path, *args: str) -> None:
    subprocess.run(
        ["git", *args], cwd=path, check=True,
        capture_output=True, text=True, encoding="utf-8", errors="replace",
    )


def make_remote(tmp_path: Path) -> Path:
    remote = tmp_path / "remote-source"
    remote.mkdir()
    git(remote, "init", "-b", "main")
    git(remote, "config", "user.email", "init@example.test")
    git(remote, "config", "user.name", "Project Init Test")
    (remote / "app.txt").write_text("remote code\n", encoding="utf-8")
    git(remote, "add", "app.txt")
    git(remote, "commit", "-m", "initial")
    return remote


def make_monorepo_remote(tmp_path: Path, project_id: str = "demo") -> Path:
    """远端仓库根就是项目根：根下已有 code/ 与 workspace/，workspace 带完整清单。"""
    remote = tmp_path / "remote-monorepo"
    (remote / "code").mkdir(parents=True)
    (remote / "code" / "app.py").write_text("print('remote code')\n", encoding="utf-8")
    init_project(None, remote / "workspace", project_id, "Demo", "DEMO", None,
                 empty=True, project_root="..")
    (remote / "workspace" / "docs" / "功能模块" / "notes.md").write_text(
        "# 远端已有文档\n", encoding="utf-8",
    )
    git(remote, "init", "-b", "main")
    git(remote, "config", "user.email", "init@example.test")
    git(remote, "config", "user.name", "Project Init Test")
    git(remote, "add", ".")
    git(remote, "commit", "-m", "remote monorepo")
    return remote


def make_docs_remote(tmp_path: Path, project_id: str = "demo") -> Path:
    """独立文档仓库：仓库根就是资产目录，带完整 TEST_PROJECT.yaml。"""
    remote = tmp_path / "remote-docs"
    init_project(None, remote, project_id, "Demo", "DEMO", None,
                 empty=True, project_root="..")
    (remote / "docs" / "功能模块" / "notes.md").write_text(
        "# 远端文档仓库\n", encoding="utf-8",
    )
    git(remote, "init", "-b", "main")
    git(remote, "config", "user.email", "init@example.test")
    git(remote, "config", "user.name", "Project Init Test")
    git(remote, "add", ".")
    git(remote, "commit", "-m", "remote docs")
    return remote


def make_existing_manifest_project(root: Path, project_id: str = "existing") -> Path:
    project_root = root / project_id
    init_project(None, project_root / "workspace", project_id, "Existing", project_id.upper()[:15], None,
                 empty=True, project_root="..")
    (project_root / "code").mkdir()
    (project_root / "code" / "app.py").write_text("print('keep')\n", encoding="utf-8")
    return project_root


def test_unified_creation_registers_last_and_leaves_requirement_ledger_empty(workspace: Path):
    prepared = prepare(
        workspace,
        "unified-1",
        mode="unified",
        acquisition="empty",
        projectGit="init",
        workspaceGit="skip",
    )
    assert prepared["blockingIssues"] == []
    assert any(item.endswith("/code/docs/architecture.md") for item in prepared["plan"]["actions"]["create"])
    project_root = Path(prepared["draft"]["projectRoot"])
    assets_dir = Path(prepared["draft"]["assetsDir"])
    before_revision = revision(workspace)
    assert not project_root.exists()

    result = execute(workspace, prepared)

    assert result["state"] == "completed"
    assert result["registered"] is True
    assert registered_ids(workspace) == ["demo"]
    assert result["revision"] == revision(workspace)
    assert result["revision"] != before_revision
    assert (project_root / ".git").is_dir()
    assert not (assets_dir / ".git").exists()
    assert (project_root / "code" / "README.md").is_file()
    architecture = (project_root / "code" / "docs" / "architecture.md").read_text(encoding="utf-8")
    assert "尚无项目源码" in architecture
    assert "{{" not in architecture
    assert "code/docs/architecture.md" in result["createdFiles"]
    assert (assets_dir / "TEST_PROJECT.yaml").is_file()
    # FB-20261031-002：初始化只做工程事务，需求台账保持空骨架。
    assert result["requirementId"] == ""
    assert result["requirementPath"] == ""
    requirements_path = assets_dir / "docs" / "功能模块" / "requirements.yaml"
    requirements = yaml.safe_load(requirements_path.read_text(encoding="utf-8"))
    assert requirements["requirements"] == []
    assert any("业务需求请进入项目后按需登记" in item for item in result["notExecuted"])
    # FB-20261031-003：首次提交未执行，必须如实写进未执行项。
    assert any(item.startswith("未执行首次提交") for item in result["notExecuted"])
    # FB-20261031-015：git init 分支必须落在方案确认的 main。
    assert (project_root / ".git" / "HEAD").read_text(encoding="utf-8").strip() == "ref: refs/heads/main"
    assert not (workspace / ".dev-workbench" / "project-init" / "unified-1" / "scratch").exists()


def test_plan_carries_requirement_draft_for_panel_and_status(workspace: Path):
    # CORE-01：计划的输出契约要求 draft.requirementDraft 必填，缺这一项时
    # 宿主会拒绝工具结果（missing required property），页面拿不到 planDigest 就不再渲染执行入口。
    draft = {
        "title": "初始化后的首条需求",
        "description": "验证草稿随计划一起冻结",
        "moduleId": "M1",
        "acceptance": "给定工作台，当初始化完成，则首条需求草稿可见",
    }
    prepared = prepare(
        workspace,
        "draft-1",
        mode="unified",
        acquisition="empty",
        requirementDraft=draft,
    )
    assert prepared["plan"]["draft"]["requirementDraft"] == draft
    assert prepared["draft"]["requirementDraft"] == draft

    status = get_project_init_status(workspace, {"initId": "draft-1"})
    assert status["plan"]["draft"]["requirementDraft"] == draft

    # 未提供草稿时字段仍然存在（空串），保证输出契约始终成立。
    bare = prepare(workspace, "draft-2", mode="unified", acquisition="empty", projectId="demo2")
    assert bare["plan"]["draft"]["requirementDraft"] == {
        "title": "", "description": "", "moduleId": "", "acceptance": "",
    }


def test_existing_manifest_is_read_only_registration(workspace: Path):
    project_root = make_existing_manifest_project(workspace)
    before = snapshot(project_root)
    before_revision = revision(workspace)

    prepared = prepare(
        workspace,
        "existing-1",
        mode="existing",
        acquisition="local-existing",
        projectId="existing",
        sourcePath=str(project_root),
    )
    result = execute(workspace, prepared)

    assert result["state"] == "completed"
    assert result["registered"] is True
    assert result["revision"] == revision(workspace) != before_revision
    assert result["requirementPath"] == ""
    assert snapshot(project_root) == before
    assert "已有清单项目未改写任何文件" in result["notExecuted"]


def test_directory_check_reads_the_discovered_manifest_layout(tmp_path: Path):
    """O6：预检命中清单后按清单解析项目根/源码目录/资产目录，不按 <目录>/code 猜。"""
    project_root = tmp_path / "repo"
    assets = project_root / "workspace"
    init_project(None, assets, "self", "Self", "SELF", None, empty=True, project_root="..")
    # 自托管布局里资产工作区根就是这个资产目录：清单与 DEV_WORKSPACE.yaml 同处一层。
    (assets / "DEV_WORKSPACE.yaml").write_text("schema_version: 1\nprojects: {}\n", encoding="utf-8")
    (project_root / "code").mkdir()
    (project_root / "code" / "app.py").write_text("print('keep')\n", encoding="utf-8")
    subprocess.run(["git", "init", "-q", str(project_root)], check=True, capture_output=True)

    source = project_init.inspect_project_init(assets, {"sourcePath": str(assets)})["source"]

    assert source["projectId"] == "self"
    assert Path(source["projectRoot"]) == project_root.resolve()
    assert Path(source["codeDir"]) == (project_root / "code").resolve()
    assert source["hasCode"] is True
    assert source["hasWorkspace"] is True
    assert Path(source["docsPath"]).is_file()
    # Git 取项目根：仓库根在资产目录的上一级，不是「未初始化」。
    assert source["git"]["isRepository"] is True
    # 自托管布局已放行（O5a）：项目根在工作区根之外属于预期，不再告警。
    assert source["warnings"] == []


def test_directory_check_keeps_the_unified_layout_facts(tmp_path: Path):
    """统一仓库形态（工作区根是项目根的父目录）仍然全部可解析，且不产生包含性告警。"""
    root = tmp_path / "assets"
    root.mkdir()
    (root / "DEV_WORKSPACE.yaml").write_text("schema_version: 2\nprojects: {}\n", encoding="utf-8")
    project_root = make_existing_manifest_project(root)

    source = project_init.inspect_project_init(root, {"sourcePath": str(project_root)})["source"]

    assert Path(source["projectRoot"]) == project_root.resolve()
    assert Path(source["assetsDir"]) == (project_root / "workspace").resolve()
    assert Path(source["codeDir"]) == (project_root / "code").resolve()
    assert source["hasCode"] is True and source["hasWorkspace"] is True
    assert source["warnings"] == []


def test_directory_check_reports_an_unparseable_project_root(tmp_path: Path):
    """清单写坏的 project.root 不假装「没有代码」：给出解析失败原因。"""
    project_root = tmp_path / "broken"
    assets = project_root / "workspace"
    init_project(None, assets, "broken", "Broken", "BROKEN", None, empty=True)
    (assets / "DEV_WORKSPACE.yaml").write_text("schema_version: 1\nprojects: {}\n", encoding="utf-8")
    manifest = assets / "TEST_PROJECT.yaml"
    document = yaml.safe_load(manifest.read_text(encoding="utf-8"))
    document["project"]["root"] = "../../escape"
    manifest.write_text(yaml.safe_dump(document, allow_unicode=True, sort_keys=False), encoding="utf-8")

    source = project_init.inspect_project_init(assets, {"sourcePath": str(assets)})["source"]

    assert source["projectId"] == "broken"
    assert source["projectRoot"] == ""
    assert source["hasCode"] is False
    assert any("项目根无法解析" in item for item in source["warnings"])


def make_self_hosted_project(base: Path, project_id: str = "self") -> tuple[Path, Path]:
    """自托管布局：资产工作区根就是 <项目根>/workspace，清单 project.root=".."。"""
    project_root = base / "repo"
    assets = project_root / "workspace"
    init_project(None, assets, project_id, "Self", project_id.upper()[:15], None, empty=True, project_root="..")
    (assets / "DEV_WORKSPACE.yaml").write_text("schema_version: 1\nprojects: {}\n", encoding="utf-8")
    (project_root / "code").mkdir()
    (project_root / "code" / "app.py").write_text("print('keep')\n", encoding="utf-8")
    return project_root, assets


def test_self_hosted_layout_registers_under_the_workspace_root_parent(tmp_path: Path):
    """清单就在工作区根、project.root=".." 时放行：项目根是工作区根的父目录。"""
    project_root, assets = make_self_hosted_project(tmp_path)

    context = project_context(assets / "TEST_PROJECT.yaml", workspace_root=assets)

    assert context.project_root == project_root.resolve()
    # 预检不再报「项目根不在项目数据目录内」，且能直接预览（即可以登记）
    source = project_init.inspect_project_init(assets, {"sourcePath": str(assets)})["source"]
    assert source["warnings"] == []
    assert Path(source["projectRoot"]) == project_root.resolve()
    preview = preview_project(assets, {"path": "."})
    assert Path(preview["project"]["projectRoot"]) == project_root.resolve()
    assert preview["project"]["id"] == "self"


def test_self_hosted_relaxation_requires_the_manifest_at_the_workspace_root(tmp_path: Path):
    """清单在子目录时同样的 ".." 不放行：项目根不是工作区根的父目录。"""
    base = tmp_path / "base"
    workspace = base / "workspace"
    nested = workspace / "nested"
    init_project(None, nested, "nested", "Nested", "NESTED", None, empty=True, project_root="..")

    with pytest.raises(PathViolation):
        project_context(nested / "TEST_PROJECT.yaml", workspace_root=nested / "inner")


def test_project_root_rejects_two_levels(tmp_path: Path):
    project_root, assets = make_self_hosted_project(tmp_path)
    manifest = assets / "TEST_PROJECT.yaml"
    document = yaml.safe_load(manifest.read_text(encoding="utf-8"))
    document["project"]["root"] = "../.."
    manifest.write_text(yaml.safe_dump(document, allow_unicode=True, sort_keys=False), encoding="utf-8")

    with pytest.raises(ValueError, match="只允许一层前导 \\.\\."):
        project_context(manifest, workspace_root=assets)


def test_source_repo_is_bounded_by_the_project_root_in_self_hosted_layout(tmp_path: Path):
    project_root, assets = make_self_hosted_project(tmp_path)

    # 自托管形态：source.repo=code 在项目根内，不因「不在工作区根内」被误杀。
    project_init._validate_source_repo(assets, project_root, "code")
    with pytest.raises(PathViolation):
        project_init._validate_source_repo(assets, project_root, "../outside")

    # 其他形态仍按工作区根判定：<ws>/proj 的 source.repo 不能指到 workspace 之外。
    workspace = tmp_path / "ws"
    project = workspace / "proj"
    project.mkdir(parents=True)
    project_init._validate_source_repo(workspace, project, "code")
    with pytest.raises(PathViolation):
        project_init._validate_source_repo(workspace, project, "../../outside")
    # 「相对项目根」语义：相对值爬出项目根即拒绝，哪怕仍在工作区内。
    with pytest.raises(PathViolation):
        project_init._validate_source_repo(workspace, project, "../escape")


def test_source_path_outside_the_workspace_names_the_workspace_root(tmp_path: Path):
    """sourcePath 保持严格；消息带标签、路径与工作区根，供页面本地化成可操作中文。"""
    project_root, assets = make_self_hosted_project(tmp_path)

    with pytest.raises(ValueError) as error:
        project_init.inspect_project_init(assets, {"sourcePath": str(project_root)})

    message = str(error.value)
    assert message.startswith("sourcePath must stay within the configured workspace")
    assert str(project_root) in message
    assert f"(workspace: {assets})" in message


def test_self_hosted_prepare_chain_freezes_and_registers(tmp_path: Path):
    """D1：预检放行 → prepare 冻结 → execute 登记，全链在自托管形态下走通。"""
    project_root, assets = make_self_hosted_project(tmp_path)
    manifest = assets / "TEST_PROJECT.yaml"
    document = yaml.safe_load(manifest.read_text(encoding="utf-8"))
    document.setdefault("source", {})["repo"] = "code"
    manifest.write_text(yaml.safe_dump(document, allow_unicode=True, sort_keys=False), encoding="utf-8")

    inspection = project_init.inspect_project_init(assets, {"sourcePath": str(assets)})["source"]
    assert inspection["warnings"] == []

    prepared = project_init.prepare_project_init(assets, {
        "initId": "self-1",
        "expectedRevision": revision(assets),
        "draft": {
            "projectId": "self", "name": "Self", "mode": "existing",
            "acquisition": "local-existing", "sourcePath": str(assets),
        },
    })

    assert Path(prepared["draft"]["projectRoot"]) == project_root.resolve()
    assert Path(prepared["draft"]["assetsDir"]) == assets.resolve()
    assert prepared["draft"]["publishStrategy"] == "register-only"
    assert prepared["draft"]["sourceRepo"] == "code"
    assert prepared["blockingIssues"] == []

    result = execute(assets, prepared)
    assert result["state"] == "completed"
    assert result["registered"] is True
    assert registered_ids(assets) == ["self"]
    # 登记写入的是「工作区根」（自托管布局的资产目录），且写成 `./`：
    # 裸 `.` 在 YAML 1.1（Host fingerprint.ts 的读法）里是 null，会变成「看得见、取不到」。
    registry = (assets / "DEV_WORKSPACE.yaml").read_text(encoding="utf-8")
    assert "path: ./" in registry
    assert "path: .\n" not in registry
    stored = yaml.safe_load(registry)["projects"]
    assert stored["self"]["path"] == "./"


def test_legacy_bare_dot_registration_still_reads(tmp_path: Path):
    """历史清单把自托管登记写成裸 `.`：Python 侧读取与视图不能因此拒绝该项目。"""
    project_root, assets = make_self_hosted_project(tmp_path)
    (assets / "DEV_WORKSPACE.yaml").write_text(
        "schema_version: 2\nprojects:\n  self:\n    path: .\n    enabled: true\n", encoding="utf-8",
    )

    from dev_workbench.projects import workspace_view

    view = workspace_view(assets)
    assert [item["id"] for item in view["projects"]] == ["self"]
    assert Path(view["projects"][0]["path"]) == assets.resolve()
    assert Path(view["projects"][0]["projectRoot"]) == project_root.resolve()


def test_prepare_rejects_the_workspace_root_when_it_is_not_self_hosted(tmp_path: Path):
    """D1 负向：非自托管目录传工作区根仍拒（prepare 与 inspect 同一判定）。"""
    assets = tmp_path / "plain"
    assets.mkdir()
    (assets / "DEV_WORKSPACE.yaml").write_text("schema_version: 1\nprojects: {}\n", encoding="utf-8")

    with pytest.raises(ValueError, match="sourcePath cannot be the workspace root"):
        project_init.prepare_project_init(assets, {
            "initId": "plain-1",
            "expectedRevision": revision(assets),
            "draft": {
                "projectId": "plain", "name": "Plain", "mode": "existing",
                "acquisition": "local-existing", "sourcePath": str(assets),
            },
        })
    # 预检只读放行到目录本身，但必须当场说明「这里不能直接接入」，不能等用户点「继续」。
    inspection = project_init.inspect_project_init(assets, {"sourcePath": str(assets)})["source"]
    assert any("所选目录就是项目数据目录本身" in item for item in inspection["warnings"])


def test_manifest_in_subdirectory_is_rejected_at_context_and_prepare(tmp_path: Path):
    """D2：清单在子目录、project.root 解析到工作区根本身 → project_context 与 prepare 都拒。"""
    workspace = tmp_path / "ws"
    workspace.mkdir()
    (workspace / "DEV_WORKSPACE.yaml").write_text("schema_version: 1\nprojects: {}\n", encoding="utf-8")
    sub = workspace / "sub"
    init_project(None, sub, "sub", "Sub", "SUB", None, empty=True, project_root="..")

    with pytest.raises(PathViolation, match="解析到工作区根本身"):
        project_context(sub / "TEST_PROJECT.yaml", workspace_root=workspace)
    with pytest.raises(ValueError, match="解析到工作区根本身"):
        project_init.prepare_project_init(workspace, {
            "initId": "sub-1",
            "expectedRevision": revision(workspace),
            "draft": {
                "projectId": "sub", "name": "Sub", "mode": "existing",
                "acquisition": "local-existing", "sourcePath": str(sub),
            },
        })
    # 预检不拦截，但要把同一份原因说清楚，别让用户点完「继续」才撞墙。
    warning = project_init.inspect_project_init(workspace, {"sourcePath": str(sub)})["source"]["warnings"]
    assert any("解析到工作区根本身" in item for item in warning)


def test_existing_project_without_manifest_only_adds_missing_skeleton(workspace: Path):
    project_root = workspace / "legacy"
    (project_root / "code").mkdir(parents=True)
    app = project_root / "code" / "main.py"
    app.write_text("VALUE = 42\n", encoding="utf-8")
    (project_root / "README.md").write_text("user readme\n", encoding="utf-8")

    prepared = prepare(
        workspace,
        "existing-merge",
        mode="existing",
        acquisition="local-existing",
        sourcePath=str(project_root),
    )
    result = execute(workspace, prepared)

    assert result["state"] == "completed"
    assert app.read_text(encoding="utf-8") == "VALUE = 42\n"
    assert not (project_root / "code" / "docs" / "architecture.md").exists()
    assert (project_root / "README.md").read_text(encoding="utf-8") == "user readme\n"
    assert (project_root / "AGENTS.md").is_file()
    assert (project_root / "workspace" / "TEST_PROJECT.yaml").is_file()
    assert result["requirementPath"] == ""
    legacy_requirements = project_root / "workspace" / "docs" / "功能模块" / "requirements.yaml"
    assert yaml.safe_load(legacy_requirements.read_text(encoding="utf-8"))["requirements"] == []
    assert "code/main.py" not in result["createdFiles"]


def test_clone_creates_separate_code_and_document_git_repositories(workspace: Path, tmp_path: Path):
    remote = make_remote(tmp_path)
    prepared = prepare(
        workspace,
        "remote-1",
        mode="remote-code-separate-docs",
        acquisition="clone",
        projectRoot=str(workspace / "remote-demo"),
        assetsDir="workspace",
        remoteUrl=str(remote),
        branch="main",
        workspaceGit="init",
    )
    result = execute(workspace, prepared)

    project_root = Path(result["projectRoot"])
    assets_dir = Path(result["assetsDir"])
    assert result["state"] == "completed"
    assert (project_root / "code" / "app.txt").read_text(encoding="utf-8") == "remote code\n"
    assert (project_root / "code" / ".git").is_dir()
    assert not (project_root / ".git").exists()
    assert (assets_dir / ".git").is_dir()
    assert "已克隆" in result["sourceStatus"]
    assert result["requirementPath"] == ""
    clone_requirements = assets_dir / "docs" / "功能模块" / "requirements.yaml"
    assert yaml.safe_load(clone_requirements.read_text(encoding="utf-8"))["requirements"] == []
    assert (assets_dir / ".git" / "HEAD").read_text(encoding="utf-8").strip() == "ref: refs/heads/main"


def test_unified_clone_project_root_reuses_embedded_workspace(workspace: Path, tmp_path: Path):
    remote = make_monorepo_remote(tmp_path)
    project_root = workspace / "mono"
    prepared = prepare(
        workspace,
        "mono-1",
        mode="unified",
        acquisition="clone",
        projectRoot=str(project_root),
        assetsDir="workspace",
        remoteUrl=str(remote),
        branch="main",
        remoteLayout="project-root",
        projectGit="skip",
        workspaceGit="skip",
    )
    assert prepared["draft"]["remoteLayout"] == "project-root"
    assert prepared["blockingIssues"] == []
    result = execute(workspace, prepared)

    assert result["state"] == "completed"
    assert (project_root / "code" / "app.py").is_file()
    # 远端自带的 workspace 必须原样复用；不能出现 code/code 或 code/workspace 的嵌套副本。
    assert not (project_root / "code" / "code").exists()
    assert not (project_root / "code" / "workspace").exists()
    assert (project_root / "workspace" / "TEST_PROJECT.yaml").is_file()
    assert len(list((project_root / "workspace").rglob("TEST_PROJECT.yaml"))) == 1
    assert "workspace/TEST_PROJECT.yaml" not in result["createdFiles"]
    assert "workspace/docs/功能模块/notes.md" not in result["createdFiles"]
    assert result["docsStatus"]


def test_unified_existing_project_is_register_only_without_new_workspace(workspace: Path):
    project_root = make_existing_manifest_project(workspace, "reuse")
    before = snapshot(project_root)
    prepared = prepare(
        workspace,
        "reuse-1",
        mode="unified",
        acquisition="empty",
        projectId="reuse",
        projectRoot=str(project_root),
        assetsDir="workspace",
    )
    assert prepared["draft"]["publishStrategy"] == "register-only"
    assert prepared["blockingIssues"] == []
    result = execute(workspace, prepared)

    assert result["state"] == "completed"
    assert result["registered"] is True
    assert result["createdFiles"] == []
    assert snapshot(project_root) == before
    assert any("已有清单项目未改写任何文件" in item for item in result["notExecuted"])


def test_workspace_without_manifest_is_adopted_not_recreated(workspace: Path):
    project_root = workspace / "adopt"
    (project_root / "code").mkdir(parents=True)
    (project_root / "code" / "keep.py").write_text("KEEP = True\n", encoding="utf-8")
    (project_root / "workspace" / "docs").mkdir(parents=True)
    (project_root / "workspace" / "docs" / "keep.md").write_text("# 保留\n", encoding="utf-8")

    prepared = prepare(
        workspace,
        "adopt-1",
        mode="unified",
        acquisition="empty",
        projectId="adopt",
        projectRoot=str(project_root),
        assetsDir="workspace",
    )
    assert prepared["draft"]["publishStrategy"] == "merge"
    assert prepared["draft"]["docsSource"] == "local-existing"
    assert prepared["blockingIssues"] == []
    result = execute(workspace, prepared)

    assert result["state"] == "completed"
    assert (project_root / "code" / "keep.py").read_text(encoding="utf-8") == "KEEP = True\n"
    assert (project_root / "workspace" / "docs" / "keep.md").read_text(encoding="utf-8") == "# 保留\n"
    assert (project_root / "workspace" / "TEST_PROJECT.yaml").is_file()
    assert len(list(project_root.rglob("workspace")) or []) >= 1
    assert result["createdFiles"]
    assert result["registered"] is True


def test_docs_clone_into_wrapper_preserves_manifest_and_origin(workspace: Path, tmp_path: Path):
    code_remote = make_remote(tmp_path)
    docs_remote = make_docs_remote(tmp_path)
    project_root = workspace / "split"
    prepared = prepare(
        workspace,
        "split-1",
        mode="remote-code-separate-docs",
        acquisition="clone",
        projectRoot=str(project_root),
        assetsDir="workspace",
        remoteUrl=str(code_remote),
        branch="main",
        docsSource="clone",
        docsRemoteUrl=str(docs_remote),
        docsBranch="main",
        workspaceGit="preserve",
        projectGit="skip",
    )
    assert prepared["draft"]["docsSource"] == "clone"
    assert prepared["blockingIssues"] == []
    result = execute(workspace, prepared)

    assert result["state"] == "completed"
    assert (project_root / "code" / "app.txt").read_text(encoding="utf-8") == "remote code\n"
    assert (project_root / "workspace" / "TEST_PROJECT.yaml").is_file()
    assert (project_root / "workspace" / "docs" / "功能模块" / "notes.md").is_file()
    assert "workspace/TEST_PROJECT.yaml" not in result["createdFiles"]
    assert "已克隆文档仓库" in result["docsStatus"]
    assert result["gitStatus"]["assets"]["isRepository"] is True


def test_unified_clone_code_only_remote_as_project_root_auto_detects_layout(
    workspace: Path, tmp_path: Path,
):
    remote = make_remote(tmp_path)
    project_root = workspace / "auto-root"
    prepared = prepare(
        workspace,
        "auto-root-1",
        mode="unified",
        acquisition="clone",
        projectRoot=str(project_root),
        assetsDir="workspace",
        remoteUrl=str(remote),
        branch="main",
        remoteLayout="project-root",
    )
    assert prepared["plan"]["analysis"]["layout"] == "pure-code"
    assert prepared["draft"]["remoteLayout"] == "code-only"

    result = execute(workspace, prepared)

    assert result["state"] == "completed"
    assert (project_root / "code" / "app.txt").is_file()
    assert registered_ids(workspace) == ["demo"]


def test_unified_clone_monorepo_as_code_only_auto_detects_project_root(
    workspace: Path, tmp_path: Path,
):
    remote = make_monorepo_remote(tmp_path)
    project_root = workspace / "auto-code-only"
    prepared = prepare(
        workspace,
        "auto-code-only-1",
        mode="unified",
        acquisition="clone",
        projectRoot=str(project_root),
        assetsDir="workspace",
        remoteUrl=str(remote),
        branch="main",
        remoteLayout="code-only",
    )
    assert prepared["plan"]["analysis"]["layout"] == "project-root"
    assert prepared["draft"]["remoteLayout"] == "project-root"

    result = execute(workspace, prepared)

    assert result["state"] == "completed"
    assert (project_root / "code" / "app.py").is_file()
    assert (project_root / "workspace" / "docs" / "功能模块" / "notes.md").is_file()
    assert registered_ids(workspace) == ["demo"]


def test_missing_clone_branch_does_not_register_or_leave_staging(workspace: Path, tmp_path: Path):
    remote = make_remote(tmp_path)
    with pytest.raises(ValueError, match="不存在分支"):
        prepare(
            workspace,
            "remote-bad-branch",
            mode="remote-code-separate-docs",
            acquisition="clone",
            projectRoot=str(workspace / "failed-demo"),
            assetsDir="workspace",
            remoteUrl=str(remote),
            branch="does-not-exist",
        )

    assert registered_ids(workspace) == []
    assert not (workspace / "failed-demo").exists()
    assert not (workspace / ".dev-workbench" / "project-init" / "remote-bad-branch" / "scratch").exists()
    status = get_project_init_status(workspace, {"initId": "remote-bad-branch"})
    assert status["state"] == "failed"


def test_local_existing_code_is_referenced_not_copied(workspace: Path):
    project_root = workspace / "local-demo"
    code = project_root / "code"
    code.mkdir(parents=True)
    (code / "existing.py").write_text("KEEP = True\n", encoding="utf-8")

    prepared = prepare(
        workspace,
        "local-1",
        mode="remote-code-separate-docs",
        acquisition="local-existing",
        projectRoot=str(project_root),
        assetsDir="workspace",
        localCodePath=str(code),
        projectGit="skip",
        workspaceGit="skip",
    )
    result = execute(workspace, prepared)

    assert result["state"] == "completed"
    assert (code / "existing.py").read_text(encoding="utf-8") == "KEEP = True\n"
    manifest = yaml.safe_load((project_root / "workspace" / "TEST_PROJECT.yaml").read_text(encoding="utf-8"))
    assert manifest["source"]["repo"] == "code"
    assert "本地已有代码未被复制或移动，保持原样" in result["notExecuted"]


def test_remote_only_registers_without_local_code_copy(workspace: Path):
    prepared = prepare(
        workspace,
        "remote-only-1",
        mode="remote-code-separate-docs",
        acquisition="remote-only",
        projectRoot=str(workspace / "remote-only"),
        assetsDir="workspace",
        remoteUrl="https://example.test/team/repo.git",
        branch="release",
        projectGit="skip",
        workspaceGit="skip",
    )
    result = execute(workspace, prepared)

    project_root = Path(result["projectRoot"])
    assert result["state"] == "completed"
    assert not (project_root / "code").exists()
    manifest = yaml.safe_load((project_root / "workspace" / "TEST_PROJECT.yaml").read_text(encoding="utf-8"))
    assert manifest["source"]["repo"] == "<远端代码仓库>"
    assert manifest["source"]["remote"] == {"url": "https://example.test/team/repo.git", "branch": "release"}
    assert any("remote-only" in item for item in result["notExecuted"])


@pytest.mark.parametrize(
    ("project_git", "workspace_git", "project_repo", "assets_repo"),
    [
        ("skip", "skip", False, False),
        ("init", "skip", True, False),
        ("skip", "init", False, True),
        ("init", "init", True, True),
        ("preserve", "preserve", False, False),
    ],
)
def test_new_project_git_policies(
    workspace: Path,
    project_git: str,
    workspace_git: str,
    project_repo: bool,
    assets_repo: bool,
):
    prepared = prepare(
        workspace,
        f"git-{project_git}-{workspace_git}",
        mode="unified",
        acquisition="empty",
        projectGit=project_git,
        workspaceGit=workspace_git,
    )
    result = execute(workspace, prepared)
    project_root = Path(result["projectRoot"])
    assets_dir = Path(result["assetsDir"])
    assert (project_root / ".git").is_dir() is project_repo
    assert (assets_dir / ".git").is_dir() is assets_repo


def test_duplicate_project_id_and_path_are_rejected_before_writing(workspace: Path):
    first = prepare(workspace, "first", mode="unified", acquisition="empty")
    execute(workspace, first)
    project_root = Path(first["draft"]["projectRoot"])

    with pytest.raises(ValueError, match="already registered"):
        prepare(workspace, "duplicate-id", mode="unified", acquisition="empty")
    with pytest.raises(ValueError, match="already registered"):
        prepare(
            workspace,
            "duplicate-path",
            mode="unified",
            acquisition="empty",
            projectId="other",
            projectRoot=str(project_root),
            assetsDir="workspace",
        )


def test_non_empty_target_is_blocked_and_not_registered(workspace: Path):
    target = workspace / "occupied"
    target.mkdir()
    (target / "user.txt").write_text("keep\n", encoding="utf-8")
    prepared = prepare(
        workspace,
        "occupied-1",
        mode="unified",
        acquisition="empty",
        projectRoot=str(target),
        assetsDir="workspace",
    )
    assert prepared["blockingIssues"]
    with pytest.raises(ValueError, match="阻塞项"):
        execute(workspace, prepared)
    assert (target / "user.txt").read_text(encoding="utf-8") == "keep\n"
    assert registered_ids(workspace) == []


@pytest.mark.parametrize("project_root", ["../outside", "sub/../../outside"])
def test_project_root_cannot_escape_workspace(workspace: Path, project_root: str):
    with pytest.raises(ValueError, match="unsafe path segment|within the configured workspace"):
        prepare(
            workspace,
            "escape",
            mode="unified",
            acquisition="empty",
            projectRoot=project_root,
            assetsDir="workspace",
        )


def test_execute_is_idempotent_and_cancelled_plans_never_register(workspace: Path):
    prepared = prepare(workspace, "idempotent", mode="unified", acquisition="empty")
    first = execute(workspace, prepared, key="same-key")
    second = execute(workspace, prepared, key="same-key")
    assert second == first
    assert registered_ids(workspace) == ["demo"]
    with pytest.raises(ValueError, match="already"):
        prepare(workspace, "idempotent", mode="unified", acquisition="empty")

    cancelled = prepare(
        workspace,
        "cancelled",
        mode="unified",
        acquisition="empty",
        projectId="cancelled",
        projectRoot=str(workspace / "cancelled"),
        assetsDir="workspace",
    )
    cancel_project_init(workspace, {"initId": cancelled["initId"]})
    result = execute(workspace, cancelled, key="cancel-key")
    assert result["state"] == "cancelled"
    assert result["registered"] is False
    assert not (workspace / "cancelled").exists()
    assert registered_ids(workspace) == ["demo"]


def test_credentials_are_rejected_before_plan_or_status_output(workspace: Path):
    with pytest.raises(ValueError, match="Credential fields"):
        prepare_project_init(workspace, {
            "initId": "credential-plan",
            "expectedRevision": revision(workspace),
            "draft": {
                "mode": "unified",
                "projectId": "demo",
                "name": "Demo",
                "requirementDraft": {"title": "Draft", "token": "never-store-this"},
            },
        })
    assert not (workspace / ".dev-workbench" / "project-init" / "credential-plan").exists()
    assert "never-store-this" not in json.dumps(
        {"workspace": (workspace / "DEV_WORKSPACE.yaml").read_text(encoding="utf-8")},
        ensure_ascii=False,
    )

def make_dir_link(link: Path, target: Path) -> None:
    """Create a directory junction/symlink for path-boundary regression tests."""
    target.mkdir(parents=True, exist_ok=True)
    if os.name == "nt":
        completed = subprocess.run(
            ["cmd", "/c", "mklink", "/J", str(link), str(target)],
            capture_output=True, text=True, encoding="utf-8", errors="replace",
        )
        if completed.returncode != 0:
            raise RuntimeError(completed.stderr or completed.stdout)
        return
    os.symlink(target, link, target_is_directory=True)


def test_registration_rolls_back_exact_manifest_when_completed_status_write_fails(
    workspace: Path, monkeypatch: pytest.MonkeyPatch,
):
    prepared = prepare(workspace, "status-write-failure", mode="unified", acquisition="empty")
    project_root = Path(prepared["draft"]["projectRoot"])
    manifest_before = (workspace / "DEV_WORKSPACE.yaml").read_bytes()
    original_write = project_init._write_json

    def fail_completed_status(path: Path, value: dict) -> None:
        if path.name == "status.json" and value.get("state") == "completed":
            raise OSError("injected status write failure")
        original_write(path, value)

    monkeypatch.setattr(project_init, "_write_json", fail_completed_status)
    with pytest.raises(ValueError, match="injected status write failure"):
        execute(workspace, prepared)

    assert (workspace / "DEV_WORKSPACE.yaml").read_bytes() == manifest_before
    assert registered_ids(workspace) == []
    assert not project_root.exists()


def test_registration_rolls_back_exact_manifest_when_completed_result_write_fails(
    workspace: Path, monkeypatch: pytest.MonkeyPatch,
):
    prepared = prepare(workspace, "result-write-failure", mode="unified", acquisition="empty")
    project_root = Path(prepared["draft"]["projectRoot"])
    manifest_before = (workspace / "DEV_WORKSPACE.yaml").read_bytes()
    original_write = project_init._write_json

    def fail_completed_result(path: Path, value: dict) -> None:
        if path.name == "result.json" and value.get("state") == "completed":
            raise OSError("injected result write failure")
        original_write(path, value)

    monkeypatch.setattr(project_init, "_write_json", fail_completed_result)
    with pytest.raises(ValueError, match="injected result write failure"):
        execute(workspace, prepared)

    assert (workspace / "DEV_WORKSPACE.yaml").read_bytes() == manifest_before
    assert registered_ids(workspace) == []
    assert not project_root.exists()


@pytest.mark.parametrize("acquisition", ["empty", "clone", "remote-only"])
def test_existing_mode_rejects_non_local_acquisition(workspace: Path, acquisition: str):
    source = workspace / "legacy-source"
    source.mkdir()
    (source / "code").mkdir()
    with pytest.raises(ValueError, match="existing mode only supports local-existing"):
        prepare(
            workspace,
            f"existing-invalid-{acquisition}",
            mode="existing",
            acquisition=acquisition,
            sourcePath=str(source),
            remoteUrl="https://example.test/team/repo.git",
        )


def test_remote_mode_rejects_project_level_git_init_and_never_creates_outer_repo(workspace: Path):
    with pytest.raises(ValueError, match="projectGit cannot be init"):
        prepare(
            workspace,
            "remote-project-git",
            mode="remote-code-separate-docs",
            acquisition="remote-only",
            remoteUrl="https://example.test/team/repo.git",
            projectGit="init",
        )

    prepared = prepare(
        workspace,
        "remote-no-outer-git",
        mode="remote-code-separate-docs",
        acquisition="remote-only",
        remoteUrl="https://example.test/team/repo.git",
        projectGit="skip",
    )
    result = execute(workspace, prepared)
    project_root = Path(result["projectRoot"])
    assert result["state"] == "completed"
    assert not (project_root / ".git").exists()


def test_prepare_rejects_assets_dir_junction_replaced_before_execute(workspace: Path, tmp_path: Path):
    prepared = prepare(workspace, "assets-junction", mode="unified", acquisition="empty")
    project_root = Path(prepared["draft"]["projectRoot"])
    assets_dir = Path(prepared["draft"]["assetsDir"])
    outside = tmp_path / "outside-assets"
    project_root.mkdir()
    make_dir_link(assets_dir, outside)

    with pytest.raises(ValueError, match="assetsDir must stay within the configured workspace"):
        execute(workspace, prepared)

    assert registered_ids(workspace) == []
    assert list(outside.iterdir()) == []


def test_project_init_state_junction_outside_workspace_is_rejected(workspace: Path, tmp_path: Path):
    metadata = workspace / ".dev-workbench"
    metadata.mkdir()
    outside = tmp_path / "outside-state"
    make_dir_link(metadata / "project-init", outside)

    with pytest.raises(ValueError, match="junction/symlink"):
        prepare(workspace, "state-junction", mode="unified", acquisition="empty")

    assert list(outside.iterdir()) == []


def test_source_repo_cannot_escape_workspace(workspace: Path):
    with pytest.raises(ValueError, match="sourceRepo"):
        prepare(
            workspace,
            "source-repo-escape",
            mode="remote-code-separate-docs",
            acquisition="remote-only",
            remoteUrl="https://example.test/team/repo.git",
            sourceRepo="../../outside",
        )


def test_scp_like_git_url_is_accepted(workspace: Path):
    prepared = prepare(
        workspace,
        "scp-like-url",
        mode="remote-code-separate-docs",
        acquisition="remote-only",
        remoteUrl="git@github.com:org/repo.git",
        branch="main",
    )
    assert prepared["blockingIssues"] == []
    assert prepared["draft"]["remoteUrl"] == "git@github.com:org/repo.git"
    assert any("http/https" in item for item in prepared["warnings"])


def test_local_existing_merge_initializes_assets_git_only(workspace: Path):
    project_root = workspace / "merge-git"
    code = project_root / "code"
    code.mkdir(parents=True)
    (code / "main.py").write_text("KEEP = True\n", encoding="utf-8")

    prepared = prepare(
        workspace,
        "merge-git-init",
        mode="remote-code-separate-docs",
        acquisition="local-existing",
        projectRoot=str(project_root),
        assetsDir="workspace",
        localCodePath=str(code),
        projectGit="skip",
        workspaceGit="init",
    )
    result = execute(workspace, prepared)

    assert result["state"] == "completed"
    assert (project_root / "workspace" / ".git").is_dir()
    assert not (project_root / ".git").exists()
    assert (code / "main.py").read_text(encoding="utf-8") == "KEEP = True\n"


def test_merge_failure_cleans_only_generated_files_and_empty_dirs(
    workspace: Path, monkeypatch: pytest.MonkeyPatch,
):
    project_root = workspace / "merge-failure"
    code = project_root / "code"
    code.mkdir(parents=True)
    (code / "keep.py").write_text("KEEP = True\n", encoding="utf-8")
    docs = project_root / "workspace" / "docs"
    docs.mkdir(parents=True)
    owned = docs / "user-notes.txt"
    owned.write_text("user-owned\n", encoding="utf-8")

    prepared = prepare(
        workspace,
        "merge-failure",
        mode="remote-code-separate-docs",
        acquisition="local-existing",
        projectRoot=str(project_root),
        assetsDir="workspace",
        localCodePath=str(code),
        projectGit="skip",
        workspaceGit="skip",
    )
    original_merge = project_init._merge_missing

    def fail_after_merge(*args, **kwargs) -> None:
        original_merge(*args, **kwargs)
        generated = project_root / "workspace" / "docs" / "功能模块"
        (generated / "user-during-failure.txt").write_text("preserve me\n", encoding="utf-8")
        raise OSError("injected merge failure")

    monkeypatch.setattr(project_init, "_merge_missing", fail_after_merge)
    with pytest.raises(ValueError, match="injected merge failure"):
        execute(workspace, prepared)

    assert owned.read_text(encoding="utf-8") == "user-owned\n"
    assert (docs / "功能模块" / "user-during-failure.txt").read_text(encoding="utf-8") == "preserve me\n"
    assert not (docs / "功能模块" / "requirements.yaml").exists()
    assert not (project_root / "workspace" / "TEST_PROJECT.yaml").exists()
    assert not (project_root / "AGENTS.md").exists()
    assert (code / "keep.py").read_text(encoding="utf-8") == "KEEP = True\n"
    assert registered_ids(workspace) == []


def test_failed_init_id_can_be_prepared_and_retried(workspace: Path, tmp_path: Path):
    remote = make_remote(tmp_path)
    first = prepare(
        workspace,
        "retry-init",
        mode="remote-code-separate-docs",
        acquisition="clone",
        projectRoot=str(workspace / "retry-demo"),
        assetsDir="workspace",
        remoteUrl=str(remote),
        branch="main",
    )
    blocker = Path(first["draft"]["projectRoot"]) / "keep.txt"
    blocker.write_text("用户在执行前放入的文件\n", encoding="utf-8")
    with pytest.raises(ValueError, match="目标目录非空"):
        execute(workspace, first, key="retry-key-1")
    blocker.unlink()

    second = prepare(
        workspace,
        "retry-init",
        mode="remote-code-separate-docs",
        acquisition="clone",
        projectRoot=str(workspace / "retry-demo"),
        assetsDir="workspace",
        remoteUrl=str(remote),
        branch="main",
    )
    result = execute(workspace, second, key="retry-key-2")

    assert result["state"] == "completed"
    assert registered_ids(workspace) == ["demo"]
    assert (Path(result["projectRoot"]) / "code" / "app.txt").is_file()
    status = get_project_init_status(workspace, {"initId": "retry-init"})
    assert status["state"] == "completed"
    assert status["result"]["idempotencyKey"] == "retry-key-2"


def test_same_init_execution_is_serialized_and_idempotent(
    workspace: Path, monkeypatch: pytest.MonkeyPatch,
):
    prepared = prepare(workspace, "concurrent-init", mode="unified", acquisition="empty")
    original_stage = project_init._stage_publish
    entered = threading.Event()

    def delayed_stage(*args, **kwargs):
        entered.set()
        time.sleep(0.35)
        return original_stage(*args, **kwargs)

    monkeypatch.setattr(project_init, "_stage_publish", delayed_stage)
    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(execute, workspace, prepared, "same-key")
        assert entered.wait(timeout=2)
        second = pool.submit(execute, workspace, prepared, "same-key")
        results = [first.result(timeout=20), second.result(timeout=20)]

    assert results[0] == results[1]
    assert results[0]["state"] == "completed"
    assert results[0]["registered"] is True
    assert registered_ids(workspace) == ["demo"]


def test_conventions_come_from_the_packaged_templates(workspace: Path):
    prepared = prepare(workspace, "conventions-templates", mode="unified", acquisition="empty")

    result = execute(workspace, prepared)

    project_root = Path(result["projectRoot"])
    assets_dir = Path(result["assetsDir"])
    with (project_init._package_templates() / "projects/_template/README.md").open(encoding="utf-8-sig") as stream:
        readme_template = stream.read()
    assert result["state"] == "completed"
    readme = (project_root / "README.md").read_text(encoding="utf-8")
    agents = (project_root / "AGENTS.md").read_text(encoding="utf-8")
    # 三份约定文件都生成，且占位全部替换成真实项目名 / 项目 ID / 资产目录名。
    assert (project_root / "README.md").is_file() and (project_root / "AGENTS.md").is_file()
    assert (assets_dir / "docs" / "产品文档模板.md").is_file()
    for text in (readme, agents):
        assert "{{PROJECT_NAME}}" not in text and "{{PROJECT_ID}}" not in text and "{{ASSETS_DIR}}" not in text
        assert "Demo" in text and "demo" in text
    assert "项目约定" in readme and readme != readme_template
    assert (assets_dir / "docs" / "产品文档模板.md").read_bytes() == (
        project_init._package_templates() / "docs/product-document.md").read_bytes()


def test_existing_conventions_are_not_overwritten(workspace: Path):
    project_root = workspace / "legacy"
    (project_root / "code").mkdir(parents=True)
    (project_root / "README.md").write_text("user readme\n", encoding="utf-8")
    (project_root / "AGENTS.md").write_text("user agents\n", encoding="utf-8")
    prepared = prepare(
        workspace,
        "conventions-merge",
        mode="existing",
        acquisition="local-existing",
        sourcePath=str(project_root),
    )

    result = execute(workspace, prepared)

    assert result["state"] == "completed"
    assert (project_root / "README.md").read_text(encoding="utf-8") == "user readme\n"
    assert (project_root / "AGENTS.md").read_text(encoding="utf-8") == "user agents\n"
    assert "已存在 README.md，未覆盖" in result["warnings"]
    assert "已存在 AGENTS.md，未覆盖" in result["warnings"]
    assert (project_root / "workspace" / "docs" / "产品文档模板.md").is_file()


def test_missing_templates_degrade_to_minimal_text(workspace: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(project_init, "_package_templates", lambda: tmp_path / "no-templates")
    prepared = prepare(workspace, "conventions-fallback", mode="unified", acquisition="empty")

    result = execute(workspace, prepared)

    project_root = Path(result["projectRoot"])
    assert result["state"] == "completed"
    assert (project_root / "README.md").read_text(encoding="utf-8").startswith("# Demo")
    assert any("缺少项目约定模板" in item for item in result["warnings"])
    assert any("产品文档模板" in item for item in result["warnings"])
    assert not (Path(result["assetsDir"]) / "docs" / "产品文档模板.md").exists()

def test_publish_repairs_project_permissions(workspace: Path, monkeypatch):
    calls: list[Path] = []
    original = project_init._restore_project_permissions

    def spy(path: Path) -> bool:
        calls.append(path)
        return original(path)

    monkeypatch.setattr(project_init, "_restore_project_permissions", spy)
    prepared = prepare(
        workspace,
        "permission-1",
        mode="unified",
        acquisition="empty",
        projectGit="skip",
        workspaceGit="skip",
    )
    result = execute(workspace, prepared)

    assert result["state"] == "completed"
    assert calls == [Path(result["projectRoot"])]
    assert not any("目录权限修复失败" in item for item in result["warnings"])


@pytest.mark.skipif(os.name != "nt", reason="Windows ACL only")
def test_permission_helper_reenables_protected_dacl(tmp_path: Path):
    target = tmp_path / "protected"
    target.mkdir()
    subprocess.run(["icacls", str(target), "/inheritance:r"], check=True, capture_output=True)

    def acl_lines(path: Path) -> str:
        completed = subprocess.run(
            ["icacls", str(path)], check=True, capture_output=True,
            # icacls 按控制台代码页输出（中文用户名是 GBK）；按 UTF-8 解码会把用户名变成替换字符，
            # 后续「显式条目属于当前用户」的判断在非 ASCII 用户名机器上必然失败。
            text=True, encoding="oem", errors="replace",
        )
        return completed.stdout

    account = os.environ.get("USERNAME", "")
    # icacls also prints inherited mandatory labels from the SACL. Check DACL protection directly.
    def dacl_protected():
        import ctypes
        from ctypes import wintypes

        security = ctypes.WinDLL("advapi32", use_last_error=True)
        dacl_information = 0x00000004
        se_dacl_protected = 0x1000
        needed = wintypes.DWORD()
        security.GetFileSecurityW(str(target), dacl_information, None, 0, ctypes.byref(needed))
        if not needed.value:
            raise ctypes.WinError(ctypes.get_last_error())
        descriptor = ctypes.create_string_buffer(needed.value)
        if not security.GetFileSecurityW(str(target), dacl_information, descriptor, needed, ctypes.byref(needed)):
            raise ctypes.WinError(ctypes.get_last_error())
        control, revision = wintypes.WORD(), wintypes.DWORD()
        if not security.GetSecurityDescriptorControl(descriptor, ctypes.byref(control), ctypes.byref(revision)):
            raise ctypes.WinError(ctypes.get_last_error())
        return bool(control.value & se_dacl_protected)

    assert dacl_protected()
    assert project_init._restore_project_permissions(target) is True
    after = acl_lines(target)
    assert not dacl_protected()
    if account:
        # icacls 把完全控制显示为 (F)；显式条目不带 (I) 前缀。
        explicit = [
            line for line in after.splitlines()
            if account.casefold() in line.casefold() and "(I)" not in line
        ]
        assert any("(F)" in line for line in explicit), after

# --- status v2 / heartbeat / attempts / recovery / acquisition (2026-11-26) ---


def test_stale_running_status_is_reported_interrupted(workspace: Path):
    state = workspace / ".dev-workbench" / "project-init" / "init-stale"
    state.mkdir(parents=True)
    old = "2026-01-01T00:00:00+00:00"
    (state / "status.json").write_text(json.dumps({
        "initId": "init-stale", "state": "running", "stage": "publishing",
        "stages": ["publishing"], "updatedAt": old, "error": "",
    }), encoding="utf-8")

    status = get_project_init_status(workspace, {"initId": "init-stale"})

    assert status["state"] == "interrupted"
    assert status["inferredState"] == "interrupted"
    assert status["heartbeatAt"] == old
    saved = json.loads((state / "status.json").read_text(encoding="utf-8"))
    assert saved["state"] == "interrupted"


def test_heartbeat_keeps_running_status_fresh(workspace: Path):
    state = workspace / ".dev-workbench" / "project-init" / "init-beat"
    state.mkdir(parents=True)
    (state / "status.json").write_text(json.dumps({
        "schemaVersion": 2, "initId": "init-beat", "state": "running",
        "stage": "acquiring-source", "updatedAt": "2026-01-01T00:00:00+00:00",
        "heartbeatAt": "2026-01-01T00:00:00+00:00",
    }), encoding="utf-8")

    with project_init.Heartbeat(state) as beat:
        beat.touch()

    status = get_project_init_status(workspace, {"initId": "init-beat"})
    assert status["state"] == "running"


def test_interruptible_runner_stops_within_two_seconds(tmp_path: Path):
    cancelled = threading.Event()

    def probe() -> bool:
        return cancelled.is_set()

    threading.Timer(0.3, cancelled.set).start()
    started = time.monotonic()
    with pytest.raises(project_init.InitCancelled):
        project_acquire.run_interruptible(
            [sys.executable, "-c", "import time; time.sleep(30)"],
            cwd=tmp_path, cancel_probe=probe, timeout=60,
        )
    assert time.monotonic() - started <= 2.0


def test_cancel_on_stale_running_attempt_marks_interrupted(workspace: Path):
    state = workspace / ".dev-workbench" / "project-init" / "init-dead"
    state.mkdir(parents=True)
    (state / "status.json").write_text(json.dumps({
        "schemaVersion": 2, "initId": "init-dead", "attempt": 1, "state": "running",
        "stage": "acquiring-source", "pid": 0,
        "updatedAt": "2026-01-01T00:00:00+00:00", "heartbeatAt": "2026-01-01T00:00:00+00:00",
    }), encoding="utf-8")

    status = cancel_project_init(workspace, {"initId": "init-dead"})

    assert status["state"] == "interrupted"
    assert "心跳" in status["error"] or "响应" in status["error"]


def test_each_execution_creates_an_attempt_record(workspace: Path):
    prepared = prepare(workspace, "init-attempt", mode="unified", acquisition="empty")
    execute(workspace, prepared)
    base = workspace / ".dev-workbench" / "project-init" / "init-attempt"
    assert (base / "attempts" / "1" / "plan.json").is_file()
    assert (base / "attempts" / "1" / "result.json").is_file()
    index = json.loads((base / "attempts" / "index.json").read_text(encoding="utf-8"))
    assert index["attempts"][-1]["attempt"] == 1
    assert index["attempts"][-1]["state"] == "completed"


def test_attempt_index_keeps_only_twenty_summaries(workspace: Path):
    state = workspace / ".dev-workbench" / "project-init" / "init-many"
    (state / "attempts").mkdir(parents=True)
    old = {"attempts": [{"attempt": number, "state": "failed"} for number in range(1, 21)]}
    (state / "attempts" / "index.json").write_text(json.dumps(old), encoding="utf-8")

    project_init._record_attempt_index(state, {"attempt": 21, "state": "failed"})

    index = json.loads((state / "attempts" / "index.json").read_text(encoding="utf-8"))["attempts"]
    assert len(index) == 20
    assert index[-1]["attempt"] == 21
    assert index[0]["attempt"] == 2


def test_recovery_preserves_when_attempt_record_is_missing(workspace: Path):
    state = workspace / ".dev-workbench" / "project-init" / "init-lost"
    state.mkdir(parents=True)
    (state / "status.json").write_text(json.dumps({
        "initId": "init-lost", "state": "interrupted", "stage": "publishing",
        "updatedAt": "2026-01-01T00:00:00+00:00",
    }), encoding="utf-8")

    recovery = project_init.inspect_project_init_recovery(workspace, {"initId": "init-lost"})

    assert recovery["recommended"] == "preserve"


def test_resolve_cleanup_removes_only_recorded_paths(workspace: Path):
    prepared = prepare(workspace, "init-cleanup", mode="unified", acquisition="empty")
    project_root = Path(prepared["draft"]["projectRoot"])
    project_root.mkdir(parents=True)
    (project_root / "user.txt").write_text("keep\n", encoding="utf-8")
    (project_root / "README.md").write_text("generated\n", encoding="utf-8")
    state = workspace / ".dev-workbench" / "project-init" / "init-cleanup"
    attempt_dir = state / "attempts" / "1"
    attempt_dir.mkdir(parents=True)
    (attempt_dir / "plan.json").write_text(json.dumps(prepared["plan"]), encoding="utf-8")
    (attempt_dir / "result.json").write_text(json.dumps({
        "state": "failed", "published": False, "registered": False,
        "projectRoot": str(project_root), "createdFiles": ["README.md"],
        "createdDirs": [],
    }), encoding="utf-8")
    (state / "status.json").write_text(json.dumps({
        "schemaVersion": 2, "initId": "init-cleanup", "attempt": 1,
        "state": "failed", "stage": "registering", "updatedAt": project_init._now(),
    }), encoding="utf-8")

    recovery = project_init.inspect_project_init_recovery(workspace, {"initId": "init-cleanup"})
    assert recovery["recommended"] == "cleanup"

    project_init.resolve_project_init_recovery(
        workspace, {"initId": "init-cleanup", "action": "cleanup"},
    )

    assert not (project_root / "README.md").exists()
    assert (project_root / "user.txt").is_file()


def test_clone_analysis_detects_layouts(workspace: Path, tmp_path: Path):
    pure = prepare(workspace, "init-pure", mode="unified", acquisition="clone",
                   remoteUrl=str(make_remote(tmp_path)), projectGit="skip")
    assert pure["plan"]["analysis"]["layout"] == "pure-code"
    assert pure["plan"]["analysis"]["hasGit"] is True

    mono = prepare(workspace, "init-mono", mode="unified", acquisition="clone",
                   remoteUrl=str(make_monorepo_remote(tmp_path)), projectGit="preserve")
    assert mono["plan"]["analysis"]["layout"] == "project-root"
    assert mono["plan"]["analysis"]["hasWorkspace"] is True


def test_clone_analysis_detects_workspace_only(workspace: Path, tmp_path: Path):
    remote = tmp_path / "docs-only-source"
    remote.mkdir()
    init_project(None, remote / "workspace", "demo", "Demo", "DEMO", None,
                 empty=True, project_root="..")
    (remote / "workspace" / "docs" / "功能模块" / "notes.md").write_text("# notes\n", encoding="utf-8")
    git(remote, "init", "-b", "main")
    git(remote, "config", "user.email", "init@example.test")
    git(remote, "config", "user.name", "Project Init Test")
    git(remote, "add", ".")
    git(remote, "commit", "-m", "docs only")

    prepared = prepare(workspace, "init-docs", mode="unified", acquisition="clone",
                       remoteUrl=str(remote), projectGit="skip")

    analysis = prepared["plan"]["analysis"]
    assert analysis["layout"] == "workspace-only"
    assert analysis["hasCode"] is False


def test_execute_moves_acquired_tree_without_second_clone(
    workspace: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
):
    prepared = prepare(workspace, "init-move", mode="unified", acquisition="clone",
                       remoteUrl=str(make_remote(tmp_path)), projectGit="skip")
    assert prepared["plan"]["analysis"]["layout"] == "pure-code"

    def forbid_clone(*args, **kwargs):
        raise AssertionError("execute 不应再次克隆")

    monkeypatch.setattr(project_init, "_clone_code", forbid_clone)
    result = execute(workspace, prepared)

    assert result["state"] == "completed"
    project_root = workspace / "demo"
    assert (project_root / "code" / "app.txt").is_file()
    assert not (project_root / ".dev-workbench-acquire-init-move").exists()
