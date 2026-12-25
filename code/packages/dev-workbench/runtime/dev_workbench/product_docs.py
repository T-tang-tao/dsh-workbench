"""产品文档机检（PD1..PD15）。

规格唯一真相源：``code/docs/modules/workbench.md`` 的「产品文档规范与 Agent 写作
闭环（2026-11-01）」。每个模块在 ``<模块 docs 目录>/产品文档.md`` 维护一份当前
状态文档（README 承载历史），本模块是 PD1..PD15 的唯一实现：审计
（``workbench/status.py``）、CLI（``cli.py product-docs``）、页面投影
（``assets.productDocs``）与 ``tools/lint-product-docs.py`` 都读这里的投影。

三条易错口径（规格 §固定骨架 / §机检口径）：

* PD3 章节标题写作 ``## <序号>. <标题>``：比对前先去掉 ``N. `` 前缀；缺序号接受，
  序号与该章位置不一致要报。
* PD4 第 8 章必须有 A 角色 × 对象 × 操作、B 数据范围、C 越权与失败行为三块，
  按加粗小标题（``**A. ...**``）分块，每块至少一行 ``PERM-xx`` 表格数据行；
  只写一张表同样报 PD4。
* PD5 只统计**定义处**（表格首列单元格、加粗小标题开头的条目 ID）的重复与格式，
  正文引用与变更记录里的引用不算重复。
* PD11 产品文档只写当前成立的产品定义：第 12 章以前的正文出现需求阶段内容词
  （需求分析、方案取舍、排期、进度、台账统计…）即报错，第 12 章（待确认问题与
  变更流水）豁免——它天然要引用需求与版本。
* PD12 每条功能、规则都要指回来处：带「来源需求」列的表格里，来源需求单元格为空
  或编号既不在台账需求 ID 里、也不在本模块同目录的需求档（``产品文档.md`` 以外的
  markdown）里出现过即报 warning；允许占位 ``—`` / ``-`` / ``无``。它只判「能不能
  追溯」，不判该编号是否仍 active（那是 PD6）。
* PD13 / PD14 / PD15 把三条写作要求变成结构机检，都只判结构、不判语义：第 9 章正文
  必须出现 加载 / 空 / 失败 / 权限 四个状态词；第 6 章「本期不包含」块里的 ``F-xx``
  行说明列少于 12 个字算没写排除理由；第 7 章 ``BR-xx`` 行的判定条件列必须同时含
  「当」或「若」与「则」（EARS 句式）。三条都是 warning，缺的那一章本身由 PD3 报，
  这里不重复报（无正文可判）。

只读判定：不写任何文件；越界路径（``security.paths.ensure_within``）与符号链接
一律拒绝；单篇文档最多读 512 KiB（PD12 读同目录需求档时同样截断，读失败就跳过该
文件，不影响其它判定）。
"""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Mapping
from datetime import date, datetime
from pathlib import Path
from typing import Any

import yaml

from security.paths import ensure_within
from workbench.catalog import _catalog_requirements_path
from workbench.io import load_data
from workbench.ledger_io import check_ledger_header

REQUIRED_SECTIONS: tuple[str, ...] = (
    "背景与问题",
    "产品目标与非目标",
    "用户与使用场景",
    "核心概念与术语",
    "业务流程",
    "功能范围",
    "业务规则",
    "信息与权限",
    "页面与交互",
    "指标与口径",
    "依赖、限制与风险",
    "待确认问题与变更记录",
)

#: 第 8 章三张表的加粗小标题字母与可读名称（PD4）。
PERMISSION_BLOCKS: tuple[tuple[str, str], ...] = (
    ("A", "角色 × 对象 × 操作（允许 / 拒绝）"),
    ("B", "数据范围"),
    ("C", "越权与失败行为"),
)

