"""用例锚点 = 产品文档条目：审计口径、覆盖率分子分母、反向引用。

回归背景（2026-11-11 基线重置后的新模型）：功能用例不再锚需求/验收标准，而是锚产品
文档条目（CSV 第 9 列 `产品文档条目`，必填，分号分隔）。覆盖率分母是 active 产品文档里
定义过的条目数，分子是被至少一条**已评审**功能用例引用的条目数；需求只在自己的
`impact_case_ids` 里反向记录受影响的用例。

这些用例能抓住的三类回归：
* 条目 ID 词表被复制成两份（lint 认、audit 不认）；
* 覆盖率分子偷偷把「未评审」用例算进来；
* 引用不存在的条目 / 影响用例只 warning 不 FAIL。
"""
from __future__ import annotations

from pathlib import Path

import pytest

from workbench import writes
from workbench.case_csv import CASE_HEADER
from workbench.catalog import audit
from workbench.product_entries import parse_entry_refs

REQUIREMENTS = """# 演示台账（测试夹具）
#
# 只有一条 active 需求，覆盖率的真正单位是产品文档条目。
# ============================================================================

modules:
  - module_id: demo-mod
    name: 演示模块
    docs: docs/功能模块/demo-mod
requirements:
  - requirement_id: DEMO-REQ-001
    title: 列表查看
    status: active
    risk: medium
    impact_case_ids:
{impact}
    acceptance_criteria:
      - ac_id: DEMO-REQ-001-AC-001
        text: 打开页面能看到列表
        status: active
changes: []
traceability:
  coverage_statuses:
    - active
  fail_high_risk_zero_coverage: true
  min_requirement_coverage: 0
  min_acceptance_criteria_coverage: 0
  min_automation_coverage: 0
  warnings_as_errors: false
"""

DOC = """---
title: 演示模块产品文档
doc_id: DEMO-PD-001
module_id: demo-mod
status: {status}
version: 1
updated: 2026-11-11
requirements: []
---

## 6. 功能范围与不包含项

| 条目 | 说明 | 来源需求 |
| --- | --- | --- |
| F-01 | 列表 | — |
| F-02 | 详情 | — |
| F-03 | 导出 | — |

## 7. 业务规则

| 条目 | 判定条件 | 来源需求 |
| --- | --- | --- |
| BR-01 | 当用户打开页面则展示列表 | — |
| BR-02 | 当用户点击导出则下载文件 | — |

## 8. 信息与权限

**A. 角色 × 对象 × 操作**

| 条目 | 角色 | 对象 | 操作 |
| --- | --- | --- | --- |
| PERM-01 | 成员 | 列表 | 查看 |
| PERM-02 | 管理员 | 列表 | 导出 |
"""

CASE_HEADERS = ",".join(CASE_HEADER) + ",评审状态,评审人,评审日期"


def _write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8", newline="\n")


def build(project: Path, *, status: str = "active", anchor: str = "F-01;BR-01",
          reviewed: str = "是", impact: str = "      - DEMO-TC-001") -> Path:
    _write(project / "TEST_PROJECT.yaml", (
        "schema_version: 2\n"
        "project:\n  id: demo\n  name: 演示项目\n  prefix: DEMO\n"
        "assets:\n  requirements: docs/功能模块/requirements.yaml\n"
    ))
    _write(project / "docs" / "功能模块" / "requirements.yaml",
           REQUIREMENTS.replace("{impact}", impact))
    _write(project / "docs" / "功能模块" / "demo-mod" / "产品文档.md",
           DOC.replace("{status}", status))
    _write(project / "docs" / "功能模块" / "demo-mod" / "功能用例.csv",
           CASE_HEADERS + "\n"
           + f"演示,演示模块,列表查看,DEMO-TC-001,已登录,打开页面,看到列表,P1,{anchor},"
             f"DEMO-REQ-001,通过,,{reviewed},产品,2026-11-11\n")
    _write(project / "defects.yaml", "defects: []\n")
    return project


@pytest.fixture()
def project(tmp_path: Path) -> Path:
    return build(tmp_path / "proj")


def test_product_entries_are_the_coverage_denominator(project: Path) -> None:
    report = audit(project)
    summary = report["summary"]
    assert report["errors"] == []
    assert summary["product_entries_denominator"] == 7
    assert summary["product_entries_covered"] == 2
    assert summary["product_entry_coverage"] == pytest.approx(28.57)
    assert summary["functional_cases"] == 1
    assert summary["reviewed_functional_cases"] == 1


