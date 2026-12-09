"""Scoped, revision-checked source and fixture edits for test development."""

import hashlib
import os
import re
import stat
import tempfile
from pathlib import Path

from dev_workbench.automation import _write_lock

_MAX_BYTES = 256 * 1024
_EXTENSIONS = {
    "script": {".py"},
    "data": {".json", ".yaml", ".yml", ".csv", ".tsv", ".txt"},
}
_RESERVED = re.compile(r"^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)", re.IGNORECASE)


def _parts(value):
    if not isinstance(value, str) or not value or len(value) > 512:
        raise ValueError("Invalid test asset path")
    parts = value.replace("\\", "/").split("/")
    if any(not part or part.startswith(".") or part.endswith((" ", ".")) or
           _RESERVED.match(part) or any(c in part for c in ':*?"<>|') or
           any(ord(c) < 32 for c in part) for part in parts):
        raise ValueError("Invalid test asset path")
    return parts


def _target(context, kind, relative):
    if kind not in _EXTENSIONS:
        raise ValueError("Unknown test asset kind")
    section, key = ("assets", "cases") if kind == "script" else ("data", "directory")
    config = context.manifest.get(section) or {}
    if not isinstance(config, dict) or not isinstance(config.get(key), str):
        raise ValueError("Project does not declare this test asset directory")
    root = context.project_dir.resolve(strict=True)
    asset_parts = _parts(config[key])
    relative_parts = _parts(relative)
    path = root
    for part in asset_parts + relative_parts:
        path = path / part
        try:
            status = path.lstat()
        except FileNotFoundError:
            continue
        if stat.S_ISLNK(status.st_mode) or getattr(status, "st_file_attributes", 0) & 0x400:
            raise ValueError("Test asset paths cannot traverse links or reparse points")
    if path.suffix.lower() not in _EXTENSIONS[kind]:
        raise ValueError("Unsupported test asset extension")
    if path.name.casefold().startswith("env-"):
        raise ValueError("Environment configuration is outside the test asset scope")
    if not root.joinpath(*asset_parts).is_dir() or not path.parent.is_dir():
        raise ValueError("Declared test asset directory or target parent does not exist")
    return path


def _read(path):
    try:
        status = path.lstat()
    except FileNotFoundError:
        return None
    if not stat.S_ISREG(status.st_mode) or status.st_nlink != 1:
        raise ValueError("Target must be a regular, unlinked test asset")
    with path.open("rb") as stream:
        data = stream.read(_MAX_BYTES + 1)
    if len(data) > _MAX_BYTES:
        raise ValueError("Test asset is too large")
    return data


def _revision(data):
    return "missing" if data is None else hashlib.sha256(data).hexdigest()


def operate_test_asset(context, payload):
    kind, relative, action = (payload.get(key) for key in ("kind", "path", "action"))
    target = _target(context, kind, relative)
    if action == "read":
        data = _read(target)
        return {"revision": _revision(data), "text": None if data is None else data.decode("utf-8")}
    if action != "write" or not isinstance(payload.get("text"), str):
        raise ValueError("Expected a test asset read or text write")
    data = payload["text"].encode("utf-8")
    if len(data) > _MAX_BYTES:
        raise ValueError("Test asset is too large")
    with _write_lock(context):
        target = _target(context, kind, relative)
        if payload.get("expectedRevision") != _revision(_read(target)):
            raise ValueError("Test asset revision changed; refresh before saving")
        descriptor, temporary = tempfile.mkstemp(prefix=f".{target.name}.", dir=target.parent)
        try:
            with os.fdopen(descriptor, "wb") as stream:
                stream.write(data)
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(temporary, target)
        finally:
            Path(temporary).unlink(missing_ok=True)
    return {"revision": _revision(data)}
