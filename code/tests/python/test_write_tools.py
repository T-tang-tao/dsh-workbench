"""写工具（数据治理 P0(b)）：CLI 的 5 个 operation 与 JSON 契约。"""
from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess
import sys
import threading

import pytest
import yaml

RUNTIME = Path(__file__).resolve().parents[2] / "packages/dev-workbench/runtime"


def write_yaml(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(yaml.safe_dump(value, allow_unicode=True, sort_keys=False), encoding="utf-8")


@pytest.fixture
def project(tmp_path):
    workspace = tmp_path / "workspace"
    project = workspace / "project" / "demo"
    write_yaml(workspace / "DEV_WORKSPACE.yaml", {"schema_version": 2, "projects": {"demo": "project/demo"}})
    write_yaml(project / "TEST_PROJECT.yaml", {
        "schema_version": 2,
        "project": {"id": "demo", "name": "Demo", "prefix": "DEMO"},
        "assets": {
            "requirements": "docs/requirements.yaml",
            "feedback": "docs/feedback.yaml",
            "proposals": "docs/proposals.yaml",
            "defects": "docs/defects.yaml",
        },
    })
    write_yaml(project / "docs/requirements.yaml", {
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
                    {"ac_id": "DEMO-AUTH-001-AC-001", "text": "给定合法账号当提交登录则进入工作台", "status": "active"}
                ],
            },
            {
                "requirement_id": "DEMO-AUTH-002",
                "title": "登出",
                "module_id": "auth",
                "priority": "P2",
                "risk": "low",
                "status": "draft",
                "source": "",
                "description": "已登录用户可以登出",
                "acceptance_criteria": [
                    {"ac_id": "DEMO-AUTH-002-AC-001", "text": "给定已登录当点击登出则返回登录页", "status": "draft"}
                ],
            },
        ],
        "traceability": {"coverage_statuses": ["active"]},
    })
    write_yaml(project / "docs/feedback.yaml", {"feedback": [{
        "feedback_id": "FB-20260101-001",
        "title": "登录页文案",
        "description": "文案不一致",
        "module": "auth",
        "severity": "medium",
        "status": "open",
        "source": "",
        "linked_requirement_id": "",
        "created": "2026-01-01",
    }]})
    write_yaml(project / "docs/proposals.yaml", {"proposals": []})
    write_yaml(project / "docs/defects.yaml", {"defects": []})
    return project


def cli(project, operation, payload=None, actor=None):
    workspace = project.parent.parent
    args = [
        sys.executable,
        str(RUNTIME / "cli.py"),
        operation,
        "--workspace",
        str(workspace),
        "--project",
        "demo",
        "--json",
    ]
    if actor:
        args += ["--actor", actor]
    stdin = ""
    if payload is not None:
        args.append("--input")
        stdin = json.dumps(payload, ensure_ascii=False)
    return subprocess.run(
        args,
        input=stdin,
        text=True,
        encoding="utf-8",
        capture_output=True,
        env={**os.environ, "PYTHONUTF8": "1"},
        timeout=120,
    )


def call(project, operation, payload=None, actor=None):
    process = cli(project, operation, payload, actor)
    assert process.returncode == 0, process.stderr
    assert process.stdout.strip(), process.stderr
    return json.loads(process.stdout)


def ledger(project):
    return yaml.safe_load((project / "docs/requirements.yaml").read_text(encoding="utf-8"))


def journal_rows(project):
    path = project / ".index" / "writes.jsonl"
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


# ---------------------------------------------------------------------------
# requirement-create
# ---------------------------------------------------------------------------
def test_cli_requirement_create_appends_row_change_and_journal(project):
    result = call(project, "requirement-create", {
        "moduleId": "auth",
        "title": "找回密码",
        "priority": "P0",
        "risk": "medium",
        "description": "用户可以通过邮箱重置密码",
        "acceptanceCriteria": ["给定已注册邮箱当提交重置申请则发送重置邮件"],
    })

    assert result["ok"] is True
    assert result["entity"] == "requirement"
    assert result["revision"] == 1
    assert result["replayed"] is False
    row = result["row"]
    assert row["requirement_id"] == "DEMO-AUTH-003"
    assert result["entityId"] == "DEMO-AUTH-003"
    assert row["status"] == "draft"
    assert row["revision"] == 1
    assert row["updated_by"] == "agent:dsh"
    assert row["acceptance_criteria"][0]["ac_id"] == "DEMO-AUTH-003-AC-001"

    data = ledger(project)
    assert [item["requirement_id"] for item in data["requirements"]] == [
        "DEMO-AUTH-001",
        "DEMO-AUTH-002",
        "DEMO-AUTH-003",
    ]
    assert data["modules"][0]["module_id"] == "auth"
    assert data["traceability"] == {"coverage_statuses": ["active"]}
    assert data["changes"][-1]["requirement_id"] == "DEMO-AUTH-003"
    assert data["changes"][-1]["action"] == "created"
    assert journal_rows(project)[-1]["op"] == "create"


