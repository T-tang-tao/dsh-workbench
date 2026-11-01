"""tools/apply-requirement-review.py：按人的评审结论批量流转需求状态。"""
from __future__ import annotations

import os
from pathlib import Path
import subprocess
import sys

import yaml

TOOLS_DIR = Path(__file__).resolve().parents[2] / "tools"
APPLY = TOOLS_DIR / "apply-requirement-review.py"
LINT = TOOLS_DIR / "lint-requirements.py"

README = """---
title: 示例模块需求
type: requirements
---

# 示例模块需求

| 编号 | 名称 | 状态 | 证据 |
| --- | --- | --- | --- |
| A1-F1 | 示例需求一 | 已验证 | reports/a.json |
"""

PRODUCT_DOC = """---
title: 示例模块产品文档
type: product-document
doc_id: PD-A1-001
module_id: A1-demo
status: draft
version: v0.1
updated: 2026-10-30
owner: 示例
requirements: []
---

# 示例模块产品文档

## 12. 待确认问题与变更记录

| 日期 | 版本 | 变更 | 作者 |
| --- | --- | --- | --- |
| 2026-10-30 | v0.1 | 首次成文 | 示例 |
"""

CHECKLIST = """---
title: 需求评审清单
---

# 需求评审清单

| 需求 ID | 功能点 | 标题 | 优先级 | 风险 | 需求档状态 | 等级 | 证据链接 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| DEMO-A1-01 | A1-F1 | 示例需求一 | P1 | medium | 已验证 | A | 1 条 |
"""


def requirement(requirement_id: str = "DEMO-A1-01", title: str = "示例需求一") -> dict:
    return {
        "requirement_id": requirement_id,
        "title": title,
        "module_id": "A1-demo",
        "priority": "P1",
        "risk": "medium",
        "status": "draft",
        "source": "docs/requirements/A1-demo/requirements.md A1-F1",
        "description": "示例需求描述，用于验证评审流转脚本。",
        "acceptance_criteria": [
            {
                "ac_id": f"{requirement_id}-AC-001",
                "text": "当用户打开页面时显示标题与版本号，刷新后保持一致。",
                "status": "draft",
            }
        ],
    }


def write_project(tmp_path: Path, requirements: list[dict] | None = None, product_doc: bool = True) -> Path:
    project = tmp_path / "demo"
    module_dir = project / "docs" / "功能模块" / "A1-demo"
    module_dir.mkdir(parents=True)
    (project / "TEST_PROJECT.yaml").write_text(
        yaml.safe_dump({"schema_version": 2, "project": {"id": "demo", "name": "Demo"}}, allow_unicode=True, sort_keys=False),
        encoding="utf-8",
    )
    ledger = {
        "modules": [{"module_id": "A1-demo", "name": "示例模块", "docs": "docs/功能模块/A1-demo"}],
        "requirements": requirements if requirements is not None else [requirement(), requirement("DEMO-A1-02", "示例需求二")],
        "changes": [],
        "traceability": {"coverage_statuses": ["active"], "warnings_as_errors": False},
    }
    (project / "docs" / "功能模块" / "requirements.yaml").write_text(
        "# 示例台账\n" + yaml.safe_dump(ledger, allow_unicode=True, sort_keys=False, width=200),
        encoding="utf-8",
    )
    (module_dir / "README.md").write_text(README, encoding="utf-8")
    if product_doc:
        (module_dir / "产品文档.md").write_text(PRODUCT_DOC, encoding="utf-8")
    (project / "docs" / "功能模块" / "需求评审清单.md").write_text(CHECKLIST, encoding="utf-8")
    return project


def run(script: Path, *args: str) -> subprocess.CompletedProcess:
    env = dict(os.environ)
    env["PYTHONIOENCODING"] = "utf-8"
    return subprocess.run(
        [sys.executable, str(script), *args],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=env,
    )


def record_path(project: Path) -> Path:
    return project / "docs" / "功能模块" / "需求评审记录.yaml"


def write_record(project: Path, entries: list[dict]) -> Path:
    path = record_path(project)
    path.write_text(
        yaml.safe_dump({"schema": 1, "project": "demo", "reviews": entries}, allow_unicode=True, sort_keys=False, width=200),
        encoding="utf-8",
    )
    return path


def pass_entry(requirement_id: str = "DEMO-A1-01", **overrides) -> dict:
    entry = {
        "requirement_id": requirement_id,
        "conclusion": "pass",
        "reviewer": "王五",
        "date": "2026-11-01",
        "basis": "需求评审清单 A 级，证据 reports/a.json 可达",
        "note": "",
    }
    entry.update(overrides)
    return entry


def ledger_of(project: Path) -> dict:
    return yaml.safe_load((project / "docs" / "功能模块" / "requirements.yaml").read_text(encoding="utf-8-sig"))


