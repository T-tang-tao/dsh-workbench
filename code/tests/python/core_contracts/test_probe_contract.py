"""env-check 探活契约（issue #29）的契约测试。

目的：
- 验证 ``utils.probe.run_http_probe`` 按 ``env['http']['probe']`` 契约执行；
- 验证契约字段缺失给出明确 FAIL，**不**静默回退；
- 验证契约整段缺失时使用 deprecated fallback（``GET /health``）并打 deprecated 标记；
- 验证契约配置可独立声明 path / method / expected_status（不再硬编码 ``/health``）。

依赖：``responses`` 库已经在 ``test-http-config`` 契约测试中用过，
      这里同样只用 ``responses`` mock 服务器，不引入新依赖。
"""
from __future__ import annotations

import pytest
import responses

from utils.probe import (
    DEFAULT_PROBE,
    Probe,
    ProbeConfigError,
    ProbeCheckResult,
    resolve_probe_spec,
    run_http_probe,
)


# ---------------------------------------------------------------------------
# 1. resolve_probe_spec：契约解析
# ---------------------------------------------------------------------------


def _env(probe=None, base_url="http://probe.test"):
    http = {"base_url": base_url}
    if probe is not None:
        http["probe"] = probe
    return {"http": http}


def test_resolve_probe_spec_uses_defaults_when_section_missing():
    """probe 整段缺失 → 返回 DEFAULT_PROBE，used_fallback=True。"""
    probe, used_fallback = resolve_probe_spec(_env())
    assert probe == Probe(**DEFAULT_PROBE)
    assert used_fallback is True


def test_resolve_probe_spec_reads_full_contract():
    """完整契约 → 字段全部读取，used_fallback=False。"""
    cfg = _env(
        probe={
            "path": "/authorize/SSOCheckUser",
            "method": "get",  # 小写也能接受
            "expected_status": 200,
            "timeout": 5,
            "allow_redirects": True,
        }
    )
    probe, used_fallback = resolve_probe_spec(cfg)
    assert used_fallback is False
    assert probe.path == "/authorize/SSOCheckUser"
    assert probe.method == "GET"
    assert probe.expected_status == (200,)
    assert probe.timeout == 5.0
    assert probe.allow_redirects is True


def test_resolve_probe_spec_accepts_list_expected_status():
    """expected_status 支持列表（多状态 OR 匹配）。"""
    cfg = _env(probe={"path": "/", "expected_status": [200, 204]})
    probe, _ = resolve_probe_spec(cfg)
    assert sorted(probe.expected_status) == [200, 204]


def test_resolve_probe_spec_defaults_method_to_get():
    """method 缺省 → GET（探活仅允许 GET / HEAD）。"""
    cfg = _env(probe={"path": "/", "expected_status": 200})
    probe, _ = resolve_probe_spec(cfg)
    assert probe.method == "GET"


def test_resolve_probe_spec_rejects_write_method():
    """POST / DELETE / PUT 不允许用于探活（探活只能 GET / HEAD）。"""
    cfg = _env(probe={"path": "/", "method": "POST", "expected_status": 200})
    with pytest.raises(ProbeConfigError, match="probe.method"):
        resolve_probe_spec(cfg)


def test_resolve_probe_spec_requires_path():
    """缺 path → 明确 FAIL，不静默回退。"""
    cfg = _env(probe={"expected_status": 200})
    with pytest.raises(ProbeConfigError, match="probe.path 缺失"):
        resolve_probe_spec(cfg)


def test_resolve_probe_spec_rejects_empty_path():
    cfg = _env(probe={"path": "", "expected_status": 200})
    with pytest.raises(ProbeConfigError, match="probe.path 缺失"):
        resolve_probe_spec(cfg)


def test_resolve_probe_spec_rejects_relative_only_path():
    cfg = _env(probe={"path": "health", "expected_status": 200})
    with pytest.raises(ProbeConfigError, match="probe.path 必须以 / 开头"):
        resolve_probe_spec(cfg)


