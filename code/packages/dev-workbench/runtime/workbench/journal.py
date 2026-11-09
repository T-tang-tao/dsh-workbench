"""写操作 journal：追加、按月轮转归档、幂等重放查找。

从 ``writes.py`` 抽出。``JOURNAL_MAX_BYTES`` / ``JOURNAL_KEEP_LINES`` 的读取刻意
经 :func:`_facade_attr` 回读 ``workbench.writes`` 门面属性：历史契约与既有测试会把
``writes`` 当作模块级配置入口直接打桩（``monkeypatch.setattr(writes, ...)``），
常量搬走后若只读本模块全局，桩会静默失效。这是刻意的兼容 shim，勿删。
"""
from __future__ import annotations

import copy
import json
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .io import atomic_write_text

IDEMPOTENCY_WINDOW = 500

JOURNAL_FILE_NAME = "writes.jsonl"
JOURNAL_MAX_BYTES = 1024 * 1024
JOURNAL_KEEP_LINES = 500

# journal 读缓存：(主文件 + 最近两段归档) 的 (path, mtime_ns, size) 指纹 → 已解析条目。
# 幂等重放检查每次写入都要读 journal，全量重解析是纯浪费；用指纹命中即可跳过解析。
# 任何一次 _append_journal 都会主动失效本项目的缓存，因此不会读到过期数据
# （外部手改 journal 也会改变 mtime/size，同样自然失效）。
_CACHE_LOCK = threading.Lock()
_CACHE: dict[str, tuple[tuple[tuple[str, int, int], ...], list[dict[str, Any]]]] = {}


def _journal_signature(path: Path) -> tuple[tuple[str, int, int], ...]:
    """主 journal 与最近两段归档的文件指纹；任一文件变化都会让缓存失效。"""

    try:
        archives = sorted(path.parent.glob("writes-archive-*.jsonl"))[-2:]
    except OSError:
        archives = []
    signature: list[tuple[str, int, int]] = []
    for item in [*archives, path]:
        try:
            stat = item.stat()
        except OSError:
            signature.append((str(item), -1, -1))
            continue
        signature.append((str(item), stat.st_mtime_ns, stat.st_size))
    return tuple(signature)


def _invalidate_journal_cache(path: Path) -> None:
    key = str(path)
    with _CACHE_LOCK:
        _CACHE.pop(key, None)


def journal_path(project: Path | str) -> Path:
    """返回 ``<project>/.index/writes.jsonl``。"""

    return Path(project).resolve() / ".index" / JOURNAL_FILE_NAME


def _read_journal(project: Path) -> list[dict[str, Any]]:
    """读主 journal 与最近两个轮转归档段（归档在前，时间顺序与写入一致）。

    命中缓存时直接返回条目列表的浅拷贝：条目本身按只读约定使用，调用方（幂等重放）
    需要修改时会自行深拷贝。
    """

    path = journal_path(project)
    cache_key = str(path)
    signature = _journal_signature(path)
    with _CACHE_LOCK:
        cached = _CACHE.get(cache_key)
    if cached is not None and cached[0] == signature:
        return list(cached[1])
    archives = [entry[0] for entry in signature[:-1]]
    texts: list[str] = []
    for archive in archives:
        try:
            texts.append(Path(archive).read_text(encoding="utf-8"))
        except OSError:
            continue
    if path.exists():
        try:
            texts.append(path.read_text(encoding="utf-8"))
        except OSError:
            pass
    entries: list[dict[str, Any]] = []
    for text in texts:
        for line in text.splitlines()[-IDEMPOTENCY_WINDOW:]:
            line = line.strip()
            if not line:
                continue
            try:
                entry = json.loads(line)
            except json.JSONDecodeError:
                continue
            if isinstance(entry, dict):
                entries.append(entry)
    with _CACHE_LOCK:
        _CACHE[cache_key] = (signature, entries)
    return list(entries)


def _append_journal(project: Path, entry: dict[str, Any]) -> None:
    path = journal_path(project)
    existing = ""
    if path.exists():
        try:
            existing = path.read_text(encoding="utf-8")
        except OSError:
            existing = ""
    if existing and not existing.endswith("\n"):
        existing += "\n"
    if len(existing.encode("utf-8")) > _journal_max_bytes():
        existing = _rotate_journal(path, existing)
    line = json.dumps(entry, ensure_ascii=False, separators=(",", ":"))
    atomic_write_text(path, f"{existing}{line}\n")
    _invalidate_journal_cache(path)

def journal_archive_path(project: Path | str, stamp: str | None = None) -> Path:
    """轮转后的归档段：``.index/writes-archive-<YYYYMM>.jsonl``。"""

    base = journal_path(project).parent
    month = stamp or datetime.now(timezone.utc).strftime("%Y%m")
    return base / f"writes-archive-{month}.jsonl"

def _rotate_journal(path: Path, existing: str) -> str:
    """把超出上限的旧行搬进归档段，主文件只留最近 JOURNAL_KEEP_LINES 行。"""

    lines = [line for line in existing.splitlines() if line.strip()]
    keep_lines = _journal_keep_lines()
    if len(lines) <= keep_lines:
        return existing
    moved, keep = lines[:-keep_lines], lines[-keep_lines:]
    archive = journal_archive_path(path.parent.parent)
    try:
        previous = archive.read_text(encoding="utf-8") if archive.exists() else ""
    except OSError:
        previous = ""
    if previous and not previous.endswith("\n"):
        previous += "\n"
    atomic_write_text(archive, f"{previous}{chr(10).join(moved)}\n")
    return chr(10).join(keep) + "\n"

def _find_idempotent(
    project: Path,
    key: str,
    *,
    entity: str,
    entity_id: str | None,
    op: str,
) -> dict[str, Any] | None:
    if not key:
        return None
    for entry in reversed(_read_journal(project)):
        if str(entry.get("idempotencyKey") or "") != key:
            continue
        if str(entry.get("entity") or "") != entity:
            continue
        if str(entry.get("op") or "") != op:
            continue
        if entity_id is not None and str(entry.get("entityId") or "") != entity_id:
            continue
        payload = entry.get("result")
        if not isinstance(payload, dict):
            payload = {
                "ok": True,
                "entity": entity,
                "entityId": str(entry.get("entityId") or ""),
                "revision": int(entry.get("toRevision") or 0),
            }
        payload.setdefault("row", {})
        replayed = copy.deepcopy(payload)
        replayed["replayed"] = True
        return replayed
    return None

def _facade_attr(name: str, default: Any) -> Any:
    """回读 ``workbench.writes`` 门面上的同名属性，保证模块级配置打桩仍然生效。

    全部模块加载完成后门面才存在，因此用 ``sys.modules`` 延迟查找，不在导入期取。
    """

    import sys

    facade = sys.modules.get("workbench.writes")
    if facade is None:
        return default
    return getattr(facade, name, default)


def _journal_max_bytes() -> int:
    return int(_facade_attr("JOURNAL_MAX_BYTES", JOURNAL_MAX_BYTES))


def _journal_keep_lines() -> int:
    return int(_facade_attr("JOURNAL_KEEP_LINES", JOURNAL_KEEP_LINES))

