from __future__ import annotations

from urllib.parse import urlparse

SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})


class PolicyViolation(RuntimeError):
    """Raised before a test action violates an execution security policy."""


def is_prod(env_name: str | None) -> bool:
    return str(env_name or "").lower() == "prod"


def enforce_case_policy(case: dict, env_name: str | None) -> None:
    if not is_prod(env_name):
        return
    tags = {str(tag).lower() for tag in case.get("tags", []) or []}
    if case.get("destructive") is True or "destructive" in tags:
        raise PolicyViolation("prod 禁止 destructive case/tags")
    for cleanup in case.get("cleanup", []) or []:
        if not isinstance(cleanup, dict):
            raise PolicyViolation("prod cleanup 必须使用可验证的结构化 action")
        enforce_action_policy(str(cleanup.get("action", "")), env_name, phase="cleanup")


def enforce_action_policy(action: str, env_name: str | None, *, phase: str = "steps") -> None:
    if not is_prod(env_name):
        return
    text = str(action or "").strip()
    if text.lower().startswith("ssh:"):
        raise PolicyViolation("prod 禁止 SSH action")
    first = text.split(None, 1)[0].upper() if text else "GET"
    if first in {"GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"} and first not in SAFE_METHODS:
        raise PolicyViolation(f"prod 仅允许 GET/HEAD/OPTIONS，拒绝 {first}")


def validate_url(
    url: str,
    *,
    base_url: str,
    allowed_hosts: list[str] | tuple[str, ...] | set[str] | None = None,
    allowed_schemes: list[str] | tuple[str, ...] | set[str] | None = None,
    allowed_ports: list[int] | tuple[int, ...] | set[int] | None = None,
) -> str:
    parsed = urlparse(url)
    base = urlparse(base_url)
    schemes = {str(item).lower() for item in (allowed_schemes or [base.scheme])}
    hosts = {str(item).lower() for item in (allowed_hosts or [base.hostname]) if item}
    default_port = 443 if parsed.scheme == "https" else 80
    base_default_port = 443 if base.scheme == "https" else 80
    ports = {int(item) for item in (allowed_ports or [base.port or base_default_port])}
    port = parsed.port or default_port
    if parsed.scheme.lower() not in schemes:
        raise PolicyViolation(f"URL scheme 未获允许: {parsed.scheme}")
    if not parsed.hostname or parsed.hostname.lower() not in hosts:
        raise PolicyViolation(f"URL host 未获允许: {parsed.hostname}")
    if port not in ports:
        raise PolicyViolation(f"URL port 未获允许: {port}")
    return url
