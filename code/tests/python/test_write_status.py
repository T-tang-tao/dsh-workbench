"""P0：需求状态只能通过评审与启用流程推进。"""
from __future__ import annotations

import sys
from pathlib import Path

import pytest
import yaml

RUNTIME = Path(__file__).resolve().parents[2] / "packages/dev-workbench/runtime"
if str(RUNTIME) not in sys.path:
    sys.path.insert(0, str(RUNTIME))

from workbench import requirement_versions as versions  # noqa: E402
from workbench import writes  # noqa: E402


def write_yaml(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(yaml.safe_dump(value, allow_unicode=True, sort_keys=False), encoding="utf-8")


@pytest.fixture
def project(tmp_path):
    root = tmp_path / "workspace" / "project" / "demo"
    write_yaml(root / "TEST_PROJECT.yaml", {
        "schema_version": 2,
        "project": {"id": "demo", "name": "Demo", "prefix": "DEMO"},
        "assets": {"requirements": "docs/功能模块/requirements.yaml"},
    })
    write_yaml(root / "docs/功能模块/requirements.yaml", {
        "schema_version": 1,
        "modules": [{"module_id": "auth", "name": "登录", "status": "active"}],
        "changes": [],
        "requirements": [{
            "requirement_id": "DEMO-AUTH-001",
            "title": "登录",
            "module_id": "auth",
            "priority": "P1",
            "risk": "low",
            "status": "draft",
            "source": "user",
            "description": "用户可以用账号密码登录。",
            "acceptance_criteria": [
                {"ac_id": "DEMO-AUTH-001-AC-001", "text": "给定正确账号密码，当提交登录，则返回 200。", "status": "draft"},
                {"ac_id": "DEMO-AUTH-001-AC-002", "text": "给定错误密码，当提交登录，则返回 401。", "status": "draft"},
            ],
        }],
        "traceability": {"coverage_statuses": ["active"]},
    })
    return root


def ledger(project: Path) -> dict:
    return yaml.safe_load((project / "docs/功能模块/requirements.yaml").read_text(encoding="utf-8"))


def create_draft(project: Path) -> dict:
    return versions.create_draft(
        project,
        {
            "requirementId": "DEMO-AUTH-001",
            "expectedRevision": 0,
            "idempotencyKey": "status-draft",
            "changes": {"description": "用户可以用账号密码登录，并记录登录来源。"},
        },
        actor="author",
    )


def approve(project: Path, version_id: str) -> dict:
    return versions.approve(
        project,
        version_id,
        {
            "decision": "approved",
            "reviewer": "reviewer",
            "reason": "评审通过",
            "expectedRevision": 1,
            "idempotencyKey": "status-approve",
        },
        actor="reviewer",
    )


def activation_evidence(version: dict) -> dict:
    return {
        "complete": True,
        "checkedAt": "2026-11-10T00:00:00Z",
        "validUntil": "2999-01-01T00:00:00Z",
        "requirementRevision": 2,
        "contentHash": version["contentHash"],
        "productAssetRevision": "none@0",
        "testCaseRevision": "none@0",
    }


def trust_reference_probe(monkeypatch) -> None:
    monkeypatch.setattr(
        versions,
        "_probe_execution_references",
        lambda _project, _requirement_id: {
            "status": "known",
            "source": "isolated-test",
            "checkedAt": "2026-11-10T00:00:00Z",
            "references": [],
        },
    )


def test_generic_requirement_status_update_is_rejected(project):
    before = ledger(project)
    with pytest.raises(writes.WriteError) as error:
        writes.update_requirement(
            project,
            {
                "requirementId": "DEMO-AUTH-001",
                "status": "active",
                "expectedRevision": 0,
                "idempotencyKey": "status-bypass",
            },
            actor="agent:dsh",
        )
    assert error.value.code == "REQUIREMENT_VERSION_REQUIRED"
    assert ledger(project) == before


def test_approval_then_activation_is_accepted_and_journaled(project, monkeypatch):
    draft = create_draft(project)
    version_id = draft["requirementVersionId"]
    approved = approve(project, version_id)
    trust_reference_probe(monkeypatch)
    result = versions.activate(
        project,
        version_id,
        {
            "evidence": activation_evidence(approved["version"]),
            "expectedRevision": 2,
            "idempotencyKey": "status-activate",
        },
        actor="reviewer",
    )

    assert result["version"]["status"] == "active"
    assert result["revision"] == 3
    projected = ledger(project)
    assert projected["requirements"][0]["status"] == "active"
    assert projected["requirements"][0]["description"].endswith("并记录登录来源。")
    assert projected["changes"][-1]["action"] == "activated"
    assert projected["changes"][-1]["actor"] == "reviewer"


def test_activation_with_stale_revision_conflicts(project, monkeypatch):
    draft = create_draft(project)
    approved = approve(project, draft["requirementVersionId"])
    trust_reference_probe(monkeypatch)
    with pytest.raises(writes.WriteError) as error:
        versions.activate(
            project,
            draft["requirementVersionId"],
            {
                "evidence": activation_evidence(approved["version"]),
                "expectedRevision": 99,
                "idempotencyKey": "status-stale",
            },
            actor="reviewer",
        )
    assert error.value.code == "CAS_CONFLICT"
    assert ledger(project)["requirements"][0]["status"] == "draft"


def test_activation_without_expected_revision_is_rejected(project):
    draft = create_draft(project)
    with pytest.raises(writes.WriteError) as error:
        versions.approve(
            project,
            draft["requirementVersionId"],
            {
                "decision": "approved",
                "reviewer": "reviewer",
                "reason": "评审通过",
                "idempotencyKey": "approve-without-revision",
            },
            actor="reviewer",
        )
    assert error.value.code == "REVISION_REQUIRED"
    assert "expectedRevision" in error.value.message


def test_generic_requirement_preview_is_closed(project):
    with pytest.raises(writes.WriteError) as error:
        writes.preview_patch(
            project,
            entity="requirement",
            entity_id="DEMO-AUTH-001",
            changes={"status": "active"},
        )
    assert error.value.code == "REQUIREMENT_VERSION_REQUIRED"