DOC_FILENAME = "产品文档.md"
README_FILENAME = "README.md"
DEFAULT_DOCS_DIRECTORY = "docs/功能模块"
MAX_DOC_BYTES = 512 * 1024
DOC_TYPE = "product-document"
DOC_STATUSES: tuple[str, ...] = ("draft", "reviewing", "active", "deprecated")
REQUIRED_FRONTMATTER: tuple[str, ...] = ("title", "doc_id", "module_id", "status", "version", "updated", "requirements")
#: 合法条目 ID：F-01 / BR-001 / PERM-02 / Q-03。
ENTRY_ID = re.compile(r"^(?:F|BR|PERM|Q)-\d{2,3}$")
#: 看起来像条目 ID 但格式不合法的定义单元格（F-1 / BR-0012 / Q-xx）。
LOOSE_ENTRY_ID = re.compile(r"^(?:F|BR|PERM|Q)-\S*$")
#: 第 8 章表格数据行里必须出现的权限条目 ID。
PERM_ROW = re.compile(r"\bPERM-\d{2,3}\b")
BANNED_WORDS: tuple[str, ...] = ("友好", "合理", "尽量", "等等", "若干", "尽快")
#: 占位判定按整词：TODO 作为独立词才算，合法稳定 ID（如 TODO_CLI-REQ-001）里的子串不算。
PLACEHOLDER_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("TODO", re.compile(r"(?<![A-Za-z0-9_])TODO(?![A-Za-z0-9_])")),
    ("待补", re.compile(r"待补(?!充)")),
)
#: PD11：第 12 章以前的正文不得出现需求阶段的分析与台账统计（「优先级」不在词表里，
#: 页面功能描述里合法；「计划」也不在——它是产品行为描述的一部分）。
REQUIREMENT_STAGE_WORDS: tuple[str, ...] = (
    "需求阶段", "需求分析", "需求评审", "评审中", "待评审", "待排期", "排期",
    "里程碑", "候选方案", "取舍", "事实来源", "需求台账", "进度", "覆盖率", "八段",
)
#: PD12：带这个列头的表格（第 6 章功能范围与不包含项、第 7 章业务规则）逐行要求
#: 来源需求可追溯；第 8 章三张权限表当前不带该列，实现上自然跳过。
SOURCE_COLUMN = "来源需求"
#: 允许的占位：表示该条目暂无对应需求，需在第 12 章 Q 行说明什么时候补。
SOURCE_PLACEHOLDERS: tuple[str, ...] = ("—", "–", "-", "无")
#: 多编号分隔符（规格允许 `、` `,` `/` 与空格）。
SOURCE_SEPARATOR = re.compile(r"[、,，/／\s]+")
#: 单元格里跟着编号的说明文字，如 `A3-M4-F02（待迁移）`。
SOURCE_NOTE = re.compile(r"[（(][^）)]*[）)]")
#: PD13：第 9 章必须写出的四个页面状态词（空态 / 加载态 / 失败态 / 无权限态）。
PAGE_STATES: tuple[str, ...] = ("加载", "空", "失败", "权限")
#: PD14：第 6 章「本期不包含」块里，说明列少于这么多字算没写排除理由。
EXCLUSION_NOTE_MIN = 12
#: PD14：不包含项行的首列形状。
EXCLUSION_ROW = re.compile(r"^F-\d+$")
#: PD14：第 6 章里标记「不包含项」的那一段的起头文字。
EXCLUSION_MARKER = "本期不包含"
#: PD15：判定条件列的列头关键字，以及受检行的首列形状。
RULE_COLUMN = "判定条件"
RULE_ROW = re.compile(r"^BR-\d+$")
HEADING = re.compile(r"^##\s+(?P<title>.*?)\s*#*\s*$")
#: `## 8. 信息与权限` 的序号前缀；缺序号时整段都是标题文字。
HEADING_NUMBER = re.compile(r"^(?P<number>\d+)\s*[.、)．]\s*(?P<text>.+)$")
#: 第一章开头的序号前缀（无 `## ` 时用于剥离，避免把旧写法误判成文字不符）。
BOLD_SUBHEADING = re.compile(r"^\s*\*\*(?P<title>[^*]+?)\*\*")
BLOCK_LETTER = re.compile(r"^(?P<letter>[ABC])\s*[.．、)）]\s*")
TABLE_RULE = re.compile(r"^\|[\s:|-]*\|$")
#: 加粗小标题里条目 ID 与说明之间的分隔符。
TITLE_SEPARATOR = re.compile(r"[\s：:（(、,，]")
SUMMARY_KEYS: tuple[str, ...] = ("modules", "ok", "draft", "stale", "missing", "invalid")


def _text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    if isinstance(value, bool):
        return "true" if value else "false"
    return str(value).strip()


def _issue(level: str, code: str, message: str) -> dict[str, str]:
    return {"level": level, "code": code, "message": message}


def _empty_summary() -> dict[str, int]:
    return {key: 0 for key in SUMMARY_KEYS}


def _read(path: Path) -> tuple[str, bool]:
    with path.open("rb") as handle:
        blob = handle.read(MAX_DOC_BYTES)
    return blob.decode("utf-8-sig", errors="replace"), path.stat().st_size > MAX_DOC_BYTES


def _frontmatter(content: str) -> tuple[dict[str, Any] | None, str, str | None, int]:
    """Split ``---`` frontmatter from the body; never raises on bad YAML (PD2).

    The fourth element is the number of leading lines the body starts after, so a
    body line index ``i`` maps to the file line ``offset + i + 1``（PD11 要报文件
    行号，不能报去掉 frontmatter 后的相对行号）。
    """
    lines = content.splitlines()
    if not lines or lines[0].strip() != "---":
        return None, content, "缺少 frontmatter（文件必须以 --- 开头）", 0
    closing = next((index for index in range(1, len(lines)) if lines[index].strip() == "---"), None)
    if closing is None:
        return None, content, "frontmatter 缺少结束分隔符 ---", 0
    body = "\n".join(lines[closing + 1:])
    try:
        meta = yaml.safe_load("\n".join(lines[1:closing]))
    except yaml.YAMLError as exc:
        return None, body, f"frontmatter 不是合法 YAML: {exc}", closing + 1
    if meta is None:
        return None, body, "frontmatter 为空", closing + 1
    if not isinstance(meta, Mapping):
        return None, body, "frontmatter 必须是键值映射", closing + 1
    return dict(meta), body, None, closing + 1


def _present(meta: Mapping[str, Any], key: str) -> bool:
    if key not in meta:
        return False
    value = meta[key]
    if value is None:
        return False
    if isinstance(value, str):
        return bool(value.strip())
    if isinstance(value, (list, tuple)):
        return True
    return True


def _declared_requirements(meta: Mapping[str, Any]) -> list[str]:
    raw = meta.get("requirements")
    if isinstance(raw, str):
        candidates = re.split(r"[,，、\s]+", raw)
    elif isinstance(raw, (list, tuple)):
        candidates = [str(item) for item in raw]
    else:
        candidates = []
    return list(dict.fromkeys(value.strip() for value in candidates if value and value.strip()))


def _sections(body: str) -> list[tuple[str, str | None, list[str]]]:
    """Return ``(raw heading, number or None, body lines)`` for every level-2 heading."""
    sections: list[tuple[str, str | None, list[str]]] = []
    for line in body.splitlines():
        match = HEADING.match(line)
        if match:
            raw = match.group("title").strip()
            numbered = HEADING_NUMBER.match(raw)
            number = numbered.group("number") if numbered else None
            text = numbered.group("text").strip() if numbered else raw
            sections.append((text, number, []))
        elif sections:
            sections[-1][2].append(line)
    return sections


