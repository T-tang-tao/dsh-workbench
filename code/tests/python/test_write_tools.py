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
        "expectedRevision": 0,
        "idempotencyKey": "cli-create-reset-password",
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
        "expectedRevision": 0,
        "idempotencyKey": "cli-create-duplicate",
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
        "expectedRevision": 0,
        "idempotencyKey": "cli-create-invalid-ac",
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
        "expectedRevision": 0,
        "idempotencyKey": "cli-create-unknown-module",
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
        "idempotencyKey": "cli-update-logout",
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

    missing = call(project, "requirement-update", {
        "requirementId": "DEMO-AUTH-002",
        "title": "无 revision",
        "idempotencyKey": "cli-update-missing-revision",
    })
    assert missing["ok"] is False
    assert missing["error"]["code"] == "REVISION_REQUIRED"

    stale = call(project, "requirement-update", {
        "requirementId": "DEMO-AUTH-002",
        "expectedRevision": 0,
        "idempotencyKey": "cli-update-stale",
        "title": "过期 revision",
    })
    assert stale["ok"] is False
    assert stale["error"]["code"] == "CAS_CONFLICT"
    assert stale["error"]["detail"]["currentRevision"] == 1



def test_cli_requirement_update_creates_draft_without_replacing_active(project):
    result = call(project, "requirement-update", {
        "requirementId": "DEMO-AUTH-001",
        "expectedRevision": 0,
        "idempotencyKey": "cli-update-active-draft",
        "description": "新版本草案正文",
    })

    assert result["ok"] is True
    assert result["revision"] == 1
    assert result["version"]["status"] == "draft"
    active = ledger(project)["requirements"][0]
    assert active["status"] == "active"
    assert active["description"] == "合法账号可以登录"



def test_cli_requirement_update_conflict_precedes_version_save(project):
    """过期 revision 优先报 CAS_CONFLICT，不允许基于旧内容创建新 Draft。"""
    result = call(project, "requirement-update", {
        "requirementId": "DEMO-AUTH-001",
        "expectedRevision": 7,
        "idempotencyKey": "cli-update-conflict",
        "description": "改写 active 正文",
    })

    assert result["ok"] is False
    assert result["error"]["code"] == "CAS_CONFLICT"
    assert result["error"]["detail"]["currentRevision"] == 0


def test_cli_requirement_update_force_cannot_bypass_revision(project):
    result = call(project, "requirement-update", {
        "requirementId": "DEMO-AUTH-002",
        "title": "强制写",
        "idempotencyKey": "cli-update-force",
        "force": True,
    })

    assert result["ok"] is False
    assert result["error"]["code"] == "REVISION_REQUIRED"
    assert not journal_rows(project)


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
    before_text = (project / "docs/feedback.yaml").read_text(encoding="utf-8")

    result = call(project, "write-preview", {
        "entity": "feedback",
        "entityId": "FB-20260101-001",
        "expectedRevision": 0,
        "changes": {"title": "预览标题"},
    })

    assert result["ok"] is True
    assert result["wouldConflict"] is False
    assert result["currentRevision"] == 0
    assert result["before"]["title"] == "登录页文案"
    assert result["after"]["title"] == "预览标题"
    assert {"field": "title", "before": "登录页文案", "after": "预览标题"} in result["diff"]
    assert (project / "docs/feedback.yaml").read_text(encoding="utf-8") == before_text
    assert journal_rows(project) == []

    stale = call(project, "write-preview", {
        "entity": "feedback",
        "entityId": "FB-20260101-001",
        "expectedRevision": 3,
        "changes": {"title": "预览标题"},
    })
    assert stale["ok"] is True
    assert stale["wouldConflict"] is True


