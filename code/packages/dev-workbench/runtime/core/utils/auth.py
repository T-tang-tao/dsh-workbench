"""兼容旧 import：新代码请使用 ``testrunner.api.auth``。"""

from testrunner.api.auth import build_auth_from_env, build_auth_provider

__all__ = ["build_auth_from_env", "build_auth_provider"]
