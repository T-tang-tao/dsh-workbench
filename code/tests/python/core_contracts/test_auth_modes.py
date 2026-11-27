"""契约：登录 case 必须能用匿名客户端，避免 fixture 链隐式触发被测登录接口。

覆盖 #30 验收点：
  - 登录 case 显式 ``auth: anonymous`` 时不会触发 login POST（fixture 提前注入
    的 authenticated http client 不能碰）
  - 未登录 case 在 anonymous 模式下完全无 Authorization 头、无预登录副作用
  - 业务 case 仍可复用 session/token provider；recorder 把 auth_mode 写入
    result.json 让 Agent 看见每次跑是哪个模式
"""
from __future__ import annotations

import json
from typing import Any, Dict, List, Optional, Tuple

import pytest
import requests
import responses

from testrunner.api.auth import build_auth_provider
from utils.executor import execute_case
from testrunner.api.http_client import HTTPClient
from utils.result_builder import CaseRecorder, RunResult


def _register(method: str, url: str, *, payload: Any = None, status: int = 200,
             headers: Optional[Dict[str, str]] = None) -> None:
    """注册 responses mock 一条响应。"""
    body = b"" if payload is None else json.dumps(payload).encode("utf-8")
    responses.add(
        method=method,
        url=url,
        body=body,
        status=status,
        headers=headers or {},
        content_type="application/json",
        match_querystring=False,
    )


def _recorder_stub(case_id: str = "CASE") -> Any:
    """最小 CaseRecorder，不依赖 result.json 落盘，便于在 unit test 里断言 auth_mode 写入。"""
    rec = CaseRecorder(case_id, case_id)
    rec.set_auth_mode("authenticated")
    return rec


class _WrappedResponse:
    def __init__(self, body: Dict[str, Any], status: int = 200):
        self._body = body
        self.status = status
        self.headers: Dict[str, str] = {}
        self.raw = type("Raw", (), {"headers": {}})()

    def json(self) -> Dict[str, Any]:
        return self._body


# ---------------------------------------------------------------------------
# 1. 登录 case 显式 anonymous — 不触发 login URL
# ---------------------------------------------------------------------------

@responses.activate
def test_login_case_with_anonymous_client_does_not_trigger_login_url():
    """被测接口 == login URL；anonymous 客户端必须不发预登录。"""
    login_url = "https://example.test/api/login"
    _register("POST", login_url, payload={"token": "tok-from-login"})

    session = requests.Session()
    # 注意：authenticated http fixture 仍会注册到 responses，注册一个 login 用于回放。
    # 如果 case_runner 误用 authenticated client,它会先触发 POST login（pre-flight）。
    auth = build_auth_provider(session, login_url)
    auth_http = HTTPClient("https://example.test", session=session, auth=auth)
    # anonymous client 用同一 base_url 但 auth=None,session 独立,绝不调 login
    anon_session = requests.Session()
    anon_http = HTTPClient("https://example.test", session=anon_session, auth=None)
    anon_http.base_url = "https://example.test/api"  # 登录 case 的 step 通常是 POST /login

    # 重新注册登录路径到 api 前缀,模拟真实 case：POST /api/login
    responses.reset()
    _register("POST", "https://example.test/api/login", payload={"token": "tok-from-login"})

    rec = _recorder_stub("CASE_LOGIN")
    case = {
        "case_id": "CASE_LOGIN",
        "auth": "anonymous",
        "steps": [
            {"step_id": 1, "action": "POST /login", "request_data": {"_json": {"username": "u", "password": "p"}}},
        ],
        "expected": [{"layer": "L1", "expr": "http_status", "op": "eq", "value": 200}],
    }
    result = execute_case(
        case,
        http=anon_http,
        recorder=rec,
    )

    assert result["status"] == "success", result
    assert result["auth_mode"] == "anonymous"
    assert rec.auth_mode == "anonymous"
    # 关键断言：本 case 跑出来的 POST 调用只 1 次（就是被测的那次），不能有 pre-flight login
    assert len(responses.calls) == 1, [c.request.url for c in responses.calls]
    assert responses.calls[0].request.url == "https://example.test/api/login"
    # 并且这次请求不带 Authorization 头
    assert "Authorization" not in responses.calls[0].request.headers


