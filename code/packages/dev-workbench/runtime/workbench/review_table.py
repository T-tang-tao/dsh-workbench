"""模块 README 评审表：评审结论 / 评审人 / 评审日期 / 依据 / 遗留项的唯一实现。

产品文档 BR-01..BR-03 与需求 ``DEV_WORKBENCH-REQ-001`` 的口径：

* BR-01 评审表里存在该需求的行时，三字段与 README 同一行逐字一致；
* BR-02 没有该行、或结论为空时显示「未给出结论」，评审人与日期留空；
* BR-03 评审表出现台账中不存在的需求 ID 时，``audit`` 报 ``[INVALID_REF]`` 并以退出码 2 结束。

解析规则只判结构、不猜语义：结论原样展示（不把「有条件通过」猜成「通过」），
日期不做格式纠正，缺列按未评审处理而不抛异常，同一需求出现两行时以最后一行为准
（重复情况交给调用方报提示）。页面投影（``dev_workbench.assets``）与审计
（``workbench.catalog.audit``）都读这里的投影，避免各自维护一套表格解析。
"""
from __future__ import annotations

import re
from pathlib import Path
from typing import Any, Iterable, Mapping

REVIEW_HEADING = "评审表"
README_FILENAME = "README.md"
DEFAULT_DOCS_DIRECTORY = "docs/功能模块"
# 产品文档 BR-02 用词；评审表没有该需求的行时用它兜底。
UNDECIDED = "未给出结论"
# 还没评审时，评审表里常见的占位写法。它们不是结论：`REQ-001` 的 AC-002 要求
# 「未评审时结论显示待评审，且不出现评审人与评审日期」——把占位值当结论会让
# decided 为真，卡片就会把「待定」「—」当成评审人与日期渲染出去。
PLACEHOLDER_CONCLUSIONS = frozenset({UNDECIDED, "待评审", "待定", "待评", "—", "-", "–"})

_COLUMN_ALIASES: dict[str, tuple[str, ...]] = {
    "requirement_id": ("需求 ID", "需求ID", "需求编号", "requirement_id"),
    "reviewer": ("评审人",),
    "date": ("日期", "评审日期"),
    "conclusion": ("结论", "评审结论"),
    "basis": ("依据", "评审依据"),
    "leftover": ("遗留项", "遗留问题"),
}
_REQUIRED_COLUMNS = ("requirement_id", "conclusion")
_SEPARATOR = re.compile(r":?-{1,}:?")


def _text(value: Any) -> str:
    return value.strip() if isinstance(value, str) else ""


def _cells(line: str) -> list[str]:
    return [cell.strip() for cell in line.strip().strip("|").split("|")]


def _is_separator(cells: list[str]) -> bool:
    return bool(cells) and all(_SEPARATOR.fullmatch(cell.replace(" ", "")) for cell in cells)


def _normalise(cell: str) -> str:
    return cell.replace(" ", "").replace("_", "").lower()


def _column_index(header: list[str]) -> dict[str, int]:
    normalised = [_normalise(cell) for cell in header]
    columns: dict[str, int] = {}
    for key, aliases in _COLUMN_ALIASES.items():
        for alias in aliases:
            candidate = _normalise(alias)
            if candidate in normalised:
                columns[key] = normalised.index(candidate)
                break
    return columns


def parse_review_table(body: str) -> dict[str, Any]:
    """解析一份 README 正文里的评审表。

    返回 ``{"found", "rows", "duplicates", "missing_columns", "line_offset"}``：
    ``rows`` 以需求 ID 为键（同一需求重复出现时最后一行为准），行内带 1-based 行号。
    """

    lines = body.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    result: dict[str, Any] = {"found": False, "rows": {}, "duplicates": [], "missing_columns": [], "line_offset": 0}
    start = None
    for index, line in enumerate(lines):
        stripped = line.strip()
        if stripped.startswith("#") and REVIEW_HEADING in stripped:
            start = index + 1
            break
    if start is None:
        return result
    result["found"] = True
    result["line_offset"] = start

    table: list[tuple[int, list[str]]] = []
    for index in range(start, len(lines)):
        stripped = lines[index].strip()
        if stripped.startswith("|"):
            table.append((index, _cells(stripped)))
        elif table:
            break
    if not table:
        return result

    columns = _column_index(table[0][1])
    missing = [key for key in _REQUIRED_COLUMNS if key not in columns]
    if missing:
        # 缺列按未评审处理：不猜列语义，也不让整份投影失败。
        result["missing_columns"] = missing
        return result

    def value(cells: list[str], key: str) -> str:
        position = columns.get(key)
        return cells[position] if position is not None and position < len(cells) else ""

    for index, cells in table[1:]:
        if _is_separator(cells) or not any(cells):
            continue
        requirement_id = value(cells, "requirement_id").strip("`").strip()
        if not requirement_id:
            continue
        conclusion = value(cells, "conclusion")
        row = {
            "requirementId": requirement_id,
            "reviewer": value(cells, "reviewer"),
            "date": value(cells, "date"),
            "conclusion": conclusion,
            "basis": value(cells, "basis"),
            "leftover": value(cells, "leftover"),
            "decided": bool(conclusion) and conclusion not in PLACEHOLDER_CONCLUSIONS,
            "line": index + 1,
        }
        if requirement_id in result["rows"]:
            result["duplicates"].append(requirement_id)
        result["rows"][requirement_id] = row
    return result


