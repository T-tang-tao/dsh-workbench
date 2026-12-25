"""批次 3 回归：旧台账写操作统一信封、legacy update 的 CAS、损坏台账可定位、并发写排队。"""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest
import yaml

RUNTIME = Path(__file__).resolve().parents[2] / "packages/dev-workbench/runtime"
CLI = RUNTIME / "cli.py"


def dump(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(yaml.safe_dump(value, allow_unicode=True, sort_keys=False), encoding="utf-8")


@pytest.fixture
def project(tmp_path):
    root = tmp_path / "workspace"
    project = root / "project" / "demo"
    dump(root / "DEV_WORKSPACE.yaml", {"schema_version": 2, "projects": {"demo": "project/demo"}})
    dump(project / "TEST_PROJECT.yaml", {
        "schema_version": 2,
        "project": {"id": "demo", "name": "Demo", "prefix": "DEMO"},
        "assets": {
            "requirements": "docs/功能模块/requirements.yaml",
            "feedback": "docs/功能模块/feedback.yaml",
            "proposals": "docs/功能模块/proposals.yaml",
            "defects": "docs/功能模块/defects.yaml",
        },
    })
    dump(project / "docs/功能模块/requirements.yaml", {"modules": [], "changes": [], "requirements": [], "traceability": {}})
    dump(project / "docs/功能模块/feedback.yaml", {"feedback": [
        {"feedback_id": "FB-20260101-001", "title": "既有反馈", "description": "正文", "module": "测试",
         "severity": "low", "status": "open", "source": "", "linked_requirement_id": "", "created": "2026-01-01",
         "revision": 3, "updated": "2026-01-01T00:00:00Z", "updated_by": "human"},
    ]})
    dump(project / "docs/功能模块/proposals.yaml", {"proposals": [
        {"proposal_id": "PROP-20260101-001", "title": "既有方案", "description": "正文", "module": "测试",
         "kind": "new-module", "status": "draft", "plan": "计划", "impact": "影响", "source": "",
         "linked_requirement_ids": [], "linked_feedback_ids": [], "created": "2026-01-01",
         "updated_at": "2026-01-01", "revisions": [], "revision": 2,
         "updated": "2026-01-01T00:00:00Z", "updated_by": "human"},
    ]})
    dump(project / "docs/功能模块/defects.yaml", {"defects": [
        {"defect_id": "DFT-20260101-001", "title": "既有缺陷", "module_id": "测试", "severity": "low",
         "status": "new", "expected": "期望", "actual": "实际", "evidence": [], "external_url": "",
         "requirement_ids": [], "case_ids": [], "regression_case_ids": [], "discovered_in": None,
         "created": "2026-01-01", "revision": 1, "updated": "2026-01-01T00:00:00Z", "updated_by": "human"},
    ]})
    return root


def call(root: Path, operation: str, payload: dict, *, expect_code: int = 0):
    environment = dict(os.environ)
    environment.update(PYTHONUTF8="1", PYTHONIOENCODING="utf-8")
    environment["PYTHONPATH"] = str(RUNTIME) + os.pathsep + str(RUNTIME / "core")
    result = subprocess.run(
        [sys.executable, str(CLI), operation, "--workspace", str(root), "--project", "demo", "--json", "--input"],
        input=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        capture_output=True, env=environment, cwd=str(RUNTIME),
    )
    stdout = result.stdout.decode("utf-8", "replace").strip()
    try:
        parsed = json.loads(stdout)
    except ValueError:  # pragma: no cover - 出错时给出可读诊断
        pytest.fail(f"CLI stdout 必须是单个 JSON：rc={result.returncode} stdout={stdout!r}")
    assert result.returncode == expect_code, f"rc={result.returncode} stdout={stdout}"
    return parsed


def ledger(root: Path, name: str) -> dict:
    return yaml.safe_load((root / "project/demo/docs/功能模块" / name).read_text(encoding="utf-8"))


def test_create_feedback_returns_uniform_envelope(project):
    result = call(project, "create-feedback", {
        "title": "新反馈", "description": "正文", "module": "测试", "severity": "low",
    })
    assert result["ok"] is True
    assert result["revision"] == 1
    # 返回形状必须与 api.ts 的 FeedbackRow 契约一致（camelCase）；缺失 id/linkedRequirementId
    # 会让 Remote 返回类型校验判 invalid output（F19）。
    assert result["id"].startswith("FB-")
    assert result["linkedRequirementId"] == ""
    assert "feedback_id" not in result


def test_create_defect_returns_row_contract_shape(project):
    result = call(project, "create-defect", {
        "title": "新缺陷", "severity": "high", "expected": "期望", "actual": "实际",
    })
    assert result["ok"] is True
    assert result["id"].startswith("DFT-")
    assert result["caseIds"] == [] and result["regressionCaseIds"] == []
    assert "defect_id" not in result


def test_feedback_list_is_projected_for_remote_contract(project):
    rows = call(project, "feedback", {})["feedback"]
    assert rows
    assert all(set(("id", "title", "linkedRequirementId", "revision")) <= set(row) for row in rows)
    assert all("feedback_id" not in row for row in rows)


def test_create_feedback_validation_failure_uses_error_code(project):
    result = call(project, "create-feedback", {"title": "", "description": "正文"})
    assert result["ok"] is False
    assert result["error"]["code"] == "VALIDATION"
    assert result["error"]["message"]
    assert ledger(project, "feedback.yaml")["feedback"][0]["revision"] == 3


def test_update_feedback_rejects_stale_revision(project):
    result = call(project, "update-feedback", {
        "feedbackId": "FB-20260101-001", "status": "closed", "expectedRevision": 99,
    })
    assert result["ok"] is False
    assert result["error"]["code"] == "CONFLICT"
    assert result["error"]["detail"]["currentRevision"] == 3
    assert ledger(project, "feedback.yaml")["feedback"][0]["status"] == "open"


def test_update_feedback_without_revision_is_allowed_but_warns(project):
    result = call(project, "update-feedback", {"feedbackId": "FB-20260101-001", "status": "closed"})
    assert result["ok"] is True
    assert result["revision"] == 4
    assert any("expectedRevision" in warning for warning in result["warnings"])
    assert ledger(project, "feedback.yaml")["feedback"][0]["status"] == "closed"


def test_update_feedback_matching_revision_succeeds(project):
    result = call(project, "update-feedback", {
        "feedbackId": "FB-20260101-001", "status": "closed", "expectedRevision": 3,
    })
    assert result["ok"] is True
    assert result["revision"] == 4
    assert "warnings" not in result


@pytest.mark.parametrize("linked_id", [None, "", "OTHER-REQ-999"])
def test_feedback_conversion_rejects_missing_or_unknown_requirement(project, linked_id):
    before = ledger(project, "feedback.yaml")
    payload = {"feedbackId": "FB-20260101-001", "status": "converted", "expectedRevision": 3}
    if linked_id is not None:
        payload["linkedRequirementId"] = linked_id
    result = call(project, "update-feedback", payload)
    assert result["ok"] is False
    assert result["error"]["code"] == "VALIDATION"
    assert ledger(project, "feedback.yaml") == before


def test_feedback_conversion_links_existing_draft_and_preserves_requirement(project):
    path = project / "project/demo/docs/功能模块/requirements.yaml"
    requirement = {"requirement_id": "DEMO-REQ-001", "status": "draft", "title": "Draft"}
    dump(path, {"requirements": [requirement]})
    before = path.read_bytes()
    result = call(project, "update-feedback", {
        "feedbackId": "FB-20260101-001", "status": "converted",
        "linkedRequirementId": "DEMO-REQ-001", "expectedRevision": 3,
    })
    assert result["ok"] is True
    assert result["linkedRequirementId"] == "DEMO-REQ-001"
    assert result["revision"] == 4
    assert path.read_bytes() == before


def test_revise_proposal_rejects_stale_revision(project):
    result = call(project, "revise-proposal", {
        "proposalId": "PROP-20260101-001", "title": "改过的方案", "expectedRevision": 1,
    })
    assert result["ok"] is False
    assert result["error"]["code"] == "CONFLICT"
    assert result["error"]["detail"]["currentRevision"] == 2
    assert ledger(project, "proposals.yaml")["proposals"][0]["title"] == "既有方案"


def test_update_defect_missing_id_reports_not_found(project):
    result = call(project, "update-defect", {"defectId": "DFT-不存在", "status": "open"})
    assert result["ok"] is False
    assert result["error"]["code"] == "NOT_FOUND"


def test_broken_ledger_error_points_at_file_and_line(project):
    target = project / "project/demo/docs/功能模块/feedback.yaml"
    target.write_text(target.read_text(encoding="utf-8") + "\n  bad: [unclosed\n", encoding="utf-8")
    result = call(project, "feedback", {}, expect_code=2)
    message = " ".join(result.get("errors") or [])
    assert "feedback.yaml" in message
    assert "YAML" in message


def test_concurrent_creates_queue_instead_of_busy(project):
    environment = dict(os.environ)
    environment.update(PYTHONUTF8="1", PYTHONIOENCODING="utf-8")
    environment["PYTHONPATH"] = str(RUNTIME) + os.pathsep + str(RUNTIME / "core")
    procs = []
    for index in range(3):
        payload = json.dumps({
            "title": f"并发反馈 {index}", "description": "正文", "module": "测试", "severity": "low",
        }, ensure_ascii=False).encode("utf-8")
        procs.append((subprocess.Popen(
            [sys.executable, str(CLI), "create-feedback", "--workspace", str(project), "--project", "demo", "--json", "--input"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=environment, cwd=str(RUNTIME),
        ), payload))
    results = []
    for proc, payload in procs:
        out, _ = proc.communicate(payload, timeout=60)
        results.append(json.loads(out.decode("utf-8", "replace").strip() or "{}"))
    assert [item.get("ok") for item in results] == [True, True, True], results
    titles = [row["title"] for row in ledger(project, "feedback.yaml")["feedback"]]
    assert sum(1 for title in titles if title.startswith("并发反馈")) == 3
    assert len({item["id"] for item in results}) == 3


def test_github_feedback_external_key_is_authoritative_and_idempotent(project):
    first = call(project, "create-feedback", {
        "title": "[#9] original", "description": "synthetic original", "source": "GitHub T-tang-tao/dsh-workbench#9",
        "externalKey": "github:T-tang-tao/dsh-workbench#9",
    })
    assert first["ok"] and first["externalKey"] == "github:t-tang-tao/dsh-workbench#9"
    before = ledger(project, "feedback.yaml")
    replay = call(project, "create-feedback", {
        "title": "[#9] upstream changed", "description": "do not overwrite local feedback",
        "source": "GitHub t-tang-tao/DSH-WORKBENCH#9", "externalKey": "github:t-tang-tao/DSH-WORKBENCH#9",
    })
    assert replay["ok"] and replay["id"] == first["id"] and replay["replayedExternal"] is True
    assert replay["title"] == first["title"]
    assert ledger(project, "feedback.yaml") == before
    legacy = call(project, "create-feedback", {"title": "[#10] old import", "description": "old host import",
        "source": "GitHub T-tang-tao/dsh-workbench#10"})
    migrated = call(project, "create-feedback", {"title": "[#10] same", "description": "retry",
        "source": "GitHub t-tang-tao/DSH-WORKBENCH#10", "externalKey": "github:t-tang-tao/dsh-workbench#10"})
    assert migrated["id"] == legacy["id"] and migrated["replayedExternal"] is True
    bad = call(project, "create-feedback", {"title": "cross repo", "description": "wrong",
        "source": "GitHub o/other#9", "externalKey": "github:t-tang-tao/dsh-workbench#9"})
    assert bad["ok"] is False and bad["error"]["code"] == "VALIDATION"
