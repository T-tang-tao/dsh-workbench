from __future__ import annotations

import re
from typing import Any

_REDACTED = "[REDACTED]"
_SENSITIVE_KEY = re.compile(
    r"(?:authorization|proxy-authorization|cookie|set-cookie|token|access[_-]?token|"
    r"refresh[_-]?token|api[_-]?key|secret|password|passwd|pwd|credential)",
    re.IGNORECASE,
)
_JWT = re.compile(r"(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]+")
_BEARER = re.compile(r"(?i)(bearer\s+)[A-Za-z0-9._~+\-/]+=*")
_INLINE = re.compile(
    r"(?i)\b(authorization|cookie|token|access_token|refresh_token|api_key|secret|password|passwd|pwd)"
    r"\s*([:=])\s*([^\s,;]+)"
)


def _redact_string(value: str) -> str:
    value = _JWT.sub(_REDACTED, value)
    value = _BEARER.sub(lambda match: match.group(1) + _REDACTED, value)
    return _INLINE.sub(lambda match: f"{match.group(1)}{match.group(2)}{_REDACTED}", value)


def redact(value: Any, *, key: str | None = None) -> Any:
    if key is not None and _SENSITIVE_KEY.search(str(key)):
        return _REDACTED
    if isinstance(value, dict):
        return {str(k): redact(v, key=str(k)) for k, v in value.items()}
    if isinstance(value, list):
        return [redact(item) for item in value]
    if isinstance(value, tuple):
        return [redact(item) for item in value]
    if isinstance(value, str):
        return _redact_string(value)
    if value is None or isinstance(value, (bool, int, float)):
        return value
    return _redact_string(str(value))
