"""Project overview/review projections and the pytest-only engine boundary."""
from __future__ import annotations

import json
from pathlib import Path
import shutil
import sys
from types import SimpleNamespace

import pytest
import yaml

from runner.project import project_context
from test_assets import asset_project, write_yaml


def test_requirement_functional_and_automation_links_feed_overview(asset_project):
    from dev_workbench.assets import asset_view
    from dev_workbench.automation import save_asset
    from dev_workbench.overview import overview

    workspace, project = asset_project
    context = project_context(project)
    assets = asset_view(context)
    assert assets["summary"]["functionalCases"] == 2
    assert assets["summary"]["pendingReviews"] == 2

    saved_api = save_asset(context, "api", {
        "id": "auth-login", "name": "登录", "module": "auth", "method": "GET", "path": "/login",
        "requestSchemaJson": "{}", "responseSchemaJson": "{}", "source": "manual", "deprecated": False,
    }, assets_revision(context))
    save_asset(context, "api-case", {
        "caseId": "demo_api_auth_login_01", "title": "登录 API", "module": "auth", "apiId": "auth-login",
        "priority": "P1", "requirementIds": ["DEMO-AUTH-001"], "functionalCaseIds": ["demo_auth_login_01"],
        "inputJson": "{}", "assertionsJson": "[]", "reviewed": True, "enabled": True,
    }, saved_api["revision"])

    view = asset_view(context)
    login = next(row for row in view["functionalCases"] if row["caseId"] == "demo_auth_login_01")
    requirement = next(row for row in view["requirements"] if row["id"] == "DEMO-AUTH-001")
    assert login["requirementIds"] == ["DEMO-AUTH-001"]
    assert "demo_api_auth_login_01" in login["automationCaseIds"]
    assert requirement["caseIds"] == ["demo_auth_login_01", "demo_api_auth_login_01"]
    assert view["summary"]["automationCases"] == 2
    assert view["summary"]["apiDefinitions"] == 1
    assert view["summary"]["apiCases"] == 1

    aggregate = overview(workspace, ["demo"])
    assert aggregate["summary"]["functionalCases"] == view["summary"]["functionalCases"]
    assert aggregate["summary"]["automationCases"] == 2
    assert aggregate["summary"]["apiCases"] == 1


def assets_revision(context):
    from dev_workbench.automation import automation_view

    return automation_view(context)["revision"]


def test_functional_review_is_persisted_in_csv(asset_project):
    "P1：评审状态写回功能用例 CSV（唯一真相源），不再落 sidecar。"
    from dev_workbench.assets import asset_view
    from dev_workbench.overview import review_functional

    context = project_context(asset_project[1])
    view = review_functional(context, ["demo_auth_lock_02"], True)
    reviewed = next(row for row in view["functionalCases"] if row["caseId"] == "demo_auth_lock_02")
    assert reviewed["reviewed"] is True
    assert view["summary"]["pendingReviews"] == 1
    source = reviewed["source"].rsplit(":", 1)[0]
    csv_text = (asset_project[1] / source).read_text(encoding="utf-8")
    assert "评审状态" in csv_text and "评审人" in csv_text and "评审日期" in csv_text
    assert not (asset_project[1] / "test_data/functional-reviews.json").exists()

    reloaded = asset_view(context)
    assert next(row for row in reloaded["functionalCases"] if row["caseId"] == "demo_auth_lock_02")["reviewed"] is True
    with pytest.raises(ValueError, match="do not exist"):
        review_functional(context, ["missing-case"], True)


def test_overview_multiselect_empty_scope_and_invalid_project(asset_project):
    from dev_workbench.overview import overview

    workspace, project = asset_project
    beta = project.parent / "beta"
    shutil.copytree(project, beta)
    manifest_path = beta / "TEST_PROJECT.yaml"
    manifest = yaml.safe_load(manifest_path.read_text(encoding="utf-8"))
    manifest["project"].update(id="beta", name="Beta")
    write_yaml(manifest_path, manifest)
    workspace_manifest = workspace / "DEV_WORKSPACE.yaml"
    projects = yaml.safe_load(workspace_manifest.read_text(encoding="utf-8"))
    projects["projects"]["beta"] = "project/beta"
    write_yaml(workspace_manifest, projects)

    single = overview(workspace, ["demo"])
    combined = overview(workspace, ["demo", "beta", "demo"])
    assert len(combined["projects"]) == 2
    assert combined["projectIds"] == ["demo", "beta"]
    assert combined["summary"]["functionalCases"] == single["summary"]["functionalCases"] * 2
    assert combined["summary"]["pendingReviews"] == single["summary"]["pendingReviews"] * 2

    empty = overview(workspace, [])
    assert empty["projects"] == []
    assert empty["ignoredProjectIds"] == []
    assert all(value == 0 for value in empty["summary"].values())

    # A stale selection (tab kept an ID another window removed) is ignored, not fatal.
    ignored = overview(workspace, ["missing"])
    assert ignored["projects"] == []
    assert ignored["projectIds"] == []
    assert ignored["ignoredProjectIds"] == ["missing"]
    assert ignored["errors"] == []


