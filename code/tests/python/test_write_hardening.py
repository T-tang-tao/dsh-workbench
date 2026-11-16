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


def journal_rows(project: Path) -> list[dict]:
    path = writes.journal_path(project)
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def test_expected_revision_rejects_non_int_types(project):
    for bad in ("2", -1, 2.5, True, [1]):
        with pytest.raises(wio.WriteError) as caught:
            writes.patch_entity(
                project,
                entity="feedback",
                entity_id="FB-20260101-001",
                changes={"title": "x"},
                expected_revision=bad,
            )
        assert caught.value.code == "VALIDATION", bad

    with pytest.raises(wio.WriteError) as caught:
        writes.patch_entity(
            project,
            entity="feedback",
            entity_id="FB-20260101-001",
            changes={"title": "x"},
        )
    assert caught.value.code == "REVISION_REQUIRED"


def test_force_bypasses_revision_mismatch_and_journal_records_it(project):
    result = writes.patch_entity(
        project,
        entity="feedback",
        entity_id="FB-20260101-001",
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


def test_normalize_ledger_keeps_header_comments_and_is_idempotent(project):
    path = project / "docs/requirements.yaml"
    text = path.read_text(encoding="utf-8")
    header = "# 台账说明：本文件由工作台维护\n# 第二条注释\n"
    path.write_text(header + text, encoding="utf-8")

    first = writes.normalize_ledger(project, "requirement")
    assert first["ok"] is True
    assert first["changed"] is True
    assert first["before"]["comments"] == 2
    # 文件头注释块按契约保留；归一化只改文本形态，不改语义。
    assert first["after"]["comments"] == 2
    normalized = path.read_text(encoding="utf-8")
    assert normalized.startswith(header)
    assert yaml.safe_load(normalized) == yaml.safe_load(text)

    second = writes.normalize_ledger(project, "requirement")
    assert second["changed"] is False
    assert yaml.safe_load(path.read_text(encoding="utf-8")) == yaml.safe_load(text)


def test_requirement_version_projection_keeps_header_comment_block(project):
    from workbench import requirement_versions as versions

    path = project / "docs/requirements.yaml"
    header = "# 文件头说明：本文件由工作台维护\n# 第二行：不要丢\n"
    path.write_text(header + path.read_text(encoding="utf-8"), encoding="utf-8")

    result = versions.create_draft(
        project,
        {
            "requirementId": "DEMO-AUTH-002",
            "expectedRevision": 0,
            "idempotencyKey": "header-version",
            "changes": {"title": "登出（改）"},
        },
        actor="agent:dsh",
    )

    assert result["ok"] is True
    text = path.read_text(encoding="utf-8")
    assert text.startswith(header)
    data = yaml.safe_load(text)
    assert data["requirements"][0]["title"] == "登出（改）"
    assert len(data["changes"]) == 1
    assert data["changes"][0]["action"] == "updated"

def test_normalize_file_dry_run_then_write(tmp_path):
    from workbench.ledger_normalize import normalize_file

    target = tmp_path / "ledger.yaml"
    text = (
        "# 头一\n"
        "# 头二\n"
        "\n"
        "requirements:\n"
        "  - requirement_id: A\n"
        '    title: "标题"\n'
        "    status: draft\n"
        "\n"
        "# 中间注释：归一化会丢弃\n"
        "changes: []\n"
    )
    target.write_text(text, encoding="utf-8")

    dry = normalize_file(target)
    assert dry["ok"] is True
    assert dry["write"] is False
    assert dry["written"] is False
    assert dry["changed"] is True
    assert dry["keptCommentLines"] == 2
    assert dry["droppedCommentLines"] == 1
    assert dry["added"] > 0 and dry["removed"] > 0
    assert target.read_text(encoding="utf-8") == text, "dry-run 不得落盘"

    done = normalize_file(target, write=True)
    assert done["written"] is True
    after = target.read_text(encoding="utf-8")
    assert after.startswith("# 头一\n# 头二\n")
    assert "# 中间注释" not in after
    assert yaml.safe_load(after) == yaml.safe_load(text), "归一化不得改变数据语义"

    again = normalize_file(target)
    assert again["changed"] is False


def test_normalize_file_reports_no_dropped_comments_when_unchanged(tmp_path):
    from workbench.ledger_normalize import normalize_file

    target = tmp_path / "ledger.yaml"
    # 已归一化的文件：块标量正文里以 # 开头的行会被统计成「注释行」，但它不是注释。
    text = wio.dump_yaml({
        "proposals": [{"proposal_id": "P-1", "title": "提案", "description": "# 正文里的井号\n第二行\n"}],
    })
    target.write_text(text, encoding="utf-8")

    dry = normalize_file(target)

    assert dry["changed"] is False
    assert dry["written"] is False
    assert dry["before"]["comments"] > 0
    assert dry["droppedCommentLines"] == 0
    assert target.read_text(encoding="utf-8") == text


def test_journal_rotates_and_remains_readable(project, monkeypatch):
    monkeypatch.setattr(writes, "JOURNAL_MAX_BYTES", 1500)
    monkeypatch.setattr(writes, "JOURNAL_KEEP_LINES", 3)

    for index in range(10):
        writes.patch_entity(
            project,
            entity="feedback",
            entity_id="FB-20260101-001",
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

    current = yaml.safe_load((project / "docs/feedback.yaml").read_text(encoding="utf-8"))
    revision = current["feedback"][0]["revision"]
    replayed = writes.patch_entity(
        project,
        entity="feedback",
        entity_id="FB-20260101-001",
        changes={"title": "标题 9"},
        expected_revision=revision,
        idempotency_key="rotate-9",
    )
    assert replayed["replayed"] is True

def test_unknown_fields_are_rejected_instead_of_silently_written(project):
    with pytest.raises(wio.WriteError) as caught:
        writes.patch_entity(
            project,
            entity="feedback",
            entity_id="FB-20260101-001",
            changes={"not_a_field": 1},
            expected_revision=0,
        )
    assert caught.value.code == "VALIDATION"
    assert caught.value.detail["errors"][0]["code"] == "unknown_field"
    assert "not_a_field" in caught.value.detail["errors"][0]["message"]

    data = yaml.safe_load((project / "docs/feedback.yaml").read_text(encoding="utf-8"))
    assert "not_a_field" not in data["feedback"][0]
    assert journal_rows(project) == []


def test_wrong_field_types_are_rejected(project):
    for changes in ({"title": 123}, {"description": ["不是字符串"]}, {"severity": 1}):
        with pytest.raises(wio.WriteError) as caught:
            writes.patch_entity(
                project,
                entity="feedback",
                entity_id="FB-20260101-001",
                changes=changes,
                expected_revision=0,
            )
        assert caught.value.code == "VALIDATION", changes
        assert caught.value.detail["errors"][0]["code"] == "invalid_type", changes

    data = yaml.safe_load((project / "docs/feedback.yaml").read_text(encoding="utf-8"))
    assert data["feedback"][0]["title"] == "登录页文案"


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
            entity="feedback",
            entity_id="FB-20260101-001",
            changes={"not_a_field": True},
            expected_revision=0,
        )
    assert caught.value.code == "VALIDATION"
    assert journal_rows(project) == []


def test_requirement_version_revision_is_projected_for_readers(project):
    from dev_workbench.assets import revision_of
    from workbench import requirement_versions as versions

    assert revision_of({"revision": 3}) == 3
    assert revision_of({}) == 0
    assert revision_of({"revision": "4"}) == 4
    assert revision_of({"revision": -1}) == 0
    assert revision_of({"revision": True}) == 0

    versions.create_draft(
        project,
        {
            "requirementId": "DEMO-AUTH-002",
            "expectedRevision": 0,
            "idempotencyKey": "revision-projection",
            "changes": {"title": "改名"},
        },
    )
    data = yaml.safe_load((project / "docs/requirements.yaml").read_text(encoding="utf-8"))
    assert revision_of(data["requirements"][0]) == 1

def test_journal_read_cache_hits_and_invalidates_on_append(project, monkeypatch):
    from workbench import journal as wjournal

    wjournal._append_journal(project, {"ts": "t1", "entity": "requirement", "op": "update"})
    assert len(writes._read_journal(project)) == 1

    calls = {"n": 0}
    real_loads = json.loads

    def counting_loads(*args, **kwargs):
        calls["n"] += 1
        return real_loads(*args, **kwargs)

    monkeypatch.setattr(wjournal.json, "loads", counting_loads)
    first = writes._read_journal(project)
    second = writes._read_journal(project)
    assert first == second
    assert len(second) == 1
    # 文件未变：两次读都应命中缓存，不重新解析 journal 行
    assert calls["n"] == 0

    # 追加后必须失效，下一次读重新解析并看到新条目
    wjournal._append_journal(project, {"ts": "t2", "entity": "requirement", "op": "update"})
    third = writes._read_journal(project)
    assert len(third) == 2
    assert calls["n"] > 0


def test_entity_registry_accepts_new_spec_without_protocol_changes(monkeypatch):
    """新增实体只需实现 EntitySpec 并「真实注册」：协议层与 patch 算子一行都不用改。

    回归 M3：旧用例用 ``monkeypatch.setitem(_REGISTRY, ...)`` 直接注入注册表，
    根本没走 ``register()``，测试名与所测行为不符。这里改走真实注册入口，
    并用 monkeypatch 替换注册表字典做隔离，避免污染其它用例。
    """

    from workbench import entity_registry as registry
    from workbench import patch_ops

    registry.ensure_loaded()  # 保证真实 4 实体已注册、加载标志就位，再隔离注册表
    monkeypatch.setattr(registry, "_REGISTRY", dict(registry._REGISTRY))

    class DummyEntity(registry.EntitySpec):
        entity_name = "dummy"
        yaml_key = "dummies"
        id_field = "dummy_id"
        patch_fields = {"title"}
        string_fields = {"title"}
        list_fields = set()
        supports_acceptance_criteria = False

        def ledger_path(self, project):
            return Path(project) / "docs/dummies.yaml"

        def validate_row(self, row, project, provided=None):
            return [], []

    spec = registry.register(DummyEntity())  # 真实注册入口，而非 setitem 注入

    assert registry.get_entity("dummy") is spec
    assert "dummy" in [item.entity_name for item in registry.registered_entities()]
    patch_ops._check_patch_shape(spec, {"title": "x"})
    with pytest.raises(wio.WriteError) as caught:
        patch_ops._check_patch_shape(spec, {"not_a_field": True})
    assert caught.value.code == "VALIDATION"


def test_ensure_loaded_discovers_new_entity_module(monkeypatch):
    """包内新增第 5 个实体模块后，ensure_loaded() 自动发现并注册（0 协议改动）。

    回归 M3：旧实现把 4 个模块名硬编码进 ensure_loaded()，新增实体不改这行
    就不会被导入。这里模拟一个新模块，验证动态发现路径确实会触发自注册。
    """

    import types

    from workbench import entity_registry as registry

    registry.ensure_loaded()
    monkeypatch.setattr(registry, "_REGISTRY", dict(registry._REGISTRY))

    class DummyEntity(registry.EntitySpec):
        entity_name = "dummy_discovered"
        yaml_key = "dummies"
        id_field = "dummy_id"
        patch_fields = {"title"}
        string_fields = {"title"}
        list_fields = set()
        supports_acceptance_criteria = False

        def ledger_path(self, project):
            return Path(project) / "docs/dummies.yaml"

        def validate_row(self, row, project, provided=None):
            return [], []

    def fake_import(name):
        registry.register(DummyEntity())  # 模拟「模块导入时自注册」
        return types.ModuleType(name)

    monkeypatch.setattr(
        registry, "iter_modules",
        lambda path: [types.SimpleNamespace(name="dummy_discovered")],
    )
    monkeypatch.setattr(
        registry, "importlib",
        types.SimpleNamespace(import_module=fake_import),
    )
    monkeypatch.setattr(registry, "_LOADED", False)  # 触发重新发现；teardown 恢复 True
    monkeypatch.setattr(registry, "_LOADING", False)

    registry.ensure_loaded()

    assert registry.get_entity("dummy_discovered").entity_name == "dummy_discovered"


def test_write_rolls_back_when_header_comment_block_would_be_lost(project, monkeypatch):
    """写后不变量：渲染结果丢了头部注释块就整次失败并回滚，绝不让它静默落盘。

    事故原型：某个走 ``_dump_yaml`` 的旧写入副本把 requirements.yaml 的 29 行头注释
    整块删掉，而 verify / audit / check-docs 全绿。这里把 dump 换成「不带头部」的实现，
    验证 :func:`workbench.write_protocol.write_ledger` 的不变量会拦住它并恢复原文。
    """

    path = project / "docs/requirements.yaml"
    header = "# 头注释：写工具必须原样保留本块\n#\n# 第二行也要在。\n"
    path.write_text(header + "\n" + path.read_text(encoding="utf-8"), encoding="utf-8")
    before = path.read_text(encoding="utf-8")

    from workbench import requirement_versions

    real = requirement_versions.dump_ledger_text
    monkeypatch.setattr(requirement_versions, "dump_ledger_text", lambda data, original=None: real(data, None))

    with pytest.raises(wio.WriteError) as caught:
        writes.create_requirement(project, {
            "moduleId": "auth",
            "title": "找回密码",
            "priority": "P0",
            "risk": "medium",
            "description": "用户可以通过邮箱重置密码",
            "acceptanceCriteria": ["给定已注册邮箱当提交重置申请则发送重置邮件"],
            "expectedRevision": 0,
            "idempotencyKey": "header-version-create",
        })

    assert caught.value.code == "VALIDATION"
    assert "头部注释块" in str(caught.value)
    assert path.read_text(encoding="utf-8") == before
    assert journal_rows(project) == []


def test_every_registered_write_entry_blocks_header_loss(project, monkeypatch):
    """会重写台账的旧入口同样受头部注释块不变量保护。

    requirement-create 已切到需求版本服务，ledger-normalize 仍走写协议；
    通用 requirement patch 另由 REQUIREMENT_VERSION_REQUIRED 拒绝，不属于本用例。
    两个入口都必须：抛 WriteError、原文逐字节不变、不写 journal。
    """

    from dev_workbench import cli as cli_module
    from workbench import ledger_normalize, requirement_versions, write_protocol

    entries = ("requirement-create", "ledger-normalize")
    assert set(entries) <= cli_module.WRITE_PROTOCOL_OPERATIONS

    for entry in entries:
        path = project / "docs/requirements.yaml"
        header = "# 头注释：写工具必须原样保留本块\n#\n# 第二行也要在。\n"
        if not path.read_text(encoding="utf-8").startswith("# "):
            path.write_text(header + "\n" + path.read_text(encoding="utf-8"), encoding="utf-8")
        before = path.read_text(encoding="utf-8")

        from workbench.ledger_io import _dump_yaml as unheaded_dump

        old_dump = lambda data, original=None: unheaded_dump(data)  # noqa: E731
        monkeypatch.setattr(requirement_versions, "dump_ledger_text", old_dump)
        monkeypatch.setattr(write_protocol, "dump_ledger_text", old_dump)
        monkeypatch.setattr(ledger_normalize, "dump_ledger_text", old_dump)
        try:
            with pytest.raises(wio.WriteError) as caught:
                if entry == "requirement-create":
                    writes.create_requirement(project, {
                        "moduleId": "auth",
                        "title": "找回密码",
                        "priority": "P0",
                        "risk": "medium",
                        "description": "用户可以通过邮箱重置密码",
                        "acceptanceCriteria": ["给定已注册邮箱当提交重置申请则发送重置邮件"],
                        "expectedRevision": 0,
                        "idempotencyKey": "header-version-create",
                    })
                else:
                    writes.normalize_file(path, write=True)
        finally:
            monkeypatch.undo()

        assert "注释块" in str(caught.value), entry
        assert path.read_text(encoding="utf-8") == before, entry
        assert journal_rows(project) == [], entry


def test_audit_reports_a_missing_or_misshaped_ledger_header(project):
    """只读审计：头注释块缺失/多一个空行/不以「# 」开头都报 error，合规时不报。"""

    from workbench.catalog import audit

    path = project / "docs/requirements.yaml"
    body = path.read_text(encoding="utf-8")
    assert any("文件头注释块" in message for message in audit(project)["errors"])

    path.write_text("# 需求台账头\n# 第二行\n\n" + body, encoding="utf-8")
    assert not any("文件头注释块" in message for message in audit(project)["errors"])

    # 注释块与正文之间必须是恰好一个空行。
    path.write_text("# 需求台账头\n# 第二行\n\n\n" + body, encoding="utf-8")
    problem = [message for message in audit(project)["errors"] if "文件头注释块" in message]
    assert problem and "空行" in problem[0]

    # 首行裸「#」不算契约头块（块中间才允许裸 #）。
    path.write_text("#\n# 第二行\n\n" + body, encoding="utf-8")
    assert any("首行必须是" in message for message in audit(project)["errors"])


def test_product_docs_entry_sees_the_missing_ledger_header(project):
    """product-docs 入口同样可见这条错误（页面投影读的就是它）。"""

    from dev_workbench.product_docs import product_doc_report
    from runner.project import project_context

    report = product_doc_report(project_context(project))

    assert report["available"] is True
    assert any("文件头注释块" in message for message in report["errors"])
