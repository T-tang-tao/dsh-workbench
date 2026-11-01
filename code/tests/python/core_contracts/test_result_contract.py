from __future__ import annotations

import json
import logging
from pathlib import Path

from utils.config import load_env
from utils.result_builder import RunResult


def test_project_data_dotenv_is_loaded(tmp_path):
    data = tmp_path / "test_data"
    data.mkdir()
    (data / "env-test.yaml").write_text("auth:\n  token: ${PROJECT_TOKEN}\n", encoding="utf-8")
    (data / ".env").write_text("PROJECT_TOKEN=from-data-dotenv\n", encoding="utf-8")
    assert load_env("test", str(tmp_path))["auth"]["token"] == "from-data-dotenv"


def test_result_contract_is_additive_redacted_and_skips_do_not_reduce_pass_rate(tmp_path):
    RunResult.reset()
    result = RunResult.instance()
    result.start(run_id="sample-api-1", project="sample", suite="api", env="test", level="all", start="now")
    result.add_case({
        "case_id": "C1", "name": "passes", "status": "success", "steps": [],
        "precondition_results": [], "cleanup_results": [], "log_data": "Authorization: Bearer secret",
    })
    result.add_case({"case_id": "C2", "name": "skip", "status": "skipped", "steps": []})
    built = result.build()
    assert built["schema_version"] == 3
    assert built["state"] == "completed"
    assert built["attempt"] == 1
    assert built["summary"]["pass_rate"] == "100%"
    path = result.write(str(tmp_path))
    stored = json.loads(path.read_text(encoding="utf-8"))
    assert "secret" not in json.dumps(stored)
    assert not list(tmp_path.glob("*.tmp"))


def test_atomic_write_replaces_existing_complete_document(tmp_path):
    (tmp_path / "result.json").write_text('{"old": true}', encoding="utf-8")
    RunResult.reset()
    result = RunResult.instance()
    result.start(run_id="sample-api-1", project="sample", suite="api", env="test", level="all", start="now")
    result.write(str(tmp_path))
    assert json.loads((tmp_path / "result.json").read_text(encoding="utf-8"))["schema_version"] == 3


def test_write_warns_when_result_json_already_exists(tmp_path, caplog):
    """issue #70：result.json 落盘前检测同名文件，命中则 warn 但不阻断。

    验证三点契约：
    1. 已存在同名 result.json 仍可被覆盖写入（不阻断）；
    2. 命中时输出 WARNING 级日志；
    3. 日志消息内含 event=duplicate_result_json 与 run_id / existing_path 结构化字段，
       便于 Agent 后续按 run_id 检索重复落盘事件。
    """
    (tmp_path / "result.json").write_text('{"old": true}', encoding="utf-8")
    RunResult.reset()
    result = RunResult.instance()
    result.start(
        run_id="phase4_7_runner_001",
        project="phase4-7",
        suite="api",
        env="test",
        level="all",
        start="now",
    )
    with caplog.at_level(logging.WARNING, logger="test-agent"):
        path = result.write(str(tmp_path))

    # 覆盖写入仍生效
    stored = json.loads(path.read_text(encoding="utf-8"))
    assert stored["schema_version"] == 3
    assert stored["run_id"] == "phase4_7_runner_001"

    # WARNING 日志含结构化字段
    duplicate_records = [
        record for record in caplog.records
        if record.levelno == logging.WARNING
        and "event=duplicate_result_json" in record.getMessage()
    ]
    assert duplicate_records, "应至少输出一条 duplicate_result_json 告警"
    message = duplicate_records[-1].getMessage()
    assert "run_id=phase4_7_runner_001" in message
    assert f"existing_path={path}" in message
    assert "timestamp=" in message


def test_result_json_top_level_fields_match_readme_contract(tmp_path):
    """README §5 列出的顶层字段必须在 build() 输出里全部存在,缺一即视为漂移。

    本测试是 #9 (integration-docs) 的"文档 vs 实现"验证:
    README §5 改了字段后,本测试要显式跟进,否则下游消费者就会撞到契约漂移。
    """
    RunResult.reset()
    result = RunResult.instance()
    result.start(run_id="c-sample", project="c", suite="api", env="test", level="P0", start="now")
    result.add_case({"case_id": "C1", "name": "x", "status": "success", "steps": []})
    built = result.build()

    # 顶层字段
    for required in ("schema_version", "state", "attempt", "run_id", "project", "suite",
                     "env", "level", "start", "end", "summary", "cases"):
        assert required in built, f"顶层缺字段 {required} (README §5 漂移)"

    # summary 子字段
    for required in ("all", "success", "fail", "error", "skipped", "pass_flaky", "pass_rate"):
        assert required in built["summary"], f"summary 缺字段 {required} (README §5 漂移)"


