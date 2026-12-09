"""修复阶段回归：项目初始化只做工程事务、跳过项留痕、取消可终止、模板日期不写死。

对应反馈：FB-20261031-002 / 003 / 005 / 007 / 039。
"""
from __future__ import annotations

import hashlib
from datetime import datetime, timezone
from pathlib import Path

import pytest
import yaml

from dev_workbench.project_init import (
    cancel_project_init,
    execute_project_init,
    get_project_init_status,
    prepare_project_init,
)


@pytest.fixture
def workspace(tmp_path: Path) -> Path:
    root = tmp_path / "workspace"
    root.mkdir()
    (root / "DEV_WORKSPACE.yaml").write_text("schema_version: 2\nprojects: {}\n", encoding="utf-8")
    return root


def revision(root: Path) -> str:
    return hashlib.sha256((root / "DEV_WORKSPACE.yaml").read_bytes()).hexdigest()


def prepare(root: Path, init_id: str, **draft) -> dict:
    return prepare_project_init(root, {
        "initId": init_id,
        "expectedRevision": revision(root),
        "draft": {"projectId": "demo", "name": "Demo", **draft},
    })


def execute(root: Path, prepared: dict, key: str = "fix-confirm-1") -> dict:
    return execute_project_init(root, {
        "initId": prepared["initId"],
        "planDigest": prepared["planDigest"],
        "expectedRevision": prepared["expectedRevision"],
        "idempotencyKey": key,
    })


def full_draft(root: Path, **overrides) -> dict:
    draft = {
        "mode": "unified",
        "acquisition": "empty",
        "remoteLayout": "project-root",
        "docsSource": "create",
        "docsRemoteUrl": "",
        "docsBranch": "",
        "projectRoot": str(root / "demo-init"),
        "projectGit": "init",
        "workspaceGit": "skip",
        "branch": "main",
    }
    draft.update(overrides)
    return draft


def front_matter_updated(text: str) -> str:
    lines = text.splitlines()
    assert lines and lines[0].strip() == "---", text[:60]
    for line in lines[1:]:
        if line.strip() == "---":
            break
        if line.startswith("updated:"):
            return line.split(":", 1)[1].strip()
    raise AssertionError("front matter 缺少 updated" if text else "empty")


def test_cancel_without_frozen_plan_terminates_session(workspace: Path):
    """FB-20261031-007：未冻结方案（无 status.json）的会话取消必须成功且状态可读。"""
    status = cancel_project_init(workspace, {"initId": "prep-cancel"})

    assert status["state"] == "cancelled"
    assert status["stage"] == "cancelled"
    assert status["cancelRequested"] is True
    assert status["cancelledAt"]
    assert "取消" in status["error"]

    persisted = get_project_init_status(workspace, {"initId": "prep-cancel"})
    assert persisted["state"] == "cancelled"
    assert persisted.get("plan") is None
    assert (workspace / ".dev-workbench" / "project-init" / "prep-cancel" / "status.json").is_file()


def test_cancel_before_execute_creates_nothing(workspace: Path):
    """FB-20261031-046：取消后给出终态与取消时间，且不创建项目文件。"""
    prepared = prepare(workspace, "cancel-before-execute", **full_draft(workspace))
    status = cancel_project_init(workspace, {"initId": "cancel-before-execute"})

    assert status["state"] == "cancelled"
    assert status["cancelledAt"] == status["updatedAt"]
    assert "未创建或修改任何项目文件" in status["error"]
    assert not Path(prepared["draft"]["projectRoot"]).exists()
    assert get_project_init_status(workspace, {"initId": "cancel-before-execute"})["state"] == "cancelled"

    # 已取消的会话不能再被执行：执行入口看到取消标记后直接收在 cancelled，不落任何文件。
    replay = execute(workspace, prepared)
    assert replay["state"] == "cancelled"
    assert not Path(prepared["draft"]["projectRoot"]).exists()
    assert replay["registered"] is False


def test_skipped_questions_become_pending_decisions(workspace: Path):
    """FB-20261031-005：靠默认值补上的决定必须在方案里标成「待定」。"""
    prepared = prepare(workspace, "skip-answers", mode="unified")

    pending = prepared["plan"]["pendingDecisions"]
    fields = {item["field"] for item in pending}
    assert {"acquisition", "projectGit", "workspaceGit", "branch"} <= fields
    for item in pending:
        assert item["label"] and item["value"]
    assert any("未经你确认" in warning for warning in prepared["plan"]["warnings"])

    answered = prepare(workspace, "answered", **full_draft(workspace))
    assert answered["plan"]["pendingDecisions"] == []


@pytest.mark.parametrize("relative", ["README.md", "AGENTS.md"])
def test_generated_conventions_use_today_not_hardcoded_date(workspace: Path, relative: str):
    """FB-20261031-039：生成的 README.md / AGENTS.md 的 updated 不得写死未来日期。"""
    before = datetime.now(timezone.utc).date().isoformat()
    prepared = prepare(workspace, "stamp-date", **full_draft(workspace))
    result = execute(workspace, prepared)
    after = datetime.now(timezone.utc).date().isoformat()
    assert result["state"] == "completed"

    text = (Path(result["projectRoot"]) / relative).read_text(encoding="utf-8")
    updated = front_matter_updated(text)
    assert updated in {before, after}, updated
    assert updated >= before
    # 模板占位符必须已被替换，不能漏到生成文件里。
    assert "{{" not in text.split("---", 2)[1]


def test_result_reports_engineering_only_scope(workspace: Path):
    """FB-20261031-002/003：初始化不写业务需求、不做首次提交，结果区必须如实说明。"""
    prepared = prepare(workspace, "engineering-only", **full_draft(workspace))
    result = execute(workspace, prepared)

    assert result["requirementId"] == ""
    assert result["requirementPath"] == ""
    requirements_path = Path(result["assetsDir"]) / "docs" / "功能模块" / "requirements.yaml"
    assert yaml.safe_load(requirements_path.read_text(encoding="utf-8"))["requirements"] == []
    assert any("业务需求请进入项目后按需登记" in item for item in result["notExecuted"])
    assert any(item.startswith("未执行首次提交") for item in result["notExecuted"])
    assert not (Path(result["projectRoot"]) / ".git" / "logs").exists()
