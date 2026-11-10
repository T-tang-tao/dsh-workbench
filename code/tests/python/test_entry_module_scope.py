"""条目编号只在本模块内唯一：第二个模块写自己的 F-01，不能给第一个模块刷覆盖率。

现状问题：``product_entry_index`` 用 ``setdefault(identity, ...)`` 以条目编号做全局键，
先声明的模块占用。于是「项目管理」与「需求管理」都写 ``F-01`` 时，后者的条目被遮蔽，
``需求管理`` 的用例反过来被记成锚中了 ``项目管理`` 的条目——matrix 里前一个模块的数字被
后一个模块刷高。

判据：
- 索引键是 ``<module_id>/<entry_id>``，记录里保留原始 ``entryId`` 与 ``moduleId``；
- 用例第 9 列按「用例所属模块」（CSV 所在目录名）解析，解析不到报 ``[INVALID_REF]``；
- 跨模块引用一律不成立，报 warning 而不是静默命中同名条目；
- ``active_entries`` 只数本模块的 active 文档，不跨模块泄漏；
- 只有一个模块时行为与改造前逐字相同（回归）。
"""

from __future__ import annotations

from pathlib import Path

HEADER = (
    "所属系统,所属模块,业务场景,case_id,前置条件,操作步骤,预期结果,级别,"
    "产品文档条目,关联需求,实际状态,需求id,评审状态,评审人,评审日期\n"
)

REQUIREMENTS = """# 演示台账（测试夹具）
#
# 两个模块各一条 active 需求；两个模块的产品文档都写 F-01 / BR-01。
# ============================================================================

modules:
  - module_id: 项目管理
    name: 项目管理
    docs: docs/功能模块/项目管理
  - module_id: 需求管理
    name: 需求管理
    docs: docs/功能模块/需求管理
requirements:
  - requirement_id: DEMO-REQ-001
    title: 项目列表
    module_id: 项目管理
    status: active
    risk: medium
    acceptance_criteria:
      - ac_id: DEMO-REQ-001-AC-001
        text: 打开页面能看到项目列表
        status: active
  - requirement_id: DEMO-REQ-002
    title: 需求列表
    module_id: 需求管理
    status: active
    risk: medium
    acceptance_criteria:
      - ac_id: DEMO-REQ-002-AC-001
        text: 打开页面能看到需求列表
        status: active
changes: []
traceability:
  coverage_statuses:
    - active
  fail_high_risk_zero_coverage: false
  min_requirement_coverage: 0
  min_acceptance_criteria_coverage: 0
  min_automation_coverage: 0
  warnings_as_errors: false
"""

DOC = """---
title: {module}产品文档
doc_id: DEMO-PD-{index}
module_id: {module}
status: {status}
version: 1
updated: 2026-11-11
requirements: []
---

## 6. 功能范围与不包含项

| 条目 | 说明 | 来源需求 |
| --- | --- | --- |
| F-01 | 列表查看 | {requirement} |
| BR-01 | 分页规则 | {requirement} |
{extra}"""


def _write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8", newline="\n")


def _row(module: str, case_id: str, anchor: str, reviewed: str = "是") -> str:
    return f"演示,{module},列表查看,{case_id},已登录,打开页面,看到列表,P1,{anchor},,通过,,{reviewed},产品,2026-11-11\n"


def build(
    workspace: Path,
    *,
    project_rows: list[str] | None = None,
    request_rows: list[str] | None = None,
    second_doc: bool = True,
    second_status: str = "draft",
) -> Path:
    project = Path(workspace) / "demo"
    _write(Path(workspace) / "DEV_WORKSPACE.yaml", "schema_version: 2\nprojects:\n  demo: demo\n")
    _write(project / "TEST_PROJECT.yaml", (
        "schema_version: 2\n"
        "project:\n  id: demo\n  name: 演示项目\n  prefix: DEMO\n"
        "assets:\n  requirements: docs/功能模块/requirements.yaml\n"
    ))
    _write(project / "docs" / "功能模块" / "requirements.yaml", REQUIREMENTS)
    _write(project / "docs" / "功能模块" / "项目管理" / "产品文档.md", DOC.format(
        module="项目管理", index="001", status="active", requirement="DEMO-REQ-001", extra=""))
    if second_doc:
        _write(project / "docs" / "功能模块" / "需求管理" / "产品文档.md", DOC.format(
            module="需求管理", index="002", status=second_status, requirement="DEMO-REQ-002",
            # 只有需求管理的文档里有 BR-02：用来测「A 模块的用例写 B 模块的条目」。
            extra="| BR-02 | 变更记录 | DEMO-REQ-002 |\n"))
    _write(project / "docs" / "功能模块" / "项目管理" / "功能用例.csv",
           HEADER + "".join(project_rows or []))
    if second_doc:
        _write(project / "docs" / "功能模块" / "需求管理" / "功能用例.csv",
               HEADER + "".join(request_rows or []))
    _write(project / "defects.yaml", "defects: []\n")
    return project


