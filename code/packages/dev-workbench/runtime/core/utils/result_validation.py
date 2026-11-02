"""Schema and semantic verification for published execution evidence."""
from __future__ import annotations

import json
from collections import Counter
from pathlib import Path
from typing import Any

from jsonschema import Draft7Validator

CASE_STATUSES = ("success", "fail", "error", "skipped", "pass_flaky", "incomplete")
TERMINAL_STATES = {"completed", "failed", "cancelled", "incomplete"}


def quality_gate(result: dict[str, Any], environment_passed: bool | None = None) -> dict[str, Any]:
    summary = result["summary"]
    reasons = []
    if summary.get("selected", summary.get("all", 0)) == 0:
        reasons.append("zero_selected")
    if summary.get("executed", 0) == 0:
        reasons.append("zero_executed")
    if summary.get("p0_skipped", 0):
        reasons.append("p0_skipped")
    if summary.get("incomplete", 0):
        reasons.append("incomplete")
    if summary.get("fail", 0) or summary.get("error", 0):
        reasons.append("case_failure")
    if environment_passed is False or result.get("environment_passed") is False:
        reasons.append("environment")
    if result.get("state") != "completed":
        reasons.append("execution_state")
    return {"status": "FAIL" if reasons else "PASS", "passed": not reasons, "reasons": reasons}


def validate_result(result: dict[str, Any], expected: dict[str, Any] | None = None) -> dict[str, Any]:
    schema_path = Path(__file__).resolve().parents[1] / "report" / "result_schema.json"
    validator = Draft7Validator(json.loads(schema_path.read_text(encoding="utf-8")))
    errors = sorted(validator.iter_errors(result), key=lambda error: str(list(error.path)))
    if errors:
        error = errors[0]
        # Schema diagnostics describe the location, never echo recorded secret values.
        raise ValueError(f"result schema: {'.'.join(map(str, error.path)) or '<root>'}: {error.validator}")
    for key, value in (expected or {}).items():
        if result.get(key) != value:
            raise ValueError(f"result identity mismatch: {key}")
    summary = result["summary"]
    cases = result["cases"]
    counts = Counter(case["status"] for case in cases)
    if summary["all"] != len(cases):
        raise ValueError("result count mismatch: all")
    for status in CASE_STATUSES:
        if summary.get(status, 0) != counts[status]:
            raise ValueError(f"result count mismatch: {status}")
    if result.get("schema_version", 1) < 3:
        return result  # historical shape; no verified completion is inferred
    identities = [(case.get("nodeid") or case["case_id"]) for case in cases]
    if len(set(identities)) != len(identities):
        raise ValueError("result duplicate case identity")
    derived = {
        "selected": len(cases),
        "executed": sum(case["executed"] for case in cases),
        "incomplete": sum(not case["finalized"] for case in cases),
        # 范围外（未评审/停用）的 P0 跳过不否决门禁，必须与 p0_skipped 分开计数。
        "p0_skipped": sum(
            case["status"] == "skipped"
            and case["priority"] == "P0"
            and not bool(case.get("out_of_scope"))
            for case in cases
        ),
    }
    for key, value in derived.items():
        if summary.get(key) != value:
            raise ValueError(f"result count mismatch: {key}")
    # 旧报告没有 out_of_scope_skipped，缺失时跳过一致性校验（向后兼容）。
    if "out_of_scope_skipped" in summary:
        out_of_scope_skipped = sum(
            case["status"] == "skipped" and bool(case.get("out_of_scope")) for case in cases
        )
        if summary["out_of_scope_skipped"] != out_of_scope_skipped:
            raise ValueError("result count mismatch: out_of_scope_skipped")
    if any((case["status"] == "incomplete") != (not case["finalized"]) for case in cases):
        raise ValueError("result lifecycle mismatch: incomplete/finalized")
    if any(case["status"] in {"success", "pass_flaky"} and not case["executed"] for case in cases):
        raise ValueError("result lifecycle mismatch: successful case was not executed")
    considered = len(cases) - counts["skipped"]
    rate = "0%" if considered == 0 else f"{round((counts['success'] + counts['pass_flaky']) / considered * 100)}%"
    if summary["pass_rate"] != rate:
        raise ValueError("result count mismatch: pass_rate")
    if result["quality_gate"] != quality_gate(result):
        raise ValueError("result quality gate mismatch")
    return result
