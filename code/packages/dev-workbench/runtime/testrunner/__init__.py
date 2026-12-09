"""testrunner：开发工作台的测试引擎。

- ``testrunner.api``：HTTP、数据库、SSH、鉴权与断言能力。
- ``testrunner.perf``：Locust 性能驱动（可选依赖）。
- ``testrunner.fixtures``：供托管 pytest 运行注册的 fixture 插件。

重依赖只在真正使用对应能力时导入；仅执行 API 测试的环境不需要
安装 Locust。
"""

from __future__ import annotations

__version__ = "0.1.5"

__all__ = ["api", "perf", "availability", "capabilities"]


def __getattr__(name: str):
    if name in {"api", "perf"}:
        from importlib import import_module

        module = import_module(f"{__name__}.{name}")
        globals()[name] = module
        return module
    if name == "availability":
        from importlib import import_module

        module = import_module(f"{__name__}.availability")
        globals()[name] = module
        return module
    if name == "capabilities":
        from .availability import capabilities

        return capabilities
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