def test_result_json_case_fields_match_readme_contract(tmp_path):
    """README §5 列出的用例级字段必须在 to_dict 输出里全部存在。"""
    RunResult.reset()
    result = RunResult.instance()
    result.start(run_id="c-sample", project="c", suite="api", env="test", level="all", start="now")
    rec = result.recorder("test::x", case_id="C1", name="x")
    rec.link(requirement_ids=["REQ-1"], acceptance_criteria=["AC-1"])
    rec.step(step_id=1, step_name="step1", request_data={}, response={})
    rec.assert_("L1", "http_status", "eq", 200, 200, True, step_idx=1)
    case_dict = rec.to_dict()

    # 用例级必含字段(README §5 列出)
    for required in ("case_id", "name", "nodeid", "duration", "status", "retries",
                     "broke_at", "error", "requirement_ids", "acceptance_criteria",
                     "precondition_results", "cleanup_results", "steps",
                     "log_data", "attachments"):
        assert required in case_dict, f"用例级缺字段 {required} (README §5 漂移)"

    # 断言结果路径稳定(README 字段稳定性承诺)
    assert case_dict["steps"][0]["data"]["assert_result"][0]["layer"] == "L1"
    assert case_dict["steps"][0]["data"]["assert_result"][0]["passed"] is True


def test_result_json_redacts_password_and_token_in_steps(tmp_path):
    """步骤数据里的明文密码/token 在落盘前必须被 redaction 抹掉。

    这是 #9 验收第 3 条"result.json 字段与文档一致"的延伸:
    不光字段要齐,敏感字段在落盘前还得不可逆脱敏。

    注:测试用标准敏感 key 名(`password` / `token`)触发 `_SENSITIVE_KEY` 路径;
    OAMS-XJ 的 `sign` 别名(2026-09-17 contract-locked)目前不在全局敏感 key 列表里,
    留给项目层自定义 redaction 规则处理。
    """
    RunResult.reset()
    result = RunResult.instance()
    result.start(run_id="redact-check", project="c", suite="api",
                 env="test", level="all", start="now")
    rec = result.recorder("test::redact", case_id="C_REDACT", name="redact")
    rec.step(step_id="login", step_name="POST /login",
             request_data={"username": "qa", "password": "MyVerySecretPassword"},
             response={"body": {"token": "TopSecretTokenABC123"}})
    rec.executed = True
    rec.finalized = True
    result.add_case(rec.to_dict())
    out = result.write(str(tmp_path))
    stored = json.loads(out.read_text(encoding="utf-8"))
    text = json.dumps(stored)
    assert "MyVerySecretPassword" not in text, "明文 password 必须被脱敏"
    assert "TopSecretTokenABC123" not in text, "明文 token 必须被脱敏"


def _run_report_semantics(tmp_path, source):
    import json
    import os
    import subprocess
    import sys
    import yaml

    project = tmp_path / "project"
    test_entry = project / "testcases" / "api"
    test_entry.mkdir(parents=True)
    (test_entry / "test_semantics.py").write_text(source, encoding="utf-8")
    (project / "test_data").mkdir()
    (project / "test_data" / "env-mock.yaml").write_text("http: {}\n", encoding="utf-8")
    (project / "TEST_PROJECT.yaml").write_text(
        """schema_version: 2
project:
  id: semantic-contract
execution:
  test_entry: testcases
  suites:
    api: testcases/api
  default_suite: api
  default_env: mock
  default_level: all
output:
  directory: reports
""",
        encoding="utf-8",
    )
    run_id = "pytest-semantics"
    # The migrated CLI accepts parameters without generating a run configuration.
    (tmp_path / "DEV_WORKSPACE.yaml").write_text(
        yaml.safe_dump({"schema_version": 1, "projects": {"semantic-contract": {"path": "project"}}}),
        encoding="utf-8",
    )
    from dev_workbench import RUNTIME_ROOT
    command = [
        sys.executable,
        str(RUNTIME_ROOT / "cli.py"), "run", "--workspace", str(tmp_path),
        "--project", "semantic-contract", "--env", "mock", "--suite", "api", "--level", "all",
        "--run-id", run_id, "--report", "json", "--json",
    ]
    env = dict(os.environ)
    env.pop("TEST_OUTPUT_DIR", None)
    env["PYTHONIOENCODING"] = "utf-8"
    completed = subprocess.run(
        command,
        cwd=tmp_path,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=env,
        timeout=60,
    )
    result = json.loads(
        (project / "reports" / run_id / "result.json").read_text(encoding="utf-8")
    )
    return completed, result, {case["name"]: case for case in result["cases"]}

