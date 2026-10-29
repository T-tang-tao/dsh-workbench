from __future__ import annotations

from pathlib import Path

import pytest

from workbench.proposals import (
    create_proposal,
    list_proposals,
    proposals_ledger_path,
    update_proposal_status,
)


def project_of(tmp_path: Path) -> Path:
    project = tmp_path / "project"
    (project / "docs" / "功能模块").mkdir(parents=True)
    return project


def test_ledger_defaults_to_function_module_directory(tmp_path):
    project = project_of(tmp_path)
    assert proposals_ledger_path(project) == (project / "docs" / "功能模块" / "proposals.yaml").resolve()


def test_manifest_assets_override_ledger_path(tmp_path):
    project = project_of(tmp_path)
    (project / "TEST_PROJECT.yaml").write_text(
        "assets:\n  proposals: docs/治理/proposals.yaml\n", encoding="utf-8"
    )
    assert proposals_ledger_path(project) == (project / "docs" / "治理" / "proposals.yaml").resolve()


def test_list_is_empty_without_ledger(tmp_path):
    assert list_proposals(project_of(tmp_path)) == []


def test_create_writes_draft_with_prefixed_sequence(tmp_path):
    project = project_of(tmp_path)
    first = create_proposal(
        project,
        {"title": "拆分结算模块", "description": "订单与结算耦合过深", "kind": "new-module",
         "linkedRequirementIds": ["dev-workbench-REQ-001"], "linkedFeedbackIds": ["FB-20261023-001"]},
    )
    second = create_proposal(project, {"title": "迭代通知模块", "description": "通知聚合能力不足"})

    assert first["status"] == "draft"
    assert first["kind"] == "new-module"
    assert first["proposal_id"].startswith("PROP-")
    assert first["proposal_id"].endswith("-001")
    assert first["linked_requirement_ids"] == ["dev-workbench-REQ-001"]
    assert first["linked_feedback_ids"] == ["FB-20261023-001"]
    assert second["proposal_id"].endswith("-002")
    assert second["kind"] == "iterate"
    assert proposals_ledger_path(project).is_file()
    stored = {row["proposal_id"] for row in list_proposals(project)}
    assert stored == {first["proposal_id"], second["proposal_id"]}


def test_create_rejects_blank_fields_and_unknown_kind(tmp_path):
    project = project_of(tmp_path)
    with pytest.raises(ValueError):
        create_proposal(project, {"title": " ", "description": "x"})
    with pytest.raises(ValueError):
        create_proposal(project, {"title": "x", "description": " "})
    with pytest.raises(ValueError):
        create_proposal(project, {"title": "x", "description": "y", "kind": "rewrite"})


def test_update_status_and_backfill_requirements(tmp_path):
    project = project_of(tmp_path)
    created = create_proposal(project, {"title": "拆分结算模块", "description": "订单与结算耦合过深"})

    updated = update_proposal_status(project, created["proposal_id"], "accepted", ["dev-workbench-REQ-001"])

    assert updated["status"] == "accepted"
    assert updated["linked_requirement_ids"] == ["dev-workbench-REQ-001"]
    assert list_proposals(project)[0]["status"] == "accepted"


def test_update_rejects_unknown_status_and_missing_id(tmp_path):
    project = project_of(tmp_path)
    created = create_proposal(project, {"title": "拆分结算模块", "description": "订单与结算耦合过深"})
    with pytest.raises(ValueError):
        update_proposal_status(project, created["proposal_id"], "archived")
    with pytest.raises(KeyError):
        update_proposal_status(project, "PROP-19700101-001", "accepted")
