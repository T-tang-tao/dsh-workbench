"""Auth provider 工厂：从 env 配置或直接参数构造 AuthProvider。

抽出来的目的是让 conftest.py 的 auth fixture 与 contract test 共享同一实现，
避免"测试复刻产品代码"导致产品代码回归但测试仍通过的失真。

公共入口：
  - ``build_auth_provider(session, login_url, ...)``：底层工厂
  - ``build_auth_from_env(env, session=None)``：从 env 字典构造（与 conftest.py
    原 auth fixture 行为一致）

行为约定：
  - 首次调用 ``headers()`` 时若无 token 且配置了 login_url，POST 登录
  - 登录响应 JSON 按 token > sign > data.token > data.sign 顺序解析
  - 解析失败 / 无 token 时 ``headers()`` 返回空 dict
  - ``refresh()`` 清空缓存，下一次 ``headers()`` 重新登录
  - 设置 ``AuthProvider.session`` 便于 ``HTTPClient.from_env`` 复用
  - 登录响应解码走 ``testrunner.api.http_client._decode_json_body`` 的编码防御，不绕过
    mojibake 防护（#7 范围）
"""
from __future__ import annotations

from typing import Any, Dict, Optional

try:
    import requests
except ImportError as e:  # pragma: no cover
    raise ImportError("请安装 requests：pip install requests") from e

from .http_client import AuthProvider, _decode_json_body, _declared_charset


_TOKEN_BODY_PATHS: tuple[tuple[str, ...], ...] = (
    ("token",),
    ("sign",),
    ("data", "token"),
    ("data", "sign"),
)


def _extract_token(body: Any) -> Optional[str]:
    """按优先级从登录响应 JSON 体中解析 token。

    优先级：top-level token > top-level sign > data.token > data.sign。
    """
    if not isinstance(body, dict):
        return None
    for path in _TOKEN_BODY_PATHS:
        cur: Any = body
        for key in path:
            if not isinstance(cur, dict):
                cur = None
                break
            cur = cur.get(key)
        if isinstance(cur, str) and cur:
            return cur
    return None


def build_auth_provider(
    session,
    login_url: str,
    *,
    header_name: str = "Authorization",
    token_prefix: str = "Bearer ",
    pre_cached_token: Optional[str] = None,
    login_data: Optional[Dict[str, Any]] = None,
    login_timeout: float = 10.0,
    can_refresh: bool = True,
) -> AuthProvider:
    """构造一个 AuthProvider。

    首次调用 ``headers()`` 时若 cache 为空且 ``login_url`` 非空，则 ``POST``
    登录并缓存返回的 token。后续 ``headers()`` 直接返回缓存，除非 ``refresh()``
    被调用。
    """
    cached_token: list[Optional[str]] = [pre_cached_token]

    def provider() -> Dict[str, str]:
        if cached_token[0] is None and login_url:
            r = session.post(
                login_url,
                json=login_data or {},
                timeout=login_timeout,
            )
            try:
                body = _decode_json_body(r.content, _declared_charset(r.headers))
            except ValueError:
                body = {}
            cached_token[0] = _extract_token(body)
        if cached_token[0] is not None and str(cached_token[0]) != "":
            return {header_name: token_prefix + str(cached_token[0])}
        return {}

    def refresh() -> None:
        cached_token[0] = None

    provider_obj = AuthProvider(provider, can_refresh=can_refresh, refresh=refresh)
    provider_obj.session = session
    return provider_obj


def build_auth_from_env(env: Dict[str, Any], session=None) -> AuthProvider:
    """从 env dict 构造 auth provider。

    与 conftest.py:111-155 原 ``auth`` fixture 行为一致：
      - ``env.auth.token`` 存在时跳过登录
      - ``env.auth.login.url`` 存在时按登录换取
      - ``env.auth.header`` 默认 ``Authorization``
      - ``env.auth.token_prefix`` 显式指定值前缀；未指定时仅
        ``Authorization`` 缺省 ``Bearer ``，自定义头不加前缀
    """
    auth_cfg = env.get("auth") or {}
    if session is None:
        session = requests.Session()
    login_cfg = auth_cfg.get("login") or {}
    login_url = login_cfg.get("url", "") if login_cfg else ""
    header_name = str(auth_cfg.get("header", "Authorization"))
    if "token_prefix" in auth_cfg:
        token_prefix = str(auth_cfg.get("token_prefix") or "")
    else:
        # 只有标准 Authorization 头才走 Bearer；自定义头（如 X-DSH-Token）
        # 原样发送 token，避免拼出 "Bearer xxx" 造成认证失败。
        token_prefix = "Bearer " if header_name.strip().lower() == "authorization" else ""
    # token 只要有值就算已配置：YAML 会把纯数字 token 解析成 int（如 0），
    # 真值判断会把它当成"没配 token"而静默不发认证头。
    raw_token = auth_cfg.get("token")
    pre_cached_token = None if raw_token is None else str(raw_token)
    return build_auth_provider(
        session,
        login_url,
        header_name=header_name,
        token_prefix=token_prefix,
        pre_cached_token=pre_cached_token,
        login_data=login_cfg.get("data"),
        can_refresh=bool(login_cfg),
    )