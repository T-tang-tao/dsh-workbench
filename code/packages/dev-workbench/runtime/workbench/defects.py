from __future__ import annotations

from datetime import date
from pathlib import Path
from typing import Any

from security.paths import ensure_within

from .io import load_data, write_yaml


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


def create_defect(project: Path, fields: dict[str, Any]) -> dict[str, Any]:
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
    data = load_data(path, {"defects": []}) or {"defects": []}
    defects = data.setdefault("defects", [])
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
    }
    defects.append(defect)
    write_yaml(path, data)
    return defect


def update_defect_status(
    project: Path,
    defect_id: str,
    status: str,
    regression_case_ids: list[str] | None = None,
) -> dict[str, Any]:
    """按状态机推进缺陷状态；可选回填回归用例，关闭前回归用例如仍为空则拒绝。"""
    requested = status.strip().lower()
    if requested not in VALID_STATUSES:
        raise ValueError(f"status 必须是 new/open/fixed/verified/closed，收到 {requested or '空'}")
    path = defect_ledger_path(project)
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
    if requested == "closed" and not regression:
        raise ValueError("关闭缺陷前必须沉淀回归用例（regression_case_ids 非空）")
    target["status"] = requested
    if regression_case_ids is not None:
        target["regression_case_ids"] = regression
    write_yaml(path, data)
    return target
