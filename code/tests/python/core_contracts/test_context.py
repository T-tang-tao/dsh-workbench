from __future__ import annotations

from utils.context import RunContext, resolve


def test_context_separates_params_vars_and_runtime():
    ctx = RunContext({"http": {"base_url": "https://example.test"}}, {"user": "alice"})
    ctx.set_var("token", "abc")
    ctx.set_runtime("env_name", "test")

    assert resolve("{param.user}", ctx) == "alice"
    assert resolve("{user}", ctx) == "alice"
    assert resolve("{token}", ctx) == "abc"
    assert resolve("{runtime.env_name}", ctx) == "test"
    assert resolve("{env.http.base_url}", ctx) == "https://example.test"


def test_context_resolves_raw_param_types():
    ctx = RunContext(params={"count": 3, "enabled": True})
    assert resolve("{param.count}", ctx) == 3
    assert resolve("{param.enabled}", ctx) is True