# ---------------------------------------------------------------------------
# 2. anonymous client 隔离 — 跑一个 anonymous case 不会让 authenticated client 跑后续请求时受影响
# ---------------------------------------------------------------------------

@responses.activate
def test_anonymous_client_does_not_share_session_cookies_or_auth_with_authenticated():
    """anonymous 客户端与 session-authenticated 客户端各自保持独立；anonymous 发出的请求不带 Authorization。"""
    login_url = "https://example.test/login"
    _register("POST", login_url, payload={"token": "auth-tok"})
    _register("GET", "https://example.test/me", payload={"name": "alice"})

    # 构造一个会先 login 再 me 的 authenticated 流程,验 anonymous 客户端无副作用
    auth_session = requests.Session()
    auth = build_auth_provider(auth_session, login_url)
    auth_client = HTTPClient("https://example.test", session=auth_session, auth=auth)

    anon_session = requests.Session()
    anon_client = HTTPClient("https://example.test", session=anon_session, auth=None)

    rec = _recorder_stub("CASE_ANON")
    case = {
        "case_id": "CASE_ANON",
        "auth": "anonymous",
        "steps": [
            {"step_id": 1, "action": "GET /me"},
        ],
        "expected": [{"layer": "L1", "expr": "http_status", "op": "eq", "value": 200}],
    }
    result = execute_case(case, http=anon_client, recorder=rec)

    # anonymous 跑出的 GET /me 没有触发任何 login
    methods_urls = [(c.request.method, c.request.url) for c in responses.calls]
    assert methods_urls == [("GET", "https://example.test/me")], methods_urls
    assert "Authorization" not in responses.calls[0].request.headers
    assert result["auth_mode"] == "anonymous"
    assert rec.auth_mode == "anonymous"

    # 此时 authenticated client 仍是干净的——后续用它跑业务请求会触发 login
    auth_client.get("/me")
    methods_urls_after = [(c.request.method, c.request.url) for c in responses.calls]
    assert methods_urls_after == [
        ("GET", "https://example.test/me"),  # 之前 anonymous 那条
        ("POST", "https://example.test/login"),  # auth_client 用了 login
        ("GET", "https://example.test/me"),
    ], methods_urls_after


# ---------------------------------------------------------------------------
# 3. authenticated 业务 case — 仍走原路径,header 带 token,auth_mode 写 'authenticated'
# ---------------------------------------------------------------------------

@responses.activate
def test_business_case_with_authenticated_client_carries_token_header():
    """业务 case 默认走 authenticated,跑出来请求带 Authorization。"""
    login_url = "https://example.test/login"
    _register("POST", login_url, payload={"token": "biz-tok"})
    _register("GET", "https://example.test/api/orders", payload={"orders": []})

    session = requests.Session()
    auth = build_auth_provider(session, login_url)
    client = HTTPClient("https://example.test", session=session, auth=auth)

    rec = _recorder_stub("CASE_BIZ")
    case = {
        "case_id": "CASE_BIZ",
        # 不写 auth 字段：默认就是 authenticated
        "steps": [
            {"step_id": 1, "action": "GET /api/orders"},
        ],
        "expected": [{"layer": "L1", "expr": "http_status", "op": "eq", "value": 200}],
    }
    result = execute_case(case, http=client, recorder=rec)

    assert result["status"] == "success", result
    assert result["auth_mode"] == "authenticated"
    assert rec.auth_mode == "authenticated"
    methods_urls = [(c.request.method, c.request.url) for c in responses.calls]
    assert methods_urls == [
        ("POST", "https://example.test/login"),
        ("GET", "https://example.test/api/orders"),
    ], methods_urls
    assert responses.calls[1].request.headers["Authorization"] == "Bearer biz-tok"


# ---------------------------------------------------------------------------
# 4. 显式 authenticated 也写 recorder（与不写 auth 字段等价）
# ---------------------------------------------------------------------------

