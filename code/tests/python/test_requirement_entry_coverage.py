"""需求侧覆盖口径 = 该需求的产品文档条目被已评审用例锚中。

回归背景（2026-11-11）：用例锚的是产品文档条目，需求与验收标准之间已经没有直接关联。
旧口径「AC 被用例覆盖」在新模型下恒为 0（需求卡片永远显示 0/N、audit 永远对每条 AC 报
``[ZERO_COV]``），与「AC 不再要求逐条关联用例」自相矛盾。现在的口径是：

* **归属**：某条目属于某需求，当且仅当该条目在产品文档「来源需求」列里写着这个需求 ID；
* **覆盖**：条目被至少一条**已评审**功能用例锚中才算覆盖；
* 没有来源需求（占位 ``—``）的条目不属于任何需求，也不进任何需求的分母。

这些用例抓住的四类回归：归属改回 AC、未评审用例偷偷算覆盖、无来源条目被摊派给模块需求、
``zero_coverage`` 里又冒出卖不掉的 AC 类型。
"""
from __future__ import annotations

from pathlib import Path

import pytest

from workbench.case_csv import CASE_HEADER
from workbench.catalog import audit

REQUIREMENTS = """# 演示台账（测试夹具）
#
# 两条 active 需求；覆盖率的单位是产品文档条目，归属看条目的「来源需求」列。
# ============================================================================

modules:
  - module_id: demo-mod
    name: 演示模块
    docs: docs/功能模块/demo-mod
requirements:
  - requirement_id: DEMO-A-001
    title: 列表查看
    status: active
    risk: medium
    acceptance_criteria:
      - ac_id: DEMO-A-001-AC-001
        text: 打开页面能看到列表
        status: active
  - requirement_id: DEMO-B-001
    title: 详情查看
    status: active
    risk: medium
    acceptance_criteria:
      - ac_id: DEMO-B-001-AC-001
        text: 打开详情能看到字段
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
status: active
version: 1
updated: 2026-11-11
requirements: []
---

## 6. 功能范围与不包含项

| 条目 | 说明 | 来源需求 |
| --- | --- | --- |
| F-01 | 列表 | DEMO-A-001 |
| F-02 | 详情 | DEMO-A-001、DEMO-B-001 |
| F-03 | 导出 | — |

## 7. 业务规则

| 条目 | 判定条件 | 来源需求 |
| --- | --- | --- |
| BR-01 | 当用户打开页面则展示列表 | DEMO-A-001 |

## 8. 信息与权限

**A. 角色 × 对象 × 操作**

| 条目 | 角色 | 对象 | 操作 |
| --- | --- | --- | --- |
| PERM-01 | 成员 | 列表 | 查看 |
"""

CASE_HEADERS = ",".join(CASE_HEADER) + ",评审状态,评审人,评审日期"


def _write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8", newline="\n")


def _case_row(case_id: str, anchor: str, reviewed: str) -> str:
    return (f"演示,演示模块,列表查看,{case_id},已登录,打开页面,看到列表,P1,{anchor},,"
            f"通过,,{reviewed},产品,2026-11-11\n")


def build(project: Path, *, reviewed: str = "否") -> Path:
    """一条已评审用例锚 F-01，一条 ``reviewed`` 指定的用例锚 BR-01（默认未评审）。"""
    _write(project / "TEST_PROJECT.yaml", (
        "schema_version: 2\n"
        "project:\n  id: demo\n  name: 演示项目\n  prefix: DEMO\n"
        "assets:\n  requirements: docs/功能模块/requirements.yaml\n"
    ))
    _write(project / "docs" / "功能模块" / "requirements.yaml", REQUIREMENTS)
    _write(project / "docs" / "功能模块" / "demo-mod" / "产品文档.md", DOC)
    _write(project / "docs" / "功能模块" / "demo-mod" / "功能用例.csv",
           CASE_HEADERS + "\n"
           + _case_row("DEMO-TC-001", "F-01", "是")
           + _case_row("DEMO-TC-002", "BR-01", reviewed))
    _write(project / "defects.yaml", "defects: []\n")
    return project


@pytest.fixture()
def project(tmp_path: Path) -> Path:
    return build(tmp_path / "proj")


def _row(report: dict, requirement_id: str) -> dict:
    return next(row for row in report["matrix"] if row["requirement_id"] == requirement_id)


def test_entries_are_attributed_by_source_requirement_column(project: Path) -> None:
    report = audit(project)
    row = _row(report, "DEMO-A-001")
    assert [item["entry_id"] for item in row["product_entries"]] == ["F-01", "F-02", "BR-01"]
    assert row["entry_total"] == 3
    # 一条条目可以同时属于多条需求：F-02 的来源需求列写了两条。
    other = _row(report, "DEMO-B-001")
    assert [item["entry_id"] for item in other["product_entries"]] == ["F-02"]
    assert other["entry_total"] == 1


def test_reviewed_anchor_counts_as_covered_entry(project: Path) -> None:
    row = _row(audit(project), "DEMO-A-001")
    assert row["entry_covered"] == 1
    assert row["entry_coverage"] == pytest.approx(33.33)
    covered = {item["entry_id"]: item["covered"] for item in row["product_entries"]}
    assert covered == {"F-01": True, "F-02": False, "BR-01": False}


def test_unreviewed_case_does_not_cover_its_entry(tmp_path: Path) -> None:
    # BR-01 只被未评审用例锚中，不算覆盖。
    row = _row(audit(build(tmp_path / "unreviewed")), "DEMO-A-001")
    assert row["entry_covered"] == 1
    assert {item["entry_id"]: item["covered"] for item in row["product_entries"]}["BR-01"] is False
    # 同一条用例改成已评审，覆盖数立刻 +1：分母不动，分子随评审状态变。
    row = _row(audit(build(tmp_path / "reviewed", reviewed="是")), "DEMO-A-001")
    assert row["entry_total"] == 3
    assert row["entry_covered"] == 2
    assert {item["entry_id"]: item["covered"] for item in row["product_entries"]}["BR-01"] is True


def test_entries_without_source_requirement_belong_to_no_requirement(project: Path) -> None:
    report = audit(project)
    assigned = {item["entry_id"] for row in report["matrix"] for item in row["product_entries"]}
    assert assigned == {"F-01", "F-02", "BR-01"}
    # 「—」占位的条目与加粗小标题里的权限条目都不属于任何需求，也不进任何需求的分母。
    assert "F-03" not in assigned and "PERM-01" not in assigned
    assert sum(row["entry_total"] for row in report["matrix"]) == 4


def test_zero_coverage_diagnostic_only_reports_requirements(project: Path) -> None:
    report = audit(project)
    diagnostics = report["diagnostics"]["zero_coverage"]
    assert {item["reference_type"] for item in diagnostics} == {"requirement"}
    ids = {item["reference_id"] for item in diagnostics}
    # A 有已覆盖条目，不进零覆盖；B 的唯一条目没被已评审用例锚中，进零覆盖。
    assert "DEMO-A-001" not in ids
    assert "DEMO-B-001" in ids
    assert report["summary"]["requirements_covered"] == 1
