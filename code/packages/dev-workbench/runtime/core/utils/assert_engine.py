"""四层断言引擎（对接 assertion-check 技能）。

层级：
- L1 协议层：http_status、响应时间等；
- L2 业务码：body.code / body.errcode；
- L3 业务字段：body.data.xxx、body.message 等任意 JSON 字段；
- L4 持久化层：db: SELECT ... 取标量比较（数据真正落库）。

算子（op）：
    eq ne contains not_contains gt ge lt le in not_in
    exists not_exists type regex len_eq len_gt len_lt

行为：
- 逐条判定、逐条记录，软断言：L2~L4 失败不中断收集；
- L1 失败可短路（evaluate 的 short_circuit_l1 参数）。
"""
from __future__ import annotations

import re
from typing import Any, Dict, List, Optional

from utils.jsonpath import get_path

_OPS = {
    "eq": lambda a, b: a == b,
    "ne": lambda a, b: a != b,
    "contains": lambda a, b: b in a if isinstance(a, (list, str, dict)) else False,
    "not_contains": lambda a, b: b not in a if isinstance(a, (list, str, dict)) else True,
    "gt": lambda a, b: a > b,
    "ge": lambda a, b: a >= b,
    "lt": lambda a, b: a < b,
    "le": lambda a, b: a <= b,
    "in": lambda a, b: a in b if isinstance(b, (list, tuple)) else False,
    "not_in": lambda a, b: a not in b if isinstance(b, (list, tuple)) else True,
    "exists": lambda a, b: a is not None,
    "not_exists": lambda a, b: a is None,
    "type": lambda a, b: type(a).__name__ == b,
    "regex": lambda a, b: re.search(b, str(a)) is not None,
    "len_eq": lambda a, b: len(a) == b,
    "len_gt": lambda a, b: len(a) > b,
    "len_lt": lambda a, b: len(a) < b,
}
SUPPORTED_OPS = frozenset(_OPS)


def compare(op: str, actual: Any, expected: Any) -> bool:
    fn = _OPS.get(op)
    if fn is None:
        raise ValueError(f"未知断言算子：{op}（支持 {sorted(_OPS)}）")
    try:
        return bool(fn(actual, expected))
    except TypeError:
        return False


def _get_header_case_insensitive(headers, path: str):
    """按大小写不敏感方式读取响应头；支持 ``header.Foo.Bar`` 的点路径约定。

    先尝试精确路径（兼容非 dict 或嵌套结构），再对首段做大小写不敏感查找。
    """
    if not isinstance(headers, dict):
        return get_path(headers, path)
    head, _, tail = path.partition(".")
    actual_key = next((key for key in headers if isinstance(key, str) and key.lower() == head.lower()), None)
    if actual_key is None:
        return get_path(headers, path)
    value = headers[actual_key]
    return get_path(value, tail) if tail else value

def _resolve_expr(expr: str, scope: Dict[str, Any], ctx) -> Any:
    """把 expected.expr 解析为实际值。"""
    if expr == "http_status":
        return scope.get("http_status")
    if expr.startswith("db:"):
        db = scope.get("db")
        if db is None:
            return None
        sql = expr[3:].strip()
        if ctx is not None:
            from utils.context import resolve

            sql = resolve(sql, ctx)
        return db.query_scalar(sql)
    if expr.startswith("body."):
        return get_path(scope.get("body"), expr[5:])
    if expr.startswith("page."):
        return get_path(scope.get("page"), expr[5:])
    if expr.startswith("header."):
        # HTTP 响应头名称大小写不敏感（RFC 7230 §3.2）：服务端可能返回
        # ``cache-control``，而用例写的是 ``Cache-Control``。这里按大小写
        # 不敏感匹配，避免合法断言因为头部大小写差异被误判为失败。
        return _get_header_case_insensitive(scope.get("headers"), expr[len("header."):])
    # 默认当作 body 路径
    return get_path(scope.get("body"), expr)


def evaluate(
    expected: Dict[str, Any],
    scope: Dict[str, Any],
    ctx=None,
    short_circuit_l1: bool = True,
) -> Dict[str, Any]:
    """评估单条 expected，返回 assert_result 记录。"""
    from utils.context import resolve

    layer = expected.get("layer", "L3")
    expr = expected.get("expr")
    op = expected.get("op", "eq")
    expected_value = resolve(expected.get("value"), ctx) if ctx is not None else expected.get("value")

    actual = _resolve_expr(expr, scope, ctx)
    passed = compare(op, actual, expected_value)
    return {
        "layer": layer,
        "expr": expr,
        "op": op,
        "expected": expected_value,
        "actual": actual,
        "passed": passed,
    }


def evaluate_all(
    expected_list: List[Dict[str, Any]],
    scope: Dict[str, Any],
    ctx=None,
    short_circuit_l1: bool = True,
) -> List[Dict[str, Any]]:
    """评估一组断言，软断言收集。返回记录列表，并在 L1 失败时短路。"""
    results: List[Dict[str, Any]] = []
    for exp in expected_list:
        rec = evaluate(exp, scope, ctx, short_circuit_l1)
        results.append(rec)
        if not rec["passed"] and rec["layer"] == "L1" and short_circuit_l1:
            break
    return results


def all_passed(results: List[Dict[str, Any]]) -> bool:
    return all(r["passed"] for r in results)
