"""写协议加固（批次 1 修复回归）：revision 类型、force 语义、陈旧临时文件、归一化与 journal 轮转。"""
from __future__ import annotations

import json
import os
import time
from pathlib import Path

import pytest
import yaml

from workbench import io as wio
from workbench import writes


def write_yaml(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(yaml.safe_dump(value, allow_unicode=True, sort_keys=False), encoding="utf-8")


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
    write_yaml(project / "docs/requirements.yaml", {
        "modules": [{"module_id": "auth", "name": "账号认证", "docs": "docs/功能模块/auth", "status": "active"}],
        "changes": [],
        "requirements": [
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
            }
        ],
        "traceability": {"coverage_statuses": ["active"]},
    })
    write_yaml(project / "docs/feedback.yaml", {"feedback": []})
    write_yaml(project / "docs/proposals.yaml", {"proposals": []})
    write_yaml(project / "docs/defects.yaml", {"defects": []})
    return project


def journal_rows(project: Path) -> list[dict]:
    path = writes.journal_path(project)
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def test_expected_revision_rejects_non_int_types(project):
    for bad in ("2", -1, 2.5, True, [1]):
        with pytest.raises(wio.WriteError) as caught:
            writes.patch_entity(project, entity="requirement", entity_id="DEMO-AUTH-002", changes={"title": "x"}, expected_revision=bad)
        assert caught.value.code == "VALIDATION", bad

    with pytest.raises(wio.WriteError) as caught:
        writes.patch_entity(project, entity="requirement", entity_id="DEMO-AUTH-002", changes={"title": "x"})
    assert caught.value.code == "REVISION_REQUIRED"


def test_force_bypasses_revision_mismatch_and_journal_records_it(project):
    result = writes.patch_entity(
        project,
        entity="requirement",
        entity_id="DEMO-AUTH-002",
        changes={"title": "人工修复"},
        expected_revision=99,
        force=True,
        actor="agent:repair",
    )
    assert result["ok"] is True
    assert result["revision"] == 1
    entry = journal_rows(project)[-1]
    assert entry["forced"] is True
    assert entry["actor"] == "agent:repair"


def test_stale_temp_files_are_cleaned_on_next_write(project):
    docs = project / "docs"
    stale = docs / ".tmp-deadbeef"
    stale.write_text("half written", encoding="utf-8")
    old = time.time() - 7200
    os.utime(stale, (old, old))
    fresh = docs / ".tmp-0badf00d"
    fresh.write_text("in flight", encoding="utf-8")

    wio.atomic_write_text(docs / "requirements.yaml", (docs / "requirements.yaml").read_text(encoding="utf-8"))

    assert not stale.exists(), "陈旧临时文件应被清理"
    assert fresh.exists(), "新鲜临时文件可能是并发写入，不能误删"


def test_normalize_ledger_drops_comments_and_is_idempotent(project):
    path = project / "docs/requirements.yaml"
    text = path.read_text(encoding="utf-8")
    path.write_text("# 台账说明：本文件由工作台维护\n# 第二条注释\n" + text, encoding="utf-8")

    first = writes.normalize_ledger(project, "requirement")
    assert first["ok"] is True
    assert first["changed"] is True
    assert first["before"]["comments"] == 2
    assert first["after"]["comments"] == 0

    second = writes.normalize_ledger(project, "requirement")
    assert second["changed"] is False
    assert yaml.safe_load(path.read_text(encoding="utf-8")) == yaml.safe_load(text)


