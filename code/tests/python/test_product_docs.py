"""产品文档机检（PD1..PD12）与投影接线。

规格：`code/docs/modules/workbench.md` 的「产品文档规范与 Agent 写作闭环（2026-11-01）」。
判定只有一份实现 `dev_workbench.product_docs`，本文件只验证它的对外行为。
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess
import sys

import pytest
import yaml

from dev_workbench.assets import asset_view
from dev_workbench.product_docs import product_doc_report
from fixture_workspace import build_workspace
from ledger_fixture import write_requirements
from runner.project import resolve_project

RUNTIME = Path(__file__).resolve().parents[2] / "packages/dev-workbench/runtime"
CLI = RUNTIME / "dev_workbench/cli.py"
LINT = Path(__file__).resolve().parents[2] / "tools/lint-product-docs.py"

MODULE_ID = "网关"
MODULE_DIR = "docs/功能模块/网关"

SECTIONS: tuple[tuple[str, str], ...] = (
    ("背景与问题", "网关只校验 token 是否存在，未校验签名与有效期。"),
    ("产品目标与非目标", "目标：无 token 的受保护请求返回 401。\n非目标：不实现 token 刷新。"),
    ("用户与使用场景", "角色：接口调用方。场景：携带过期 token 调用受保护接口。"),
    ("核心概念与术语", "网关：位于 API 前端的入口服务，负责鉴权与转发。"),
    ("业务流程", "| 状态 | 触发 | 下一步 |\n| --- | --- | --- |\n| 未认证 | 无 token | 返回 401 |"),
    ("功能范围", "| 编号 | 功能 | 说明 | 来源需求 |\n| --- | --- | --- | --- |\n| F-01 | 未认证访问返回 401 | 入口校验 | DEMO-GATE-001 |"),
    ("业务规则", "| 编号 | 规则 | 判定条件 | 例外 | 来源需求 |\n| --- | --- | --- | --- | --- |\n"
                "| BR-01 | 无 token 即拒绝 | 当请求缺少 token 时，则系统返回 401 | 无 | DEMO-GATE-001 |"),
    ("信息与权限", "| 数据对象 | 关键字段 |\n| --- | --- |\n| 令牌 | token、有效期 |\n\n"
                  "**A. 权限矩阵（角色 × 对象 × 操作）**\n\n"
                  "| 编号 | 角色 | 对象 | 操作 | 允许 / 拒绝 |\n| --- | --- | --- | --- | --- |\n"
                  "| PERM-01 | 接口调用方 | 受保护接口 | 读取 | 允许 |\n\n"
                  "**B. 数据范围**\n\n"
                  "| 编号 | 对象 | 归属规则 | 可见范围 | 脱敏字段 |\n| --- | --- | --- | --- | --- |\n"
                  "| PERM-02 | 令牌 | 本机工作区 | 当前工作区 | 无 |\n\n"
                  "**C. 越权与失败行为**\n\n"
                  "| 编号 | 场景 | 期望 | 错误码 | 是否审计 |\n| --- | --- | --- | --- | --- |\n"
                  "| PERM-03 | 跨工作区调用 | 拒绝 | UNAUTHORIZED | 是 |"),
    ("页面与交互", "空态、加载态、失败态与无权限态均有明确提示。"),
    ("指标与口径", "401 比例的分母为受保护接口请求数，统计时点为每日 00:00。"),
    ("依赖、限制与风险", "| 风险 | 责任方 | 缓解 |\n| --- | --- | --- |\n| token 泄漏 | 安全组 | 定期轮换 |"),
    ("待确认问题与变更记录", "| 编号 | 待确认问题 | 负责人 |\n| --- | --- | --- |\n| Q-01 | 是否记录鉴权审计日志 | 产品 |\n\n"
                            "| 日期 | 需求 ID | 摘要 | 版本 |\n| --- | --- | --- | --- |\n"
                            "| 2026-11-01 | DEMO-GATE-001 | 首版，含 F-01、BR-01、PERM-01、Q-01 | v0.1 |"),
)
SECTION_TITLES: tuple[str, ...] = tuple(title for title, _ in SECTIONS)


def body(sections: tuple[tuple[str, str], ...] = SECTIONS,
         numbers: tuple[str | None, ...] | None = None) -> str:
    """Render chapters; the numeric prefix always follows the canonical position."""
    blocks: list[str] = []
    for title, text in sections:
        position = SECTION_TITLES.index(title) + 1
        override = numbers[position - 1] if numbers is not None else position
        prefix = "" if override is None else f"{override}. "
        blocks.append(f"## {prefix}{title}\n{text}\n")
    return "\n".join(blocks)


def document(requirements: tuple[str, ...] = ("DEMO-GATE-001",), status: str = "active",
             sections: tuple[tuple[str, str], ...] = SECTIONS, drop: tuple[str, ...] = (),
             frontmatter: dict[str, str | None] | None = None,
             numbers: tuple[str | None, ...] | None = None) -> str:
    meta: dict[str, object] = {
        "title": "网关与鉴权产品文档", "type": "product-document", "doc_id": "PD-01-001", "module_id": MODULE_ID,
        "status": status, "version": "v0.1", "updated": "2026-11-01", "owner": "产品",
        "requirements": list(requirements)}
    for key in drop:
        meta.pop(key, None)
    meta.update({key: value for key, value in (frontmatter or {}).items() if value is not None})
    for key, value in (frontmatter or {}).items():
        if value is None:
            meta.pop(key, None)
    return f"---\n{yaml.safe_dump(meta, allow_unicode=True, sort_keys=False)}---\n\n{body(sections, numbers)}"


def module(module_id: str = MODULE_ID, docs: str = MODULE_DIR, status: str = "active") -> dict[str, str]:
    return {"module_id": module_id, "name": "网关与鉴权", "docs": docs, "status": status}


def requirement(identity: str, status: str = "active", module_id: str = MODULE_ID) -> dict[str, str]:
    return {"requirement_id": identity, "title": f"需求 {identity}", "module_id": module_id, "status": status}


def write_yaml(path: Path, value: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(yaml.safe_dump(value, allow_unicode=True, sort_keys=False), encoding="utf-8")


@pytest.fixture
def workspace(tmp_path: Path) -> Path:
    return build_workspace(tmp_path / "workspace")


def configure(workspace: Path, modules: list[dict], requirements: list[dict]) -> None:
    project = Path(workspace) / "project/demo"
    write_requirements(project / "docs/requirements.yaml", {"modules": modules, "requirements": requirements, "changes": []})


def write_doc(workspace: Path, text: str, directory: str = MODULE_DIR) -> Path:
    path = Path(workspace) / "project/demo" / directory / "产品文档.md"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return path


def context(workspace: Path):
    return resolve_project(workspace=Path(workspace), project="demo")


def report(workspace: Path) -> dict:
    return product_doc_report(context(workspace))


def codes(row: dict) -> list[str]:
    return [issue["code"] for issue in row["issues"]]


def errors(row: dict) -> list[dict]:
    return [issue for issue in row["issues"] if issue["level"] == "error"]


def with_section(title: str, text: str) -> tuple[tuple[str, str], ...]:
    """Replace one chapter body, keeping the other eleven as they are."""
    return tuple((name, text) if name == title else (name, body) for name, body in SECTIONS)


def without_section(title: str) -> tuple[tuple[str, str], ...]:
    return tuple(item for item in SECTIONS if item[0] != title)


# --- PD1 -------------------------------------------------------------------

def test_missing_document_reports_pd1(workspace):
    configure(workspace, [module()], [])

    data = report(workspace)
    row = data["modules"][0]

    assert data["available"] is True and data["errors"] == []
    assert row["moduleId"] == MODULE_ID and row["name"] == "网关与鉴权"
    assert row["readmePath"] == "docs/功能模块/网关/README.md"
    assert row["docPath"] == "docs/功能模块/网关/产品文档.md"
    assert row["exists"] is False and row["state"] == "missing"
    # 缺产品文档已从 warning 升为 error：它是唯一能堵住「新模块不写文档就上线」的口子。
    assert codes(row) == ["PD1"] and row["issues"][0]["level"] == "error"
    assert data["summary"] == {"modules": 1, "ok": 0, "draft": 0, "stale": 0, "missing": 1, "invalid": 0}


def test_missing_document_still_counts_active_requirements(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])

    row = report(workspace)["modules"][0]

    assert row["activeRequirements"] == 1 and row["uncoveredRequirements"] == ["DEMO-GATE-001"]
    assert codes(row) == ["PD1"]  # 没有文件时只报一条，不再重复报 PD7


# --- PD2 -------------------------------------------------------------------

@pytest.mark.parametrize("dropped", ["doc_id", "requirements", "status", "version", "updated", "title", "module_id"])
def test_frontmatter_missing_key_reports_pd2(workspace, dropped):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document(drop=(dropped,)))

    row = report(workspace)["modules"][0]

    assert row["state"] == "invalid"
    assert any(issue["code"] == "PD2" and dropped in issue["message"] for issue in errors(row))


@pytest.mark.parametrize(("override", "fragment"),
                         [({"type": "template"}, "type"),
                          ({"status": "published"}, "status"),
                          ({"doc_id": ""}, "doc_id")],
                         ids=["type", "status", "blank-doc-id"])
def test_frontmatter_wrong_or_blank_value_reports_pd2(workspace, override, fragment):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document(frontmatter=override))

    row = report(workspace)["modules"][0]

    assert row["state"] == "invalid"
    assert any(issue["code"] == "PD2" and fragment in issue["message"] for issue in errors(row))


def test_document_without_frontmatter_reports_pd2(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, body())

    row = report(workspace)["modules"][0]

    assert row["state"] == "invalid"
    assert any(issue["code"] == "PD2" and "frontmatter" in issue["message"] for issue in errors(row))


# --- PD3 -------------------------------------------------------------------

def test_compliant_document_covering_active_requirements_is_ok(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document())

    data = report(workspace)
    row = data["modules"][0]

    assert row["exists"] is True and row["state"] == "ok" and row["issues"] == []
    assert (row["status"], row["docId"], row["version"], row["updated"]) == ("active", "PD-01-001", "v0.1", "2026-11-01")
    assert row["activeRequirements"] == 1 and row["coveredRequirements"] == 1
    assert row["missingSections"] == [] and row["uncoveredRequirements"] == [] and row["unknownRequirements"] == []
    assert data["summary"] == {"modules": 1, "ok": 1, "draft": 0, "stale": 0, "missing": 0, "invalid": 0}


def test_missing_section_is_invalid_and_pd3_lists_it(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document(sections=without_section("业务流程")))

    row = report(workspace)["modules"][0]

    assert row["state"] == "invalid"
    assert row["missingSections"] == ["业务流程"]
    assert any(issue["code"] == "PD3" and "缺失第 5 章" in issue["message"] for issue in errors(row))


def test_every_missing_section_is_reported_separately(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    sections = tuple(item for item in SECTIONS if item[0] not in {"业务流程", "指标与口径"})
    write_doc(workspace, document(sections=sections))

    row = report(workspace)["modules"][0]

    assert row["missingSections"] == ["业务流程", "指标与口径"]
    assert len([issue for issue in errors(row) if issue["code"] == "PD3"]) >= 2


def test_out_of_order_sections_report_pd3(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    swapped = list(SECTIONS)
    swapped[5], swapped[6] = swapped[6], swapped[5]
    write_doc(workspace, document(sections=tuple(swapped)))

    row = report(workspace)["modules"][0]

    assert row["state"] == "invalid"
    assert any(issue["code"] == "PD3" and "顺序" in issue["message"] for issue in errors(row))


def test_heading_wording_must_match(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document().replace("## 8. 信息与权限", "## 8. 信息与权限（含矩阵）"))

    row = report(workspace)["modules"][0]

    assert row["state"] == "invalid"
    assert any(issue["code"] == "PD3" and "文字不符" in issue["message"] for issue in errors(row))


def test_heading_number_must_equal_position(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    numbers = tuple(str(index + 1) for index in range(len(SECTIONS)))
    write_doc(workspace, document(numbers=numbers[:7] + ("9",) + numbers[8:]))

    row = report(workspace)["modules"][0]

    assert row["state"] == "invalid"
    assert any(issue["code"] == "PD3" and "序号写作 9" in issue["message"] for issue in errors(row))


def test_heading_without_number_is_accepted(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document(numbers=(None,) * len(SECTIONS)))

    row = report(workspace)["modules"][0]

    assert row["state"] == "ok", row["issues"]


# --- PD4 -------------------------------------------------------------------

def test_eighth_chapter_without_matrix_rows_reports_pd4(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document(sections=with_section("信息与权限", "- 调用方可以读取受保护接口。")))

    row = report(workspace)["modules"][0]

    assert row["state"] == "invalid"
    assert len([issue for issue in errors(row) if issue["code"] == "PD4"]) == 3


def test_eighth_chapter_with_one_table_reports_the_missing_blocks(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    single = ("| 编号 | 角色 | 对象 | 操作 | 允许 / 拒绝 |\n| --- | --- | --- | --- | --- |\n"
              "| PERM-01 | 接口调用方 | 受保护接口 | 读取 | 允许 |")
    write_doc(workspace, document(sections=with_section("信息与权限", single)))

    row = report(workspace)["modules"][0]

    messages = [issue["message"] for issue in errors(row) if issue["code"] == "PD4"]
    assert len(messages) == 3 and all("表" in message for message in messages)


def test_eighth_chapter_block_without_data_row_reports_pd4(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    matrix = SECTIONS[7][1].replace("| PERM-02 | 令牌 | 本机工作区 | 当前工作区 | 无 |\n", "")
    write_doc(workspace, document(sections=with_section("信息与权限", matrix)))

    row = report(workspace)["modules"][0]

    messages = [issue["message"] for issue in errors(row) if issue["code"] == "PD4"]
    assert len(messages) == 1 and "B 表" in messages[0]


# --- PD5 -------------------------------------------------------------------

def test_duplicate_entry_id_reports_pd5(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    duplicate = ("| 编号 | 功能 | 说明 | 来源需求 |\n| --- | --- | --- | --- |\n"
                 "| F-01 | 未认证访问返回 401 | 入口校验 | DEMO-GATE-001 |\n"
                 "| F-01 | 重复登记的条目 | 重复 | DEMO-GATE-001 |")
    write_doc(workspace, document(sections=with_section("功能范围", duplicate)))

    row = report(workspace)["modules"][0]

    assert row["state"] == "invalid"
    assert any(issue["code"] == "PD5" and "F-01" in issue["message"] for issue in errors(row))


def test_references_outside_definition_cells_are_not_duplicates(workspace):
    """正文引用与变更记录引用 F-01/BR-01 不算重复定义（旧实现就是在这里误判成 invalid）。"""
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    prose = "| 风险 | 责任方 | 缓解 |\n| --- | --- | --- |\n| token 泄漏 | 安全组 | 按 F-01、BR-01、PERM-01、Q-01 逐条核对 |"
    write_doc(workspace, document(sections=with_section("依赖、限制与风险", prose)))

    row = report(workspace)["modules"][0]

    assert "PD5" not in codes(row)
    assert row["state"] == "ok", row["issues"]


def test_malformed_entry_id_reports_pd5(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    malformed = SECTIONS[5][1].replace("| F-01 |", "| F-1 |")
    write_doc(workspace, document(sections=with_section("功能范围", malformed)))

    row = report(workspace)["modules"][0]

    assert any(issue["code"] == "PD5" and "格式不符" in issue["message"] for issue in errors(row))


# --- PD6 / PD7 -------------------------------------------------------------

def test_unknown_source_requirement_reports_pd6(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document(requirements=("DEMO-GHOST-001",)))

    row = report(workspace)["modules"][0]

    assert row["unknownRequirements"] == ["DEMO-GHOST-001"]
    assert row["uncoveredRequirements"] == ["DEMO-GATE-001"]
    assert row["state"] == "stale"
    assert [issue for issue in row["issues"] if issue["code"] == "PD6"][0]["level"] == "warning"


def test_non_active_requirement_counts_as_unknown(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001", status="draft")])
    write_doc(workspace, document())

    row = report(workspace)["modules"][0]

    assert row["unknownRequirements"] == ["DEMO-GATE-001"]
    assert row["state"] == "stale"


def test_uncovered_active_requirement_is_stale_with_pd7(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001"), requirement("DEMO-GATE-002")])
    write_doc(workspace, document())

    row = report(workspace)["modules"][0]

    assert row["state"] == "stale"
    assert row["activeRequirements"] == 2 and row["coveredRequirements"] == 1
    assert row["uncoveredRequirements"] == ["DEMO-GATE-002"]
    message = [issue["message"] for issue in row["issues"] if issue["code"] == "PD7"]
    assert message == ["未覆盖基线需求 DEMO-GATE-002"]


def test_draft_requirement_is_not_counted_as_active(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001"), requirement("DEMO-GATE-002", status="draft")])
    write_doc(workspace, document())

    row = report(workspace)["modules"][0]

    assert row["activeRequirements"] == 1 and row["uncoveredRequirements"] == []
    assert row["state"] == "ok", row["issues"]


# --- PD8 -------------------------------------------------------------------

@pytest.mark.parametrize("word", ["尽量", "友好", "合理", "等等", "若干", "尽快", "TODO", "待补"])
def test_banned_words_and_placeholders_report_pd8(workspace, word):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document(sections=with_section("核心概念与术语", f"网关：{word}校验 token 的入口服务。")))

    row = report(workspace)["modules"][0]

    assert row["state"] == "invalid"
    assert any(issue["code"] == "PD8" and issue["level"] == "error" for issue in row["issues"])


# --- PD11 ------------------------------------------------------------------

STAGE_WORDS = ("需求阶段", "需求分析", "需求评审", "评审中", "待评审", "待排期", "排期",
               "里程碑", "候选方案", "取舍", "事实来源", "需求台账", "进度", "覆盖率", "八段")


@pytest.mark.parametrize("word", STAGE_WORDS)
def test_requirement_stage_content_reports_pd11(workspace, word):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document(sections=with_section("核心概念与术语", f"网关：本期{word}已确认的入口服务。")))

    row = report(workspace)["modules"][0]

    assert row["state"] == "invalid"
    messages = [issue["message"] for issue in errors(row) if issue["code"] == "PD11"]
    assert messages == [f"正文出现需求阶段内容：{word}（第 {_line_of(word)} 行）"]


def _line_of(word: str) -> int:
    """正文里出现 ``word`` 的文件行号（PD11 报的是文件行号，不是正文相对行号）。"""
    text = document(sections=with_section("核心概念与术语", f"网关：本期{word}已确认的入口服务。"))
    return next(index for index, line in enumerate(text.splitlines(), start=1) if word in line)


def test_pd11_reports_file_line_number_with_frontmatter_offset(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    text = document(sections=with_section("业务流程", "里程碑：本季度完成网关改造。"))
    write_doc(workspace, text)

    message = next(issue["message"] for issue in errors(report(workspace)["modules"][0]) if issue["code"] == "PD11")

    expected = next(index for index, line in enumerate(text.splitlines(), start=1) if "里程碑" in line)
    assert expected > 10  # 前面有 frontmatter，行号必须按文件算
    assert message.endswith(f"（第 {expected} 行）")
    assert expected in {index for index, line in enumerate(text.splitlines(), start=1) if "里程碑" in line}


def test_pd11_exempts_the_last_chapter(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document(sections=with_section(
        "待确认问题与变更记录",
        "| 编号 | 待确认问题 | 负责人 |\n| --- | --- | --- |\n| Q-01 | 是否需要排期到下一里程碑 | 产品 |\n\n"
        "| 日期 | 需求 ID | 摘要 | 版本 |\n| --- | --- | --- | --- |\n"
        "| 2026-11-01 | DEMO-GATE-001 | 首版，需求台账已归档 | v0.1 |")))

    row = report(workspace)["modules"][0]

    assert [issue["code"] for issue in row["issues"]] == [] and row["state"] == "ok", row["issues"]


def test_pd11_scans_tables_and_state_machines(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document(sections=with_section(
        "业务流程", "| 状态 | 触发 | 下一步 |\n| --- | --- | --- |\n| 未认证 | 无 token | 进度 50% 时返回 401 |")))

    messages = [issue["message"] for issue in errors(report(workspace)["modules"][0]) if issue["code"] == "PD11"]

    assert len(messages) == 1 and "进度" in messages[0]


def test_pd11_allows_priority_and_plan_wording(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document(sections=with_section(
        "页面与交互", "页面按优先级展示告警；执行计划由调用方传入。\n"
                      "空态、加载态、失败态与无权限态均有明确提示。")))

    row = report(workspace)["modules"][0]

    assert [issue["code"] for issue in row["issues"]] == [] and row["state"] == "ok", row["issues"]


def test_pd11_reports_overlapping_word_once(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document(sections=with_section("核心概念与术语", "网关：待排期的入口服务。")))

    messages = [issue["message"] for issue in errors(report(workspace)["modules"][0]) if issue["code"] == "PD11"]

    assert len(messages) == 1 and "待排期" in messages[0]


def test_pd11_turns_a_draft_document_invalid(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document(status="draft", sections=with_section("背景与问题", "需求分析阶段发现网关未校验签名。")))

    row = report(workspace)["modules"][0]

    assert row["state"] == "invalid" and any(issue["code"] == "PD11" for issue in errors(row))


# --- PD12 ------------------------------------------------------------------

def write_requirement_doc(workspace: Path, text: str, name: str = "README.md") -> Path:
    """Write a sibling requirement doc in the module directory (PD12 追溯来源之一）。"""
    path = Path(workspace) / "project/demo" / MODULE_DIR / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return path


def source_cell(cell: str) -> tuple[tuple[str, str], ...]:
    """Replace chapter 6's table with one whose 来源需求 cell is ``cell``."""
    return with_section(
        "功能范围",
        "| 编号 | 功能 | 说明 | 来源需求 |\n| --- | --- | --- | --- |\n"
        f"| F-01 | 未认证访问返回 401 | 入口校验 | {cell} |")


def pd12(row: dict) -> list[str]:
    return [issue["message"] for issue in row["issues"] if issue["code"] == "PD12"]


def test_source_requirement_traceable_through_ledger_and_requirement_doc(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_requirement_doc(workspace, "# 网关需求正文\n\n| 编号 | 需求 |\n| --- | --- |\n| M4-F2 | 单键识别 |\n")
    write_doc(workspace, document(sections=source_cell("`DEMO-GATE-001`、M4-F2")))

    row = report(workspace)["modules"][0]

    assert pd12(row) == [] and row["issues"] == [] and row["state"] == "ok"


def test_fabricated_source_requirement_reports_pd12(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document(sections=source_cell("DEMO-GATE-999")))

    row = report(workspace)["modules"][0]
    messages = pd12(row)

    assert len(messages) == 1
    assert messages[0].startswith("来源需求无法追溯：DEMO-GATE-999（第 6 章第 ")
    assert messages[0].endswith(" 行）")
    assert codes(row) == ["PD12"] and errors(row) == []
    assert row["state"] == "stale"


@pytest.mark.parametrize("cell", ["—", "-", "无"])
def test_source_requirement_placeholders_pass_pd12(workspace, cell):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document(sections=source_cell(cell)))

    row = report(workspace)["modules"][0]

    assert pd12(row) == [] and row["issues"] == []


def test_empty_source_requirement_cell_reports_pd12(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document(sections=source_cell("")))

    messages = pd12(report(workspace)["modules"][0])

    assert len(messages) == 1 and messages[0].startswith("来源需求无法追溯：（空）（第 6 章第 ")


def test_table_without_source_column_is_not_checked(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    sections = with_section(
        "功能范围",
        "| 编号 | 功能 | 说明 |\n| --- | --- | --- |\n| F-01 | 未认证访问返回 401 | 入口校验 |")
    write_doc(workspace, document(sections=sections))

    row = report(workspace)["modules"][0]

    assert pd12(row) == [] and row["issues"] == []


def test_each_untraceable_source_requirement_is_reported(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document(sections=source_cell("NOPE-1、NOPE-2 / DEMO-GATE-001")))

    messages = pd12(report(workspace)["modules"][0])

    assert len(messages) == 2
    assert messages[0].startswith("来源需求无法追溯：NOPE-1（第 6 章第 ")
    assert messages[1].startswith("来源需求无法追溯：NOPE-2（第 6 章第 ")


def test_audit_surfaces_pd12_as_a_warning(workspace):
    from workbench.status import product_docs_section

    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document(sections=source_cell("DEMO-GATE-999")))

    section = product_docs_section(Path(workspace) / "project/demo")
    messages = [issue["message"] for issue in section["issues"] if issue["level"] == "warning"]

    assert section["summary"]["stale"] == 1
    assert any("来源需求无法追溯：DEMO-GATE-999" in message for message in messages)


# --- PD13 / PD14 / PD15 ----------------------------------------------------

def exclusion_block(*rows: str) -> str:
    """第 6 章：本期包含一张表 + 「本期不包含」之后另一张表（三列，无来源需求列）。"""
    return (
        "| 编号 | 功能 | 说明 | 来源需求 |\n| --- | --- | --- | --- |\n"
        "| F-01 | 未认证访问返回 401 | 入口校验 | DEMO-GATE-001 |\n\n"
        "**本期不包含**\n\n"
        "| 编号 | 不包含项 | 说明 |\n| --- | --- | --- |\n" + "\n".join(rows))


def rule_table(condition: str, identity: str = "BR-01") -> str:
    return (
        "| 编号 | 规则 | 判定条件 | 例外 | 来源需求 |\n| --- | --- | --- | --- | --- |\n"
        f"| {identity} | 无 token 即拒绝 | {condition} | 无 | DEMO-GATE-001 |")


def pd_issues(row: dict, code: str) -> list[str]:
    return [issue["message"] for issue in row["issues"] if issue["code"] == code]


def test_pd13_all_four_states_present(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document())

    row = report(workspace)["modules"][0]

    assert pd_issues(row, "PD13") == [] and row["state"] == "ok"


def test_pd13_missing_permission_state_is_reported(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document(sections=with_section(
        "页面与交互", "空态、加载态与失败态均有提示。")))

    row = report(workspace)["modules"][0]

    assert pd_issues(row, "PD13") == [
        "第 9 章未写「权限」状态（四态缺一不可，写「无此态」也要写出该状态）"]
    assert row["state"] == "stale"


def test_pd14_reason_long_enough_passes(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document(sections=with_section(
        "功能范围", exclusion_block("| F-40 | 外部令牌分发 | 本期不做：外部来源无法校验 |"))))

    row = report(workspace)["modules"][0]

    assert pd_issues(row, "PD14") == [] and row["state"] == "ok"


def test_pd14_short_reason_is_reported(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document(sections=with_section(
        "功能范围", exclusion_block("| F-41 | 外部令牌分发 | 本期不做 |"))))

    row = report(workspace)["modules"][0]

    assert pd_issues(row, "PD14") == ["不包含项未写排除理由：F-41（说明 4 字，少于 12 字）"]
    assert row["state"] == "stale"


def test_pd14_skips_header_and_separator_rows(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document(sections=with_section(
        "功能范围", exclusion_block(
            "| F-42 | 外部令牌分发 | 本期不做：外部来源无法校验 |",
            "| F-43 | 令牌轮换 | 本期不做 |"))))

    row = report(workspace)["modules"][0]

    # 表头与 `| --- |` 分隔行被跳过：只报真正缺理由的那一行
    assert pd_issues(row, "PD14") == ["不包含项未写排除理由：F-43（说明 4 字，少于 12 字）"]


def test_pd15_ears_wording_passes(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document(sections=with_section(
        "业务规则", rule_table("当请求缺少 token 时，则系统返回 401"))))

    row = report(workspace)["modules"][0]

    assert pd_issues(row, "PD15") == [] and row["state"] == "ok"


def test_pd15_missing_then_is_reported(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document(sections=with_section(
        "业务规则", rule_table("当请求缺少 token 时返回 401"))))

    row = report(workspace)["modules"][0]

    assert pd_issues(row, "PD15") == ["判定条件不是「当…则…」：BR-01（缺「则」）"]
    assert row["state"] == "stale"


def test_pd15_missing_trigger_is_reported(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document(sections=with_section(
        "业务规则", rule_table("校验失败则返回 401"))))

    row = report(workspace)["modules"][0]

    assert pd_issues(row, "PD15") == ["判定条件不是「当…则…」：BR-01（缺「当|若」）"]


def test_pd15_missing_both_halves_is_reported(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document(sections=with_section("业务规则", rule_table(""))))

    row = report(workspace)["modules"][0]

    assert pd_issues(row, "PD15") == ["判定条件不是「当…则…」：BR-01（缺「则」/缺「当|若」）"]


# --- PD9 / PD10 ------------------------------------------------------------

@pytest.mark.parametrize("status", ["draft", "reviewing"])
def test_clean_unconfirmed_document_is_draft(workspace, status):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document(status=status))

    row = report(workspace)["modules"][0]

    assert row["state"] == "draft" and row["issues"] == [] and row["status"] == status


