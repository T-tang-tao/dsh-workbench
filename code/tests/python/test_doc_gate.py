"""服务端模块产品文档门禁：只在 collaboration.doc_gate=block 时生效。"""
from __future__ import annotations

from pathlib import Path

import pytest
import yaml

from fixture_workspace import build_workspace
from ledger_fixture import write_requirements
from workbench.doc_gate import enforce_requirement_doc_gate
from workbench.io import WriteError
from workbench.requirement_versions import create_draft


def project_with_gate(tmp_path: Path, gate: str = "block") -> Path:
    root = build_workspace(tmp_path / "ws")
    project = root / "project/demo"
    manifest_path = project / "TEST_PROJECT.yaml"
    manifest = yaml.safe_load(manifest_path.read_text(encoding="utf-8"))
    manifest["collaboration"] = {"mode": "git", "baseline_branch": "master", "doc_gate": gate}
    manifest_path.write_text(yaml.safe_dump(manifest, sort_keys=False), encoding="utf-8")
    write_requirements(project / "docs/requirements.yaml", {
        "modules": [{"module_id": "demo", "name": "Demo", "docs": "docs/功能模块/demo", "status": "draft"}],
        "requirements": [],
    })
    return project


def test_blocks_new_requirement_without_module_doc(tmp_path):
    project = project_with_gate(tmp_path)
    with pytest.raises(WriteError) as raised:
        enforce_requirement_doc_gate(project, "demo")
    assert raised.value.code == "DOC_GATE_BLOCKED"
    with pytest.raises(WriteError) as integrated:
        create_draft(project, {
            "moduleId": "demo",
            "title": "Demo requirement",
            "description": "A requirement that should be blocked before writing.",
            "source": "docs/功能模块/demo/README.md",
            "acceptanceCriteria": [{"text": "当写入时则返回 DOC_GATE_BLOCKED"}],
            "expectedRevision": 0,
            "idempotencyKey": "doc-gate-blocked-1",
        })
    assert integrated.value.code == "DOC_GATE_BLOCKED"


def test_activation_blocks_draft_doc(tmp_path, monkeypatch):
    project = project_with_gate(tmp_path)
    monkeypatch.setattr("dev_workbench.product_docs.product_doc_report", lambda context: {
        "available": True, "errors": [],
        "modules": [{"moduleId": "demo", "exists": True, "state": "draft", "status": "draft", "issues": []}],
    })
    with pytest.raises(WriteError) as raised:
        enforce_requirement_doc_gate(project, "demo", activation=True)
    assert raised.value.code == "DOC_NOT_ACTIVE"


def test_gate_is_off_when_config_is_not_block(tmp_path):
    project = project_with_gate(tmp_path, gate="warn")
    enforce_requirement_doc_gate(project, "demo")