def test_resolve_probe_spec_requires_expected_status():
    """缺 expected_status → 明确 FAIL，不静默回退。"""
    cfg = _env(probe={"path": "/"})
    with pytest.raises(ProbeConfigError, match="probe.expected_status 缺失"):
        resolve_probe_spec(cfg)


def test_resolve_probe_spec_rejects_invalid_expected_status():
    cfg = _env(probe={"path": "/", "expected_status": "two hundred"})
    with pytest.raises(ProbeConfigError, match="probe.expected_status"):
        resolve_probe_spec(cfg)


def test_resolve_probe_spec_rejects_bool_as_status():
    cfg = _env(probe={"path": "/", "expected_status": True})
    with pytest.raises(ProbeConfigError, match="不接受 bool"):
        resolve_probe_spec(cfg)


def test_resolve_probe_spec_rejects_out_of_range_status():
    cfg = _env(probe={"path": "/", "expected_status": 99})
    with pytest.raises(ProbeConfigError, match="越界"):
        resolve_probe_spec(cfg)


def test_resolve_probe_spec_rejects_non_positive_timeout():
    cfg = _env(probe={"path": "/", "expected_status": 200, "timeout": 0})
    with pytest.raises(ProbeConfigError, match="probe.timeout 必须 > 0"):
        resolve_probe_spec(cfg)


def test_resolve_probe_spec_returns_none_when_no_base_url():
    assert resolve_probe_spec({}) == (None, False)
    assert resolve_probe_spec({"http": {}}) == (None, False)


def test_resolve_probe_spec_rejects_non_dict_probe():
    cfg = _env(probe="not-a-dict")
    with pytest.raises(ProbeConfigError, match="必须是对象"):
        resolve_probe_spec(cfg)


# ---------------------------------------------------------------------------
# 2. run_http_probe：行为矩阵
# ---------------------------------------------------------------------------


@responses.activate
def test_run_http_probe_passes_on_matching_status():
    """完整契约 + 期望状态匹配 → PASS。"""
    responses.get(
        "http://probe.test/oams-xj-web/authorize/SSOCheckUser",
        json={"ok": True},
        status=200,
    )
    results = run_http_probe(
        _env(
            probe={
                "path": "/oams-xj-web/authorize/SSOCheckUser",
                "method": "GET",
                "expected_status": 200,
            }
        )
    )
    assert len(results) == 1
    r = results[0]
    assert r.name == "http.reachable"
    assert r.passed is True
    assert "status=200" in r.detail
    assert r.deprecated is False
    assert r.request is not None and r.request["method"] == "GET"


@responses.activate
def test_run_http_probe_fails_on_status_mismatch():
    """完整契约 + 期望状态码不匹配 → FAIL，detail 含 status 实际值。"""
    responses.get(
        "http://probe.test/health",
        body="boom",
        status=500,
    )
    results = run_http_probe(
        _env(
            probe={
                "path": "/health",
                "method": "GET",
                "expected_status": 200,
            }
        )
    )
    assert len(results) == 1
    r = results[0]
    assert r.passed is False
    assert r.name == "http.reachable"
    assert "status=500" in r.detail
    assert "expected 200" in r.detail


@responses.activate
def test_run_http_probe_handles_connection_error():
    """契约 + 连接失败 → FAIL，detail 含异常摘要。"""
    import requests as _req

    responses.get(
        "http://probe.test/oams-xj-web/authorize/SSOCheckUser",
        body=_req.exceptions.ConnectionError("refused"),
    )
    results = run_http_probe(
        _env(
            probe={
                "path": "/oams-xj-web/authorize/SSOCheckUser",
                "expected_status": 200,
            }
        )
    )
    assert results[0].passed is False
    assert "ConnectionError" in results[0].detail


@responses.activate
def test_run_http_probe_uses_fallback_when_probe_section_missing():
    """probe 整段缺失 → fallback 到 /health，deprecated=True。"""
    responses.get("http://probe.test/health", json={"ok": True}, status=200)
    results = run_http_probe(_env(probe=None))
    assert len(results) == 1
    r = results[0]
    assert r.passed is True
    assert r.deprecated is True
    assert "兼容 fallback" in r.detail
    assert r.request["url"].endswith("/health")