def test_draft_status_wins_over_staleness(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001"), requirement("DEMO-GATE-002")])
    write_doc(workspace, document(status="draft"))

    row = report(workspace)["modules"][0]

    assert row["state"] == "draft" and row["uncoveredRequirements"] == ["DEMO-GATE-002"]


def test_error_issue_wins_over_draft_status(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document(status="draft", sections=without_section("业务流程")))

    row = report(workspace)["modules"][0]

    assert row["state"] == "invalid"


# --- 投影形状 / 容错 -------------------------------------------------------

def test_projection_shape_matches_the_spec(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document())

    data = report(workspace)
    row = data["modules"][0]

    assert set(data) == {"available", "errors", "warnings", "modules", "summary"}
    assert set(row) == {"moduleId", "name", "readmePath", "docPath", "exists", "state", "status", "docId",
                        "version", "updated", "activeRequirements", "coveredRequirements", "missingSections",
                        "uncoveredRequirements", "unknownRequirements", "issues"}
    assert set(data["summary"]) == {"modules", "ok", "draft", "stale", "missing", "invalid"}
    assert data["summary"]["modules"] == len(data["modules"])
    counts = sum(data["summary"][key] for key in ("ok", "draft", "stale", "missing", "invalid"))
    assert counts == len(data["modules"])


def test_issue_projection_carries_level_code_message(workspace):
    configure(workspace, [module()], [])

    row = report(workspace)["modules"][0]

    assert set(row["issues"][0]) == {"level", "code", "message"}
    assert row["issues"][0]["level"] in {"error", "warning"}


def test_missing_ledger_degrades_to_errors(workspace):
    project = Path(workspace) / "project/demo"
    (project / "docs/requirements.yaml").unlink()

    data = report(workspace)

    assert data["available"] is False and data["errors"] and data["modules"] == []
    assert data["summary"] == {"modules": 0, "ok": 0, "draft": 0, "stale": 0, "missing": 0, "invalid": 0}


def test_broken_ledger_degrades_to_errors(workspace):
    (Path(workspace) / "project/demo/docs/requirements.yaml").write_text("modules: [unclosed\n", encoding="utf-8")

    data = report(workspace)

    assert data["available"] is False and data["errors"]


def test_module_path_escape_never_raises(workspace):
    configure(workspace, [module(docs="../../etc")], [requirement("DEMO-GATE-001")])

    data = report(workspace)
    row = data["modules"][0]

    assert data["available"] is True
    assert row["state"] == "invalid"
    assert any(issue["level"] == "error" for issue in row["issues"])


def test_summary_counts_states_across_modules(workspace):
    configure(workspace, [module(), module("鉴权", "docs/功能模块/02-鉴权"), module("审计", "docs/功能模块/03-审计")],
              [requirement("DEMO-GATE-001")])
    write_doc(workspace, document())
    write_doc(workspace, document(sections=without_section("业务流程")), directory="docs/功能模块/02-鉴权")

    data = report(workspace)

    assert [row["state"] for row in data["modules"]] == ["ok", "invalid", "missing"]
    assert data["summary"] == {"modules": 3, "ok": 1, "draft": 0, "stale": 0, "missing": 1, "invalid": 1}


def test_product_docs_appear_in_asset_snapshot(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document())

    view = asset_view(context(workspace))

    assert view["productDocs"]["available"] is True
    assert view["productDocs"]["modules"][0]["moduleId"] == MODULE_ID
    assert view["productDocs"]["modules"][0]["state"] == "ok"
    assert view["productDocs"]["summary"]["ok"] == 1
    assert "productDocs" not in view["summary"]  # 只加顶层键，不改既有 summary 契约


def test_asset_snapshot_survives_a_broken_document_check(workspace, monkeypatch):
    """productDocs 判定异常时资产快照整体仍然可用（降级为 available=false）。"""
    from dev_workbench import product_docs

    def boom(*_args, **_kwargs):
        raise RuntimeError("product docs 判定崩溃")

    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document())
    monkeypatch.setattr(product_docs, "product_doc_report", boom)
    monkeypatch.setattr("dev_workbench.assets.product_doc_report", boom, raising=False)

    view = asset_view(context(workspace))

    assert view["productDocs"]["available"] is False
    assert view["productDocs"]["errors"]
    assert view["summary"]  # 资产快照整体仍可读


