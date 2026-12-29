"""P0 需求版本底座契约。"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
from pathlib import Path

import pytest
import yaml

from workbench import requirement_versions as versions
from workbench import writes
from workbench.io import WriteError


def write_yaml(path: Path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(yaml.safe_dump(value, allow_unicode=True, sort_keys=False), encoding="utf-8")


@pytest.fixture
def project(tmp_path):
    workspace = tmp_path / "workspace"
    project = workspace / "project" / "demo"
    write_yaml(workspace / "DEV_WORKSPACE.yaml", {"schema_version": 2, "projects": {"demo": "project/demo"}})
    write_yaml(
        project / "TEST_PROJECT.yaml",
        {
            "schema_version": 2,
            "project": {"id": "demo", "name": "Demo", "prefix": "DEMO"},
            "assets": {"requirements": "docs/requirements.yaml"},
        },
    )
    write_yaml(
        project / "docs" / "requirements.yaml",
        {
            "modules": [{"module_id": "auth", "name": "账号认证", "docs": "docs/功能模块/auth", "status": "active"}],
            "changes": [],
            "requirements": [
                {
                    "requirement_id": "DEMO-AUTH-001",
                    "title": "登录",
                    "module_id": "auth",
                    "priority": "P1",
                    "risk": "high",
                    "status": "active",
                    "source": "",
                    "description": "合法账号可以登录",
                    "acceptance_criteria": [
                        {
                            "ac_id": "DEMO-AUTH-001-AC-001",
                            "text": "给定合法账号当提交登录则进入工作台",
                            "status": "active",
                        }
                    ],
                }
            ],
            "traceability": {"coverage_statuses": ["active"]},
        },
    )
    return project


def state_path(project: Path) -> Path:
    return project / "docs" / ".state" / "requirement-versions.json"


def state(project: Path) -> dict:
    return json.loads(state_path(project).read_text(encoding="utf-8"))


def create_payload(**overrides):
    payload = {
        "moduleId": "auth",
        "title": "找回密码",
        "priority": "P0",
        "risk": "medium",
        "source": "需求池",
        "description": "用户可通过邮箱重置密码",
        "acceptanceCriteria": ["给定已注册邮箱当提交申请则发送重置邮件"],
        "expectedRevision": 0,
        "idempotencyKey": "create-1",
    }
    payload.update(overrides)
    return payload


def update_payload(**overrides):
    payload = {
        "requirementId": "DEMO-AUTH-001",
        "expectedRevision": 0,
        "idempotencyKey": "update-1",
        "changes": {
            "title": "登录（新）",
            "description": "合法账号可以登录并记录来源",
            "acceptanceCriteria": [
                {"acId": "DEMO-AUTH-001-AC-001", "text": "给定合法账号当提交登录则记录来源并进入工作台"}
            ],
        },
    }
    payload.update(overrides)
    return payload


def test_first_explicit_save_creates_one_complete_draft(project):
    assert not state_path(project).exists()

    result = versions.create_draft(project, create_payload(), actor="alice", tool="requirement_create")

    assert result["ok"] is True
    assert result["replayed"] is False
    assert result["revision"] == 1
    document = state(project)
    req = document["requirements"]["DEMO-AUTH-002"]
    assert req["revision"] == 1
    assert req["activeVersionId"] is None
    assert len(req["versions"]) == 1
    version = next(iter(req["versions"].values()))
    assert version["content"]["title"] == "找回密码"
    assert version["content"]["description"] == "用户可通过邮箱重置密码"
    assert len(version["content"]["acceptanceCriteria"]) == 1
    assert version["contentHash"] == versions.compute_content_hash(version["content"])
    assert version["contentHashFormat"] == "requirement-content-v1"
    assert result["requirementVersionId"] == version["requirementVersionId"]
    assert result["versionId"] == result["requirementVersionId"]


def test_one_business_save_batches_all_fields(project):
    result = versions.create_draft(project, update_payload(), actor="alice")

    req = state(project)["requirements"]["DEMO-AUTH-001"]
    assert req["revision"] == 1
    assert len(req["versions"]) == 1
    version = req["versions"][result["requirementVersionId"]]
    assert version["content"]["title"] == "登录（新）"
    assert version["sourceVersionId"] is None
    assert version["legacyMigrationConfirmed"] is True
    assert req["activeVersionId"] is None


def test_projecting_one_requirement_does_not_rewrite_other_rows(project):
    other = versions.create_draft(project, create_payload(), actor="bob")
    ledger_path = project / "docs" / "requirements.yaml"
    ledger = yaml.safe_load(ledger_path.read_text(encoding="utf-8"))
    row = next(item for item in ledger["requirements"] if item["requirement_id"] == other["requirementId"])
    row["acceptance_criteria"][0]["external_link"] = "preserve-other"
    saved = json.loads(json.dumps(row, ensure_ascii=False))
    write_yaml(ledger_path, ledger)

    versions.create_draft(project, update_payload(), actor="alice")

    after = yaml.safe_load(ledger_path.read_text(encoding="utf-8"))
    row_after = next(item for item in after["requirements"] if item["requirement_id"] == other["requirementId"])
    assert row_after == saved


def test_projection_preserves_existing_acceptance_extension_fields(project, monkeypatch):
    ledger_path = project / "docs" / "requirements.yaml"
    ledger = yaml.safe_load(ledger_path.read_text(encoding="utf-8"))
    ledger["requirements"][0]["acceptance_criteria"][0]["external_link"] = "preserve-ac"
    write_yaml(ledger_path, ledger)
    draft = versions.create_draft(project, update_payload(), actor="alice")
    version_id = draft["requirementVersionId"]
    versions.approve(project, version_id, {"decision": "approved", "reviewer": "reviewer", "reason": "ok", "expectedRevision": 1, "idempotencyKey": "approve-ac"}, actor="reviewer")
    monkeypatch.setattr(versions, "_probe_execution_references", lambda *_: {"status": "known", "source": "isolated-test", "checkedAt": "2026-11-10T00:00:00Z", "references": []})
    evidence = {"complete": True, "checkedAt": "2026-11-10T00:00:00Z", "validUntil": "2999-01-01T00:00:00Z", "requirementRevision": 2, "contentHash": draft["version"]["contentHash"], "productAssetRevision": "none@0", "testCaseRevision": "none@0"}
    versions.activate(project, version_id, {"evidence": evidence, "expectedRevision": 2, "idempotencyKey": "activate-ac"}, actor="reviewer")
    after = yaml.safe_load(ledger_path.read_text(encoding="utf-8"))["requirements"][0]["acceptance_criteria"][0]
    assert after["external_link"] == "preserve-ac"
    assert after["status"] == "active"


def test_projection_pending_is_scoped_and_same_key_repairs_without_duplicate(project, monkeypatch):
    first = versions.create_draft(project, create_payload(), actor="bob")
    ledger_path = project / "docs" / "requirements.yaml"
    original = versions.atomic_write_text
    failed = False
    def fail_once(path, text):
        nonlocal failed
        if path == ledger_path and not failed:
            failed = True
            raise OSError("synthetic projection failure")
        return original(path, text)
    monkeypatch.setattr(versions, "atomic_write_text", fail_once)
    request = create_payload(title="second", idempotencyKey="create-second")
    second = versions.create_draft(project, request, actor="alice")
    second_id = second["requirementId"]
    assert state(project)["projectionPendingIds"] == [second_id]
    assert versions.list_versions(project, first["requirementId"])["workspaceVisibleVersionId"] == first["requirementVersionId"]
    assert versions.list_versions(project, second_id)["workspaceVisibleVersionId"] is None
    third = versions.create_draft(project, create_payload(title="third", idempotencyKey="create-third"), actor="carol")
    assert state(project)["projectionPendingIds"] == [second_id]
    assert versions.list_versions(project, third["requirementId"])["workspaceVisibleVersionId"] == third["requirementVersionId"]
    replay = versions.create_draft(project, request, actor="alice")
    assert replay["replayed"] is True
    assert replay["requirementVersionId"] == second["requirementVersionId"]
    assert state(project)["projectionPendingIds"] == []
    assert versions.list_versions(project, second_id)["workspaceVisibleVersionId"] == second["requirementVersionId"]
    versions.create_draft(project, request, actor="alice")
    ledger = yaml.safe_load(ledger_path.read_text(encoding="utf-8"))
    assert len([item for item in ledger["changes"] if item["requirement_id"] == second_id]) == 1


def test_projection_replay_after_final_receipt_failure_does_not_duplicate_change(project, monkeypatch):
    original = versions._save_state
    calls = 0
    def fail_on_receipt(path, data):
        nonlocal calls
        calls += 1
        if calls == 2:
            raise OSError("synthetic receipt failure")
        return original(path, data)
    monkeypatch.setattr(versions, "_save_state", fail_on_receipt)
    request = create_payload(idempotencyKey="receipt-replay")
    with pytest.raises(OSError):
        versions.create_draft(project, request, actor="alice")
    pending = state(project)["projectionPendingIds"]
    assert len(pending) == 1
    rid = pending[0]
    ledger_path = project / "docs" / "requirements.yaml"
    assert len([item for item in yaml.safe_load(ledger_path.read_text(encoding="utf-8"))["changes"] if item["requirement_id"] == rid]) == 1
    replay = versions.create_draft(project, request, actor="alice")
    assert replay["replayed"] is True
    assert state(project)["projectionPendingIds"] == []
    assert len([item for item in yaml.safe_load(ledger_path.read_text(encoding="utf-8"))["changes"] if item["requirement_id"] == rid]) == 1


def test_content_hash_is_canonical_and_excludes_metadata():
    left = {
        "title": "标题\r\n第二行",
        "moduleId": "auth",
        "priority": "P1",
        "risk": "medium",
        "source": "",
        "description": "正文  保留空格 ✓",
        "acceptanceCriteria": [
            {"acId": "R-AC-002", "text": "给定乙当发生则结果乙"},
            {"acId": "R-AC-001", "text": "给定甲当发生则结果甲"},
        ],
    }
    right = {
        "description": "正文  保留空格 ✓",
        "acceptanceCriteria": [
            {"text": "给定乙当发生则结果乙", "acId": "R-AC-002", "status": "draft"},
            {"acId": "R-AC-001", "text": "给定甲当发生则结果甲"},
        ],
        "source": "",
        "risk": "medium",
        "priority": "P1",
        "moduleId": "auth",
        "title": "标题\n第二行",
        "requirementVersionId": "ignored",
        "revision": 99,
        "createdAt": "2099-01-01T00:00:00Z",
    }
    reordered = {**right, "acceptanceCriteria": list(reversed(right["acceptanceCriteria"]))}

    assert versions.compute_content_hash(left) == versions.compute_content_hash(right)
    assert versions.compute_content_hash(left) != versions.compute_content_hash(reordered)


def test_idempotency_replays_and_rejects_changed_intent(project):
    first = versions.create_draft(project, create_payload(), actor="alice")
    second = versions.create_draft(project, create_payload(), actor="alice")

    assert second["replayed"] is True
    assert second["requirementVersionId"] == first["requirementVersionId"]
    assert len(state(project)["requirements"]["DEMO-AUTH-002"]["versions"]) == 1

    with pytest.raises(WriteError) as caught:
        versions.create_draft(project, create_payload(title="不同内容"), actor="alice")
    assert caught.value.code == "IDEMPOTENCY_CONFLICT"
    assert len(state(project)["requirements"]["DEMO-AUTH-002"]["versions"]) == 1


def test_concurrent_same_revision_only_one_wins(project):
    outcomes = []
    barrier = threading.Barrier(2)

    def worker(title):
        barrier.wait()
        payload = update_payload(idempotencyKey=f"concurrent-{title}", changes={"title": title})
        try:
            outcomes.append(versions.create_draft(project, payload, actor="alice"))
        except WriteError as error:
            outcomes.append(error)

    threads = [threading.Thread(target=worker, args=(f"并发-{index}",)) for index in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=10)

    assert len(outcomes) == 2
    assert sum(not isinstance(item, WriteError) for item in outcomes) == 1
    assert sum(isinstance(item, WriteError) and item.code == "CAS_CONFLICT" for item in outcomes) == 1
    assert len(state(project)["requirements"]["DEMO-AUTH-001"]["versions"]) == 1


def test_approve_activate_and_new_draft_do_not_replace_active(project, monkeypatch):
    draft = versions.create_draft(project, update_payload(), actor="alice")
    version_id = draft["requirementVersionId"]
    content_hash = draft["version"]["contentHash"]
    approval = versions.approve(
        project,
        version_id,
        {
            "decision": "approved",
            "reviewer": "reviewer",
            "reason": "评审通过",
            "expectedRevision": 1,
            "idempotencyKey": "approve-1",
        },
        actor="reviewer",
    )
    assert approval["version"]["status"] == "review"

    evidence = {
        "complete": True,
        "checkedAt": "2026-11-10T00:00:00Z",
        "validUntil": "2999-01-01T00:00:00Z",
        "requirementRevision": 2,
        "contentHash": content_hash,
        "productAssetRevision": "none@0",
        "testCaseRevision": "none@0",
    }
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
    activated = versions.activate(
        project,
        version_id,
        {
            "evidence": evidence,
            "expectedRevision": 2,
            "idempotencyKey": "activate-1",
        },
        actor="reviewer",
    )
    assert activated["version"]["status"] == "active"
    assert state(project)["requirements"]["DEMO-AUTH-001"]["activeVersionId"] == version_id

    later = versions.create_draft(
        project,
        {
            "requirementId": "DEMO-AUTH-001",
            "expectedRevision": 3,
            "idempotencyKey": "update-after-active",
            "changes": {"title": "后续草案"},
        },
        actor="alice",
    )
    req = state(project)["requirements"]["DEMO-AUTH-001"]
    assert later["version"]["status"] == "draft"
    assert req["activeVersionId"] == version_id
    assert req["versions"][version_id]["status"] == "active"
    projected = yaml.safe_load((project / "docs" / "requirements.yaml").read_text(encoding="utf-8"))
    assert projected["requirements"][0]["title"] == "登录（新）"
    assert projected["requirements"][0]["status"] == "active"

    # An active V1 and a pending V2 are distinct baselines. Revising V2 must not silently use V1.
    later_id = later["requirementVersionId"]
    state_before = state_path(project).read_bytes()
    yaml_path = project / "docs" / "requirements.yaml"
    yaml_before = yaml_path.read_bytes()
    for base, error_code in [(None, "BASE_VERSION_REQUIRED"), (version_id, "CAS_CONFLICT")]:
        request = {"requirementId": "DEMO-AUTH-001", "expectedRevision": 4, "idempotencyKey": f"base-{base}", "changes": {"priority": "P0"}}
        if base is not None:
            request["baseVersionId"] = base
        with pytest.raises(WriteError) as caught:
            versions.create_draft(project, request, actor="alice")
        assert caught.value.code == error_code
        assert state_path(project).read_bytes() == state_before
        assert yaml_path.read_bytes() == yaml_before

    revision = versions.create_draft(project, {"requirementId": "DEMO-AUTH-001", "baseVersionId": later_id,
        "expectedRevision": 4, "idempotencyKey": "revise-v2", "changes": {"priority": "P0"}}, actor="alice")
    assert revision["version"]["baseVersionId"] == later_id
    assert revision["version"]["content"]["title"] == later["version"]["content"]["title"]
    assert revision["version"]["content"]["priority"] == "P0"
    assert state(project)["requirements"]["DEMO-AUTH-001"]["activeVersionId"] == version_id



def test_superseded_version_cannot_be_reactivated(project, monkeypatch):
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

    first = versions.create_draft(project, update_payload(), actor="alice")
    first_id = first["requirementVersionId"]
    first_approval = versions.approve(
        project,
        first_id,
        {
            "decision": "approved",
            "reviewer": "reviewer",
            "reason": "评审通过",
            "expectedRevision": 1,
            "idempotencyKey": "approve-v1",
        },
        actor="reviewer",
    )
    versions.activate(
        project,
        first_id,
        {
            "evidence": activate_evidence(first["version"], first_approval["revision"]),
            "expectedRevision": first_approval["revision"],
            "idempotencyKey": "activate-v1",
        },
        actor="reviewer",
    )

    second = versions.create_draft(
        project,
        update_payload(expectedRevision=3, idempotencyKey="draft-v2", changes={"title": "第二版"}),
        actor="alice",
    )
    second_approval = versions.approve(
        project,
        second["requirementVersionId"],
        {
            "decision": "approved",
            "reviewer": "reviewer",
            "reason": "评审通过",
            "expectedRevision": 4,
            "idempotencyKey": "approve-v2",
        },
        actor="reviewer",
    )
    versions.activate(
        project,
        second["requirementVersionId"],
        {
            "evidence": activate_evidence(second["version"], second_approval["revision"]),
            "expectedRevision": second_approval["revision"],
            "idempotencyKey": "activate-v2",
        },
        actor="reviewer",
    )

    before = state(project)
    assert before["requirements"]["DEMO-AUTH-001"]["versions"][first_id]["status"] == "superseded"
    assert before["requirements"]["DEMO-AUTH-001"]["activeVersionId"] == second["requirementVersionId"]

    decision = versions.activation_preflight(project, first_id)
    assert decision["ok"] is False
    assert decision["errorCode"] == "CONFLICT"
    assert state(project) == before

    reactivation = {
        "evidence": activate_evidence(first["version"], 6),
        "expectedRevision": 6,
        "idempotencyKey": "reactivate-v1",
    }
    for _ in range(2):
        with pytest.raises(WriteError) as caught:
            versions.activate(project, first_id, reactivation, actor="reviewer")
        assert caught.value.code == "CONFLICT"

    assert state(project) == before


def test_restore_creates_new_draft_without_approval_or_active_move(project, monkeypatch):
    first = versions.create_draft(project, update_payload(), actor="alice")
    first_id = first["requirementVersionId"]
    versions.approve(
        project,
        first_id,
        {"decision": "approved", "reviewer": "reviewer", "reason": "通过", "expectedRevision": 1, "idempotencyKey": "a"},
        actor="reviewer",
    )
    evidence = {
        "complete": True,
        "checkedAt": "2026-11-10T00:00:00Z",
        "validUntil": "2999-01-01T00:00:00Z",
        "requirementRevision": 2,
        "contentHash": first["version"]["contentHash"],
        "productAssetRevision": "none@0",
        "testCaseRevision": "none@0",
    }
    monkeypatch.setattr(
        versions,
        "_probe_execution_references",
        lambda *_: {
            "status": "known",
            "source": "test",
            "checkedAt": "2026-11-10T00:00:00Z",
            "references": [],
        },
    )
    versions.activate(
        project,
        first_id,
        {"evidence": evidence, "expectedRevision": 2, "idempotencyKey": "act"},
        actor="reviewer",
    )
    second = versions.create_draft(
        project,
        {
            "requirementId": "DEMO-AUTH-001",
            "expectedRevision": 3,
            "idempotencyKey": "second",
            "changes": {"title": "第二版"},
        },
        actor="alice",
    )
    restored = versions.restore_as_draft(
        project,
        first_id,
        {"expectedRevision": 4, "idempotencyKey": "restore", "reason": "回到已批准内容"},
        actor="alice",
    )

    assert restored["requirementVersionId"] not in {first_id, second["requirementVersionId"]}
    assert restored["version"]["status"] == "draft"
    assert restored["version"]["sourceVersionId"] == first_id
    assert restored["version"]["content"] == first["version"]["content"]
    assert restored["version"]["approvals"] == []
    req = state(project)["requirements"]["DEMO-AUTH-001"]
    assert req["activeVersionId"] == first_id


def test_create_draft_rejects_tampered_projection_source(project):
    created = versions.create_draft(project, update_payload(), actor="alice")
    version_id = created["requirementVersionId"]

    document = state(project)
    document["requirements"]["DEMO-AUTH-001"]["versions"][version_id]["content"]["title"] = "篡改内容"
    state_path(project).write_text(json.dumps(document, ensure_ascii=False), encoding="utf-8")

    state_before = state_path(project).read_bytes()
    yaml_path = project / "docs" / "requirements.yaml"
    yaml_before = yaml_path.read_bytes()

    with pytest.raises(WriteError) as caught:
        versions.create_draft(
            project,
            update_payload(
                expectedRevision=1,
                idempotencyKey="update-tampered",
                changes={"title": "新标题"},
            ),
            actor="alice",
        )

    assert caught.value.code == "VERSION_IMMUTABLE"
    assert state_path(project).read_bytes() == state_before
    assert yaml_path.read_bytes() == yaml_before


def test_restore_as_draft_rejects_tampered_source(project):
    created = versions.create_draft(project, update_payload(), actor="alice")
    version_id = created["requirementVersionId"]

    document = state(project)
    document["requirements"]["DEMO-AUTH-001"]["versions"][version_id]["content"]["title"] = "篡改内容"
    state_path(project).write_text(json.dumps(document, ensure_ascii=False), encoding="utf-8")

    state_before = state_path(project).read_bytes()
    yaml_path = project / "docs" / "requirements.yaml"
    yaml_before = yaml_path.read_bytes()

    with pytest.raises(WriteError) as caught:
        versions.restore_as_draft(
            project,
            version_id,
            {
                "expectedRevision": 1,
                "idempotencyKey": "restore-tampered",
                "reason": "恢复",
            },
            actor="alice",
        )

    assert caught.value.code == "VERSION_IMMUTABLE"
    assert state_path(project).read_bytes() == state_before
    assert yaml_path.read_bytes() == yaml_before


def test_activation_preflight_rejects_non_review_and_allows_absent_execution_ledger(project):
    draft = versions.create_draft(project, update_payload(), actor="alice")
    version_id = draft["requirementVersionId"]

    not_review = versions.activation_preflight(project, version_id)
    assert not_review["ok"] is False
    assert not_review["errorCode"] == "CONFLICT"

    versions.approve(
        project,
        version_id,
        {"decision": "approved", "reviewer": "reviewer", "reason": "通过", "expectedRevision": 1, "idempotencyKey": "approve"},
        actor="reviewer",
    )
    decision = versions.activation_preflight(project, version_id)
    assert decision["ok"] is True
    assert state(project)["requirements"]["DEMO-AUTH-001"]["activeVersionId"] is None


def test_legacy_read_is_unconfirmed_and_first_save_records_migration(project):
    legacy = versions.list_versions(project, "DEMO-AUTH-001")
    assert legacy["legacyUnversioned"] is True
    assert legacy["versionUnconfirmed"] is True
    assert legacy["versions"] == []
    assert not state_path(project).exists()

    saved = versions.create_draft(project, update_payload(), actor="alice")
    assert saved["version"]["legacyMigrationConfirmed"] is True
    assert saved["version"]["contentHash"]


def test_generic_requirement_patch_is_closed(project):
    with pytest.raises(WriteError) as caught:
        writes.patch_entity(
            project,
            entity="requirement",
            entity_id="DEMO-AUTH-001",
            changes={"title": "旁路标题"},
            expected_revision=0,
        )
    assert caught.value.code == "REQUIREMENT_VERSION_REQUIRED"
    assert not state_path(project).exists()


@pytest.mark.parametrize(
    ("entry", "call"),
    [
        (
            "patch",
            lambda project: writes.patch_entity(
                project,
                entity="requirement",
                entity_id="DEMO-AUTH-001",
                changes={"status": "draft"},
                expected_revision=0,
            ),
        ),
        (
            "preview",
            lambda project: writes.preview_patch(
                project,
                entity="requirement",
                entity_id="DEMO-AUTH-001",
                changes={"status": "draft"},
                expected_revision=0,
            ),
        ),
        (
            "validate",
            lambda project: writes.validate_entity(
                project,
                entity="requirement",
                entity_id="DEMO-AUTH-001",
                changes={"status": "draft"},
            ),
        ),
    ],
)
def test_all_generic_requirement_write_entries_are_closed(project, entry, call):
    before = (project / "docs" / "requirements.yaml").read_bytes()
    with pytest.raises(WriteError) as caught:
        call(project)
    assert caught.value.code == "REQUIREMENT_VERSION_REQUIRED", entry
    assert caught.value.detail["recommendedOperation"] == "requirement-versions"
    assert (project / "docs" / "requirements.yaml").read_bytes() == before
    assert not state_path(project).exists()


def test_snapshot_reads_are_deep_copies(project):
    saved = versions.create_draft(project, update_payload(), actor="alice")
    version_id = saved["requirementVersionId"]
    fetched = versions.get_version(project, "DEMO-AUTH-001", version_id)
    fetched["content"]["title"] = "被调用方篡改"
    again = versions.get_version(project, "DEMO-AUTH-001", version_id)
    assert again["content"]["title"] == "登录（新）"

    with pytest.raises(WriteError) as caught:
        versions.create_draft(
            project,
            update_payload(expectedRevision=1, idempotencyKey="status", changes={"status": "active"}),
        )
    assert caught.value.code == "REQUIREMENT_VERSION_REQUIRED"

def test_explicit_revision_without_changes_reports_shape_not_duplicate(project):
    created = versions.create_draft(project, create_payload())
    rid, vid = created["requirementId"], created["requirementVersionId"]
    before = state_path(project).read_bytes()
    with pytest.raises(WriteError) as failure:
        versions.create_draft(project, {"requirementId": rid, "baseVersionId": vid,
            "expectedRevision": 1, "idempotencyKey": "revision-flat", "description": "Revised"})
    assert failure.value.code == "VALIDATION"
    assert "changes" in str(failure.value)
    assert state_path(project).read_bytes() == before
    updated = versions.create_draft(project, {"requirementId": rid, "baseVersionId": vid,
        "expectedRevision": 1, "idempotencyKey": "revision-flat", "changes": {"description": "Revised"}})
    assert updated["revision"] == 2
    assert updated["version"]["baseVersionId"] == vid
    assert versions.get_version(project, rid, vid)["contentHash"] == created["version"]["contentHash"]


def test_create_draft_requires_explicit_revision_and_idempotency_key(project):
    missing_revision = create_payload()
    missing_revision.pop("expectedRevision")
    with pytest.raises(WriteError) as revision_error:
        versions.create_draft(project, missing_revision)
    assert revision_error.value.code == "REVISION_REQUIRED"

    missing_key = create_payload(idempotencyKey="")
    with pytest.raises(WriteError) as key_error:
        versions.create_draft(project, missing_key)
    assert key_error.value.code == "IDEMPOTENCY_REQUIRED"
    assert not state_path(project).exists()


def test_invalid_revision_uses_cas_conflict_without_fragment(project):
    first = versions.create_draft(project, create_payload(), actor="alice")
    before_state = state(project)
    before_yaml = (project / "docs" / "requirements.yaml").read_bytes()

    with pytest.raises(WriteError) as caught:
        versions.create_draft(
            project,
            {
                "requirementId": "DEMO-AUTH-002",
                "expectedRevision": first["revision"] - 1,
                "idempotencyKey": "stale-update",
                "changes": {"title": "不会落盘"},
            },
            actor="alice",
        )
    assert caught.value.code == "CAS_CONFLICT"
    assert state(project) == before_state
    assert (project / "docs" / "requirements.yaml").read_bytes() == before_yaml


def test_stored_version_content_is_hash_verified_on_read(project):
    result = versions.create_draft(project, create_payload(), actor="alice")
    document = state(project)
    version = document["requirements"]["DEMO-AUTH-002"]["versions"][result["requirementVersionId"]]
    version["content"]["title"] = "篡改后的历史内容"
    state_path(project).write_text(json.dumps(document, ensure_ascii=False), encoding="utf-8")

    with pytest.raises(WriteError) as caught:
        versions.get_version(project, "DEMO-AUTH-002", result["requirementVersionId"])
    assert caught.value.code == "VERSION_IMMUTABLE"


def test_tombstoned_requirement_is_distinct_from_never_existing(project):
    document = versions._empty_state()
    document["tombstones"]["DEMO-AUTH-999"] = {
        "requirementId": "DEMO-AUTH-999",
        "deletedAt": "2026-11-10T00:00:00Z",
        "deletedBy": "admin",
        "reason": "误建",
    }
    state_path(project).parent.mkdir(parents=True, exist_ok=True)
    state_path(project).write_text(json.dumps(document, ensure_ascii=False), encoding="utf-8")

    with pytest.raises(WriteError) as deleted:
        versions.list_versions(project, "DEMO-AUTH-999")
    assert deleted.value.code == "REQUIREMENT_DELETED"

    with pytest.raises(WriteError) as absent:
        versions.list_versions(project, "DEMO-AUTH-998")
    assert absent.value.code == "NOT_FOUND"


def test_version_ids_alone_address_compare_and_list_is_cursor_paginated(project):
    first = versions.create_draft(project, create_payload(), actor="alice")
    second = versions.create_draft(
        project,
        {
            "requirementId": "DEMO-AUTH-002",
            "expectedRevision": 1,
            "idempotencyKey": "second",
            "changes": {"title": "找回密码（二）"},
        },
        actor="alice",
    )

    compared = versions.compare(project, first["requirementVersionId"], second["requirementVersionId"])
    assert compared["changedFields"] == ["title"]

    page_one = versions.list_versions(project, "DEMO-AUTH-002", cursor=None, limit=1)
    assert len(page_one["versions"]) == 1
    assert page_one["nextCursor"]
    page_two = versions.list_versions(project, "DEMO-AUTH-002", cursor=page_one["nextCursor"], limit=1)
    assert len(page_two["versions"]) == 1
    assert page_two["nextCursor"] is None


def test_activation_preflight_takes_only_version_id_and_uses_trusted_probe(project, monkeypatch):
    draft = versions.create_draft(project, update_payload(), actor="alice")
    version_id = draft["requirementVersionId"]
    versions.approve(
        project,
        version_id,
        {"decision": "approved", "reviewer": "reviewer", "reason": "通过", "expectedRevision": 1, "idempotencyKey": "approve"},
        actor="reviewer",
    )
    monkeypatch.setattr(
        versions,
        "_probe_execution_references",
        lambda _project, _requirement_id: {
            "status": "known",
            "source": "test-trusted-probe",
            "checkedAt": "2026-11-10T00:00:00Z",
            "references": [],
        },
    )

    decision = versions.activation_preflight(project, version_id)
    assert decision["ok"] is True
    assert decision["revision"] == 2


def test_activation_preflight_still_rejects_existing_execution_references(project, monkeypatch):
    draft = versions.create_draft(project, update_payload(), actor="alice")
    version_id = draft["requirementVersionId"]
    versions.approve(project, version_id, {
        "decision": "approved", "reviewer": "reviewer", "reason": "通过",
        "expectedRevision": 1, "idempotencyKey": "approve",
    }, actor="reviewer")
    monkeypatch.setattr(versions, "_probe_execution_references", lambda _project, _requirement_id: {
        "status": "known", "source": "test-trusted-probe", "checkedAt": "2026-11-10T00:00:00Z",
        "references": [{"kind": "ticket", "id": "T-1"}],
    })
    decision = versions.activation_preflight(project, version_id)
    assert decision["ok"] is False
    assert decision["errorCode"] == "EXECUTION_REFERENCE_UNKNOWN"


def test_requirement_content_hash_v1_fixed_vector():
    content = {
        "title": "跨平台哈希",
        "moduleId": "auth",
        "priority": "P0",
        "risk": "high",
        "source": "需求池",
        "description": "第一行\r\n第二行",
        "acceptanceCriteria": [
            {"acId": "DEMO-AUTH-100-AC-001", "text": "给定输入当保存则 Hash 稳定"}
        ],
    }
    assert versions.compute_content_hash(content) == "33ba83e928ed97442f27bd23ea61a0d6cf815cf859f024b716c11f8baa659b4a"


def cli_call(project: Path, payload: dict):
    workspace = project.parents[1]
    process = subprocess.run(
        [
            sys.executable,
            str(Path(__file__).resolve().parents[2] / "packages/dev-workbench/runtime/cli.py"),
            "requirement-versions",
            "--workspace",
            str(workspace),
            "--project",
            "demo",
            "--json",
            "--input",
        ],
        input=json.dumps(payload, ensure_ascii=False),
        text=True,
        encoding="utf-8",
        capture_output=True,
        env={**os.environ, "PYTHONUTF8": "1"},
        timeout=120,
    )
    assert process.returncode == 0, process.stderr
    return json.loads(process.stdout)


def activate_evidence(version: dict, revision: int) -> dict:
    return {
        "complete": True,
        "checkedAt": "2026-11-10T00:00:00Z",
        "validUntil": "2999-01-01T00:00:00Z",
        "requirementRevision": revision,
        "contentHash": version["contentHash"],
        "productAssetRevision": "none@0",
        "testCaseRevision": "none@0",
    }


def test_cli_get_action(project):
    created = versions.create_draft(project, create_payload(), actor="alice")
    result = cli_call(project, {
        "action": "get",
        "requirementId": created["requirementId"],
        "requirementVersionId": created["requirementVersionId"],
    })
    assert result["requirementVersionId"] == created["requirementVersionId"]
    assert result["contentHash"] == created["version"]["contentHash"]


def test_cli_list_action_cursor_pagination(project):
    created = versions.create_draft(project, create_payload(), actor="alice")
    first = cli_call(project, {"action": "list", "requirementId": created["requirementId"], "limit": 1})
    assert len(first["versions"]) == 1
    assert first["nextCursor"] is None


def test_cli_create_draft_action(project):
    result = cli_call(project, {
        "action": "create-draft",
        "request": create_payload(idempotencyKey="cli-create"),
    })
    assert result["ok"] is True
    assert state(project)["requirements"][result["requirementId"]]["revision"] == 1


def _native_default_fields():
    return {
        "requirementId": "", "baseVersionId": "", "releaseId": "",
        "changes": {
            "title": "", "moduleId": "", "description": "", "priority": "", "risk": "", "source": "",
            "acceptanceCriteria": [], "addAcceptanceCriteria": [], "removeAcceptanceCriteria": [],
        },
    }


def test_native_schema_defaults_create_one_immutable_draft_and_replay(project):
    payload = create_payload(idempotencyKey="native-new", **_native_default_fields())
    first = cli_call(project, {"action": "create-draft", "request": payload})
    assert first["ok"] is True
    assert first["revision"] == 1
    second = cli_call(project, {"action": "create-draft", "request": payload})
    assert second["replayed"] is True
    assert second["requirementId"] == first["requirementId"]
    versioned = state(project)["requirements"][first["requirementId"]]
    assert len(versioned["versions"]) == 1
    assert versioned["activeVersionId"] is None
    assert first["row"]["status"] == "draft"
    assert first["version"]["content"]["title"] == payload["title"]


@pytest.mark.parametrize("overrides", [
    {"changes": {"title": "actual edit"}},
    {"changes": {"removeAcceptanceCriteria": ["AC-1"]}},
    {"changes": {"status": "active"}},
    {"changes": {"unknownField": ""}},
    {"baseVersionId": "RV-missing"},
    {"requirementId": "DEMO-MISSING-999"},
    {"expectedRevision": 1},
])
def test_native_schema_defaults_do_not_convert_ambiguous_update_to_new(project, overrides):
    before = (project / "docs/requirements.yaml").read_bytes()
    payload = create_payload(**_native_default_fields())
    payload.update(overrides)
    with pytest.raises(WriteError):
        versions.create_draft(project, payload)
    assert (project / "docs/requirements.yaml").read_bytes() == before
    assert not state_path(project).exists()


def test_existing_requirement_can_intentionally_clear_source(project):
    first = versions.create_draft(project, create_payload())
    second = versions.create_draft(project, {
        "requirementId": first["requirementId"],
        "baseVersionId": first["requirementVersionId"],
        "expectedRevision": 1,
        "idempotencyKey": "clear-source",
        "changes": {"source": ""},
    })
    assert second["requirementId"] == first["requirementId"]
    assert second["revision"] == 2
    assert second["version"]["content"]["source"] == ""


def test_native_schema_defaults_keep_invalid_priority_visible(project):
    payload = create_payload(priority="medium", **_native_default_fields())
    with pytest.raises(WriteError) as caught:
        versions.create_draft(project, payload)
    assert caught.value.code == "VALIDATION"
    assert not state_path(project).exists()


def test_cli_compare_action(project):
    first = versions.create_draft(project, create_payload(), actor="alice")
    second = versions.create_draft(project, {
        "requirementId": first["requirementId"],
        "expectedRevision": 1,
        "idempotencyKey": "cli-second",
        "changes": {"title": "新标题"},
    }, actor="alice")
    result = cli_call(project, {
        "action": "compare",
        "fromVersionId": first["requirementVersionId"],
        "toVersionId": second["requirementVersionId"],
    })
    assert result["changedFields"] == ["title"]


def test_cli_restore_as_draft_action(project):
    first = versions.create_draft(project, create_payload(), actor="alice")
    result = cli_call(project, {
        "action": "restore-as-draft",
        "requirementVersionId": first["requirementVersionId"],
        "request": {"expectedRevision": 1, "idempotencyKey": "cli-restore", "reason": "回退"},
    })
    assert result["version"]["sourceVersionId"] == first["requirementVersionId"]


def test_cli_approve_action(project):
    first = versions.create_draft(project, create_payload(), actor="alice")
    result = cli_call(project, {
        "action": "approve",
        "requirementVersionId": first["requirementVersionId"],
        "request": {
            "decision": "approved",
            "reviewer": "reviewer",
            "reason": "通过",
            "expectedRevision": 1,
            "idempotencyKey": "cli-approve",
        },
    })
    assert result["approval"]["decision"] == "approved"
    assert result["version"]["status"] == "review"


def test_cli_activation_preflight_action_fails_closed(project):
    first = versions.create_draft(project, create_payload(), actor="alice")
    versions.approve(project, first["requirementVersionId"], {
        "decision": "approved",
        "reviewer": "reviewer",
        "reason": "通过",
        "expectedRevision": 1,
        "idempotencyKey": "preflight-approve",
    }, actor="reviewer")
    result = cli_call(project, {
        "action": "activation-preflight",
        "requirementVersionId": first["requirementVersionId"],
    })
    assert result["ok"] is True


def test_cli_activate_action_fails_closed(project, monkeypatch):
    first = versions.create_draft(project, create_payload(), actor="alice")
    approved = versions.approve(project, first["requirementVersionId"], {
        "decision": "approved",
        "reviewer": "reviewer",
        "reason": "通过",
        "expectedRevision": 1,
        "idempotencyKey": "activate-approve",
    }, actor="reviewer")
    result = cli_call(project, {
        "action": "activate",
        "requirementVersionId": first["requirementVersionId"],
        "request": {
            "expectedRevision": approved["revision"],
            "idempotencyKey": "cli-activate",
            "evidence": activate_evidence(approved["version"], approved["revision"]),
        },
    })
    assert result["ok"] is True
    assert state(project)["requirements"][result["requirementId"]]["activeVersionId"] == first["requirementVersionId"]

def test_state_status_tampering_fails_closed(project):
    created = versions.create_draft(project, create_payload(), actor="alice")
    document = state(project)
    version = document["requirements"][created["requirementId"]]["versions"][created["requirementVersionId"]]
    version["status"] = "active"
    version["activation"] = {"activatedAt": "2026-11-10T00:00:00Z", "activatedBy": "forger", "approvalId": None, "evidence": None}
    state_path(project).write_text(json.dumps(document, ensure_ascii=False), encoding="utf-8")

    with pytest.raises(WriteError) as caught:
        versions.get_version(project, created["requirementId"], created["requirementVersionId"])
    assert caught.value.code == "STATE_PROJECTION_INVALID"


def test_active_pointer_tampering_fails_closed(project):
    created = versions.create_draft(project, create_payload(), actor="alice")
    document = state(project)
    document["requirements"][created["requirementId"]]["activeVersionId"] = "RV-DEMO-AUTH-002-9999"
    state_path(project).write_text(json.dumps(document, ensure_ascii=False), encoding="utf-8")

    with pytest.raises(WriteError) as caught:
        versions.list_versions(project, created["requirementId"])
    assert caught.value.code == "STATE_PROJECTION_INVALID"


def test_event_payload_tampering_fails_closed(project):
    created = versions.create_draft(project, create_payload(), actor="alice")
    document = state(project)
    document["events"][0]["actor"] = "forger"
    state_path(project).write_text(json.dumps(document, ensure_ascii=False), encoding="utf-8")

    with pytest.raises(WriteError) as caught:
        versions.get_version(project, created["requirementId"], created["requirementVersionId"])
    assert caught.value.code == "EVENT_LOG_INVALID"


def test_event_truncation_fails_closed(project):
    created = versions.create_draft(project, create_payload(), actor="alice")
    document = state(project)
    document["events"] = []
    state_path(project).write_text(json.dumps(document, ensure_ascii=False), encoding="utf-8")

    with pytest.raises(WriteError) as caught:
        versions.list_versions(project, created["requirementId"])
    assert caught.value.code == "EVENT_LOG_INVALID"


def test_malformed_event_container_is_not_reset_to_empty(project):
    created = versions.create_draft(project, create_payload(), actor="alice")
    document = state(project)
    document["events"] = {"forged": True}
    state_path(project).write_text(json.dumps(document, ensure_ascii=False), encoding="utf-8")

    with pytest.raises(WriteError) as caught:
        versions.list_versions(project, created["requirementId"])
    assert caught.value.code == "STATE_SCHEMA_INVALID"


def test_idempotency_record_tampering_fails_closed(project):
    created = versions.create_draft(project, create_payload(), actor="alice")
    document = state(project)
    document["idempotency"]["create-1"]["result"]["requirementVersionId"] = "RV-FORGED"
    state_path(project).write_text(json.dumps(document, ensure_ascii=False), encoding="utf-8")

    with pytest.raises(WriteError) as caught:
        versions.create_draft(project, create_payload(), actor="alice")
    assert caught.value.code == "IDEMPOTENCY_RECORD_INVALID"
    assert state(project) == document


def test_event_sequence_gap_fails_closed(project):
    created = versions.create_draft(project, create_payload(), actor="alice")
    document = state(project)
    document["events"][0]["sequence"] = 2
    document["events"][0]["eventId"] = "RVE-00000002"
    document["events"][0]["payloadHash"] = versions._event_hash(document["events"][0])
    document["eventHeadHash"] = document["events"][0]["payloadHash"]
    state_path(project).write_text(json.dumps(document, ensure_ascii=False), encoding="utf-8")

    with pytest.raises(WriteError) as caught:
        versions.get_version(project, created["requirementId"], created["requirementVersionId"])
    assert caught.value.code == "EVENT_LOG_INVALID"


def test_event_payload_hash_tampering_fails_closed(project):
    created = versions.create_draft(project, create_payload(), actor="alice")
    document = state(project)
    document["events"][0]["payloadHash"] = "0" * 64
    state_path(project).write_text(json.dumps(document, ensure_ascii=False), encoding="utf-8")

    with pytest.raises(WriteError) as caught:
        versions.get_version(project, created["requirementId"], created["requirementVersionId"])
    assert caught.value.code == "EVENT_LOG_INVALID"


def test_lifecycle_event_referencing_unknown_version_fails_closed(project):
    created = versions.create_draft(project, create_payload(), actor="alice")
    document = state(project)
    versions._append_event(
        document,
        "approval.recorded",
        created["requirementId"],
        "forger",
        requirementRevision=2,
        requirementVersionId="RV-FORGED-0001",
        contentHash=created["version"]["contentHash"],
        approvalId="RVA-FORGED",
        decision="approved",
        reviewer="forger",
        reason="伪造审批",
        approvedAt="2026-11-10T00:00:00Z",
    )
    state_path(project).write_text(json.dumps(document, ensure_ascii=False), encoding="utf-8")

    with pytest.raises(WriteError) as caught:
        versions.get_version(project, created["requirementId"], created["requirementVersionId"])
    assert caught.value.code == "EVENT_LOG_INVALID"


def test_activation_event_referencing_unknown_approval_fails_closed(project):
    created = versions.create_draft(project, create_payload(), actor="alice")
    approved = versions.approve(
        project,
        created["requirementVersionId"],
        {
            "decision": "approved",
            "reviewer": "reviewer",
            "reason": "通过",
            "expectedRevision": 1,
            "idempotencyKey": "unknown-approval-review",
        },
        actor="reviewer",
    )
    document = state(project)
    versions._append_event(
        document,
        "version.activated",
        created["requirementId"],
        "forger",
        requirementRevision=approved["revision"] + 1,
        requirementVersionId=created["requirementVersionId"],
        previousVersionId=None,
        contentHash=created["version"]["contentHash"],
        approvalId="RVA-FORGED",
        activatedAt="2026-11-10T00:00:00Z",
        activatedBy="forger",
        supersededAt=None,
        evidence=activate_evidence(created["version"], approved["revision"]),
    )
    state_path(project).write_text(json.dumps(document, ensure_ascii=False), encoding="utf-8")

    with pytest.raises(WriteError) as caught:
        versions.get_version(project, created["requirementId"], created["requirementVersionId"])
    assert caught.value.code == "EVENT_LOG_INVALID"


def write_release_ledger(project: Path, *, status: str = "draft") -> None:
    write_yaml(project / "docs/功能模块/releases.yaml", {
        "schema_version": 1,
        "releases": [{
            "release_id": "DEMO-REL-001",
            "name": "版本一",
            "status": status,
            "target_branch": "dev",
            "baseline_branch": "master",
            "requirements": [],
        }],
    })


def test_create_draft_with_release_id_joins_release(project):
    write_release_ledger(project)
    result = cli_call(project, {
        "action": "create-draft",
        "request": create_payload(
            title="版本需求",
            idempotencyKey="create-rel-1",
            releaseId="DEMO-REL-001",
        ),
    })
    assert result["ok"] is True
    assert result["releaseJoined"] is True
    assert result["releaseId"] == "DEMO-REL-001"
    ledger = yaml.safe_load((project / "docs/功能模块/releases.yaml").read_text(encoding="utf-8"))
    assert ledger["releases"][0]["requirements"] == [{"requirement_id": result["requirementId"]}]
    assert ledger["revision"] == 1


def test_create_draft_with_locked_release_does_not_save_requirement(project):
    write_release_ledger(project, status="archived")
    before = (project / "docs/requirements.yaml").read_text(encoding="utf-8")
    result = cli_call(project, {
        "action": "create-draft",
        "request": create_payload(
            title="不能落盘的需求",
            idempotencyKey="create-rel-2",
            releaseId="DEMO-REL-001",
        ),
    })
    assert result["error"]["code"] == "RELEASE_STATUS_LOCKED"
    assert (project / "docs/requirements.yaml").read_text(encoding="utf-8") == before

def test_superagent_can_only_trust_a_draft_visible_in_the_project_catalog(project):
    from workbench.catalog import load_catalog

    created = versions.create_draft(project, create_payload())
    rid = created["requirementId"]
    ledger = project / "docs" / "requirements.yaml"
    snapshot = yaml.safe_load(ledger.read_text(encoding="utf-8"))
    assert any(row["requirement_id"] == rid for row in load_catalog(project).requirements)
    assert versions.list_versions(project, rid)["workspaceVisibleVersionId"] == created["requirementVersionId"]

    missing = {**snapshot, "requirements": [row for row in snapshot["requirements"] if row["requirement_id"] != rid]}
    write_yaml(ledger, missing)
    assert versions.list_versions(project, rid)["latestVersionId"] == created["requirementVersionId"]
    assert versions.list_versions(project, rid)["workspaceVisibleVersionId"] is None

    row = next(row for row in snapshot["requirements"] if row["requirement_id"] == rid)
    row["title"] = "stale projection with the same revision"
    write_yaml(ledger, snapshot)
    assert versions.list_versions(project, rid)["workspaceVisibleVersionId"] is None


def test_activation_delivery_receipt_is_durable_idempotent_and_bound_to_event(project, monkeypatch):
    draft = versions.create_draft(project, update_payload(), actor="alice")
    version_id = draft["requirementVersionId"]
    versions.approve(project, version_id, {"decision": "approved", "reviewer": "reviewer", "reason": "pass",
        "expectedRevision": 1, "idempotencyKey": "approve-delivery"}, actor="reviewer")
    request = {"evidence": activate_evidence(draft["version"], 2), "expectedRevision": 2, "idempotencyKey": "activate-delivery"}
    activated = versions.activate(project, version_id, request, actor="reviewer")
    assert activated["eventDeliveryPending"] is True
    pending = versions.recover_activation_deliveries(project)["events"]
    assert len(pending) == 1 and pending[0]["eventId"] == activated["deliveryEventId"]
    event = pending[0]
    receipt = {key: event[key] for key in ("eventId", "payloadHash", "requirementId", "requirementVersionId", "requirementRevision")}
    receipt["receiptId"] = "a" * 64
    with pytest.raises(WriteError, match="不一致"):
        versions.acknowledge_activation_delivery(project, {**receipt, "payloadHash": "b" * 64})
    yaml_path = project / "docs" / "requirements.yaml"
    before = yaml_path.read_bytes()
    state_before = state_path(project).read_bytes()
    original = versions._save_activation_receipts
    calls = [0]
    def interrupted(project_path, next_state):
        original(project_path, next_state)
        if not calls[0]:
            calls[0] += 1
            raise OSError("synthetic lost acknowledgement")
    monkeypatch.setattr(versions, "_save_activation_receipts", interrupted)
    with pytest.raises(OSError, match="synthetic"):
        versions.acknowledge_activation_delivery(project, receipt)
    monkeypatch.setattr(versions, "_save_activation_receipts", original)
    replay = versions.acknowledge_activation_delivery(project, receipt)
    assert replay["replayed"] is True
    assert versions.recover_activation_deliveries(project)["events"] == []
    with pytest.raises(WriteError, match="另一回执"):
        versions.acknowledge_activation_delivery(project, {**receipt, "receiptId": "b" * 64})
    assert len(versions._load_activation_receipts(project, state(project))) == 1
    # Old version readers still see exactly the original lifecycle ledger.
    assert state_path(project).read_bytes() == state_before
    assert yaml_path.read_bytes() == before
    assert versions.get_version(project, draft["requirementId"], version_id)["activation"]["deliveryPending"] is False
    result = versions.activate(project, version_id, request, actor="reviewer")
    assert result["replayed"] is True and result["eventDeliveryPending"] is False
    assert result["deliveryReceiptId"] == receipt["receiptId"]
    with pytest.raises(WriteError) as caught:
        versions.activate(project, "some-other-version", request, actor="reviewer")
    assert caught.value.code == "IDEMPOTENCY_CONFLICT"


def test_activation_delivery_waits_for_projection_repair(project, monkeypatch):
    draft = versions.create_draft(project, update_payload(), actor="alice")
    version_id = draft["requirementVersionId"]
    versions.approve(project, version_id, {"decision": "approved", "reviewer": "reviewer", "reason": "pass",
        "expectedRevision": 1, "idempotencyKey": "approve-projection-delivery"}, actor="reviewer")
    original = versions._project
    monkeypatch.setattr(versions, "_project", lambda *args, **kwargs: "synthetic projection failure")
    request = {"evidence": activate_evidence(draft["version"], 2), "expectedRevision": 2, "idempotencyKey": "activation-project-repair"}
    activated = versions.activate(project, version_id, request, actor="reviewer")
    assert activated["eventDeliveryPending"] is True
    assert versions.recover_activation_deliveries(project)["events"] == []
    assert draft["requirementId"] in state(project)["projectionPendingIds"]
    event = next(item for item in state(project)["events"] if item["type"] == "activation.delivery_pending")
    receipt = {key: event[key] for key in ("eventId", "payloadHash", "requirementId", "requirementVersionId", "requirementRevision")}
    receipt["receiptId"] = "c" * 64
    with pytest.raises(WriteError) as caught:
        versions.acknowledge_activation_delivery(project, receipt)
    assert caught.value.code == "PROJECTION_PENDING"
    monkeypatch.setattr(versions, "_project", original)
    pending = versions.recover_activation_deliveries(project)
    assert pending["projectionPendingIds"] == []
    assert [item["eventId"] for item in pending["events"]] == [event["eventId"]]
    projected = yaml.safe_load((project / "docs" / "requirements.yaml").read_text(encoding="utf-8"))
    assert projected["requirements"][0]["status"] == "active"
    assert len([change for change in projected["changes"] if change.get("action") == "activated"]) == 1
    assert versions.acknowledge_activation_delivery(project, receipt)["ok"] is True
    assert versions.recover_activation_deliveries(project)["events"] == []
    receipt_path = versions._activation_receipt_path(project)
    damaged = json.loads(receipt_path.read_text(encoding="utf-8"))
    damaged["receipts"][event["eventId"]]["receiptId"] = "d" * 64
    receipt_path.write_text(json.dumps(damaged), encoding="utf-8")
    with pytest.raises(WriteError) as caught:
        versions.recover_activation_deliveries(project)
    assert caught.value.code == "DELIVERY_RECEIPT_INVALID"


def test_activation_recovery_does_not_initialize_unversioned_project(project):
    assert versions.recover_activation_deliveries(project)["events"] == []
    assert not state_path(project).exists()
    assert not versions._activation_receipt_path(project).exists()
