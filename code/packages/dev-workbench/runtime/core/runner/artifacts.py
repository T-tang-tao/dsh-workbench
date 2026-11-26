"""Atomic run lifecycle marker and independently verified archive inspection."""
from __future__ import annotations

import hashlib
import json
import os
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from utils.result_validation import TERMINAL_STATES, validate_result
from runner.spec import RunSpec

STATES = {"started", "env-check", "executed", *TERMINAL_STATES}
REQUIRED = ("result.json", "env-check.json")
IDENTITY_FIELDS = ("run_id", "project", "suite", "env")


def atomic_json(path: Path, value: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(value, handle, ensure_ascii=False, indent=2)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(name, path)
    except BaseException:
        if os.path.exists(name):
            os.unlink(name)
        raise


def _read(path: Path) -> dict[str, Any]:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, ValueError) as exc:
        raise ValueError(f"artifact missing or unreadable: {path.name}") from exc
    if not isinstance(value, dict):
        raise ValueError(f"artifact must be an object: {path.name}")
    return value


def _digest(path: Path) -> dict[str, Any]:
    data = path.read_bytes()
    return {"sha256": hashlib.sha256(data).hexdigest(), "size": len(data)}


def _event(state: str) -> dict[str, str]:
    return {"state": state, "at": datetime.now(timezone.utc).isoformat()}


def initialize_run(directory: Path | str, identity: dict[str, Any], plan_id: str | None = None,
                   environment_override: dict[str, Any] | None = None, env_revision: str = "") -> dict[str, Any]:
    directory = Path(directory)
    path = directory / "run-manifest.json"
    if path.exists():
        raise ValueError("run manifest already exists")
    for key in IDENTITY_FIELDS:
        if not isinstance(identity.get(key), str) or not identity[key]:
            raise ValueError(f"run identity missing: {key}")
    manifest = {"schema_version": 1, "identity": {key: identity[key] for key in IDENTITY_FIELDS},
                "state": "started", "archive_complete": False, "history": [_event("started")], "artifacts": {}}
    if plan_id:
        manifest["plan_id"] = plan_id
    if env_revision:
        manifest["env_revision"] = env_revision
    if environment_override:
        manifest["environment_override"] = environment_override
    atomic_json(path, manifest)
    return manifest


def create_run(spec: RunSpec) -> None:
    """独占创建本次目录，再发布 started 清单，禁止覆盖历史。"""
    try:
        spec.output_dir.mkdir(parents=True, exist_ok=False)
    except FileExistsError as exc:
        raise ValueError(f"输出目录已存在，不能覆盖历史运行: {spec.output_dir}") from exc
    except OSError as exc:
        raise ValueError(f"无法创建输出目录: {spec.output_dir}: {exc}") from exc
    initialize_run(spec.output_dir, {"run_id": spec.run_id, "project": spec.project, "suite": spec.suite, "env": spec.env},
                   plan_id=spec.plan_id, environment_override=spec.environment_override,
                   env_revision=spec.env_revision)


def update_run_state(directory: Path | str, state: str) -> dict[str, Any]:
    if state not in STATES:
        raise ValueError("invalid run lifecycle state")
    path = Path(directory) / "run-manifest.json"
    manifest = _read(path)
    if manifest.get("archive_complete"):
        raise ValueError("completed archive is immutable")
    manifest["state"] = state
    manifest.setdefault("history", []).append(_event(state))
    atomic_json(path, manifest)
    return manifest