# --- CLI / lint 脚本 -------------------------------------------------------

def subprocess_env() -> dict[str, str]:
    env = dict(os.environ)
    env["PYTHONPATH"] = os.pathsep.join([str(RUNTIME), str(RUNTIME / "core"), str(Path(__file__).parent)])
    env["PYTHONIOENCODING"] = "utf-8"
    return env


def product_docs_cli(workspace: Path, *arguments: str) -> tuple[int, dict, str]:
    completed = subprocess.run(
        [sys.executable, str(CLI), "product-docs", "--workspace", str(workspace),
         "--project", "demo", "--json", *arguments],
        capture_output=True, text=True, encoding="utf-8", check=False, env=subprocess_env())
    return completed.returncode, json.loads(completed.stdout), completed.stderr


def test_review_confirmation_cli_roundtrip(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    doc = write_doc(workspace, document())
    (doc.parent / "README.md").write_text("需求正文", encoding="utf-8")

    def invoke(operation, payload):
        return subprocess.run(
            [sys.executable, str(CLI), operation, "--workspace", str(workspace), "--project", "demo", "--input"],
            input=json.dumps(payload, ensure_ascii=False), capture_output=True, text=True,
            encoding="utf-8", check=False, env=subprocess_env())

    identity = {"requirementId": "DEMO-GATE-001"}
    initial = invoke("review-snapshot", identity)
    assert initial.returncode == 0, initial.stderr
    snapshot = json.loads(initial.stdout)
    assert json.loads(snapshot["requirementJson"])["requirement_id"] == identity["requirementId"]
    payload = {**identity, "confirmedBy": "reviewer", "fingerprints": snapshot["fingerprints"],
               "productDocumentPath": snapshot["productDocumentPath"]}
    saved = invoke("confirm-product-document", payload)
    assert saved.returncode == 0, saved.stderr
    assert json.loads(saved.stdout)["confirmed"] is True
    doc.write_text(document() + "\nchanged", encoding="utf-8")
    status = invoke("review-status", identity)
    assert status.returncode == 0, status.stderr
    assert json.loads(status.stdout)["confirmed"] is False
    stale = invoke("confirm-product-document", payload)
    assert stale.returncode != 0
    assert "changed" in stale.stderr


def test_cli_exits_one_on_error_and_zero_otherwise(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])

    code, payload, _ = product_docs_cli(workspace)
    # 缺产品文档已从 warning 升为 error：没写文档的模块直接判失败。
    assert code == 1 and payload["modules"][0]["state"] == "missing"
    assert payload["summary"]["missing"] == 1

    write_doc(workspace, document(sections=without_section("业务流程")))
    code, payload, _ = product_docs_cli(workspace)
    assert code == 1 and payload["modules"][0]["state"] == "invalid"

    write_doc(workspace, document())
    code, payload, _ = product_docs_cli(workspace)
    assert code == 0 and payload["modules"][0]["state"] == "ok"
    assert payload["modules"][0]["docPath"] == "docs/功能模块/网关/产品文档.md"


