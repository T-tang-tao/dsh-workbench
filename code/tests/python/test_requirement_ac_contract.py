"""需求 AC 契约：更新 / 追加 / 删除三个入口互不重叠。

事故原型（2026-11-10）：产品把 6 条带 ``id`` 的条目塞进 ``acceptanceCriteria``，
旧实现把「更新这些 AC」静默变成「追加 6 条 AC」，返回成功、没有任何提示。这里把
三个入口的行为钉死：更新缺 ``ac_id`` 一律拒绝、追加只能走 ``addAcceptanceCriteria``、
删除按 ``ac_id`` 整笔原子。
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess
import sys

import pytest
import yaml

from ledger_fixture import write_requirements
from workbench import io as wio
from workbench import writes

RUNTIME = Path(__file__).resolve().parents[2] / "packages/dev-workbench/runtime"


def _write(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(yaml.safe_dump(value, allow_unicode=True, sort_keys=False), encoding="utf-8")


@pytest.fixture
def project(tmp_path):
    workspace = tmp_path / "workspace"
    project = workspace / "project" / "demo"
    _write(workspace / "DEV_WORKSPACE.yaml", {"schema_version": 2, "projects": {"demo": "project/demo"}})
    _write(project / "TEST_PROJECT.yaml", {
        "schema_version": 2,
        "project": {"id": "demo", "name": "Demo", "prefix": "DEMO"},
        "assets": {
            "requirements": "docs/requirements.yaml",
            "feedback": "docs/feedback.yaml",
            "proposals": "docs/proposals.yaml",
            "defects": "docs/defects.yaml",
        },
    })
    write_requirements(project / "docs/requirements.yaml", {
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
                    {"ac_id": "DEMO-AUTH-002-AC-001", "text": "给定已登录当点击登出则返回登录页", "status": "draft"},
                    {"ac_id": "DEMO-AUTH-002-AC-002", "text": "给定会话过期当点击登出则提示重新登录", "status": "draft"},
                ],
            },
        ],
        "traceability": {"coverage_statuses": ["active"]},
    })
    _write(project / "docs/feedback.yaml", {"feedback": []})
    _write(project / "docs/proposals.yaml", {"proposals": []})
    _write(project / "docs/defects.yaml", {"defects": []})
    return project


def ledger_text(project: Path) -> str:
    return (project / "docs" / "requirements.yaml").read_text(encoding="utf-8")


def ledger_row(project: Path, requirement_id: str) -> dict:
    data = yaml.safe_load(ledger_text(project))
    return next(row for row in data["requirements"] if row["requirement_id"] == requirement_id)


def journal_rows(project: Path) -> list[dict]:
    path = project / ".index" / "writes.jsonl"
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def cli(project: Path, operation: str, payload: dict) -> subprocess.CompletedProcess:
    return subprocess.run(
        [
            sys.executable,
            str(RUNTIME / "cli.py"),
            operation,
            "--workspace",
            str(project.parent.parent),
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


# ---------------------------------------------------------------------------
# 更新：只更新，缺 ac_id 一律拒绝
# ---------------------------------------------------------------------------
def test_update_rejects_criteria_without_ac_id(project):
    before = ledger_text(project)
    with pytest.raises(wio.WriteError) as caught:
        writes.update_requirement(project, {
            "requirementId": "DEMO-AUTH-002",
            "acceptanceCriteria": ["新的验收标准"],
            "expectedRevision": 0,
        })

    assert caught.value.code == "VALIDATION"
    assert "缺少 ac_id" in caught.value.message
    assert "addAcceptanceCriteria" in caught.value.message
    assert ledger_text(project) == before
    assert journal_rows(project) == []


def test_update_names_the_id_for_ac_id_mistake(project):
    before = ledger_text(project)
    with pytest.raises(wio.WriteError) as caught:
        writes.update_requirement(project, {
            "requirementId": "DEMO-AUTH-002",
            "acceptanceCriteria": [{"id": "DEMO-AUTH-002-AC-001", "text": "改正文"}],
            "expectedRevision": 0,
        })

    assert caught.value.code == "VALIDATION"
    assert "疑似把 id 当成 ac_id" in caught.value.message
    assert ledger_text(project) == before


def test_update_rejects_unknown_ac_id(project):
    before = ledger_text(project)
    with pytest.raises(wio.WriteError) as caught:
        writes.update_requirement(project, {
            "requirementId": "DEMO-AUTH-002",
            "acceptanceCriteria": [{"acId": "DEMO-AUTH-002-AC-999", "text": "改正文"}],
            "expectedRevision": 0,
        })

    assert caught.value.code == "NOT_FOUND"
    assert ledger_text(project) == before


def test_update_edits_existing_criterion(project):
    writes.update_requirement(project, {
        "requirementId": "DEMO-AUTH-002",
        "acceptanceCriteria": [{"acId": "DEMO-AUTH-002-AC-001", "text": "改过的正文"}],
        "expectedRevision": 0,
    })

    row = ledger_row(project, "DEMO-AUTH-002")
    assert [item["ac_id"] for item in row["acceptance_criteria"]] == [
        "DEMO-AUTH-002-AC-001",
        "DEMO-AUTH-002-AC-002",
    ]
    assert row["acceptance_criteria"][0]["text"] == "改过的正文"


# ---------------------------------------------------------------------------
# 追加：唯一合法的生成通道
# ---------------------------------------------------------------------------
def test_update_appends_only_through_add_acceptance_criteria(project):
    writes.update_requirement(project, {
        "requirementId": "DEMO-AUTH-002",
        "addAcceptanceCriteria": ["给定网络断开当点击登出则提示稍后重试"],
        "expectedRevision": 0,
    })

    row = ledger_row(project, "DEMO-AUTH-002")
    assert [item["ac_id"] for item in row["acceptance_criteria"]] == [
        "DEMO-AUTH-002-AC-001",
        "DEMO-AUTH-002-AC-002",
        "DEMO-AUTH-002-AC-003",
    ]
    assert row["acceptance_criteria"][2]["text"] == "给定网络断开当点击登出则提示稍后重试"
    assert row["acceptance_criteria"][2]["status"] == "draft"


# ---------------------------------------------------------------------------
# 删除：整笔原子
# ---------------------------------------------------------------------------
def test_update_removes_one_criterion(project):
    writes.update_requirement(project, {
        "requirementId": "DEMO-AUTH-002",
        "removeAcceptanceCriteria": ["DEMO-AUTH-002-AC-002"],
        "expectedRevision": 0,
    })

    row = ledger_row(project, "DEMO-AUTH-002")
    assert [item["ac_id"] for item in row["acceptance_criteria"]] == ["DEMO-AUTH-002-AC-001"]
    assert row["revision"] == 1


def test_update_remove_with_unknown_id_rejects_the_whole_write(project):
    before = ledger_text(project)
    with pytest.raises(wio.WriteError) as caught:
        writes.update_requirement(project, {
            "requirementId": "DEMO-AUTH-002",
            "removeAcceptanceCriteria": ["DEMO-AUTH-002-AC-001", "DEMO-AUTH-002-AC-999"],
            "expectedRevision": 0,
        })

    assert caught.value.code == "NOT_FOUND"
    assert "DEMO-AUTH-002-AC-999" in caught.value.message
    # 错一个 id 就一条都不删：文件逐字节未变、没有 journal。
    assert ledger_text(project) == before
    assert journal_rows(project) == []


def test_update_refuses_to_remove_every_criterion(project):
    before = ledger_text(project)
    with pytest.raises(wio.WriteError) as caught:
        writes.update_requirement(project, {
            "requirementId": "DEMO-AUTH-002",
            "removeAcceptanceCriteria": ["DEMO-AUTH-002-AC-001", "DEMO-AUTH-002-AC-002"],
            "expectedRevision": 0,
        })

    assert caught.value.code == "VALIDATION"
    assert "不能删除全部验收标准" in caught.value.message
    assert ledger_text(project) == before
    assert journal_rows(project) == []


# ---------------------------------------------------------------------------
# 不变量：revision CAS 与冻结
# ---------------------------------------------------------------------------
def test_update_still_honours_expected_revision(project):
    before = ledger_text(project)
    with pytest.raises(wio.WriteError) as caught:
        writes.update_requirement(project, {
            "requirementId": "DEMO-AUTH-002",
            "removeAcceptanceCriteria": ["DEMO-AUTH-002-AC-002"],
            "expectedRevision": 7,
        })

    assert caught.value.code == "CONFLICT"
    assert ledger_text(project) == before
    assert journal_rows(project) == []


def test_update_cannot_remove_criteria_from_an_active_requirement(project):
    before = ledger_text(project)
    with pytest.raises(wio.WriteError) as caught:
        writes.update_requirement(project, {
            "requirementId": "DEMO-AUTH-001",
            "removeAcceptanceCriteria": ["DEMO-AUTH-001-AC-001"],
            "expectedRevision": 0,
        })

    assert caught.value.code == "FROZEN"
    assert ledger_text(project) == before


# ---------------------------------------------------------------------------
# 影响用例：需求侧反向挂功能用例（存在性由 audit 判，写入口只校验元素形状）
# ---------------------------------------------------------------------------
def test_update_writes_impact_case_ids_with_either_key(project):
    writes.update_requirement(project, {
        "requirementId": "DEMO-AUTH-002",
        "impactCaseIds": ["DEMO-TC-001", "DEMO-TC-002"],
        "expectedRevision": 0,
    })
    assert ledger_row(project, "DEMO-AUTH-002")["impact_case_ids"] == ["DEMO-TC-001", "DEMO-TC-002"]

    writes.update_requirement(project, {
        "requirementId": "DEMO-AUTH-002",
        "impact_case_ids": ["DEMO-TC-003"],
        "expectedRevision": 1,
    })
    assert ledger_row(project, "DEMO-AUTH-002")["impact_case_ids"] == ["DEMO-TC-003"]


def test_update_rejects_non_string_impact_case_id(project):
    before = ledger_text(project)
    with pytest.raises(wio.WriteError) as caught:
        writes.update_requirement(project, {
            "requirementId": "DEMO-AUTH-002",
            "impactCaseIds": ["DEMO-TC-001", 42],
            "expectedRevision": 0,
        })

    assert caught.value.code == "VALIDATION"
    errors = caught.value.detail["errors"]
    assert errors[0]["field"] == "impact_case_ids[1]"
    assert "第 2 项" in errors[0]["message"]
    assert ledger_text(project) == before
    assert journal_rows(project) == []


def test_update_rejects_empty_impact_case_id(project):
    before = ledger_text(project)
    with pytest.raises(wio.WriteError) as caught:
        writes.update_requirement(project, {
            "requirementId": "DEMO-AUTH-002",
            "impact_case_ids": ["DEMO-TC-001", "   "],
            "expectedRevision": 0,
        })

    assert caught.value.code == "VALIDATION"
    assert caught.value.detail["errors"][0]["field"] == "impact_case_ids[1]"
    assert "第 2 项" in caught.value.detail["errors"][0]["message"]
    assert ledger_text(project) == before


def test_entity_patch_writes_impact_case_ids(project):
    writes.patch_entity(
        project,
        entity="requirement",
        entity_id="DEMO-AUTH-002",
        changes={"impact_case_ids": ["DEMO-TC-001"]},
        expected_revision=0,
    )
    assert ledger_row(project, "DEMO-AUTH-002")["impact_case_ids"] == ["DEMO-TC-001"]


# ---------------------------------------------------------------------------
# CLI 通道
# ---------------------------------------------------------------------------
def test_cli_requirement_update_removes_a_criterion(project):
    process = cli(project, "requirement-update", {
        "requirementId": "DEMO-AUTH-002",
        "removeAcceptanceCriteria": ["DEMO-AUTH-002-AC-002"],
        "expectedRevision": 0,
    })
    assert process.returncode == 0, process.stderr
    payload = json.loads(process.stdout)
    assert payload["ok"] is True
    assert [item["ac_id"] for item in payload["row"]["acceptance_criteria"]] == ["DEMO-AUTH-002-AC-001"]


def test_cli_requirement_update_reports_missing_ac_id(project):
    before = ledger_text(project)
    process = cli(project, "requirement-update", {
        "requirementId": "DEMO-AUTH-002",
        "acceptanceCriteria": ["新的验收标准"],
        "expectedRevision": 0,
    })
    # 写协议的可预期拒绝走 {"ok": false, "error": …} + exit 0，不当成进程崩溃。
    assert process.returncode == 0, process.stderr
    payload = json.loads(process.stdout)
    assert payload["ok"] is False
    assert payload["error"]["code"] == "VALIDATION"
    assert "缺少 ac_id" in payload["error"]["message"]
    assert ledger_text(project) == before