def module_directory(project: Path, declaration: Mapping[str, Any]) -> tuple[Path | None, str]:
    """模块声明指向的 docs 目录；越出项目根时返回 ``(None, 原始声明)``。"""

    module_id = _text(declaration.get("module_id")) or _text(declaration.get("id"))
    raw = _text(declaration.get("docs")) or f"{DEFAULT_DOCS_DIRECTORY}/{module_id}"
    normalised = raw.replace("\\", "/").strip("/")
    if not normalised:
        return None, ""
    candidate = project / normalised
    if candidate.is_file():
        candidate = candidate.parent
    try:
        candidate.resolve().relative_to(project.resolve())
    except (OSError, ValueError):
        return None, normalised
    return candidate, normalised


def review_readmes(project: Path, declarations: Iterable[Mapping[str, Any]] = ()) -> list[dict[str, Any]]:
    """所有可能承载评审表的 README。

    先按台账 ``modules`` 段声明的 docs 目录取，再补 ``docs/功能模块/*/README.md``——
    未声明目录的模块若也写了评审表，其中的引用错误同样要被审计发现。
    """

    seen: set[Path] = set()
    result: list[dict[str, Any]] = []

    def add(module_id: str, path: Path) -> None:
        if not path.is_file():
            return
        try:
            resolved = path.resolve()
            display = path.relative_to(project).as_posix()
        except (OSError, ValueError):
            return
        if resolved in seen:
            return
        seen.add(resolved)
        result.append({"moduleId": module_id, "path": path, "display": display})

    for declaration in declarations:
        if not isinstance(declaration, Mapping):
            continue
        directory, _ = module_directory(project, declaration)
        if directory is None:
            continue
        add(_text(declaration.get("module_id")) or _text(declaration.get("id")), directory / README_FILENAME)
    root = project / DEFAULT_DOCS_DIRECTORY
    if root.is_dir():
        for path in sorted(root.glob(f"*/{README_FILENAME}")):
            add(path.parent.name, path)
    return result


def review_rows(project: Path, declarations: Iterable[Mapping[str, Any]] = ()) -> dict[str, Any]:
    """把项目里所有评审表合并成 ``{需求 ID: 行}``。

    返回 ``{"rows", "duplicates", "missing_columns", "unreadable"}``：``missing_columns`` /
    ``unreadable`` 是给人排查用的来源清单，调用方决定报 warning 还是忽略。
    """

    rows: dict[str, dict[str, Any]] = {}
    duplicates: list[str] = []
    missing_columns: list[str] = []
    unreadable: list[str] = []
    for item in review_readmes(project, declarations):
        try:
            body = item["path"].read_text(encoding="utf-8")
        except OSError:
            unreadable.append(item["display"])
            continue
        parsed = parse_review_table(body)
        if parsed["missing_columns"]:
            missing_columns.append(item["display"])
            continue
        for requirement_id, row in parsed["rows"].items():
            if requirement_id in rows:
                duplicates.append(requirement_id)
            rows[requirement_id] = {**row, "moduleId": item["moduleId"], "source": f"{item['display']}:{row['line']}"}
    return {"rows": rows, "duplicates": duplicates, "missing_columns": missing_columns, "unreadable": unreadable}


def review_view(row: Mapping[str, Any] | None) -> dict[str, Any]:
    """需求行上的评审字段（产品文档 BR-01 / BR-02）。"""

    current = row if isinstance(row, Mapping) else {}
    conclusion = _text(current.get("conclusion"))
    if not conclusion or conclusion in PLACEHOLDER_CONCLUSIONS:
        return {
            # 占位词原样保留（AC-002 要求未评审时显示「待评审」），但评审人与日期一律留空：
            # 那些位置写的是「待定」「—」，不是谁评的、哪天评的。
            "conclusion": conclusion if conclusion and conclusion != UNDECIDED else UNDECIDED,
            "reviewer": "",
            "date": "",
            "basis": _text(current.get("basis")),
            "leftover": _text(current.get("leftover")),
            "decided": False,
            "source": _text(current.get("source")),
        }
    return {
        "conclusion": conclusion,
        "reviewer": _text(current.get("reviewer")),
        "date": _text(current.get("date")),
        "basis": _text(current.get("basis")),
        "leftover": _text(current.get("leftover")),
        "decided": True,
        "source": _text(current.get("source")),
    }