def test_cli_json_is_the_projection_and_text_mode_is_human_readable(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document())

    code, payload, _ = product_docs_cli(workspace)
    assert code == 0 and "text" not in payload
    assert set(payload) == {"available", "errors", "warnings", "modules", "summary"}

    completed = subprocess.run(
        [sys.executable, str(CLI), "product-docs", "--workspace", str(workspace), "--project", "demo"],
        capture_output=True, text=True, encoding="utf-8", check=False, env=subprocess_env())
    assert completed.returncode == 0
    assert MODULE_ID in json.loads(completed.stdout)["text"]


def run_lint(workspace: Path, *arguments: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, str(LINT), "--workspace", str(workspace), "--project", "demo", *arguments],
        capture_output=True, text=True, encoding="utf-8", check=False, env=subprocess_env())


def test_lint_script_exit_codes(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])
    write_doc(workspace, document())  # 缺文档现在是 FAIL，干净基线必须先写文档

    clean = run_lint(workspace)
    assert clean.returncode == 0, clean.stdout + clean.stderr
    assert "modules=1" in clean.stdout

    write_doc(workspace, document(sections=without_section("业务流程")))
    broken = run_lint(workspace)
    assert broken.returncode == 1
    assert "PD3" in broken.stdout and "缺失第 5 章" in broken.stdout


