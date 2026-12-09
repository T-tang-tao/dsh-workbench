"""兼容旧 import：新代码请使用 ``testrunner.api.db_client``。"""

from testrunner.api.db_client import DBClient, seed_sqlite

__all__ = ["DBClient", "seed_sqlite"]
