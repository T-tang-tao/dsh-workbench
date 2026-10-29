from __future__ import annotations

from datetime import date
from pathlib import Path
from typing import Any

from security.paths import ensure_within

from .io import load_data, write_yaml


# 缺陷台账是项目级资产，默认落在 docs/缺陷管理/；其余是历史项目的兼容回退。
DEFECT_LEDGER_DIRS = ("缺陷管理", "功能模块", "治理", "governance")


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
        "title": fields["title"],
        "severity": fields["severity"],
        "status": "new",
        "requirement_ids": fields.get("requirement_ids", []),
        "case_ids": fields.get("case_ids", []),
        "discovered_in": fields.get("run_id") or None,
        "expected": fields.get("expected") or "",
        "actual": fields.get("actual") or "",
        "evidence": fields.get("evidence", []),
        "external_url": "",
        "regression_case_ids": [],
        "created": date.today().isoformat(),
    }
    defects.append(defect)
    write_yaml(path, data)
    return defect
