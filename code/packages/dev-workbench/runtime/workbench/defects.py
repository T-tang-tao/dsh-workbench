from __future__ import annotations

import csv
from datetime import date
from pathlib import Path
from typing import Any

from security.paths import ensure_within

from .entity_registry import EntitySpec, check_enum, register, require_field
from .io import WriteError, load_data, utc_now
# 直连实现模块而非 writes 门面：彻底断掉 writes→write_protocol→entity_registry→实体→writes 回边。
from .lock import write_lock
from .write_protocol import write_ledger


# 缺陷台账是项目级资产，默认落在 docs/缺陷管理/；其余是历史项目的兼容回退。
DEFECT_LEDGER_DIRS = ("缺陷管理", "功能模块", "治理", "governance")

VALID_SEVERITIES = {"low", "medium", "high"}
VALID_STATUSES = {"new", "open", "fixed", "verified", "closed"}
# 缺陷只能沿状态机前进一步；resolved 是历史兼容值，等价 fixed。
NEXT_STATUS = {"new": "open", "open": "fixed", "fixed": "verified", "resolved": "verified", "verified": "closed"}


def _strings(value: Any) -> list[str]:
    if not isinstance(value, list):
        return []
    return [str(item).strip() for item in value if str(item).strip()]


_CASE_ID_COLUMNS = ("case_id", "caseid", "用例id", "用例编号")


def _canonical_case_id(value: str) -> str:
    from utils.case_schema import canonical_case_id

    return canonical_case_id(value)


def _case_csv_ids(path: Path) -> set[str]:
    """读取一份设计用例 CSV 里的用例编号；没有编号列时不是功能用例资产。"""
    found: set[str] = set()
    try:
        with path.open(encoding="utf-8-sig", newline="") as stream:
            reader = csv.DictReader(stream)
            header = reader.fieldnames or []
            column = next((name for name in header if str(name).strip().lower() in _CASE_ID_COLUMNS), None)
            if column is None:
                return found
            for row in reader:
                identity = str(row.get(column) or "").strip()
                if identity:
                    found.add(identity)
                    found.add(_canonical_case_id(identity))
    except (OSError, UnicodeDecodeError, csv.Error):
        return found
    return found


def known_regression_case_ids(project: Path) -> set[str]:
    """关闭缺陷时允许引用的回归用例：功能用例台账 + 自动化 api-case / scenario。"""
    project = project.resolve()
    found: set[str] = set()
    docs = project / "docs"
    if docs.is_dir():
        for path in sorted(docs.rglob("*.csv")):
            found.update(_case_csv_ids(path))
    try:
        from dev_workbench.automation import automation_case_paths

        for path in automation_case_paths(project):
            if not path.is_file():
                continue
            data = load_data(path, {}) or {}
            if not isinstance(data, dict):
                continue
            for field in ("apiCases", "scenarios"):
                rows = data.get(field)
                if not isinstance(rows, list):
                    continue
                for row in rows:
                    if not isinstance(row, dict):
                        continue
                    identity = str(row.get("caseId") or "").strip()
                    if identity:
                        found.add(identity)
                        found.add(_canonical_case_id(identity))
    except (ValueError, OSError, TypeError):
        # 自动化资产损坏不应让缺陷写入崩溃；缺失的引用会在 catalog 审计里暴露。
        pass
    return found


def defect_ledger_path(project: Path) -> Path:
    project = project.resolve()
    manifest = load_data(project / "TEST_PROJECT.yaml", {}) or {}
    assets = (manifest.get("assets") or {}) if isinstance(manifest, dict) else {}
    if isinstance(assets, dict) and "defects" in assets:
        raw = assets["defects"]
        if not isinstance(raw, str) or not raw.strip():
            raise ValueError("assets.defects 必须是项目内路径")
        return ensure_within(project / raw, project, label="assets.defects")
    for directory in DEFECT_LEDGER_DIRS:
        candidate = project / "docs" / directory / "defects.yaml"
        if candidate.parent.exists():
            return ensure_within(candidate, project, label="defects")
    return ensure_within(project / "docs" / DEFECT_LEDGER_DIRS[0] / "defects.yaml", project, label="defects")


def create_defect(
    project: Path,
    fields: dict[str, Any],
    *,
    actor: str = "agent:dsh",
    tool: str = "dsh_dev_create_defect",
    idempotency_key: str | None = None,
) -> dict[str, Any]:
    """新建一条缺陷，返回写入后的完整条目；必填字段与严重程度在此校验。"""
    title = str(fields.get("title") or "").strip()
    if not title:
        raise ValueError("缺陷标题不能为空")
    severity = str(fields.get("severity") or "").strip().lower()
    if severity not in VALID_SEVERITIES:
        raise ValueError(f"severity 必须是 low/medium/high，收到 {severity or '空'}")
    expected = str(fields.get("expected") or "").strip()
    if not expected:
        raise ValueError("缺陷必须填写期望结果")
    actual = str(fields.get("actual") or "").strip()
    if not actual:
        raise ValueError("缺陷必须填写实际结果")
    path = defect_ledger_path(project)
    with write_lock(project):
        data = load_data(path, {"defects": []}) or {"defects": []}
        defects = data.setdefault("defects", [])
        if not isinstance(defects, list):
            defects = []
            data["defects"] = defects
        prefix = f"DFT-{date.today().strftime('%Y%m%d')}-"
        sequence = 1
        used = {str(item.get("defect_id", "")) for item in defects if isinstance(item, dict)}
        while f"{prefix}{sequence:03d}" in used:
            sequence += 1
        defect = {
            "defect_id": f"{prefix}{sequence:03d}",
            "title": title,
            "module_id": str(fields.get("moduleId") or "").strip(),
            "severity": severity,
            "status": "new",
            "requirement_ids": _strings(fields.get("requirementIds")),
            "case_ids": _strings(fields.get("caseIds")),
            "discovered_in": str(fields.get("runId") or "").strip() or None,
            "expected": expected,
            "actual": actual,
            "evidence": _strings(fields.get("evidence")),
            "external_url": "",
            "regression_case_ids": [],
            "created": date.today().isoformat(),
            "revision": 1,
            "updated": utc_now(),
            "updated_by": actor,
        }
        defects.append(defect)
        write_ledger(
            path,
            key="defects",
            rows=defects,
            actor=actor,
            tool=tool,
            idempotency_key=idempotency_key,
            summary=f"新建缺陷 {defect['defect_id']}",
            project=project,
            entity="defect",
            entity_id=str(defect["defect_id"]),
            op="create",
            from_revision=0,
            to_revision=1,
            result={
                "ok": True,
                "entity": "defect",
                "entityId": str(defect["defect_id"]),
                "revision": 1,
                "row": defect,
            },
        )
    return defect


