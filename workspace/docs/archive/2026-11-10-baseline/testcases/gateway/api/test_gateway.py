"""Gateway acceptance cases: each YAML case drives one structured execution."""
import pytest


@pytest.mark.case_data("../data/gateway.yaml")
def test_gateway_cases(business_case, case_runner):
    result = case_runner(business_case)
    assert result.passed, result.message
