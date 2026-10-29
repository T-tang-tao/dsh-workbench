from __future__ import annotations

from pathlib import Path

from utils.config import load_env


def test_environment_is_loaded_only_from_project_test_data(tmp_path):
    project = tmp_path / "project"
    (project / "test_data").mkdir(parents=True)
    (project / "data").mkdir()
    (project / "test_data" / "env-test.yaml").write_text("source: canonical\n", encoding="utf-8")
    (project / "data" / "env-test.yaml").write_text("source: legacy\n", encoding="utf-8")

    assert load_env("test", str(project))["source"] == "canonical"


def test_framework_does_not_contain_governance_package():
    core = Path(__file__).resolve().parents[2]
    assert not (core / "workbench").exists()
    assert not (core / "workbench_cli.py").exists()
