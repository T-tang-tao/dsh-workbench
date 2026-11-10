"""P1：功能用例评审状态回写 CSV（唯一真相源）的回归。"""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest
import yaml

from workbench import case_reviews
from ledger_fixture import write_requirements

RUNTIME = Path(__file__).resolve().parents[2] / "packages/dev-workbench/runtime"
CLI = RUNTIME / "cli.py"
REAL_DIR = Path(__file__).resolve().parents[3] / "workspace/docs/功能模块"


def write_yaml(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(yaml.safe_dump(value, allow_unicode=True, sort_keys=False), encoding="utf-8")


def call(root: Path, operation: str, payload: dict) -> dict:
    environment = dict(os.environ)
    environment["PYTHONPATH"] = str(RUNTIME) + os.pathsep + str(RUNTIME / "core")
    args = [sys.executable, str(CLI), operation, "--workspace", str(root), "--project", "demo", "--json", "--input"]
    proc = subprocess.run(
        args,
        input=json.dumps(payload, ensure_ascii=False),
        capture_output=True,
        text=True,
        encoding="utf-8",
        env=environment,
        cwd=str(RUNTIME),
    )
    return json.loads(proc.stdout)


@pytest.mark.skipif(not REAL_DIR.exists(), reason="工作区资产不在当前 worktree")
def test_real_functional_csv_round_trip_is_byte_stable():
    "读进来再写出去必须与原文逐字节相同，否则每次评审都会产生整份 diff。"
    files = sorted(REAL_DIR.rglob("功能用例.csv"))
    if not files:
        # 2026-11-10 资产基线重置后 workspace 里没有常驻功能用例 CSV：这条用例的前提
        # 是「真实文件存在」，前置不成立时 skip，而不是把「资产为空」报成回写缺陷。
        pytest.skip("工作区当前没有功能用例 CSV")
    for path in files:
        with path.open(encoding="utf-8", newline="") as stream:
            text = stream.read()
        assert case_reviews._render(case_reviews._parse(text)) == text, path.as_posix()


def test_review_update_appends_columns_and_only_touches_target_row():
    text = "case_id,业务场景\r\ndemo_auth_login_right_01,登录\r\ndemo_auth_logout_right_01,登出\r\n"
    updated, changed = case_reviews.apply_reviews(text, {"demo_auth_logout_right_01": True}, actor="human:review", date="2026-11-07")

    assert changed is True
    rows = case_reviews._parse(updated)
    header = rows[0]
    assert header[-3:] == ["评审状态", "评审人", "评审日期"]
    login, logout = rows[1], rows[2]
    assert login[header.index("评审状态")] == ""
    assert login[header.index("评审人")] == ""
    assert logout[header.index("评审状态")] == "是"
    assert logout[header.index("评审人")] == "human:review"
    assert logout[header.index("评审日期")] == "2026-11-07"
    assert "\r\n" in updated and "\n" not in updated.replace("\r\n", "")


def test_review_update_is_idempotent():
    text = "case_id,评审状态,评审人,评审日期\r\ndemo_auth_login_right_01,否,,\r\n"
    once, changed = case_reviews.apply_reviews(text, {"demo_auth_login_right_01": True}, actor="human:review", date="2026-11-07")
    assert changed is True
    twice, changed_again = case_reviews.apply_reviews(once, {"demo_auth_login_right_01": True}, actor="human:review", date="2026-11-07")
    assert changed_again is False
    assert twice == once


def test_unknown_case_ids_are_ignored_by_the_rewriter():
    text = "case_id,评审状态,评审人,评审日期\r\ndemo_auth_login_right_01,否,,\r\n"
    updated, changed = case_reviews.apply_reviews(text, {"demo_auth_missing_right_01": True}, actor="human:review", date="2026-11-07")
    assert changed is False
    assert updated == text


@pytest.fixture
def project(tmp_path):
    root = tmp_path / "workspace"
    project = root / "project" / "demo"
    write_yaml(root / "DEV_WORKSPACE.yaml", {"schema_version": 2, "projects": {"demo": "project/demo"}})
    write_yaml(project / "TEST_PROJECT.yaml", {
        "schema_version": 2,
        "project": {"id": "demo", "name": "Demo", "prefix": "DEMO"},
        "assets": {"requirements": "docs/requirements.yaml", "feedback": "docs/feedback.yaml",
                   "proposals": "docs/proposals.yaml", "defects": "docs/defects.yaml"},
    })
    write_requirements(project / "docs/requirements.yaml", {
        "modules": [{"module_id": "auth", "name": "账号认证", "docs": "docs/功能模块/auth", "status": "active"}],
        "changes": [],
        "requirements": [{"requirement_id": "DEMO-AUTH-001", "title": "登录", "module_id": "auth",
                          "priority": "P1", "risk": "low", "status": "draft", "source": "",
                          "description": "用户可以登录",
                          "acceptance_criteria": [{"ac_id": "DEMO-AUTH-001-AC-001",
                                                    "text": "给定已注册用户当输入正确口令则进入首页", "status": "draft"}]}],
        "traceability": {"coverage_statuses": ["active"]},
    })
    write_yaml(project / "docs/feedback.yaml", {"feedback": []})
    write_yaml(project / "docs/proposals.yaml", {"proposals": []})
    write_yaml(project / "docs/defects.yaml", {"defects": []})
    module = project / "docs/功能模块/auth"
    module.mkdir(parents=True, exist_ok=True)
    (module / "功能用例.csv").write_bytes(
        "所属模块,业务场景,case_id,操作步骤,预期结果\r\nauth,登录成功,demo_auth_login_right_01,输入正确口令,进入首页\r\n".encode("utf-8")
    )
    return project


def test_functional_review_writes_csv_instead_of_sidecar(project):
    root = project.parent.parent
    view = call(root, "functional-review", {"projectId": "demo", "caseIds": ["demo_auth_login_right_01"], "reviewed": True})

    assert view["errors"] == []
    row = next(item for item in view["functionalCases"] if item["caseId"] == "demo_auth_login_right_01")
    assert row["reviewed"] is True

    csv_path = project / "docs/功能模块/auth/功能用例.csv"
    with csv_path.open(encoding="utf-8", newline="") as stream:
        text = stream.read()
    assert "评审状态" in text and "评审人" in text and "评审日期" in text
    assert "是" in text and "human:review" in text
    assert not (project / "test_data/functional-reviews.json").exists()


@pytest.mark.parametrize("eol", ["\r\n", "\n"])
def test_round_trip_keeps_source_line_endings(eol):
    "同一份内容分别以 LF、CRLF 写出，回写后必须逐字节保持原行尾。"
    text = eol.join([
        "case_id,业务场景,评审状态,评审人,评审日期",
        "demo_auth_login_right_01,登录,否,,",
        "demo_auth_logout_right_01,登出,否,,",
        "",
    ])
    assert case_reviews._render(case_reviews._parse(text)) == text

    updated, changed = case_reviews.apply_reviews(
        text, {"demo_auth_logout_right_01": True}, actor="human:review", date="2026-11-07"
    )

    assert changed is True
    lines = updated.splitlines(keepends=True)
    assert lines[0] == "case_id,业务场景,评审状态,评审人,评审日期" + eol
    assert lines[1] == "demo_auth_login_right_01,登录,否,," + eol
    assert lines[2] == "demo_auth_logout_right_01,登出,是,human:review,2026-11-07" + eol
    if eol == "\r\n":
        assert "\n" not in updated.replace("\r\n", "")
    else:
        assert "\r" not in updated


def test_mixed_line_endings_normalize_to_the_majority_terminator():
    "混合行尾只在有实际改动时归一到多数派；没有改动就不回写、不产生整份 diff。"
    crlf_majority = "case_id,评审状态,评审人,评审日期\r\na,否,,\r\nb,否,,\nc,否,,\r\n"
    unchanged, changed = case_reviews.apply_reviews(
        crlf_majority, {"demo_missing_01": True}, actor="human:review", date="2026-11-07"
    )
    assert changed is False
    assert unchanged == crlf_majority

    updated, changed = case_reviews.apply_reviews(
        crlf_majority, {"b": True}, actor="human:review", date="2026-11-07"
    )
    assert changed is True
    assert "\n" not in updated.replace("\r\n", "")
    assert updated.count("\r\n") == 4

    lf_majority = "case_id,评审状态,评审人,评审日期\na,否,,\nb,否,,\r\nc,否,,\n"
    updated, changed = case_reviews.apply_reviews(
        lf_majority, {"b": True}, actor="human:review", date="2026-11-07"
    )
    assert changed is True
    assert "\r" not in updated
    assert updated.count("\n") == 4


def test_even_split_of_mixed_line_endings_prefers_crlf():
    "混合行尾 1:1 时取 CRLF，与 *.csv text eol=crlf 的设计意图一致。"
    assert case_reviews._detect_eol("a,b\r\nc,d\n") == "\r\n"