def test_cli_validate_entity_returns_errors_without_writing(project):
    before = yaml.safe_load((project / "docs/feedback.yaml").read_text(encoding="utf-8"))

    result = call(project, "validate-entity", {
        "entity": "feedback",
        "entityId": "FB-20260101-001",
        "changes": {"title": "  "},
    })

    assert result["ok"] is False
    assert any(item["field"] == "title" for item in result["errors"])
    assert yaml.safe_load((project / "docs/feedback.yaml").read_text(encoding="utf-8")) == before

    ok = call(project, "validate-entity", {"entity": "feedback", "entityId": "FB-20260101-001"})
    assert ok["ok"] is True
    assert ok["errors"] == []


def test_cli_requirement_generic_preview_and_validation_are_closed(project):
    for operation, payload in (
        ("write-preview", {
            "entity": "requirement",
            "entityId": "DEMO-AUTH-002",
            "changes": {"title": "预览标题"},
        }),
        ("validate-entity", {
            "entity": "requirement",
            "entityId": "DEMO-AUTH-002",
        }),
    ):
        result = call(project, operation, payload)
        assert result["ok"] is False
        assert result["error"]["code"] == "REQUIREMENT_VERSION_REQUIRED"
        assert result["error"]["detail"]["recommendedOperation"] == "requirement-versions"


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


# ---------------------------------------------------------------------------
# 头部注释块（数据完整性回归：写入口丢头注释时，verify/audit 全绿也发现不了）
# ---------------------------------------------------------------------------
HEADER = (
    "# 被测系统 = 工作台（本文件由写工具维护，勿手改）\n"
    "#\n"
    "# 结构：modules → changes → requirements → traceability\n"
    "# 字段约定：status 取 draft / active / deferred。\n"
)


def with_header(project):
    path = project / "docs/requirements.yaml"
    text = path.read_text(encoding="utf-8")
    assert not text.startswith("#")
    path.write_text(HEADER + "\n" + text, encoding="utf-8")
    return HEADER


def assert_header_kept(text, header=HEADER):
    """头部注释块逐字节保留，且仍是「头部 + 恰好一个空行 + 正文」。"""
    assert text.startswith(header), text[:200]
    rest = text[len(header):]
    assert rest.startswith("\n"), repr(rest[:20])
    assert not rest[1:].startswith("\n"), "头部与正文之间出现了多个空行"


def test_cli_requirement_create_keeps_header_comment_block(project):
    """dsh_dev_requirement_create 的 CLI 落盘入口：建 draft 后头注释块逐字节保留。"""
    header = with_header(project)

    result = call(project, "requirement-create", {
        "moduleId": "auth",
        "title": "找回密码",
        "priority": "P0",
        "risk": "medium",
        "description": "用户可以通过邮箱重置密码",
        "acceptanceCriteria": ["给定已注册邮箱当提交重置申请则发送重置邮件"],
        "expectedRevision": 0,
        "idempotencyKey": "header-create-reset-password",
    })

    assert result["ok"] is True
    assert result["entityId"] == "DEMO-AUTH-003"
    text = (project / "docs/requirements.yaml").read_text(encoding="utf-8")
    assert_header_kept(text)
    assert text.splitlines()[: len(header.splitlines())] == header.splitlines()
    data = ledger(project)
    assert [row["requirement_id"] for row in data["requirements"]][-1] == "DEMO-AUTH-003"
    assert data["modules"][0]["module_id"] == "auth"


def _write_operations():
    """入口清单取自实际注册的写协议 operation 表，不手写一份会漂的清单。"""
    if str(RUNTIME) not in sys.path:
        sys.path.insert(0, str(RUNTIME))
    from dev_workbench.cli import WRITE_PROTOCOL_OPERATIONS

    return sorted(WRITE_PROTOCOL_OPERATIONS)


