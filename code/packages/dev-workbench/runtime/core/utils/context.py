"""运行上下文：步骤间变量 + 占位符解析。

占位符（用例 YAML 中使用）：
    {uuid}            随机唯一串（幂等键）
    {ts}              当前毫秒时间戳
    {today} / {today+1}  今天 / 明天（支持 +N / -N 天）
    {env.xxx}         取 env-<env>.yaml 配置（点路径）
    {param.xxx}       取参数化数据；{name} 继续兼容为参数化变量
    {runtime.xxx}     取本次执行的运行时元数据
    {var} 或 {extract var}  前序步骤 extract 的变量
    {faker.phone} 等  随机测试数据（需 faker，缺失时降级为简单随机值）

Agent 用例里所有动态值都应写成占位符，禁止硬编码。
"""
from __future__ import annotations

import datetime
import random
import re
import uuid
from typing import Any, Dict, Optional

_PLACEHOLDER = re.compile(r"\{([^{}]*)\}")


class RunContext:
    def __init__(
        self,
        env: Optional[dict] = None,
        params: Optional[dict] = None,
    ):
        self.env = env or {}
        self.params: Dict[str, Any] = dict(params or {})
        self.vars: Dict[str, Any] = {}
        self.runtime: Dict[str, Any] = {}

    def set_param(self, name: str, value: Any) -> None:
        self.params[name] = value

    def get_param(self, name: str, default: Any = None) -> Any:
        return self.params.get(name, default)

    def set_var(self, name: str, value: Any) -> None:
        self.vars[name] = value

    def get_var(self, name: str, default: Any = None) -> Any:
        return self.vars.get(name, default)

    def set_runtime(self, name: str, value: Any) -> None:
        self.runtime[name] = value

    def get_runtime(self, name: str, default: Any = None) -> Any:
        return self.runtime.get(name, default)


def _faker(field: str) -> str:
    try:
        from faker import Faker  # type: ignore

        f = Faker("zh_CN")
        return str(getattr(f, field, lambda: "x")())
    except Exception:
        pass
    if field == "phone":
        return "1" + "".join(random.choices("0123456789", k=10))
    if field == "name":
        return "用户" + uuid.uuid4().hex[:6]
    if field == "email":
        return f"u{uuid.uuid4().hex[:8]}@example.com"
    return uuid.uuid4().hex[:12]


def _resolve_token(tok: str, ctx: RunContext) -> Any:
    tok = tok.strip()
    if tok == "uuid":
        return uuid.uuid4().hex
    if tok == "ts":
        return int(datetime.datetime.now().timestamp() * 1000)
    if tok.startswith("today"):
        delta = 0
        m = re.search(r"[+-]\d+", tok)
        if m:
            delta = int(m.group(0))
        return (datetime.date.today() + datetime.timedelta(days=delta)).isoformat()
    if tok.startswith("param."):
        return ctx.get_param(tok[6:].strip())
    if tok.startswith("runtime."):
        return ctx.get_runtime(tok[8:].strip())
    if tok.startswith("env."):
        path = tok[4:]
        cur: Any = ctx.env
        for part in path.split("."):
            if not isinstance(cur, dict) or part not in cur:
                return ""
            cur = cur[part]
        return cur
    if tok.startswith("extract "):
        return ctx.vars.get(tok[8:].strip())
    if tok in ctx.vars:
        return ctx.vars[tok]
    if tok in ctx.params:
        return ctx.params[tok]
    if tok.startswith("faker."):
        return _faker(tok[6:])
    # 未识别：原样返回（避免吞掉字面量）
    return "{" + tok + "}"


def resolve(value: Any, ctx: RunContext) -> Any:
    """递归解析字符串/列表/字典中的占位符。"""
    if isinstance(value, str):
        # 整串就是一个占位符：返回其原始类型（可能是数字）
        m = _PLACEHOLDER.fullmatch(value.strip())
        if m:
            raw = _resolve_token(m.group(1), ctx)
            if isinstance(raw, (int, float, bool)):
                return raw
            return raw
        return _PLACEHOLDER.sub(lambda mm: str(_resolve_token(mm.group(1), ctx)), value)
    if isinstance(value, list):
        return [resolve(v, ctx) for v in value]
    if isinstance(value, dict):
        return {k: resolve(v, ctx) for k, v in value.items()}
    return value