def update_defect_status(
    project: Path,
    defect_id: str,
    status: str,
    regression_case_ids: list[str] | None = None,
    *,
    actor: str = "agent:dsh",
    tool: str = "dsh_dev_update_defect",
    expected_revision: int | None = None,
    idempotency_key: str | None = None,
) -> dict[str, Any]:
    """按状态机推进缺陷状态；可选回填回归用例，关闭前回归用例如仍为空则拒绝。"""
    requested = status.strip().lower()
    if requested not in VALID_STATUSES:
        raise ValueError(f"status 必须是 new/open/fixed/verified/closed，收到 {requested or '空'}")
    path = defect_ledger_path(project)
    with write_lock(project):
        data = load_data(path, {"defects": []}) or {"defects": []}
        items = data.get("defects") or []
        if not isinstance(items, list):
            raise KeyError(defect_id)
        target = next((item for item in items if isinstance(item, dict) and str(item.get("defect_id")) == defect_id), None)
        if target is None:
            raise KeyError(defect_id)
        current = str(target.get("status") or "new").strip().lower()
        if current == "closed":
            raise ValueError(f"缺陷 {defect_id} 已关闭，不能继续修改状态")
        next_status = NEXT_STATUS.get(current)
        if next_status is None:
            raise ValueError(f"无法识别缺陷 {defect_id} 的当前状态 {current}，请先订正台账")
        if requested != next_status:
            raise ValueError(f"缺陷 {defect_id} 只能从 {current} 推进到 {next_status}，不能改为 {requested}")
        regression = _strings(regression_case_ids) if regression_case_ids is not None else _strings(target.get("regression_case_ids"))
        if requested == "closed":
            if not regression:
                raise ValueError("关闭缺陷前必须沉淀回归用例（regression_case_ids 非空）")
            known = known_regression_case_ids(Path(project))
            missing = [item for item in regression if item not in known and _canonical_case_id(item) not in known]
            if missing:
                raise ValueError("回归用例不存在：" + "、".join(missing))
        try:
            revision = int(target.get("revision") or 0)
        except (TypeError, ValueError):
            revision = 0
        if expected_revision is not None and int(expected_revision) != revision:
            raise WriteError(
                "CONFLICT",
                f"revision 冲突：当前 {revision}，请求 {expected_revision}",
                {"currentRevision": revision, "expectedRevision": int(expected_revision), "entityId": defect_id},
            )
        target["status"] = requested
        if regression_case_ids is not None:
            target["regression_case_ids"] = regression
        target["revision"] = revision + 1
        target["updated"] = utc_now()
        target["updated_by"] = actor
        write_ledger(
            path,
            key="defects",
            rows=items,
            actor=actor,
            tool=tool,
            idempotency_key=idempotency_key,
            summary=f"缺陷 {defect_id} 状态改为 {requested}",
            project=project,
            entity="defect",
            entity_id=str(defect_id),
            op="status",
            from_revision=revision,
            to_revision=revision + 1,
            result={
                "ok": True,
                "entity": "defect",
                "entityId": str(defect_id),
                "revision": revision + 1,
                "row": target,
            },
        )
    return target


class _DefectEntity(EntitySpec):
    """defect 台账实体：字段白名单与行级校验。"""

    entity_name = "defect"
    yaml_key = "defects"
    id_field = "defect_id"
    patch_fields = frozenset(
        {
            "title",
            "severity",
            "status",
            "module_id",
            "module",
            "expected",
            "actual",
            "evidence",
            "external_url",
            "requirement_ids",
            "case_ids",
            "regression_case_ids",
        }
    )

    def ledger_path(self, project: Path) -> Path:
        return defect_ledger_path(project)

    def validate_row(
        self,
        row: dict[str, Any],
        project: Path,
        provided: set[str] | None = None,
    ) -> tuple[list[dict[str, str]], list[dict[str, str]]]:
        errors: list[dict[str, str]] = []
        warnings: list[dict[str, str]] = []
        require_field(row, errors, "title", "title 不能为空", provided=provided)
        for field in ("expected", "actual"):
            if not str(row.get(field) or "").strip():
                warnings.append({"field": field, "code": "empty", "message": f"{field} 为空"})
        check_enum(
            row, errors, warnings, "severity", VALID_SEVERITIES, provided=provided, allow_empty=True
        )
        check_enum(row, errors, warnings, "status", VALID_STATUSES, provided=provided)
        return errors, warnings


DEFECT_ENTITY = register(_DefectEntity())
