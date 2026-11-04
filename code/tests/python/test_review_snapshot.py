"""Review snapshots use complete, unambiguous project evidence."""
from pathlib import Path
import sys
from types import SimpleNamespace

import pytest
import yaml

RUNTIME = Path(__file__).resolve().parents[2] / "packages/dev-workbench/runtime"
sys.path[:0] = [str(RUNTIME), str(RUNTIME / "core")]

from dev_workbench.review_snapshot import review_snapshot


@pytest.fixture
def project(tmp_path):
    (tmp_path / "TEST_PROJECT.yaml").write_text("assets:\n  requirements: docs/requirements.yaml\n", encoding="utf-8")
    docs = tmp_path / "docs" / "auth"
    docs.mkdir(parents=True)
    (docs / "README.md").write_text("需求正文", encoding="utf-8")
    (docs / "产品文档.md").write_text("---\ntype: product-document\nmodule_id: auth\nrequirements: [REQ-1]\n---\n产品正文", encoding="utf-8")
    ledger = {"modules": [{"module_id": "auth", "docs": "docs/auth"}],
              "requirements": [{"requirement_id": "REQ-1", "module_id": "auth", "title": "登录", "status": "active"}]}
    ledger_path = tmp_path / "docs" / "requirements.yaml"
    ledger_path.write_text(yaml.safe_dump(ledger, allow_unicode=True), encoding="utf-8")
    return SimpleNamespace(project_dir=tmp_path), ledger_path, ledger, docs


def test_snapshot_includes_full_review_material_and_tracks_changes(project):
    context, _, _, docs = project
    snapshot = review_snapshot(context, "REQ-1")
    assert snapshot["readme"] == "需求正文"
    assert snapshot["productDocument"].endswith("产品正文")
    assert snapshot["productDocumentPath"] == "docs/auth/产品文档.md"
    (docs / "产品文档.md").write_text("产品变更", encoding="utf-8")
    updated = review_snapshot(context, "REQ-1")
    assert updated["fingerprints"]["productDocument"] != snapshot["fingerprints"]["productDocument"]


def test_snapshot_rejects_ambiguous_requirements_and_modules(project):
    context, ledger_path, ledger, _ = project
    ledger["requirements"].append(dict(ledger["requirements"][0]))
    ledger_path.write_text(yaml.safe_dump(ledger, allow_unicode=True), encoding="utf-8")
    with pytest.raises(ValueError, match="exactly once"):
        review_snapshot(context, "REQ-1")
    ledger["requirements"].pop()
    ledger["modules"].append(dict(ledger["modules"][0]))
    ledger_path.write_text(yaml.safe_dump(ledger, allow_unicode=True), encoding="utf-8")
    with pytest.raises(ValueError, match="exactly once"):
        review_snapshot(context, "REQ-1")


def test_snapshot_rejects_missing_oversize_and_non_utf8_documents(project):
    context, _, _, docs = project
    document = docs / "产品文档.md"
    document.unlink()
    with pytest.raises(FileNotFoundError):
        review_snapshot(context, "REQ-1")
    document.write_bytes(b"x" * (512 * 1024 + 1))
    with pytest.raises(ValueError, match="exceeds"):
        review_snapshot(context, "REQ-1")
    document.write_bytes(b"\xff")
    with pytest.raises(UnicodeDecodeError):
        review_snapshot(context, "REQ-1")


def test_snapshot_rejects_unsafe_module_path(project):
    context, ledger_path, ledger, _ = project
    ledger["modules"][0]["docs"] = "../outside"
    ledger_path.write_text(yaml.safe_dump(ledger, allow_unicode=True), encoding="utf-8")
    with pytest.raises(ValueError, match="directory is invalid"):
        review_snapshot(context, "REQ-1")


def test_snapshot_rejects_document_change_during_read(project, monkeypatch):
    import dev_workbench.review_snapshot as module
    context, _, _, docs = project
    original = module._read_document
    calls = 0
    def changing(path, root):
        nonlocal calls
        calls += 1
        if calls == 3:
            (docs / "README.md").write_text("changed", encoding="utf-8")
        return original(path, root)
    monkeypatch.setattr(module, "_read_document", changing)
    with pytest.raises(ValueError, match="changed while reading"):
        review_snapshot(context, "REQ-1")