def _frontmatter_issues(meta: Mapping[str, Any]) -> list[dict[str, str]]:
    issues: list[dict[str, str]] = []
    missing = [key for key in REQUIRED_FRONTMATTER if not _present(meta, key)]
    if missing:
        issues.append(_issue("error", "PD2", f"frontmatter 缺少字段：{'、'.join(missing)}"))
    kind = _text(meta.get("type"))
    if kind != DOC_TYPE:
        issues.append(_issue("error", "PD2", f"frontmatter type 必须为 {DOC_TYPE}，实际为「{kind}」"))
    status = _text(meta.get("status"))
    if status and status not in DOC_STATUSES:
        issues.append(_issue("error", "PD2", f"frontmatter status 必须为 {'/'.join(DOC_STATUSES)} 之一，实际为「{status}」"))
    return issues


def _section_issues(sections: list[tuple[str, str | None, list[str]]],
                    issues: list[dict[str, str]]) -> list[str]:
    """PD3: report missing chapters, wrong numbering, wrong wording and wrong order."""
    positions: dict[str, int] = {}
    for index, (text, number, _) in enumerate(sections):
        title = text if text in REQUIRED_SECTIONS else next(
            (required for required in REQUIRED_SECTIONS if text.startswith(required)), None)
        if title is None:
            continue
        if title not in positions:
            positions[title] = index
            expected = REQUIRED_SECTIONS.index(title) + 1
            if number is not None and int(number) != expected:
                issues.append(_issue(
                    "error", "PD3",
                    f"第 {expected} 章「{title}」序号写作 {number}（应为 ## {expected}. {title}）"))
        if text != title:
            issues.append(_issue("error", "PD3", f"章节标题文字不符：应为「{title}」，实际为「{text}」"))
    for position, title in enumerate(REQUIRED_SECTIONS):
        if title not in positions:
            issues.append(_issue("error", "PD3", f"缺失第 {position + 1} 章「{title}」"))
    order = [title for title, _ in sorted(positions.items(), key=lambda item: item[1])]
    expected_order = [title for title in REQUIRED_SECTIONS if title in positions]
    if order != expected_order:
        issues.append(_issue("error", "PD3", f"章节顺序错乱：当前顺序为 {' → '.join(order)}"))
    return [title for title in REQUIRED_SECTIONS if title not in positions]


def _permission_blocks(lines: list[str]) -> dict[str, list[str]]:
    """Split chapter 8 by the bold ``**A.`` / ``**B.`` / ``**C.`` sub headings."""
    blocks: dict[str, list[str]] = {}
    current: str | None = None
    for line in lines:
        sub = BOLD_SUBHEADING.match(line)
        if sub:
            letter = BLOCK_LETTER.match(sub.group("title").strip())
            current = letter.group("letter") if letter else None
            if current is not None:
                blocks.setdefault(current, [])
            continue
        if current is not None:
            blocks[current].append(line)
    return blocks


def _matrix_issues(sections: list[tuple[str, str | None, list[str]]],
                   issues: list[dict[str, str]]) -> None:
    """PD4: A / B / C must each carry at least one ``PERM-xx`` table data row."""
    chapter = next((lines for text, _, lines in sections if text == REQUIRED_SECTIONS[7]), None)
    blocks = _permission_blocks(chapter or [])
    for letter, label in PERMISSION_BLOCKS:
        rows = [line.strip() for line in blocks.get(letter, [])
                if line.strip().startswith("|") and not TABLE_RULE.match(line.strip())]
        if not any(PERM_ROW.search(row) for row in rows):
            issues.append(_issue(
                "error", "PD4",
                f"「{REQUIRED_SECTIONS[7]}」缺少 {letter} 表（{label}）的数据行："
                f"需在 **{letter}. …** 小标题下至少写一行 PERM-xx 表格行"))


def _definition_cells(body: str) -> tuple[list[str], list[str]]:
    """Collect entry IDs from definition positions only (PD5).

    Definition positions are table first-column cells and the leading ID of a bold
    sub heading. Free-text references (正文引用、变更记录里的引用) are ignored so a
    referenced ``BR-04`` never counts as a duplicate definition.
    """
    known: list[str] = []
    malformed: list[str] = []
    for line in body.splitlines():
        stripped = line.strip()
        candidate = ""
        if stripped.startswith("|"):
            cells = [cell.strip().strip("`*～~ ") for cell in stripped.strip("|").split("|")]
            candidate = cells[0] if cells else ""
        else:
            sub = BOLD_SUBHEADING.match(stripped)
            if sub:
                candidate = TITLE_SEPARATOR.split(sub.group("title").strip(), maxsplit=1)[0].strip("`* ")
        if not candidate:
            continue
        if ENTRY_ID.match(candidate):
            known.append(candidate)
        elif LOOSE_ENTRY_ID.match(candidate):
            malformed.append(candidate)
    return known, malformed


def _entry_issues(body: str, issues: list[dict[str, str]]) -> None:
    known, malformed = _definition_cells(body)
    for candidate in dict.fromkeys(malformed):
        issues.append(_issue("error", "PD5", f"条目 ID 格式不符：「{candidate}」（应为 F-01 / BR-01 / PERM-01 / Q-01）"))
    for identity, count in Counter(known).items():
        if count > 1:
            issues.append(_issue("error", "PD5", f"条目 ID 重复：{identity} 在模块内被定义 {count} 次（只比对定义处）"))


def _language_issues(body: str, issues: list[dict[str, str]]) -> None:
    # 行内代码（反引号）里的标识、命令与错误码属于引用而非正文措辞，不参与禁用词/占位扫描。
    searchable = re.sub(r"`[^`]*`", "", body)
    for word in BANNED_WORDS:
        if word in searchable:
            issues.append(_issue("error", "PD8", f"正文含禁用词「{word}」，请改成可观测描述"))
    for token, pattern in PLACEHOLDER_PATTERNS:
        if pattern.search(searchable):
            issues.append(_issue("error", "PD8", f"正文残留占位「{token}」"))


