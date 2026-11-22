"""R12 回归：模块 README 的八段结构与顺序（段名清单来自 lint-requirements.py 的 SECTION_TITLES）。"""
from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess
import sys

import pytest
import yaml

TOOLS = Path(__file__).resolve().parents[2] / "tools" / "lint-requirements.py"
WORKSPACE = Path(__file__).resolve().parents[3] / "workspace"

SECTIONS = (
    "背景与问题",
    "目标与非目标",
    "用户与场景",
    "行为规则",
    "验收标准",
    "边界与异常",
    "非功能",
    "依赖、风险与待确认",
)

LONG_TEXT = "这一段的正文写足了信息，包含可观测的行为与判定依据，长度超过二十个字。"


def run(project: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(TOOLS), str(project), *args],
        capture_output=True,
        text=True,
        encoding="utf-8",
        # 继承 USERPROFILE/APPDATA 等变量：yaml 装在用户级 site-packages，
        # 清空整个 env 会让 lint-requirements.py 子进程无法 import yaml。
        # PATH 置空保留隔离外部工具的意图，sys.executable 已是绝对路径不受影响。
        env={**os.environ, "PYTHONUTF8": "1", "PATH": ""},
    )


def body(count: int = 8, override: dict[int, str] | None = None) -> str:
    """拼 8 段（默认每段正文都够长）；override 按段序号覆盖段正文。"""
    override = override or {}
    lines = ["## DEMO-AUTH-001 登录", ""]
    for index, title in enumerate(SECTIONS, start=1):
        lines.append(f"### {index}. {title}")
        lines.append("")
        lines.append(override.get(index, LONG_TEXT))
        lines.append("")
    return "\n".join(lines)


def project_with_readme(tmp_path: Path, readme: str) -> Path:
    project = tmp_path / "demo"
    module = project / "docs" / "功能模块" / "认证"
    module.mkdir(parents=True)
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
        yaml.safe_dump(
            {
                "modules": [{"module_id": "认证", "name": "认证", "docs": "docs/功能模块/认证"}],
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
            },
            allow_unicode=True,
            sort_keys=False,
        ),
        encoding="utf-8",
    )
    (module / "README.md").write_text(readme, encoding="utf-8")
    return project


def failures(result: subprocess.CompletedProcess[str]) -> list[str]:
    return [line for line in result.stdout.splitlines() if line.startswith("FAIL [R12]")]


def warnings(result: subprocess.CompletedProcess[str]) -> list[str]:
    return [line for line in result.stdout.splitlines() if line.startswith("WARN [R12]")]


def test_complete_structure_passes(tmp_path: Path):
    result = run(project_with_readme(tmp_path, body()))

    assert failures(result) == []
    assert warnings(result) == []
    assert "0 FAIL" in result.stdout


def test_missing_section_fails(tmp_path: Path):
    readme = body()
    readme = readme.replace(f"### 3. {SECTIONS[2]}\n\n{LONG_TEXT}\n\n", "")
    result = run(project_with_readme(tmp_path, readme))

    assert any("缺少第 3 段「用户与场景」" in line for line in failures(result)), result.stdout


def test_wrong_order_reports_sequence_error(tmp_path: Path):
    # 第 2、3 段互换：段名都合法，只是位置错。
    readme = body().replace(
        f"### 2. {SECTIONS[1]}\n\n{LONG_TEXT}\n\n### 3. {SECTIONS[2]}",
        f"### 2. {SECTIONS[2]}\n\n{LONG_TEXT}\n\n### 3. {SECTIONS[1]}",
    )
    result = run(project_with_readme(tmp_path, readme))

    assert any(
        "八段顺序错误：第 2 段应为「目标与非目标」，实际「用户与场景」" in line for line in failures(result)
    ), result.stdout


def test_wrong_number_is_a_heading_problem(tmp_path: Path):
    readme = body().replace("### 3. 用户与场景", "### 5. 用户与场景")
    result = run(project_with_readme(tmp_path, readme))

    assert any(
        "第 3 段标题不规范「5. 用户与场景」，应为「3. 用户与场景」" in line for line in failures(result)
    ), result.stdout


def test_synonym_title_is_rejected(tmp_path: Path):
    readme = body().replace("### 6. 边界与异常", "### 6. 边界与异常处理")
    result = run(project_with_readme(tmp_path, readme))

    assert any(
        "第 6 段标题不规范「6. 边界与异常处理」，应为「6. 边界与异常」" in line for line in failures(result)
    ), result.stdout


def test_empty_section_fails(tmp_path: Path):
    result = run(project_with_readme(tmp_path, body(override={4: ""})))

    assert any("第 4 段「行为规则」正文为空" in line for line in failures(result)), result.stdout


def test_short_section_is_a_warning(tmp_path: Path):
    result = run(project_with_readme(tmp_path, body(override={7: "暂未定义。"})))

    assert failures(result) == []
    assert any("第 7 段「非功能」正文不足 20 字（5 字）" in line for line in warnings(result)), result.stdout


def test_ninth_section_is_rejected(tmp_path: Path):
    readme = body() + "\n### 9. 附录\n\n这是八段之外的第九段，应当被判不规范。\n"
    result = run(project_with_readme(tmp_path, readme))

    assert any("第 9 段标题不规范「9. 附录」" in line for line in failures(result)), result.stdout


def test_requirements_without_a_readme_section_are_out_of_scope(tmp_path: Path):
    # 只写模块概述、没有 ## <需求ID> 章节：R12 只管章节内部，不在这里报缺段。
    result = run(project_with_readme(tmp_path, "# 认证\n\n本模块负责账号认证。\n"))

    assert failures(result) == []


@pytest.mark.skipif(not (WORKSPACE / "TEST_PROJECT.yaml").is_file(), reason="真实 workspace 不在本机检出里")
def test_real_workspace_has_no_r12_failures():
    """现有 45 条需求的八段结构必须全过——这条防的是以后改坏真实资产。"""
    result = run(WORKSPACE, "--json")
    payload = json.loads(result.stdout)

    r12 = [item for item in payload["failures"] if item.startswith("[R12]")]
    assert r12 == [], r12
