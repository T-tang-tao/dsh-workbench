"""性能统计与阈值断言。"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any


@dataclass(frozen=True)
class PerfStats:
    requests: int
    failures: int
    error_rate: float
    rps: float
    avg_ms: float
    median_ms: float
    min_ms: float
    max_ms: float
    p95_ms: float
    p99_ms: float
    duration_s: int

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


_THRESHOLDS = {
    "p95_ms": "p95_ms",
    "p99_ms": "p99_ms",
    "avg_ms": "avg_ms",
    "error_rate": "error_rate",
    "min_rps": "rps",
}


def _number(value: Any, key: str) -> float:
    if type(value) not in (int, float) or value < 0:
        raise ValueError(f"阈值 {key} 必须是非负数值")
    return float(value)


def assert_thresholds(stats: PerfStats, expectations: dict[str, Any]) -> None:
    """按用例 expectations 断言；未知键与缺失值都直接报错，不给默认通过。"""
    if not isinstance(expectations, dict) or not expectations:
        raise ValueError("性能用例必须提供非空 expectations 阈值")
    unknown = sorted(set(expectations) - set(_THRESHOLDS))
    if unknown:
        raise ValueError(f"不支持的性能阈值：{', '.join(unknown)}（支持 {', '.join(sorted(_THRESHOLDS))}）")
    failures: list[str] = []
    for key, expected in expectations.items():
        limit = _number(expected, key)
        actual = float(getattr(stats, _THRESHOLDS[key]))
        if key == "error_rate":
            if actual > limit:
                failures.append(f"error_rate actual={actual:.4f} expected<={limit:.4f}")
        elif key == "min_rps":
            if actual < limit:
                failures.append(f"rps actual={actual:.2f} expected>={limit:.2f}")
        elif actual > limit:
            failures.append(f"{key} actual={actual:.2f} expected<={limit:.2f}")
    if failures:
        raise AssertionError("性能阈值未通过：" + "；".join(failures))
