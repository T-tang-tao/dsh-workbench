"""只读基线产品文档覆盖投影。

逐模块读取基线分支（``collaboration.baseline_branch``，缺省 ``master``）的
``产品文档.md``：``git show`` 不 checkout、不写 index、不复制正文。Git 不可用、
基线分支不存在或文档路径越界时逐模块降级为 ``unavailable``，页面不得把缺失
写成 0 或「已同步」。
"""
from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Mapping

from security.paths import ensure_within

from dev_workbench.collaboration import DEFAULT_BASELINE, _baseline_ref, _repo_root, _run
from dev_workbench.product_docs import (
    DOC_STATUSES,
    _declared_requirements,
    _frontmatter,
    _text,
    module_document_paths,
)

#: 基线投影里允许出现在状态列的值；其余一律视为非法 frontmatter。
BASELINE_STATES: tuple[str, ...] = tuple(DOC_STATUSES) + ("missing", "invalid", "unavailable")


def _row(module: Mapping[str, str], state: str, error: str = "") -> dict[str, Any]:
    return {
        "moduleId": module["moduleId"],
        "name": module["name"],
        "docPath": module["docPath"],
        "exists": state not in {"missing", "unavailable"},
        "state": state,
        "status": "",
        "version": "",
        "updated": "",
        "requirements": [],
        "error": error,
    }


def product_docs_baseline(context: Any) -> dict[str, Any]:
    """构建每个已声明模块在基线分支上的产品文档覆盖投影。"""
    project = Path(context.project_dir).resolve()
    manifest = getattr(context, "manifest", None) or {}
    collaboration = manifest.get("collaboration") if isinstance(manifest, Mapping) else {}
    baseline = str((collaboration or {}).get("baseline_branch") or DEFAULT_BASELINE).strip() or DEFAULT_BASELINE
    view: dict[str, Any] = {
        "projectId": getattr(context, "project_id", ""),
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "available": True,
        "baseline": baseline,
        "baselineRef": "",
        "modules": [],
        "errors": [],
        "warnings": [],
    }
    try:
        modules = module_document_paths(context)
    except Exception as exc:  # noqa: BLE001 - 投影失败只能降级，不能连累页面
        view["available"] = False
        view["errors"].append(f"基线产品文档检查不可用：{exc}")
        return view
    root, error = _repo_root(project)
    if root is None:
        view["available"] = False
        view["errors"].append(error)
        view["modules"] = [_row(module, "unavailable", error) for module in modules]
        return view
    base_ref, base_error = _baseline_ref(root, baseline)
    view["baselineRef"] = base_ref
    if not base_ref:
        view["available"] = False
        view["errors"].append(base_error)
        view["modules"] = [_row(module, "unavailable", base_error) for module in modules]
        return view
    for module in modules:
        row = _row(module, "missing")
        try:
            target = ensure_within(project / module["docPath"], project, label="产品文档")
        except ValueError:
            row["state"] = "unavailable"
            row["error"] = "产品文档路径越界"
            view["modules"].append(row)
            continue
        try:
            git_relative = target.relative_to(root).as_posix()
        except ValueError:
            row["state"] = "unavailable"
            row["error"] = "产品文档不在 Git 仓库内"
            view["modules"].append(row)
            continue
        # -z 禁用 core.quotePath 的引号转义：中文路径若被引号包住，逐行比较会永远判缺失。
        listing, list_error = _run(root, ["ls-tree", "-r", "-z", "--name-only", base_ref, "--", git_relative])
        if listing is None:
            row["state"] = "unavailable"
            row["error"] = list_error
            view["modules"].append(row)
            continue
        if git_relative not in [path for path in listing.split("\0") if path]:
            view["modules"].append(row)
            continue
        content, show_error = _run(root, ["show", f"{base_ref}:{git_relative}"])
        if content is None:
            row["state"] = "unavailable"
            row["error"] = show_error
            view["modules"].append(row)
            continue
        meta, _, frontmatter_error, _ = _frontmatter(content)
        row["exists"] = True
        if meta is None:
            row["state"] = "invalid"
            row["error"] = frontmatter_error or "产品文档 frontmatter 不合法"
        else:
            status = _text(meta.get("status"))
            row["status"] = status
            row["version"] = _text(meta.get("version"))
            row["updated"] = _text(meta.get("updated"))
            row["requirements"] = _declared_requirements(meta)
            if status in DOC_STATUSES:
                row["state"] = status
            else:
                row["state"] = "invalid"
                row["error"] = f"产品文档 status 非法：{status or '（空）'}"
        view["modules"].append(row)
    return view
