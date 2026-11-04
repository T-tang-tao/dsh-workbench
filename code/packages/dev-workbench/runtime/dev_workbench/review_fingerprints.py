"""Content fingerprints for requirement-scoped review evidence.

These values identify reviewed content; they do not themselves constitute a review.
"""
from __future__ import annotations

from datetime import date, datetime
import hashlib
import json
from typing import Any, Mapping


def _json_default(value: Any) -> str:
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    raise TypeError(f"Unsupported requirement value: {type(value).__name__}")


def _digest(domain: bytes, *parts: bytes) -> str:
    digest = hashlib.sha256()
    digest.update(domain)
    for part in parts:
        digest.update(len(part).to_bytes(8, "big"))
        digest.update(part)
    return digest.hexdigest()


def review_fingerprints(requirement: Mapping[str, Any], requirement_document: bytes,
                        product_document: bytes) -> dict[str, str]:
    """Fingerprint the complete requirement entry, its module README, and product document.

    The whole README is deliberately included: it contains the requirement prose,
    and sharing the file can conservatively invalidate other reviews in the module.
    Callers must read complete existing files and validate their paths before calling.
    """
    payload = json.dumps(requirement, ensure_ascii=False, sort_keys=True, separators=(",", ":"),
                         allow_nan=False, default=_json_default).encode("utf-8")
    return {
        "requirement": _digest(b"requirement-review-v1\0", payload, requirement_document),
        "productDocument": _digest(b"product-document-review-v1\0", product_document),
    }