def _stage_words(line: str) -> list[str]:
    """Return the PD11 words on one line, longest match wins on overlap.

    ``待排期`` 同时包含 ``排期``，重叠时只报长的那个，避免同一处报两遍；同一行里
    位置不重叠的两个词都会报出来（表格与状态机里的文字同样参与扫描）。
    """
    spans: list[tuple[int, int, str]] = []
    for word in REQUIREMENT_STAGE_WORDS:
        start = line.find(word)
        while start >= 0:
            spans.append((start, start + len(word), word))
            start = line.find(word, start + 1)
    found: list[str] = []
    taken: list[tuple[int, int]] = []
    for start, end, word in sorted(spans, key=lambda span: (span[0], span[1] - span[0])):
        if any(start < other_end and other_start < end for other_start, other_end in taken):
            continue
        taken.append((start, end))
        found.append(word)
    return found


def _chapter_heading_title(line: str) -> str:
    """Return the level-2 heading text without the ``N. `` prefix, or ''."""
    match = HEADING.match(line)
    if not match:
        return ""
    raw = match.group("title").strip()
    numbered = HEADING_NUMBER.match(raw)
    return numbered.group("text").strip() if numbered else raw


def _requirement_stage_issues(body: str, offset: int, issues: list[dict[str, str]]) -> None:
    """PD11: 第 12 章以前不得出现需求阶段内容（第 12 章豁免）。"""
    last_chapter = REQUIRED_SECTIONS[11]
    for index, line in enumerate(body.splitlines()):
        title = _chapter_heading_title(line)
        if title and (title == last_chapter or title.startswith(last_chapter)):
            break  # 第 12 章（待确认问题与变更流水）起豁免：它天然引用需求与版本
        for word in _stage_words(line):
            issues.append(_issue(
                "error", "PD11", f"正文出现需求阶段内容：{word}（第 {offset + index + 1} 行）"))


def _chapter_index(line: str) -> int:
    """Return the 1-based chapter number of a level-2 heading line, or 0."""
    match = HEADING.match(line)
    if not match:
        return 0
    raw = match.group("title").strip()
    numbered = HEADING_NUMBER.match(raw)
    title = numbered.group("text").strip() if numbered else raw
    for position, required in enumerate(REQUIRED_SECTIONS):
        if title == required or title.startswith(required):
            return position + 1
    return int(numbered.group("number")) if numbered else 0


def _table_cells(line: str) -> list[str]:
    return [cell.strip() for cell in line.strip().strip("|").split("|")]


def _module_requirement_text(directory: Path | None) -> str:
    """Return the text of the module's sibling requirement docs (PD12 来源之一).

    只读该模块目录下的 markdown（``产品文档.md`` 自身除外，也不递归、不扫全项目），
    每个文件沿用 :func:`_read` 的 512 KiB 截断；符号链接与读失败的文件直接跳过——
    降级成「少一个追溯来源」，不能让整份检查失败。
    """
    if directory is None or not directory.is_dir():
        return ""
    try:
        candidates = sorted(directory.iterdir())
    except OSError:
        return ""
    parts: list[str] = []
    for path in candidates:
        if path.suffix.lower() != ".md" or path.name == DOC_FILENAME:
            continue
        if path.is_symlink() or not path.is_file():
            continue
        try:
            text, _ = _read(path)
        except OSError:
            continue
        parts.append(text)
    return "\n".join(parts)


def _source_requirement_issues(body: str, offset: int, ledger_ids: set[str],
                               requirement_text: str, issues: list[dict[str, str]]) -> None:
    """PD12: 带「来源需求」列的表格逐行要求编号可追溯到台账或同目录需求档。

    表格 = 连续的 ``|`` 行，第一行非分隔行是列头；列头单元格含「来源需求」才检查该列
    （第 8 章三张权限表没有该列，自然跳过）。单元格按 ``、`` ``,`` ``/`` 与空格切分，
    剥掉反引号与 ``（）`` 说明文字后逐个编号核对；显式占位 ``—`` / ``-`` / ``无`` 放行。
    """
    chapter = 0
    in_table = False
    column: int | None = None
    for index, line in enumerate(body.splitlines()):
        stripped = line.strip()
        if HEADING.match(stripped):
            chapter = _chapter_index(stripped)
            in_table = False
            column = None
            continue
        if not stripped.startswith("|"):
            in_table = False
            column = None
            continue
        if TABLE_RULE.match(stripped):
            continue
        cells = _table_cells(stripped)
        if not in_table:
            in_table = True
            column = next((position for position, cell in enumerate(cells) if SOURCE_COLUMN in cell), None)
            continue
        if column is None:
            continue
        location = f"（第 {chapter} 章第 {offset + index + 1} 行）"
        raw = cells[column] if column < len(cells) else ""
        value = SOURCE_NOTE.sub("", raw).strip().strip("`*_ ")
        if value in SOURCE_PLACEHOLDERS:
            continue
        tokens = [token.strip("`*_ ") for token in SOURCE_SEPARATOR.split(value)]
        tokens = [token for token in tokens if token]
        if not tokens:
            issues.append(_issue("warning", "PD12", f"来源需求无法追溯：（空）{location}"))
            continue
        for token in tokens:
            if token in SOURCE_PLACEHOLDERS or token in ledger_ids or token in requirement_text:
                continue
            issues.append(_issue("warning", "PD12", f"来源需求无法追溯：{token}{location}"))


def _chapter_lines(sections: list[tuple[str, str | None, list[str]]], position: int) -> list[str] | None:
    """Return the body lines of ``REQUIRED_SECTIONS[position]``, or ``None`` when absent.

    章缺失本身由 PD3 报 error，靠章内正文判定的 PD13 / PD14 / PD15 不再重复报。
    """
    required = REQUIRED_SECTIONS[position]
    for text, _, lines in sections:
        if text == required or text.startswith(required):
            return lines
    return None


