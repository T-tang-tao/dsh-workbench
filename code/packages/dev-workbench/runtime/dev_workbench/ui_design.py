"""Project UI design index promotion: append approved design baselines to a workspace asset index."""
from __future__ import annotations

import os
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Mapping

import yaml

from security.paths import ensure_within
from workbench.io import WriteError

_SCHEMA_VERSION = 1
_DESIGN_ID = re.compile(r"^UI-[A-Za-z0-9][A-Za-z0-9-]{2,63}$")
_CHECKSUM = re.compile(r"^[a-f0-9]{64}$", re.IGNORECASE)
_DEFAULT_DIRECTORY = "docs/ui-design"


def _text(value: Any) -> str:
    return value.strip() if isinstance(value, str) else ""


def _strings(value: Any) -> list[str]:
    return [item.strip() for item in value if isinstance(item, str) and item.strip()] if isinstance(value, list) else []


def _index_path(context: Any) -> Path:
    assets = context.manifest.get("assets") if isinstance(context.manifest, Mapping) else None
    declared = _text((assets or {}).get("ui_design")) if isinstance(assets, Mapping) else ""
    directory = declared or _DEFAULT_DIRECTORY
    if Path(directory).is_absolute():
        raise WriteError("VALIDATION", "assets.ui_design 必须是项目内相对路径")
    root = ensure_within(Path(context.project_dir) / directory, Path(context.project_dir), label="assets.ui_design")
    return root / "index.yaml"


def _load(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {"schemaVersion": _SCHEMA_VERSION, "designs": []}
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    except (OSError, yaml.YAMLError) as error:
        raise WriteError("VALIDATION", f"设计索引无法解析：{error}") from error
    if not isinstance(data, dict):
        raise WriteError("VALIDATION", "设计索引必须是对象")
    designs = data.get("designs")
    if designs is None:
        data["designs"] = []
    elif not isinstance(designs, list):
        raise WriteError("VALIDATION", "设计索引 designs 必须是数组")
    data.setdefault("schemaVersion", _SCHEMA_VERSION)
    return data


def _write(path: Path, data: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_text(yaml.safe_dump(data, allow_unicode=True, sort_keys=False), encoding="utf-8")
    os.replace(temporary, path)


def write_index(context: Any, payload: Mapping[str, Any]) -> dict[str, Any]:
    """Idempotently merge one approved UI design baseline into the project index."""
    design_id = _text(payload.get("designId"))
    if not _DESIGN_ID.match(design_id):
        raise WriteError("VALIDATION", "designId 必须是 UI-<字母数字-> 格式")
    try:
        version = int(payload.get("designVersion"))
    except (TypeError, ValueError) as error:
        raise WriteError("VALIDATION", "designVersion 必须是正整数") from error
    if version < 1:
        raise WriteError("VALIDATION", "designVersion 必须是正整数")
    checksum = _text(payload.get("manifestChecksum"))
    if not _CHECKSUM.match(checksum):
        raise WriteError("VALIDATION", "manifestChecksum 必须是 SHA-256")
    work_id = _text(payload.get("workId"))
    artifact_id = _text(payload.get("artifactId"))
    decision_id = _text(payload.get("decisionId"))
    if not work_id or not artifact_id or not decision_id:
        raise WriteError("VALIDATION", "晋升必须包含 workId、artifactId 与 decisionId")
    screen_ids = _strings(payload.get("screenIds"))
    requirement_refs = _strings(payload.get("requirementRefs"))
    source_ref = _text(payload.get("sourceRef"))

    path = _index_path(context)
    data = _load(path)
    designs = data["designs"]
    existing = next((item for item in designs if isinstance(item, dict) and _text(item.get("designId")) == design_id), None)
    now = datetime.now(timezone.utc).isoformat()
    if existing is not None:
        existing_version = int(existing.get("version") or 0)
        if existing_version == version and _text(existing.get("manifestChecksum")) == checksum:
            return {"ok": True, "replayed": True, "indexPath": path.relative_to(Path(context.project_dir)).as_posix(), "revision": int(existing.get("revision") or 1), "designId": design_id, "version": version}
        if existing_version == version:
            raise WriteError("CONFLICT", f"{design_id} v{version} 已以不同 checksum 晋升")
        if version < existing_version:
            raise WriteError("CONFLICT", f"{design_id} v{version} 低于已晋升版本 v{existing_version}")
        existing.update({
            "version": version,
            "manifestChecksum": checksum,
            "workId": work_id,
            "artifactId": artifact_id,
            "artifactVersion": int(payload.get("artifactVersion") or 1),
            "artifactRevision": int(payload.get("artifactRevision") or 1),
            "decisionId": decision_id,
            "screenIds": screen_ids,
            "requirementRefs": requirement_refs,
            "sourceRef": source_ref,
            "status": "approved",
            "revision": int(existing.get("revision") or 1) + 1,
            "updatedAt": now,
        })
    else:
        existing = {
            "designId": design_id,
            "version": version,
            "manifestChecksum": checksum,
            "workId": work_id,
            "artifactId": artifact_id,
            "artifactVersion": int(payload.get("artifactVersion") or 1),
            "artifactRevision": int(payload.get("artifactRevision") or 1),
            "decisionId": decision_id,
            "screenIds": screen_ids,
            "requirementRefs": requirement_refs,
            "sourceRef": source_ref,
            "status": "approved",
            "revision": 1,
            "updatedAt": now,
        }
        designs.append(existing)
    _write(path, data)
    return {"ok": True, "replayed": False, "indexPath": path.relative_to(Path(context.project_dir)).as_posix(), "revision": int(existing["revision"]), "designId": design_id, "version": version}
