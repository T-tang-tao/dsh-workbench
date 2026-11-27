"""指数退避重试装饰器。

重要（对接 error-retry 技能）：
- 断言失败（AssertionError）默认**不重试**，因为缺陷不会因重试消失；
- 仅对网络/超时/连接类异常重试；
- 如需自定义，传 retry_on 判定函数。
"""
from __future__ import annotations

import functools
import time
from typing import Callable, Tuple, Type

# 默认可重试的异常：网络/超时/瞬时连接错误
_RETRYABLE = (ConnectionError, TimeoutError, OSError)


def retry(
    max_attempts: int = 3,
    backoff: float = 0.5,
    max_backoff: float = 10.0,
    exceptions: Tuple[Type[BaseException], ...] = _RETRYABLE,
    retry_on: Callable[[Exception], bool] | None = None,
    on_retry: Callable[[int, Exception], None] | None = None,
) -> Callable:
    """装饰器：最多重试 max_attempts-1 次，间隔指数退避。"""

    def deco(fn: Callable) -> Callable:
        @functools.wraps(fn)
        def wrapper(*args, **kwargs):
            delay = backoff
            last = None
            for attempt in range(max_attempts):
                try:
                    return fn(*args, **kwargs)
                except exceptions as exc:  # 瞬时异常
                    last = exc
                    if retry_on and not retry_on(exc):
                        raise
                    if attempt == max_attempts - 1:
                        raise
                    if on_retry:
                        on_retry(attempt + 1, exc)
                    time.sleep(min(delay, max_backoff))
                    delay *= 2
            raise last  # 理论上不会到这

        return wrapper

    return deco
