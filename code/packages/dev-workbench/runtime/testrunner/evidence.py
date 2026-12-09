"""运行证据辅助：把性能产物写到本次 run 的 artifacts 目录并 attach 到 result.json。"""

from __future__ import annotations

import hashlib
import logging
import os
import re
from pathlib import Path
from typing import Any

log = logging.getLogger("testrunner.evidence")

_SAFE = re.compile(r"[^A-Za-z0-9._-]+")


def output_dir() -> Path | None:
    raw = os.environ.get("TEST_OUTPUT_DIR")
    if not raw:
        return None
    path = Path(raw)
    return path if path.is_dir() else None


def case_dir(nodeid: str) -> Path | None:
    """为一次执行实例建立独立证据目录；同一 run 内不覆盖其他用例。"""
    root = output_dir()
    if root is None:
        return None
    digest = hashlib.sha1(nodeid.encode("utf-8")).hexdigest()[:8]
    name = _SAFE.sub("-", nodeid.rsplit("::", 1)[-1]).strip("-")[:48] or "case"
    directory = root / "artifacts" / f"{name}-{digest}"
    directory.mkdir(parents=True, exist_ok=True)
    return directory


def attach(recorder: Any, path: Path, root: Path | None = None) -> str:
    """把 artifact 的相对路径写进 recorder.attachments；失败只记日志，不影响测试结论。"""
    root = root or output_dir()
    if recorder is None or root is None:
        return ""
    try:
        relative = path.resolve().relative_to(root.resolve()).as_posix()
    except (ValueError, OSError):
        log.warning("evidence path is outside run output: %s", path)
        return ""
    try:
        recorder.attach(relative)
    except Exception:  # noqa: BLE001 - 证据失败不应掩盖原始测试结果
        log.warning("recorder.attach failed for %s", relative, exc_info=True)
        return ""
    return relative


def redact_text(value: str) -> str:
    try:
        from security.redaction import redact

        return redact(value)
    except Exception:  # noqa: BLE001 - 脱敏不可用时至少不阻断证据写入
        return value


def write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(redact_text(text), encoding="utf-8")


def copy_file(source: Path, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(source.read_bytes())
