"""产品文档「来源需求」列写成无法识别的编号时，必须报 warning 而不是静默丢归属。

现状问题：``entry_source_requirements`` 把单元格里的 token 直接当需求 ID 用，于是把
``DEV_WORKBENCH-REQ-001`` 写成 ``DEV_WORKBENCH-REQ-01`` 时，该条目悄悄掉出需求侧覆盖率的
归属，页面上只是数字变小，没有任何提示。

判据：
- token 合法形态只有两种：台账里存在的需求 ID，或 ``Q-<数字>`` 形态的待确认占位；
- 占位符 ``—`` / ``-`` / ``无`` 与 ``Q-xx`` 不报；
- 拿不到台账（空骨架 / 无 active 需求）时不报，避免基线重置后一片警告；
- 报的是 warning：``status`` 仍 PASS，退出码仍 0。
"""

from __future__ import annotations

from pathlib import Path

REQUIREMENTS = """# 演示台账（测试夹具）
#
# 一条 active 需求；产品文档的「来源需求」列应当写它的 ID。
# ============================================================================

modules:
  - module_id: demo-mod
    name: 演示模块
    docs: docs/功能模块/demo-mod
requirements:
  - requirement_id: DEV_WORKBENCH-REQ-001
    title: 列表查看
    status: active
    risk: medium
    acceptance_criteria:
      - ac_id: DEV_WORKBENCH-REQ-001-AC-001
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

EMPTY_REQUIREMENTS = REQUIREMENTS.replace(
    """  - requirement_id: DEV_WORKBENCH-REQ-001
    title: 列表查看
    status: active
    risk: medium
    acceptance_criteria:
      - ac_id: DEV_WORKBENCH-REQ-001-AC-001
        text: 打开页面能看到列表
        status: active
""", "")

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
| F-05 | 导出 | {anchor} |
| F-06 | 导入 | — |
"""


def _write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8", newline="\n")


def build(workspace: Path, anchor: str, requirements: str = REQUIREMENTS) -> Path:
    project = Path(workspace) / "demo"
    _write(Path(workspace) / "DEV_WORKSPACE.yaml", "schema_version: 2\nprojects:\n  demo: demo\n")
    _write(project / "TEST_PROJECT.yaml", (
        "schema_version: 2\n"
        "project:\n  id: demo\n  name: 演示项目\n  prefix: DEV_WORKBENCH\n"
        "assets:\n  requirements: docs/功能模块/requirements.yaml\n"
    ))
    _write(project / "docs" / "功能模块" / "requirements.yaml", requirements)
    _write(project / "docs" / "功能模块" / "demo-mod" / "产品文档.md", DOC.format(anchor=anchor))
    _write(project / "defects.yaml", "defects: []\n")
    return project


def _source_warnings(project: Path) -> list[str]:
    from workbench.catalog import audit

    return [message for message in audit(project)["warnings"] if "无法识别" in message]


def test_unrecognised_source_requirement_warns_and_audit_still_passes(tmp_path: Path) -> None:
    """写成 DEV_WORKBENCH-REQ-01（少一位）：报 warning，指出条目、原文、文档与行号，status 仍 PASS。"""
    from workbench.catalog import audit

    project = build(tmp_path / "proj", "DEV_WORKBENCH-REQ-01")
    report = audit(project)
    warnings = [message for message in report["warnings"] if "无法识别" in message]
    assert len(warnings) == 1
    assert "条目 F-05 的来源需求「DEV_WORKBENCH-REQ-01」无法识别" in warnings[0]
    assert "既不是台账需求 ID，也不是 Q-xx 待确认" in warnings[0]
    assert "该条目不计入任何需求的归属" in warnings[0]
    assert "docs/功能模块/demo-mod/产品文档.md:" in warnings[0]
    # warning 不是 error：报告无错误，CLI 退出码 0（警告不影响 PASS）。
    assert not report["errors"]
    from dev_workbench.cli import main

    assert main(["audit", "--workspace", str(project.parent), "--project", "demo"]) == 0


def test_known_requirement_and_pending_token_do_not_warn(tmp_path: Path) -> None:
    """合法需求 ID 与 Q-07 待确认占位都不报；显式占位「—」也不报。"""
    assert _source_warnings(build(tmp_path / "ok", "DEV_WORKBENCH-REQ-001")) == []
    assert _source_warnings(build(tmp_path / "q", "Q-07")) == []


def test_no_ledger_requirements_means_no_source_warnings(tmp_path: Path) -> None:
    """台账里没有需求（基线刚重置）时不报，否则一片警告淹没真正的问题。"""
    project = build(tmp_path / "empty", "DEV_WORKBENCH-REQ-01", EMPTY_REQUIREMENTS)
    assert _source_warnings(project) == []


def test_markdown_matrix_reports_entry_coverage_instead_of_acceptance_criteria(tmp_path: Path) -> None:
    """报告矩阵的最后一列改成产品文档条目覆盖，AC 明细不再进这张表。"""
    from workbench.catalog import audit, render_markdown

    project = build(tmp_path / "md", "DEV_WORKBENCH-REQ-001")
    markdown = render_markdown(audit(project), [])
    assert "| 产品文档条目覆盖 |" in markdown
    # F-05 归属到 1 条需求，但没有已评审用例锚中它 → 0/1。
    assert "| 0/1 |" in markdown
    assert "验收标准覆盖（状态/分母处理）" not in markdown
    assert "AC-001:" not in markdown


def test_report_keeps_only_the_acceptance_criteria_total(tmp_path: Path) -> None:
    """验收标准不再进任何分母：摘要只留总数（带括注），状态表只剩需求三列。"""
    from workbench.catalog import audit, render_markdown

    project = build(tmp_path / "ac", "DEV_WORKBENCH-REQ-001")
    markdown = render_markdown(audit(project), [])
    assert "验收标准覆盖" not in markdown
    assert "| 验收标准 | 1（不计入任何分母） |" in markdown

    header = next(line for line in markdown.splitlines() if line.startswith("| 状态 |"))
    assert header == "| 状态 | 需求总数 | 需求分母 | 需求已覆盖 |"
    row = next(line for line in markdown.splitlines() if line.startswith("| active |"))
    assert row.count("|") == 5

def test_markdown_matrix_uses_dash_when_requirement_has_no_entries(tmp_path: Path) -> None:
    """归属条目为 0 时写「—」：分母为 0 的百分比没有意义。"""
    from workbench.catalog import audit, render_markdown

    project = build(tmp_path / "none", "Q-07")
    markdown = render_markdown(audit(project), [])
    row = next(line for line in markdown.splitlines() if "DEV_WORKBENCH-REQ-001" in line)
    assert row.rstrip().endswith("| — |")