def _page_state_issues(sections: list[tuple[str, str | None, list[str]]],
                       issues: list[dict[str, str]]) -> None:
    """PD13: 第 9 章正文（含表格）必须写出四个页面状态词，缺哪个报哪个。

    只认词形不认语义：写「无此态」也算写到了该状态（只要出现该状态词本身）。
    """
    lines = _chapter_lines(sections, 8)
    if lines is None:
        return
    text = "\n".join(lines)
    for state in PAGE_STATES:
        if state in text:
            continue
        issues.append(_issue(
            "warning", "PD13",
            f"第 9 章未写「{state}」状态（四态缺一不可，写「无此态」也要写出该状态）"))


def _exclusion_issues(sections: list[tuple[str, str | None, list[str]]],
                      issues: list[dict[str, str]]) -> None:
    """PD14: 第 6 章「本期不包含」之后的 ``F-xx`` 行，说明列要写出排除理由。

    表格解析沿用 :func:`_table_cells`，但表头行与 ``|---|`` 分隔行必须跳过，
    否则分隔行会被当成第一条数据行。只有首列为 ``F-<数字>`` 的行受检。
    """
    lines = _chapter_lines(sections, 5)
    if lines is None:
        return
    start = next((index for index, line in enumerate(lines) if EXCLUSION_MARKER in line), None)
    if start is None:
        return
    header = False
    for line in lines[start + 1:]:
        stripped = line.strip()
        if not stripped.startswith("|"):
            header = False  # 表格结束，下一段表格重新认表头
            continue
        if TABLE_RULE.match(stripped):
            continue  # 分隔行永远不是数据行
        if not header:
            header = True
            continue
        cells = _table_cells(stripped)
        identity = cells[0].strip("`*_ ") if cells else ""
        if not EXCLUSION_ROW.match(identity):
            continue
        if len(cells) <= 2:  # 没有说明列就无从判断，交给评审
            continue
        note = cells[2].strip("`*_ ")
        if len(note) >= EXCLUSION_NOTE_MIN:
            continue
        issues.append(_issue(
            "warning", "PD14",
            f"不包含项未写排除理由：{identity}（说明 {len(note)} 字，少于 {EXCLUSION_NOTE_MIN} 字）"))


def _rule_condition_issues(sections: list[tuple[str, str | None, list[str]]],
                           issues: list[dict[str, str]]) -> None:
    """PD15: 第 7 章 ``BR-xx`` 行的判定条件列必须同时含「当/若」与「则」（EARS）。

    只判句式骨架（前置 / 触发 → 系统响应），不判判据质量。列头含「判定条件」的表格
    才受检；表头行与分隔行跳过。
    """
    lines = _chapter_lines(sections, 6)
    if lines is None:
        return
    header = False
    column: int | None = None
    for line in lines:
        stripped = line.strip()
        if not stripped.startswith("|"):
            header = False
            column = None
            continue
        if TABLE_RULE.match(stripped):
            continue
        cells = _table_cells(stripped)
        if not header:
            header = True
            column = next((position for position, cell in enumerate(cells) if RULE_COLUMN in cell), None)
            continue
        if column is None:
            continue
        identity = cells[0].strip("`*_ ") if cells else ""
        if not RULE_ROW.match(identity):
            continue
        if column >= len(cells):  # 行比表头短，这一格根本不存在
            continue
        text = cells[column]
        trigger = "当" in text or "若" in text
        response = "则" in text
        if trigger and response:
            continue
        missing = "缺「则」/缺「当|若」" if not (trigger or response) else ("缺「则」" if not response else "缺「当|若」")
        issues.append(_issue(
            "warning", "PD15", f"判定条件不是「当…则…」：{identity}（{missing}）"))


def _ledger(context: Any) -> dict[str, Any]:
    project = Path(context.project_dir)
    path = ensure_within(_catalog_requirements_path(project), project, label="assets.requirements")
    if not path.is_file():
        raise FileNotFoundError(f"需求台账不存在：{path.relative_to(project).as_posix()}")
    data = load_data(path, {})
    return data if isinstance(data, dict) else {}


def _directory(project: Path, declaration: Mapping[str, Any], module_id: str) -> tuple[Path | None, str]:
    raw = _text(declaration.get("docs")) or f"{DEFAULT_DOCS_DIRECTORY}/{module_id}"
    normalised = raw.replace("\\", "/").strip("/")
    if not normalised:
        return None, ""
    try:
        directory = ensure_within(project / normalised, project, label="module.docs")
    except ValueError:
        return None, normalised
    return (directory.parent if directory.is_file() else directory), normalised


def _display(project: Path, directory: Path | None, raw: str, filename: str) -> str:
    if directory is not None:
        return (directory / filename).relative_to(project).as_posix()
    return f"{raw}/{filename}" if raw else filename


def _coverage_issues(module_id: str, declared: list[str], rows: list[Mapping[str, Any]],
                     row: dict[str, Any], issues: list[dict[str, str]], *, report_issues: bool = True) -> None:
    by_id = {_text(item.get("requirement_id")): item for item in rows}
    active = [_text(item.get("requirement_id")) for item in rows
              if _text(item.get("module_id")) == module_id and _text(item.get("status")) == "active"]
    declared_set = set(declared)
    unknown = [identity for identity in declared
               if identity not in by_id or _text(by_id[identity].get("status")) != "active"]
    uncovered = [identity for identity in active if identity not in declared_set]
    row["activeRequirements"] = len(active)
    row["coveredRequirements"] = len([identity for identity in active if identity in declared_set])
    row["unknownRequirements"] = unknown
    row["uncoveredRequirements"] = uncovered
    if not report_issues:  # 没有文件时只有 PD1 一条提示，不再重复报未覆盖
        return
    for identity in unknown:
        issues.append(_issue("warning", "PD6", f"来源需求 {identity} 不在台账基线（不存在或非 active）"))
    for identity in uncovered:
        issues.append(_issue("warning", "PD7", f"未覆盖基线需求 {identity}"))


