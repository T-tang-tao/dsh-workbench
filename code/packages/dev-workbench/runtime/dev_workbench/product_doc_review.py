"""写产品文档的人工评审结论。

只改 frontmatter 的评审字段与 `status`，不改正文；写入前用文档
`bytes`/`mtime` 做一次并发校验，并用原子替换避免半写文件。评审是人的动作，
本模块不提供 Agent 自动调用入口；Host 侧只在显式人工请求时调用。
"""
from __future__ import annotations

import hashlib
import os
import tempfile
from datetime import date
from pathlib import Path
from typing import Any

import yaml

from security.paths import ensure_within

CONCLUSIONS: dict[str, tuple[str, str]] = {
    "pass": ("通过", "active"),
    "conditional": ("有条件通过", "active"),
    "return": ("退回", "draft"),
}
_FRONTMATTER_KEYS = ("status", "reviewed_by", "reviewed_at", "review_conclusion", "review_note")


def _text(value: Any) -> str:
    return "" if value is None else str(value).strip()


def _frontmatter_bounds(lines: list[str]) -> tuple[int, int] | None:
    if not lines or lines[0].strip() != "---":
        return None
    closing = next((index for index in range(1, len(lines)) if lines[index].strip() == "---"), None)
    return (1, closing) if closing is not None else None


def _reviewed_content(content: str, updates: dict[str, str]) -> tuple[str, str]:
    lines = content.splitlines()
    bounds = _frontmatter_bounds(lines)
    if bounds is None:
        raise ValueError("产品文档缺少 frontmatter，无法记录评审")
    start, closing = bounds
    indexes: dict[str, int] = {}
    for index in range(start, closing):
        match = yaml.safe_load(lines[index])
        if isinstance(match, dict) and match:
            key = next(iter(match))
            if isinstance(key, str):
                indexes[key] = index
    for key, value in updates.items():
        line = yaml.safe_dump({key: value}, allow_unicode=True, sort_keys=False).strip()
        if key in indexes:
            lines[indexes[key]] = line
        else:
            lines.insert(closing, line)
            closing += 1
    suffix = "\n" if content.endswith("\n") else ""
    return "\n".join(lines) + suffix, hashlib.sha256(content.encode("utf-8")).hexdigest()


def _machine_blocker(context: Any, module_id: str) -> str:
    try:
        from dev_workbench.product_docs import product_doc_report
        report = product_doc_report(context)
    except Exception as exc:  # noqa: BLE001 - 门禁读取失败时 fail-closed
        return f"产品文档检查不可用：{exc}"
    if report.get("errors"):
        return "产品文档检查不可用：" + "；".join(str(item) for item in report["errors"])
    row = next((item for item in report.get("modules") or [] if item.get("moduleId") == module_id), None)
    if row is None or not row.get("exists") or row.get("state") == "missing":
        return "模块产品文档不存在，无法评审"
    if row.get("state") == "invalid" or any(issue.get("level") == "error" for issue in row.get("issues") or []):
        return "产品文档机检还有 error，先修复再评审"
    return ""


