"""统一 HTTP 客户端封装。"""
from __future__ import annotations

import json
import re
import time
from typing import Any, Callable, Dict, Optional
from urllib.parse import urljoin, urlparse

try:
    import requests
except ImportError as e:  # pragma: no cover
    raise ImportError("请安装 requests：pip install requests") from e

from security.policy import PolicyViolation, enforce_action_policy, validate_url
import os
from security.redaction import redact
from utils.logger import log

# 哨兵对象，用于区分"未解码"与"成功解码为 None"。
# 不要用 None——None 是合法 JSON 解码结果（如 body 是字面量 "null"）。
_UNSET: Any = object()

# JSON 默认编码（RFC 8259 规定 UTF-8，UTF-8-sig 处理 BOM）。
# 不加入 utf-16：历史上极少数服务发 UTF-16 JSON，但 16-bit char-stream
# 也可能误中 GBK 字节（ASCII 子集 UTF-16 解码总会成功但产生 mojibake）。
# 因此 utf-16 不放在默认链，只在 chardet 显式探测到时才尝试。
_DEFAULT_JSON_ENCODINGS: tuple[str, ...] = ("utf-8", "utf-8-sig")
# 把这些声明视为"需要二次解码检查"——Spring/Tomcat 常见错误配置。
_CHARSET_DECLARED_FALLBACK: tuple[str, ...] = (
    "gbk",
    "gb2312",
    "gb18030",
    "iso-8859-1",
    "latin-1",
)
_CHARSET_RE = re.compile(r"charset\s*=\s*([\w\-]+)", re.IGNORECASE)


def _declared_charset(headers: Dict[str, str]) -> Optional[str]:
    """从 Content-Type 中提取声明的 charset。"""
    content_type = headers.get("Content-Type") or headers.get("content-type") or ""
    match = _CHARSET_RE.search(content_type)
    if not match:
        return None
    return match.group(1).strip().lower()


def _decode_json_body(content: bytes, declared_charset: Optional[str]) -> Any:
    """按 RFC 8259 + 防 mojibake 策略解码 JSON 响应。

    信任顺序：
      1. UTF-8 / UTF-8-sig（JSON 规范默认；BOM 兼容）
      2. 声明的 charset（若声明为 GBK/GB18030 等可疑编码，**只信任非"老旧
         中文/西文"声明**；因为 Spring/Tomcat 常见误声明 GBK 但实际发
         UTF-8 字节，按声明解码会产出 mojibake —— 那是 8-25 实战教训）
      3. chardet 探测（允许 utf-16 等其他编码此时介入）
      4. 声明的 fallback 编码（errors='replace' 兜底）

    抛 ValueError 表明完全无法解码（让上层决定如何处理空 {}）。
    """
    if not content:
        return {}

    # Step 1: RFC 8259 — JSON is UTF-8 (含 BOM)
    for enc in _DEFAULT_JSON_ENCODINGS:
        try:
            text = content.decode(enc)
        except UnicodeDecodeError:
            continue
        try:
            return json.loads(text)
        except json.JSONDecodeError:
            # 此编码下字节不是合法 JSON；继续试下一个编码。
            continue

    # Step 2: 声明 charset；只信任非"老旧中文/西文"声明
    if declared_charset and declared_charset not in _CHARSET_DECLARED_FALLBACK:
        try:
            text = content.decode(declared_charset)
            return json.loads(text)
        except (UnicodeDecodeError, LookupError, json.JSONDecodeError):
            pass

    # Step 3: chardet 探测（这里允许 utf-16 等其他编码介入）
    try:
        import chardet  # type: ignore

        detected = chardet.detect(content[:8192]) or {}
        guess = detected.get("encoding")
        if guess:
            try:
                return json.loads(content.decode(guess))
            except (UnicodeDecodeError, LookupError, json.JSONDecodeError):
                pass
    except ImportError:
        pass

    # Step 4: 声明已解析（即使在 fallback 列表里也试一次，errors=replace 兜底）
    if declared_charset:
        try:
            text = content.decode(declared_charset, errors="replace")
            return json.loads(text)
        except (LookupError, json.JSONDecodeError):
            pass

    raise ValueError(f"无法解码响应体({len(content)} bytes, declared={declared_charset})")


