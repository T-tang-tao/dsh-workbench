from __future__ import annotations

import pytest

from utils.case_schema import CaseValidationError, validate_case
from utils.result_builder import CaseRecorder


def test_validate_case_accepts_structured_steps_and_real_step_ids():
    case = {
        "case_id": "C1",
        "steps": [
            {"step_id": "login", "action": "POST /login", "extract": {"token": "data.token"}},
            {"step_id": 20, "action": "GET /users"},
        ],
        "expected": [
            {"step": "login", "layer": "L1", "expr": "http_status", "op": "eq", "value": 200},
            {"step": 20, "layer": "L3", "expr": "body.data", "op": "exists", "value": True},
        ],
    }
    assert validate_case(case) is case


@pytest.mark.parametrize(
    ("invalid_case", "message"),
    [
        ({"steps": ["POST /login"]}, "结构化"),
        ({"steps": [{"step_id": "login", "action": "POST /login"}, {"step_id": "login", "action": "GET /x"}]}, "重复"),
        ({"steps": [{"step_id": "login", "action": "POST /login"}], "expected": [{"step": "missing", "expr": "body.id"}]}, "不存在的 step_id"),
        ({"steps": [{"step_id": True, "action": "GET /x"}]}, "必须是字符串或整数"),
        ({"steps": [{"step_id": "", "action": "GET /x"}]}, "字符串不能为空"),
        ({"steps": [{"action": "POST /login"}], "expected": [{"expr": "body.id", "op": "ends_with"}]}, "不支持"),
    ],
)
def test_validate_case_rejects_malformed_cases(invalid_case, message):
    with pytest.raises(CaseValidationError, match=message):
        validate_case(invalid_case)


def test_case_recorder_assertions_follow_string_step_ids():
    recorder = CaseRecorder("C1", "demo")
    recorder.step("POST /login", step_id="login")
    recorder.step("POST /items", step_id="create")

    recorder.assert_("L1", "http_status", "eq", 200, 200, True, step_idx="login")
    recorder.assert_("L3", "body.id", "exists", True, 123, True, step_idx="create")

    assert len(recorder.steps[0]["data"]["assert_result"]) == 1
    assert recorder.steps[0]["data"]["assert_result"][0]["expr"] == "http_status"
    assert len(recorder.steps[1]["data"]["assert_result"]) == 1
    assert recorder.steps[1]["data"]["assert_result"][0]["expr"] == "body.id"


def test_case_recorder_rejects_unknown_step_id():
    recorder = CaseRecorder("C1", "demo")
    recorder.step("POST /login", step_id="login")
    with pytest.raises(ValueError, match="未记录的 step_id"):
        recorder.assert_("L1", "http_status", "eq", 200, 200, True, step_idx="missing")


def test_execute_case_validates_before_external_side_effect():
    from utils.executor import execute_case

    calls = []

    class HTTP:
        def request(self, *args, **kwargs):
            calls.append((args, kwargs))
            raise AssertionError("invalid case must not reach HTTP client")

    case = {
        "steps": [{"step_id": "login", "action": "POST /login"}],
        "expected": [{"step": "missing", "expr": "http_status", "op": "eq", "value": 200}],
    }
    with pytest.raises(CaseValidationError, match="不存在的 step_id"):
        execute_case(case, http=HTTP())
    assert calls == []


# ---------------------------------------------------------------------------
# 引用存在性校验（issue #31）
# ---------------------------------------------------------------------------


@pytest.fixture
def traceability_index():
    """最小可用 RequirementIndex-like dict,用于 unit test validate_case_traceability。"""
    return {
        "requirements": {
            "OAMS-AUTH-001": {"title": "登录能力"},
            "OAMS-AUTH-002": {"title": "会话能力"},
        },
        "acceptance_criteria": {
            "OAMS-AUTH-001-AC-001": "OAMS-AUTH-001",
            "OAMS-AUTH-001-AC-002": "OAMS-AUTH-001",
            "OAMS-AUTH-002-AC-001": "OAMS-AUTH-002",
        },
        "prefix": "OAMS",
    }


def test_validate_case_traceability_accepts_valid_case(traceability_index):
    from utils.case_schema import validate_case_traceability

    case = {
        "case_id": "OAMS_AUTH_API_001",
        "requirement_ids": ["OAMS-AUTH-001"],
        "acceptance_criteria": ["OAMS-AUTH-001-AC-001", "OAMS-AUTH-001-AC-002"],
    }
    assert validate_case_traceability(case, traceability_index) is case


def test_validate_case_traceability_skips_when_no_refs(traceability_index):
    """case 没有 requirement_ids / acceptance_criteria 时(legacy / 草稿)不报。"""
    from utils.case_schema import validate_case_traceability

    case = {"case_id": "OAMS_HEALTH_001"}
    assert validate_case_traceability(case, traceability_index) is case


def test_validate_case_traceability_rejects_invalid_requirement(traceability_index):
    from utils.case_schema import validate_case_traceability

    case = {
        "case_id": "OAMS_AUTH_API_001",
        "requirement_ids": ["OAMS-MISSING-REQ"],
        "acceptance_criteria": [],
    }
    with pytest.raises(CaseValidationError) as exc_info:
        validate_case_traceability(case, traceability_index)
    assert "[INVALID_REF]" in str(exc_info.value)
    assert "OAMS-MISSING-REQ" in str(exc_info.value)
    assert "requirement_ids" in str(exc_info.value)


def test_validate_case_traceability_rejects_invalid_acceptance_criteria(traceability_index):
    from utils.case_schema import validate_case_traceability

    case = {
        "case_id": "OAMS_AUTH_API_001",
        "requirement_ids": ["OAMS-AUTH-001"],
        "acceptance_criteria": ["OAMS-AUTH-001-AC-001", "OAMS-MISSING-AC"],
    }
    with pytest.raises(CaseValidationError) as exc_info:
        validate_case_traceability(case, traceability_index)
    assert "[INVALID_REF]" in str(exc_info.value)
    assert "OAMS-MISSING-AC" in str(exc_info.value)
    assert "acceptance_criteria" in str(exc_info.value)


def test_validate_case_traceability_rejects_orphan_acceptance_criteria(traceability_index):
    """AC 存在,但 case 没关联所属 requirement_id → invalid-ref(语义孤儿)。"""
    from utils.case_schema import validate_case_traceability

    case = {
        "case_id": "OAMS_AUTH_API_001",
        "requirement_ids": ["OAMS-AUTH-001"],  # 没有 OAMS-AUTH-002
        "acceptance_criteria": ["OAMS-AUTH-002-AC-001"],  # 但引用了 OAMS-AUTH-002 的 AC
    }
    with pytest.raises(CaseValidationError) as exc_info:
        validate_case_traceability(case, traceability_index)
    assert "[INVALID_REF]" in str(exc_info.value)
    assert "未同时关联所属需求" in str(exc_info.value)
    assert "OAMS-AUTH-002" in str(exc_info.value)