def _index(project: Path) -> dict:
    from dev_workbench.product_docs import product_entry_index

    class _Context:
        project_dir = project

    return product_entry_index(_Context())


def _matrix(project: Path, requirement_id: str) -> dict:
    from workbench.catalog import audit

    rows = {row["requirement_id"]: row for row in audit(project)["matrix"]}
    return rows[requirement_id]


def test_same_entry_id_lives_in_each_module(tmp_path: Path) -> None:
    """两个模块各写 F-01：索引里是两条记录，各自带原始 entryId 与 moduleId。"""
    project = build(tmp_path / "scope", project_rows=[_row("项目管理", "DEMO-TC-A1", "F-01")])
    entries = _index(project)["entries"]
    assert set(entries) == {"项目管理/F-01", "项目管理/BR-01",
                            "需求管理/F-01", "需求管理/BR-01", "需求管理/BR-02"}
    assert entries["项目管理/F-01"]["entryId"] == "F-01"
    assert entries["项目管理/F-01"]["moduleId"] == "项目管理"
    assert entries["需求管理/F-01"]["moduleId"] == "需求管理"
    # 归属也跟着作用域走：各自只挂自己的需求。
    assert entries["项目管理/F-01"]["sources"] == ["DEMO-REQ-001"]
    assert entries["需求管理/F-01"]["sources"] == ["DEMO-REQ-002"]


def test_second_module_case_does_not_cover_first_module_entry(tmp_path: Path) -> None:
    """需求管理的用例锚 F-01，只覆盖需求管理自己的条目，不碰项目管理的数字。"""
    project = build(
        tmp_path / "leak",
        project_rows=[_row("项目管理", "DEMO-TC-A1", "F-01")],
        request_rows=[_row("需求管理", "DEMO-TC-B1", "F-01")],
    )
    first = _matrix(project, "DEMO-REQ-001")
    second = _matrix(project, "DEMO-REQ-002")
    assert (first["entry_total"], first["entry_covered"]) == (2, 1)
    assert (second["entry_total"], second["entry_covered"]) == (3, 1)
    assert [item["case_ids"] for item in first["product_entries"]] == [["DEMO-TC-A1"], []]
    assert [item["case_ids"] for item in second["product_entries"]] == [["DEMO-TC-B1"], [], []]
    # 条目逐条带模块，展示时同名的 F-01 不会混成一条。
    assert {item["module_id"] for item in first["product_entries"]} == {"项目管理"}
    assert {item["module_id"] for item in second["product_entries"]} == {"需求管理"}


def test_cross_module_reference_warns_and_does_not_count(tmp_path: Path) -> None:
    """项目管理里的用例写 BR-02（只存在于需求管理）→ warning，不算覆盖也不报 INVALID_REF。"""
    project = build(
        tmp_path / "cross",
        project_rows=[
            _row("项目管理", "DEMO-TC-A1", "F-01"),
            _row("项目管理", "DEMO-TC-A2", "BR-02"),
        ],
    )
    from workbench.catalog import audit

    report = audit(project)
    cross = [message for message in report["warnings"] if "跨模块引用" in message]
    assert len(cross) == 1
    assert "功能用例 DEMO-TC-A2" in cross[0] and "BR-02" in cross[0]
    assert "项目管理" in cross[0] and "需求管理" in cross[0]
    assert not [message for message in report["errors"] if "BR-02" in message]
    assert _matrix(project, "DEMO-REQ-001")["entry_covered"] == 1
    assert _matrix(project, "DEMO-REQ-002")["entry_covered"] == 0


