"""Immutable governance reports with atomic completion and verified latest index."""
from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from runner.artifacts import atomic_json

REPORT_FILES = {
    "audit": {"traceability.json", "traceability.md"},
    "pretest": {"pretest-report.json", "pretest-report.md"},
}


def _digest(path):
    data = path.read_bytes()
    return {"sha256": hashlib.sha256(data).hexdigest(), "size": len(data)}


def inspect_report(directory: Path) -> dict[str, Any] | None:
    try:
        manifest = json.loads((directory / "report-manifest.json").read_text(encoding="utf-8"))
        if not isinstance(manifest, dict) or manifest.get("schema_version") != 1 or manifest.get("state") != "completed" or manifest.get("archive_complete") is not True:
            return None
        category, artifacts = manifest.get("category"), manifest.get("artifacts")
        if not isinstance(category, str) or category not in REPORT_FILES or not isinstance(artifacts, dict) or not REPORT_FILES[category].issubset(artifacts):
            return None
        for name, digest in artifacts.items():
            if not isinstance(name, str) or Path(name).name != name or not isinstance(digest, dict) or _digest(directory / name) != digest:
                return None
        return manifest
    except (OSError, ValueError, KeyError, TypeError):
        return None


def publish_report(output: Path, files: dict[str, Any], *, category: str, gate: str, deduplicate=False) -> Path:
    semantic_content = {}
    for name, content in files.items():
        if isinstance(content, dict):
            semantic_content[name] = {key: value for key, value in content.items() if key != "generated_at"}
        elif category == "audit" and name == "traceability.md":
            semantic_content[name] = re.sub(r"^生成时间：[^\r\n]*", "生成时间：<generated_at>", content, count=1, flags=re.M)
        else:
            semantic_content[name] = content
    fingerprint = hashlib.sha256(json.dumps({"category": category, "gate": gate, "content": semantic_content}, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()
    if deduplicate and output.parent.exists():
        for candidate in sorted(output.parent.iterdir(), reverse=True):
            if candidate.is_dir():
                manifest = inspect_report(candidate)
                if manifest and manifest.get("category") == category and manifest.get("content_sha256") == fingerprint:
                    _latest(candidate)
                    return candidate
    output.mkdir(parents=True, exist_ok=False)
    marker = {"schema_version": 1, "category": category, "state": "started", "archive_complete": False,
              "created_at": datetime.now(timezone.utc).isoformat(), "content_sha256": fingerprint, "artifacts": {}}
    atomic_json(output / "report-manifest.json", marker)
    for name, content in files.items():
        if isinstance(content, dict):
            atomic_json(output / name, content)
        else:
            (output / name).write_text(content, encoding="utf-8")
    marker.update(state="completed", archive_complete=True, gate=gate,
                  artifacts={name: _digest(output / name) for name in files})
    atomic_json(output / "report-manifest.json", marker)
    _latest(output)
    return output


def _latest(output):
    atomic_json(output.parent / "latest.json", {
        "schema_version": 1, "path": output.name,
        "sha256": _digest(output / "report-manifest.json")["sha256"],
    })