def test_cli_requirement_create_rejects_duplicate_explicit_id(project):
    """页面/工具链路显式传 requirementId 时，重复 ID 必须被业务层拒绝（F32）。"""
    before = ledger(project)
    result = call(project, "requirement-create", {
        "requirementId": "DEMO-AUTH-001",
        "moduleId": "auth",
        "title": "重复需求",
        "priority": "P1",
        "risk": "medium",
        "description": "用于验证重复 ID 被拒",
        "acceptanceCriteria": ["给定账号已存在当重复创建则拒绝"],
    })

    assert result["ok"] is False
    assert result["error"]["code"] == "VALIDATION"
    errors = result["error"]["detail"]["errors"]
    assert errors[0]["field"] == "requirement_id"
    assert errors[0]["code"] == "duplicate"
    assert ledger(project) == before


def test_cli_requirement_create_rejects_ac_without_given_when_then(project):
    before = ledger(project)
    result = call(project, "requirement-create", {
        "moduleId": "auth",
        "title": "不合格 AC",
        "priority": "P1",
        "risk": "medium",
        "description": "描述",
        "acceptanceCriteria": ["登录成功"],
    })

    assert result["ok"] is False
    assert result["error"]["code"] == "VALIDATION"
    fields = {item["field"] for item in result["error"]["detail"]["errors"]}
    assert any("acceptance_criteria" in field for field in fields)
    assert ledger(project) == before


def test_cli_requirement_create_rejects_unknown_module(project):
    result = call(project, "requirement-create", {
        "moduleId": "nope",
        "title": "未知模块",
        "priority": "P1",
        "risk": "low",
        "description": "描述",
        "acceptanceCriteria": ["给定条件当操作则结果"],
    })

    assert result["ok"] is False
    assert result["error"]["code"] == "VALIDATION"
    messages = " ".join(item["message"] for item in result["error"]["detail"]["errors"])
    assert "nope" in messages


# ---------------------------------------------------------------------------
# requirement-update
# ---------------------------------------------------------------------------
def test_cli_requirement_update_uses_revision_cas(project):
    result = call(project, "requirement-update", {
        "requirementId": "DEMO-AUTH-002",
        "expectedRevision": 0,
        "title": "登出（改）",
        "addAcceptanceCriteria": ["给定未登录当点击登出则停留在登录页"],
    })

    assert result["ok"] is True
    assert result["revision"] == 1
    row = result["row"]
    assert row["title"] == "登出（改）"
    assert [item["ac_id"] for item in row["acceptance_criteria"]] == [
        "DEMO-AUTH-002-AC-001",
        "DEMO-AUTH-002-AC-002",
    ]

    missing = call(project, "requirement-update", {"requirementId": "DEMO-AUTH-002", "title": "无 revision"})
    assert missing["ok"] is False
    assert missing["error"]["code"] == "REVISION_REQUIRED"

    stale = call(project, "requirement-update", {
        "requirementId": "DEMO-AUTH-002",
        "expectedRevision": 0,
        "title": "过期 revision",
    })
    assert stale["ok"] is False
    assert stale["error"]["code"] == "CONFLICT"
    assert stale["error"]["detail"]["currentRevision"] == 1


def test_cli_requirement_update_rejects_active_body(project):
    result = call(project, "requirement-update", {
        "requirementId": "DEMO-AUTH-001",
        "expectedRevision": 0,
        "description": "改写 active 正文",
    })

    assert result["ok"] is False
    assert result["error"]["code"] == "FROZEN"
    assert ledger(project)["requirements"][0]["description"] == "合法账号可以登录"


def test_cli_requirement_update_conflict_precedes_frozen(project):
    """过期 revision 优先报 CONFLICT：调用方应先 write-preview 再决定，FROZEN 只解释「为什么改不动」。"""
    result = call(project, "requirement-update", {
        "requirementId": "DEMO-AUTH-001",
        "expectedRevision": 7,
        "description": "改写 active 正文",
    })

    assert result["ok"] is False
    assert result["error"]["code"] == "CONFLICT"
    assert result["error"]["detail"]["currentRevision"] == 0


def test_cli_requirement_update_force_overrides_missing_revision(project):
    result = call(project, "requirement-update", {
        "requirementId": "DEMO-AUTH-002",
        "title": "强制写",
        "force": True,
    })

    assert result["ok"] is True
    assert result["revision"] == 1
    assert journal_rows(project)[-1]["forced"] is True


