"""功能用例评审状态的 CSV 回写（P1：CSV 的「评审状态」列是唯一真相源）。

设计约束
--------
* 只改目标单元格，其余字节保持原样：回写沿用源文件自身的行尾（CRLF 或 LF），
  不把整份文件判成 diff。混合行尾按多数派归一，1:1 或无换行时取 CRLF——与
  `.gitattributes` 的 `*.csv text eol=crlf` 设计意图一致。编码固定 utf-8，引号
  策略固定 `QUOTE_MINIMAL`（当前 15 份 CSV 均无 BOM、零引号）。
* 评审结论不只写「状态」，同时写「评审人」「评审日期」，避免出现「谁在什么时候
  评的」只存在于对话记录里。缺列时在表尾追加，历史行补空串。
* 写入走 `workbench.io.atomic_write_text`，中途崩溃不会留下半个 CSV。
"""
from __future__ import annotations

import csv
import io
from collections.abc import Iterable, Sequence

CASE_COLUMNS = ("case_id", "caseid", "用例id", "用例编号")
REVIEW_HEADER = "评审状态"
REVIEWER_HEADER = "评审人"
REVIEWED_AT_HEADER = "评审日期"
REVIEW_VALUES = ("是", "否")
LINE_TERMINATOR_CRLF = "\r\n"
LINE_TERMINATOR_LF = "\n"
DEFAULT_LINE_TERMINATOR = LINE_TERMINATOR_CRLF


class ParsedRows(list):
    """解析出的 CSV 行；附带源文本的行尾，回写时原样沿用。"""

    def __init__(self, rows: Iterable[Sequence[str]], eol: str) -> None:
        super().__init__(rows)
        self.eol = eol


def _cell(value: str) -> str:
    return (value or "").strip()


def find_case_column(header: list[str]) -> int | None:
    lowered = [_cell(name).lower() for name in header]
    for name in CASE_COLUMNS:
        if name in lowered:
            return lowered.index(name)
    return None


def _find_column(header: list[str], name: str) -> int | None:
    lowered = [_cell(item).lower() for item in header]
    return lowered.index(name.lower()) if name.lower() in lowered else None


def _ensure_column(header: list[str], rows: list[list[str]], name: str) -> int:
    index = _find_column(header, name)
    if index is not None:
        return index
    header.append(name)
    for row in rows:
        while len(row) < len(header):
            row.append("")
    return len(header) - 1


def _detect_eol(text: str) -> str:
    """取源文本的主导行尾；混合行尾归一到多数派，1:1 或无换行时取 CRLF。"""

    crlf = text.count(LINE_TERMINATOR_CRLF)
    lf = text.count("\n") - crlf
    return LINE_TERMINATOR_CRLF if crlf >= lf else LINE_TERMINATOR_LF


def _parse(text: str) -> ParsedRows:
    return ParsedRows(csv.reader(io.StringIO(text, newline="")), _detect_eol(text))


def _render(rows: Sequence[Sequence[str]], eol: str | None = None) -> str:
    """按 ``eol`` 渲染；未指定时沿用 ``rows`` 携带的源文件行尾。"""

    buffer = io.StringIO(newline="")
    terminator = eol or getattr(rows, "eol", DEFAULT_LINE_TERMINATOR)
    writer = csv.writer(buffer, lineterminator=terminator, quoting=csv.QUOTE_MINIMAL)
    writer.writerows(rows)
    return buffer.getvalue()


def apply_reviews(text: str, updates: dict[str, bool], *, actor: str, date: str) -> tuple[str, bool]:
    """把 caseId → 是否已评审 写进 CSV 文本。

    返回 (新文本, 是否有改动)。查不到的 caseId 直接忽略，由调用方先用 asset_view 校验。
    """

    rows = _parse(text)
    if not rows:
        return text, False
    header = list(rows[0])
    case_index = find_case_column(header)
    if case_index is None:
        return text, False

    status_index = _find_column(header, REVIEW_HEADER)
    reviewer_index = _find_column(header, REVIEWER_HEADER)
    date_index = _find_column(header, REVIEWED_AT_HEADER)
    changed = None in (status_index, reviewer_index, date_index)

    status_index = _ensure_column(header, rows[1:], REVIEW_HEADER)
    reviewer_index = _ensure_column(header, rows[1:], REVIEWER_HEADER)
    date_index = _ensure_column(header, rows[1:], REVIEWED_AT_HEADER)

    rows[0] = header

    for row in rows[1:]:
        case_id = _cell(row[case_index]) if case_index < len(row) else ""
        if case_id not in updates:
            continue
        while len(row) <= max(status_index, reviewer_index, date_index):
            row.append("")
        target = REVIEW_VALUES[0] if updates[case_id] else REVIEW_VALUES[1]
        if row[status_index] != target or row[reviewer_index] != actor or row[date_index] != date:
            row[status_index] = target
            row[reviewer_index] = actor
            row[date_index] = date
            changed = True

    return (_render(rows), True) if changed else (text, False)
