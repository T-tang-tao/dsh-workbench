"""测试引擎能力检测：只探测 Python 包是否存在，不启动浏览器或压测进程。"""

from __future__ import annotations

from dataclasses import asdict, dataclass
import importlib.util
import sys
from typing import Any


@dataclass(frozen=True)
class EngineStatus:
    id: str
    name: str
    available: bool
    suites: tuple[str, ...]
    install: str

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)


LOCUST_INSTALL = "python -m pip install locust"


def _has(module: str) -> bool:
    return importlib.util.find_spec(module) is not None


def pytest_status() -> EngineStatus:
    return EngineStatus("pytest", "pytest", _has("pytest"), ("api", "workflow", "all"), "")


def perf_status() -> EngineStatus:
    return EngineStatus("locust", "Locust 性能", _has("locust"), ("perf",), LOCUST_INSTALL)


def capabilities() -> list[dict[str, Any]]:
    """给 engines 命令与能力目录使用的稳定结构（不暴露浏览器二进制状态）。"""
    return [
        {"id": status.id, "name": status.name, "available": status.available,
         "suites": list(status.suites), "install": status.install,
         "executable": sys.executable}
        for status in (pytest_status(), perf_status())
    ]


def missing_message(status: EngineStatus) -> str:
    """统一的不可用提示；带当前解释器与可复制安装命令。"""
    detail = f"{status.name} 引擎不可用：当前解释器 {sys.executable} 未找到 {status.id} 包。"
    if status.install:
        detail += f" 安装：{status.install}"
    return detail