# ---------------------------------------------------------------------------
# entity-patch
# ---------------------------------------------------------------------------
def test_cli_entity_patch_updates_feedback_and_reports_conflict(project):
    result = call(project, "entity-patch", {
        "entity": "feedback",
        "entityId": "FB-20260101-001",
        "expectedRevision": 0,
        "changes": {"status": "closed"},
    })

    assert result["ok"] is True
    assert result["entity"] == "feedback"
    assert result["revision"] == 1
    feedback = yaml.safe_load((project / "docs/feedback.yaml").read_text(encoding="utf-8"))
    assert feedback["feedback"][0]["status"] == "closed"
    assert feedback["feedback"][0]["updated_by"] == "agent:dsh"

    stale = call(project, "entity-patch", {
        "entity": "feedback",
        "entityId": "FB-20260101-001",
        "expectedRevision": 0,
        "changes": {"status": "open"},
    })
    assert stale["ok"] is False
    assert stale["error"]["code"] == "CONFLICT"


def test_cli_entity_patch_reports_unknown_entity(project):
    result = call(project, "entity-patch", {
        "entity": "case",
        "entityId": "x",
        "expectedRevision": 0,
        "changes": {"title": "x"},
    })

    assert result["ok"] is False
    assert result["error"]["code"] == "VALIDATION"


def test_cli_entity_patch_honours_actor_flag(project):
    result = call(project, "entity-patch", {
        "entity": "feedback",
        "entityId": "FB-20260101-001",
        "expectedRevision": 0,
        "changes": {"title": "新标题"},
    }, actor="agent:alice")

    assert result["row"]["updated_by"] == "agent:alice"
    assert journal_rows(project)[-1]["actor"] == "agent:alice"


# ---------------------------------------------------------------------------
# 幂等
# ---------------------------------------------------------------------------
def test_cli_write_tools_replay_same_idempotency_key(project):
    payload = {
        "entity": "feedback",
        "entityId": "FB-20260101-001",
        "expectedRevision": 0,
        "changes": {"title": "幂等"},
        "idempotencyKey": "cli-key-1",
    }
    first = call(project, "entity-patch", payload)
    second = call(project, "entity-patch", payload)

    assert first["replayed"] is False
    assert second["replayed"] is True
    assert second["revision"] == 1
    assert len(journal_rows(project)) == 1


# ---------------------------------------------------------------------------
# write-preview / validate-entity
# ---------------------------------------------------------------------------
def test_cli_write_preview_reports_diff_and_conflict_without_writing(project):
    before_text = (project / "docs/requirements.yaml").read_text(encoding="utf-8")

    result = call(project, "write-preview", {
        "entity": "requirement",
        "entityId": "DEMO-AUTH-002",
        "expectedRevision": 0,
        "changes": {"title": "预览标题"},
    })

    assert result["ok"] is True
    assert result["wouldConflict"] is False
    assert result["currentRevision"] == 0
    assert result["before"]["title"] == "登出"
    assert result["after"]["title"] == "预览标题"
    assert {"field": "title", "before": "登出", "after": "预览标题"} in result["diff"]
    assert (project / "docs/requirements.yaml").read_text(encoding="utf-8") == before_text
    assert journal_rows(project) == []

    stale = call(project, "write-preview", {
        "entity": "requirement",
        "entityId": "DEMO-AUTH-002",
        "expectedRevision": 3,
        "changes": {"title": "预览标题"},
    })
    assert stale["ok"] is True
    assert stale["wouldConflict"] is True


def test_cli_validate_entity_returns_errors_without_writing(project):
    before = ledger(project)

    result = call(project, "validate-entity", {
        "entity": "requirement",
        "entityId": "DEMO-AUTH-002",
        "changes": {"title": "  "},
    })

    assert result["ok"] is False
    assert any(item["field"] == "title" for item in result["errors"])
    assert ledger(project) == before

    ok = call(project, "validate-entity", {"entity": "requirement", "entityId": "DEMO-AUTH-002"})
    assert ok["ok"] is True
    assert ok["errors"] == []


# ---------------------------------------------------------------------------
# 并发（CLI 级）
# ---------------------------------------------------------------------------
def test_concurrent_cli_patches_only_one_succeeds(project):
    payload = {
        "entity": "feedback",
        "entityId": "FB-20260101-001",
        "expectedRevision": 0,
        "changes": {"title": "并发"},
    }
    results: list[dict] = []
    barrier = threading.Barrier(2)

    def worker() -> None:
        barrier.wait()
        results.append(call(project, "entity-patch", payload))

    threads = [threading.Thread(target=worker) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=120)

    assert len(results) == 2
    successes = [item for item in results if item["ok"]]
    failures = [item for item in results if not item["ok"]]
    assert len(successes) == 1
    assert len(failures) == 1
    assert failures[0]["error"]["code"] in {"CONFLICT", "LOCKED"}
    assert len(journal_rows(project)) == 1
