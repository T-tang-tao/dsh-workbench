from __future__ import annotations

import logging

import pytest

from utils.result_builder import CaseRecorder, RunResult


def test_case_recorder_persists_nodeid_and_duration():
    recorder = CaseRecorder("C1", "demo", nodeid="tests/test_demo.py::test_demo")
    recorder.duration = 0.1234567
    value = recorder.to_dict()
    assert value["nodeid"] == "tests/test_demo.py::test_demo"
    assert value["duration"] == 0.1234567


def test_run_result_uses_explicit_lifecycle_state():
    RunResult.reset()
    result = RunResult.instance()
    result.start(
        run_id="sample-api-1",
        project="sample",
        suite="api",
        env="test",
        level="all",
        start="now",
        state="failed",
    )
    result.add_case({"case_id": "C1", "name": "demo", "status": "error", "steps": []})
    assert result.build()["state"] == "failed"


@pytest.mark.parametrize("outcome", ["success", "exception", "explicit_failure"])
def test_step_context_preserves_outcome_and_logs_actual_lifecycle(caplog, outcome):
    recorder = CaseRecorder("C1", "step lifecycle")
    with caplog.at_level(logging.INFO):
        try:
            with recorder.step("login") as step:
                assert recorder.steps[0]["result_step"] == "started"
                step.response = {"status": 201}
                if outcome == "exception":
                    raise ValueError("invalid response")
                if outcome == "explicit_failure":
                    step.fail("invalid response")
        except ValueError as exc:
            assert outcome == "exception"
            assert str(exc) == "invalid response"
        else:
            assert outcome != "exception", "step context swallowed the exception"
    expected = "done" if outcome == "success" else "error"
    assert recorder.steps[0]["result_step"] == expected
    assert recorder.steps[0]["data"]["response"] == {"status": 201}
    messages = [record.getMessage() for record in caplog.records
                if "[步骤开始]" in record.getMessage() or "[步骤结果]" in record.getMessage()]
    assert "[步骤开始]" in messages[0]
    assert "status=started" in messages[0]
    assert "[步骤结果]" in messages[-1]
    assert f"status={expected}" in messages[-1]
    if outcome == "explicit_failure":
        assert recorder.steps[0]["data"]["error"] == "invalid response"
        assert recorder.status == "error"
        assert recorder.error == "invalid response"
