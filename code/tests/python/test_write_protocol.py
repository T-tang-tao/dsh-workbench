"""写协议（数据治理 P0(a)）：原子写、YAML 保真、revision CAS、幂等与 journal。"""
from __future__ import annotations

import difflib
import json
import os
from pathlib import Path
import re
import threading

import pytest
import yaml

from workbench import io as wio
from workbench import writes

REPO_ROOT = Path(__file__).resolve().parents[3]
REAL_LEDGER = REPO_ROOT / "workspace/docs/功能模块/requirements.yaml"

COMMENT_RE = re.compile(r"^\s*#", re.M)
BLOCK_SCALAR_RE = re.compile(r":\s*\|-?\s*$", re.M)
TMP_RE = re.compile(r"^\.tmp-[0-9a-f]{8}$")


def write_yaml(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(yaml.safe_dump(value, allow_unicode=True, sort_keys=False), encoding="utf-8")


@pytest.fixture
def project(tmp_path):
    """最小可写项目：需求台账 + 三个附属台账，均通过 assets.* 显式指定。"""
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


def ledger(project):
    return yaml.safe_load((project / "docs/requirements.yaml").read_text(encoding="utf-8"))


def feedback_ledger(project):
    return yaml.safe_load((project / "docs/feedback.yaml").read_text(encoding="utf-8"))


def journal_rows(project):
    path = writes.journal_path(project)
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def tmp_files(directory):
    return [item.name for item in directory.iterdir() if TMP_RE.match(item.name)]


# ---------------------------------------------------------------------------
# 原子写
# ---------------------------------------------------------------------------
def test_atomic_write_text_replaces_content_without_tmp_leftovers(tmp_path):
    path = tmp_path / "ledger.yaml"
    path.write_text("old\n", encoding="utf-8")

    wio.atomic_write_text(path, "new\n")

    assert path.read_text(encoding="utf-8") == "new\n"
    assert tmp_files(tmp_path) == []


def test_atomic_write_text_keeps_original_when_replace_locked(tmp_path, monkeypatch):
    path = tmp_path / "ledger.yaml"
    path.write_text("old\n", encoding="utf-8")

    def locked(*_args, **_kwargs):
        raise PermissionError("locked")

    monkeypatch.setattr(wio.os, "replace", locked)
    monkeypatch.setattr(wio.time, "sleep", lambda _seconds: None)

    with pytest.raises(wio.WriteError) as caught:
        wio.atomic_write_text(path, "new\n")

    assert caught.value.code == "LOCKED"
    assert path.read_text(encoding="utf-8") == "old\n"
    assert tmp_files(tmp_path) == []


# ---------------------------------------------------------------------------
# YAML 保真
# ---------------------------------------------------------------------------
def test_dump_yaml_keeps_multiline_as_block_scalar_and_round_trips():
    data = {
        "requirements": [
            {
                "requirement_id": "DEMO-AUTH-001",
                "description": "第一行\n第二行\n",
                "title": "中文标题",
                "single": "2026-11-05",
                "empty": "",
            }
        ]
    }

    text = wio.dump_yaml(data)

    assert "description: |" in text
    assert "中文标题" in text
    assert yaml.safe_load(text) == data
    assert text.endswith("\n") and not text.endswith("\n\n")
    # 块序列按仓库台账风格缩进两格，而不是 PyYAML 默认的「与父键同列」。
    assert "\n  - requirement_id: DEMO-AUTH-001" in text


# ---------------------------------------------------------------------------
# write_ledger + journal
# ---------------------------------------------------------------------------
def test_write_ledger_preserves_sibling_keys_and_appends_one_journal_row(project):
    path = project / "docs/requirements.yaml"
    data = ledger(project)
    rows = data["requirements"]
    rows[1]["title"] = "登出（改）"

    result = writes.write_ledger(
        path,
        key="requirements",
        rows=rows,
        actor="agent:dsh",
        tool="entity_patch",
        summary="改标题",
        project=project,
        entity="requirement",
        entity_id="DEMO-AUTH-002",
        op="patch",
        from_revision=0,
        to_revision=1,
        result={"ok": True, "entityId": "DEMO-AUTH-002", "revision": 1},
    )

    written = ledger(project)
    assert written["requirements"][1]["title"] == "登出（改）"
    assert [row["module_id"] for row in written["modules"]] == ["auth"]
    assert written["changes"] == []
    assert written["traceability"] == {"coverage_statuses": ["active"]}
    assert result["revision"] == 1

    rows_in_journal = journal_rows(project)
    assert len(rows_in_journal) == 1
    entry = rows_in_journal[0]
    assert entry["actor"] == "agent:dsh"
    assert entry["entity"] == "requirement"
    assert entry["entityId"] == "DEMO-AUTH-002"
    assert entry["op"] == "patch"
    assert entry["summary"] == "改标题"
    assert len(entry["sha256Before"]) == 64
    assert len(entry["sha256After"]) == 64
    assert entry["forced"] is False


def test_write_ledger_restores_backup_when_written_content_does_not_reload(project, monkeypatch):
    path = project / "docs/requirements.yaml"
    before = path.read_text(encoding="utf-8")
    data = ledger(project)

    monkeypatch.setattr(writes, "dump_yaml", lambda _data: "requirements: [unclosed\n")
    with pytest.raises(wio.WriteError) as caught:
        writes.write_ledger(path, key="requirements", rows=data["requirements"], actor="a", tool="t", project=project)

    assert caught.value.code == "VALIDATION"
    assert path.read_text(encoding="utf-8") == before
    assert journal_rows(project) == []


# ---------------------------------------------------------------------------
# revision CAS / FROZEN
# ---------------------------------------------------------------------------
def test_patch_entity_requires_revision_and_bumps_it(project):
    with pytest.raises(wio.WriteError) as caught:
        writes.patch_entity(project, entity="feedback", entity_id="FB-20260101-001", changes={"title": "新标题"})
    assert caught.value.code == "REVISION_REQUIRED"

    result = writes.patch_entity(
        project,
        entity="feedback",
        entity_id="FB-20260101-001",
        changes={"title": "新标题"},
        expected_revision=0,
        actor="agent:dsh",
    )

    assert result["ok"] is True
    assert result["revision"] == 1
    row = result["row"]
    assert row["title"] == "新标题"
    assert row["revision"] == 1
    assert row["updated_by"] == "agent:dsh"
    assert re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z", row["updated"])
    keys = list(row.keys())
    assert keys[-3:] == ["revision", "updated", "updated_by"]
    assert feedback_ledger(project)["feedback"][0] == row


def test_patch_entity_conflict_reports_current_revision(project):
    writes.patch_entity(project, entity="feedback", entity_id="FB-20260101-001",
                        changes={"title": "第一次"}, expected_revision=0)

    with pytest.raises(wio.WriteError) as caught:
        writes.patch_entity(project, entity="feedback", entity_id="FB-20260101-001",
                            changes={"title": "第二次"}, expected_revision=0)

    error = caught.value
    assert error.code == "CONFLICT"
    assert error.detail["currentRevision"] == 1
    assert feedback_ledger(project)["feedback"][0]["title"] == "第一次"


def test_patch_entity_force_writes_and_journal_records_it(project):
    writes.patch_entity(project, entity="feedback", entity_id="FB-20260101-001",
                        changes={"title": "第一次"}, expected_revision=0)

    result = writes.patch_entity(project, entity="feedback", entity_id="FB-20260101-001",
                                 changes={"title": "强制改"}, force=True)

    assert result["revision"] == 2
    assert feedback_ledger(project)["feedback"][0]["title"] == "强制改"
    assert journal_rows(project)[-1]["forced"] is True


def test_requirement_patch_preview_and_validate_are_closed_by_version_authority(project):
    before = _ledger_text(project)
    calls = (
        lambda: writes.patch_entity(
            project, entity="requirement", entity_id="DEMO-AUTH-001",
            changes={"description": "改写正文"}, expected_revision=0,
        ),
        lambda: writes.preview_patch(
            project, entity="requirement", entity_id="DEMO-AUTH-001",
            changes={"description": "改写正文"}, expected_revision=0,
        ),
        lambda: writes.validate_entity(
            project, entity="requirement", entity_id="DEMO-AUTH-001",
            changes={"description": "改写正文"},
        ),
    )
    for operation in calls:
        with pytest.raises(wio.WriteError) as caught:
            operation()
        assert caught.value.code == "REQUIREMENT_VERSION_REQUIRED"
        assert caught.value.detail["recommendedOperation"] == "requirement-versions"
    assert _ledger_text(project) == before
    assert journal_rows(project) == []


def test_patch_entity_not_found_and_unknown_entity(project):
    with pytest.raises(wio.WriteError) as caught:
        writes.patch_entity(project, entity="feedback", entity_id="FB-20260101-999",
                            changes={"title": "x"}, expected_revision=0)
    assert caught.value.code == "NOT_FOUND"

    with pytest.raises(wio.WriteError) as caught:
        writes.patch_entity(project, entity="unknown", entity_id="x", changes={}, expected_revision=0)
    assert caught.value.code == "VALIDATION"


def _ledger_text(project) -> str:
    return (Path(project) / "docs" / "requirements.yaml").read_text(encoding="utf-8")


def test_requirement_version_rejects_acceptance_criteria_without_ac_id(project):
    before = _ledger_text(project)
    with pytest.raises(wio.WriteError) as caught:
        writes.requirement_versions.create_draft(
            project,
            {
                "requirementId": "DEMO-AUTH-002",
                "changes": {"acceptanceCriteria": ["给定未登录当访问工作台则跳转登录页"]},
                "expectedRevision": 0,
                "idempotencyKey": "version-ac-missing-id",
            },
        )
    assert caught.value.code == "VALIDATION"
    assert "缺少 ac_id" in caught.value.message
    assert "addAcceptanceCriteria" in caught.value.message
    assert _ledger_text(project) == before
    assert journal_rows(project) == []


def test_requirement_version_updates_existing_acceptance_criterion_by_ac_id(project):
    result = writes.requirement_versions.create_draft(
        project,
        {
            "requirementId": "DEMO-AUTH-002",
            "changes": {"acceptanceCriteria": [{"acId": "DEMO-AUTH-002-AC-001", "text": "改过的正文"}]},
            "expectedRevision": 0,
            "idempotencyKey": "version-ac-update",
        },
    )

    criteria = result["row"]["acceptance_criteria"]
    assert [item["ac_id"] for item in criteria] == ["DEMO-AUTH-002-AC-001"]
    assert criteria[0]["text"] == "改过的正文"
    assert result["revision"] == 1


def test_requirement_version_add_acceptance_criteria_is_the_only_appending_path(project):
    result = writes.requirement_versions.create_draft(
        project,
        {
            "requirementId": "DEMO-AUTH-002",
            "changes": {"addAcceptanceCriteria": ["给定未登录当访问工作台则跳转登录页"]},
            "expectedRevision": 0,
            "idempotencyKey": "version-ac-append",
        },
    )

    criteria = result["row"]["acceptance_criteria"]
    assert [item["ac_id"] for item in criteria] == ["DEMO-AUTH-002-AC-001", "DEMO-AUTH-002-AC-002"]
    assert criteria[1]["text"] == "给定未登录当访问工作台则跳转登录页"
    assert criteria[1]["status"] == "draft"
    assert result["revision"] == 1


# ---------------------------------------------------------------------------
# 幂等
# ---------------------------------------------------------------------------
def test_same_idempotency_key_replays_without_second_write(project):
    first = writes.patch_entity(project, entity="feedback", entity_id="FB-20260101-001",
                                changes={"title": "幂等标题"}, expected_revision=0,
                                idempotency_key="key-1")
    second = writes.patch_entity(project, entity="feedback", entity_id="FB-20260101-001",
                                 changes={"title": "幂等标题"}, expected_revision=0,
                                 idempotency_key="key-1")

    assert first["replayed"] is False
    assert second["replayed"] is True
    assert second["row"]["title"] == "幂等标题"
    assert feedback_ledger(project)["feedback"][0]["revision"] == 1
    assert len(journal_rows(project)) == 1

    third = writes.patch_entity(project, entity="feedback", entity_id="FB-20260101-001",
                                changes={"title": "幂等标题"}, expected_revision=1,
                                idempotency_key="key-2")
    assert third["replayed"] is False
    assert third["revision"] == 2


# ---------------------------------------------------------------------------
# 并发
# ---------------------------------------------------------------------------
@pytest.mark.skipif(os.name != "nt", reason="Windows byte-range lock semantics")
def test_empty_lock_file_does_not_write_until_exclusive_lock(tmp_path, monkeypatch):
    import msvcrt
    from workbench import lock

    project = tmp_path / "project"
    directory = project / ".index"
    directory.mkdir(parents=True)
    path = directory / lock.LOCK_FILE_NAME
    monkeypatch.setattr(lock, "LOCK_TIMEOUT_SECONDS", 0.1)
    monkeypatch.setattr(lock, "LOCK_POLL_SECONDS", 0.01)
    # Windows can lock a byte beyond EOF. A competing opener must not flush
    # the first sentinel byte until it has acquired the exclusive range.
    with path.open("a+b") as held:
        held.seek(0)
        msvcrt.locking(held.fileno(), msvcrt.LK_NBLCK, 1)
        try:
            with pytest.raises(wio.WriteError) as caught:
                with lock.write_lock(project):
                    pytest.fail("competing writer acquired a held lock")
            assert caught.value.code == "LOCKED"
        finally:
            held.seek(0)
            msvcrt.locking(held.fileno(), msvcrt.LK_UNLCK, 1)
    assert path.read_bytes() == b""
    with lock.write_lock(project):
        assert path.stat().st_size == 1
    assert path.read_bytes() == b"0"


def test_concurrent_patches_with_same_revision_only_one_wins(project):
    outcomes: list[object] = []
    barrier = threading.Barrier(2)

    def worker(title: str) -> None:
        barrier.wait()
        try:
            outcomes.append(writes.patch_entity(
                project, entity="feedback", entity_id="FB-20260101-001",
                changes={"title": title}, expected_revision=0,
            ))
        except wio.WriteError as error:
            outcomes.append(error)

    threads = [threading.Thread(target=worker, args=(f"标题-{index}",)) for index in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=10)

    successes = [item for item in outcomes if isinstance(item, dict)]
    failures = [item for item in outcomes if isinstance(item, wio.WriteError)]
    assert len(outcomes) == 2
    assert len(successes) == 1
    assert len(failures) == 1
    assert failures[0].code == "CONFLICT"
    assert feedback_ledger(project)["feedback"][0]["revision"] == 1
    assert len(journal_rows(project)) == 1


def test_journal_rows_match_successful_write_count(project):
    writes.patch_entity(project, entity="feedback", entity_id="FB-20260101-001",
                        changes={"title": "一"}, expected_revision=0)
    writes.patch_entity(project, entity="feedback", entity_id="FB-20260101-001",
                        changes={"title": "二"}, expected_revision=1)
    with pytest.raises(wio.WriteError):
        writes.patch_entity(project, entity="feedback", entity_id="FB-20260101-001",
                            changes={"title": "三"}, expected_revision=0)
    writes.patch_entity(project, entity="feedback", entity_id="FB-20260101-001",
                        changes={"title": "三"}, expected_revision=2)

    rows = journal_rows(project)
    assert [row["toRevision"] for row in rows] == [1, 2, 3]
    assert [row["fromRevision"] for row in rows] == [0, 1, 2]


# ---------------------------------------------------------------------------
# 真实台账回写保真
# ---------------------------------------------------------------------------
@pytest.mark.skipif(not REAL_LEDGER.exists(), reason="真实需求台账不在当前 worktree")
def test_real_requirements_ledger_round_trip_keeps_block_scalars_and_data(project):
    target = project / "docs/requirements.yaml"
    source_text = REAL_LEDGER.read_text(encoding="utf-8")
    target.write_text(source_text, encoding="utf-8")
    before_data = yaml.safe_load(source_text)
    before_comments = len(COMMENT_RE.findall(source_text))
    before_blocks = len(BLOCK_SCALAR_RE.findall(source_text))
    if not before_blocks:
        # 2026-11-10 资产基线重置后真实台账只剩空骨架（requirements: []）：这条用例的
        # 前提是「真实台账里有块标量」，前置不成立时 skip，而不是把「台账为空」报成回写缺陷。
        pytest.skip("真实需求台账当前没有块标量内容")

    result = writes.write_ledger(
        target,
        key="requirements",
        rows=before_data["requirements"],
        actor="agent:dsh",
        tool="validate_entity",
        summary="回写真实台账",
        project=project,
        entity="requirement",
        entity_id="",
        op="rewrite",
    )

    after_text = target.read_text(encoding="utf-8")
    after_data = yaml.safe_load(after_text)
    assert result["ok"] is True
    # 读侧会把 YAML 隐式 date/datetime 还原成 ISO 字符串，比较前先统一（F26）。
    assert wio._plain(after_data) == wio._plain(before_data)
    assert len(COMMENT_RE.findall(after_text)) <= before_comments
    assert len(BLOCK_SCALAR_RE.findall(after_text)) >= before_blocks
    assert before_blocks > 0
    # 首次回写只做归一化：注释与条目空行会丢，但绝大多数行必须原样保留，
    # 否则说明序列缩进/行宽被整体重排（diff 无法审阅）。
    before_lines = source_text.splitlines()
    after_lines = after_text.splitlines()
    matcher = difflib.SequenceMatcher(None, before_lines, after_lines, autojunk=False)
    unchanged = sum(block.size for block in matcher.get_matching_blocks())
    assert unchanged >= len(before_lines) * 0.8, (unchanged, len(before_lines))


def test_write_lock_file_lives_under_index_directory(project):
    writes.patch_entity(project, entity="feedback", entity_id="FB-20260101-001",
                        changes={"title": "锁"}, expected_revision=0)

    assert (project / ".index" / "write.lock").exists()
    assert (project / ".index" / "writes.jsonl").exists()
    assert journal_rows(project)[0]["sha256After"]
    assert not [name for name in os.listdir(project) if name.startswith(".tmp-")]


def test_create_requirement_canonicalizes_module_display_name(project):
    """页面下拉可能提交模块显示名，创建路径要和补丁路径一样收敛成模块 ID。"""
    result = writes.create_requirement(project, {
        "title": "显示名模块",
        "moduleId": "账号认证",
        "description": "模块下拉提交显示名",
        "acceptanceCriteria": ["给定显示名当创建需求则落模块 ID"],
        "expectedRevision": 0,
        "idempotencyKey": "create-display-module",
    })

    row = next(item for item in ledger(project)["requirements"]
               if item["requirement_id"] == result["entityId"])
    assert row["module_id"] == "auth"


def test_corrupt_ledger_raises_structured_validation_error(project):
    """损坏的台账必须按写协议错误码返回，而不是漏成裸 ValueError。"""
    (project / "docs/feedback.yaml").write_text("feedback: [\n", encoding="utf-8")

    with pytest.raises(writes.WriteError) as caught:
        writes.patch_entity(project, entity="feedback", entity_id="FB-20260101-001",
                            changes={"title": "损坏"}, expected_revision=1)

    assert caught.value.code == "VALIDATION"
    assert "台账无法解析" in caught.value.message
    assert caught.value.detail["path"].endswith("feedback.yaml")

def test_create_module_declares_row_and_journal(project):
    """新建模块：modules 段落一行 + journal 留痕，需求段一字不动。"""
    before = ledger(project)["requirements"]

    result = writes.create_module(project, {"moduleId": "网关", "name": "网关与鉴权"})

    assert result["ok"] is True
    assert result["entity"] == "module"
    assert result["entityId"] == "网关"
    data = ledger(project)
    module = next(item for item in data["modules"] if item["module_id"] == "网关")
    assert module["name"] == "网关与鉴权"
    assert module["docs"] == "docs/功能模块/网关"
    assert module["status"] == "draft"
    assert data["requirements"] == before
    entry = journal_rows(project)[-1]
    assert entry["entity"] == "module"
    assert entry["op"] == "create"
    assert entry["summary"] == "声明模块 网关"


def test_create_module_rejects_duplicate_and_bad_status(project):
    """模块 ID 唯一；状态只允许 draft/active/deferred。"""
    with pytest.raises(writes.WriteError) as duplicate:
        writes.create_module(project, {"moduleId": "auth"})
    assert duplicate.value.code == "VALIDATION"
    assert duplicate.value.detail["errors"][0]["code"] == "duplicate"

    with pytest.raises(writes.WriteError) as bad_status:
        writes.create_module(project, {"moduleId": "orders", "status": "archived"})
    assert bad_status.value.code == "VALIDATION"
    assert bad_status.value.detail["errors"][0]["field"] == "status"

    with pytest.raises(writes.WriteError) as empty:
        writes.create_module(project, {"name": "没有 ID"})
    assert empty.value.code == "VALIDATION"
    assert empty.value.detail["errors"][0]["field"] == "moduleId"


def test_create_module_then_requirement_lands_on_declared_module(project):
    """新项目的第一条需求：先声明模块，再用它建需求，ID 域随模块变化。"""
    writes.create_module(project, {"moduleId": "orders", "name": "订单"})

    created = writes.create_requirement(project, {
        "moduleId": "订单",
        "title": "下单",
        "description": "用户可以下单",
        "acceptanceCriteria": ["给定有效商品当提交订单则创建订单"],
        "expectedRevision": 0,
        "idempotencyKey": "create-orders-requirement",
    })

    assert created["entityId"] == "DEMO-ORDERS-001"
    row = next(item for item in ledger(project)["requirements"] if item["requirement_id"] == created["entityId"])
    assert row["module_id"] == "orders"


def test_create_module_replays_with_same_idempotency_key(project):
    """同 idempotencyKey 重放不再追加行，也不重复写 journal。"""
    first = writes.create_module(project, {"moduleId": "billing", "idempotencyKey": "m-1"})
    count = len(ledger(project)["modules"])
    entries = len(journal_rows(project))

    again = writes.create_module(project, {"moduleId": "billing", "idempotencyKey": "m-1"})

    assert again["replayed"] is True
    assert again["entityId"] == first["entityId"]
    assert len(ledger(project)["modules"]) == count
    assert len(journal_rows(project)) == entries


def test_create_module_allows_chinese_and_hierarchical_id(project):
    """M1 回归：中文与 / 分层模块 ID 是既有合法形态，不能被误拦。"""
    result = writes.create_module(project, {"moduleId": "项目管理/需求管理", "name": "需求管理"})
    assert result["entityId"] == "项目管理/需求管理"
    module = next(item for item in ledger(project)["modules"] if item["module_id"] == "项目管理/需求管理")
    assert module["docs"] == "docs/功能模块/项目管理/需求管理"


def test_create_module_rejects_path_traversal_in_id_and_docs(project):
    """M1：危险路径成分必须在写侧拦住，不落到台账里污染文档/资产扫描。"""
    for bad_id in ("../escape", "..\\escape", "a/b/../../escape", "C:/windows", "/absolute", "safe\x00id"):
        with pytest.raises(writes.WriteError) as caught:
            writes.create_module(project, {"moduleId": bad_id})
        assert caught.value.code == "VALIDATION"

    with pytest.raises(writes.WriteError) as caught_docs:
        writes.create_module(project, {"moduleId": "ok", "docs": "../../etc"})
    assert caught_docs.value.code == "VALIDATION"
    assert caught_docs.value.detail["errors"][0]["field"] == "docs"

    # 危险值一行都没写进 modules
    assert all(
        item["module_id"] not in {"../escape", "ok"}
        for item in ledger(project)["modules"]
    )

def test_create_requirement_seeds_changes_when_ledger_has_no_history(project):
    """新项目初始化出来的台账只有 modules / requirements：首次写入必须补齐 changes。"""
    path = project / "docs/requirements.yaml"
    data = ledger(project)
    data.pop("changes", None)
    write_yaml(path, data)
    assert "changes" not in ledger(project)

    created = writes.create_requirement(
        project,
        {
            "title": "空 changes 段",
            "moduleId": "auth",
            "description": "台账没有 changes 段时也不能丢变更历史",
            "acceptanceCriteria": ["给定空台账当创建需求则 changes 出现 created 记录"],
            "expectedRevision": 0,
            "idempotencyKey": "create-seed-changes",
        },
    )
    history = ledger(project)["changes"]
    assert [item["action"] for item in history] == ["created"]
    assert history[0]["requirement_id"] == created["entityId"]

    writes.requirement_versions.create_draft(
        project,
        {
            "requirementId": created["entityId"],
            "changes": {"title": "空 changes 段（改名）"},
            "expectedRevision": 1,
            "idempotencyKey": "update-seed-changes",
        },
    )
    history = ledger(project)["changes"]
    assert [item["action"] for item in history] == ["created", "updated"]
    assert history[-1]["requirement_id"] == created["entityId"]