def _as_bool(value: Any, default: bool = False) -> bool:
    """严格布尔解析（#7 修复）。

    拒绝字符串 ``"false"`` / ``"true"`` 被误解为相反值。
    接受类型：
      - ``bool``：原样返回
      - ``int``：仅 ``0`` / ``1``，其他整数抛 ``ValueError``
      - ``str``：去前后空格 + lower 后必须命中 ``{"1","true","yes","on","0",
        "false","no","off"}``（空串走 default）；其他输入抛 ``ValueError``
      - ``None``：返回 ``default``

    之前 ``from_env`` 用 ``bool(http_cfg.get(...))`` 处理 YAML 配置，当 YAML
    反序列化把 ``false`` / ``true`` 解析成字符串 ``"false"`` / ``"true"`` 时，
    Python 的 ``bool("false")`` 返回 ``True``，导致
    ``allow_redirects=false`` 被错误地打开——这是 #7 的核心问题。
    """
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    if isinstance(value, int) and not isinstance(value, bool):
        if value in (0, 1):
            return bool(value)
        raise ValueError(f"布尔配置值无效: {value!r}（整数仅接受 0/1）")
    if isinstance(value, str):
        normalized = value.strip().lower()
        if normalized == "":
            return default
        if normalized in {"1", "true", "yes", "on"}:
            return True
        if normalized in {"0", "false", "no", "off"}:
            return False
        raise ValueError(f"布尔配置值无效: {value!r}")
    raise ValueError(f"布尔配置值无效: {value!r}")


class AuthProvider:
    def __init__(self, headers_provider: Callable[[], Dict[str, str]], can_refresh: bool = False, refresh: Callable[[], None] | None = None):
        self._provider = headers_provider
        self._can_refresh = can_refresh
        self._refresh = refresh

    def headers(self) -> Dict[str, str]:
        return self._provider()

    def can_refresh(self) -> bool:
        return self._can_refresh

    def refresh(self) -> None:
        if self._refresh:
            self._refresh()


class ResponseWrapper:
    def __init__(self, resp):
        self._resp = resp
        # 上一次 json() 调用是否遇到不可恢复的解码错误；保留历史以便调用方
        # 检查（#7 修复：decode 失败不再静默吞成 {}）。
        self._decode_error: Optional[str] = None
        # 上一次成功解码的 body，供 json_or_raise / 重复调用复用，避免
        # 重复跑编码探测链（chardet 探测有 IO 成本）。
        self._decoded_body: Any = _UNSET

    @property
    def status(self) -> int:
        return self._resp.status_code

    @property
    def raw(self):
        return self._resp

    @property
    def decode_error(self) -> Optional[str]:
        """上一次 ``json()`` 调用遇到的解码错误信息，``None`` 表示无错误。"""
        return self._decode_error

    def json(self) -> Any:
        """解码响应体为 JSON 对象。

        行为契约（#7 修复）：
          - 成功：返回解析后的对象并清空 ``decode_error``
          - 失败（无法解码或非 JSON）：保留向后兼容返回 ``{}``，但同时把
            错误信息写入 ``decode_error`` 属性供上层写入 result.json

        不抛 ValueError——这与现有契约测试 ``test_decode_unrecoverable_returns_error``
        等保持一致（``_decode_json_body`` 自身仍抛 ValueError，调用方需要
        严格语义时使用 ``json_or_raise()``）。
        """
        try:
            body = self._decode()
        except ValueError as exc:
            self._decode_error = str(exc)
            log.warning("响应解码失败：%s", redact(self._decode_error))
            return {}
        self._decode_error = None
        return body

    def json_or_raise(self) -> Any:
        """严格版：解码失败时抛 ``ValueError``，让调用方决定如何处理。

        适用于需要把解码错误视作用例失败（而不是空 ``{}``）的场景。
        """
        try:
            return self._decode()
        except ValueError as exc:
            self._decode_error = str(exc)
            raise

    def _decode(self) -> Any:
        if self._decoded_body is not _UNSET:
            return self._decoded_body
        body = _decode_json_body(
            self._resp.content, _declared_charset(self._resp.headers)
        )
        self._decoded_body = body
        return body

    def text(self) -> str:
        return self._resp.text

    def extract(self, expr: str) -> Any:
        from utils.jsonpath import get_path
        return get_path(self.json(), expr)