def test_run_http_probe_fails_fast_on_missing_base_url():
    """缺 base_url → FAIL '缺失 http.base_url'。"""
    results = run_http_probe({})
    assert len(results) == 1
    assert results[0].name == "http.base_url"
    assert results[0].passed is False
    assert "缺失 http.base_url" in results[0].detail


def test_run_http_probe_fails_when_path_missing():
    """契约缺 path → 直接 FAIL（不发起 HTTP）。"""
    results = run_http_probe(_env(probe={"expected_status": 200}))
    assert len(results) == 1
    assert results[0].name == "http.probe.contract"
    assert "probe.path 缺失" in results[0].detail
    assert results[0].passed is False


def test_run_http_probe_fails_when_expected_status_missing():
    """契约缺 expected_status → 直接 FAIL（不发起 HTTP）。"""
    results = run_http_probe(_env(probe={"path": "/"}))
    assert len(results) == 1
    assert results[0].name == "http.probe.contract"
    assert "probe.expected_status 缺失" in results[0].detail
    assert results[0].passed is False


def test_run_http_probe_fails_on_invalid_method():
    """method=POST → FAIL，不允许写。"""
    results = run_http_probe(
        _env(probe={"path": "/", "method": "POST", "expected_status": 200})
    )
    assert "probe.method" in results[0].detail
    assert results[0].passed is False


@responses.activate
def test_run_http_probe_supports_list_expected_status():
    """expected_status 列表：200 / 204 都能 PASS。"""
    responses.get(
        "http://probe.test/ping",
        status=204,
    )
    results = run_http_probe(
        _env(probe={"path": "/ping", "expected_status": [200, 204]})
    )
    assert results[0].passed is True
    assert "status=204" in results[0].detail
    assert "200 or 204" in results[0].detail


# ---------------------------------------------------------------------------
# 3. conftest 集成：env-check 门禁整合 probe 结果
# ---------------------------------------------------------------------------


def test_env_check_gate_includes_probe_fields(monkeypatch):
    """_env_check_gate 把 deprecated / contract 字段写入 checks。"""
    # 同 pytest run 中其它 conftest.py (workbench/tests/conftest.py 等)
    # 可能抢先 import, 用 importlib + SourceFileLoader 按文件路径强加载
    # test-runner/core/conftest.py，并在共享readiness所有者替换探活。
    import importlib.machinery
    import importlib.util
    import sys as _sys
    from pathlib import Path as _Path
    from dev_workbench import CORE_ROOT
    _conftest_path = str(CORE_ROOT / "conftest.py")
    _mod_name = "_test_runner_core_conftest_probe"
    # 关键: 如果模块已在 sys.modules (其它测试先 import 了 workbench 的),
    # 强制清理再重 load, 避免缓存复用。
    _sys.modules.pop(_mod_name, None)
    _loader = importlib.machinery.SourceFileLoader(_mod_name, _conftest_path)
    _spec = importlib.util.spec_from_loader(_mod_name, _loader)
    conftest = importlib.util.module_from_spec(_spec)
    _sys.modules[_mod_name] = conftest
    _loader.exec_module(conftest)

    base_url = "http://probe.test"
    fake = [
        ProbeCheckResult(
            name="http.reachable",
            passed=True,
            detail="status=200",
            deprecated=False,
            contract={"method": "GET", "url": f"{base_url}/health", "timeout": 3, "expected_status": [200]},
            request={"method": "GET", "url": f"{base_url}/health", "timeout": 3, "expected_status": [200]},
        )
    ]
    monkeypatch.setattr("utils.readiness.run_http_probe", lambda env: fake)

    env = {"http": {"base_url": base_url}}
    gate = conftest._env_check_gate(env)

    base_check = next(c for c in gate["checks"] if c["name"] == "http.base_url")
    reachable = next(c for c in gate["checks"] if c["name"] == "http.reachable")
    assert base_check["passed"] is True
    assert reachable["passed"] is True
    assert reachable["deprecated"] is False
    assert reachable["contract"]["url"] == f"{base_url}/health"
