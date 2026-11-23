"""Project conventions and manifest revision kept on TEST_PROJECT.yaml."""
from __future__ import annotations

import hashlib
import os
from pathlib import Path
import tempfile
from typing import Any


# 项目约定三件套：(相对路径, 基准)。前两份落在项目根，模板落在资产目录。
PROJECT_CONVENTIONS = (
    ("README.md", "root"),
    ("AGENTS.md", "root"),
    ("docs/产品文档模板.md", "assets"),
)


def project_conventions(context) -> dict[str, Any]:
    """只读检查项目约定三件套是否齐备；任何异常都降级，不抛给页面。"""
    from security.paths import ensure_within

    try:
        root = Path(context.project_root)
        assets = Path(context.project_dir)
        present: list[str] = []
        missing: list[str] = []
        checked: list[str] = []
        for relative, base in PROJECT_CONVENTIONS:
            directory = root if base == "root" else assets
            target = ensure_within(directory / relative, directory, label=f"conventions.{relative}")
            checked.append(relative)
            (present if target.is_file() else missing).append(relative)
        return {"ok": not missing, "present": present, "missing": missing, "checked": checked}
    except Exception as exc:  # 路径越界、清单损坏等一律降级成「未就绪」
        return {"ok": False, "present": [], "missing": [], "checked": [], "error": f"项目约定检查失败：{exc}"}


def manifest_revision(path: Path) -> str:
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def _atomic_write(path: Path, raw: bytes, check) -> None:
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="wb", dir=path.parent, prefix=".project-", suffix=".tmp", delete=False) as stream:
            temporary = Path(stream.name)
            stream.write(raw)
            stream.flush()
            os.fsync(stream.fileno())
        # 与 environments.py 一致：发布前按字节复核 revision，挡住并发写入者。
        check()
        os.replace(temporary, path)
    finally:
        if temporary and temporary.exists():
            temporary.unlink()
