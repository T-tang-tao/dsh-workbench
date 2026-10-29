from __future__ import annotations

from pathlib import Path


class PathViolation(ValueError):
    """Raised when an untrusted path escapes its approved root."""


def ensure_within(path: str | Path, root: str | Path, *, label: str = "path") -> Path:
    resolved = Path(path).resolve()
    approved = Path(root).resolve()
    try:
        resolved.relative_to(approved)
    except ValueError as exc:
        raise PathViolation(f"{label} 必须位于允许目录 {approved} 内: {resolved}") from exc
    return resolved


def resolve_output_dir(output_root: str | Path, requested: str | Path | None, run_id: str | None = None) -> Path:
    root = Path(output_root).resolve()
    candidate = Path(requested) if requested is not None else root / str(run_id)
    if not candidate.is_absolute():
        candidate = root / candidate
    return ensure_within(candidate, root, label="output")
