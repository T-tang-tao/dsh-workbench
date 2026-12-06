"""Workbench 管理的 Python Runtime 健康检查。

只验证运行测试所需的基础依赖；可选数据库/性能驱动不参与就绪判定。
"""

from importlib import import_module, metadata
import platform
import sys

# 分发名 -> 导入名；与 runtime/requirements.txt 的基础依赖保持一致。
BASE_DEPENDENCIES = {
    "pytest": "pytest",
    "requests": "requests",
    "pyyaml": "yaml",
    "jsonschema": "jsonschema",
    "openpyxl": "openpyxl",
    "pytest-html": "pytest_html",
    "allure-pytest": "allure_pytest",
}


def health():
    dependencies = {}
    missing = []
    for distribution, module in BASE_DEPENDENCIES.items():
        try:
            import_module(module)
        except Exception as error:  # noqa: BLE001 - 记录缺失原因，不把导入异常当通过
            missing.append(f"{distribution}: {error}")
            continue
        try:
            dependencies[distribution] = metadata.version(distribution)
        except metadata.PackageNotFoundError:
            dependencies[distribution] = "unknown"
    return {
        "ok": not missing,
        "pythonVersion": platform.python_version(),
        "pythonExecutable": sys.executable,
        "implementation": platform.python_implementation(),
        "platform": platform.platform(),
        "dependencies": dependencies,
        "missing": missing,
    }
