"""性能引擎公共入口；重依赖 Locust 只在取 ``PerfUser`` 时导入。"""

from __future__ import annotations

from importlib import import_module

from .config import PerfConfig, PerfConfigError, PerfParams, load_perf_config, validate_params
from .runner import PerfError, PerfRunner
from .stats import PerfStats, assert_thresholds

_EXPORTS = {
    "PerfConfig": "config",
    "PerfConfigError": "config",
    "PerfParams": "config",
    "PerfError": "runner",
    "PerfRunner": "runner",
    "PerfStats": "stats",
    "PerfUser": "user",
    "assert_thresholds": "stats",
    "load_perf_config": "config",
    "validate_params": "config",
}

__all__ = sorted(_EXPORTS)


def __getattr__(name: str):
    module_name = _EXPORTS.get(name)
    if module_name is None:
        raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
    module = import_module(f"{__name__}.{module_name}")
    value = getattr(module, name)
    globals()[name] = value
    return value
