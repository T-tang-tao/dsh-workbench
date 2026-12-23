"""写工具：需求 / 模块的创建与更新入口。

这些函数是「业务级」写操作：负责组装 payload、生成 ID、校验行、补 changes，
再交给 :mod:`workbench.write_protocol.write_ledger` / ``_patch_row`` 完成
带锁、CAS、幂等与 journal 的原子写入。与协议层分开是为了让 ``write_protocol``
只保留通用管线。
"""
from __future__ import annotations

from pathlib import Path
from typing import Any

from .entity_registry import get_entity
from .io import WriteError, utc_now
from .journal import _find_idempotent
from .ledger_io import _expected_revision, canonical_module_value
from .lock import write_lock
from .write_protocol import (
    _MODULE_STATUSES,
    _patch_row,
    write_ledger,
)
from security.paths import ensure_within

# ---------------------------------------------------------------------------
# 需求专用创建 / 更新
# ---------------------------------------------------------------------------
def _ledger_with_defaults(project: Path) -> tuple[Path, dict[str, Any]]:
    from .requirements import load_requirements_ledger

    return load_requirements_ledger(project)


def create_requirement(
    project: Path | str,
    payload: dict[str, Any],
    *,
    actor: str = "agent:dsh",
    tool: str = "requirement_create",
) -> dict[str, Any]:
    """Create one immutable Draft through the requirement version authority."""

    from .requirement_versions import create_draft

    return create_draft(project, payload, actor=actor, tool=tool)


def _module_path_errors(module_id: str, docs: str, project_path: Path) -> list[dict[str, str]]:
    """模块 ID / docs 的路径安全校验（见 data-model.md 的 module_create 规格）。"""

    errors: list[dict[str, str]] = []
    normalized = module_id.replace("\\", "/")
    unsafe_id = (
        normalized.startswith("/")
        or "\\" in module_id
        or ".." in normalized.split("/")
        or (len(module_id) >= 2 and module_id[0].isalpha() and module_id[1] == ":")
        or any(ord(ch) < 32 or ord(ch) == 127 for ch in module_id)
    )
    if unsafe_id:
        errors.append(
            {
                "field": "moduleId",
                "code": "invalid_value",
                "message": "模块 ID 不能包含 .. 路径段、绝对路径、反斜杠或控制字符",
            }
        )
    try:
        ensure_within(project_path / docs, project_path, label="module.docs")
    except ValueError as exc:
        errors.append(
            {
                "field": "docs",
                "code": "invalid_value",
                "message": f"模块 docs 必须位于项目目录内：{exc}",
            }
        )
    return errors


def create_module(
    project: Path | str,
    payload: dict[str, Any],
    *,
    actor: str = "agent:dsh",
    tool: str = "module_create",
) -> dict[str, Any]:
    """声明功能模块：把一行写进 requirements.yaml 的 modules 段。

    新建项目的第一条需求必须先把模块声明出来，否则需求只能挂到一个「幽灵模块」
    上（台账 modules 为空时校验不报 unknown_module，但资产树与产品文档会缺节点）。
    modules 段没有行级 revision，冲突由写锁 + ID 唯一性保证；每次写入照常记 journal，
    因此仍然满足「台账唯一写入口」的约束，Agent 不需要（也不允许）用 write/edit 直改台账。
    """

    project_path = Path(project).resolve()
    payload = dict(payload) if isinstance(payload, dict) else {}
    module_id = str(payload.get("moduleId") or payload.get("module_id") or "").strip()
    errors: list[dict[str, str]] = []
    if not module_id:
        errors.append({"field": "moduleId", "code": "required", "message": "moduleId 不能为空"})
    name = str(payload.get("name") or "").strip() or module_id
    docs = str(payload.get("docs") or "").strip() or f"docs/功能模块/{module_id}"
    status = str(payload.get("status") or "draft").strip() or "draft"
    if status not in _MODULE_STATUSES:
        errors.append(
            {
                "field": "status",
                "code": "invalid_value",
                "message": f"模块状态只允许 {'/'.join(sorted(_MODULE_STATUSES))}，收到 {status}",
            }
        )
    if module_id.endswith("/"):
        errors.append({"field": "moduleId", "code": "invalid_value", "message": "模块 ID 不能以 / 结尾"})
    if module_id:
        errors.extend(_module_path_errors(module_id, docs, project_path))
    if errors:
        raise WriteError(
            "VALIDATION",
            "模块校验失败",
            {"entity": "module", "entityId": module_id, "errors": errors},
        )
    idempotency_key = str(payload.get("idempotencyKey") or "").strip()
    with write_lock(project_path):
        replayed = _find_idempotent(
            project_path, idempotency_key, entity="module", entity_id=module_id, op="create"
        )
        if replayed is not None:
            return replayed
        path, data = _ledger_with_defaults(project_path)
        modules = data.get("modules")
        if not isinstance(modules, list):
            modules = []
            data["modules"] = modules
        for item in modules:
            if isinstance(item, dict) and str(item.get("module_id") or "").strip() == module_id:
                raise WriteError(
                    "VALIDATION",
                    f"模块已存在：{module_id}",
                    {
                        "entity": "module",
                        "entityId": module_id,
                        "errors": [
                            {
                                "field": "moduleId",
                                "code": "duplicate",
                                "message": f"模块 ID 已存在：{module_id}",
                            }
                        ],
                    },
                )
        row: dict[str, Any] = {"module_id": module_id, "name": name, "docs": docs}
        if status:
            row["status"] = status
        modules.append(row)
        result = {
            "ok": True,
            "entity": "module",
            "entityId": module_id,
            "revision": 0,
            "replayed": False,
            "row": row,
        }
        return write_ledger(
            path,
            key="modules",
            rows=modules,
            actor=actor,
            tool=tool,
            idempotency_key=idempotency_key or None,
            summary=f"声明模块 {module_id}",
            project=project_path,
            entity="module",
            entity_id=module_id,
            op="create",
            from_revision=0,
            to_revision=0,
            result=result,
            updates={"requirements": data.get("requirements") or []},
        )


def update_requirement(
    project: Path | str,
    payload: dict[str, Any],
    *,
    actor: str = "agent:dsh",
    tool: str = "requirement_update",
) -> dict[str, Any]:
    """Create one complete immutable Draft from a business save request."""

    from .requirement_versions import create_draft

    request = dict(payload) if isinstance(payload, dict) else {}
    requirement_id = str(request.get("requirementId") or "").strip()
    if not requirement_id:
        raise WriteError(
            "VALIDATION",
            "requirementId 不能为空",
            {"errors": [{"field": "requirementId", "code": "required", "message": "requirementId 不能为空"}]},
        )
    changes: dict[str, Any] = {}
    for field in ("title", "status", "priority", "risk", "source", "description", "moduleId", "module_id"):
        if field in request:
            changes[field] = request[field]
    for field in (
        "acceptanceCriteria",
        "acceptance_criteria",
        "addAcceptanceCriteria",
        "add_acceptance_criteria",
        "removeAcceptanceCriteria",
        "remove_acceptance_criteria",
    ):
        if field in request:
            changes[field] = request[field]
    return create_draft(
        project,
        {
            "requirementId": requirement_id,
            "expectedRevision": request.get("expectedRevision"),
            "idempotencyKey": request.get("idempotencyKey"),
            **({"baseVersionId": request["baseVersionId"]} if "baseVersionId" in request else {}),
            "changes": changes,
            "summary": request.get("summary"),
        },
        actor=actor,
        tool=tool,
    )
