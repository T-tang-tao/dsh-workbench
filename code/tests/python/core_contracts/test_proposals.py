from __future__ import annotations

from pathlib import Path

import pytest

from workbench.proposals import (
    create_proposal,
    list_proposals,
    proposals_ledger_path,
    revise_proposal,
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
    area = project / "docs" / "功能模块"
    (area / "requirements.yaml").write_text(
        "requirements:\n  - requirement_id: dev-workbench-REQ-001\n    title: QA requirement\n", encoding="utf-8",
    )
    (area / "feedback.yaml").write_text(
        "feedback:\n  - feedback_id: FB-20261023-001\n    title: QA feedback\n", encoding="utf-8",
    )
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


@pytest.mark.parametrize(("field", "label"), [
    ("linkedRequirementIds", "需求"),
    ("linkedFeedbackIds", "反馈"),
])
def test_create_rejects_supplied_links_on_an_empty_ledger(tmp_path, field, label):
    project = project_of(tmp_path)
    with pytest.raises(ValueError, match=f"关联{label}编号不存在"):
        create_proposal(project, {"title": "隔离方案", "description": "只验证现有编号", field: ["QA-NONEXISTENT-999"]})
    assert list_proposals(project) == []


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

    (project / "docs" / "功能模块" / "requirements.yaml").write_text(
        "requirements:\n  - requirement_id: dev-workbench-REQ-001\n    title: QA requirement\n", encoding="utf-8",
    )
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


def test_revise_draft_updates_body_and_records_changed_fields(tmp_path):
    project = project_of(tmp_path)
    created = create_proposal(project, {"title": "拆分结算模块", "description": "订单与结算耦合过深"})

    revised = revise_proposal(
        project,
        created["proposal_id"],
        {"title": "拆分结算模块（修订）", "plan": "先拆接口，再迁数据", "impact": "结算相关用例"},
        "补齐实施步骤",
    )

    assert revised["title"] == "拆分结算模块（修订）"
    assert revised["plan"] == "先拆接口，再迁数据"
    assert revised["impact"] == "结算相关用例"
    assert revised["revisions"] == [{
        "at": revised["updated_at"],
        "fields": ["title", "plan", "impact"],
        "summary": "补齐实施步骤",
    }]
    stored = list_proposals(project)[0]
    assert stored["plan"] == "先拆接口，再迁数据"
    assert stored["revisions"][0]["fields"] == ["title", "plan", "impact"]


def test_revise_accepted_is_allowed_and_default_summary_names_fields(tmp_path):
    project = project_of(tmp_path)
    created = create_proposal(project, {"title": "拆分结算模块", "description": "订单与结算耦合过深"})
    update_proposal_status(project, created["proposal_id"], "accepted")

    revised = revise_proposal(project, created["proposal_id"], {"description": "订单、结算与对账三处耦合"})

    assert revised["revisions"][0]["summary"] == "已更新 description"


def test_revise_rejects_frozen_statuses(tmp_path):
    project = project_of(tmp_path)
    created = create_proposal(project, {"title": "拆分结算模块", "description": "订单与结算耦合过深"})
    for status in ("implemented", "rejected"):
        update_proposal_status(project, created["proposal_id"], status)
        with pytest.raises(ValueError):
            revise_proposal(project, created["proposal_id"], {"plan": "新计划"})


def test_revise_rejects_blank_required_fields_and_empty_changes(tmp_path):
    project = project_of(tmp_path)
    created = create_proposal(project, {"title": "拆分结算模块", "description": "订单与结算耦合过深"})
    with pytest.raises(ValueError):
        revise_proposal(project, created["proposal_id"], {"title": " "})
    with pytest.raises(ValueError):
        revise_proposal(project, created["proposal_id"], {"description": ""})
    with pytest.raises(ValueError):
        revise_proposal(project, created["proposal_id"], {"plan": created.get("plan", "")})
    with pytest.raises(KeyError):
        revise_proposal(project, "PROP-19700101-001", {"plan": "新计划"})


def test_revise_ignores_non_revisable_fields(tmp_path):
    project = project_of(tmp_path)
    created = create_proposal(project, {"title": "拆分结算模块", "description": "订单与结算耦合过深", "module": "结算", "kind": "new-module"})

    revised = revise_proposal(
        project,
        created["proposal_id"],
        {"module": "订单", "kind": "iterate", "source": "改写来源", "plan": "拆出独立模块"},
    )

    assert revised["module"] == "结算"
    assert revised["kind"] == "new-module"
    assert revised["source"] == ""
    assert revised["revisions"][0]["fields"] == ["plan"]


def test_revise_tolerates_legacy_entries_without_revisions(tmp_path):
    project = project_of(tmp_path)
    path = proposals_ledger_path(project)
    path.write_text(
        "proposals:\n"
        "- proposal_id: PROP-20260101-001\n"
        "  title: 旧方案\n"
        "  description: 历史条目\n"
        "  status: draft\n"
        "  plan: ''\n"
        "  impact: ''\n"
        "  created: '2026-01-01'\n"
        "  updated_at: '2026-01-01'\n",
        encoding="utf-8",
    )
    assert list_proposals(project)[0].get("revisions") is None
    revised = revise_proposal(project, "PROP-20260101-001", {"plan": "补实施步骤"})
    assert revised["revisions"][0]["fields"] == ["plan"]

def test_create_rejects_unknown_linked_requirement(tmp_path):
    """F607：关联需求必须存在于台账，非法编号不能落库。"""

    project = project_of(tmp_path)
    (project / "docs" / "功能模块" / "requirements.yaml").write_text(
        "requirements:\n"
        "  - requirement_id: DEMO-REQ-001\n"
        "    title: 库存不足不写订单\n"
        "    module_id: orders\n"
        "    status: draft\n"
        "    revision: 1\n",
        encoding="utf-8",
    )
    with pytest.raises(ValueError, match="关联需求编号不存在"):
        create_proposal(project, {"title": "拆分结算模块", "description": "订单与结算耦合过深", "linkedRequirementIds": ["不存在的需求ID"]})
    created = create_proposal(project, {"title": "拆分结算模块", "description": "订单与结算耦合过深", "linkedRequirementIds": ["DEMO-REQ-001"]})
    assert created["linked_requirement_ids"] == ["DEMO-REQ-001"]


def test_rejected_proposal_cannot_be_reopened(tmp_path):
    """F609：已否决是终态，不能再改回已采纳；错误文案给出下一步。"""

    project = project_of(tmp_path)
    created = create_proposal(project, {"title": "边界方案", "description": "边界条件缺少处理"})
    update_proposal_status(project, created["proposal_id"], "rejected")
    with pytest.raises(ValueError, match="已实施/已否决是终态"):
        update_proposal_status(project, created["proposal_id"], "accepted")
    assert list_proposals(project)[0]["status"] == "rejected"


def test_create_rejects_unknown_linked_feedback(tmp_path):
    """F09：关联反馈必须存在于台账，自由文本不能落库冒充反馈编号。"""

    project = project_of(tmp_path)
    (project / "docs" / "功能模块" / "feedback.yaml").write_text(
        "feedback:\n"
        "  - feedback_id: FB-001\n"
        "    title: 导出太慢\n"
        "    status: open\n"
        "    revision: 1\n",
        encoding="utf-8",
    )
    with pytest.raises(ValueError, match="关联反馈编号不存在"):
        create_proposal(
            project,
            {"title": "拆分结算模块", "description": "订单与结算耦合过深", "linkedFeedbackIds": ["并发写入冲突时"]},
        )
    created = create_proposal(
        project,
        {"title": "拆分结算模块", "description": "订单与结算耦合过深", "linkedFeedbackIds": ["FB-001"]},
    )
    assert created["linked_feedback_ids"] == ["FB-001"]
