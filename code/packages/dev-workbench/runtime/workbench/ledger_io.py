"""台账读写与行定位：把 YAML 落盘、回读校验、行查找从协议管线里分离。

只处理「文件 ↔ dict」和「dict ↔ row」，不含锁、CAS、幂等、journal —— 那些在
:mod:`workbench.write_protocol`。``_dump_yaml`` 仍经 ``workbench.writes`` 门面
回读，保持既有测试对 ``dump_yaml`` 打桩的语义。
"""
from __future__ import annotations

import hashlib
import sys
from pathlib import Path
from typing import Any, Iterable

from .io import WriteError, atomic_write_text, dump_yaml, load_data


def _dump_yaml(data: Any) -> str:
    """经 ``workbench.writes`` 门面解析 ``dump_yaml``，保留模块级打桩语义。"""

    import sys

    facade = sys.modules.get("workbench.writes")
    patched = getattr(facade, "dump_yaml", None) if facade is not None else None
    return (patched or dump_yaml)(data)


def _sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _restore(path: Path, text_before: str | None) -> None:
    try:
        if text_before is None:
            path.unlink(missing_ok=True)
        else:
            atomic_write_text(path, text_before)
    except OSError:
        pass


def _verify_written(path: Path, expected: dict[str, Any]) -> None:
    try:
        reloaded = load_data(path, None)
    except Exception as exc:  # YAML 被写成非法文档时同样要回滚，不能半途抛栈
        raise WriteError(
            "VALIDATION",
            f"写入后回读失败，已按备份恢复：{exc}",
            {"path": str(path)},
        ) from exc
    if reloaded != expected:
        raise WriteError(
            "VALIDATION",
            "写入后回读校验失败，已按备份恢复",
            {"path": str(path)},
        )


def _load_ledger(path: Path, key: str) -> dict[str, Any]:
    try:
        data = load_data(path, None)
    except ValueError as error:
        # 损坏台账要按写协议错误码返回，而不是漏成裸 ValueError（CLI 会退化成 exit 2）。
        raise WriteError(
            "VALIDATION",
            f"台账无法解析：{path}",
            {"path": str(path), "reason": str(error)},
        ) from None
    if not isinstance(data, dict):
        data = {}
    if not isinstance(data.get(key), list):
        data[key] = []
    return data


def _rows(data: dict[str, Any], key: str) -> list[dict[str, Any]]:
    rows = data.get(key)
    return rows if isinstance(rows, list) else []


def _match_row(rows: Iterable[Any], id_field: str, entity_id: str) -> dict[str, Any] | None:
    for row in rows:
        if isinstance(row, dict) and str(row.get(id_field) or "") == entity_id:
            return row
    return None


def _revision(row: dict[str, Any]) -> int:
    try:
        return int(row.get("revision") or 0)
    except (TypeError, ValueError):
        return 0


def _expected_revision(value: Any) -> int | None:
    if value is None or value == "":
        return None
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise WriteError(
            "VALIDATION",
            f"expectedRevision 必须是非负整数：{value!r}",
            {"errors": [{"field": "expectedRevision", "code": "invalid_type", "message": "expectedRevision 必须是非负整数"}]},
        )
    return int(value)


def canonical_module_value(project: Path | str, value: Any) -> Any:
    """把模块显示名收敛成模块 ID（orders），未声明模块原样保留。

    assets 投影（dev_workbench/assets.py）已做同样的归一；这里再兜一层，
    避免页面下拉里同时存在「订单」与「orders」时，写入落成显示名并让模块树
    冒出幽灵模块。
    """
    if not isinstance(value, str):
        return value
    text_value = value.strip()
    if not text_value:
        return value
    from .requirements import load_requirements_ledger

    try:
        _, data = load_requirements_ledger(project)
    except Exception:
        return value
    declared: dict[str, str] = {}
    for item in data.get("modules") or []:
        if not isinstance(item, dict):
            continue
        module_id = str(item.get("module_id") or "").strip()
        name = str(item.get("name") or "").strip()
        if module_id and name:
            declared[name] = module_id
    return declared.get(text_value, value)