def _body_issues(body: str, offset: int, rows: list[Mapping[str, Any]], directory: Path | None,
                 issues: list[dict[str, str]]) -> list[str]:
    """Use the same product chapter checks before creating and when viewing a document."""
    sections = _sections(body)
    missing = _section_issues(sections, issues)
    _matrix_issues(sections, issues)
    _entry_issues(body, issues)
    _language_issues(body, issues)
    _requirement_stage_issues(body, offset, issues)
    _source_requirement_issues(
        body, offset,
        {_text(item.get("requirement_id")) for item in rows},
        _module_requirement_text(directory), issues)
    _page_state_issues(sections, issues)
    _exclusion_issues(sections, issues)
    _rule_condition_issues(sections, issues)
    return missing


def _module(project: Path, declaration: Mapping[str, Any], rows: list[Mapping[str, Any]],
            report: dict[str, Any]) -> dict[str, Any]:
    module_id = _text(declaration.get("module_id")) or _text(declaration.get("id"))
    name = _text(declaration.get("name")) or _text(declaration.get("title")) or module_id
    directory, raw_directory = _directory(project, declaration, module_id)
    issues: list[dict[str, str]] = []
    row: dict[str, Any] = {
        "moduleId": module_id,
        "name": name,
        "readmePath": _display(project, directory, raw_directory, README_FILENAME),
        "docPath": _display(project, directory, raw_directory, DOC_FILENAME),
        "exists": False,
        "state": "missing",
        "status": "",
        "docId": "",
        "version": "",
        "updated": "",
        "activeRequirements": 0,
        "coveredRequirements": 0,
        "missingSections": [],
        "uncoveredRequirements": [],
        "unknownRequirements": [],
        "issues": issues,
    }
    if directory is None:
        issues.append(_issue("error", "PD1", f"模块 {module_id} 的文档目录越界或不可用：{raw_directory}"))
        row["state"] = "invalid"
        return row
    doc = directory / DOC_FILENAME
    if doc.is_symlink():
        issues.append(_issue("warning", "PD1", f"模块 {module_id} 的产品文档不得是符号链接，已跳过：{row['docPath']}"))
        doc = None
    elif not doc.is_file():
        # 缺产品文档升为 FAIL：这是唯一能堵住「新模块不写文档就上线」的口子。
        # 只升这一条 PD1；符号链接与目录越界两条保持原级别。
        issues.append(_issue("error", "PD1", f"模块 {module_id} 缺少产品文档：{row['docPath']}"))
        doc = None
    if doc is None:
        _coverage_issues(module_id, [], rows, row, issues, report_issues=False)
        return row
    row["exists"] = True
    content, truncated = _read(doc)
    if truncated:
        report["warnings"].append(f"模块 {module_id} 的产品文档超过 {MAX_DOC_BYTES // 1024} KiB，已截断读取")
    meta, body, error, offset = _frontmatter(content)
    declared: list[str] = []
    if meta is None:
        issues.append(_issue("error", "PD2", error or "缺少 frontmatter"))
    else:
        issues.extend(_frontmatter_issues(meta))
        row["status"] = _text(meta.get("status"))
        row["docId"] = _text(meta.get("doc_id"))
        row["version"] = _text(meta.get("version"))
        row["updated"] = _text(meta.get("updated"))
        declared = _declared_requirements(meta)
    row["missingSections"] = _body_issues(body, offset, rows, directory, issues)
    _coverage_issues(module_id, declared, rows, row, issues)
    if any(issue["level"] == "error" for issue in issues):
        row["state"] = "invalid"
    elif row["status"] in {"draft", "reviewing"}:
        row["state"] = "draft"
    elif row["uncoveredRequirements"] or row["unknownRequirements"]:
        row["state"] = "stale"
    elif any(issue["level"] == "warning" for issue in issues):
        row["state"] = "stale"  # PD12 / PD13 / PD14 / PD15 这类 warning 计入「待同步」
    else:
        row["state"] = "ok"
    return row


def module_document_paths(context: Any) -> list[dict[str, str]]:
    """声明的模块及其项目内相对产品文档路径（基线覆盖投影复用）。"""
    project = Path(context.project_dir).resolve()
    ledger = _ledger(context)
    rows: list[dict[str, str]] = []
    for declaration in (ledger.get("modules") or []):
        if not isinstance(declaration, Mapping):
            continue
        module_id = _text(declaration.get("module_id")) or _text(declaration.get("id"))
        if not module_id:
            continue
        name = _text(declaration.get("name")) or _text(declaration.get("title")) or module_id
        directory, raw_directory = _directory(project, declaration, module_id)
        rows.append({
            "moduleId": module_id,
            "name": name,
            "docPath": _display(project, directory, raw_directory, DOC_FILENAME),
        })
    return rows


def product_doc_report(context: Any) -> dict[str, Any]:
    """Build the read-only product-document projection for every declared module."""
    report: dict[str, Any] = {"available": True, "errors": [], "warnings": [], "modules": [], "summary": _empty_summary()}
    try:
        project = Path(context.project_dir).resolve()
        ledger = _ledger(context)
        # 台账头注释块约定：写协议的写后不变量看不到「旧版运行时/协议外改文件」，
        # 这条只读检查让 product-docs 入口也能看见（audit 里同一检查会让门禁 FAIL）。
        header_problem = check_ledger_header(_catalog_requirements_path(project))
        if header_problem:
            report["errors"].append(f"requirements.yaml 文件头注释块不合约定：{header_problem}")
        declarations = [item for item in (ledger.get("modules") or []) if isinstance(item, Mapping)]
        rows = [item for item in (ledger.get("requirements") or [])
                if isinstance(item, Mapping) and _text(item.get("requirement_id"))]
    except Exception as exc:  # noqa: BLE001 - 投影失败只能降级，不能连累资产快照/审计
        report["available"] = False
        report["errors"].append(f"产品文档检查不可用：{exc}")
        return report
    for declaration in declarations:
        try:
            row = _module(project, declaration, rows, report)
        except Exception as exc:  # noqa: BLE001 - 单个模块异常不影响其它模块
            report["errors"].append(f"模块 {_text(declaration.get('module_id')) or '?'} 产品文档判定失败：{exc}")
            continue
        report["modules"].append(row)
        report["summary"][row["state"]] += 1
    report["summary"]["modules"] = len(report["modules"])
    return report