WRITE_ENTRY_PAYLOADS = {
    "entity-patch": {
        "entity": "feedback",
        "entityId": "FB-20260101-001",
        "expectedRevision": 0,
        "idempotencyKey": "header-keep-entity-patch",
        "changes": {"status": "closed"},
    },
    "module-create": {"moduleId": "billing", "name": "计费", "docs": "docs/功能模块/billing"},
    "requirement-create": {
        "moduleId": "auth",
        "title": "找回密码",
        "priority": "P0",
        "risk": "medium",
        "description": "用户可以通过邮箱重置密码",
        "acceptanceCriteria": ["给定已注册邮箱当提交重置申请则发送重置邮件"],
        "expectedRevision": 0,
        "idempotencyKey": "header-keep-requirement-create",
    },
    "requirement-versions": {
        "action": "create-draft",
        "request": {
            "moduleId": "auth",
            "title": "找回密码",
            "priority": "P0",
            "risk": "medium",
            "description": "用户可以通过邮箱重置密码",
            "acceptanceCriteria": ["给定已注册邮箱当提交重置申请则发送重置邮件"],
            "expectedRevision": 0,
            "idempotencyKey": "header-keep-version-create",
        },
    },
    "requirement-update": {
        "requirementId": "DEMO-AUTH-002",
        "expectedRevision": 0,
        "idempotencyKey": "header-keep-requirement-update",
        "title": "登出（改）",
        "addAcceptanceCriteria": ["给定未登录当点击登出则停留在登录页"],
    },
    "validate-entity": {"entity": "feedback", "entityId": "FB-20260101-001"},
    "write-preview": {"entity": "feedback", "entityId": "FB-20260101-001", "changes": {"status": "closed"}},
    "join-release-requirement": {"releaseId": "DEMO-REL-001", "requirementId": "DEMO-AUTH-002"},
}


@pytest.mark.parametrize("operation", _write_operations())
def test_registered_write_entries_keep_header_comment_block(project, operation):
    """每个注册的写协议入口跑一遍：只要它重写台账，头部注释块必须原样还在。"""
    header = with_header(project)
    path = project / "docs/requirements.yaml"

    if operation == "ledger-normalize":
        base = [sys.executable, str(RUNTIME / "cli.py"), operation, "--workspace", str(project.parent.parent),
                "--project", "demo", "--json", "--path", str(path)]
        dry = subprocess.run(base, input="", text=True, encoding="utf-8", capture_output=True,
                             env={**os.environ, "PYTHONUTF8": "1"}, timeout=120)
        assert dry.returncode == 0, dry.stderr
        assert_header_kept(path.read_text(encoding="utf-8"), header)
        written = subprocess.run(base + ["--write"], input="", text=True, encoding="utf-8", capture_output=True,
                                 env={**os.environ, "PYTHONUTF8": "1"}, timeout=120)
        assert written.returncode == 0, written.stderr
    else:
        payload = WRITE_ENTRY_PAYLOADS[operation]
        if operation == "join-release-requirement":
            (project / "docs/功能模块").mkdir(parents=True, exist_ok=True)
            (project / "docs/功能模块/releases.yaml").write_text(
                "schema_version: 1\nreleases:\n  - release_id: DEMO-REL-001\n    name: 版本一\n    status: draft\n    target_branch: dev\n    baseline_branch: master\n    requirements: []\n",
                encoding="utf-8",
            )
        process = cli(project, operation, payload)
        assert process.returncode == 0, process.stderr
        assert process.stdout.strip(), process.stderr

    assert_header_kept(path.read_text(encoding="utf-8"), header)


def test_header_block_detection_survives_blank_line_and_hash_only_line():
    """「头部注释 + 空行 + modules:」形态要稳：裸 ``#``、缩进注释、尾部空行都不打散。"""
    from workbench.ledger_io import header_comment_block, header_comment_block_kept

    text = "# a\n#\n#  缩进注释\n\nmodules: []\n"
    assert header_comment_block(text) == "# a\n#\n#  缩进注释"
    assert header_comment_block(text + "\n\n") == "# a\n#\n#  缩进注释"
    assert header_comment_block_kept(text, "# a\n#\n#  缩进注释\n\nmodules: []\n") is True
    assert header_comment_block_kept(text, "modules: []\n") is False
    assert header_comment_block_kept(text, "# a\n\nmodules: []\n") is False