def test_same_module_reference_counts(tmp_path: Path) -> None:
    """同模块内锚第二条条目（BR-01）正常计入覆盖。"""
    project = build(
        tmp_path / "same",
        project_rows=[
            _row("项目管理", "DEMO-TC-A1", "F-01"),
            _row("项目管理", "DEMO-TC-A2", "BR-01"),
        ],
    )
    row = _matrix(project, "DEMO-REQ-001")
    assert (row["entry_total"], row["entry_covered"]) == (2, 2)
    assert row["entry_coverage"] == 100.0
    assert {item["entry_id"]: item["case_ids"] for item in row["product_entries"]} == {
        "F-01": ["DEMO-TC-A1"], "BR-01": ["DEMO-TC-A2"]}


def test_active_entries_do_not_leak_across_modules(tmp_path: Path) -> None:
    """分母只数 active 文档：需求管理的文档是 draft，它的条目不能进 active_entries。"""
    project = build(tmp_path / "active", project_rows=[_row("项目管理", "DEMO-TC-A1", "F-01")])
    index = _index(project)
    assert index["active_entries"] == ["项目管理/F-01", "项目管理/BR-01"]
    from workbench.catalog import audit

    report = audit(project)
    assert report["summary"]["product_entries_denominator"] == 2
    assert report["summary"]["product_entries_covered"] == 1
    # 明细列全部条目（两个模块都在），但分母仍只数 active 文档。
    assert len(report["product_entries"]) == 5
    second = [item for item in report["product_entries"] if item["module_id"] == "需求管理"]
    assert len(second) == 3
    assert {item["doc_status"] for item in second} == {"draft"}


def test_unknown_entry_reports_module_of_the_case(tmp_path: Path) -> None:
    """模块内查不到的编号报 [INVALID_REF]，文案点明用例所属模块。"""
    project = build(tmp_path / "unknown",
                    project_rows=[_row("项目管理", "DEMO-TC-A1", "BR-08")], second_doc=False)
    from workbench.catalog import audit

    report = audit(project)
    errors = [message for message in report["errors"] if "BR-08" in message]
    assert len(errors) == 1
    assert "功能用例 DEMO-TC-A1 引用不存在的产品文档条目 BR-08" in errors[0]
    assert "用例模块 项目管理" in errors[0]
    assert report["diagnostics"]["invalid_reference"][0]["module_id"] == "项目管理"


def test_single_module_projection_matches_previous_behaviour(tmp_path: Path) -> None:
    """只有一个模块时，矩阵、summary 与顶层条目明细的取值与改造前逐字相同。"""
    project = build(tmp_path / "single",
                    project_rows=[_row("项目管理", "DEMO-TC-A1", "F-01")], second_doc=False)
    from workbench.catalog import audit

    report = audit(project)
    row = report["matrix"][0]
    assert (row["entry_total"], row["entry_covered"], row["entry_coverage"]) == (2, 1, 50.0)
    assert report["summary"]["product_entries_denominator"] == 2
    assert report["summary"]["product_entries_covered"] == 1
    entries = {item["entry_id"]: item for item in report["product_entries"]}
    assert set(entries) == {"F-01", "BR-01"}
    assert entries["F-01"]["module_id"] == "项目管理"
    assert entries["F-01"]["case_ids"] == ["DEMO-TC-A1"]
    assert entries["F-01"]["covered"] is True
    assert entries["BR-01"]["covered"] is False


def test_duplicate_anchor_counts_the_case_once(tmp_path: Path) -> None:
    """同一条用例把同一编号写两遍（`F-01;F-01`）：覆盖只计一次，case_ids 里不出现重复项。"""
    project = build(tmp_path / "dup",
                    project_rows=[_row("项目管理", "DEMO-TC-A1", "F-01;F-01")], second_doc=False)
    from workbench.catalog import audit

    report = audit(project)
    row = report["matrix"][0]
    assert (row["entry_total"], row["entry_covered"]) == (2, 1)
    entries = {item["entry_id"]: item for item in row["product_entries"]}
    assert entries["F-01"]["case_ids"] == ["DEMO-TC-A1"]
    top = {item["entry_id"]: item for item in report["product_entries"]}
    assert top["F-01"]["case_ids"] == ["DEMO-TC-A1"]