def _verify_artifacts(directory: Path, identity: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    result = validate_result(_read(directory / "result.json"), expected=identity)
    if result.get("schema_version") != 3:
        raise ValueError("new run requires result schema_version=3")
    env = _read(directory / "env-check.json")
    for key, value in identity.items():
        if env.get(key) != value:
            raise ValueError(f"environment identity mismatch: {key}")
    if type(env.get("passed")) is not bool or not isinstance(env.get("checks"), list):
        raise ValueError("invalid environment evidence")
    if any(not isinstance(check, dict) or type(check.get("passed")) is not bool for check in env["checks"]):
        raise ValueError("invalid environment check")
    if env["passed"] and any(not check["passed"] for check in env["checks"]):
        raise ValueError("environment count mismatch")
    if env.get("scope") == "not_required":
        if result["environment_passed"] is not None or env["passed"] is not True or env["checks"] or env.get("probe_executed") is not False:
            raise ValueError("invalid environment not_required evidence")
    elif result["environment_passed"] != env["passed"]:
        raise ValueError("result/environment evidence mismatch")
    return result, env


def inspect_run(directory: Path | str, expected: dict[str, Any] | None = None, allow_legacy: bool = True) -> dict[str, Any]:
    directory = Path(directory)
    inspection = {"state": "incomplete", "archive_complete": False, "effective_pass": False,
                  "legacy": False, "errors": [], "result": None}
    try:
        result = _read(directory / "result.json")
        inspection["result"] = result
        if result.get("schema_version", 1) < 3:
            inspection["legacy"] = True
            if allow_legacy:
                validate_result(result, expected)
                inspection["errors"].append("legacy result has no verified run manifest")
                return inspection
            raise ValueError("legacy result not accepted")
        manifest = _read(directory / "run-manifest.json")
        identity = manifest.get("identity")
        if manifest.get("schema_version") != 1 or not isinstance(identity, dict) or any(not isinstance(identity.get(k), str) or not identity[k] for k in IDENTITY_FIELDS):
            raise ValueError("invalid run manifest identity/schema")
        if any(identity.get(key) != value for key, value in (expected or {}).items()):
            raise ValueError("run manifest identity mismatch")
        result, env = _verify_artifacts(directory, identity)
        if not manifest.get("archive_complete") or manifest.get("state") not in TERMINAL_STATES:
            raise ValueError("run has no final completion marker")
        if manifest["state"] != result["state"]:
            raise ValueError("run lifecycle mismatch")
        if manifest["state"] == "incomplete" or result["summary"]["incomplete"]:
            raise ValueError("run contains unfinished cases")
        for name in REQUIRED:
            if manifest.get("artifacts", {}).get(name) != _digest(directory / name):
                raise ValueError(f"artifact digest mismatch: {name}")
        inspection.update(state=manifest["state"], archive_complete=True,
                          effective_pass=result["quality_gate"]["passed"] and env["passed"] and manifest["state"] == "completed")
    except (ValueError, OSError, KeyError, TypeError) as exc:
        inspection["errors"].append(str(exc))
    return inspection


def find_run_directory(output_root: Path, run_id: str, project: str, *, allow_damaged: bool = False) -> Path:
    """Resolve one archive; evidence browsing may locate a damaged exact-named directory.

    Formal reruns retain the strict default identity lookup. A directory name is
    only a fallback for read-only evidence inspection, never a quality verdict.
    """
    from security.ids import validate_run_id
    from security.paths import ensure_within
    validate_run_id(run_id)
    matches = set()
    for path in output_root.rglob("run-manifest.json"):
        directory = ensure_within(path.parent, output_root, label="run directory")
        path = ensure_within(path, output_root, label="run manifest")
        exact_name = directory.name == run_id
        try:
            identity = _read(path).get("identity", {})
        except ValueError:
            identity = None
        if isinstance(identity, dict):
            if allow_damaged and exact_name:
                for key, expected in (("run_id", run_id), ("project", project)):
                    actual = identity.get(key)
                    if isinstance(actual, str) and actual and actual != expected:
                        raise ValueError(f"Run archive identity mismatch: {directory.name} {key}")
            if identity.get("run_id") == run_id and identity.get("project") == project:
                matches.add(directory)
                continue
        if allow_damaged and exact_name:
            matches.add(directory)
    if len(matches) != 1:
        raise ValueError(f"Run identity does not identify one archive: {run_id}")
    return next(iter(matches))


def finalize_run(directory: Path | str, pytest_rc: int) -> dict[str, Any]:
    directory = Path(directory)
    path = directory / "run-manifest.json"
    manifest = _read(path)
    try:
        result, _ = _verify_artifacts(directory, manifest["identity"])
        state = result["state"]
        if state not in TERMINAL_STATES or result["summary"]["incomplete"]:
            raise ValueError("run contains unfinished execution")
        if pytest_rc == 0 and state != "completed":
            raise ValueError("pytest exit and result state disagree")
        if pytest_rc == 1 and state != "failed":
            raise ValueError("pytest exit and result state disagree")
        manifest.update(state=state, archive_complete=state != "incomplete", pytest_exit_code=pytest_rc,
                        artifacts={name: _digest(directory / name) for name in REQUIRED})
        manifest["history"].append(_event(state))
    except (ValueError, OSError, KeyError, TypeError) as exc:
        manifest.update(state="incomplete", archive_complete=False, errors=[str(exc)], pytest_exit_code=pytest_rc)
        manifest["history"].append(_event("incomplete"))
    atomic_json(path, manifest)  # completion is published only after every artifact verifies
    inspection = inspect_run(directory)
    if inspection["archive_complete"]:
        index = {
            "schema_version": 1, "path": directory.name, "run_id": manifest["identity"]["run_id"],
            "manifest_sha256": _digest(path)["sha256"], "state": inspection["state"],
            "effective_pass": inspection["effective_pass"],
            "suite": manifest["identity"]["suite"], "env": manifest["identity"]["env"],
        }
        # Each suite/environment owns a separate verified latest pointer.
        from security.ids import validate_run_id
        suite = validate_run_id(index["suite"])
        env_name = validate_run_id(index["env"])
        atomic_json(directory.parent / "latest" / suite / f"{env_name}.json", index)
        atomic_json(directory.parent / "latest.json", index)
    return inspection
