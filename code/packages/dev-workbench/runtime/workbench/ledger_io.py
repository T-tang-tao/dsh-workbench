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


def header_comment_block(text: str | None) -> str:
    """取文件开头连续的 ``#`` 注释块（中间的 ``#`` 行不打散，末尾空行去掉）。

    只认「第一行就是注释」的块；一旦遇到第一条非注释、非空行就停止。因此台账
    中间节的注释（例如 requirements.yaml 里 ``changes:`` 之前那段）不在保留范围，
    这是有意的：给中间注释找锚点等于重写整份文件，收益不够。
    """

    if not text:
        return ""
    lines = text.splitlines()
    if not lines or not lines[0].lstrip().startswith("#"):
        return ""
    block: list[str] = []
    for line in lines:
        stripped = line.lstrip()
        if stripped.startswith("#"):
            block.append(line.rstrip())
            continue
        if not stripped:
            block.append("")
            continue
        break
    while block and not block[-1].strip():
        block.pop()
    return "\n".join(block)


def dump_ledger_text(data: Any, original: str | None = None) -> str:
    """dump 台账并把原文的文件头注释块原样回贴最前面。

    非头部注释不保留（``_dump_yaml`` 是整个 dict 重排），调用方不要把它当成
    「保留全部注释」。``original`` 为空时行为与 ``_dump_yaml`` 一致。
    """

    rendered = _dump_yaml(data)
    header = header_comment_block(original)
    return f"{header}\n\n{rendered}" if header else rendered


def header_comment_block_kept(original: str | None, rendered: str) -> bool:
    """渲染结果是否原样以原文件头部注释块开头。

    写入路径用它做「写后不变量」：原文有头部块而结果没有（或变了）就该整次失败，
    而不是把注释悄悄丢掉。
    """

    expected = header_comment_block(original)
    if not expected:
        return True
    return header_comment_block(rendered) == expected


LEDGER_HEADER_BODY_KEYS = ("modules", "requirements")

#: 新建台账写入的文件头注释块（写协议会原样保留；audit 会检查它没被丢掉）。
DEFAULT_LEDGER_HEADER = (
    "# 需求台账：由开发工作台维护，不要手工删除本注释块。\n"
    "# 写协议（含旧版运行时副本）会把它原样保留；缺头注释块会被审计判为错误。\n"
)


def ledger_header_problem(
    text: str | None, *, body_keys: tuple[str, ...] = LEDGER_HEADER_BODY_KEYS
) -> str | None:
    """检查「文件头注释块约定」，返回问题描述；合规返回 ``None``。

    约定（requirements.yaml 必须满足，见 code/docs/data-model.md 5.5）：

    * 第一行就是注释，且以 ``"# "`` 开头（裸 ``#`` 只允许出现在块中间做分隔）；
    * 注释块之后恰好一个空行；
    * 空行之后紧接台账正文（``modules:`` 或早期只有 ``requirements:`` 的形态）。

    这条是只读审计：它既拦「协议外直接改文件」，也拦「旧版写入副本把整块注释丢掉」
    这种部署漂移——两种情况写协议的写后不变量都看不到。
    """

    if text is None:
        return "台账不存在，无法确认文件头注释块"
    lines = text.splitlines()
    if not lines:
        return "台账为空，缺少文件头注释块"
    if not lines[0].startswith("# "):
        return "缺少文件头注释块（首行必须是「# …」注释）"
    index = 0
    while index < len(lines) and lines[index].lstrip().startswith("#"):
        index += 1
    if index >= len(lines) or lines[index].strip():
        return "文件头注释块之后缺少一个空行"
    expected = " 或 ".join(f"{key}:" for key in body_keys)
    if index + 1 >= len(lines):
        return f"文件头注释块之后缺少正文，期望 {expected}"
    body = lines[index + 1]
    if not body.strip():
        return "文件头注释块与正文之间只能有一个空行（当前多了一个空行）"
    if not body.strip().startswith(tuple(f"{key}:" for key in body_keys)):
        return f"文件头注释块之后应紧接 {expected}，实际是「{body.strip()[:40]}」"
    return None


def check_ledger_header(
    path: Path | str, *, body_keys: tuple[str, ...] = LEDGER_HEADER_BODY_KEYS
) -> str | None:
    """按路径读台账并检查文件头注释块约定；读不到文件也返回问题描述。"""

    target = Path(path)
    try:
        text = target.read_text(encoding="utf-8")
    except OSError as error:
        return f"台账无法读取：{error}"
    return ledger_header_problem(text, body_keys=body_keys)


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