def status_of(project: Path, requirement_id: str) -> str:
    for item in ledger_of(project)["requirements"]:
        if item["requirement_id"] == requirement_id:
            return item["status"]
    raise AssertionError(f"台账里没有 {requirement_id}")


def readme_text(project: Path) -> str:
    return (project / "docs" / "功能模块" / "A1-demo" / "README.md").read_text(encoding="utf-8")


def doc_text(project: Path) -> str:
    return (project / "docs" / "功能模块" / "A1-demo" / "产品文档.md").read_text(encoding="utf-8")


def test_init_generates_skeleton_and_does_not_overwrite(tmp_path):
    project = write_project(tmp_path)

    first = run(APPLY, "--project", str(project), "--init")
    assert first.returncode == 0, first.stdout + first.stderr
    data = yaml.safe_load(record_path(project).read_text(encoding="utf-8"))
    assert data["project"] == "demo"
    assert [item["requirement_id"] for item in data["reviews"]] == ["DEMO-A1-01", "DEMO-A1-02"]
    assert all(item["conclusion"] == "" for item in data["reviews"])
    # hint 抄自需求评审清单，供评审人参考，不参与判定
    assert data["reviews"][0]["hint"] == "A 级 · 需求档状态 已验证"

    record_path(project).write_text("# 我改过了\n", encoding="utf-8")
    second = run(APPLY, "--project", str(project), "--init")
    assert second.returncode == 0
    assert record_path(project).read_text(encoding="utf-8") == "# 我改过了\n"


def test_init_can_filter_by_checklist_grade(tmp_path):
    project = write_project(tmp_path)
    result = run(APPLY, "--project", str(project), "--init", "--grades", "A")
    assert result.returncode == 0, result.stdout + result.stderr
    text = record_path(project).read_text(encoding="utf-8")
    data = yaml.safe_load(text)
    assert [item["requirement_id"] for item in data["reviews"]] == ["DEMO-A1-01"]
    assert "另有 1 条 draft 需求未列出" in text


def test_record_missing_asks_for_init(tmp_path):
    project = write_project(tmp_path)
    result = run(APPLY, "--project", str(project))
    assert result.returncode == 2
    assert "--init" in result.stdout


def test_dry_run_writes_nothing(tmp_path):
    project = write_project(tmp_path)
    write_record(project, [pass_entry()])
    before_readme = readme_text(project)
    before_doc = doc_text(project)

    result = run(APPLY, "--project", str(project))
    assert result.returncode == 0, result.stdout + result.stderr
    assert "dry-run" in result.stdout
    assert status_of(project, "DEMO-A1-01") == "draft"
    assert ledger_of(project)["changes"] == []
    assert readme_text(project) == before_readme
    assert doc_text(project) == before_doc


def test_pass_activates_and_syncs_three_places(tmp_path):
    project = write_project(tmp_path)
    write_record(project, [pass_entry()])

    result = run(APPLY, "--project", str(project), "--apply")
    assert result.returncode == 0, result.stdout + result.stderr
    assert "pass=1" in result.stdout

    assert status_of(project, "DEMO-A1-01") == "active"
    assert status_of(project, "DEMO-A1-02") == "draft"
    change = ledger_of(project)["changes"][-1]
    assert change["action"] == "activated"
    assert change["actor"] == "王五"
    assert (change["from"], change["to"]) == ("draft", "active")

    readme = readme_text(project)
    assert "| 评审人 |" in readme
    assert "| DEMO-A1-01 | 王五 | 2026-11-01 | 通过 |" in readme

    doc = doc_text(project)
    assert "requirements:\n  - DEMO-A1-01" in doc
    assert "version: v0.2" in doc
    assert "updated: 2026-11-01" in doc
    assert "| 2026-11-01 | v0.2 | 需求 DEMO-A1-01 评审通过后回填 requirements | 王五 |" in doc


def test_pass_without_product_document_still_activates(tmp_path):
    project = write_project(tmp_path, product_doc=False)
    write_record(project, [pass_entry()])
    result = run(APPLY, "--project", str(project), "--apply")
    assert result.returncode == 0, result.stdout + result.stderr
    assert status_of(project, "DEMO-A1-01") == "active"
    assert "| DEMO-A1-01 | 王五 |" in readme_text(project)


def test_changes_keeps_draft_and_records_returned(tmp_path):
    project = write_project(tmp_path)
    write_record(project, [pass_entry(conclusion="changes", reviewer="王五", date="2026-11-01", basis="", note="缺失败路径判据")])

    result = run(APPLY, "--project", str(project), "--apply")
    assert result.returncode == 0, result.stdout + result.stderr
    assert status_of(project, "DEMO-A1-01") == "draft"
    change = ledger_of(project)["changes"][-1]
    assert change["action"] == "returned"
    assert "缺失败路径判据" in change["summary"]
    assert "| 退回 |" in readme_text(project)
    assert "requirements: []" in doc_text(project)