def _register_broken_sibling(workspace, project, project_id: str, *, drop_manifest: bool) -> None:
    """Register a second project whose manifest (or whole directory) is gone."""
    sibling = project.parent / project_id
    shutil.copytree(project, sibling)
    manifest_path = sibling / "TEST_PROJECT.yaml"
    manifest = yaml.safe_load(manifest_path.read_text(encoding="utf-8"))
    manifest["project"].update(id=project_id, name=project_id)
    write_yaml(manifest_path, manifest)
    workspace_manifest = workspace / "DEV_WORKSPACE.yaml"
    projects = yaml.safe_load(workspace_manifest.read_text(encoding="utf-8"))
    projects["projects"][project_id] = f"project/{project_id}"
    write_yaml(workspace_manifest, projects)
    if drop_manifest:
        manifest_path.unlink()
    else:
        shutil.rmtree(sibling)


@pytest.mark.parametrize("drop_manifest", [True, False], ids=["missing-manifest", "missing-directory"])
def test_overview_survives_one_unreadable_registered_project(asset_project, drop_manifest):
    """A project deleted by hand but still registered must not kill the dashboard."""
    from dev_workbench.overview import overview

    workspace, project = asset_project
    _register_broken_sibling(workspace, project, "ghost-dir", drop_manifest=drop_manifest)
    healthy = overview(workspace, ["demo"])
    aggregate = overview(workspace, ["demo", "ghost-dir"])

    assert aggregate["projectIds"] == ["demo", "ghost-dir"]
    assert aggregate["ignoredProjectIds"] == []
    assert [row["project"]["id"] for row in aggregate["projects"]] == ["demo"]
    assert len(aggregate["errors"]) == 1
    assert aggregate["errors"][0].startswith("ghost-dir: "), aggregate["errors"]
    assert aggregate["summary"]["functionalCases"] == healthy["summary"]["functionalCases"]


def test_overview_ignores_unregistered_selection_but_keeps_registered_ones(asset_project):
    from dev_workbench.overview import overview

    workspace, _ = asset_project
    aggregate = overview(workspace, ["ghost", "demo", "ghost", "djinn"])

    assert aggregate["projectIds"] == ["demo"]
    assert aggregate["ignoredProjectIds"] == ["ghost", "djinn"]
    assert [row["project"]["id"] for row in aggregate["projects"]] == ["demo"]
    assert aggregate["errors"] == []
    assert aggregate["summary"]["functionalCases"] == 2


@pytest.mark.parametrize("payload", ["demo", [1], [None]])
def test_overview_rejects_malformed_project_ids_payload(asset_project, payload):
    from dev_workbench.overview import overview

    with pytest.raises(ValueError, match="projectIds 必须是字符串数组"):
        overview(asset_project[0], payload)


def test_engine_provider_defaults_to_pytest_and_rejects_other_engines(monkeypatch):
    from dev_workbench import cli
    from dev_workbench.engines import PytestProvider, capabilities, provider

    context = SimpleNamespace(manifest={})
    engine = provider(context)
    assert isinstance(engine, PytestProvider)
    rows = {row["id"]: row for row in capabilities()}
    assert rows["pytest"]["available"] is True
    assert set(rows) == {"pytest", "locust"}
    assert rows["locust"]["suites"] == ["perf"]

    monkeypatch.setattr(cli, "collection", lambda spec: {"items": ["case"], "spec": spec})
    monkeypatch.setattr(cli, "execute", lambda args, config, argv: {"exitCode": 0, "argv": argv})
    assert engine.collect("manifest") == {"items": ["case"], "spec": "manifest"}
    assert engine.run("args", "config", ["pytest", "case"]) == {"exitCode": 0, "argv": ["pytest", "case"]}

    with pytest.raises(ValueError, match="Unsupported Engine Provider: jmeter"):
        provider(SimpleNamespace(manifest={"execution": {"engine": "jmeter"}}))
