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
    """新建需求：校验 ID/模块/AC 后追加台账、changes 与 journal。"""

    from .requirements import (
        append_change,
        generate_requirement_id,
        module_ids,
        new_requirement_row,
        project_prefix,
        requirement_by_id,
        requirement_rows,
        validate_requirement_row,
    )

    project_path = Path(project).resolve()
    payload = dict(payload) if isinstance(payload, dict) else {}
    # 页面下拉可能提交模块显示名（订单）；创建路径与补丁路径保持一致，先收敛成模块 ID，
    # 否则会以显示名生成 ID 前缀并触发 unknown_module。
    module_hint = payload.get("moduleId") or payload.get("module_id")
    if module_hint:
        payload["moduleId"] = canonical_module_value(project_path, module_hint)
        payload.pop("module_id", None)
    idempotency_key = str(payload.get("idempotencyKey") or "").strip()
    with write_lock(project_path):
        replayed = _find_idempotent(
            project_path, idempotency_key, entity="requirement", entity_id=None, op="create"
        )
        if replayed is not None:
            return replayed
        path, data = _ledger_with_defaults(project_path)
        rows = requirement_rows(data)
        modules = module_ids(data)
        prefix = project_prefix(project_path)
        requirement_id = str(payload.get("requirementId") or "").strip()
        if not requirement_id:
            module_id = str(payload.get("moduleId") or payload.get("module_id") or "").strip()
            requirement_id = generate_requirement_id(project_path, module_id, rows)
        row = new_requirement_row(
            requirement_id=requirement_id,
            payload=payload,
            actor=actor,
            updated=utc_now(),
        )
        errors, warnings = validate_requirement_row(
            row, modules=modules, prefix=prefix, strict_ac_text=True
        )
        if requirement_by_id(rows, requirement_id) is not None:
            errors.append(
                {
                    "field": "requirement_id",
                    "code": "duplicate",
                    "message": f"需求 ID 已存在：{requirement_id}",
                }
            )
        for field in ("title", "module_id", "description"):
            if not str(row.get(field) or "").strip():
                errors.append({"field": field, "code": "required", "message": f"{field} 不能为空"})
        if errors:
            raise WriteError(
                "VALIDATION",
                "需求校验失败",
                {"entity": "requirement", "entityId": requirement_id, "errors": errors, "warnings": warnings},
            )
        rows.append(row)
        updates: dict[str, Any] = {}
        # 新项目初始化出来的台账只有 modules / requirements 两段，没有 changes：
        # 这里补齐，否则第一条需求的变更历史会被静默丢弃。
        if not isinstance(data.get("changes"), list):
            data["changes"] = []
        append_change(
            data,
            requirement_id=requirement_id,
            actor=actor,
            action="created",
            from_status="",
            to_status=str(row.get("status") or ""),
            summary=str(payload.get("summary") or f"新建需求 {requirement_id}"),
            source=str(payload.get("source") or ""),
        )
        updates["changes"] = data["changes"]
        result = {
            "ok": True,
            "entity": "requirement",
            "entityId": requirement_id,
            "revision": 1,
            "replayed": False,
            "row": row,
            "warnings": warnings,
        }
        return write_ledger(
            path,
            key="requirements",
            rows=rows,
            actor=actor,
            tool=tool,
            idempotency_key=idempotency_key or None,
            summary=f"新建需求 {requirement_id}",
            project=project_path,
            entity="requirement",
            entity_id=requirement_id,
            op="create",
            from_revision=0,
            to_revision=1,
            result=result,
            updates=updates,
        )


def _module_path_errors(module_id: str, docs: str, project_path: Path) -> list[dict[str, str]]:
    """模块 ID / docs 的路径安全校验（见 data-model.md 的 module_create 规格）。

    模块 ID 允许中文、空格与 ``/`` 分层（requirements.yaml 既有模块就是这种形态），
    只拦会造成路径穿越、绝对路径注入或文件写入注入的成分；``docs`` 则必须始终
    落在项目根目录内，避免 documents.py / assets.py 的 ``ensure_within`` 因越界
    docs 抛 ValueError 让文档与资产扫描整体失败。
    """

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
    """更新需求：可选字段 + 更新/追加/删除 AC，走 revision CAS / 冻结校验 / journal。

    AC 三个入口语义严格分开，避免「更新」被当成「追加」：

    * ``acceptanceCriteria``：只更新已有条目，缺 ``ac_id`` 一律拒绝；
    * ``addAcceptanceCriteria``：唯一允许生成的追加通道；
    * ``removeAcceptanceCriteria``：按 ``ac_id`` 删除，错一个 id 整笔拒绝。
    """

    project_path = Path(project).resolve()
    payload = payload if isinstance(payload, dict) else {}
    requirement_id = str(payload.get("requirementId") or "").strip()
    if not requirement_id:
        raise WriteError(
            "VALIDATION",
            "requirementId 不能为空",
            {"errors": [{"field": "requirementId", "code": "required", "message": "requirementId 不能为空"}]},
        )
    changes: dict[str, Any] = {}
    for field in ("title", "status", "priority", "risk", "description", "source"):
        if field in payload:
            changes[field] = payload[field]
    impact = payload.get("impactCaseIds")
    if impact is None:
        impact = payload.get("impact_case_ids")
    if impact is not None:
        changes["impact_case_ids"] = impact
    criteria = payload.get("acceptanceCriteria")
    if criteria is None:
        criteria = payload.get("acceptance_criteria")
    if isinstance(criteria, list) and criteria:
        changes["acceptance_criteria"] = criteria
    additions = payload.get("addAcceptanceCriteria")
    if additions is None:
        additions = payload.get("add_acceptance_criteria")
    if isinstance(additions, list) and additions:
        changes["add_acceptance_criteria"] = [
            {"text": item} if isinstance(item, str) else item for item in additions
        ]
    removals = payload.get("removeAcceptanceCriteria")
    if removals is None:
        removals = payload.get("remove_acceptance_criteria")
    if isinstance(removals, list) and removals:
        changes["remove_acceptance_criteria"] = [str(item).strip() for item in removals if str(item).strip()]
    idempotency_key = str(payload.get("idempotencyKey") or "").strip()
    spec = get_entity("requirement")
    return _patch_row(
        project_path,
        spec=spec,
        entity="requirement",
        entity_id=requirement_id,
        changes=changes,
        expected_revision=_expected_revision(payload.get("expectedRevision")),
        actor=actor,
        tool=tool,
        idempotency_key=idempotency_key or None,
        force=bool(payload.get("force")),
        op="update",
        summary=str(payload.get("summary") or ""),
    )
