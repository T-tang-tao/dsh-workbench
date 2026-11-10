"""功能用例 CSV 的列名契约与逐行映射（唯一实现）。

为什么单独一个模块：同一份 CSV 会被两条路径读两遍——页面投影
（``dev_workbench.assets``）与审计（``workbench.catalog``）。列别名、评审判定、
多值拆分如果各写一份，就会出现「页面显示已评审、audit 认为没评审」这种分裂。
这里只放**列名与单元格语义**，不放文件发现与业务校验。

表头模板（12 列，顺序即模板顺序）：

    所属系统,所属模块,业务场景,case_id,前置条件,操作步骤,预期结果,级别,
    产品文档条目,关联需求,实际状态,需求id

第 9 列「产品文档条目」是用例的锚点：分号分隔的产品文档条目 ID，必填；
第 10 列「关联需求」只记录来源需求，不参与覆盖率；第 12 列「需求id」是旧列，
读到时并入关联需求（历史文件仍可解析），新写的行留空即可。
"""
from __future__ import annotations

import csv
import re
from collections.abc import Iterator, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

#: 模板列顺序（写新 CSV 时照这个顺序）。
CASE_HEADER: tuple[str, ...] = (
    "所属系统", "所属模块", "业务场景", "case_id", "前置条件", "操作步骤",
    "预期结果", "级别", "产品文档条目", "关联需求", "实际状态", "需求id",
)
#: 列名别名表：键是内部字段名，值是可接受的列头（小写比较）。
CASE_ALIASES: dict[str, tuple[str, ...]] = {
    "caseId": ("case_id", "caseid", "用例id", "用例编号"),
    "title": ("用例标题", "用例名称", "业务场景", "title", "scenario"),
    "module": ("所属模块", "模块", "module", "module_id"),
    "suite": ("类型", "测试类型", "type", "suite"),
    "priority": ("级别", "优先级", "priority"),
    "preconditions": ("前置条件", "preconditions"),
    "steps": ("操作步骤", "测试步骤", "steps"),
    "expected": ("预期结果", "期望结果", "expected"),
    "stage": ("阶段", "stage"),
    "status": ("实际状态", "用例状态", "状态", "status"),
    "reviewStatus": ("评审状态", "审阅状态", "review_status", "reviewed"),
    "productDocEntriesRaw": ("产品文档条目", "条目id", "product_doc_entries", "entry_ids"),
    "requirementsRaw": ("关联需求", "需求id", "需求编号", "requirement_ids", "requirementids"),
    "automationRaw": ("自动化用例", "自动化用例id", "automation_case_ids"),
}
#: 评审状态列里算「已评审」的写法（大小写不敏感，去空白）。
REVIEWED_VALUES: frozenset[str] = frozenset(
    {"true", "yes", "y", "1", "approved", "reviewed", "passed",
     "是", "已评审", "已通过", "评审通过"}
)
#: 需求 / 自动化用例等「多值」列的拆分符（逗号、分号、空白都算）。
MULTI_VALUE_SEPARATOR = re.compile(r"[,;，；\s]+")


def cell(value: Any) -> str:
    """单元格取值：``None`` 当空串，行尾统一成 LF（CSV 里嵌的换行不许把 CR 带进页面），去首尾空白。"""
    if value is None:
        return ""
    return str(value).replace("\r\n", "\n").replace("\r", "\n").strip()


def header_has_review_column(headers: list[str]) -> bool:
    """表头里有没有评审状态列（没有时页面要提示「该 CSV 不支持评审回写」）。"""
    lowered = {item.lower() for item in headers}
    return any(key in lowered for key in CASE_ALIASES["reviewStatus"])


def normalize_row(raw: Mapping[str, Any]) -> dict[str, str]:
    """把一行原始 CSV 字典按别名表映射成内部字段（值全是去空白的字符串）。"""
    lowered = {cell(key).lower(): value for key, value in raw.items() if key is not None}
    return {
        field: next((cell(lowered[key]) for key in keys if cell(lowered.get(key))), "")
        for field, keys in CASE_ALIASES.items()
    }


def split_multi(value: str) -> list[str]:
    """按逗号/分号/空白拆多值列，丢掉空段。"""
    return [item for item in MULTI_VALUE_SEPARATOR.split(value or "") if item]


def reviewed_flag(value: str) -> bool:
    """评审状态单元格是否表示「已评审」。"""
    return cell(value).lower() in REVIEWED_VALUES


@dataclass(frozen=True)
class CaseTable:
    """一份功能用例 CSV 的表头与行；两个「有没有某列」的判断都从表头来。"""

    path: Path
    headers: list[str]
    rows: list[dict[str, Any]]

    def _has(self, field: str) -> bool:
        lowered = {item.lower() for item in self.headers}
        return any(key in lowered for key in CASE_ALIASES[field])

    @property
    def has_product_entries_column(self) -> bool:
        """表头里有没有「产品文档条目」列（用例锚点）。"""
        return self._has("productDocEntriesRaw")

    @property
    def has_review_column(self) -> bool:
        """表头里有没有评审状态列（没有时页面不能回写评审）。"""
        return self._has("reviewStatus")


def read_table(path: Path) -> "CaseTable":
    """整表读取：表头 + 逐行映射（跳过空白行；缺 case_id 列抛 ``ValueError``）。"""
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream, strict=True)
        headers = [cell(value) for value in reader.fieldnames or []]
        lowered = [item.lower() for item in headers]
        if not any(key in lowered for key in CASE_ALIASES["caseId"]):
            raise ValueError("CSV 缺少 case_id 列")
        rows: list[dict[str, Any]] = []
        previous_line = reader.line_num
        for raw in reader:
            line = previous_line + 1
            previous_line = reader.line_num
            if not any(cell(value) for key, value in raw.items() if key is not None):
                continue
            row: dict[str, Any] = normalize_row(raw)
            row["_line"] = line
            rows.append(row)
    return CaseTable(path=path, headers=headers, rows=rows)


def read_rows(path: Path) -> Iterator[dict[str, Any]]:
    """逐行产出 ``{...(别名映射后的字段), "_line": 行号}``（``read_table`` 的惰性外壳）。"""
    yield from read_table(path).rows
