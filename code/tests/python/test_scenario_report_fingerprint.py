import json
from types import SimpleNamespace

import pytest

from dev_workbench.cli import report_fingerprint


def test_report_fingerprint_tracks_evidence_without_echoing_it(tmp_path):
    context = SimpleNamespace(project_id="demo", output_dir=tmp_path)
    run = tmp_path / "run-01"
    run.mkdir()
    (run / "run-manifest.json").write_text(json.dumps({"identity": {"run_id": "run-01", "project": "demo"}}))
    incomplete = report_fingerprint(context, "run-01")
    (run / "result.json").write_text('{"result":"changed"}')
    complete = report_fingerprint(context, "run-01")
    assert set(complete) == {"fingerprint"}
    assert len(complete["fingerprint"]) == 64
    assert incomplete != complete == report_fingerprint(context, "run-01")
    (run / "env-check.json").write_text("{}")
    assert report_fingerprint(context, "run-01") != complete


def test_report_fingerprint_rejects_cross_project_identity(tmp_path):
    run = tmp_path / "run-01"
    run.mkdir()
    (run / "run-manifest.json").write_text(json.dumps({"identity": {"run_id": "run-01", "project": "other"}}))
    with pytest.raises(ValueError, match="identity mismatch"):
        report_fingerprint(SimpleNamespace(project_id="demo", output_dir=tmp_path), "run-01")
