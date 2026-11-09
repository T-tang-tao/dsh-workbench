"""Regression tests for ID prefix, audit gating and pass-rate reporting.

Each test pins a defect that was observed against a real project workspace:

1. ``create_project`` derived an underscore prefix for any project id containing
   ``-``, while ``catalog`` rejected underscore prefixes outright. Projects created
   through the workbench could therefore never carry a valid requirement_id.
2. ``apply_gates`` returned the report's own errors again, so ``audit`` counted every
   base error twice (18 reported for 12 distinct problems).
3. ``pass_rate`` excludes skipped cases from its denominator, so a run that skipped
   most cases could still report "100%". ``pass_rate_basis`` now publishes the basis.
4. ``_CASE_ID_RE`` carried a 32-character cap, so a legal case ID under a long
   project prefix (``ORDER_CENTER`` -> ``order_center_order_amount_negative_01``,
   37 characters) was reported as malformed and the dashboard showed a
   "项目汇总存在读取问题" read failure.
"""
from __future__ import annotations

import json
from pathlib import Path
import subprocess
import sys

import pytest

RUNTIME = Path(__file__).resolve().parents[2] / "packages/dev-workbench/runtime"
CLI = RUNTIME / "cli.py"
sys.path[:0] = [str(RUNTIME), str(RUNTIME / "core")]

from utils.result_builder import RunResult  # noqa: E402
from workbench.catalog import _validate_id_format  # noqa: E402
from workbench.ledger_io import DEFAULT_LEDGER_HEADER  # noqa: E402
from workbench.project import PREFIX_RE, derive_prefix  # noqa: E402


@pytest.mark.parametrize("identity", ["xj-oams", "nav-env-ui", "orders-ui", "billing", "demo"])
def test_derived_prefix_passes_prefix_validation(identity):
    prefix = derive_prefix(identity)
    assert PREFIX_RE.fullmatch(prefix), (identity, prefix)


@pytest.mark.parametrize("module", ["auth", "settlement", "api"])
def test_underscore_prefix_can_express_requirement_and_ac_ids(module):
    prefix = "XJ_OAMS"
    requirement_id = f"{prefix}-{module.upper()}-001"
    assert _validate_id_format(requirement_id, "requirement", prefix) is None
    assert _validate_id_format(f"{requirement_id}-AC-001", "ac", prefix) is None


LONG_CASE_ID = "order_center_order_amount_negative_01"


def test_long_prefix_case_id_is_legal():
    """ORDER_CENTER + business segments exceeds the old 32-character cap."""
    assert len(LONG_CASE_ID) == 37
    assert _validate_id_format(LONG_CASE_ID, "case", "ORDER_CENTER") is None
    assert _validate_id_format(LONG_CASE_ID.upper(), "case", "order_center") is None


@pytest.mark.parametrize("bad_id", [
    "order_center_order_amount_negative",   # 缺少数字序号
    "order_center_order_amount_negative_01_x",  # 末段不是数字
    "1order_center_order_amount_negative_01",   # 首字符不是字母
    "order-center_order_amount_negative_01",    # 非法分隔符
    "_order_center_order_amount_negative_01",   # 下划线前没有任何字符
    "order_center_order_amount_negative_",      # 下划线后没有数字
])
def test_malformed_case_ids_are_still_rejected(bad_id):
    error = _validate_id_format(bad_id, "case", None)
    assert error is not None and "格式不合规" in error


@pytest.mark.parametrize("empty_id", [None, ""])
def test_missing_case_id_is_still_rejected(empty_id):
    assert _validate_id_format(empty_id, "case", "ORDER_CENTER") == "case ID 缺失"


def test_blank_case_id_is_still_rejected():
    assert _validate_id_format("   ", "case", "ORDER_CENTER") is not None


def test_audit_accepts_a_long_prefix_case_id(tmp_path):
    """End-to-end: the audit CLI no longer flags ORDER_CENTER's 37-char case ID."""
    root = _workspace_with_requirement(tmp_path, "XJ_OAMS")
    project = root / "projects" / "xj-oams"
    cases = project / "testcases" / "auth" / "data" / "login.yaml"
    cases.parent.mkdir(parents=True)
    cases.write_text(
        "cases:\n"
        "  - case_id: xj_oams_auth_sso_login_negative_path_01\n"
        "    title: SSO login rejected\n"
        "    module: auth\n"
        "    priority: P0\n"
        "    type: api\n"
        "    steps:\n"
        "      - step_id: 1\n"
        "        action: GET /login\n"
        "    expected:\n"
        "      - layer: L1\n"
        "        expr: http_status\n"
        "        op: eq\n"
        "        value: 401\n"
        "    requirement_ids: [XJ_OAMS-AUTH-001]\n"
        "    acceptance_criteria: [XJ_OAMS-AUTH-001-AC-001]\n",
        encoding="utf-8",
    )
    completed = subprocess.run(
        [sys.executable, str(CLI), "audit", "--workspace", str(root), "--project", "xj-oams", "--json"],
        capture_output=True, text=True, encoding="utf-8",
    )
    report = json.loads(completed.stdout)
    assert not [error for error in report["errors"] if "格式不合规" in error], report["errors"]