def test_lint_script_fails_on_missing_document(workspace):
    configure(workspace, [module()], [requirement("DEMO-GATE-001")])

    result = run_lint(workspace)

    assert result.returncode == 1
    assert "FAIL" in result.stdout and "PD1" in result.stdout


def test_lint_script_rejects_unknown_project(workspace):
    completed = subprocess.run(
        [sys.executable, str(LINT), "--workspace", str(workspace), "--project", "不存在"],
        capture_output=True, text=True, encoding="utf-8", check=False, env=subprocess_env())

    assert completed.returncode == 2
    assert "lint-product-docs" in completed.stderr


def test_pd8_placeholder_matches_whole_words_not_stable_ids(workspace):
    """合法稳定 ID 里的 TODO 子串不是占位符；独立 TODO 仍然报错。"""
    configure(workspace, [module()], [requirement("TODO_CLI-REQ-001")])
    write_doc(workspace, document(sections=with_section(
        "核心概念与术语",
        "来源需求：TODO_CLI-REQ-001；这里的标识必须完整保留，不能被当成占位符。",
    )))
    row = report(workspace)["modules"][0]
    assert not any(issue["code"] == "PD8" for issue in row["issues"]), row["issues"]

    write_doc(workspace, document(sections=with_section("核心概念与术语", "网关：TODO 校验入口服务。")))
    row = report(workspace)["modules"][0]
    assert any(issue["code"] == "PD8" and "TODO" in issue["message"] for issue in row["issues"])


