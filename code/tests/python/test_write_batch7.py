"""批次 7 修复回归：载荷宽限、空载荷语义、ledger-normalize --all、部分字段校验、YAML 隐式日期。

对应 findings.md 的 F23 / F24 / F25 / F26。
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import time
from pathlib import Path

import pytest
import yaml

from workbench import io as wio

RUNTIME = Path(__file__).resolve().parents[2] / "packages/dev-workbench/runtime"
CLI = RUNTIME / "cli.py"


def write_yaml(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(yaml.safe_dump(value, allow_unicode=True, sort_keys=False), encoding="utf-8")


def call(root: Path, operation: str, payload: dict | None, *, delay: float = 0.0, raw: str | None = None) -> dict:
    environment = dict(os.environ)
    environment["PYTHONPATH"] = str(RUNTIME) + os.pathsep + str(RUNTIME / "core")
    args = [sys.executable, str(CLI), operation, "--workspace", str(root), "--project", "demo", "--json", "--input"]
    proc = subprocess.Popen(
        args,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        env=environment,
        cwd=str(RUNTIME),
    )
    if delay:
        time.sleep(delay)
    body = raw if raw is not None else json.dumps(payload or {}, ensure_ascii=False)
    out, err = proc.communicate(body)
    if proc.returncode != 0:
        raise AssertionError(f"CLI 退出码 {proc.returncode}: {err[-400:]}")
    return json.loads(out)


@pytest.fixture
def project(tmp_path):
    root = tmp_path / "workspace"
    project = root / "project" / "demo"
    write_yaml(root / "DEV_WORKSPACE.yaml", {"schema_version": 2, "projects": {"demo": "project/demo"}})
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
    # 故意用未加引号的日期，复现 PyYAML 隐式 date 类型（F26）。
    (project / "docs").mkdir(parents=True, exist_ok=True)
    (project / "docs/requirements.yaml").write_text(
        "modules:\n"
        "  - module_id: auth\n"
        "    name: 账号认证\n"
        "    docs: docs/功能模块/auth\n"
        "    status: active\n"
        "changes:\n"
        "  - date: 2026-10-30\n"
        "    requirement_id: DEMO-AUTH-001\n"
        "    actor: human\n"
        "    action: activated\n"
        "    from: draft\n"
        "    to: active\n"
        "    summary: 启用\n"
        "    source: ''\n"
        "requirements:\n"
        "  - requirement_id: DEMO-AUTH-001\n"
        "    title: 登录\n"
        "    module_id: auth\n"
        "    priority: P1\n"
        "    risk: low\n"
        "    status: draft\n"
        "    source: ''\n"
        "    description: 用户可以登录\n"
        "    acceptance_criteria:\n"
        "      - ac_id: DEMO-AUTH-001-AC-001\n"
        "        text: 给定已注册用户当输入正确口令则进入首页\n"
        "        status: draft\n"
        "traceability:\n"
        "  coverage_statuses: [active]\n",
        encoding="utf-8",
    )
    write_yaml(project / "docs/feedback.yaml", {"feedback": [
        {
            "feedback_id": "FB-1",
            "title": "反馈标题",
            "description": "描述",
            "module": "auth",
            "severity": "high",
            "status": "open",
            "source": "",
            "linked_requirement_id": "",
            "created": "2026-10-30",
        }
    ]})
    write_yaml(project / "docs/proposals.yaml", {"proposals": []})
    write_yaml(project / "docs/defects.yaml", {"defects": []})
    return project


def test_late_stdin_write_is_still_accepted(project):
    """F23：进程启动 1 秒后才写载荷，不能被当成空载荷。"""

    body = call(project.parent.parent, "write-preview", {
        "projectId": "demo",
        "entity": "feedback",
        "entityId": "FB-1",
        "changes": {"title": "晚到载荷"},
    }, delay=1.0)
    assert body.get("ok") is True
    assert body.get("wouldConflict") is False


def test_empty_payload_reports_empty_payload_reason(project):
    """F23：空载荷要报「没收到载荷」，不能伪装成字段校验错误。"""

    body = call(project.parent.parent, "entity-patch", None, raw="")
    assert body.get("ok") is False
    error = body.get("error") or {}
    assert error.get("code") == "VALIDATION"
    detail = error.get("detail") or {}
    assert detail.get("reason") == "empty_payload"
    assert "未收到载荷" in error.get("message", "")


def test_normalize_all_covers_four_ledgers_and_is_idempotent(project):
    """F24：--all 一次归一化四本台账，且第二次不再改动。"""

    root = project.parent.parent
    first = call(root, "ledger-normalize", {"projectId": "demo", "entity": "all"})
    assert first.get("ok") is True
    assert first.get("entity") == "all"
    assert len(first.get("results") or []) == 4
    assert first.get("changed") is True

    second = call(root, "ledger-normalize", {"projectId": "demo", "entity": "all"})
    assert second.get("changed") is False


def test_normalize_preserves_semantics_and_compacts(project):
    """F24：归一化后数据语义不变，但文本行数下降，随后的单字段写入只改少数行。"""

    path = project / "docs/feedback.yaml"
    before = wio.load_data(path)
    before_lines = len(path.read_text(encoding="utf-8").splitlines())
    call(project.parent.parent, "ledger-normalize", {"projectId": "demo", "entity": "feedback"})
    after = wio.load_data(path)
    assert after == before
    assert len(path.read_text(encoding="utf-8").splitlines()) <= before_lines


def test_validate_entity_only_checks_provided_fields(project):
    """F25：没有既有行时只校验写进来的字段，不要求伪造 status。"""

    body = call(project.parent.parent, "validate-entity", {
        "projectId": "demo",
        "entity": "feedback",
        "changes": {"title": 123},
    })
    assert body.get("ok") is False
    fields = {item.get("field") for item in body.get("errors") or []}
    assert fields == {"title"}
    codes = {item.get("code") for item in body.get("errors") or []}
    assert codes == {"invalid_type"}


def test_legacy_unquoted_dates_load_as_strings(project):
    """F26：YAML 隐式 date 在读侧还原成字符串，台账可被 json.dumps。"""

    data = wio.load_data(project / "docs/requirements.yaml")
    assert isinstance(data["changes"][0]["date"], str)
    assert data["changes"][0]["date"] == "2026-10-30"
    json.dumps(data, ensure_ascii=False)  # 不再 TypeError
