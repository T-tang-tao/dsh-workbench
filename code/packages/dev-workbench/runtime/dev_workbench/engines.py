"""Engine Provider boundary; all formal execution stays on the pytest service."""
from __future__ import annotations

import importlib.util
from typing import Protocol


class EngineProvider(Protocol):
    def collect(self, spec): ...
    def run(self, args, config, argv): ...


class PytestProvider:
    def collect(self, spec):
        from dev_workbench.cli import collection
        return collection(spec)

    def run(self, args, config, argv):
        from dev_workbench.cli import execute
        return execute(args, config, argv)


def provider(context) -> EngineProvider:
    identity = (context.manifest.get("execution") or {}).get("engine", "pytest")
    if identity != "pytest":
        raise ValueError(f"Unsupported Engine Provider: {identity}")
    return PytestProvider()


def capabilities():
    """只返回 Remote 契约字段（EngineCapability）；安装提示走错误消息而非目录。"""
    from testrunner.availability import capabilities as engine_capabilities

    return [
        {"id": row["id"], "name": row["name"], "available": row["available"], "suites": list(row["suites"])}
        for row in engine_capabilities()
    ]


def ensure_suite(suite: str) -> None:
    """显式 perf 套件在驱动缺失时启动前失败；all 交给 fixture 逐例标记未验证。"""
    from testrunner.availability import missing_message, perf_status

    if suite == "perf":
        status = perf_status()
        if not status.available:
            raise ValueError(missing_message(status))