def test_defer_writes_nothing(tmp_path):
    project = write_project(tmp_path)
    write_record(project, [pass_entry(conclusion="defer", reviewer="", date="", basis="")])
    before_readme = readme_text(project)

    result = run(APPLY, "--project", str(project), "--apply")
    assert result.returncode == 0, result.stdout + result.stderr
    assert "defer=1" in result.stdout
    assert status_of(project, "DEMO-A1-01") == "draft"
    assert ledger_of(project)["changes"] == []
    assert readme_text(project) == before_readme
    assert "requirements: []" in doc_text(project)


def test_empty_conclusion_is_pending(tmp_path):
    project = write_project(tmp_path)
    write_record(project, [pass_entry(conclusion="", reviewer="", date="", basis="")])
    result = run(APPLY, "--project", str(project), "--apply")
    assert result.returncode == 0
    assert "pending=1" in result.stdout
    assert status_of(project, "DEMO-A1-01") == "draft"


def test_bad_date_fails_closed(tmp_path):
    project = write_project(tmp_path)
    write_record(project, [pass_entry(date="2026/11/01")])
    result = run(APPLY, "--project", str(project), "--apply")
    assert result.returncode == 1
    assert "date" in result.stdout
    assert status_of(project, "DEMO-A1-01") == "draft"
    assert "| 评审人 |" not in readme_text(project)


def test_missing_basis_fails_closed(tmp_path):
    project = write_project(tmp_path)
    write_record(project, [pass_entry(basis="")])
    result = run(APPLY, "--project", str(project), "--apply")
    assert result.returncode == 1
    assert "basis" in result.stdout
    assert status_of(project, "DEMO-A1-01") == "draft"


def test_unknown_requirement_fails_closed(tmp_path):
    project = write_project(tmp_path)
    write_record(project, [pass_entry(requirement_id="DEMO-A1-99")])
    result = run(APPLY, "--project", str(project), "--apply")
    assert result.returncode == 1
    assert "不在台账" in result.stdout


def test_duplicate_entry_fails_closed(tmp_path):
    project = write_project(tmp_path)
    write_record(project, [pass_entry(), pass_entry()])
    result = run(APPLY, "--project", str(project), "--apply")
    assert result.returncode == 1
    assert "重复出现" in result.stdout


def test_illegal_conclusion_fails_closed(tmp_path):
    project = write_project(tmp_path)
    write_record(project, [pass_entry(conclusion="approved")])
    result = run(APPLY, "--project", str(project), "--apply")
    assert result.returncode == 1
    assert "conclusion 非法" in result.stdout


def test_second_apply_is_idempotent(tmp_path):
    project = write_project(tmp_path)
    write_record(project, [pass_entry()])
    assert run(APPLY, "--project", str(project), "--apply").returncode == 0
    changes_after_first = len(ledger_of(project)["changes"])
    readme_after_first = readme_text(project)
    doc_after_first = doc_text(project)

    second = run(APPLY, "--project", str(project), "--apply")
    assert second.returncode == 0
    assert "skip=1" in second.stdout
    assert len(ledger_of(project)["changes"]) == changes_after_first
    assert readme_text(project) == readme_after_first
    assert doc_text(project) == doc_after_first


def test_activated_requirement_without_readme_row_gets_row_backfilled(tmp_path):
    project = write_project(tmp_path)
    ledger = ledger_of(project)
    ledger["requirements"][0]["status"] = "active"
    (project / "docs" / "功能模块" / "requirements.yaml").write_text(
        "# 示例台账\n" + yaml.safe_dump(ledger, allow_unicode=True, sort_keys=False, width=200),
        encoding="utf-8",
    )
    write_record(project, [pass_entry()])

    result = run(APPLY, "--project", str(project), "--apply")
    assert result.returncode == 0, result.stdout + result.stderr
    assert "skip=1" in result.stdout
    assert "| DEMO-A1-01 | 王五 | 2026-11-01 | 通过 |" in readme_text(project)


def test_lint_r6_passes_after_pass(tmp_path):
    project = write_project(tmp_path)
    write_record(project, [pass_entry()])
    assert run(APPLY, "--project", str(project), "--apply").returncode == 0

    lint = run(LINT, str(project))
    assert "0 FAIL" in lint.stdout, lint.stdout
    assert "R6" not in lint.stdout


def test_lint_r6_fails_when_active_without_review_row(tmp_path):
    project = write_project(tmp_path)
    ledger = ledger_of(project)
    ledger["requirements"][0]["status"] = "active"
    (project / "docs" / "功能模块" / "requirements.yaml").write_text(
        yaml.safe_dump(ledger, allow_unicode=True, sort_keys=False, width=200),
        encoding="utf-8",
    )
    lint = run(LINT, str(project))
    assert "R6" in lint.stdout
    assert "1 FAIL" in lint.stdout
