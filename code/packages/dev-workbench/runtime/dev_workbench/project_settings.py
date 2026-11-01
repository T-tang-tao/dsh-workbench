"""Project-level settings kept on the project manifest (TEST_PROJECT.yaml)."""
from __future__ import annotations

import hashlib
import os
from pathlib import Path
import tempfile
from typing import Any, Mapping

import yaml


# 「整个项目都不需要开发」时用 none 一次性关掉方案与开发阶段。
DEVELOPMENT_MODES = ("required", "none")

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


def project_development(manifest: Mapping[str, Any]) -> str:
    """项目级开发开关：缺省与任何非法取值一律按 required 处理。"""
    project = manifest.get("project") if isinstance(manifest, Mapping) else None
    value = project.get("development") if isinstance(project, Mapping) else None
    return "none" if isinstance(value, str) and value.strip().lower() == "none" else "required"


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


def save_project_settings(context, payload: Mapping[str, Any]) -> dict[str, Any]:
    """写回 project.development；只改这一个键，其余键与顺序保持不变。"""
    raw_value = payload.get("development")
    development = raw_value.strip().lower() if isinstance(raw_value, str) else ""
    if development not in DEVELOPMENT_MODES:
        raise ValueError(f"project.development 必须是 {' 或 '.join(DEVELOPMENT_MODES)}")
    path = Path(context.manifest_path)
    expected = payload.get("expectedRevision")
    actual = manifest_revision(path)
    if isinstance(expected, str) and expected.strip() and expected != actual:
        raise ValueError(f"项目清单已变更，请刷新后重试（expected {expected}, actual {actual}）")
    data = yaml.safe_load(path.read_text(encoding="utf-8-sig"))
    if not isinstance(data, dict) or not isinstance(data.get("project"), dict):
        raise ValueError(f"{path} 缺少 project 对象")
    data["project"]["development"] = development
    raw = yaml.safe_dump(data, allow_unicode=True, sort_keys=False).encode("utf-8")

    def check() -> None:
        if manifest_revision(path) != actual:
            raise ValueError("项目清单已变更，请刷新后重试")

    _atomic_write(path, raw, check)
    return {"development": development, "revision": manifest_revision(path)}