def test_journal_rotates_and_remains_readable(project, monkeypatch):
    monkeypatch.setattr(writes, "JOURNAL_MAX_BYTES", 1500)
    monkeypatch.setattr(writes, "JOURNAL_KEEP_LINES", 3)

    for index in range(10):
        writes.patch_entity(
            project,
            entity="requirement",
            entity_id="DEMO-AUTH-002",
            changes={"title": f"标题 {index}"},
            expected_revision=index,
            idempotency_key=f"rotate-{index}",
        )

    base = writes.journal_path(project).parent
    archives = sorted(base.glob("writes-archive-*.jsonl"))
    assert archives, "超过上限后应生成归档段"
    main_lines = [line for line in writes.journal_path(project).read_text(encoding="utf-8").splitlines() if line.strip()]
    assert len(main_lines) <= writes.JOURNAL_KEEP_LINES + 1
    archived = sum(
        len([line for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]) for path in archives
    )
    assert len(main_lines) + archived >= 10, "轮转不能丢行"
    assert len(writes._read_journal(project)) >= 9, "读日志应覆盖归档段"

    path = project / "docs/requirements.yaml"
    current = yaml.safe_load(path.read_text(encoding="utf-8"))
    revision = current["requirements"][0]["revision"]
    replayed = writes.patch_entity(
        project,
        entity="requirement",
        entity_id="DEMO-AUTH-002",
        changes={"title": "标题 9"},
        expected_revision=revision,
        idempotency_key="rotate-9",
    )
    assert replayed["replayed"] is True


def _revision_of(project: Path) -> int:
    data = yaml.safe_load((project / "docs/requirements.yaml").read_text(encoding="utf-8"))
    return int(data["requirements"][0].get("revision") or 0)


def test_unknown_fields_are_rejected_instead_of_silently_written(project):
    with pytest.raises(wio.WriteError) as caught:
        writes.patch_entity(
            project,
            entity="requirement",
            entity_id="DEMO-AUTH-002",
            changes={"not_a_field": 1},
            expected_revision=0,
        )
    assert caught.value.code == "VALIDATION"
    assert caught.value.detail["errors"][0]["code"] == "unknown_field"
    assert "not_a_field" in caught.value.detail["errors"][0]["message"]

    data = yaml.safe_load((project / "docs/requirements.yaml").read_text(encoding="utf-8"))
    assert "not_a_field" not in data["requirements"][0]
    assert journal_rows(project) == []


def test_wrong_field_types_are_rejected(project):
    for changes in ({"title": 123}, {"description": ["不是字符串"]}, {"priority": 1}):
        with pytest.raises(wio.WriteError) as caught:
            writes.patch_entity(
                project,
                entity="requirement",
                entity_id="DEMO-AUTH-002",
                changes=changes,
                expected_revision=0,
            )
        assert caught.value.code == "VALIDATION", changes
        assert caught.value.detail["errors"][0]["code"] == "invalid_type", changes

    data = yaml.safe_load((project / "docs/requirements.yaml").read_text(encoding="utf-8"))
    assert data["requirements"][0]["title"] == "登出"


def test_list_fields_require_arrays(project):
    with pytest.raises(wio.WriteError) as caught:
        writes.patch_entity(
            project,
            entity="defect",
            entity_id="DFT-001",
            changes={"evidence": "单条字符串"},
            expected_revision=0,
        )
    assert caught.value.code == "NOT_FOUND"  # 实体不存在先于字段类型报错

    write_yaml(project / "docs/defects.yaml", {
        "defects": [{"defect_id": "DFT-001", "title": "缺陷", "severity": "low", "status": "new"}]
    })
    with pytest.raises(wio.WriteError) as caught:
        writes.patch_entity(
            project,
            entity="defect",
            entity_id="DFT-001",
            changes={"evidence": "单条字符串"},
            expected_revision=0,
        )
    assert caught.value.code == "VALIDATION"
    assert caught.value.detail["errors"][0]["field"] == "evidence"


def test_preview_reports_unknown_fields_without_writing(project):
    with pytest.raises(wio.WriteError) as caught:
        writes.preview_patch(
            project,
            entity="requirement",
            entity_id="DEMO-AUTH-002",
            changes={"not_a_field": True},
            expected_revision=0,
        )
    assert caught.value.code == "VALIDATION"
    assert journal_rows(project) == []


def test_requirement_revision_is_projected_for_readers(project):
    from dev_workbench.assets import revision_of

    assert revision_of({"revision": 3}) == 3
    assert revision_of({}) == 0
    assert revision_of({"revision": "4"}) == 4
    assert revision_of({"revision": -1}) == 0
    assert revision_of({"revision": True}) == 0

    writes.patch_entity(project, entity="requirement", entity_id="DEMO-AUTH-002", changes={"title": "改名"}, expected_revision=0)
    data = yaml.safe_load((project / "docs/requirements.yaml").read_text(encoding="utf-8"))
    assert revision_of(data["requirements"][0]) == 1
