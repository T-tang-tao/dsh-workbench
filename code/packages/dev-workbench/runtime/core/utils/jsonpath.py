"""极简 JSON 取值（支持点路径与数组下标）。

示例：
    get_path({"body": {"code": "OK", "list": [{"id": 1}]}}, "body.code")  -> "OK"
    get_path(obj, "body.list[0].id")                                       -> 1
"""
from __future__ import annotations

import re
from typing import Any, Optional

_TOKEN = re.compile(r"([^.\[\]]+)|\[(\d+)\]")


def get_path(obj: Any, path: str) -> Any:
    """按点/下标路径取值；不存在返回 None（区分不了 'key 缺失' 与 '值为 None'，
    断言层用 exists 显式判定）。"""
    if not path:
        return obj
    cur: Any = obj
    for m in _TOKEN.finditer(path):
        key, idx = m.group(1), m.group(2)
        if idx is not None:
            if not isinstance(cur, (list, tuple)):
                return None
            i = int(idx)
            if i >= len(cur):
                return None
            cur = cur[i]
        else:
            if not isinstance(cur, dict) or key not in cur:
                return None
            cur = cur[key]
    return cur


def set_path(obj: Any, path: str, value: Any) -> None:
    """按路径写入（仅 dict 层级，数组下标只读，不创建）。"""
    parts = []
    for m in _TOKEN.finditer(path):
        parts.append(m.group(1) or f"[{m.group(2)}]")
    cur = obj
    for p in parts[:-1]:
        cur = cur[p]
    last = parts[-1]
    if last.startswith("["):
        cur[int(last[1:-1])] = value
    else:
        cur[last] = value
