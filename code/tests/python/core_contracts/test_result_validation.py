from __future__ import annotations

import pytest

from utils.result_builder import RunResult


def test_invalid_result_is_rejected_before_publication(tmp_path):
    RunResult.reset()
    result = RunResult.instance()
    result.start(run_id="validation", project="selfcheck", suite="api", env="mock", level="P0")
    result.add_case({"case_id": "C1", "name": "invalid", "status": "invented", "steps": []})
    with pytest.raises(ValueError):
        result.write(str(tmp_path))
    assert not (tmp_path / "result.json").exists()


def test_result_emitter_requires_schema_three_evidence_semantics():
    RunResult.reset()
    result = RunResult.instance()
    result.start(run_id="validation", project="selfcheck", suite="api", env="mock", level="P0")
    result.add_case({"case_id": "C1", "name": "skipped", "status": "skipped", "priority": "P0", "steps": [], "executed": False, "finalized": True})
    built = result.build()
    assert built["schema_version"] == 3
    assert built["summary"]["selected"] == 1
    assert built["summary"]["executed"] == 0
    assert built["summary"]["p0_skipped"] == 1
    assert built["quality_gate"]["passed"] is False


def test_out_of_scope_skip_is_published_but_not_gated():
    """范围外（未评审/停用）的 P0 跳过必须单列披露，且不否决门禁。"""
    from utils.result_validation import validate_result

    RunResult.reset()
    result = RunResult.instance()
    result.start(run_id="validation", project="selfcheck", suite="api", env="mock", level="P0")
    result.add_case({"case_id": "C1", "name": "ran", "status": "success", "priority": "P1", "steps": []})
    result.add_case(
        {"case_id": "C2", "name": "unreviewed", "status": "skipped", "priority": "P0",
         "steps": [], "executed": False, "finalized": True, "out_of_scope": True}
    )
    built = result.build()
    assert built["summary"]["p0_skipped"] == 0
    assert built["summary"]["out_of_scope_skipped"] == 1
    assert built["quality_gate"]["passed"] is True
    validate_result(built)


def test_out_of_scope_count_must_match_case_records():
    """披露的数字必须和用例记录一致，不能只改摘要。"""
    from utils.result_validation import validate_result

    RunResult.reset()
    result = RunResult.instance()
    result.start(run_id="validation", project="selfcheck", suite="api", env="mock", level="P0")
    result.add_case(
        {"case_id": "C1", "name": "unreviewed", "status": "skipped", "priority": "P0",
         "steps": [], "executed": False, "finalized": True, "out_of_scope": True}
    )
    built = result.build()
    built["summary"]["out_of_scope_skipped"] = 0
    with pytest.raises(ValueError, match="out_of_scope_skipped"):
        validate_result(built)


@pytest.mark.parametrize("version", [1, 2])
def test_legacy_results_remain_readable_without_v3_field_invention(version):
    from utils.result_validation import validate_result
    payload = {
        "schema_version": version, "run_id": "legacy", "project": "selfcheck", "suite": "api", "env": "mock",
        "summary": {"all": 1, "success": 1, "fail": 0, "error": 0, "skipped": 0, "pass_rate": "100%"},
        "cases": [{"case_id": "C1", "name": "legacy", "status": "success", "steps": []}],
    }
    validate_result(payload)
    assert payload["schema_version"] == version
    assert "executed" not in payload["summary"]


@pytest.mark.parametrize("damage", ["summary", "pass_rate", "gate", "identity"])
def test_result_validator_rejects_semantic_inconsistency(damage):
    from utils.result_validation import validate_result
    RunResult.reset()
    result = RunResult.instance()
    result.start(run_id="validation", project="selfcheck", suite="api", env="mock", level="P0")
    result.add_case({"case_id": "C1", "name": "complete", "status": "success", "priority": "P0", "steps": [], "executed": True, "finalized": True})
    payload = result.build()
    validate_result(payload)
    if damage == "summary":
        payload["summary"]["executed"] = 0
    elif damage == "pass_rate":
        payload["summary"]["pass_rate"] = "0%"
    elif damage == "gate":
        payload["quality_gate"] = {"passed": False, "status": "FAIL", "reasons": ["invented"]}
    else:
        payload["project"] = "other"
    with pytest.raises(ValueError):
        validate_result(payload, expected={"project": "selfcheck"})