class HTTPClient:
    def __init__(
        self,
        base_url: str,
        timeout: float = 10.0,
        auth: Optional[AuthProvider] = None,
        default_headers: Optional[Dict[str, str]] = None,
        *,
        allowed_hosts: list[str] | None = None,
        allowed_schemes: list[str] | None = None,
        allowed_ports: list[int] | None = None,
        allow_cross_host: bool = False,
        allow_redirects: bool = False,
        session: Optional[requests.Session] = None,
        env_name: str | None = None,
    ):
        self.base_url = base_url.rstrip("/")
        self.env_name = env_name if env_name is not None else os.environ.get("TEST_ENV", "test")
        self.timeout = timeout
        self.auth = auth
        self.session = session or requests.Session()
        self.default_headers = default_headers or {}
        parsed = urlparse(self.base_url)
        self.allowed_hosts = allowed_hosts or ([parsed.hostname] if parsed.hostname else [])
        self.allowed_schemes = allowed_schemes or ([parsed.scheme] if parsed.scheme else [])
        default_port = 443 if parsed.scheme == "https" else 80
        self.allowed_ports = allowed_ports or [parsed.port or default_port]
        self.allow_cross_host = allow_cross_host
        self.allow_redirects = allow_redirects
        validate_url(
            self.base_url,
            base_url=self.base_url,
            allowed_hosts=self.allowed_hosts,
            allowed_schemes=self.allowed_schemes,
            allowed_ports=self.allowed_ports,
        )

    @classmethod
    def from_env(cls, env: dict, auth: Optional[AuthProvider] = None) -> "HTTPClient":
        http_cfg = env.get("http", {}) if isinstance(env, dict) else {}
        base = http_cfg.get("base_url") or env.get("base_url")
        if not base:
            raise ValueError("环境配置缺少 base_url（env.http.base_url 或 env.base_url）")
        allowed = http_cfg.get("allowed") or {}
        return cls(
            base,
            timeout=float(http_cfg.get("timeout", 10)),
            auth=auth,
            default_headers=http_cfg.get("headers"),
            allowed_hosts=allowed.get("hosts") or http_cfg.get("allowed_hosts"),
            allowed_schemes=allowed.get("schemes") or http_cfg.get("allowed_schemes"),
            allowed_ports=allowed.get("ports") or http_cfg.get("allowed_ports"),
            # #7 修复：用 _as_bool 严格解析，避免 YAML 把 false/true 反序列化成
            # 字符串 "false"/"true" 时被 Python bool() 误判（bool("false")=True）。
            allow_cross_host=_as_bool(http_cfg.get("allow_cross_host"), default=False),
            allow_redirects=_as_bool(http_cfg.get("allow_redirects"), default=False),
            session=auth.session if auth is not None and hasattr(auth, "session") else None,
        )

    def _build_headers(self) -> Dict[str, str]:
        headers = {"Content-Type": "application/json", "Accept": "application/json"}
        headers.update(self.default_headers)
        if self.auth:
            try:
                headers.update(self.auth.headers())
            except Exception as exc:
                log.warning("鉴权头获取失败：%s", redact(str(exc)))
        return headers

    def _url(self, path: str) -> str:
        parsed = urlparse(path)
        if parsed.scheme or parsed.netloc:
            validate_url(
                path,
                base_url=self.base_url,
                allowed_hosts=self.allowed_hosts,
                allowed_schemes=self.allowed_schemes,
                allowed_ports=self.allowed_ports,
            )
            return path
        url = urljoin(self.base_url + "/", path.lstrip("/"))
        validate_url(
            url,
            base_url=self.base_url,
            allowed_hosts=self.allowed_hosts,
            allowed_schemes=self.allowed_schemes,
            allowed_ports=self.allowed_ports,
        )
        return url

    def _validate_redirect(self, current_url: str, location: str) -> tuple[str, bool]:
        redirect_url = urljoin(current_url, location)
        parsed = urlparse(redirect_url)
        current_host = urlparse(current_url).hostname
        is_cross_host = parsed.hostname != current_host
        if is_cross_host and not self.allow_cross_host:
            raise PolicyViolation(f"redirect host 未获允许: {parsed.hostname}")
        validate_url(
            redirect_url,
            base_url=self.base_url,
            allowed_hosts=self.allowed_hosts,
            allowed_schemes=self.allowed_schemes,
            allowed_ports=self.allowed_ports,
        )
        return redirect_url, is_cross_host

    def _send(self, method: str, url: str, *, json: Any, params: Any, headers: Dict[str, str], request_kw: Dict[str, Any]):
        kw = dict(request_kw)
        kw["allow_redirects"] = False
        current_method = method.upper()
        current_url = url
        current_json = json
        current_params = params

        for _ in range(6):
            resp = self.session.request(
                current_method,
                current_url,
                json=current_json,
                params=current_params,
                headers=headers,
                timeout=self.timeout,
                **kw,
            )
            if not self.allow_redirects or resp.status_code not in {301, 302, 303, 307, 308}:
                return resp

            location = resp.headers.get("Location")
            if not location:
                return resp

            current_url, is_cross_host = self._validate_redirect(current_url, location)
            if is_cross_host:
                headers = {
                    key: value
                    for key, value in headers.items()
                    if key.lower() not in {"authorization", "proxy-authorization", "cookie"}
                }
            current_params = None
            if resp.status_code == 303 or (
                resp.status_code in {301, 302} and current_method not in {"GET", "HEAD"}
            ):
                current_method = "GET"
                current_json = None

        raise PolicyViolation("redirect 次数超过上限(5)")

    def request(self, method: str, path: str, json: Any = None, params: Any = None, headers: Optional[Dict[str, str]] = None, **kw) -> ResponseWrapper:
        enforce_action_policy(f"{method.upper()} {path}", self.env_name)
        url = self._url(path)
        request_headers = dict(headers or {})
        hdrs = self._build_headers()
        hdrs.update(request_headers)
        request_kw = dict(kw)
        request_kw.pop("allow_redirects", None)
        log.info("→ %s %s | params=%s body=%s", method.upper(), redact(url), redact(params), redact(json))
        started = time.perf_counter()
        try:
            resp = self._send(method, url, json=json, params=params, headers=hdrs, request_kw=request_kw)
        except Exception as exc:
            log.error("[请求失败] %s %s | elapsed=%.3fs | %s: %s", method.upper(), redact(url),
                      time.perf_counter() - started, type(exc).__name__, redact(str(exc)))
            raise
        log.info("← %s %s | status=%s elapsed=%.3fs", method.upper(), redact(url), resp.status_code,
                 time.perf_counter() - started)
        if resp.status_code == 401 and self.auth and self.auth.can_refresh():
            log.warning("收到 401，尝试刷新 token 后重试一次")
            self.auth.refresh()
            hdrs = self._build_headers()
            hdrs.update(request_headers)
            resp = self._send(method, url, json=json, params=params, headers=hdrs, request_kw=request_kw)
            log.info("← retry %s %s | status=%s", method.upper(), redact(url), resp.status_code)
        return ResponseWrapper(resp)

    def get(self, path, **kw):
        return self.request("GET", path, **kw)

    def post(self, path, json=None, **kw):
        return self.request("POST", path, json=json, **kw)

    def put(self, path, json=None, **kw):
        return self.request("PUT", path, json=json, **kw)

    def delete(self, path, **kw):
        return self.request("DELETE", path, **kw)

    def patch(self, path, json=None, **kw):
        return self.request("PATCH", path, json=json, **kw)

    def close(self):
        self.session.close()
