"""只读比较当前产品文档与基线分支版本。"""
from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from security.paths import ensure_within

from dev_workbench.collaboration import _baseline_ref, _clean, _repo_root, _run
from dev_workbench.product_docs import _frontmatter

MAX_PATCH = 160_000
MAX_VERSION_BYTES = 512 * 1024
DEFAULT_BASELINE = "master"
COMMIT = re.compile(r"^[0-9a-fA-F]{4,64}$")


def document_baseline(context: Any, relative_path: str) -> dict[str, Any]:
    project = Path(getattr(context, "project_dir")).resolve()
    relative = (relative_path or "").replace("\\", "/").strip()
    if not relative:
        return {"available": False, "path": "", "baseline": "", "exists": False, "version": "", "status": "", "changed": False, "patch": "", "errors": ["缺少文档路径"]}
    try:
        target = ensure_within(project / relative, project, label="产品文档")
    except ValueError:
        return {"available": False, "path": relative, "baseline": "", "exists": False, "version": "", "status": "", "changed": False, "patch": "", "errors": ["文档路径越界"]}
    if not target.is_file():
        return {"available": False, "path": relative, "baseline": "", "exists": False, "version": "", "status": "", "changed": False, "patch": "", "errors": ["文档不存在"]}
    manifest = getattr(context, "manifest", None) or {}
    config = manifest.get("collaboration") if isinstance(manifest, dict) else {}
    baseline = str((config or {}).get("baseline_branch") or DEFAULT_BASELINE).strip() or DEFAULT_BASELINE
    root, error = _repo_root(project)
    if root is None:
        return {"available": False, "path": relative, "baseline": baseline, "exists": False, "version": "", "status": "", "changed": False, "patch": "", "errors": [error]}
    try:
        git_relative = target.relative_to(root).as_posix()
    except ValueError:
        return {"available": False, "path": relative, "baseline": baseline, "exists": False, "version": "", "status": "", "changed": False, "patch": "", "errors": ["文档不在 Git 仓库内"]}
    base_ref, base_error = _baseline_ref(root, baseline)
    if not base_ref:
        return {"available": False, "path": relative, "baseline": baseline, "exists": False, "version": "", "status": "", "changed": False, "patch": "", "errors": [base_error]}
    base_text, show_error = _run(root, ["show", f"{base_ref}:{git_relative}"])
    if base_text is None:
        return {"available": True, "path": relative, "baseline": baseline, "exists": False, "version": "", "status": "", "changed": True, "patch": "", "errors": [show_error]}
    meta, _, _, _ = _frontmatter(base_text)
    patch, diff_error = _run(root, ["diff", "--no-color", "--no-ext-diff", "--unified=3", base_ref, "--", git_relative])
    if patch is None:
        return {"available": False, "path": relative, "baseline": baseline, "exists": True, "version": _clean((meta or {}).get("version")), "status": _clean((meta or {}).get("status")), "changed": False, "patch": "", "errors": [diff_error]}
    truncated = len(patch) > MAX_PATCH
    return {
        "available": True,
        "path": relative,
        "baseline": baseline,
        "exists": True,
        "version": _clean((meta or {}).get("version")),
        "status": _clean((meta or {}).get("status")),
        "changed": bool(patch.strip()),
        "patch": (patch[:MAX_PATCH] + "\n…（diff 已截断）") if truncated else patch,
        "truncated": truncated,
        "errors": [],
    }


def document_version(context: Any, relative_path: str, commit: str) -> dict[str, Any]:
    """读取单篇文档在某个提交中的只读正文，不 checkout。"""
    project = Path(getattr(context, "project_dir")).resolve()
    relative = (relative_path or "").replace("\\", "/").strip()
    revision = (commit or "").strip()
    if not relative:
        return {"available": False, "path": "", "commit": "", "content": "", "truncated": False, "errors": ["缺少文档路径"]}
    if not COMMIT.fullmatch(revision):
        return {"available": False, "path": relative, "commit": revision, "content": "", "truncated": False, "errors": ["提交号不合法"]}
    try:
        target = ensure_within(project / relative, project, label="产品文档")
    except ValueError:
        return {"available": False, "path": relative, "commit": revision, "content": "", "truncated": False, "errors": ["文档路径越界"]}
    root, error = _repo_root(project)
    if root is None:
        return {"available": False, "path": relative, "commit": revision, "content": "", "truncated": False, "errors": [error]}
    try:
        git_relative = target.relative_to(root).as_posix()
    except ValueError:
        return {"available": False, "path": relative, "commit": revision, "content": "", "truncated": False, "errors": ["文档不在 Git 仓库内"]}
    resolved, resolve_error = _run(root, ["rev-parse", "--verify", f"{revision}^{{commit}}"])
    if not resolved:
        return {"available": False, "path": relative, "commit": revision, "content": "", "truncated": False, "errors": [_clean(resolve_error)]}
    content, show_error = _run(root, ["show", f"{resolved}:{git_relative}"])
    if content is None:
        return {"available": False, "path": relative, "commit": revision, "content": "", "truncated": False, "errors": [_clean(show_error)]}
    encoded = content.encode("utf-8")
    truncated = len(encoded) > MAX_VERSION_BYTES
    return {
        "available": True,
        "path": relative,
        "commit": resolved,
        "content": encoded[:MAX_VERSION_BYTES].decode("utf-8", errors="ignore") if truncated else content,
        "truncated": truncated,
        "errors": [],
    }