def render_product_docs(report: Mapping[str, Any]) -> str:
    """One human-readable line per module (CLI 人类可读模式)。"""
    summary = report.get("summary") or {}
    lines = [
        "[product-docs] available={} modules={} ok={} draft={} stale={} missing={} invalid={}".format(
            "true" if report.get("available") else "false",
            summary.get("modules", 0), summary.get("ok", 0), summary.get("draft", 0),
            summary.get("stale", 0), summary.get("missing", 0), summary.get("invalid", 0)),
    ]
    for module in report.get("modules") or []:
        codes = ",".join(issue.get("code", "") for issue in module.get("issues") or [])
        lines.append("[product-docs] module={} state={} path={} issues={}".format(
            module.get("moduleId", ""), module.get("state", ""), module.get("docPath", ""), codes or "-"))
    return "\n".join(lines) + "\n"


def _scoped_draft_source(context: Any, project: Path, module_id: str,
                         requirement_id: str, version_id: str) -> tuple[dict[str, Any], dict[str, Any]]:
    """Verify current, workspace-visible source under the caller's project write lock."""
    from workbench.io import WriteError
    from workbench.requirement_versions import get_version, list_versions
    ledger = _ledger(context)
    declarations = [item for item in ledger.get("modules", [])
                    if isinstance(item, dict) and item.get("module_id") == module_id]
    if len(declarations) != 1 or declarations[0].get("status") not in ("draft", "active"):
        raise ValueError("Product document module is not declared")
    if declarations[0].get("docs") not in (None, "", f"{DEFAULT_DOCS_DIRECTORY}/{module_id}"):
        raise ValueError("Product document module directory is not canonical")
    try:
        versions = list_versions(project, requirement_id, limit=1)
        version = get_version(project, requirement_id, version_id)
    except WriteError as exc:
        raise ValueError("Product document requirement source is not available") from exc
    if (versions.get("latestVersionId") != version_id or versions.get("workspaceVisibleVersionId") != version_id
            or version.get("status") != "draft" or version.get("content", {}).get("moduleId") != module_id):
        raise ValueError("Product document requirement version or module is not current")
    return ledger, version


def _scoped_document_path(project: Path, relative: str, *, create_parent: bool = False,
                          existing: bool = False) -> Path:
    import stat
    from dev_workbench.test_assets import _parts
    components = _parts(relative)
    path = project
    for index, part in enumerate(components):
        path = path / part
        last = index == len(components) - 1
        try:
            info = path.lstat()
        except FileNotFoundError:
            if existing:
                raise ValueError("Required source document is missing")
            if create_parent and not last:
                path.mkdir()
                info = path.lstat()
            else:
                continue
        if stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & 0x400:
            raise ValueError("Product document paths cannot traverse links or reparse points")
        if not last and not stat.S_ISDIR(info.st_mode):
            raise ValueError("Product document directory is invalid")
        if last:
            if not existing:
                raise ValueError("Product document already exists; cannot overwrite")
            if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size > MAX_DOC_BYTES:
                raise ValueError("Source document must be a regular bounded file")
    return path


