"""兼容旧 import：新代码请使用 ``testrunner.api.assert_engine``。"""

from testrunner.api.assert_engine import (
    SUPPORTED_OPS,
    all_passed,
    compare,
    evaluate,
    evaluate_all,
)

__all__ = ["SUPPORTED_OPS", "all_passed", "compare", "evaluate", "evaluate_all"]
