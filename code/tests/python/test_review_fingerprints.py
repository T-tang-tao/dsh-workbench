"""Fingerprints must track all content presented for human review."""
from datetime import date
import sys
from pathlib import Path

import pytest

RUNTIME = Path(__file__).resolve().parents[2] / "packages/dev-workbench/runtime"
sys.path.insert(0, str(RUNTIME))

from dev_workbench.review_fingerprints import review_fingerprints


def test_review_fingerprints_are_canonical_and_content_bound():
    requirement = {"requirement_id": "REQ-1", "title": "登录", "updated": date(2026, 1, 2),
                   "acceptance_criteria": [{"ac_id": "AC-1", "text": "成功"}]}
    original = review_fingerprints(requirement, b"requirement prose", b"product document")
    reordered = dict(reversed(list(requirement.items())))
    assert original == review_fingerprints(reordered, b"requirement prose", b"product document")
    assert original["requirement"] != review_fingerprints({**requirement, "title": "changed"}, b"requirement prose", b"product document")["requirement"]
    assert original["requirement"] != review_fingerprints(requirement, b"changed prose", b"product document")["requirement"]
    changed_product = review_fingerprints(requirement, b"requirement prose", b"changed document")
    assert original["requirement"] == changed_product["requirement"]
    assert original["productDocument"] != changed_product["productDocument"]


def test_review_fingerprints_reject_unserializable_values():
    with pytest.raises(TypeError):
        review_fingerprints({"value": object()}, b"", b"")
    with pytest.raises(ValueError):
        review_fingerprints({"value": float("nan")}, b"", b"")
