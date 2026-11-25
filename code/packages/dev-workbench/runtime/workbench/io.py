from __future__ import annotations

import json
import os
import secrets
import time
from contextlib import contextmanager
from contextvars import ContextVar
from copy import deepcopy
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Iterator

import yaml

LOCK_RETRIES = 5
LOCK_RETRY_DELAY = 0.05
# 进程被强杀时同目录临时文件不会被 finally 清理；超过该年龄的 .tmp-* 由下一次写入顺手清掉。
STALE_TMP_SECONDS = 3600


def utc_now() -> str:
    """UTC 秒精度时间戳（``...Z``），写协议统一的时间格式。"""

    return datetime.now(timezone.utc).replace(microsecond=0).strftime("%Y-%m-%dT%H:%M:%SZ")


class WriteError(Exception):
    """结构化写失败：携带机器可读 code 与结构化 detail。

    code ∈ CONFLICT | FROZEN | VALIDATION | REVISION_REQUIRED | NOT_FOUND | LOCKED
    """

    def __init__(self, code: str, message: str = "", detail: dict[str, Any] | None = None) -> None:
        self.code = code
        self.message = message or code
        self.detail: dict[str, Any] = dict(detail or {})
        super().__init__(f"{self.code}: {self.message}")

    def to_dict(self) -> dict[str, Any]:
        return {"code": self.code, "message": self.message, "detail": self.detail}


class FidelityDumper(yaml.SafeDumper):
    """SafeDumper 变体：含换行的字符串按块标量（|）输出，序列缩进 2 空格。

    PyYAML 默认把块序列渲染成「与父键同列」的无缩进形式（``key:\\n- item``），
    而仓库台账统一用 ``  - item``。强制缩进后回写 diff 只落在真正变化的行上。
    """

    def increase_indent(self, flow: bool = False, indentless: bool = False) -> Any:
        return super().increase_indent(flow, False)


def _represent_str(dumper: yaml.SafeDumper, data: str) -> yaml.Node:
    style = "|" if "\n" in data else None
    return dumper.represent_scalar("tag:yaml.org,2002:str", data, style=style)


FidelityDumper.add_representer(str, _represent_str)


def dump_yaml(data: Any) -> str:
    """把数据 dump 成 UTF-8 友好的 YAML 文本（LF 结尾，块标量保真）。"""

    return yaml.dump(
        data,
        Dumper=FidelityDumper,
        allow_unicode=True,
        sort_keys=False,
        width=120,
        default_flow_style=False,
    )


def _clean_stale_temps(directory: Path) -> None:
    """清掉崩溃/强杀遗留的 ``.tmp-*``（只处理超过 STALE_TMP_SECONDS 的）。"""

    try:
        now = time.time()
        candidates = list(directory.glob(".tmp-*"))
    except OSError:
        return
    for candidate in candidates:
        try:
            if now - candidate.stat().st_mtime < STALE_TMP_SECONDS:
                continue
            candidate.unlink()
        except OSError:
            continue


def atomic_write_text(path: Path, text: str) -> None:
    """同目录临时文件 + fsync + os.replace 的原子写；Windows 占用时重试 5×50ms。"""

    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    _clean_stale_temps(path.parent)
    tmp = path.parent / f".tmp-{secrets.token_hex(4)}"
    try:
        with tmp.open("w", encoding="utf-8", newline="\n") as handle:
            handle.write(text)
            handle.flush()
            os.fsync(handle.fileno())
        for attempt in range(LOCK_RETRIES):
            try:
                os.replace(tmp, path)
                return
            except PermissionError:
                if attempt + 1 >= LOCK_RETRIES:
                    raise WriteError(
                        "LOCKED",
                        f"目标文件被占用，替换失败：{path}",
                        {"path": str(path)},
                    ) from None
                time.sleep(LOCK_RETRY_DELAY)
    finally:
        if tmp.exists():
            try:
                tmp.unlink()
            except OSError:
                pass


def _plain(value: Any) -> Any:
    """把 YAML 隐式类型（``date`` / ``datetime``）还原成 ISO 字符串。

    台账里写成 ``date: 2026-10-30`` 的行会被 PyYAML 解析成 ``date`` 对象，
    任何 ``json.dumps`` 都会抛 TypeError，也与 data-model 4.3「时间必须是字符串」
    的契约冲突。读取侧统一转回字符串；写入侧由 ``dump_yaml`` 负责加引号。
    """

    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, dict):
        return {key: _plain(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_plain(item) for item in value]
    return value


# PyYAML 安装 libyaml 时 CSafeLoader 比纯 Python SafeLoader 快 5–10 倍；语义仍是
# SafeLoader 的受限标签集，不引入任意对象构造。没有 libyaml 的环境自动退回。
_YAML_LOADER = getattr(yaml, "CSafeLoader", yaml.SafeLoader)


def _parse_yaml(text: str) -> Any:
    return yaml.load(text, Loader=_YAML_LOADER)


_READ_SNAPSHOT: ContextVar[dict[tuple[str, int, int, int], Any] | None] = ContextVar("workbench_read_snapshot", default=None)


@contextmanager
def read_snapshot() -> Iterator[None]:
    """一次只读请求内的文件快照缓存。

    页面投影经常在同一个请求里反复读取同一批台账（catalog、audit、门禁、产品文档、
    自动化与影响分析）；解析 YAML 是主要成本，而不是读取字节。缓存按
    ``路径 + inode 时间 + 大小`` 标识，命中时返回深拷贝，避免调用方修正字段时污染
    其它读取方。写入路径不进入该作用域，写后仍按真实文件重新读取。
    """

    token = _READ_SNAPSHOT.set({})
    try:
        yield
    finally:
        _READ_SNAPSHOT.reset(token)


def _snapshot_key(path: Path) -> tuple[str, int, int, int] | None:
    try:
        metadata = path.stat()
    except OSError:
        return None
    return str(path), metadata.st_mtime_ns, metadata.st_ctime_ns, metadata.st_size


def load_data(path: Path, default: Any = None) -> Any:
    cache = _READ_SNAPSHOT.get()
    key = _snapshot_key(path) if cache is not None else None
    if key is not None and key in cache:
        return deepcopy(cache[key])
    if not path.exists():
        return default
    try:
        text = path.read_text(encoding="utf-8")
    except UnicodeDecodeError as error:
        raise ValueError(f"{path} 不是 UTF-8 文本：{error}") from None
    if path.suffix.lower() == ".json":
        try:
            result = json.loads(text)
        except json.JSONDecodeError as error:
            raise ValueError(f"{path}:{error.lineno}:{error.colno} JSON 解析失败：{error.msg}") from None
    else:
        try:
            result = _plain(_parse_yaml(text))
        except yaml.YAMLError as error:
            mark = getattr(error, "problem_mark", None)
            where = f":{mark.line + 1}:{mark.column + 1}" if mark is not None else ""
            problem = getattr(error, "problem", None) or error
            raise ValueError(f"{path}{where} YAML 解析失败：{problem}") from None
    if cache is not None and key is not None:
        cache[key] = deepcopy(result)
    return result


def write_json(path: Path, data: Any) -> None:
    atomic_write_text(path, json.dumps(data, ensure_ascii=False, indent=2))


def write_yaml(path: Path, data: Any) -> None:
    atomic_write_text(path, dump_yaml(data))