@responses.activate
def test_explicit_authenticated_value_is_equivalent_to_default():
    """case 写 ``auth: authenticated`` 与不写行为一致。"""
    login_url = "https://example.test/login"
    _register("POST", login_url, payload={"token": "explicit-tok"})
    _register("GET", "https://example.test/api/orders", payload={"ok": True})

    session = requests.Session()
    auth = build_auth_provider(session, login_url)
    client = HTTPClient("https://example.test", session=session, auth=auth)

    rec = _recorder_stub("CASE_EXPLICIT")
    case = {
        "case_id": "CASE_EXPLICIT",
        "auth": "authenticated",
        "steps": [{"step_id": 1, "action": "GET /api/orders"}],
        "expected": [{"layer": "L1", "expr": "http_status", "op": "eq", "value": 200}],
    }
    result = execute_case(case, http=client, recorder=rec)

    assert result["status"] == "success"
    assert result["auth_mode"] == "authenticated"
    assert rec.auth_mode == "authenticated"
    assert len(responses.calls) == 2


# ---------------------------------------------------------------------------
# 5. schema 校验 — 非法 auth 取值必须 FAIL
# ---------------------------------------------------------------------------

def test_case_schema_rejects_invalid_auth_mode():
    """``auth`` 字段仅接受 enumerated 值;其他值在 validate_case 抛 CaseValidationError。"""
    from utils.case_schema import CaseValidationError, validate_case

    with pytest.raises(CaseValidationError):
        validate_case({"case_id": "x", "auth": "explicit-anonymous"})

    with pytest.raises(CaseValidationError):
        validate_case({"case_id": "y", "auth": True})

    # 缺省与合法值都不抛
    validate_case({"case_id": "z", "steps": []})
    validate_case({"case_id": "w", "auth": "anonymous", "steps": []})
    validate_case({"case_id": "v", "auth": "authenticated", "steps": []})


# ---------------------------------------------------------------------------
# 6. resolve_auth_mode 兜底 — 业务层调用解析时,非法值降级为 authenticated
# ---------------------------------------------------------------------------

def test_resolve_auth_mode_falls_back_to_authenticated_for_garbage():
    """executor 不因 auth 字段错误整 case 报废；fallback = authenticated。"""
    from utils.case_schema import resolve_auth_mode

    assert resolve_auth_mode({}) == "authenticated"
    assert resolve_auth_mode({"auth": "anonymous"}) == "anonymous"
    assert resolve_auth_mode({"auth": "authenticated"}) == "authenticated"
    assert resolve_auth_mode({"auth": True}) == "authenticated"
    assert resolve_auth_mode({"auth": None}) == "authenticated"


# ---------------------------------------------------------------------------
# 7. anonymous client 必须 case 级隔离 — A 收到 Set-Cookie 不影响 B
# ---------------------------------------------------------------------------

@responses.activate
def test_anonymous_clients_are_isolated_between_cases():
    """两次构造 anonymous client(A → 收 Set-Cookie,B → 必须无 cookie)。

    守护 #30 review 阻塞 2:``http_anonymous`` 必须是 function scope,
    HTTPClient.from_env(env, auth=None) 在 auth=None 路径上必须 ``requests.Session()``
    新构造一个 session(不复用)。如果某次重构把 fixture scope 改回 session,
    或者 ``from_env`` 在 auth=None 时复用 auth.session,A 的 Set-Cookie 会
    泄露到 B 的"未登录访问"用例,产生顺序依赖。本测试用 responses mock 真实
    服务端的 Set-Cookie 行为,验证 session cookie jar 隔离。
    """
    import requests as _requests

    base_url = "https://example.test"
    login_url = f"{base_url}/api/login"
    # 模拟"被测接口"返回 Set-Cookie
    _register(
        "POST",
        login_url,
        payload={"token": "tok"},
        headers={"Set-Cookie": "JSESSIONID=ABC123; Path=/; HttpOnly"},
    )

    # 第一次构造匿名 client（模拟 case A）
    env = {"http": {"base_url": base_url, "allow_redirects": False}}
    client_a = HTTPClient.from_env(env, auth=None)
    resp_a = client_a.post("/api/login", json={"username": "u", "password": "p"})
    assert resp_a.status == 200
    assert client_a.session.cookies.get("JSESSIONID") == "ABC123"

    # 第二次构造匿名 client（模拟 case B）—— 关键断言：独立 session,无 cookie
    client_b = HTTPClient.from_env(env, auth=None)
    assert client_b.session is not client_a.session, (
        "HTTPClient.from_env(env, auth=None) 必须每次 new requests.Session(),"
        " 不复用上次 client 的 session,否则 case 间 cookie 互相污染"
    )
    assert client_b.session.cookies.get("JSESSIONID") is None, (
        "case B 拿到的是新 session,不应该看到 case A 的 JSESSIONID"
    )

    # teardown 行为：close() 不抛异常
    client_a.close()
    client_b.close()

    # 反向验证：即使 env 上一次残留了 session 对象,新构造也不能复用
    env_with_leaked_session = {
        "http": {"base_url": base_url, "allow_redirects": False},
        "_leaked_session": client_a.session,
    }
    client_c = HTTPClient.from_env(env_with_leaked_session, auth=None)
    # auth=None 路径不读 env._leaked_session,所以 client_c 仍然是新 session
    assert client_c.session is not client_a.session
    client_c.close()

    # 残留 cookie 断言：case A 的 session 在 close 后仍持有 cookie(已存盘),
    # 但 case B/C 的新 session 看不到它——证明隔离生效
    _ = _requests  # 显式依赖,避免 lint 误删


