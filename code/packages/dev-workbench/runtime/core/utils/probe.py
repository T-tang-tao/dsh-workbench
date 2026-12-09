"""环境探活契约：让 ``env-check`` 不再依赖硬编码 ``/health``。

来源：issue #29。
- 环境文件声明 ``http.probe``（path / method / expected_status）。
- ``run_http_probe`` 按契约构造一次只读请求并核对状态码；
  契约字段缺失 → 明确 FAIL；契约整段缺失 → WARN fallback（兼容期，标记 deprecated）。
- ``Probe`` dataclass 让 contract 测试与 fixture 共用同一解析逻辑，避免实现漂移。

不引入新外部依赖：只用 ``requests``，对齐 conftest.py 既有调用方式。
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

try:
    import requests
except ImportError as e:  # pragma: no cover
    raise ImportError("请安装 requests：pip install requests") from e


# 兼容 fallback：契约整段缺失时使用，未来版本移除。
# expected_status 一律序列化为 tuple，让 ``Probe`` 实例之间可比较。
DEFAULT_PROBE = {
    "path": "/health",
    "method": "GET",
    "expected_status": (200,),
    "timeout": 3,
    "allow_redirects": False,
}


class ProbeConfigError(ValueError):
    """显式契约字段缺失或非法（例如缺 path / expected_status）。"""


@dataclass(frozen=True)
class Probe:
    """解析后的探活契约：每字段都是有效值，不存在 ``None``。"""

    path: str
    method: str
    expected_status: tuple
    timeout: float
    allow_redirects: bool

    def matches(self, status_code: int) -> bool:
        return status_code in self.expected_status


@dataclass
class ProbeCheckResult:
    """单次探活结果，供 ``env-check.json`` 聚合。"""

    name: str
    passed: bool
    detail: str
    deprecated: bool = False
    contract: Optional[Dict[str, Any]] = None
    request: Optional[Dict[str, Any]] = None


@dataclass
class UrlProbeResult:
    """单次只读 URL 探活结果，供 HTTP 检查项与环境门禁共用。"""

    passed: bool
    detail: str
    category: str
    request: Optional[Dict[str, Any]] = None
    response: Optional[Dict[str, Any]] = None


def _coerce_expected_status(value: Any) -> tuple:
    """统一转成 ``tuple[int, ...]``：``Probe`` 字段对不同输入保持可比。"""
    if isinstance(value, (list, tuple)):
        return tuple(_coerce_one_status(v) for v in value)
    return (_coerce_one_status(value),)


def _coerce_one_status(value: Any) -> int:
    if isinstance(value, bool):
        # bool 是 int 子类，必须先拒绝，避免 True==1 误判
        raise ProbeConfigError(f"probe.expected_status 不接受 bool: {value!r}")
    if isinstance(value, int):
        if not 100 <= value <= 599:
            raise ProbeConfigError(f"probe.expected_status 越界: {value}")
        return value
    if isinstance(value, str):
        s = value.strip()
        if not s.isdigit():
            raise ProbeConfigError(f"probe.expected_status 不是合法整数: {value!r}")
        n = int(s)
        if not 100 <= n <= 599:
            raise ProbeConfigError(f"probe.expected_status 越界: {value!r}")
        return n
    raise ProbeConfigError(f"probe.expected_status 类型非法: {type(value).__name__}")


def resolve_probe_spec(env: Dict[str, Any]) -> tuple[Optional[Probe], bool]:
    """从环境配置中解析探活契约。

    返回 ``(probe, used_fallback)``：
    - ``probe=None`` 表示 ``http.base_url`` 也缺失，跳过探活；
    - ``used_fallback=True`` 表示契约整段缺失，使用了 deprecated 默认值。
    """
    http = env.get("http") or {}
    if not http.get("base_url"):
        return None, False

    raw = http.get("probe")
    if raw is None:
        # 整段缺失 → 兼容 fallback（标记 deprecated）
        return Probe(**DEFAULT_PROBE), True

    if not isinstance(raw, dict):
        raise ProbeConfigError("http.probe 必须是对象")

    if "path" not in raw or raw["path"] in (None, ""):
        raise ProbeConfigError("probe.path 缺失")
    path = str(raw["path"])
    if not path.startswith("/"):
        raise ProbeConfigError("probe.path 必须以 / 开头")

    method = str(raw.get("method", "GET")).upper()
    if method not in {"GET", "HEAD"}:
        raise ProbeConfigError(
            f"probe.method 必须是 GET 或 HEAD（探活不允写）：{method}"
        )

    if "expected_status" not in raw:
        raise ProbeConfigError("probe.expected_status 缺失")
    expected = _coerce_expected_status(raw["expected_status"])

    timeout_raw = raw.get("timeout", DEFAULT_PROBE["timeout"])
    try:
        timeout = float(timeout_raw)
    except (TypeError, ValueError) as e:
        raise ProbeConfigError(f"probe.timeout 类型非法: {timeout_raw!r}") from e
    if timeout <= 0:
        raise ProbeConfigError("probe.timeout 必须 > 0")

    return Probe(
        path=path,
        method=method,
        expected_status=expected,
        timeout=timeout,
        allow_redirects=bool(raw.get("allow_redirects", DEFAULT_PROBE["allow_redirects"])),
    ), False


def probe_url(url: str, *, method: str = "GET", expected_status: Any = (200,),
              timeout: float = 5, allow_redirects: bool = False) -> UrlProbeResult:
    """单次只读 URL 探活；HTTP 检查项与 ``env-check`` 共用同一实现。

    只接受 GET/HEAD；异常归入 ``timeout`` / ``unreachable``，状态码不匹配归入
    ``auth_failed`` / ``status_mismatch``。证据只保留请求摘要与状态码，不含正文。
    """
    normalized_method = str(method).upper()
    if normalized_method not in {"GET", "HEAD"}:
        raise ProbeConfigError(f"探活方法必须是 GET 或 HEAD（探活不允写）：{normalized_method}")
    expected = _coerce_expected_status(expected_status)
    try:
        timeout_value = float(timeout)
    except (TypeError, ValueError) as e:
        raise ProbeConfigError(f"探活超时类型非法: {timeout!r}") from e
    if timeout_value <= 0:
        raise ProbeConfigError("探活超时必须 > 0")

    request_meta = {
        "method": normalized_method,
        "url": url,
        "timeout": timeout_value,
        "expected_status": list(expected),
    }
    expected_str = " or ".join(str(s) for s in expected)
    try:
        resp = requests.request(
            normalized_method,
            url,
            timeout=timeout_value,
            allow_redirects=bool(allow_redirects),
        )
    except Exception as e:
        timed_out = isinstance(e, requests.exceptions.Timeout) or "timeout" in type(e).__name__.lower()
        return UrlProbeResult(
            passed=False,
            detail=f"{type(e).__name__}: {str(e)[:120]}",
            category="timeout" if timed_out else "unreachable",
            request=request_meta,
        )

    detail = f"status={resp.status_code} (expected {expected_str})"
    if resp.status_code in expected:
        return UrlProbeResult(passed=True, detail=detail, category="",
                              request=request_meta, response={"status": resp.status_code})
    return UrlProbeResult(
        passed=False,
        detail=detail,
        category="auth_failed" if resp.status_code in {401, 403} else "status_mismatch",
        request=request_meta,
        response={"status": resp.status_code},
    )


def run_http_probe(env: Dict[str, Any]) -> List[ProbeCheckResult]:
    """按 env 契约执行一次探活，返回该检查项的列表（0 或 1 项）。

    行为矩阵见 ``.scratch/29-plan.md`` 第 3 节。
    """
    base = (env.get("http") or {}).get("base_url")
    if not base:
        return [
            ProbeCheckResult(
                name="http.base_url",
                passed=False,
                detail="缺失 http.base_url",
            )
        ]

    try:
        probe, used_fallback = resolve_probe_spec(env)
    except ProbeConfigError as e:
        return [
            ProbeCheckResult(
                name="http.probe.contract",
                passed=False,
                detail=f"探活契约非法：{e}",
            )
        ]

    # 不应到这里还为 None（base_url 已存在 → resolve 至少返回 fallback）
    assert probe is not None  # noqa: S101 — 已被 resolve_probe_spec 守住

    url = base.rstrip("/") + probe.path
    request_meta = {
        "method": probe.method,
        "url": url,
        "timeout": probe.timeout,
        "expected_status": list(probe.expected_status),
    }
    result = probe_url(
        url,
        method=probe.method,
        expected_status=probe.expected_status,
        timeout=probe.timeout,
        allow_redirects=probe.allow_redirects,
    )
    detail = result.detail
    if result.passed and used_fallback:
        detail += "（使用 /health 兼容 fallback，请尽快在 env 中显式声明 probe）"
    return [
        ProbeCheckResult(
            name="http.reachable",
            passed=result.passed,
            detail=detail,
            deprecated=used_fallback,
            contract=request_meta,
            request=request_meta,
        )
    ]
