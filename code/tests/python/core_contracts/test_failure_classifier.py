"""issue #55: result.json case 级 failure_class 字段契约。

校验对象:
  - utils.result_builder.classify_failure — 五值 + 边界
  - CaseRecorder.to_dict — success 不含字段，fail/error 含字段
  - agent_hooks 在 fail/error 时落档 failure_class（已合 result_contract 链路）
  - 旧 v2 result.json（缺 failure_class）加载/分类不报错
"""
from __future__ import annotations

import json

from utils.result_builder import (
    CaseRecorder,
    RunResult,
    classify_failure,
)


# ---------------------------------------------------------------------------
# 纯函数 classify_failure 的语义覆盖（每个值 + 边界）
# ---------------------------------------------------------------------------
def test_classifier_success_returns_empty_string():
    """success 状态不写 failure_class，向后兼容。"""
    assert classify_failure(status="success", error="ignored") == ""
    assert classify_failure(status="skipped") == ""
    assert classify_failure(status="pass_flaky") == ""


def test_classifier_env_check_overall_failed_short_circuits_to_env():
    """env-check 整体失败 -> env，无需看 exc_type / error 文本。"""
    env_check = {"passed": False, "checks": [{"name": "http.reachable", "passed": False}]}
    assert classify_failure(
        status="error",
        exc_type="RuntimeError",
        error="probe 失败",
        env_check=env_check,
    ) == "env"


def test_classifier_network_exception_maps_to_env():
    """ConnectionError / Timeout 等网络层异常归 env。"""
    for exc in ("ConnectionError", "ConnectTimeout", "ReadTimeout",
                "MaxRetryError", "DNSError", "gaierror"):
        assert classify_failure(status="error", exc_type=exc) == "env", exc


def test_classifier_assertion_mismatch_maps_to_product():
    """AssertionError + 期望不等 -> product（HTTP 状态码不对等典型场景）。"""
    assert_results = [{"layer": "L1", "expr": "http_status", "op": "eq",
                       "expected": 200, "actual": 500, "passed": False}]
    assert classify_failure(
        status="fail",
        exc_type="AssertionError",
        error="http_status 期望 200 实际 500",
        assert_results=assert_results,
    ) == "product"


def test_classifier_missing_credentials_maps_to_data():
    """MissingCredentials / AuthorizationError -> data（凭据缺失或过期）。"""
    assert classify_failure(
        status="error",
        exc_type="MissingCredentials",
        error="未找到测试账号凭据",
    ) == "data"
    assert classify_failure(
        status="error",
        exc_type="AuthorizationError",
    ) == "data"


def test_classifier_framework_bug_maps_to_script():
    """KeyError / TypeError / AttributeError 无断言上下文时归 script。"""
    for exc in ("KeyError", "TypeError", "AttributeError",
                "PolicyViolation", "ImportError", "NameError"):
        assert classify_failure(
            status="error",
            exc_type=exc,
            error=f"{exc} 'foo'",
        ) == "script", exc


def test_classifier_unknown_fallback_when_no_signal():
    """既无 exc_type 也无 error 文本，也无断言失败 -> unknown。"""
    assert classify_failure(status="error") == "unknown"
    assert classify_failure(
        status="error",
        exc_type="WeirdVendorException",
        error="vendor said no",
    ) == "unknown"


def test_classifier_error_string_token_fallback():
    """error 文本模糊匹配可识别无 exc_type 的异常。"""
    assert classify_failure(
        status="error",
        error="requests.exceptions.ConnectionError: remote end closed",
    ) == "env"
    assert classify_failure(
        status="error",
        error="MissingCredentials: 凭据为空",
    ) == "data"
    assert classify_failure(
        status="error",
        error="KeyError: 'token'",
    ) == "script"


# ---------------------------------------------------------------------------
# CaseRecorder.to_dict() 落档契约
# ---------------------------------------------------------------------------
def test_classifier_recorder_success_case_omits_failure_class():
    """success case 不含 failure_class 字段——保持向后兼容。"""
    rec = CaseRecorder("C_OK", "ok", nodeid="tests/test_x.py::t")
    rec.status = "success"
    payload = rec.to_dict()
    assert "failure_class" not in payload


