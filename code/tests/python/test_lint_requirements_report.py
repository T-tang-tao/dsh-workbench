"""P1b：需求机检输出拆成「原始 JSON + ≤20 行摘要 md」。"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest
import yaml

CODE = Path(__file__).resolve().parents[2]
TOOL = CODE / "tools/lint-requirements.py"


def write_yaml(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(yaml.safe_dump(value, allow_unicode=True, sort_keys=False), encoding="utf-8")


def run(project: Path, *extra: str) -> "subprocess.CompletedProcess[str]":
    import subprocess

    return subprocess.run(
        [sys.executable, str(TOOL), str(project), *extra],
        capture_output=True,
        text=True,
        encoding="utf-8",
    )


@pytest.fixture
def project(tmp_path):
    root = tmp_path / "demo"
    write_yaml(root / "TEST_PROJECT.yaml", {
        "schema_version": 2,
        "project": {"id": "demo", "name": "Demo", "prefix": "DEMO"},
        "assets": {"requirements": "docs/requirements.yaml"},
    })
    write_yaml(root / "docs/requirements.yaml", {
        "modules": [{"module_id": "认证", "name": "认证", "docs": "docs/功能模块/认证", "status": "active"}],
        "changes": [],
        "requirements": [{
            "requirement_id": "DEMO-AUTH-001",
            "title": "登录",
            "module_id": "认证",
            "priority": "P1",
            "risk": "low",
            "status": "draft",
            "source": "docs/功能模块/认证/README.md",
            "description": "用户可以登录",
            "acceptance_criteria": [{
                "ac_id": "DEMO-AUTH-001-AC-001",
                "text": "给定已注册用户当输入正确口令则进入首页",
                "status": "draft",
            }],
        }],
        "traceability": {"coverage_statuses": ["active"]},
    })
    module = root / "docs/功能模块/认证"
    module.mkdir(parents=True, exist_ok=True)
    (module / "README.md").write_text("# 认证\n", encoding="utf-8")
    return root


def test_json_mode_emits_machine_payload_without_human_prose(project):
    result = run(project, "--json")

    payload = json.loads(result.stdout)
    assert payload["schema_version"] == 1
    assert payload["tool"] == "lint-requirements"
    assert payload["project"]["id"] == "demo"
    assert payload["summary"]["requirements"] == 1
    assert isinstance(payload["failures"], list) and isinstance(payload["warnings"], list)
    assert "lint-requirements:" not in result.stdout


def test_report_dir_writes_json_and_short_summary(project, tmp_path):
    out = tmp_path / "reports"
    result = run(project, "--report-dir", str(out), "--subject", "全流程机检")

    files = sorted(out.iterdir())
    assert len(files) == 2, files
    json_path = next(path for path in files if path.suffix == ".json")
    md_path = next(path for path in files if path.suffix == ".md")
    assert json_path.name.startswith("全流程机检-") and json_path.name.endswith("Z.json")

    payload = json.loads(json_path.read_text(encoding="utf-8"))
    assert payload["summary"]["requirements"] == 1

    summary = md_path.read_text(encoding="utf-8")
    assert len(summary.splitlines()) <= 20
    assert "```" not in summary
    assert "原始结果" in summary and json_path.name in summary
    assert f"report: {json_path.as_posix()}" in result.stdout or json_path.as_posix() in result.stdout


def test_default_text_mode_is_unchanged(project):
    result = run(project)

    assert result.stdout.startswith("lint-requirements: 1 requirements")
    assert "FAIL" in result.stdout or "WARN" in result.stdout
