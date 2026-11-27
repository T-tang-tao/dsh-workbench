"""性能引擎配置：env YAML 的 ``perf`` 段与执行参数校验。"""

from __future__ import annotations

from dataclasses import dataclass
import os
from typing import Any


class PerfConfigError(ValueError):
    """性能配置非法。"""


@dataclass(frozen=True)
class PerfConfig:
    base_url: str
    headers: tuple[tuple[str, str], ...] = ()
    allow_prod: bool = False
    max_users: int = 500
    max_duration_s: int = 900

    def header_dict(self) -> dict[str, str]:
        return dict(self.headers)


def _as_bool(value: Any, field: str, default: bool) -> bool:
    if value is None:
        return default
    if type(value) is not bool:
        raise PerfConfigError(f"perf.{field} 必须是布尔值")
    return value


def _as_int(value: Any, field: str, default: int, *, minimum: int, maximum: int) -> int:
    if value is None:
        return default
    if type(value) is not int or not (minimum <= value <= maximum):
        raise PerfConfigError(f"perf.{field} 必须是 {minimum}–{maximum} 的整数")
    return value


def load_perf_config(env: dict[str, Any], env_name: str | None = None) -> PerfConfig:
    raw = (env or {}).get("perf") or {}
    if not isinstance(raw, dict):
        raise PerfConfigError("env.perf 必须是对象")
    http = (env or {}).get("http") or {}
    base_url = raw.get("base_url") or (http.get("base_url") if isinstance(http, dict) else "")
    if not isinstance(base_url, str) or not base_url.strip():
        raise PerfConfigError("缺少 perf.base_url，且 http.base_url 未配置")
    headers = raw.get("headers") or {}
    if not isinstance(headers, dict) or any(not isinstance(k, str) or not isinstance(v, str) for k, v in headers.items()):
        raise PerfConfigError("perf.headers 必须是字符串到字符串的对象")
    allow_prod = _as_bool(raw.get("allow_prod"), "allow_prod", False)
    if str(env_name or "").lower() == "prod" and not allow_prod:
        raise PerfConfigError("prod 环境默认禁止性能套件；确需执行时在 env.perf.allow_prod 显式设为 true")
    return PerfConfig(
        base_url=base_url.rstrip("/"),
        headers=tuple((str(k), str(v)) for k, v in headers.items()),
        allow_prod=allow_prod,
        max_users=_as_int(raw.get("max_users"), "max_users", 500, minimum=1, maximum=2000),
        max_duration_s=_as_int(raw.get("max_duration_s"), "max_duration_s", 900, minimum=1, maximum=3600),
    )


@dataclass(frozen=True)
class PerfParams:
    users: int
    spawn_rate: float
    duration_s: int


def _parse_duration(value: Any) -> int:
    if type(value) is int:
        seconds = value
    elif isinstance(value, str):
        text = value.strip().lower()
        if not text:
            raise PerfConfigError("duration 不能为空")
        unit = text[-1]
        number = text[:-1] if unit.isalpha() else text
        try:
            amount = int(number)
        except ValueError:
            raise PerfConfigError(f"duration 不是合法时长：{value!r}") from None
        if unit == "m":
            seconds = amount * 60
        elif unit == "s":
            seconds = amount
        elif unit.isalpha():
            raise PerfConfigError("duration 只支持秒数、Ns 或 Nm")
        else:
            seconds = amount
    else:
        raise PerfConfigError("duration 必须是整数秒或 30s/5m 字符串")
    if seconds <= 0:
        raise PerfConfigError("duration 必须为正数")
    return seconds


def validate_params(*, users: Any, spawn_rate: Any, duration: Any, config: PerfConfig) -> PerfParams:
    if type(users) is not int or not (1 <= users <= config.max_users):
        raise PerfConfigError(f"users 必须是 1–{config.max_users} 的整数")
    if type(spawn_rate) not in (int, float) or spawn_rate <= 0:
        raise PerfConfigError("spawn_rate 必须是大于 0 的数值")
    seconds = _parse_duration(duration)
    if seconds > config.max_duration_s:
        raise PerfConfigError(f"duration 不得超过 {config.max_duration_s} 秒")
    return PerfParams(users=users, spawn_rate=float(spawn_rate), duration_s=seconds)
