"""需求评审三字段（评审结论 / 评审人 / 评审日期）的读模型与审计口径。

产品文档 BR-01..BR-03（`workspace/docs/功能模块/项目管理/产品文档.md`）：

- BR-01 三字段取自模块 README 评审表的同一行，与评审表逐字一致；
- BR-02 没有该行或结论为空时显示「未给出结论」，评审人与日期留空；
- BR-03 评审表写了台账中不存在的需求 ID 时，audit 报 ``[INVALID_REF]`` 并以退出码 2 结束。

这里只验这四条判据，不重复验页面的文案排版。
"""

from __future__ import annotations

from pathlib import Path

import pytest

REQUIREMENTS = """# 演示台账（测试夹具）
#
# 一条 active 需求；评审三字段来自模块 README 的评审表，不在台账里。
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

REVIEW_ROW = "| DEMO-A-001 | 用户 | 2026-11-10 | 通过 | 页面实走通过 | — |\n"
REVIEW_HEADER = "| 需求 ID | 评审人 | 日期 | 结论 | 依据 | 遗留项 |\n| --- | --- | --- | --- | --- | --- |\n"

README_WITH_REVIEW = """---
title: 演示模块
module_id: demo-mod
---

## 五、需求索引

| 需求 ID | 标题 | 状态 |
| --- | --- | --- |
| DEMO-A-001 | 列表查看 | active |

## 评审表

""" + REVIEW_HEADER + REVIEW_ROW

README_WITHOUT_ROW = """## 评审表

""" + REVIEW_HEADER

README_WITHOUT_CONCLUSION_COLUMN = """## 评审表

| 需求 ID | 评审人 | 日期 |
| --- | --- | --- |
| DEMO-A-001 | 用户 | 2026-11-10 |
"""


def _write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8", newline="\n")


def build(workspace: Path, readme: str) -> tuple[Path, Path]:
    """造一个最小工作区：project/demo 里一条 active 需求 + 一份带评审表的模块 README。"""
    project = workspace / "project" / "demo"
    _write(workspace / "DEV_WORKSPACE.yaml", "projects:\n  demo: project/demo\n")
    _write(project / "TEST_PROJECT.yaml", (
        "schema_version: 2\n"
        "project:\n  id: demo\n  name: 演示项目\n  prefix: DEMO\n"
        "assets:\n  requirements: docs/功能模块/requirements.yaml\n"
    ))
    _write(project / "docs" / "功能模块" / "requirements.yaml", REQUIREMENTS)
    _write(project / "docs" / "功能模块" / "demo-mod" / "README.md", readme)
    _write(project / "defects.yaml", "defects: []\n")
    return workspace, project


def _requirement(project: Path) -> dict:
    from dev_workbench.assets import asset_view
    from runner.project import project_context

    view = asset_view(project_context(project))
    return next(row for row in view["requirements"] if row["id"] == "DEMO-A-001")


@pytest.fixture()
def reviewed(tmp_path: Path) -> Path:
    return build(tmp_path / "ws", README_WITH_REVIEW)[1]


def test_review_fields_come_from_module_readme_row(reviewed: Path) -> None:
    """BR-01：三字段逐字取自评审表同一行，出处指到 README 的行号。"""
    review = _requirement(reviewed)["review"]
    assert review["conclusion"] == "通过"
    assert review["reviewer"] == "用户"
    assert review["date"] == "2026-11-10"
    assert review["basis"] == "页面实走通过"
    assert review["leftover"] == "—"
    assert review["decided"] is True
    assert review["source"].endswith("docs/功能模块/demo-mod/README.md:16")


def test_requirement_without_review_row_shows_undecided_and_no_reviewer(tmp_path: Path) -> None:
    """BR-02：评审表没有该需求的行时，「未给出结论」且评审人/日期留空（不是「待评审」）。"""
    review = _requirement(build(tmp_path / "ws", README_WITHOUT_ROW)[1])["review"]
    assert review["conclusion"] == "未给出结论"
    assert review["decided"] is False
    assert review["reviewer"] == ""
    assert review["date"] == ""


def test_review_table_missing_conclusion_column_is_undecided_not_error(tmp_path: Path) -> None:
    """缺「结论」列不抛异常：按未评审处理，审计只记 warning。"""
    from workbench.catalog import audit

    _, project = build(tmp_path / "ws", README_WITHOUT_CONCLUSION_COLUMN)
    review = _requirement(project)["review"]
    assert review["decided"] is False
    assert review["conclusion"] == "未给出结论"

    report = audit(project)
    assert not [message for message in report["errors"] if "评审表" in message]
    assert any("评审表缺少" in message for message in report["warnings"])


def test_review_table_unknown_requirement_id_is_invalid_ref(tmp_path: Path) -> None:
    """BR-03：评审表写了台账里没有的需求 ID → [INVALID_REF]，CLI 退出码 2。"""
    from dev_workbench.cli import main
    from workbench.catalog import audit

    workspace, project = build(tmp_path / "ws", README_WITH_REVIEW.replace("DEMO-A-001 | 用户", "DEMO-UNKNOWN | 用户"))
    report = audit(project)
    assert any("评审表引用不存在的需求 DEMO-UNKNOWN" in message for message in report["errors"])
    assert any(item["reference_type"] == "review_table" and item["reference_id"] == "DEMO-UNKNOWN"
               for item in report["diagnostics"]["invalid_reference"])
    assert main(["audit", "--workspace", str(workspace), "--project", "demo"]) == 2


PLACEHOLDER_ROW = "| DEMO-A-001 | 待定 | — | 待评审 | — | — |\n"


def test_placeholder_conclusion_is_not_decided_and_hides_reviewer(tmp_path: Path) -> None:
    """占位行「待评审 / 待定 / —」不是评审结论。

    REQ-001 的 AC-002 要求「未评审时结论显示待评审，且不出现评审人与评审日期」：
    把占位值当结论会让 decided 为真，卡片就会把「待定」当评审人、「—」当日期渲染出去。
    """

    readme = "## 评审表\n\n" + REVIEW_HEADER + PLACEHOLDER_ROW
    review = _requirement(build(tmp_path / "ws", readme)[1])["review"]
    assert review["decided"] is False
    assert review["conclusion"] == "待评审"
    assert review["reviewer"] == ""
    assert review["date"] == ""
