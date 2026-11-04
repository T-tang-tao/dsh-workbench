"""Append-only, requirement-scoped product-document confirmation evidence."""
from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
from typing import Any
from uuid import uuid4

from dev_workbench.product_docs import _declared_requirements, _frontmatter
from dev_workbench.project_settings import _atomic_write
from dev_workbench.review_snapshot import review_snapshot
from security.paths import ensure_within


def _path(context: Any) -> Path:
    root = Path(context.project_dir).resolve()
    path = root / "docs/功能模块/product-doc-confirmations.json"
    if path.is_symlink():
        raise ValueError("Confirmation record must not be a symbolic link")
    return ensure_within(path, root, label="confirmations")


@contextmanager
def _lock(path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    lock = path.with_name(path.name + ".lock")
    with lock.open("a+b") as stream:
        if stream.tell() == 0:
            stream.write(b"0")
            stream.flush()
        stream.seek(0)
        try:
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as exc:
            raise ValueError("Confirmation records are busy; retry") from exc
        try:
            yield
        finally:
            stream.seek(0)
            if os.name == "nt":
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(stream.fileno(), fcntl.LOCK_UN)


def _records(path: Path) -> list[dict[str, str]]:
    if path.is_symlink():
        raise ValueError("Confirmation record must not be a symbolic link")
    if not path.exists():
        return []
    value = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(value, dict) or value.get("version") != 1 or not isinstance(value.get("records"), list):
        raise ValueError("Invalid confirmation record file")
    fields = ("id", "requirementId", "requirementFingerprint", "productDocumentFingerprint", "productDocumentPath", "confirmedAt", "confirmedBy")
    for row in value["records"]:
        if not isinstance(row, dict) or any(not isinstance(row.get(key), str) or not row[key].strip() for key in fields):
            raise ValueError("Invalid confirmation record")
        if any(not re.fullmatch(r"[0-9a-f]{64}", row[key]) for key in ("requirementFingerprint", "productDocumentFingerprint")):
            raise ValueError("Invalid confirmation fingerprint")
    return value["records"]


def _associated(snapshot: dict[str, Any], requirement_id: str) -> bool:
    meta, _, _, _ = _frontmatter(snapshot["productDocument"])
    return bool(meta and meta.get("type") == "product-document"
                and meta.get("module_id") == snapshot["requirement"].get("module_id")
                and requirement_id in _declared_requirements(meta))


def confirmation_status(context: Any, requirement_id: str) -> dict[str, Any]:
    records = [row for row in _records(_path(context)) if row["requirementId"] == requirement_id]
    if not records:
        return {"confirmed": False, "history": []}
    current = review_snapshot(context, requirement_id)
    latest = records[-1]
    valid = (current["requirement"].get("status") == "active"
             and _associated(current, requirement_id)
             and latest["productDocumentPath"] == current["productDocumentPath"]
             and latest["requirementFingerprint"] == current["fingerprints"]["requirement"]
             and latest["productDocumentFingerprint"] == current["fingerprints"]["productDocument"])
    return {"confirmed": valid, "history": records}


def confirm_product_document(context: Any, payload: dict[str, Any]) -> dict[str, Any]:
    identity = payload.get("requirementId")
    actor = payload.get("confirmedBy")
    expected = payload.get("fingerprints")
    document_path = payload.get("productDocumentPath")
    if not isinstance(actor, str) or not actor.strip() or not isinstance(expected, dict) or not isinstance(document_path, str) or not document_path:
        raise ValueError("Confirmation requires reviewer, document path, and reviewed fingerprints")
    path = _path(context)
    with _lock(path):
        records = _records(path)
        snapshot = review_snapshot(context, identity)
        if snapshot["requirement"].get("status") != "active":
            raise ValueError("Only an active requirement can be confirmed")
        if not _associated(snapshot, identity):
            raise ValueError("Product document does not declare this requirement and module")
        if expected != snapshot["fingerprints"] or document_path != snapshot["productDocumentPath"]:
            raise ValueError("Review material changed; refresh and review again")
        record = {"id": str(uuid4()), "requirementId": identity,
                  "requirementFingerprint": expected["requirement"],
                  "productDocumentFingerprint": expected["productDocument"],
                  "productDocumentPath": document_path,
                  "confirmedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"), "confirmedBy": actor.strip()}
        data = json.dumps({"version": 1, "records": [*records, record]}, ensure_ascii=False, indent=2).encode("utf-8")
        def check() -> None:
            current = review_snapshot(context, identity)
            if current["requirement"].get("status") != "active" or current["fingerprints"] != expected or current["productDocumentPath"] != document_path:
                raise ValueError("Review material changed; refresh and review again")
        _atomic_write(path, data, check)
    return confirmation_status(context, identity)
