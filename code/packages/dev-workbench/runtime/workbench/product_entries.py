"""产品文档条目 ID 的唯一实现（正则、定义位置扫描、引用解析）。

三条口径都只在这里定义一次，其它模块一律 import：

* **合法 ID**：``F-01`` / ``BR-001`` / ``PERM-02`` / ``Q-03``（见 :data:`ENTRY_ID`）。
  功能用例 CSV 的「产品文档条目」列、audit 的存在性校验、lint 的 PD5 判定
  共用这一个正则；两处各写一份就会出现「lint 认、audit 不认」的分裂。
* **定义位置**：表格首列单元格、加粗小标题开头的 ID。正文里的引用不算定义，
  所以引用一个 ``BR-04`` 永远不会被当成重复定义（PD5 的历史坑）。
* **引用写法**：功能用例一格里写多个条目，用分号分隔（``;`` 或 ``；``）；
  逗号与空格留给同一格里其它说明文字，不参与切分。
"""
from __future__ import annotations

import re

#: 合法条目 ID：F-01 / BR-001 / PERM-02 / Q-03。
ENTRY_ID = re.compile(r"^(?:F|BR|PERM|Q)-\d{2,3}$")
#: 看起来像条目 ID 但格式不合法的定义单元格（F-1 / BR-0012 / Q-xx）。
LOOSE_ENTRY_ID = re.compile(r"^(?:F|BR|PERM|Q)-\S*$")
#: 加粗小标题，如 ``**A. 角色 × 对象 × 操作**``。
BOLD_SUBHEADING = re.compile(r"^\s*\*\*(?P<title>[^*]+?)\*\*")
#: 小标题里 ID 与说明文字的分界（``F-01 登录`` 只取 ``F-01``）。
TITLE_SEPARATOR = re.compile(r"[\s：:（(、,，]")
#: 功能用例单元格的多条目分隔符（分号，全角半角各一）。
ENTRY_SEPARATOR = re.compile(r"[;；]")


def is_entry_id(value: object) -> bool:
    """``value`` 是否是一个合法条目 ID（去空白后整串匹配）。"""
    return isinstance(value, str) and bool(ENTRY_ID.match(value.strip()))


def entry_definitions(body: str) -> tuple[list[str], list[str]]:
    """收集定义位置上的条目 ID，返回 ``(known, malformed)``。

    只认表格首列与加粗小标题开头：正文引用、变更记录里的引用都不算定义。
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


def entry_ids(body: str) -> list[str]:
    """模块内被定义过的条目 ID，按首次出现顺序去重。"""
    known, _ = entry_definitions(body)
    return list(dict.fromkeys(known))


def parse_entry_refs(value: object) -> list[str]:
    """把功能用例的一格「产品文档条目」拆成 ID 列表。

    分号分隔、去空白、丢掉空段；不做格式校验——格式不合法要由调用方报错，
    悄悄丢掉会让「写错了但没人发现」重新出现。
    """
    if not isinstance(value, str):
        return []
    return [item.strip() for item in ENTRY_SEPARATOR.split(value) if item.strip()]
