"""需求入门的模块产品文档门禁（服务端强制）。

只在项目清单显式声明 ``collaboration.doc_gate: block`` 时生效；旧项目缺省
或不写该块时不改变现有行为。页面门禁可被绕过，这里的检查是落盘前的最后
一道确定性闸门。
"""
from __future__ import annotations

from pathlib import Path
from typing import Any

from workbench.io import WriteError

MANIFEST_NAME = "TEST_PROJECT.yaml"


def _context(project_dir: Path):
    from runner.project import project_context

    manifest = project_dir / MANIFEST_NAME
    if not manifest.is_file():
        return None
    return project_context(manifest)


def enforce_requirement_doc_gate(project_dir: Path | str, module_id: str, *, activation: bool = False) -> None:
    module_id = str(module_id or "").strip()
    if not module_id:
        return
    project = Path(project_dir).resolve()
    try:
        context = _context(project)
    except Exception:  # noqa: BLE001 - 旧项目/坏清单不应因附加门禁而无法写需求
        return
    if context is None:
        return
    config = (context.manifest.get("collaboration") or {}) if isinstance(context.manifest, dict) else {}
    if str((config or {}).get("doc_gate") or "").strip() != "block":
        return
    from dev_workbench.product_docs import product_doc_report

    try:
        report = product_doc_report(context)
    except Exception as exc:  # noqa: BLE001 - 门禁读取失败时 fail-closed
        raise WriteError("DOC_GATE_UNAVAILABLE", f"无法读取模块产品文档状态：{exc}", {"moduleId": module_id}) from exc
    if report.get("errors"):
        raise WriteError("DOC_GATE_UNAVAILABLE", "产品文档检查不可用：" + "；".join(str(item) for item in report["errors"]), {"moduleId": module_id})
    row = next((item for item in report.get("modules") or [] if item.get("moduleId") == module_id), None)
    if row is None or not row.get("exists") or row.get("state") == "missing":
        raise WriteError("DOC_GATE_BLOCKED", f"模块「{module_id}」没有产品文档，先写文档再落需求", {"moduleId": module_id})
    if row.get("state") == "invalid" or any(issue.get("level") == "error" for issue in row.get("issues") or []):
        raise WriteError("DOC_GATE_BLOCKED", f"模块「{module_id}」产品文档机检有 error，先修复再落需求", {"moduleId": module_id})
    if activation and str(row.get("status") or "").strip() != "active":
        raise WriteError("DOC_NOT_ACTIVE", f"模块「{module_id}」产品文档尚未进入基线（active），先评审并发布再启用需求", {"moduleId": module_id})
