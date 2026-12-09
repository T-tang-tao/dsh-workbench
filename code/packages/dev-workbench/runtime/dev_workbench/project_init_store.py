"""Initialization status v2: schema normalization, stale detection and attempt paths."""
from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

STATUS_SCHEMA_VERSION = 2
HEARTBEAT_TIMEOUT_SECONDS = 30
HEARTBEAT_INTERVAL_SECONDS = 5
ATTEMPT_LIMIT = 20
PROGRESS_STAGES = (
    "validating-source", "acquiring-source", "analyzing-source", "freezing-plan",
    "preparing-staging", "creating-workspace", "handling-git",
    "validating", "publishing", "registering", "completed",
)


def parse_moment(value: str) -> datetime | None:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def normalize_status(raw: dict, init_id: str) -> dict:
    """Read v1 status without migration; v2 fields get safe defaults."""
    status = dict(raw)
    if not status.get("schemaVersion"):
        status["schemaVersion"] = 1
        status["attempt"] = 1
        status["heartbeatAt"] = status.get("heartbeatAt") or status.get("updatedAt", "")
    status.setdefault("stages", list(PROGRESS_STAGES))
    status.setdefault("pid", 0)
    status.setdefault("owner", "")
    status.setdefault("startedAt", status.get("updatedAt", ""))
    status.setdefault("finishedAt", "")
    status.setdefault("cancelRequested", False)
    status.setdefault("error", "")
    status["initId"] = init_id
    return status


def infer_interrupted(status: dict, *, now: datetime | None = None) -> bool:
    """A running attempt whose heartbeat is older than the timeout is interrupted."""
    if status.get("state") != "running":
        return False
    heartbeat = parse_moment(status.get("heartbeatAt") or status.get("updatedAt", ""))
    if heartbeat is None:
        return True
    moment = now or datetime.now(timezone.utc)
    return (moment - heartbeat).total_seconds() > HEARTBEAT_TIMEOUT_SECONDS


def attempt_dir(state_dir: Path, attempt: int) -> Path:
    return state_dir / "attempts" / str(attempt)


def attempt_paths(state_dir: Path, attempt: int) -> dict[str, Path]:
    base = attempt_dir(state_dir, attempt)
    return {
        "dir": base,
        "plan": base / "plan.json",
        "status": base / "status.json",
        "result": base / "result.json",
        "analysis": base / "analysis.json",
        "log": base / "log.txt",
        "index": state_dir / "attempts" / "index.json",
    }