# ---------------------------------------------------------------------------
# 契约：认证头前缀只由环境配置决定，不按头名在代码里猜。
#
# 实测缺陷：env 写 ``header: X-DSH-Token`` + ``token: <静态 token>`` 时，旧实现
# 无条件拼 ``Bearer ``，实发 ``X-DSH-Token: Bearer <token>``，服务端一律 401。
# ---------------------------------------------------------------------------


def test_custom_header_sends_token_without_bearer_prefix():
    from testrunner.api.auth import build_auth_from_env

    env = {"auth": {"header": "X-DSH-Token", "token": "abc123"}}
    provider = build_auth_from_env(env, session=requests.Session())
    assert provider.headers() == {"X-DSH-Token": "abc123"}


def test_authorization_header_keeps_bearer_prefix():
    from testrunner.api.auth import build_auth_from_env

    env = {"auth": {"header": "Authorization", "token": "abc123"}}
    provider = build_auth_from_env(env, session=requests.Session())
    assert provider.headers() == {"Authorization": "Bearer abc123"}


def test_authorization_header_matches_case_insensitively():
    from testrunner.api.auth import build_auth_from_env

    env = {"auth": {"header": "authorization", "token": "abc123"}}
    provider = build_auth_from_env(env, session=requests.Session())
    assert provider.headers() == {"authorization": "Bearer abc123"}


def test_explicit_token_prefix_overrides_default():
    from testrunner.api.auth import build_auth_from_env

    env = {"auth": {"header": "Token", "token": "abc123", "token_prefix": "Token "}}
    provider = build_auth_from_env(env, session=requests.Session())
    assert provider.headers() == {"Token": "Token abc123"}

    # 显式写空前缀表示「原样发送」，即使头名是 Authorization。
    env = {"auth": {"header": "Authorization", "token": "abc123", "token_prefix": ""}}
    provider = build_auth_from_env(env, session=requests.Session())
    assert provider.headers() == {"Authorization": "abc123"}


def test_numeric_token_is_sent_as_string_instead_of_dropped():
    """YAML 会把 40 位纯数字 token 解析成 int；配置了就必须发出去。"""
    from testrunner.api.auth import build_auth_from_env

    env = {"auth": {"header": "X-DSH-Token", "token": 0}}
    provider = build_auth_from_env(env, session=requests.Session())
    assert provider.headers() == {"X-DSH-Token": "0"}

    env = {"auth": {"header": "X-DSH-Token", "token": 123456}}
    provider = build_auth_from_env(env, session=requests.Session())
    assert provider.headers() == {"X-DSH-Token": "123456"}


def test_unconfigured_token_sends_no_auth_header():
    from testrunner.api.auth import build_auth_from_env

    provider = build_auth_from_env({"auth": {"header": "X-DSH-Token"}}, session=requests.Session())
    assert provider.headers() == {}

