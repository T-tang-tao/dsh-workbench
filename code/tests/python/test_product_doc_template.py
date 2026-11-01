"""产品文档模板与 Skill 的骨架回归：12 章标题按序、frontmatter、表格列名。

章节清单来自 `dev_workbench.product_docs.REQUIRED_SECTIONS`（与审计、CLI、页面投影同一份
判定）；该模块尚未落地时，只有章节顺序相关断言会 skip，模板与 Skill 的结构断言照常执行。
"""
from __future__ import annotations

from pathlib import Path
import re

import pytest
import yaml

PACKAGE = Path(__file__).resolve().parents[2] / "packages" / "dev-workbench"
TEMPLATE = PACKAGE / "templates" / "docs" / "product-document.md"
SKILL = PACKAGE / "skills" / "product-doc-writing" / "SKILL.md"


def required_sections() -> tuple[str, ...]:
    """12 章标题清单；product_docs.py 未就绪或还没有该常量时 skip 并说明原因。"""
    product_docs = pytest.importorskip(
        "dev_workbench.product_docs",
        reason="product_docs.py 尚未落地（由另一位队友实现 REQUIRED_SECTIONS），章节顺序校验等它就绪后自动生效",
    )
    sections = tuple(getattr(product_docs, "REQUIRED_SECTIONS", ()) or ())
    if not sections:
        pytest.skip("dev_workbench.product_docs 尚未提供 REQUIRED_SECTIONS（实现中）")
    return sections


def frontmatter(path: Path) -> dict:
    text = path.read_text(encoding="utf-8")
    match = re.match(r"^---\r?\n([\s\S]*?)\r?\n---", text)
    assert match, f"{path.name} 缺少 frontmatter"
    return yaml.safe_load(match.group(1)) or {}


def level_two_headings(path: Path) -> list[str]:
    """二级标题去序号后的文字清单（规格允许 `## 8. 信息与权限`，机检比对忽略 `N. ` 前缀）。"""
    text = path.read_text(encoding="utf-8")
    headings = [match.group(1).strip() for match in re.finditer(r"^##\s+(.+?)\s*$", text, re.MULTILINE)]
    return [re.sub(r"^\d+\.\s*", "", heading) for heading in headings]


def numbered_level_two_headings(path: Path) -> list[str]:
    """保留序号的二级标题，用于断言模板把序号写成 `## <位置>. <标题>`。"""
    text = path.read_text(encoding="utf-8")
    return [match.group(1).strip() for match in re.finditer(r"^##\s+(.+?)\s*$", text, re.MULTILINE)]


def test_template_frontmatter_marks_it_a_template() -> None:
    data = frontmatter(TEMPLATE)
    assert data.get("title") == "产品文档模板"
    assert data.get("type") == "template"
    assert data.get("status") == "template"


def test_template_sections_match_spec_order() -> None:
    sections = required_sections()
    assert len(sections) == 12, f"规格要求 12 章，product_docs 给出 {len(sections)}"
    assert level_two_headings(TEMPLATE) == list(sections)
    for position, heading in enumerate(numbered_level_two_headings(TEMPLATE), start=1):
        assert heading.startswith(f"{position}. "), f"第 {position} 章标题必须写成「{position}. <标题>」，实际是「{heading}」"


def test_template_has_no_extra_level_two_section() -> None:
    assert len(level_two_headings(TEMPLATE)) == 12, "模板只能有 12 个二级章节，不得新增第 13 章"


def test_template_carries_the_product_document_frontmatter_skeleton() -> None:
    text = TEMPLATE.read_text(encoding="utf-8")
    for fragment in ("type: product-document", "doc_id: PD-", "module_id:", "version:", "updated:", "owner:", "requirements:"):
        assert fragment in text, f"模板 frontmatter 骨架缺少 {fragment}"


def test_template_chapters_carry_table_skeletons() -> None:
    text = TEMPLATE.read_text(encoding="utf-8")
    for header in (
        "| 角色 | 职责 | 进入方式 |",
        "| 状态 | 触发 | 流转到 | 终态 |",
        "| 编号 | 功能 | 说明 | 来源需求 |",
        "| 编号 | 规则 | 判定条件 | 例外 | 来源需求 |",
        "| 编号 | 角色 | 对象 | 操作 | 允许 / 拒绝 |",
        "| 编号 | 对象 | 归属规则 | 可见范围 | 脱敏字段 |",
        "| 编号 | 场景 | 期望行为 | 错误码 / 提示 | 是否审计 |",
        "| 页面 | 空 | 加载 | 失败 | 无权限 |",
        "| 日期 | 需求 ID | 摘要 | 版本 |",
    ):
        assert header in text, f"模板缺少表格骨架：{header}"
    for identity in ("| F-01 |", "| BR-01 |", "| PERM-01 |", "| Q-01 |"):
        assert identity in text, f"模板缺少条目骨架行：{identity}"


def test_skill_frontmatter_and_structure() -> None:
    data = frontmatter(SKILL)
    assert data.get("name") == "product-doc-writing"
    assert data.get("title") == "产品文档写作"
    description = str(data.get("description") or "")
    assert description, "SKILL.md 的 description 不能为空"
    assert "产品文档" in description
    text = SKILL.read_text(encoding="utf-8")
    for index in range(9):
        assert re.search(rf"^## {index}\. ", text, re.MULTILINE), f"SKILL.md 缺少 §{index} 小节"