def test_unreviewed_cases_do_not_count_as_coverage(tmp_path: Path) -> None:
    report = audit(build(tmp_path / "proj", reviewed="否"))
    summary = report["summary"]
    assert summary["product_entries_denominator"] == 7
    assert summary["product_entries_covered"] == 0
    assert summary["reviewed_functional_cases"] == 0


def test_draft_document_entries_stay_out_of_the_denominator(tmp_path: Path) -> None:
    report = audit(build(tmp_path / "proj", status="draft"))
    summary = report["summary"]
    assert summary["product_entries_denominator"] == 0
    assert summary["product_entries_covered"] == 0
    # 引用草稿文档里的条目仍然算「存在」，不是 [INVALID_REF]。
    assert not any("引用不存在的产品文档条目" in item for item in report["errors"])


def test_unknown_product_entry_fails_with_invalid_ref(tmp_path: Path) -> None:
    report = audit(build(tmp_path / "proj", anchor="F-09;BR-01"))
    message = next(item for item in report["errors"] if "产品文档条目" in item)
    assert message.startswith("[INVALID_REF] 功能用例 DEMO-TC-001 引用不存在的产品文档条目 F-09")
    assert any(
        row["reference_type"] == "product_entry" and row["reference_id"] == "F-09"
        for row in report["diagnostics"]["invalid_reference"]
    )


def test_case_without_anchor_is_an_error(tmp_path: Path) -> None:
    report = audit(build(tmp_path / "proj", anchor=""))
    assert any("未填写「产品文档条目」" in item for item in report["errors"])


def test_unknown_impact_case_fails_with_invalid_ref(tmp_path: Path) -> None:
    report = audit(build(tmp_path / "proj", impact="      - DEMO-TC-999"))
    assert any(
        "[INVALID_REF] 需求 DEMO-REQ-001 的 impact_case_ids 引用了不存在的用例 DEMO-TC-999" == item
        for item in report["errors"]
    )
    assert any(
        row["reference_type"] == "impact_case" and row["reference_id"] == "DEMO-TC-999"
        for row in report["diagnostics"]["invalid_reference"]
    )


def test_product_entries_view_marks_covered_rows(project: Path) -> None:
    report = audit(project)
    rows = {row["entry_id"]: row for row in report["product_entries"]}
    assert set(rows) == {"F-01", "F-02", "F-03", "BR-01", "BR-02", "PERM-01", "PERM-02"}
    assert rows["F-01"]["covered"] is True
    assert rows["F-01"]["case_ids"] == ["DEMO-TC-001"]
    assert rows["F-02"]["covered"] is False
    assert rows["F-01"]["module_id"] == "demo-mod"
    assert rows["F-01"]["doc_status"] == "active"


def test_matrix_exposes_requirement_impact_cases(project: Path) -> None:
    row = next(item for item in audit(project)["matrix"] if item["requirement_id"] == "DEMO-REQ-001")
    assert row["impact_case_ids"] == ["DEMO-TC-001"]


def test_entry_reference_parsing_keeps_order_and_splits_on_semicolons() -> None:
    assert parse_entry_refs("F-01；BR-02; PERM-01") == ["F-01", "BR-02", "PERM-01"]
    assert parse_entry_refs("") == []
    assert parse_entry_refs(None) == []


def test_case_csv_template_keeps_twelve_columns_with_entry_anchor() -> None:
    assert len(CASE_HEADER) == 12
    assert CASE_HEADER[8] == "产品文档条目"
    assert CASE_HEADER[9] == "关联需求"


def test_write_allows_unknown_impact_case_and_audit_flags_it(tmp_path: Path) -> None:
    """写入口只校验元素形状，存在性归 audit：写入放行、audit 出 [INVALID_REF]。"""

    project = build(tmp_path / "proj")
    ledger = project / "docs" / "功能模块" / "requirements.yaml"
    # 夹具只为读模型准备，补齐写协议要求必填的 module_id / priority。
    ledger.write_text(
        ledger.read_text(encoding="utf-8").replace(
            "    title: 列表查看\n",
            "    title: 列表查看\n    module_id: demo-mod\n    priority: P1\n",
        ),
        encoding="utf-8",
        newline="\n",
    )

    writes.update_requirement(project, {
        "requirementId": "DEMO-REQ-001",
        "impactCaseIds": ["DEMO-TC-001", "DEMO-TC-999"],
        "expectedRevision": 0,
    })

    report = audit(project)
    assert any(
        "[INVALID_REF] 需求 DEMO-REQ-001 的 impact_case_ids 引用了不存在的用例 DEMO-TC-999" == item
        for item in report["errors"]
    )
    assert not any("DEMO-TC-001 " in item for item in report["errors"])
