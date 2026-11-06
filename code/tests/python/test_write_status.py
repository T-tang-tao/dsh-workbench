"""F11：需求状态推进必须有 expectedRevision（人工确认），不能盲写把草稿标成 active。"""
from __future__ import annotations

import sys
from pathlib import Path

import pytest
import yaml

RUNTIME = Path(__file__).resolve().parents[2] / "packages/dev-workbench/runtime"
if str(RUNTIME) not in sys.path:
    sys.path.insert(0, str(RUNTIME))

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


def patch_status(project: Path, status: str, expected=None, actor: str = "agent:dsh"):
    payload = {"requirementId": "DEMO-AUTH-001", "status": status}
    if expected is not None:
        payload["expectedRevision"] = expected
    return writes.update_requirement(project, payload, actor=actor)


def test_status_change_without_expected_revision_is_rejected(project):
    with pytest.raises(writes.WriteError) as error:
        patch_status(project, "active")
    assert error.value.code == "REVISION_REQUIRED"
    assert "expectedRevision" in error.value.message

    ledger = yaml.safe_load((project / "docs/功能模块/requirements.yaml").read_text(encoding="utf-8"))
    assert ledger["requirements"][0]["status"] == "draft"


def test_status_change_with_revision_is_accepted_and_journaled(project):
    result = patch_status(project, "active", expected=0)
    assert result["row"]["status"] == "active"
    assert result["revision"] == 1

    ledger = yaml.safe_load((project / "docs/功能模块/requirements.yaml").read_text(encoding="utf-8"))
    assert ledger["requirements"][0]["status"] == "active"
    assert ledger["changes"][-1]["action"] == "activated"
    assert ledger["changes"][-1]["actor"] == "agent:dsh"


def test_status_change_with_stale_revision_conflicts(project):
    with pytest.raises(writes.WriteError) as error:
        patch_status(project, "active", expected=99)
    assert error.value.code == "CONFLICT"


def test_preview_warns_when_status_change_lacks_revision(project):
    preview = writes.preview_patch(
        project, entity="requirement", entity_id="DEMO-AUTH-001", changes={"status": "active"}
    )
    assert preview["wouldConflict"] is False
    assert any("expectedRevision" in str(item) for item in preview["warnings"])
