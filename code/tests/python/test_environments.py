"""Environment authoring keeps raw project YAML and uses the execution lease."""
from pathlib import Path
import json

import pytest
import yaml

from fixture_workspace import build_workspace
from runner.project import resolve_project
from dev_workbench.environments import environment_document, environment_view, list_environments, mutate_environment
from dev_workbench.projects import project_lease, preview_project


@pytest.fixture
def workspace(tmp_path):
    return build_workspace(tmp_path / "workspace")


def context(workspace):
    return resolve_project(workspace=Path(workspace), project="demo")


def mutate(workspace, operation, identity, **values):
    return mutate_environment(workspace, "demo", {"operation": operation, "id": identity,
                              "expectedRevision": environment_view(context(workspace))["revision"], **values})


def test_read_and_save_keep_unknown_values_plaintext_and_placeholders(workspace):
    path = context(workspace).project_dir / "test_data/env-mock.yaml"
    raw = '# retained on raw save\nhttp:\n  base_url: ${BASE_URL}\nauth:\n  password: plain-test-value\ncustom:\n  nested: [one, two]\n'
    path.write_bytes(raw.encode("utf-8"))
    document = environment_document(context(workspace), "mock")
    assert document["raw"] == raw and json.loads(document["dataJson"])["auth"]["password"] == "plain-test-value"
    assert json.loads(document["dataJson"])["http"]["base_url"] == "${BASE_URL}"
    assert not document["error"]
    saved = mutate(workspace, "save", "mock", raw=raw + "extra: ${OTHER}\n")
    assert saved["revision"] != document["revision"]
    assert path.read_text(encoding="utf-8") == raw + "extra: ${OTHER}\n"


def test_bad_yaml_is_editable_without_breaking_other_environment(workspace):
    path = context(workspace).project_dir / "test_data/env-mock.yaml"
    path.write_bytes(b"http: [broken\n")
    view = environment_view(context(workspace))
    bad = next(row for row in view["environments"] if row["id"] == "mock")
    assert bad["error"]
    assert len(list_environments(context(workspace))) == 2
    document = environment_document(context(workspace), "mock")
    assert document["raw"] == "http: [broken\n" and document["dataJson"] == "" and document["error"]
    assert json.loads(environment_document(context(workspace), "alternate")["dataJson"])["http"]
    mutate(workspace, "save", "mock", raw="http: {}\n")
    assert not environment_document(context(workspace), "mock")["error"]


def test_create_copy_change_default_delete_are_revision_checked(workspace):
    initial = environment_view(context(workspace))
    created = mutate(workspace, "create", "qa", raw="variables: {region: test}\nhttp: {base_url: 'http://[::1]:8080'}\n")
    assert {row["id"] for row in created["environments"]} == {"mock", "alternate", "qa"}
    mutate(workspace, "copy", "qa-copy", sourceId="qa")
    assert environment_document(context(workspace), "qa-copy")["raw"] == environment_document(context(workspace), "qa")["raw"]
    changed = mutate(workspace, "default", "qa")
    assert changed["defaultEnv"] == "qa"
    assert next(row for row in changed["environments"] if row["id"] == "qa")["isDefault"]
    assert yaml.safe_load(context(workspace).manifest_path.read_bytes())["execution"]["default_env"] == "qa"
    mutate(workspace, "delete", "qa-copy")
    assert not (context(workspace).project_dir / "test_data/env-qa-copy.yaml").exists()
    with pytest.raises(ValueError, match="revision"):
        mutate_environment(workspace, "demo", {"operation": "save", "id": "qa", "raw": "{}", "expectedRevision": initial["revision"]})


@pytest.mark.parametrize("identity", ["../outside", "a/b", "CON", "nul", "bad.", "", "a:b", "a\\b"])
def test_unsafe_ids_reject_without_environment_write(workspace, identity):
    root = context(workspace).project_dir
    before = {path.name: path.read_bytes() for path in (root / "test_data").glob("env-*.yaml")}
    with pytest.raises(ValueError, match="环境标识"):
        mutate(workspace, "create", identity, raw="{}")
    assert {path.name: path.read_bytes() for path in (root / "test_data").glob("env-*.yaml")} == before


def test_last_environment_default_and_duplicate_ids_are_protected(workspace):
    with pytest.raises(ValueError, match="default"):
        mutate(workspace, "delete", "mock")
    with pytest.raises(ValueError, match="环境已存在"):
        mutate(workspace, "create", "Mock", raw="{}")
    mutate(workspace, "delete", "alternate")
    with pytest.raises(ValueError, match="one|default"):
        mutate(workspace, "delete", "mock")


@pytest.mark.parametrize("raw", ["- item\n", "null\n", "http: [invalid\n"])
def test_invalid_yaml_never_replaces_existing_bytes(workspace, raw):
    path = context(workspace).project_dir / "test_data/env-mock.yaml"
    before = path.read_bytes()
    with pytest.raises(ValueError, match="YAML|object"):
        mutate(workspace, "save", "mock", raw=raw)
    assert path.read_bytes() == before


def test_environment_mutation_respects_execution_project_lease(workspace):
    before = environment_view(context(workspace))["revision"]
    with project_lease(workspace, "demo"):
        with pytest.raises(ValueError, match="busy"):
            mutate(workspace, "save", "mock", raw="{}")
    assert environment_view(context(workspace))["revision"] == before


def test_external_edit_before_commit_is_preserved(workspace, monkeypatch):
    from dev_workbench import environments
    path = context(workspace).project_dir / "test_data/env-mock.yaml"
    original = environments._atomic_write
    def changed_before_write(target, raw, check, *, create=False):
        path.write_text("owner: external\n", encoding="utf-8")
        return original(target, raw, check, create=create)
    monkeypatch.setattr(environments, "_atomic_write", changed_before_write)
    with pytest.raises(ValueError, match="revision"):
        mutate(workspace, "save", "mock", raw="owner: local\n")
    assert path.read_text(encoding="utf-8") == "owner: external\n"
    assert not list(path.parent.glob(".environment-*.tmp"))


def test_preview_requires_valid_default_environment_and_includes_all_env_bytes(workspace):
    root = context(workspace).project_dir
    before = preview_project(workspace, {"path": str(root)})["revision"]
    (root / "test_data/env-alternate.yaml").write_text("custom: changed\n", encoding="utf-8")
    assert preview_project(workspace, {"path": str(root)})["revision"] != before
    (root / "test_data/env-mock.yaml").write_text("- broken-default\n", encoding="utf-8")
    with pytest.raises(ValueError, match="environment|object"):
        preview_project(workspace, {"path": str(root)})


def test_incomplete_configuration_can_be_registered_without_probe(workspace):
    root = context(workspace).project_dir
    (root / "test_data/env-mock.yaml").write_text("http:\n  base_url: ${TODO}\ndb:\n  host: ''\n", encoding="utf-8")
    assert preview_project(workspace, {"path": str(root)})["project"]["id"] == "demo"
