"""数据库客户端：MySQL / PostgreSQL / SQLite / 达梦 统一封装。

支持：
- 连接（懒加载驱动：pymysql / psycopg2 / sqlite3 / dmPython）；
- query（返回 dict 行）、query_scalar（首行首列，供 L4 断言）；
- execute（写操作 + 提交）；
- assert_query(sql, op, value)：直接给断言引擎用。

Agent 只在 L4 断言与环境检查里用到；连接信息一律来自 env（禁止硬编码）。

达梦 DM8 注意事项（2026-09-17 实测）：
- dmPython 2.5.38 keyword 是 ``server``（不是 host），``password`` 接受 str 或 bytes；
- ``database`` 字段被忽略（达梦 connect 无此参数）；
- 默认 schema = login user 名。dmPython session 层不支持 ``SET SCHEMA`` 切到其它 user 的 schema；
- 如要查非 login user 拥有的 schema 的表，请在 SQL 里用全限定名 ``FROM <schema>.<table>``，
  并确保 login user 对该 schema 有读权限。
"""
from __future__ import annotations

from typing import Any, Dict, List, Optional, Tuple

from utils.logger import log


class DBClient:
    def __init__(self, kind: str = "sqlite", **conn):
        self.kind = kind.lower()
        self.conn_params = conn
        self._conn = None
        self._cursor = None

    @classmethod
    def from_env(cls, env: dict) -> "DBClient":
        db = (env or {}).get("db", {}) or {}
        if not db:
            raise ValueError("环境配置缺少 db 段（env.db）")
        kind = db.get("type", "sqlite")
        params = {k: v for k, v in db.items() if k != "type"}
        return cls(kind, **params)

    # ---------- 连接 ----------
    def connect(self):
        if self._conn is not None:
            return self._conn
        if self.kind == "sqlite":
            import sqlite3

            self._conn = sqlite3.connect(self.conn_params.get("database", ":memory:"))
            self._conn.row_factory = sqlite3.Row
        elif self.kind == "mysql":
            import pymysql  # type: ignore

            self._conn = pymysql.connect(
                host=self.conn_params.get("host", "127.0.0.1"),
                port=int(self.conn_params.get("port", 3306)),
                user=self.conn_params.get("user"),
                password=self.conn_params.get("password"),
                database=self.conn_params.get("database"),
                charset=self.conn_params.get("charset", "utf8mb4"),
                autocommit=False,
            )
        elif self.kind == "postgres":
            import psycopg2  # type: ignore
            from psycopg2.extras import RealDictCursor  # type: ignore

            self._conn = psycopg2.connect(
                host=self.conn_params.get("host", "127.0.0.1"),
                port=int(self.conn_params.get("port", 5432)),
                user=self.conn_params.get("user"),
                password=self.conn_params.get("password"),
                dbname=self.conn_params.get("database"),
                cursor_factory=RealDictCursor,
            )
        elif self.kind == "dm":
            # 先校验参数再导入驱动：CI 不装 dmPython（requirements-ci.txt 剔除），
            # 若先 import 会抛 ModuleNotFoundError 掩盖 ValueError，
            # 契约 test_dm_missing_password_raises 要求 password=None 先抛 ValueError。
            server = self.conn_params.get("server") or self.conn_params.get("host", "127.0.0.1")
            user = self.conn_params.get("user")
            password = self.conn_params.get("password")
            if password is None:
                raise ValueError("dm connect 缺少 password")
            import dmPython  # type: ignore

            # dmPython 2.5.38: keyword 用 server（不是 host）
            # password str / bytes 都接受（dmPython 内部会编码）
            # database 字段被忽略：达梦默认 schema = login user 名；
            # 如需查其它 schema 的表，请在 SQL 用全限定名 FROM <schema>.<table>
            self._conn = dmPython.connect(
                server=server,
                port=int(self.conn_params.get("port", 5236)),
                user=user,
                password=password,
            )
        else:
            raise ValueError(f"不支持的数据库类型：{self.kind}")
        return self._conn

    def _cursor_ctx(self):
        self.connect()
        cur = self._conn.cursor()
        return cur

    # ---------- 查询 ----------
    def query(self, sql: str, params: Optional[tuple] = None) -> List[Dict[str, Any]]:
        cur = self._cursor_ctx()
        try:
            cur.execute(sql, params or ())
            rows = cur.fetchall()
            if not rows:
                return []
            # sqlite Row / psycopg2 RealDictRow：dict-like，可直接 dict()
            first = rows[0]
            if hasattr(first, "keys") and callable(getattr(first, "keys", None)):
                return [dict(r) for r in rows]
            # pymysql / dmPython：plain tuple + description 列名
            columns = [d[0] for d in cur.description] if cur.description else []
            return [dict(zip(columns, r)) for r in rows]
        finally:
            cur.close()

    def query_scalar(self, sql: str, params: Optional[tuple] = None) -> Any:
        rows = self.query(sql, params)
        if not rows:
            return None
        first = rows[0]
        return list(first.values())[0] if isinstance(first, dict) else first[0]

    def execute(self, sql: str, params: Optional[tuple] = None) -> int:
        cur = self._cursor_ctx()
        try:
            cur.execute(sql, params or ())
            self._conn.commit()
            return cur.rowcount
        except Exception:
            self._conn.rollback()
            raise
        finally:
            cur.close()

    def exec_script(self, sql: str) -> None:
        """执行建表/造数等多语句脚本（sqlite / mysql 用；pg 逐句）。"""
        cur = self._cursor_ctx()
        try:
            if self.kind == "sqlite":
                self._conn.executescript(sql)
            else:
                cur.execute(sql)
                self._conn.commit()
        finally:
            cur.close()

    # ---------- 断言辅助 ----------
    def assert_query(self, sql: str, op: str, value: Any) -> Tuple[bool, Any]:
        """执行 SQL 取标量，用 op 与期望比较。返回 (passed, actual)。"""
        from utils.assert_engine import compare

        actual = self.query_scalar(sql)
        passed = compare(op, actual, value)
        return passed, actual

    def close(self):
        if self._conn is not None:
            try:
                self._conn.close()
            except Exception:
                pass
            self._conn = None

    def __enter__(self):
        self.connect()
        return self

    def __exit__(self, exc_type, exc, tb):
        self.close()


def seed_sqlite(schema_sql: str, data_sql: str = "") -> DBClient:
    """便捷：基于内存 sqlite 建表+造数，返回已连接的 DBClient（供示例/L4 断言）。"""
    db = DBClient("sqlite", database=":memory:")
    db.connect()
    if schema_sql:
        db.exec_script(schema_sql)
    if data_sql:
        db.exec_script(data_sql)
    return db