def test_classifier_recorder_failure_case_writes_classified_value():
    """fail case 的 failure_class 由 classify_failure 决定（agent_hooks 写入路径）。"""
    rec = CaseRecorder("C_FAIL", "fail", nodeid="tests/test_x.py::t")
    rec.status = "fail"
    rec.error = "AssertionError: 期望 200 实际 500"
    rec.failure_class = "product"
    payload = rec.to_dict()
    assert payload["status"] == "fail"
    assert payload["failure_class"] == "product"


def test_classifier_recorder_error_case_lazy_classifies_when_field_missing():
    """agent_hooks 没写字段时，to_dict() 用当前 error/assert_results 兜底分类。"""
    rec = CaseRecorder("C_ERR", "err", nodeid="tests/test_x.py::t")
    rec.status = "error"
    rec.error = "requests.exceptions.ConnectionError: remote end closed"
    rec.failure_class = ""  # 模拟外部未填
    payload = rec.to_dict()
    assert payload["failure_class"] == "env"


# ---------------------------------------------------------------------------
# 旧 v2 result.json 兼容性
# ---------------------------------------------------------------------------
def test_classifier_legacy_v2_result_loads_without_error_and_classifies_as_unknown():
    """issue #55 AC: 旧 v2 result.json 加载不报错；failure_class 视为 unknown。"""
    legacy = {
        "schema_version": 2,
        "run_id": "legacy",
        "project": "demo",
        "suite": "api",
        "env": "test",
        "summary": {"all": 1, "success": 0, "fail": 1, "error": 0,
                    "skipped": 0, "pass_rate": "0%"},
        "cases": [{
            "case_id": "C_OLD",
            "name": "old",
            "status": "fail",
            "error": "something failed",
            "steps": [],
        }],
    }
    # 不带 failure_class 字段的 dict 通过 json 序列化/反序列化不报错
    blob = json.dumps(legacy)
    restored = json.loads(blob)
    assert restored["cases"][0].get("failure_class") is None
    # classify_failure 拿到不带 env_check/assert_results/exc_type 的 status=fail
    # 应返回 unknown（视为向后兼容的默认值）
    assert classify_failure(
        status=restored["cases"][0]["status"],
        error=restored["cases"][0].get("error"),
    ) == "unknown"


def test_classifier_legacy_skipped_case_omits_field():
    """旧 skipped case 在 classify_failure 输入下返回 ""，不会落档。"""
    assert classify_failure(status="skipped") == ""


# ---------------------------------------------------------------------------
# RunResult.build() 集成落档
# ---------------------------------------------------------------------------
def test_classifier_build_end_to_end_with_mixed_statuses():
    """RunResult.build() 把 failure_class 落到 result.json 中（success 不含）。"""
    RunResult.reset()
    rr = RunResult.instance()
    rr.start(run_id="r-55", project="demo", suite="api", env="test", level="P0",
             start="now")

    ok_rec = CaseRecorder("OK", "ok", nodeid="t::ok")
    ok_rec.status = "success"
    rr.add_case(ok_rec.to_dict())

    fail_rec = CaseRecorder("FAIL_PRODUCT", "fail", nodeid="t::fail_product")
    fail_rec.status = "fail"
    fail_rec.error = "AssertionError: 期望 200 实际 500"
    fail_rec.failure_class = "product"
    rr.add_case(fail_rec.to_dict())

    env_rec = CaseRecorder("FAIL_ENV", "env", nodeid="t::fail_env")
    env_rec.status = "error"
    env_rec.error = "requests.exceptions.ConnectionError"
    env_rec.failure_class = "env"
    rr.add_case(env_rec.to_dict())

    built = rr.build()
    cases_by_id = {c["case_id"]: c for c in built["cases"]}

    assert "failure_class" not in cases_by_id["OK"]
    assert cases_by_id["FAIL_PRODUCT"]["failure_class"] == "product"
    assert cases_by_id["FAIL_ENV"]["failure_class"] == "env"