def test_scoped_product_document_creates_only_linked_draft(workspace):
    from workbench.requirement_versions import create_draft
    from dev_workbench import product_docs
    configure(workspace, [module(status="draft")], [])
    ctx = context(workspace)
    receipt = create_draft(ctx.project_dir, {
        "moduleId": MODULE_ID, "title": "Draft product",
        "priority": "P1", "risk": "low", "source": "test",
        "description": "Product behavior", "acceptanceCriteria": ["给定有效数据，当用户提交，则返回结果"],
        "expectedRevision": 0, "idempotencyKey": "product-doc-test",
    }, actor="test")
    rid, vid = receipt["requirementId"], receipt["requirementVersionId"]
    ledger = ctx.project_dir / "docs/requirements.yaml"
    original = ledger.read_bytes()
    text = body().replace("DEMO-GATE-001", rid)
    request = {"moduleId": MODULE_ID, "requirementId": rid, "requirementVersionId": vid,
               "expectedRevision": "missing", "body": text}
    result = product_docs.create_scoped_draft(ctx, request)
    target = ctx.project_dir / MODULE_DIR / product_docs.DOC_FILENAME
    assert result["docPath"] == target.relative_to(ctx.project_dir).as_posix()
    assert result["revision"] == __import__("hashlib").sha256(target.read_bytes()).hexdigest()
    metadata = yaml.safe_load(target.read_text(encoding="utf-8").split("---")[1])
    assert metadata["status"] == "draft"
    assert metadata["requirements"] == [rid]
    assert metadata["requirement_version_id"] == vid
    assert "reviewed_by" not in metadata
    assert ledger.read_bytes() == original
    row = product_doc_report(ctx)["modules"][0]
    assert row["state"] == "draft" and not errors(row)
    data = target.read_bytes()
    with pytest.raises(ValueError):
        product_docs.create_scoped_draft(ctx, {**request, "body": text + "\nchanged"})
    assert target.read_bytes() == data