def _publish_scoped_draft(project: Path, relative: str, data: bytes, version_id: str) -> dict[str, Any]:
    import hashlib
    import os
    import tempfile
    if len(data) > MAX_DOC_BYTES:
        raise ValueError("Product document draft is too large")
    target = _scoped_document_path(project, relative, create_parent=True)
    descriptor, temporary = tempfile.mkstemp(prefix=".product-draft-", dir=target.parent)
    try:
        with os.fdopen(descriptor, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        _scoped_document_path(project, relative)
        # Atomic no-clobber publication; never replace an existing document.
        os.link(temporary, target)
    finally:
        Path(temporary).unlink(missing_ok=True)
    return {"docPath": target.relative_to(project).as_posix(), "revision": hashlib.sha256(data).hexdigest(),
            "status": "draft", "requirementVersionId": version_id}


def _draft_identity(request: dict[str, Any], content_field: str) -> tuple[str, str, str, str]:
    required = {"moduleId", "requirementId", "requirementVersionId", "expectedRevision", content_field}
    if not isinstance(request, dict) or set(request) != required or request["expectedRevision"] != "missing":
        raise ValueError("Expected a create-only product document draft request")
    module_id, requirement_id, version_id, content = (
        request["moduleId"], request["requirementId"], request["requirementVersionId"], request[content_field])
    if not all(isinstance(value, str) and value.strip() for value in (module_id, requirement_id, version_id, content)):
        raise ValueError("Missing product document draft source or body")
    if module_id != module_id.replace("\\", "/"):
        raise ValueError("Invalid product document module")
    return module_id, requirement_id, version_id, content


def create_scoped_draft(context: Any, request: dict[str, Any]) -> dict[str, Any]:
    """Create one canonical product document from a linked, current Draft version."""
    from datetime import date
    from workbench.lock import write_lock
    module_id, requirement_id, version_id, body = _draft_identity(request, "body")
    if "\x00" in body or body.lstrip().startswith(("---", "\ufeff")):
        raise ValueError("Invalid product document draft content")
    project = Path(context.project_dir).resolve(strict=True)
    relative = f"{DEFAULT_DOCS_DIRECTORY}/{module_id}/{DOC_FILENAME}"
    with write_lock(project):
        ledger, version = _scoped_draft_source(context, project, module_id, requirement_id, version_id)
        target = _scoped_document_path(project, relative)
        meta = {"title": module_id, "type": DOC_TYPE, "doc_id": f"PD-{requirement_id}",
                "module_id": module_id, "status": "draft", "version": "v0.1",
                "updated": date.today().isoformat(), "requirements": [requirement_id],
                "requirement_version_id": version_id, "requirement_content_hash": version["contentHash"]}
        data = ("---\n" + yaml.safe_dump(meta, allow_unicode=True, sort_keys=False) + "---\n\n"
                + body.strip() + "\n").encode("utf-8")
        if len(data) > MAX_DOC_BYTES:
            raise ValueError("Product document draft is too large")
        issues: list[dict[str, str]] = []
        rows = [item for item in ledger.get("requirements", []) if isinstance(item, dict)]
        _body_issues(body, 0, rows, target.parent, issues)
        errors = [issue for issue in issues if issue["level"] == "error"]
        if errors:
            raise ValueError("Product document draft failed validation: " + "; ".join(
                f"{issue['code']}: {issue['message']}" for issue in errors[:12]))
        return _publish_scoped_draft(project, relative, data, version_id)


def create_scoped_index_draft(context: Any, request: dict[str, Any]) -> dict[str, Any]:
    """Create a missing module README or index from verified data, never model-supplied prose."""
    from datetime import date
    import os
    from urllib.parse import quote
    from workbench.lock import write_lock
    module_id, requirement_id, version_id, kind = _draft_identity(request, "kind")
    if kind not in ("module-readme", "module-index"):
        raise ValueError("Unsupported module document kind")
    project = Path(context.project_dir).resolve(strict=True)
    module_relative = f"{DEFAULT_DOCS_DIRECTORY}/{module_id}"
    product_relative = f"{module_relative}/{DOC_FILENAME}"
    relative = f"{module_relative}/{README_FILENAME}" if kind == "module-readme" else f"{DEFAULT_DOCS_DIRECTORY}/{README_FILENAME}"
    with write_lock(project):
        ledger, version = _scoped_draft_source(context, project, module_id, requirement_id, version_id)
        product = _scoped_document_path(project, product_relative, existing=True)
        meta, _, error, _ = _frontmatter(product.read_text(encoding="utf-8"))
        if (error or not meta or meta.get("module_id") != module_id or meta.get("status") != "draft"
                or meta.get("requirement_version_id") != version_id
                or meta.get("requirement_content_hash") != version["contentHash"]):
            raise ValueError("Product document is not bound to the exact current draft")
        target = _scoped_document_path(project, relative)
        ledger_path = ensure_within(_catalog_requirements_path(project), project, label="assets.requirements")
        ledger_link = quote(os.path.relpath(ledger_path, target.parent).replace("\\", "/"))
        index_link = quote(os.path.relpath(project / DEFAULT_DOCS_DIRECTORY / README_FILENAME,
                                           target.parent).replace("\\", "/"))
        data_meta = {"title": module_id if kind == "module-readme" else "功能模块资产索引",
                     "type": "module-spec" if kind == "module-readme" else "module-index",
                     "status": "draft", "updated": date.today().isoformat(),
                     "requirement_version_id": version_id, "requirement_content_hash": version["contentHash"]}
        if kind == "module-readme":
            data_meta["module_id"] = module_id
            content = version["content"]
            lines = [f"# {module_id}", "", f"草稿来源：`{requirement_id}` / `{version_id}`。",
                     f"[产品文档](<{quote(DOC_FILENAME)}>) | [需求台账](<{ledger_link}>) | [功能模块索引](<{index_link}>)", "", "## 需求索引", ""]
            for row in ledger.get("requirements", []):
                if isinstance(row, dict) and row.get("module_id") == module_id:
                    lines.append(f"- `{row.get('requirement_id')}` {row.get('title', '')} ({row.get('status', '')})")
            lines += ["", f"## {requirement_id} {content['title']}", "", content["description"], "",
                      "### 验收标准（原始条目）", ""]
            for ac in content["acceptanceCriteria"]:
                lines.append(f"- `{ac['acId']}`: {ac['text']}")
        else:
            readme = _scoped_document_path(project, f"{module_relative}/{README_FILENAME}", existing=True)
            readme_meta, _, error, _ = _frontmatter(readme.read_text(encoding="utf-8"))
            if (error or not readme_meta or readme_meta.get("status") != "draft"
                    or readme_meta.get("requirement_version_id") != version_id
                    or readme_meta.get("requirement_content_hash") != version["contentHash"]):
                raise ValueError("Module README is not bound to the exact current draft")
            lines = ["# 功能模块资产索引", "", f"当前草稿来源：`{requirement_id}` / `{version_id}`。", "",
                     f"[需求台账](<{ledger_link}>)", "",
                     "已声明模块（链接表示预期位置，不代表评审通过）：", ""]
            from dev_workbench.test_assets import _parts
            seen: set[str] = set()
            for row in ledger.get("modules", []):
                mid = row.get("module_id") if isinstance(row, dict) else None
                if not isinstance(mid, str) or mid in seen:
                    raise ValueError("Invalid or duplicate module declaration")
                _parts(f"{DEFAULT_DOCS_DIRECTORY}/{mid}/{README_FILENAME}")
                if row.get("docs") not in (None, "", f"{DEFAULT_DOCS_DIRECTORY}/{mid}"):
                    raise ValueError("Module index requires canonical declarations")
                seen.add(mid)
                lines.append(f"- {mid} ({row.get('status', '')}): [README](<{quote(mid + '/' + README_FILENAME)}>), [产品文档](<{quote(mid + '/' + DOC_FILENAME)}>)")
        data = ("---\n" + yaml.safe_dump(data_meta, allow_unicode=True, sort_keys=False) + "---\n\n"
                + "\n".join(lines) + "\n").encode("utf-8")
        return _publish_scoped_draft(project, relative, data, version_id)
