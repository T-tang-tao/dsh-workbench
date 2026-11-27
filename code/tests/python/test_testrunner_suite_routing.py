"""套件路由、case type 校验与 runner 插件注册。"""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

import pytest
import yaml


class FakeItem:
    def __init__(self, markers: set[str] | None = None):
        self.markers = set(markers or ())

    def get_closest_marker(self, name: str):
        return object() if name in self.markers else None


def test_native_suite_defaults_to_api():
    from dev_workbench.pytest_adapter import native_suite

    assert native_suite(FakeItem()) == "api"
    assert native_suite(FakeItem({"perf"})) == "perf"


@pytest.mark.parametrize(
    "case,suite,expected",
    [
        (None, "api", True),
        (None, "perf", False),
        ({"type": "perf"}, "perf", True),
        ({"type": "perf"}, "api", False),
        ({"type": "perf"}, "all", True),
        ({"type": "unknown"}, "api", False),
    ],
)
def test_suite_matches(case, suite, expected):
    from dev_workbench.pytest_adapter import suite_matches

    assert suite_matches(FakeItem(), case, suite) is expected


def test_validate_case_rejects_unknown_type():
    from utils.case_schema import CaseValidationError, validate_case

    case = {
        "case_id": "demo_perf_001",
        "execution_model": "pytest",
        "type": "bad",
        "inputs": {},
        "expectations": {},
        "automation": {"status": "planned", "implementation": "testcases/demo/perf/test_x.py"},
    }
    with pytest.raises(CaseValidationError, match="type"):
        validate_case(case)


def test_validate_case_accepts_perf_type():
    from utils.case_schema import validate_case

    case = {
        "case_id": "demo_perf_001",
        "execution_model": "pytest",
        "type": "perf",
        "inputs": {},
        "expectations": {},
        "automation": {"status": "planned", "implementation": "testcases/demo/perf/test_x.py"},
    }
    assert validate_case(case) is case


def test_runner_registers_engine_fixture_plugin(monkeypatch, tmp_path):
    from runner.service import build_pytest_argv
    from dev_workbench import automation

    monkeypatch.setattr(automation, "automation_case_paths", lambda _project: [])
    spec = SimpleNamespace(
        test_entry=tmp_path / "testcases",
        project_dir=tmp_path,
        core_dir=Path(__file__).resolve().parents[2] / "packages/dev-workbench/runtime/core",
        keyword=None,
        report="json",
        output_dir=tmp_path / "reports",
    )
    argv = build_pytest_argv(spec)
    assert "-p" in argv
    assert "testrunner.fixtures" in argv
    assert "core.conftest" in argv


def test_default_manifests_use_root_suite_entries():
    root = Path(__file__).resolve().parents[2]
    template = root / "packages/dev-workbench/templates/projects/_template/TEST_PROJECT.yaml"
    data = yaml.safe_load(template.read_text(encoding="utf-8"))
    assert data["execution"]["suites"] == {"api": "testcases", "workflow": "testcases", "perf": "testcases"}
    workspace = root.parent / "workspace/TEST_PROJECT.yaml"
    data = yaml.safe_load(workspace.read_text(encoding="utf-8"))
    assert data["execution"]["suites"]["perf"] == "testcases"