def test_scoped_product_document_rejects_invalid_source_and_path(workspace):
    from workbench.requirement_versions import create_draft
    from dev_workbench import product_docs
    configure(workspace, [module(status="draft")], [])
    ctx = context(workspace)
    receipt = create_draft(ctx.project_dir, {
        "moduleId": MODULE_ID, "title": "Draft product",
        "priority": "P1", "risk": "low", "source": "test",
        "description": "Product behavior", "acceptanceCriteria": ["给定有效数据，当用户提交，则返回结果"],
        "expectedRevision": 0, "idempotencyKey": "product-doc-test",
    }, actor="test")
    rid, vid = receipt["requirementId"], receipt["requirementVersionId"]
    request = {"moduleId": MODULE_ID, "requirementId": rid, "requirementVersionId": vid,
               "expectedRevision": "missing", "body": body().replace("DEMO-GATE-001", rid)}
    for changes in ({"moduleId": "../outside"}, {"moduleId": "other"}, {"requirementVersionId": "RV-wrong"},
                    {"expectedRevision": "untrusted"}, {"body": "---\nstatus: active\n---\nBody"},
                    {"path": "../unrelated.md"}, {"status": "active"}, {"body": "Incomplete document"}):
        with pytest.raises(ValueError):
            product_docs.create_scoped_draft(ctx, {**request, **changes})
    assert not (ctx.project_dir / MODULE_DIR / product_docs.DOC_FILENAME).exists()
    wrong_scope = subprocess.run([sys.executable, str(CLI), "scoped-product-doc-draft",
                                  "--workspace", str(workspace), "--project", "demo", "--input", "--json"],
                                 input=json.dumps({**request, "expectedProjectRoot": str(workspace / "other")}),
                                 text=True, encoding="utf-8", capture_output=True)
    assert wrong_scope.returncode != 0
    assert not (ctx.project_dir / MODULE_DIR / product_docs.DOC_FILENAME).exists()
    later = create_draft(ctx.project_dir, {"requirementId": rid, "baseVersionId": vid,
                         "expectedRevision": 1, "idempotencyKey": "product-doc-new-version",
                         "changes": {"description": "Changed behavior"}}, actor="test")
    assert later["requirementVersionId"] != vid
    with pytest.raises(ValueError, match="not current"):
        product_docs.create_scoped_draft(ctx, request)
    assert not (ctx.project_dir / MODULE_DIR / product_docs.DOC_FILENAME).exists()


def test_scoped_requirement_indexes_project_exact_source_without_overwrite(workspace):
    from workbench.requirement_versions import create_draft, get_version
    from dev_workbench import product_docs, documents
    configure(workspace, [module(status="draft")], [])
    ctx = context(workspace)
    receipt = create_draft(ctx.project_dir, {
        "moduleId": MODULE_ID, "title": "Draft product",
        "priority": "P1", "risk": "low", "source": "test",
        "description": "Product behavior exact source", "acceptanceCriteria": [
            "\u7ed9\u5b9a\u6709\u6548\u6570\u636e\uff0c\u5f53\u7528\u6237\u63d0\u4ea4\uff0c\u5219\u8fd4\u56de\u7ed3\u679c"],
        "expectedRevision": 0, "idempotencyKey": "module-index-test",
    }, actor="test")
    rid, vid = receipt["requirementId"], receipt["requirementVersionId"]
    source = {"moduleId": MODULE_ID, "requirementId": rid, "requirementVersionId": vid,
              "expectedRevision": "missing"}
    product_docs.create_scoped_draft(ctx, {**source, "body": body().replace("DEMO-GATE-001", rid)})
    product = ctx.project_dir / MODULE_DIR / product_docs.DOC_FILENAME
    baseline_doc = product.read_bytes()
    ledger = ctx.project_dir / "docs/requirements.yaml"
    baseline_ledger = ledger.read_bytes()
    version = get_version(ctx.project_dir, rid, vid)

    for kind, relative in (("module-readme", f"{MODULE_DIR}/README.md"),
                           ("module-index", f"{product_docs.DEFAULT_DOCS_DIRECTORY}/README.md")):
        result = product_docs.create_scoped_index_draft(ctx, {**source, "kind": kind})
        target = ctx.project_dir / relative
        original = target.read_bytes()
        assert result["docPath"] == relative and result["status"] == "draft"
        assert yaml.safe_load(target.read_text(encoding="utf-8").split("---")[1])["status"] == "draft"
        assert documents.read_document(ctx, {"path": relative})["content"].strip() == target.read_text(encoding="utf-8").strip()
        assert rid in target.read_text(encoding="utf-8")
        with pytest.raises(ValueError):
            product_docs.create_scoped_index_draft(ctx, {**source, "kind": kind})
        assert target.read_bytes() == original

    text = (ctx.project_dir / MODULE_DIR / "README.md").read_text(encoding="utf-8")
    assert version["content"]["description"] in text
    for ac in version["content"]["acceptanceCriteria"]:
        assert ac["acId"] in text and ac["text"] in text
    assert product.read_bytes() == baseline_doc and ledger.read_bytes() == baseline_ledger