def review_product_document(context: Any, payload: dict[str, Any]) -> dict[str, Any]:
    """记录一次人对模块产品文档的评审结论。"""
    project = Path(getattr(context, "project_dir")).resolve()
    module_id = _text(payload.get("moduleId"))
    relative = _text(payload.get("docPath")).replace("\\", "/")
    reviewer = _text(payload.get("reviewer"))
    conclusion = _text(payload.get("conclusion")).lower()
    note = _text(payload.get("note"))
    if not module_id:
        return {"ok": False, "errorCode": "MODULE_REQUIRED", "errorMessage": "缺少模块 ID"}
    if not relative:
        return {"ok": False, "errorCode": "DOC_PATH_REQUIRED", "errorMessage": "缺少产品文档路径"}
    if not reviewer:
        return {"ok": False, "errorCode": "REVIEWER_REQUIRED", "errorMessage": "评审人不能为空"}
    if conclusion not in CONCLUSIONS:
        return {"ok": False, "errorCode": "CONCLUSION_INVALID", "errorMessage": "评审结论必须是 pass、conditional 或 return"}
    try:
        path = ensure_within(project / relative, project, label="产品文档")
    except ValueError:
        return {"ok": False, "errorCode": "DOC_PATH_ESCAPE", "errorMessage": "产品文档路径越界"}
    if not path.is_file() or path.suffix.lower() not in {".md", ".markdown"}:
        return {"ok": False, "errorCode": "DOC_NOT_FOUND", "errorMessage": "产品文档不存在"}
    try:
        stat = path.stat()
    except OSError as exc:
        return {"ok": False, "errorCode": "DOC_UNREADABLE", "errorMessage": f"产品文档不可读：{exc}"}
    expected_bytes = payload.get("expectedBytes")
    expected_mtime = payload.get("expectedMtime")
    if expected_bytes is not None and int(expected_bytes) != stat.st_size:
        return {"ok": False, "errorCode": "DOC_CONFLICT", "errorMessage": "产品文档已被修改，请刷新后重新评审"}
    if expected_mtime is not None and int(expected_mtime) != int(stat.st_mtime):
        return {"ok": False, "errorCode": "DOC_CONFLICT", "errorMessage": "产品文档已被修改，请刷新后重新评审"}
    try:
        content = path.read_text(encoding="utf-8")
    except OSError as exc:
        return {"ok": False, "errorCode": "DOC_UNREADABLE", "errorMessage": f"产品文档不可读：{exc}"}
    if not content.startswith("---"):
        return {"ok": False, "errorCode": "DOC_FRONTMATTER", "errorMessage": "产品文档缺少 frontmatter"}
    meta: dict[str, Any] = {}
    try:
        lines = content.splitlines()
        bounds = _frontmatter_bounds(lines)
        if bounds is None:
            raise ValueError("产品文档缺少 frontmatter")
        parsed = yaml.safe_load("\n".join(lines[bounds[0]:bounds[1]]))
        meta = parsed if isinstance(parsed, dict) else {}
    except (ValueError, yaml.YAMLError) as exc:
        return {"ok": False, "errorCode": "DOC_FRONTMATTER", "errorMessage": f"产品文档 frontmatter 不合法：{exc}"}
    if _text(meta.get("module_id")) != module_id:
        return {"ok": False, "errorCode": "MODULE_MISMATCH", "errorMessage": "模块 ID 与产品文档 frontmatter 不一致"}
    blocker = _machine_blocker(context, module_id)
    if blocker:
        return {"ok": False, "errorCode": "DOC_MACHINE_ERROR", "errorMessage": blocker}
    label, status = CONCLUSIONS[conclusion]
    reviewed_at = date.today().isoformat()
    updates = {
        "status": status,
        "reviewed_by": reviewer,
        "reviewed_at": reviewed_at,
        "review_conclusion": label,
        "review_note": note,
    }
    try:
        reviewed, _ = _reviewed_content(content, updates)
        handle, temporary = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
        try:
            with os.fdopen(handle, "w", encoding="utf-8", newline="\n") as stream:
                stream.write(reviewed)
            os.replace(temporary, path)
        except BaseException:
            try:
                os.unlink(temporary)
            except OSError:
                pass
            raise
    except (OSError, ValueError) as exc:
        return {"ok": False, "errorCode": "DOC_WRITE_FAILED", "errorMessage": f"产品文档评审写入失败：{exc}"}
    return {
        "ok": True,
        "docPath": path.relative_to(project).as_posix(),
        "status": status,
        "reviewedBy": reviewer,
        "reviewedAt": reviewed_at,
        "reviewConclusion": label,
        "contentHash": hashlib.sha256(reviewed.encode("utf-8")).hexdigest(),
    }
