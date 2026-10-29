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
    return [{"id": "pytest", "name": "pytest", "available": importlib.util.find_spec("pytest") is not None,
             "suites": ["api", "workflow", "ui", "perf", "all"]}]