def test_pytest_report_status_matrix(tmp_path):
    completed, result, cases = _run_report_semantics(tmp_path, """
import pytest

def test_pass(): pass
@pytest.mark.xfail(reason="expected")
def test_xfail(): assert False
@pytest.mark.xfail(reason="nonstrict", strict=False)
def test_xpass(): pass
@pytest.mark.xfail(reason="strict", strict=True)
def test_strict_xpass(): pass
@pytest.mark.xfail(reason="not run", run=False)
def test_run_false(): raise AssertionError("must not run")
@pytest.mark.xfail(reason="condition", condition=False)
def test_condition_false(): assert False, "inactive xfail"
@pytest.mark.xfail(reason="raises", raises=ValueError)
def test_raises_mismatch(): raise AssertionError("mismatch")
@pytest.mark.xfail(reason="imperative")
def test_imperative(): pytest.xfail("reason")
@pytest.fixture
def teardown_skip():
    yield
    pytest.skip("teardown skip")
def test_call_fail_teardown_skip(teardown_skip): assert False, "call-root"
@pytest.fixture
def teardown_error():
    yield
    raise RuntimeError("teardown-root")
@pytest.mark.xfail(reason="xfail teardown", raises=AssertionError)
def test_xfail_teardown_error(teardown_error): assert False
""")
    assert completed.returncode == 1
    assert result["summary"]["all"] == 10
    assert result["state"] == "failed"
    assert result["summary"]["success"] == 2
    assert result["summary"]["fail"] == 4
    assert result["summary"]["error"] == 1
    assert result["summary"]["pass_rate"] == "29%"
    assert cases["test_pass"]["status"] == "success"
    assert cases["test_xfail"]["status"] == "skipped"
    assert cases["test_xpass"]["status"] == "success"
    assert cases["test_strict_xpass"]["status"] == "fail"
    assert "[XPASS(strict)] strict" in cases["test_strict_xpass"]["error"]
    assert isinstance(cases["test_xfail"]["duration"], (int, float))
    assert cases["test_run_false"]["status"] == "skipped"
    assert cases["test_condition_false"]["status"] == "fail"
    assert cases["test_raises_mismatch"]["status"] == "fail"
    assert cases["test_imperative"]["status"] == "skipped"
    assert cases["test_call_fail_teardown_skip"]["status"] == "fail"
    assert cases["test_xfail_teardown_error"]["status"] == "error"
    assert "teardown-root" in cases["test_xfail_teardown_error"]["error"]

def test_runner_fixture_errors_and_executor_root(tmp_path):
    completed, result, cases = _run_report_semantics(tmp_path, """
import pytest
from utils.result_builder import RunResult

@pytest.fixture
def setup_error():
    raise RuntimeError("setup-root")
def test_setup(setup_error): pass

@pytest.fixture
def teardown_error():
    yield
    raise RuntimeError("teardown-root")
def test_teardown(teardown_error): pass

def test_executor(request):
    rec = RunResult.instance().recorder(request.node.nodeid, name=request.node.name)
    rec.status = "error"
    rec.error = "ConnectionError: service unavailable"
    rec.failure_class = "env"
    assert False, "thin assertion"

def test_soft(request):
    rec = RunResult.instance().recorder(request.node.nodeid, name=request.node.name)
    rec.status = "fail"
    rec.error = "soft assertion"

@pytest.mark.xfail(reason="provisional")
def test_provisional(request):
    rec = RunResult.instance().recorder(request.node.nodeid, name=request.node.name)
    rec.status = "fail"
    rec.error = "provisional failure"
    assert False
""")
    assert completed.returncode == 1
    assert result["state"] == "failed"
    assert result["summary"]["all"] == 5
    assert result["summary"]["error"] == 3
    assert result["summary"]["fail"] == 1
    assert result["summary"]["pass_rate"] == "0%"
    assert cases["test_setup"]["status"] == "error"
    assert "setup-root" in cases["test_setup"]["error"]
    # FB-20261031-078：setup 失败要落异常消息，不能把 ExceptionInfo 的对象表示
    # （<ExceptionInfo ... tblen=32>）写进结果表的失败原因列。
    assert "<ExceptionInfo" not in cases["test_setup"]["error"]
    assert "tblen" not in cases["test_setup"]["error"]
    assert cases["test_teardown"]["status"] == "error"
    assert "teardown-root" in cases["test_teardown"]["error"]
    assert cases["test_executor"]["status"] == "error"
    assert cases["test_executor"]["error"] == "ConnectionError: service unavailable"
    assert cases["test_executor"]["failure_class"] == "env"
    assert cases["test_soft"]["status"] == "fail"
    assert cases["test_provisional"]["status"] == "skipped"
