"""Project lifecycle operates on real external workspaces without deleting assets."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
import subprocess
import sys
import time

import pytest
import yaml

from dev_workbench.cli import workspace_view

CLI = Path(__file__).resolve().parents[2] / "packages/dev-workbench/runtime/cli.py"


@pytest.fixture
def workspace(tmp_path):
    root = tmp_path / "workspace"
    root.mkdir()
    (root / "DEV_WORKSPACE.yaml").write_text("schema_version: 2\nprojects: {}\n", encoding="utf-8")
    return root


def call(root, operation, payload=None, project=None):
    command = [sys.executable, str(CLI), operation, "--workspace", str(root), "--json"]
    if project:
        command.extend(["--project", project])
    if payload is not None:
        command.append("--input")
    result = subprocess.run(command, input=json.dumps(payload) if payload is not None else None,
                            capture_output=True, text=True, encoding="utf-8")
    value = json.loads(result.stdout)
    return result.returncode, value


def revision(root):
    return hashlib.sha256((root / "DEV_WORKSPACE.yaml" if root.is_dir() else root).read_bytes()).hexdigest()


def create(root, identity="billing", **extra):
    return call(root, "create-project", {"expectedRevision": revision(root), "id": identity, "name": "Billing", **extra})


def snapshot(root):
    return {str(path.relative_to(root)): path.read_bytes() for path in root.rglob("*") if path.is_file()}


def test_empty_create_builds_code_workspace_skeleton_and_project_root(workspace):
    assert workspace_view(workspace)["revision"] == revision(workspace)
    rc, result = create(workspace)
    assert rc == 0, result
    project_root = (workspace / "billing").resolve()
    workspace_dir = project_root / "workspace"
    assert result["projects"] == [{
        "id": "billing",
        "name": "Billing",
        "path": str(workspace_dir),
        "projectRoot": str(project_root),
    }]
    assert result["revision"] == revision(workspace)
    assert (project_root / "code/README.md").is_file()
    assert (workspace_dir / "TEST_PROJECT.yaml").is_file()
    assert (workspace_dir / "docs/功能模块").is_dir()
    assert (workspace_dir / "testcases").is_dir()
    assert (workspace_dir / "automation").is_dir()
    assert (workspace_dir / "test_data").is_dir()
    assert (workspace_dir / "reports").is_dir()
    rc, overview = call(workspace, "overview", {"projectIds": ["billing"]})
    assert rc == 0 and not overview["errors"], overview
    assert set(overview["summary"].values()) == {0}
    rc, assets = call(workspace, "assets", project="billing")
    assert rc == 0 and not assets["errors"], assets
    assert (workspace_dir / "test_data/env-test.yaml").is_file()
    assert (workspace_dir / "conftest.py").is_file()
    scaffold_conftest = (workspace_dir / "conftest.py").read_text(encoding="utf-8")
    assert "utils.project_cases" in scaffold_conftest, (
        "新建项目的 conftest 必须注册 utils.project_cases，否则 @pytest.mark.case_data 失效、"
        "business_case 成为未知 fixture"
    )
    assert not list(workspace_dir.rglob("test_*.py"))
    template_conftest = (CLI.parent.parent / "templates/projects/_template/conftest.py").read_text(encoding="utf-8")
    assert "utils.project_cases" in template_conftest, (
        "模板项目的 conftest 必须注册 utils.project_cases，否则从模板初始化的项目 @pytest.mark.case_data 失效"
    )
    manifest = yaml.safe_load((workspace_dir / "TEST_PROJECT.yaml").read_text(encoding="utf-8"))
    assert manifest["project"]["root"] == ".."
    assert manifest["source"]["repo"] == "code"
    for path in manifest["assets"].values():
        assert (workspace_dir / path).exists(), path


def test_project_root_defaults_to_asset_directory(workspace):
    """未声明 project.root 时项目根就是资产目录本身。"""
    rc, result = create(workspace, path="single")
    assert rc == 0, result
    assert result["projects"][0]["path"] == str((workspace / "single").resolve())
    assert result["projects"][0]["projectRoot"] == str((workspace / "single").resolve())


def test_project_root_allows_one_leading_parent(workspace):
    """<项目>/workspace/TEST_PROJECT.yaml 用 project.root: ".." 指向 <项目>/。"""
    rc, result = create(workspace)
    assert rc == 0, result
    manifest = yaml.safe_load((workspace / "billing/workspace/TEST_PROJECT.yaml").read_text(encoding="utf-8"))
    assert manifest["project"]["root"] == ".."
    assert result["projects"][0]["projectRoot"] == str((workspace / "billing").resolve())


@pytest.mark.parametrize("value", ["../..", "a/../..", "/absolute", "..\\..", "../..\\code", "a\\..", "C:\\absolute", "C:relative", "\\\\server\\share", "\\rooted"])
def test_project_root_rejects_escaping_forms(workspace, value):
    """多层上跳、绝对路径都必须在预览阶段被拒绝。"""
    rc, _ = create(workspace)
    assert rc == 0
    manifest_path = workspace / "billing/workspace/TEST_PROJECT.yaml"
    manifest = yaml.safe_load(manifest_path.read_text(encoding="utf-8"))
    manifest["project"]["root"] = value
    manifest_path.write_text(yaml.safe_dump(manifest), encoding="utf-8")
    rc, value = call(workspace, "preview-project", {"path": str(workspace / "billing/workspace")})
    assert rc != 0 and value["errors"], value


def test_project_root_escaping_the_workspace_root_is_rejected(workspace):
    """项目根必须落在工作区根内，越界一律拒绝。"""
    rc, _ = create(workspace)
    assert rc == 0
    manifest_path = workspace / "billing/workspace/TEST_PROJECT.yaml"
    manifest = yaml.safe_load(manifest_path.read_text(encoding="utf-8"))
    manifest["project"]["root"] = "../.."
    manifest_path.write_text(yaml.safe_dump(manifest), encoding="utf-8")
    rc, value = call(workspace, "preview-project", {"path": str(workspace / "billing/workspace")})
    assert rc != 0 and value["errors"], value


def test_missing_workspace_manifest_reports_the_absolute_path(tmp_path):
    missing = tmp_path / "no-workspace"
    missing.mkdir()
    rc, value = call(missing, "workspace")
    assert rc != 0 and value["errors"], value
    assert str((missing / "DEV_WORKSPACE.yaml").resolve()) in value["errors"][0]


def test_external_preview_remove_reconnect_preserves_every_file(workspace, tmp_path):
    external = tmp_path / "external assets"
    rc, value = create(workspace, path=str(external))
    assert rc == 0, value
    impact = external / "test_data/impact.json"
    source = {"url": "https://example.test/team/repo.git", "branch": "main", "credentialId": "credential-reference",
              "scheduleEnabled": True, "scheduleTime": "11:30"}
    impact.write_text(json.dumps({"source": source, "cursor": "retained-cursor"}), encoding="utf-8")
    (external / "reports/run").mkdir(parents=True)
    (external / "reports/run/evidence.json").write_text('{"passed":true}', encoding="utf-8")
    before = snapshot(external)
    rc, removed = call(workspace, "remove-project", {"expectedRevision": revision(workspace), "projectId": "billing"})
    assert rc == 0 and removed["projects"] == [], removed
    assert snapshot(external) == before
    rc, preview = call(workspace, "preview-project", {"path": str(external / "TEST_PROJECT.yaml")})
    assert rc == 0 and preview["source"] == source, preview
    assert preview["project"]["id"] == "billing"
    assert snapshot(external) == before
    rc, registered = call(workspace, "register-project", {"expectedRevision": revision(workspace), "path": str(external), "projectRevision": preview["revision"]})
    assert rc == 0 and registered["projects"][0]["path"] == str(external), registered
    assert snapshot(external) == before


@pytest.mark.parametrize("identity", ["../escape", "con", "COM1", "nul.txt", "bad.", "a/b", "a\\b", "bad:drive", "", ".."])
def test_unsafe_id_never_writes_project(workspace, identity):
    before = (workspace / "DEV_WORKSPACE.yaml").read_bytes()
    rc, result = create(workspace, identity)
    assert rc != 0 and result["errors"]
    assert (workspace / "DEV_WORKSPACE.yaml").read_bytes() == before
    assert sorted(item.name for item in workspace.iterdir()) == ["DEV_WORKSPACE.yaml"]


@pytest.mark.parametrize("path", ["../escape", "projects/../escape", "projects/CON", "projects/bad.", "projects/stream:payload"])
def test_unsafe_target_path_rejected(workspace, path):
    rc, result = create(workspace, path=path)
    assert rc != 0 and result["errors"]


def test_posix_absolute_path_validation_accepts_native_and_rejects_foreign_windows_paths():
    from dev_workbench.projects import _validate_path
    _validate_path("/tmp/external project", windows_host=False)
    _validate_path("relative/project", windows_host=False)
    for value in ("C:\\external", "\\\\server\\share\\external", "\\external"):
        with pytest.raises(ValueError, match="Windows"):
            _validate_path(value, windows_host=False)


def test_nonempty_target_and_stale_revision_are_not_modified(workspace):
    target = workspace / "owned"
    target.mkdir()
    (target / "keep.txt").write_text("user-owned", encoding="utf-8")
    rc, result = create(workspace, path="owned")
    assert rc != 0 and result["errors"]
    assert snapshot(target) == {"keep.txt": b"user-owned"}
    old = revision(workspace)
    assert create(workspace)[0] == 0
    rc, result = call(workspace, "create-project", {"expectedRevision": old, "id": "stale", "name": "Stale"})
    assert rc != 0 and "revision" in result["errors"][0].lower()
    assert not (workspace / "stale").exists()


def test_duplicate_ids_disabled_and_resolved_paths_are_rejected(workspace):
    assert create(workspace)[0] == 0
    project = workspace / "billing/workspace"
    rc, preview = call(workspace, "preview-project", {"path": str(project)})
    assert rc == 0, preview
    manifest_path = workspace / "DEV_WORKSPACE.yaml"
    value = yaml.safe_load(manifest_path.read_text(encoding="utf-8"))
    value["projects"]["billing"]["enabled"] = False
    manifest_path.write_text(yaml.safe_dump(value), encoding="utf-8")
    rc, result = call(workspace, "register-project", {"expectedRevision": revision(workspace), "path": str(project), "projectRevision": preview["revision"]})
    assert rc != 0 and result["errors"]
    rc, result = create(workspace, "billing", path="different")
    assert rc != 0 and result["errors"]
    # A different registration key referencing the same resolved directory must also block reuse.
    value["projects"] = {"alias": {"enabled": False, "path": "billing/workspace/TEST_PROJECT.yaml"}}
    manifest_path.write_text(yaml.safe_dump(value), encoding="utf-8")
    rc, result = create(workspace, "different", path=str(project))
    assert rc != 0 and "registered" in result["errors"][0].lower()


def test_registration_rechecks_project_manifest_and_scan_configuration(workspace):
    assert create(workspace)[0] == 0
    project = workspace / "billing/workspace"
    assert call(workspace, "remove-project", {"expectedRevision": revision(workspace), "projectId": "billing"})[0] == 0
    _, preview = call(workspace, "preview-project", {"path": str(project)})
    (project / "test_data/impact.json").write_text('{"source":{"scheduleEnabled":true}}', encoding="utf-8")
    rc, value = call(workspace, "register-project", {"expectedRevision": revision(workspace), "path": str(project), "projectRevision": preview["revision"]})
    assert rc != 0 and "revision" in value["errors"][0].lower()
    assert workspace_view(workspace)["projects"] == []


def test_preview_rejects_scan_configuration_changed_during_read(workspace, monkeypatch):
    from dev_workbench import impact, projects
    assert create(workspace)[0] == 0
    project = workspace / "billing/workspace"
    config = project / "test_data/impact.json"
    config.write_text('{"source":{"scheduleEnabled":false}}', encoding="utf-8")
    original = impact.impact_view
    calls = 0
    def changed_after_read(context):
        nonlocal calls
        result = original(context)
        calls += 1
        if calls == 2:
            config.write_text('{"source":{"scheduleEnabled":true}}', encoding="utf-8")
        return result
    monkeypatch.setattr(impact, "impact_view", changed_after_read)
    with pytest.raises(ValueError, match="revision"):
        projects.preview_project(workspace, {"path": str(project)})


@pytest.mark.parametrize("field", ["requirements", "defects", "quality_gates", "pretest", "source.remote"])
def test_preview_rejects_malformed_nested_documents_as_json_errors(workspace, field):
    assert create(workspace)[0] == 0
    project = workspace / "billing/workspace"
    manifest_path = project / "TEST_PROJECT.yaml"
    manifest = yaml.safe_load(manifest_path.read_text(encoding="utf-8"))
    if field == "source.remote":
        manifest["source"]["remote"] = ["invalid"]
        manifest_path.write_text(yaml.safe_dump(manifest), encoding="utf-8")
    else:
        (project / manifest["assets"][field]).write_text("- invalid\n", encoding="utf-8")
    before = snapshot(project)
    rc, value = call(workspace, "preview-project", {"path": str(project)})
    assert rc != 0 and value["errors"], value
    assert field in value["errors"][0]
    assert snapshot(project) == before


def test_creation_failure_has_no_registration_or_published_project(workspace, monkeypatch):
    from dev_workbench import projects
    before = (workspace / "DEV_WORKSPACE.yaml").read_bytes()
    def reject_write(*_):
        raise OSError("simulated workspace replacement failure")
    monkeypatch.setattr(projects, "_atomic_write", reject_write)
    with pytest.raises(OSError, match="simulated"):
        projects.create_project(workspace, {"expectedRevision": revision(workspace), "id": "billing", "name": "Billing"})
    assert (workspace / "DEV_WORKSPACE.yaml").read_bytes() == before
    assert not (workspace / "billing").exists()


def test_mutation_parses_the_same_workspace_bytes_as_its_revision(workspace, monkeypatch):
    from dev_workbench import projects
    path = workspace / "DEV_WORKSPACE.yaml"
    path.write_text("schema_version: 2\nowner: current-value\nprojects: {}\n", encoding="utf-8")
    # A separately loaded document can already be stale when its revision is read.
    monkeypatch.setattr(projects, "load_workspace", lambda _: (path, {"schema_version": 2, "projects": {}}))
    projects.create_project(workspace, {"expectedRevision": revision(workspace), "id": "billing", "name": "Billing"})
    assert yaml.safe_load(path.read_bytes())["owner"] == "current-value"


def test_external_workspace_edit_before_commit_is_preserved(workspace, monkeypatch):
    from dev_workbench import projects
    path = workspace / "DEV_WORKSPACE.yaml"
    old = revision(workspace)
    original = projects._view
    external = b"schema_version: 2\nowner: external-writer\nprojects: {}\n"
    def edit_before_commit(*args):
        value = original(*args)
        path.write_bytes(external)
        return value
    monkeypatch.setattr(projects, "_view", edit_before_commit)
    with pytest.raises(ValueError, match="revision"):
        projects.create_project(workspace, {"expectedRevision": old, "id": "billing", "name": "Billing"})
    assert path.read_bytes() == external
    assert not (workspace / "billing").exists()


def test_atomic_replace_failure_preserves_preexisting_empty_directory(workspace, monkeypatch):
    from dev_workbench import projects
    target = workspace / "empty-owned"
    target.mkdir()
    old = revision(workspace)
    def reject_replace(*_):
        raise OSError("simulated replace failure")
    monkeypatch.setattr(projects.os, "replace", reject_replace)
    with pytest.raises(OSError, match="simulated"):
        projects.create_project(workspace, {"expectedRevision": old, "id": "billing", "name": "Billing", "path": "empty-owned"})
    assert target.is_dir() and not list(target.iterdir())
    assert revision(workspace) == old
    assert not list(workspace.glob(".workspace-*.tmp"))


def test_concurrent_cli_mutations_cannot_lose_a_registration(workspace):
    old = revision(workspace)
    processes = []
    for identity in ("first", "second"):
        process = subprocess.Popen([sys.executable, str(CLI), "create-project", "--workspace", str(workspace), "--input", "--json"],
                                   stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8")
        process.stdin.write(json.dumps({"expectedRevision": old, "id": identity, "name": identity}))
        process.stdin.close()
        process.stdin = None
        processes.append((identity, process))
    results = [(identity, process.returncode, json.loads(output)) for identity, process in processes for output, _ in [process.communicate(timeout=30)]]
    successes = [identity for identity, rc, _ in results if rc == 0]
    assert len(successes) == 1, results
    assert [row["id"] for row in workspace_view(workspace)["projects"]] == successes
    for identity, rc, _ in results:
        assert (workspace / identity).exists() is (rc == 0)


def test_DEV_WORKSPACE_manifest_path_is_resolved_from_parent(workspace):
    rc, result = create(workspace / "DEV_WORKSPACE.yaml")
    assert rc == 0, result
    assert result["workspaceRoot"] == str(workspace)
    assert result["projects"][0]["path"] == str(workspace / "billing/workspace")
    assert result["projects"][0]["projectRoot"] == str(workspace / "billing")


@pytest.mark.parametrize("field,value", [("project", []), ("assets", []), ("execution", []), ("output", [])])
def test_invalid_project_manifest_is_a_json_error_without_writes(workspace, field, value):
    assert create(workspace)[0] == 0
    project = workspace / "billing/workspace"
    assert call(workspace, "remove-project", {"expectedRevision": revision(workspace), "projectId": "billing"})[0] == 0
    manifest = project / "TEST_PROJECT.yaml"
    content = yaml.safe_load(manifest.read_text(encoding="utf-8"))
    content[field] = value
    manifest.write_text(yaml.safe_dump(content), encoding="utf-8")
    before = snapshot(project)
    rc, value = call(workspace, "preview-project", {"path": str(project)})
    assert rc != 0 and value["errors"]
    assert snapshot(project) == before


def test_invalid_asset_shape_prevents_existing_registration(workspace):
    assert create(workspace)[0] == 0
    project = workspace / "billing/workspace"
    assert call(workspace, "remove-project", {"expectedRevision": revision(workspace), "projectId": "billing"})[0] == 0
    (project / "docs/功能模块/requirements.yaml").write_text('requirements: wrong-shape\n', encoding="utf-8")
    rc, value = call(workspace, "preview-project", {"path": str(project)})
    assert rc != 0 and value["errors"]


def test_registration_rechecks_manifest_name(workspace):
    assert create(workspace)[0] == 0
    project = workspace / "billing/workspace"
    assert call(workspace, "remove-project", {"expectedRevision": revision(workspace), "projectId": "billing"})[0] == 0
    _, preview = call(workspace, "preview-project", {"path": str(project)})
    manifest = project / "TEST_PROJECT.yaml"
    manifest.write_text(manifest.read_text(encoding="utf-8").replace("Billing", "Changed"), encoding="utf-8")
    rc, value = call(workspace, "register-project", {"expectedRevision": revision(workspace), "path": str(project), "projectRevision": preview["revision"]})
    assert rc != 0 and "revision" in value["errors"][0].lower()


def test_valid_uppercase_id_works_and_rejects_case_alias(workspace):
    rc, value = create(workspace, "Billing")
    assert rc == 0, value
    rc, value = create(workspace, "billing", path="other")
    assert rc != 0 and "registered" in value["errors"][0].lower()


def test_legacy_initialization_manifest_matches_actual_template_paths(tmp_path):
    from workbench.project import init_project
    template = CLI.parent.parent / "templates/projects/_template"
    manifest = init_project(template, tmp_path / "legacy", "legacy", "Legacy", "LEGACY", None)
    data = yaml.safe_load(manifest.read_text(encoding="utf-8"))
    assert data["execution"]["suites"]["api"] == "testcases"
    assert data["execution"]["suites"]["perf"] == "testcases"
    assert data["assets"]["cases"] == "testcases"
    assert (manifest.parent / data["assets"]["defects"]).is_file()


def test_cli_removal_rejects_project_with_active_analysis(workspace, tmp_path):
    assert create(workspace)[0] == 0
    reports = workspace / "billing/workspace/reports/evidence-run"
    reports.mkdir(parents=True)
    (reports / "run-manifest.json").write_text(json.dumps({"identity": {"project": "billing", "run_id": "evidence-run"}}), encoding="utf-8")
    (reports / "evidence.txt").write_text("preserved evidence", encoding="utf-8")
    started, release = tmp_path / "started", tmp_path / "release"
    script = tmp_path / "active_analysis.py"
    script.write_text('''import sys, time
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from dev_workbench import cli, impact
def analyze(*args, **kwargs):
    Path(sys.argv[3]).touch()
    deadline = time.monotonic() + 15
    while not Path(sys.argv[4]).exists() and time.monotonic() < deadline:
        time.sleep(0.03)
    return {"projectId": "billing"}
impact.analyze = analyze
raise SystemExit(cli.main(["analyze-changes", "--workspace", sys.argv[2], "--project", "billing", "--json"]))
''', encoding="utf-8")
    process = subprocess.Popen([sys.executable, str(script), str(CLI.parent), str(workspace), str(started), str(release)],
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8")
    try:
        deadline = time.monotonic() + 10
        while not started.exists() and process.poll() is None and time.monotonic() < deadline:
            time.sleep(0.03)
        assert started.exists()
        for operation in ("project", "assets", "history"):
            rc, value = call(workspace, operation, project="billing")
            assert rc == 0, (operation, value)
        artifact = subprocess.run([sys.executable, str(CLI), "artifact", "--workspace", str(workspace), "--project", "billing",
                                   "--run-id", "evidence-run", "--name", "evidence.txt", "--json"],
                                  capture_output=True, text=True, encoding="utf-8")
        assert artifact.returncode == 0, artifact.stdout
        assert json.loads(artifact.stdout)["content"] == "preserved evidence"
        old = revision(workspace)
        rc, value = call(workspace, "remove-project", {"expectedRevision": old, "projectId": "billing"})
        assert rc != 0 and "busy" in value["errors"][0].lower(), value
        assert revision(workspace) == old
    finally:
        release.touch()
        output, errors = process.communicate(timeout=20)
    assert process.returncode == 0, (output, errors)
    assert call(workspace, "remove-project", {"expectedRevision": revision(workspace), "projectId": "billing"})[0] == 0# ---------------------------------------------------------------------------
# 移除项目：默认只取消登记；显式 deleteFiles=true 时才删除本地目录。
# 这是破坏性操作，必须逐条锁住安全边界。
# ---------------------------------------------------------------------------
def test_remove_keeps_local_directory_by_default(workspace, tmp_path):
    external = tmp_path / "keep me"
    rc, _ = create(workspace, path=str(external))
    assert rc == 0
    (external / "testcases").mkdir(parents=True, exist_ok=True)
    (external / "testcases/keep.txt").write_text("evidence", encoding="utf-8")
    rc, removed = call(workspace, "remove-project", {"expectedRevision": revision(workspace), "projectId": "billing"})
    assert rc == 0, removed
    assert removed["projects"] == []
    assert "deleted" not in removed, removed
    assert (external / "testcases/keep.txt").read_text(encoding="utf-8") == "evidence"

def test_remove_with_delete_files_removes_local_directory(workspace, tmp_path):
    external = tmp_path / "delete me"
    rc, _ = create(workspace, path=str(external))
    assert rc == 0
    (external / "testcases").mkdir(parents=True, exist_ok=True)
    (external / "testcases/case.txt").write_text("evidence", encoding="utf-8")
    rc, removed = call(workspace, "remove-project",
                       {"expectedRevision": revision(workspace), "projectId": "billing", "deleteFiles": True})
    assert rc == 0, removed
    assert removed["projects"] == []
    assert removed["deleted"] is True
    assert not external.exists(), "本地项目目录应被删除"

def test_delete_files_never_removes_workspace_root(workspace):
    rc, _ = create(workspace)
    assert rc == 0
    # 把项目路径指向工作区根本身：删除必须被拒绝，且登记保持不变。
    manifest = workspace / "DEV_WORKSPACE.yaml"
    data = yaml.safe_load(manifest.read_text(encoding="utf-8"))
    data["projects"]["billing"]["path"] = "."
    manifest.write_text(yaml.safe_dump(data, sort_keys=False), encoding="utf-8")
    rc, removed = call(workspace, "remove-project",
                       {"expectedRevision": revision(workspace), "projectId": "billing", "deleteFiles": True})
    assert rc != 0, removed
    assert workspace.is_dir(), "工作区根目录绝不能被删除"
    assert "billing" in yaml.safe_load(manifest.read_text(encoding="utf-8"))["projects"]

def test_delete_files_allows_registered_external_project(workspace, tmp_path):
    """外部资产目录是受支持的能力：登记在工作区之外的项目同样可被删除。

    这类目录由 DEV_WORKSPACE.yaml 显式登记，删除前已加项目锁并确认无进行中
    传输；因此不因为「不在工作区内」而拒绝，否则与接入外部项目的能力冲突。
    """
    outside = tmp_path / "outside"
    rc, _ = create(workspace, path=str(outside))
    assert rc == 0
    (outside / "asset.txt").write_text("evidence", encoding="utf-8")
    rc, removed = call(workspace, "remove-project",
                       {"expectedRevision": revision(workspace), "projectId": "billing", "deleteFiles": True})
    assert rc == 0, removed
    assert removed["deleted"] is True
    assert not outside.exists(), "已登记的外部项目目录应被删除"


def test_delete_files_refuses_workspace_parent(workspace, tmp_path):
    """工作区的上级目录一旦被删会连带工作区本身，必须拒绝。"""
    rc, _ = create(workspace)
    assert rc == 0
    manifest = workspace / "DEV_WORKSPACE.yaml"
    data = yaml.safe_load(manifest.read_text(encoding="utf-8"))
    data["projects"]["billing"]["path"] = str(workspace.parent)
    manifest.write_text(yaml.safe_dump(data, sort_keys=False), encoding="utf-8")
    rc, removed = call(workspace, "remove-project",
                       {"expectedRevision": revision(workspace), "projectId": "billing", "deleteFiles": True})
    assert rc != 0, removed
    assert workspace.is_dir(), "工作区必须保留"

def test_delete_files_rejects_non_boolean(workspace):
    rc, _ = create(workspace)
    assert rc == 0
    rc, removed = call(workspace, "remove-project",
                       {"expectedRevision": revision(workspace), "projectId": "billing", "deleteFiles": "yes"})
    assert rc != 0, removed
    assert rc != 0 and any("deleteFiles" in message for message in removed["errors"]), removed# ---------------------------------------------------------------------------
# 默认项目目录（projectsRoot）与存量项目迁移。
# ---------------------------------------------------------------------------
def test_create_project_uses_projects_root_when_configured(workspace, tmp_path):
    root = tmp_path / "managed"
    rc, result = create(workspace, projectsRoot=str(root))
    assert rc == 0, result
    expected = (root / "billing").resolve()
    assert result["projects"][0]["path"] == str(expected), result
    assert (expected / "TEST_PROJECT.yaml").is_file()

def test_create_project_falls_back_to_workspace_root_without_root(workspace):
    rc, result = create(workspace)
    assert rc == 0, result
    expected = (workspace / "billing" / "workspace").resolve()
    assert result["projects"][0]["path"] == str(expected), result
    assert result["projects"][0]["projectRoot"] == str((workspace / "billing").resolve())

def test_create_project_accepts_relative_projects_root(workspace):
    rc, result = create(workspace, projectsRoot="managed")
    assert rc == 0, result
    expected = (workspace / "managed" / "billing" / "workspace").resolve()
    assert result["projects"][0]["path"] == str(expected), result

def test_explicit_path_still_wins_over_projects_root(workspace, tmp_path):
    explicit = tmp_path / "explicit"
    root = tmp_path / "managed"
    rc, result = create(workspace, path=str(explicit), projectsRoot=str(root))
    assert rc == 0, result
    assert result["projects"][0]["path"] == str(explicit.resolve()), result

def test_migrate_dry_run_reports_plan_without_touching_files(workspace, tmp_path):
    external = tmp_path / "legacy"
    rc, _ = create(workspace, path=str(external))
    assert rc == 0
    (external / "marker.txt").write_text("keep", encoding="utf-8")
    root = tmp_path / "managed"
    rc, plan = call(workspace, "migrate-projects",
                    {"expectedRevision": revision(workspace), "projectsRoot": str(root), "dryRun": True})
    assert rc == 0, plan
    assert plan["dryRun"] is True and plan["moved"] == []
    assert [row["projectId"] for row in plan["plan"]] == ["billing"]
    assert plan["plan"][0]["status"] == "move"
    assert external.is_dir() and (external / "marker.txt").is_file(), "dry-run 不得改动文件"
    assert not (root / "billing").exists()

def test_migrate_moves_project_and_updates_registration(workspace, tmp_path):
    external = tmp_path / "legacy"
    rc, _ = create(workspace, path=str(external))
    assert rc == 0
    (external / "testcases").mkdir(parents=True, exist_ok=True)
    (external / "testcases/evidence.txt").write_text("must travel", encoding="utf-8")
    root = tmp_path / "managed"
    rc, result = call(workspace, "migrate-projects",
                      {"expectedRevision": revision(workspace), "projectsRoot": str(root), "dryRun": False})
    assert rc == 0, result
    assert result["ok"] is True
    target = (root / "billing").resolve()
    assert not external.exists(), "源目录应已移走"
    assert (target / "testcases/evidence.txt").read_text(encoding="utf-8") == "must travel"
    rc, view = call(workspace, "workspace")
    assert rc == 0 and view["projects"][0]["path"] == str(target), view
    assert view["revision"] == result["revision"]

def test_migrate_reports_conflict_and_moves_nothing(workspace, tmp_path):
    external = tmp_path / "legacy"
    rc, _ = create(workspace, path=str(external))
    assert rc == 0
    root = tmp_path / "managed"
    occupied = root / "billing"
    occupied.mkdir(parents=True)
    (occupied / "someone-else.txt").write_text("occupied", encoding="utf-8")
    rc, result = call(workspace, "migrate-projects",
                      {"expectedRevision": revision(workspace), "projectsRoot": str(root), "dryRun": False})
    assert rc == 0, result
    assert result["ok"] is False
    assert any(item["projectId"] == "billing" for item in result["conflicts"]), result
    assert external.is_dir(), "冲突时源项目必须原地保留"
    assert (occupied / "someone-else.txt").read_text(encoding="utf-8") == "occupied"

def test_migrate_skips_projects_already_in_place(workspace, tmp_path):
    root = tmp_path / "managed"
    rc, created = create(workspace, projectsRoot=str(root))
    assert rc == 0
    rc, result = call(workspace, "migrate-projects",
                      {"expectedRevision": revision(workspace), "projectsRoot": str(root), "dryRun": False})
    assert rc == 0, result
    assert result["moved"] == []
    assert result["skipped"] == ["billing"]

def test_migrate_rejects_missing_projects_root(workspace):
    rc, _ = create(workspace)
    assert rc == 0
    rc, result = call(workspace, "migrate-projects",
                      {"expectedRevision": revision(workspace), "projectsRoot": "", "dryRun": True})
    assert rc != 0, result

def test_migrate_rejects_non_boolean_dry_run(workspace, tmp_path):
    rc, _ = create(workspace)
    assert rc == 0
    rc, result = call(workspace, "migrate-projects",
                      {"expectedRevision": revision(workspace), "projectsRoot": str(tmp_path / "m"), "dryRun": "yes"})
    assert rc != 0 and any("dryRun" in message for message in result["errors"]), result


def test_migrate_stores_workspace_relative_paths(workspace, tmp_path):
    """迁移后的登记与 create_project 保持同一约定：工作区内用相对路径。"""
    external = tmp_path / "legacy"
    rc, _ = create(workspace, path=str(external))
    assert rc == 0
    root = workspace / "managed"
    rc, result = call(workspace, "migrate-projects",
                      {"expectedRevision": revision(workspace), "projectsRoot": str(root), "dryRun": False})
    assert rc == 0 and result["ok"] is True, result
    data = yaml.safe_load((workspace / "DEV_WORKSPACE.yaml").read_text(encoding="utf-8"))
    entry = data["projects"]["billing"]
    stored = entry["path"] if isinstance(entry, dict) else entry
    assert stored == "managed/billing", data
    if isinstance(entry, dict):
        assert entry.get("enabled") is True, "迁移必须保留原有登记结构"


def test_broken_registration_is_skipped_and_disclosed(workspace):
    """一个登记项坏掉不能让整张项目清单失效：跳过并点名，其他项目照常可用。"""
    rc, created = create(workspace)
    assert rc == 0, created
    data = yaml.safe_load((workspace / "DEV_WORKSPACE.yaml").read_text(encoding="utf-8"))
    data["projects"]["ghost"] = {"path": "ghost/workspace", "enabled": True}
    (workspace / "DEV_WORKSPACE.yaml").write_text(
        yaml.safe_dump(data, allow_unicode=True, sort_keys=False), encoding="utf-8")
    view = workspace_view(workspace)
    assert [row["id"] for row in view["projects"]] == ["billing"]
    assert len(view["warnings"]) == 1
    assert "ghost" in view["warnings"][0] and "已跳过" in view["warnings"][0]


def test_create_project_staging_permission_denied_is_not_retried(workspace, monkeypatch):
    """Windows may report W_OK while actual mkdir denies access; fail before publishing."""
    from dev_workbench import projects
    import errno

    manifest = workspace / "DEV_WORKSPACE.yaml"
    before = manifest.read_bytes()
    real_mkdir = projects.os.mkdir
    attempts = []

    def denied(path, *args, **kwargs):
        candidate = Path(path)
        if candidate.parent == workspace and candidate.name.startswith(".project-"):
            attempts.append(candidate)
            if len(attempts) != 1:
                raise AssertionError("permission denial was retried as a name collision")
            raise PermissionError(errno.EACCES, "simulated permission denial", str(candidate))
        return real_mkdir(path, *args, **kwargs)

    monkeypatch.setattr(projects.os, "mkdir", denied)
    with pytest.raises(ValueError, match="项目暂存目录不可写"):
        projects.create_project(workspace, {"expectedRevision": revision(workspace), "id": "denied", "name": "Denied"})
    assert len(attempts) == 1
    assert manifest.read_bytes() == before
    assert not (workspace / "denied").exists()
    assert not list(workspace.glob(".project-*"))


def test_create_project_staging_retries_only_name_collision(workspace, monkeypatch):
    from dev_workbench import projects
    import errno

    real_mkdir = projects.os.mkdir
    attempts = []

    def collide_once(path, *args, **kwargs):
        candidate = Path(path)
        if candidate.parent == workspace and candidate.name.startswith(".project-"):
            attempts.append(candidate)
            if len(attempts) == 1:
                raise FileExistsError(errno.EEXIST, "simulated name collision", str(candidate))
        return real_mkdir(path, *args, **kwargs)

    monkeypatch.setattr(projects.os, "mkdir", collide_once)
    view = projects.create_project(workspace, {"expectedRevision": revision(workspace), "id": "billing", "name": "Billing"})
    assert [row["id"] for row in view["projects"]] == ["billing"]
    assert len(attempts) == 2 and attempts[0] != attempts[1]
    assert not list(workspace.glob(".project-*"))


def test_create_project_staging_collision_retries_are_bounded(workspace, monkeypatch):
    from dev_workbench import projects
    import errno

    before = revision(workspace)
    real_mkdir = projects.os.mkdir
    attempts = []

    def collide(path, *args, **kwargs):
        candidate = Path(path)
        if candidate.parent == workspace and candidate.name.startswith(".project-"):
            attempts.append(candidate)
            if len(attempts) > 3:
                raise AssertionError("staging collision retries are unbounded")
            raise FileExistsError(errno.EEXIST, "simulated name collision", str(candidate))
        return real_mkdir(path, *args, **kwargs)

    monkeypatch.setattr(projects.os, "mkdir", collide)
    with pytest.raises(ValueError, match="无法分配项目暂存目录"):
        projects.create_project(workspace, {"expectedRevision": before, "id": "collision", "name": "Collision"})
    assert len(attempts) == 3
    assert revision(workspace) == before
    assert not (workspace / "collision").exists()
    assert not list(workspace.glob(".project-*"))

@pytest.mark.parametrize("content", ["", "# 留空即视为无额外gate\n"])
def test_preview_accepts_empty_optional_quality_gates_without_rewriting(workspace, content):
    assert create(workspace)[0] == 0
    project = workspace / "billing/workspace"
    manifest = yaml.safe_load((project / "TEST_PROJECT.yaml").read_text(encoding="utf-8"))
    (project / manifest["assets"]["quality_gates"]).write_text(content, encoding="utf-8")
    before = snapshot(project)
    rc, value = call(workspace, "preview-project", {"path": str(project)})
    assert rc == 0, value
    assert value["project"]["id"] == "billing"
    assert snapshot(project) == before
