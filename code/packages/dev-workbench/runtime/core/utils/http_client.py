"""兼容旧 import：新代码请使用 ``testrunner.api.http_client``。

保留原因：项目内已有用例/服务沿用 ``utils.http_client`` 路径；本文件只做
显式再导出，不复制实现，避免两个实现随升级漂移。
"""

from testrunner.api.http_client import (
    AuthProvider,
    HTTPClient,
    ResponseWrapper,
    _declared_charset,
    _decode_json_body,
)

__all__ = ["AuthProvider", "HTTPClient", "ResponseWrapper"]