def test_generator_and_validator_agree_for_any_project_id():
    """The prefix a project is created with must yield a readable requirement_id."""
    for identity in ("xj-oams", "nav-env-ui", "orders-ui", "order1", "a"):
        prefix = derive_prefix(identity)
        requirement_id = f"{prefix}-AUTH-001"
        assert _validate_id_format(requirement_id, "requirement", prefix) is None, identity
        assert _validate_id_format(f"{requirement_id}-AC-001", "ac", prefix) is None, identity


def _workspace_with_requirement(tmp_path: Path, prefix: str) -> Path:
    root = tmp_path / "workspace"
    project = root / "projects" / "xj-oams"
    (project / "docs" / "功能模块").mkdir(parents=True)
    (project / "testcases").mkdir()
    (project / "test_data").mkdir()
    (root / "DEV_WORKSPACE.yaml").write_text(
        "schema_version: 2\nprojects:\n  xj-oams: projects/xj-oams\n", encoding="utf-8"
    )
    (project / "TEST_PROJECT.yaml").write_text(
        "schema_version: 2\n"
        "project:\n  id: xj-oams\n  name: xj-oams\n"
        f"  prefix: {prefix}\n"
        "execution:\n  test_entry: testcases\n  default_env: test\n  default_suite: api\n"
        "output:\n  directory: reports\n"
        "assets:\n"
        "  requirements: docs/功能模块/requirements.yaml\n"
        "  cases: testcases\n"
        "  defects: docs/功能模块/defects.yaml\n",
        encoding="utf-8",
    )
    (project / "docs" / "功能模块" / "requirements.yaml").write_text(
        DEFAULT_LEDGER_HEADER + "\n"
        "requirements:\n"
        "  - requirement_id: XJ_OAMS-AUTH-001\n"
        "    title: SSO login\n"
        "    module_id: auth\n"
        "    priority: P0\n"
        "    risk: high\n"
        "    status: active\n"
        "    acceptance_criteria:\n"
        "      - ac_id: XJ_OAMS-AUTH-001-AC-001\n"
        "        text: redirect back to origin\n"
        "        status: active\n",
        encoding="utf-8",
    )
    return root


def test_audit_does_not_report_the_same_error_twice(tmp_path):
    root = _workspace_with_requirement(tmp_path, "XJ_OAMS")
    completed = subprocess.run(
        [sys.executable, str(CLI), "audit", "--workspace", str(root), "--project", "xj-oams", "--json"],
        capture_output=True, text=True, encoding="utf-8",
    )
    report = json.loads(completed.stdout)
    assert report["status"] == "FAIL"
    errors = report["errors"]
    assert len(errors) == len(set(errors)), errors


def test_underscore_prefix_project_is_no_longer_blocked_by_id_format(tmp_path):
    root = _workspace_with_requirement(tmp_path, "XJ_OAMS")
    completed = subprocess.run(
        [sys.executable, str(CLI), "audit", "--workspace", str(root), "--project", "xj-oams", "--json"],
        capture_output=True, text=True, encoding="utf-8",
    )
    report = json.loads(completed.stdout)
    # The only remaining failures are coverage gates: the ID itself is now accepted.
    assert not [error for error in report["errors"] if "格式不合规" in error], report["errors"]


def test_pass_rate_basis_publishes_denominator_and_skips(tmp_path):
    RunResult.reset()
    result = RunResult.instance()
    result.start(run_id="sample-api-1", project="sample", suite="api", env="test", level="all", start="now")
    result.add_case({"case_id": "C1", "name": "passes", "status": "success", "steps": [], "priority": "P1"})
    result.add_case({"case_id": "C2", "name": "skips", "status": "skipped", "steps": [], "priority": "P0"})
    built = result.build()
    summary = built["summary"]
    assert summary["pass_rate"] == "100%"
    assert summary["pass_rate_basis"] == "1/1 executed (2 selected, 1 skipped, 1 P0)"


def test_pass_rate_basis_omits_p0_clause_when_nothing_p0_skipped(tmp_path):
    RunResult.reset()
    result = RunResult.instance()
    result.start(run_id="sample-api-2", project="sample", suite="api", env="test", level="all", start="now")
    result.add_case({"case_id": "C1", "name": "passes", "status": "success", "steps": [], "priority": "P1"})
    built = result.build()
    assert built["summary"]["pass_rate_basis"] == "1/1 executed (1 selected, 0 skipped)"


def test_out_of_scope_p0_skips_are_disclosed_without_failing_the_gate(tmp_path):
    """未评审/停用的 P0 用例属范围外：单列披露，但不否决门禁。"""
    RunResult.reset()
    result = RunResult.instance()
    result.start(run_id="sample-api-3", project="sample", suite="api", env="test", level="all", start="now")
    result.add_case({"case_id": "C1", "name": "passes", "status": "success", "steps": [], "priority": "P1"})
    result.add_case(
        {"case_id": "C2", "name": "unreviewed", "status": "skipped", "steps": [],
         "priority": "P0", "out_of_scope": True}
    )
    result.add_case(
        {"case_id": "C3", "name": "disabled", "status": "skipped", "steps": [],
         "priority": "P0", "out_of_scope": True}
    )
    built = result.build()
    summary = built["summary"]
    assert summary["p0_skipped"] == 0
    assert summary["out_of_scope_skipped"] == 2
    assert summary["pass_rate_basis"] == "1/1 executed (3 selected, 2 skipped, 2 范围外)"
    assert built["quality_gate"]["passed"] is True, built["quality_gate"]


