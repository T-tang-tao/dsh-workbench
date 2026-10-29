from __future__ import annotations

import re
import uuid
from datetime import datetime

_RUN_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$")


def validate_run_id(value: str) -> str:
    if not isinstance(value, str) or not _RUN_ID.fullmatch(value) or value in {".", ".."}:
        raise ValueError(f"不安全的 run_id: {value!r}")
    return value


def generate_run_id(project: str, suite: str) -> str:
    project_part = re.sub(r"[^A-Za-z0-9._-]+", "-", project).strip(".-_") or "run"
    suite_part = re.sub(r"[^A-Za-z0-9._-]+", "-", suite).strip(".-_") or "all"
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    return validate_run_id(f"{project_part}-{suite_part}-{stamp}-{uuid.uuid4().hex[:8]}")
