"""测试引擎的接口能力公共入口：HTTP、数据库、SSH、鉴权与断言。

实现模块直接位于本包下；``__init__`` 只做惰性导出，避免在导入
``testrunner.api`` 时把 requests/数据库驱动/SSH 等可选依赖一次性拉起。
"""

from __future__ import annotations

from importlib import import_module

_EXPORTS = {
    "HTTPClient": "http_client",
    "AuthProvider": "http_client",
    "ResponseWrapper": "http_client",
    "DBClient": "db_client",
    "seed_sqlite": "db_client",
    "SSHClient": "ssh_client",
    "build_auth_from_env": "auth",
    "build_auth_provider": "auth",
    "SUPPORTED_OPS": "assert_engine",
    "compare": "assert_engine",
    "evaluate": "assert_engine",
    "evaluate_all": "assert_engine",
    "all_passed": "assert_engine",
    "get_path": "jsonpath",
    "set_path": "jsonpath",
    "retry": "retry",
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
