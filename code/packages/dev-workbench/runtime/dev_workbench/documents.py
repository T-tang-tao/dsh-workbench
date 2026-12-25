"""Read-only projection of project Markdown documents (product docs and module READMEs).

Product document discovery is independent of functional-case CSV selection.
Conventional project/module roots and explicitly declared design directories
remain confined to the project boundary.
"""
from __future__ import annotations

import os
from pathlib import Path
import re
from typing import Any

from security.paths import ensure_within

_IGNORED = {".git", ".cache", ".pytest_cache", ".mypy_cache", ".ruff_cache", "__pycache__", ".venv", "venv", "node_modules", "allure-report", "allure-results"}
_SUFFIXES = (".md", ".markdown")
MAX_DOCUMENT_BYTES = 512 * 1024
MAX_DOCUMENTS = 500
_FRONTMATTER_TITLE = re.compile(r"^title:\s*(.+?)\s*$", re.MULTILINE)
_HEADING = re.compile(r"^#\s+(.+?)\s*$", re.MULTILINE)
_NUMBERED_DIR = re.compile(r"^\d+\s*[-_.、]\s*")


def _text(value: Any) -> str:
    return value.strip() if isinstance(value, str) else ""


def _declarations(context) -> list[dict[str, Any]]:
    """Module declarations from the requirement ledger, mirroring assets.asset_view."""
    from workbench.catalog import _catalog_requirements_path
    from workbench.io import load_data

    project = context.project_dir
    path = ensure_within(_catalog_requirements_path(project), project, label="assets.requirements")
    data = load_data(path, {}) or {}
    declarations = data.get("modules", []) if isinstance(data, dict) else []
    return [module for module in declarations if isinstance(module, dict)] if isinstance(declarations, list) else []


def document_roots(context, errors: list[str]) -> list[Path]:
    """Project docs plus every module docs declaration, honouring assets.designs overrides."""
    project = context.project_dir
    roots: set[Path] = {project / "docs"}
    for module in _declarations(context):
        raw = _text(module.get("docs"))
        if not raw:
            continue
        # 与 _module_index 一致：台账里历史遗留的越界 docs 不该让整页扫描报错。
        # 写入口（create_module / write_ledger）已拦住新的越界值，这里只做容错兜底。
        try:
            path = ensure_within(project / raw, project, label="module.docs")
        except ValueError:
            errors.append(f"模块 docs 越界，已跳过: {raw}")
            continue
        roots.add(path if path.is_dir() else path.parent)
    assets = context.manifest.get("assets") or {}
    declared = assets.get("designs", assets.get("functional_cases"))
    configured_roots: set[Path] = set()
    if declared is not None:
        values = declared if isinstance(declared, list) else [declared]
        if any(not isinstance(item, str) or not item.strip() for item in values):
            raise ValueError("assets.designs 必须是项目内路径或路径数组")
        configured_roots = {ensure_within(project / item, project, label="assets.designs") for item in values}
        roots.update(configured_roots)
    archive_root = context.output_dir.resolve()
    separate_archive = archive_root != project.resolve()
    resolved: list[Path] = []
    for root in sorted(roots):
        if root in configured_roots and not root.exists():
            errors.append(f"assets.designs 指定的功能设计来源不存在: {root.relative_to(project).as_posix()}")
            continue
        if not root.is_dir():
            continue
        relative = root.relative_to(project)
        if (separate_archive and root.is_relative_to(archive_root)) or any(part.lower() in _IGNORED for part in relative.parts):
            continue
        resolved.append(root)
    return resolved


def _frontmatter_title(content: str) -> str:
    """Frontmatter 里的 title 是文档自报的名字，优先于正文一级标题。

    只在前 4 KB 的 frontmatter 块内查找：正文里出现的 `title:` 不是元数据。
    """
    if not content.startswith("---"):
        return ""
    close = content.find("\n---", 3)
    block = content[: close if close != -1 else len(content)]
    match = _FRONTMATTER_TITLE.search(block)
    return _text(match.group(1)) if match else ""


def _title(content: str, path: Path) -> str:
    front = _frontmatter_title(content)
    if front:
        return front.strip('"\'')
    heading = _HEADING.search(content)
    if heading:
        return _text(heading.group(1))
    # 标题退化成文件名时补上所在目录：两个模块的「产品文档.md」
    # 否则在文档树、CLI 与 Agent 视图里都同名，无法分辨打开的是哪一份。
    folder = _NUMBERED_DIR.sub("", path.parent.name) if path.parent.name else ""
    return f"{path.stem}（{folder}）" if folder and folder != path.stem else path.stem