def test_scoped_requirement_index_rejects_missing_product_and_other_source(workspace):
    from workbench.requirement_versions import create_draft
    from dev_workbench import product_docs
    configure(workspace, [module(status="draft")], [])
    ctx = context(workspace)
    receipt = create_draft(ctx.project_dir, {
        "moduleId": MODULE_ID, "title": "Draft product", "priority": "P1", "risk": "low",
        "source": "test", "description": "Product behavior exact source", "acceptanceCriteria": [
            "\u7ed9\u5b9a\u6709\u6548\u6570\u636e\uff0c\u5f53\u7528\u6237\u63d0\u4ea4\uff0c\u5219\u8fd4\u56de\u7ed3\u679c"],
        "expectedRevision": 0, "idempotencyKey": "module-index-negative",
    }, actor="test")
    request = {"moduleId": MODULE_ID, "requirementId": receipt["requirementId"],
               "requirementVersionId": receipt["requirementVersionId"], "expectedRevision": "missing", "kind": "module-readme"}
    with pytest.raises(ValueError):
        product_docs.create_scoped_index_draft(ctx, request)
    product_docs.create_scoped_draft(ctx, {key: value for key, value in request.items() if key != "kind"}
                                     | {"body": body().replace("DEMO-GATE-001", receipt["requirementId"])})
    for bad in ({"moduleId": "../outside"}, {"moduleId": "other"}, {"kind": "anything"},
                {"path": "private.md"}, {"status": "active"}, {"requirementVersionId": "RV-foreign"}):
        with pytest.raises(ValueError):
            product_docs.create_scoped_index_draft(ctx, {**request, **bad})
    assert not (ctx.project_dir / MODULE_DIR / "README.md").exists()


def test_scoped_functional_drafts_append_exact_ac_without_review(workspace, monkeypatch):
    import csv
    from workbench.requirement_versions import create_draft, get_version
    from dev_workbench import product_docs, overview
    configure(workspace, [module(status="draft")], [])
    ctx = context(workspace)
    receipt = create_draft(ctx.project_dir, {
        "moduleId": MODULE_ID, "title": "Draft product",
        "priority": "P1", "risk": "low", "source": "test", "description": "Product behavior exact source",
        "acceptanceCriteria": ["\u7ed9\u5b9a\u6709\u6548\u6570\u636e\uff0c\u5f53\u7528\u6237\u63d0\u4ea4\uff0c\u5219\u8fd4\u56de\u7ed3\u679c"],
        "expectedRevision": 0, "idempotencyKey": "functional-draft-test"
    }, actor="test")
    rid, vid = receipt["requirementId"], receipt["requirementVersionId"]
    source = {"moduleId": MODULE_ID, "requirementId": rid, "requirementVersionId": vid}
    product_docs.create_scoped_draft(ctx, {**source, "expectedRevision": "missing", "body": body().replace("DEMO-GATE-001", rid)})
    for kind in ("module-readme", "module-index"):
        product_docs.create_scoped_index_draft(ctx, {**source, "expectedRevision": "missing", "kind": kind})
    ctx.manifest["assets"]["designs"] = "docs/functional.csv"
    target = ctx.project_dir / "docs/functional.csv"
    header = "case_id,title,module,priority,suite,preconditions,steps,expected,requirement_ids,automation_case_ids,review_status"
    legacy = ["demo_todo_existing_01", "Existing case", MODULE_ID, "P1", "functional", "old pre", "old steps", "old expected", rid, "", "approved"]
    with target.open("w",encoding="utf-8",newline="") as stream:
        writer=csv.writer(stream,lineterminator="\r\n")
        writer.writerow(header.split(","))
        writer.writerow(legacy)
    before = target.read_bytes()
    version = get_version(ctx.project_dir,rid,vid)
    ac = version["content"]["acceptanceCriteria"][0]["acId"]
    read = overview.scoped_functional_case_draft(ctx, {**source, "action":"read"})
    assert read["revision"] == __import__("hashlib").sha256(before).hexdigest()
    case = {"caseId":"demo_todo_submit_01","title":"Submit valid data","priority":"P1","suite":"functional",
            "preconditions":"Valid data","steps":"1. Submit data","expected":"Result returned",
            "acceptanceCriteriaIds":[ac]}
    request = {**source,"action":"write","expectedRevision":read["revision"],"cases":[case]}
    from dev_workbench import automation
    with monkeypatch.context() as patch:
        patch.setattr(automation, "automation_view", lambda _: {"apiCases":[{"caseId":case["caseId"]}],"scenarios":[],"errors":[]})
        with pytest.raises(ValueError,match="duplicate"):
            overview.scoped_functional_case_draft(ctx,request)
    assert target.read_bytes()==before
    draft = overview.scoped_functional_case_draft(ctx,request)
    assert draft["caseIds"] == [case["caseId"]] and draft["acceptanceCriteriaIds"] == [ac]
    rows = list(csv.DictReader(target.open(encoding="utf-8",newline="")))
    assert [rows[0][key] for key in header.split(",")] == legacy
    assert rows[1]["requirement_ids"] == rid and rows[1]["acceptance_criteria"] == ac
    assert rows[1]["review_status"] not in ("approved","yes","true") and rows[1]["automation_case_ids"] == ""
    after = target.read_bytes()
    for bad in ({**request}, {**request,"expectedRevision":draft["revision"],"cases":[case]},
                {**request,"expectedRevision":draft["revision"],"cases":[{**case,"caseId":"demo_todo_wrong_02","acceptanceCriteriaIds":["FOREIGN-AC-001"]}]},
                {**request,"expectedRevision":draft["revision"],"cases":[{**case,"caseId":"demo_todo_wrong_02","reviewed":True}]}):
        with pytest.raises(ValueError):
            overview.scoped_functional_case_draft(ctx,bad)
        assert target.read_bytes()==after
    view = asset_view(ctx)
    actual = next(row for row in view["functionalCases"] if row["caseId"]==case["caseId"])
    assert actual["acceptanceCriteriaIds"] == [ac] and actual["reviewed"] is False
    assert actual["requirementVersionId"] == vid and actual["requirementContentHash"] == version["contentHash"]
    req_row = next(row for row in view["requirements"] if row["id"] == rid)
    criterion=next(item for item in req_row["acceptanceCriteria"] if item["id"]==ac)
    assert case["caseId"] in criterion["functionalCaseIds"]
    assert case["caseId"] not in criterion["caseIds"]