def test_confirmation_preserves_history_and_invalidates_after_edits(project):
    from dev_workbench.review_confirmations import confirmation_status, confirm_product_document
    context, _, _, docs = project
    assert confirmation_status(context, "REQ-1") == {"confirmed": False, "history": []}
    snapshot = review_snapshot(context, "REQ-1")
    payload = {"requirementId": "REQ-1", "confirmedBy": "reviewer", "fingerprints": snapshot["fingerprints"],
               "productDocumentPath": snapshot["productDocumentPath"]}
    first = confirm_product_document(context, payload)
    assert first["confirmed"] and len(first["history"]) == 1
    (docs / "产品文档.md").write_text("---\ntype: product-document\nmodule_id: auth\nrequirements: [REQ-1]\n---\n变更后的产品正文", encoding="utf-8")
    assert not confirmation_status(context, "REQ-1")["confirmed"]
    with pytest.raises(ValueError, match="changed"):
        confirm_product_document(context, payload)
    snapshot = review_snapshot(context, "REQ-1")
    payload["fingerprints"] = snapshot["fingerprints"]
    second = confirm_product_document(context, payload)
    assert second["confirmed"] and len(second["history"]) == 2
    assert second["history"][0] == first["history"][0]


def test_confirmation_rejects_unrelated_product_document(project):
    from dev_workbench.review_confirmations import confirm_product_document
    context, _, _, docs = project
    (docs / "产品文档.md").write_text("---\ntype: product-document\nmodule_id: auth\nrequirements: [OTHER]\n---\n正文", encoding="utf-8")
    snapshot = review_snapshot(context, "REQ-1")
    with pytest.raises(ValueError, match="does not declare"):
        confirm_product_document(context, {"requirementId": "REQ-1", "confirmedBy": "reviewer",
                                           "fingerprints": snapshot["fingerprints"],
                                           "productDocumentPath": snapshot["productDocumentPath"]})


def test_confirmation_rejects_draft_and_corrupt_record(project):
    from dev_workbench.review_confirmations import confirmation_status, confirm_product_document
    context, ledger_path, ledger, _ = project
    ledger["requirements"][0]["status"] = "draft"
    ledger_path.write_text(yaml.safe_dump(ledger, allow_unicode=True), encoding="utf-8")
    snapshot = review_snapshot(context, "REQ-1")
    with pytest.raises(ValueError, match="active"):
        confirm_product_document(context, {"requirementId": "REQ-1", "confirmedBy": "reviewer",
                                           "fingerprints": snapshot["fingerprints"],
                                           "productDocumentPath": snapshot["productDocumentPath"]})
    path = context.project_dir / "docs/功能模块/product-doc-confirmations.json"
    path.write_text('{"version": 1, "records": [{}]}', encoding="utf-8")
    with pytest.raises(ValueError, match="Invalid confirmation record"):
        confirmation_status(context, "REQ-1")


def test_confirmation_rejects_change_before_publication(project, monkeypatch):
    import dev_workbench.review_confirmations as module
    context, _, _, docs = project
    snapshot = review_snapshot(context, "REQ-1")
    payload = {"requirementId": "REQ-1", "confirmedBy": "reviewer", "fingerprints": snapshot["fingerprints"],
               "productDocumentPath": snapshot["productDocumentPath"]}
    original = module.review_snapshot
    calls = 0
    def changing(*args):
        nonlocal calls
        calls += 1
        if calls == 2:
            (docs / "产品文档.md").write_text("changed during confirmation", encoding="utf-8")
        return original(*args)
    monkeypatch.setattr(module, "review_snapshot", changing)
    with pytest.raises(ValueError, match="changed"):
        module.confirm_product_document(context, payload)
    assert module.confirmation_status(context, "REQ-1") == {"confirmed": False, "history": []}