def _read(project: Path, path: Path) -> str:
    with open(ensure_within(path, project, label="document"), "rb") as stream:
        return stream.read(MAX_DOCUMENT_BYTES).decode("utf-8-sig", errors="replace")


def _module_index(context) -> dict[str, str]:
    """Map a project-relative directory to its module id, for grouping documents."""
    index: dict[str, str] = {}
    for module in _declarations(context):
        identity = _text(module.get("module_id"))
        raw = _text(module.get("docs"))
        if not identity or not raw:
            continue
        try:
            path = ensure_within(context.project_dir / raw, context.project_dir, label="module.docs")
        except ValueError:
            continue
        base = path if path.is_dir() else path.parent
        index[base.relative_to(context.project_dir).as_posix()] = identity
    return index


def _module_of(relative: str, documents_dir: str, index: dict[str, str]) -> str:
    best = ""
    owner = ""
    for directory, identity in index.items():
        if (relative == directory or relative.startswith(directory + "/")) and len(directory) > len(best):
            best, owner = directory, identity
    if owner:
        return owner
    parts = relative.split("/")
    return documents_dir if len(parts) == 1 else parts[0]


def list_documents(context) -> dict[str, Any]:
    """List every readable Markdown document under the design roots."""
    project = context.project_dir
    errors: list[str] = []
    warnings: list[str] = []
    roots = document_roots(context, errors)
    index = _module_index(context)
    archive_root = context.output_dir.resolve()
    separate_archive = archive_root != project.resolve()
    found: list[dict[str, Any]] = []
    seen: set[str] = set()
    for root in roots:
        for directory, children, names in os.walk(root, followlinks=False):
            current = ensure_within(directory, project, label="document directory")
            children[:] = [name for name in children if name.lower() not in _IGNORED and not (current / name).is_symlink()
                           and (not separate_archive or (current / name).resolve() != archive_root)]
            for name in names:
                if not name.lower().endswith(_SUFFIXES):
                    continue
                candidate = current / name
                if candidate.is_symlink():
                    continue
                path = ensure_within(candidate, project, label="document")
                relative = path.relative_to(project).as_posix()
                if relative in seen:
                    continue
                seen.add(relative)
                try:
                    stat = path.stat()
                except OSError:
                    continue
                head = _read(project, path)
                found.append({"path": relative, "title": _title(head, path), "module": _module_of(relative, "docs", index),
                              "bytes": stat.st_size, "mtime": int(stat.st_mtime)})
    found.sort(key=lambda item: (item["module"], item["path"]))
    if len(found) > MAX_DOCUMENTS:
        warnings.append(f"项目文档超过 {MAX_DOCUMENTS} 篇，只列出前 {MAX_DOCUMENTS} 篇")
        found = found[:MAX_DOCUMENTS]
    if not found and not errors:
        # F604：只说「没有 Markdown」会让用户误以为项目里什么都没有——项目往往已有
        # 需求台账、缺陷台账等 yaml 资产。这里把扫描过的目录一并列出，并说明文档格式要求。
        scanned = "、".join(root.relative_to(project).as_posix() for root in roots) or "项目根"
        warnings.append(f"项目内没有可浏览的 Markdown 文档（已扫描：{scanned}）；产品文档需要 .md 文件，需求台账与缺陷台账等 yaml 资产不计入文档列表")
    return {"projectId": context.project_id, "roots": [root.relative_to(project).as_posix() for root in roots],
            "documents": found, "errors": list(dict.fromkeys(errors)), "warnings": list(dict.fromkeys(warnings))}


def read_document(context, request: dict[str, Any]) -> dict[str, Any]:
    """Read one document by its project-relative POSIX path."""
    project = context.project_dir
    raw = _text(request.get("path"))
    if not raw:
        raise ValueError("document path is required")
    relative = Path(raw.replace("\\", "/"))
    if relative.is_absolute() or ".." in relative.parts:
        raise ValueError("document path must stay inside the project")
    if relative.suffix.lower() not in _SUFFIXES:
        raise ValueError("document path must be a Markdown file")
    path = ensure_within(project / relative, project, label="document")
    if path.is_symlink():
        raise ValueError("document must not be a symbolic link")
    if not path.is_file():
        raise ValueError(f"document not found: {relative.as_posix()}")
    stat = path.stat()
    with open(path, "rb") as stream:
        payload = stream.read(MAX_DOCUMENT_BYTES + 1)
    truncated = len(payload) > MAX_DOCUMENT_BYTES
    content = payload[:MAX_DOCUMENT_BYTES].decode("utf-8-sig", errors="replace")
    return {"path": relative.as_posix(), "title": _title(content, path), "content": content, "truncated": truncated,
            "bytes": stat.st_size, "mtime": int(stat.st_mtime)}
