"""R10/R7 的模块分层回归：嵌套目录、父模块分组、路径不匹配与空层级。"""
from __future__ import annotations

import os
from pathlib import Path
import subprocess
import sys

import pytest
import yaml

TOOLS = Path(__file__).resolve().parents[2] / "tools" / "lint-requirements.py"


def write_project(tmp_path: Path, modules: list[dict], requirements: list[dict]) -> Path:
    project = tmp_path / "demo"
    (project / "docs" / "功能模块").mkdir(parents=True)
    (project / "TEST_PROJECT.yaml").write_text(
        yaml.safe_dump(
            {
                "schema_version": 2,
                "project": {"id": "demo", "name": "Demo", "prefix": "DEMO"},
                "assets": {"requirements": "docs/功能模块/requirements.yaml"},
            },
            allow_unicode=True,
            sort_keys=False,
        ),
        encoding="utf-8",
    )
    (project / "docs" / "功能模块" / "requirements.yaml").write_text(
        yaml.safe_dump({"modules": modules, "requirements": requirements}, allow_unicode=True, sort_keys=False),
        encoding="utf-8",
    )
    return project


def requirement(requirement_id: str, module_id: str) -> dict:
    return {
        "requirement_id": requirement_id,
        "title": "分层模块下的需求",
        "module_id": module_id,
        "priority": "P1",
        "risk": "medium",
        "status": "draft",
        "source": "docs/功能模块/README.md",
        "description": "用于验证模块分层的机检规则。",
        "acceptance_criteria": [
            {
                "ac_id": f"{requirement_id}-AC-001",
                "text": "当用户执行操作时返回 HTTP 200 并写入一条可核对的记录。",
                "status": "draft",
            }
        ],
    }


def module_project(tmp_path: Path, requirement_row: dict) -> Path:
    return write_project(
        tmp_path,
        [{"module_id": "项目管理", "name": "项目管理", "docs": "docs/功能模块/项目管理", "status": "draft"}],
        [requirement_row],
    )


def run_lint(project: Path) -> subprocess.CompletedProcess:
    # Windows 下子进程默认按 cp936 打印中文，父进程按 utf-8 解码会变成乱码：
    # 强制子进程用 utf-8 输出，断言才对得上（与 test_product_docs.py 同口径）。
    env = dict(os.environ)
    env["PYTHONIOENCODING"] = "utf-8"
    return subprocess.run(
        [sys.executable, str(TOOLS), str(project)],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=env,
    )


def test_nested_module_path_matches_and_parent_can_group(tmp_path):
    project = write_project(
        tmp_path,
        [
            {"module_id": "项目管理", "name": "项目管理", "docs": "docs/功能模块/项目管理", "status": "draft"},
            {"module_id": "项目管理/需求管理", "name": "需求管理", "docs": "docs/功能模块/项目管理/需求管理", "status": "draft"},
        ],
        [requirement("DEMO-PM-001", "项目管理/需求管理")],
    )
    result = run_lint(project)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "0 FAIL" in result.stdout
    assert "[R7]" not in result.stdout
    assert "[R10]" not in result.stdout


def test_flat_module_still_passes(tmp_path):
    project = write_project(
        tmp_path,
        [{"module_id": "网关", "name": "网关与鉴权", "docs": "docs/功能模块/网关", "status": "draft"}],
        [requirement("DEMO-GATEWAY-001", "网关")],
    )
    result = run_lint(project)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "[R10]" not in result.stdout


def test_numeric_prefix_in_module_directory_fails(tmp_path):
    project = write_project(
        tmp_path,
        [{"module_id": "网关", "name": "网关与鉴权", "docs": "docs/功能模块/01-网关", "status": "draft"}],
        [requirement("DEMO-GATEWAY-001", "网关")],
    )
    result = run_lint(project)
    assert result.returncode == 1
    assert "[R10]" in result.stdout
    assert "与模块 ID 不一致" in result.stdout


def test_numeric_prefix_in_module_id_fails(tmp_path):
    project = write_project(
        tmp_path,
        [{"module_id": "01-网关", "name": "网关与鉴权", "docs": "docs/功能模块/01-网关", "status": "draft"}],
        [requirement("DEMO-GATEWAY-001", "01-网关")],
    )
    result = run_lint(project)
    assert result.returncode == 1
    assert "[R10]" in result.stdout
    assert "数字前缀" in result.stdout


def test_nested_module_directory_mismatch_fails(tmp_path):
    project = write_project(
        tmp_path,
        [
            {"module_id": "项目管理", "name": "项目管理", "docs": "docs/功能模块/项目管理", "status": "draft"},
            {"module_id": "项目管理/需求管理", "name": "需求管理", "docs": "docs/功能模块/项目管理/方案审阅", "status": "draft"},
        ],
        [requirement("DEMO-PM-001", "项目管理/需求管理")],
    )
    result = run_lint(project)
    assert result.returncode == 1
    assert "[R10]" in result.stdout
    assert "与模块 ID 不一致" in result.stdout


def test_empty_module_segment_fails(tmp_path):
    project = write_project(
        tmp_path,
        [
            {"module_id": "项目管理", "name": "项目管理", "docs": "docs/功能模块/项目管理", "status": "draft"},
            {"module_id": "项目管理//需求管理", "name": "需求管理", "docs": "docs/功能模块/项目管理/需求管理", "status": "draft"},
        ],
        [requirement("DEMO-PM-001", "项目管理//需求管理")],
    )
    result = run_lint(project)
    assert result.returncode == 1
    assert "[R10]" in result.stdout
    assert "空层级" in result.stdout


def test_declared_child_without_requirement_fails(tmp_path):
    project = write_project(
        tmp_path,
        [
            {"module_id": "项目管理", "name": "项目管理", "docs": "docs/功能模块/项目管理", "status": "draft"},
            {"module_id": "项目管理/需求管理", "name": "需求管理", "docs": "docs/功能模块/项目管理/需求管理", "status": "draft"},
        ],
        [requirement("DEMO-PM-001", "项目管理")],
    )
    result = run_lint(project)
    assert result.returncode == 1
    assert "[R7]" in result.stdout
    assert "项目管理/需求管理" in result.stdout


@pytest.mark.parametrize("code_impact", ["module", "none", None])
def test_code_impact_accepts_module_none_and_omitted(tmp_path, code_impact):
    """R12：module / none / 不写（等于 module）三种情况都必须通过。"""
    row = requirement("DEMO-PM-001", "项目管理")
    if code_impact is not None:
        row["code_impact"] = code_impact
    project = module_project(tmp_path, row)
    result = run_lint(project)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "[R12]" not in result.stdout


def test_code_impact_rejects_unknown_value(tmp_path):
    """R12：非法取值 FAIL，文案带需求 ID 与非法值。"""
    row = requirement("DEMO-PM-001", "项目管理")
    row["code_impact"] = "development"
    project = module_project(tmp_path, row)
    result = run_lint(project)
    assert result.returncode == 1
    assert "[R12]" in result.stdout
    assert "DEMO-PM-001" in result.stdout
    assert "development" in result.stdout
