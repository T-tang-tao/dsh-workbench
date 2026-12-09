from types import SimpleNamespace
from pathlib import Path
import json
import subprocess
import sys

import pytest

from dev_workbench.test_assets import operate_test_asset as operate


def fixture(tmp_path):
    (tmp_path / "testcases").mkdir()
    (tmp_path / "test_data").mkdir()
    (tmp_path / "product.py").write_text("product")
    return SimpleNamespace(project_dir=tmp_path, manifest={
        "assets": {"cases": "testcases"}, "data": {"directory": "test_data"},
    })


def test_scoped_script_and_data_support_compare_and_swap(tmp_path):
    ctx = fixture(tmp_path)
    script = {"kind": "script", "path": "test_example.py"}
    assert operate(ctx, {**script, "action": "read"})["revision"] == "missing"
    new = operate(ctx, {**script, "action": "write", "expectedRevision": "missing", "text": "def test_it():\n    assert True\n"})
    assert operate(ctx, {**script, "action": "read"})["revision"] == new["revision"]
    with pytest.raises(ValueError, match="revision"):
        operate(ctx, {**script, "action": "write", "expectedRevision": "missing", "text": "overwrite"})
    operate(ctx, {"kind": "data", "path": "fixture.json", "action": "write", "expectedRevision": "missing", "text": "{}"})
    assert (tmp_path / "test_data/fixture.json").read_text() == "{}"
    assert (tmp_path / "product.py").read_text() == "product"


@pytest.mark.parametrize("path", ["../product.py", "C:/product.py", "x.py:stream", ".git/config.py", "file.json"])
def test_rejects_paths_outside_the_declared_asset_type(tmp_path, path):
    ctx = fixture(tmp_path)
    with pytest.raises(ValueError):
        operate(ctx, {"kind": "script", "path": path, "action": "write", "expectedRevision": "missing", "text": "no"})
    assert (tmp_path / "product.py").read_text() == "product"


def test_rejects_a_project_wide_asset_root(tmp_path):
    ctx = fixture(tmp_path)
    ctx.manifest["assets"]["cases"] = "."
    with pytest.raises(ValueError):
        operate(ctx, {"kind": "script", "path": "product.py", "action": "read"})


def test_rejects_link_to_a_product_file(tmp_path):
    ctx = fixture(tmp_path)
    target = tmp_path / "testcases/test_link.py"
    target.hardlink_to(tmp_path / "product.py")
    with pytest.raises(ValueError, match="unlinked"):
        operate(ctx, {"kind": "script", "path": target.name, "action": "read"})


def test_environment_registry_is_not_a_test_fixture(tmp_path):
    ctx = fixture(tmp_path)
    environment = tmp_path / "test_data/env-uat.yaml"
    environment.write_text("http: {}")
    request = {"kind": "data", "path": environment.name}
    with pytest.raises(ValueError, match="Environment"):
        operate(ctx, {**request, "action": "read"})
    with pytest.raises(ValueError, match="Environment"):
        operate(ctx, {**request, "action": "write", "expectedRevision": "missing", "text": "{}"})


def test_cli_write_uses_registered_project(tmp_path):
    workspace = tmp_path
    project = workspace / "demo"
    project.mkdir()
    fixture(project)
    (workspace / "DEV_WORKSPACE.yaml").write_text("schema_version: 2\nprojects: {demo: {path: demo}}\n", encoding="utf-8")
    (project / "TEST_PROJECT.yaml").write_text(
        "schema_version: 2\nproject: {id: demo, root: .}\nassets: {cases: testcases}\n"
        "execution: {test_entry: testcases}\ndata: {directory: test_data}\n", encoding="utf-8",
    )
    cli = Path(__file__).resolve().parents[2] / "packages/dev-workbench/runtime/cli.py"
    payload = {"kind": "script", "action": "write", "path": "test_generated.py",
               "expectedRevision": "missing", "text": "def test_generated(): assert True\n"}
    result = subprocess.run(
        [sys.executable, str(cli), "scoped-test-asset", "--workspace", str(workspace), "--project", "demo", "--input", "--json"],
        input=json.dumps(payload), text=True, encoding="utf-8", capture_output=True, timeout=15,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert len(json.loads(result.stdout)["revision"]) == 64
    assert (project / "testcases/test_generated.py").read_text() == payload["text"]