@pytest.mark.parametrize("status", ["success", "pass_flaky"])
@pytest.mark.parametrize("operation", ["validate", "publish"])
def test_unexecuted_success_cannot_validate_or_publish(tmp_path, status, operation):
    from utils.result_validation import validate_result

    RunResult.reset()
    result = RunResult.instance()
    result.start(run_id="validation", project="selfcheck", suite="api", env="mock", level="P0")
    result.add_case({"case_id": "C1", "name": "actually executed", "status": "success", "priority": "P0",
                     "steps": [], "executed": True, "finalized": True})
    result.add_case({"case_id": "C2", "name": "never executed", "status": status, "priority": "P0",
                     "steps": [], "executed": False, "finalized": True})
    with pytest.raises(ValueError):
        if operation == "validate":
            validate_result(result.build())
        else:
            result.write(str(tmp_path))
    assert not (tmp_path / "result.json").exists()
    assert not (tmp_path / "env-check.json").exists()


def test_redaction_cannot_make_duplicate_raw_identity_publishable(tmp_path):
    RunResult.reset()
    result = RunResult.instance()
    result.start(run_id="validation", project="selfcheck", suite="api", env="mock", level="P0")
    for _ in range(2):
        result.add_case({"case_id": "password=sentinel_same", "nodeid": "test_case[password=sentinel_same]",
                         "name": "duplicate", "status": "success", "steps": [],
                         "executed": True, "finalized": True})
    with pytest.raises(ValueError, match="duplicate"):
        result.write(str(tmp_path))
    assert not (tmp_path / "result.json").exists()
    assert not (tmp_path / "env-check.json").exists()


@pytest.mark.parametrize("operation", ["validate", "publish"])
def test_canonical_case_can_have_distinct_execution_nodeids(tmp_path, operation):
    from utils.result_validation import validate_result

    RunResult.reset()
    result = RunResult.instance()
    result.start(run_id="validation", project="selfcheck", suite="api", env="mock", level="P0")
    for number in (1, 2):
        result.add_case({"case_id": "SELF_CHECK_API_001", "nodeid": f"test_case[asset-{number}]",
                         "identity_source": "canonical", "name": "parameterized canonical asset",
                         "status": "success", "steps": [], "executed": True, "finalized": True})
    if operation == "validate":
        validate_result(result.build())
    else:
        result.write(str(tmp_path))
        assert (tmp_path / "result.json").is_file()
        assert (tmp_path / "env-check.json").is_file()


def test_sensitive_canonical_publication_matches_safe_identity_without_leaking_values(tmp_path):
    import json
    from utils.case_schema import canonical_case_id
    from utils.result_validation import validate_result

    RunResult.reset()
    result = RunResult.instance()
    result.start(run_id="validation", project="selfcheck", suite="api", env="mock", level="P0")
    expected = set()
    for number, value in enumerate(("sentinel_alpha", "sentinel_beta"), 1):
        raw = f"SELF_CHECK_API_001[password={value}]"
        expected.add(canonical_case_id(raw))
        result.add_case({"case_id": raw, "nodeid": f"test_case[asset-{number}]",
                         "identity_source": "canonical", "name": "safe canonical asset",
                         "status": "success", "steps": [], "executed": True, "finalized": True})
    result.write(str(tmp_path))
    payload = json.loads((tmp_path / "result.json").read_text(encoding="utf-8"))
    validate_result(payload)
    assert {case["case_id"] for case in payload["cases"]} == expected
    assert len(expected) == 2
    artifacts = "\n".join(path.read_text(encoding="utf-8") for path in tmp_path.glob("*.json"))
    assert "sentinel_alpha" not in artifacts
    assert "sentinel_beta" not in artifacts