def test_in_scope_p0_skip_still_blocks_the_gate(tmp_path):
    """范围内的 P0 跳过仍然否决门禁，范围外标记不得被滥用。"""
    RunResult.reset()
    result = RunResult.instance()
    result.start(run_id="sample-api-4", project="sample", suite="api", env="test", level="all", start="now")
    result.add_case({"case_id": "C1", "name": "passes", "status": "success", "steps": [], "priority": "P1"})
    result.add_case(
        {"case_id": "C2", "name": "regressed", "status": "skipped", "steps": [],
         "priority": "P0", "out_of_scope": False}
    )
    built = result.build()
    assert built["summary"]["p0_skipped"] == 1
    assert built["summary"]["out_of_scope_skipped"] == 0
    assert built["quality_gate"]["passed"] is False
    assert "p0_skipped" in built["quality_gate"]["reasons"]


# ---------------------------------------------------------------------------
# Executor: JSON decoding is only required when the case actually reads the body.
#
# A plain-text 401 page used to fail every HTTP case because the executor
# eagerly called ResponseWrapper.json(). Non-JSON responses are legitimate for
# status-only and header-only assertions.
# ---------------------------------------------------------------------------


class _Body:
    def __init__(self, status, body, headers=None, decode_error=None):
        self.status = status
        self._body = body
        self.decode_error = decode_error
        self.raw = type("Raw", (), {"headers": headers or {}})()

    def json(self):
        return self._body


class _Http:
    def __init__(self, response):
        self.response = response
        self.calls = []

    def request(self, method, path, **kwargs):
        self.calls.append((method, path))
        return self.response


def _dsl_case(expected, steps=None):
    return {
        "case_id": "demo_gateway_root_01",
        "title": "gateway",
        "priority": "P0",
        "type": "api",
        "requirement_ids": [],
        "acceptance_criteria": [],
        "automation": {"status": "automated", "type": "api", "implementation": "testcases/x/test_x.py", "reviewed": True},
        "auth": "anonymous",
        "steps": steps or [{"step_id": 1, "action": "GET /"}],
        "expected": expected,
    }


def test_status_only_assertion_does_not_require_json_body():
    from utils.executor import execute_case

    # A text/plain 401 page: decoding it as JSON is impossible and irrelevant.
    response = _Body(401, {}, headers={}, decode_error="cannot decode 68 bytes as utf-8")
    result = execute_case(_dsl_case([{"layer": "L1", "expr": "http_status", "op": "eq", "value": 401}]), http=_Http(response))
    assert result["status"] == "success", result
    assert result["assert_results"][0]["passed"] is True


def test_body_assertion_still_reports_decode_failure():
    from utils.executor import execute_case

    response = _Body(200, {}, decode_error="cannot decode 10 bytes as utf-8")
    result = execute_case(_dsl_case([{"layer": "L3", "expr": "body.ok", "op": "eq", "value": True}]), http=_Http(response))
    assert result["status"] == "error"
    assert "JSON decode failed" in result["error"]


def test_response_schema_does_not_force_json_decode():
    """声明了 response schema 的接口，不能反过来逼只断言状态码的用例解码。

    实测缺陷：401 文本体 + schema 声明 → 旧实现在 ``_needs_json_body`` 里因为
    ``responseSchemaJson`` 强制解码，把「期望 200 实得 401」改写成
    ``JSON decode failed``，真因丢失。
    """
    from utils.executor import execute_case

    response = _Body(401, {}, decode_error="无法解码响应(12 bytes, declared=None)")
    case = _dsl_case([{"layer": "L1", "expr": "http_status", "op": "eq", "value": 200}])
    case["_api_definitions"] = {
        "api-1": {"id": "api-1", "method": "GET", "path": "/", "responseSchemaJson": "{\"type\": \"object\"}"}
    }
    case["steps"][0]["api_id"] = "api-1"
    result = execute_case(case, http=_Http(response))
    assert result["status"] == "fail", result
    assert "JSON decode failed" not in (result["error"] or "")
    assert result["assert_results"][0]["passed"] is False
    assert result["assert_results"][0]["actual"] == 401


def test_header_assertion_matches_case_insensitively():
    from utils.executor import execute_case

    # Servers may lowercase header names (RFC 7230 3.2); the DSL keeps Title-Case.
    response = _Body(401, {}, headers={"cache-control": "no-store"})
    result = execute_case(
        _dsl_case([{"layer": "L2", "expr": "header.Cache-Control", "op": "contains", "value": "no-store"}]),
        http=_Http(response),
    )
    assert result["status"] == "success", result
    assert result["assert_results"][0]["actual"] == "no-store"
