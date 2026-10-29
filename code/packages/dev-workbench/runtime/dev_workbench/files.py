"""Bounded, integrity checked transfers of external project documents.

Each command holds the existing project OS lease. Expiring durable reservations
bridge the gaps between upload commands so unregister cannot race a transfer.
"""
from __future__ import annotations

import base64
import binascii
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import json
import mimetypes
import os
from pathlib import Path, PureWindowsPath
import re
import stat
import tempfile
import time
import uuid

from runner.project import load_workspace, resolve_project
from dev_workbench.projects import _id, project_lease

MAX_FILE_BYTES = 20 * 1024 * 1024
MAX_CHUNK_BYTES = 2 * 1024 * 1024
MAX_CHUNK_LABEL = f"{MAX_CHUNK_BYTES // (1024 * 1024)} MiB"
TRANSFER_TTL_SECONDS = 15 * 60
_TEMP_PREFIX = ".tw-upload-"


def _name(value):
    if (not isinstance(value, str) or not value or value in (".", "..")
            or len(value.encode("utf-8")) > 240 or value.endswith((".", " "))
            or value.startswith(_TEMP_PREFIX) or PureWindowsPath(value).is_reserved()
            or re.search(r'[<>:"/\\|?*\x00-\x1f]', value)):
        raise ValueError("Invalid file name; use a plain filename without paths or Windows device names")
    return value


def _integer(value, label, maximum, *, minimum=0):
    if isinstance(value, bool) or not isinstance(value, int) or not minimum <= value <= maximum:
        raise ValueError(f"Invalid {label}; expected {minimum}..{maximum}")
    return value


def _not_link(path):
    try:
        info = path.lstat()
    except FileNotFoundError:
        return None
    if stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & 0x400:
        raise ValueError(f"File or directory links are not allowed: {path.name}")
    if stat.S_ISREG(info.st_mode) and info.st_nlink != 1:
        raise ValueError(f"Hard links are not allowed: {path.name}")
    return info


def _directory(root, parts, *, create=False):
    current = root
    for part in parts:
        current = current / part
        info = _not_link(current)
        if info is None and create:
            try:
                current.mkdir()
            except FileExistsError:
                pass
            info = _not_link(current)
        if info is not None and not stat.S_ISDIR(info.st_mode):
            raise ValueError(f"Expected a directory: {current.name}")
    if not current.resolve().is_relative_to(root.resolve()):
        raise ValueError("File directory escapes the project")
    return current


def _uploads(root, *, create=False):
    return _directory(root, ("documents", "uploads"), create=create)


def _reservations(workspace, identity, *, create=False):
    path, _ = load_workspace(Path(workspace))
    return _directory(path.parent, (".dev-workbench", "file-transfers", _id(identity).casefold()), create=create)


@contextmanager
def _project(workspace, identity):
    with project_lease(workspace, identity):
        context = resolve_project(project=identity, workspace=Path(workspace))
        yield context.project_dir


def _iso(timestamp):
    return datetime.fromtimestamp(timestamp, timezone.utc).isoformat().replace("+00:00", "Z")


def _upload_id(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9a-f]{32}", value):
        raise ValueError("Invalid upload ID")
    return value


def _part(root, identity):
    return _uploads(root) / f"{_TEMP_PREFIX}{_upload_id(identity)}.part"


def _save(path, record):
    temporary = None
    try:
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, prefix=".reservation-", delete=False) as stream:
            temporary = Path(stream.name)
            json.dump(record, stream, ensure_ascii=False)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        if temporary and temporary.exists():
            temporary.unlink()


def _discard(path, record, root):
    # Root and temporary name are derived from the current registration, never
    # from an arbitrary path persisted in a caller-controlled payload.
    part = _part(root, record["uploadId"])
    _not_link(part)
    part.unlink(missing_ok=True)
    _not_link(path)
    path.unlink(missing_ok=True)


def _active(workspace, identity, root):
    directory = _reservations(workspace, identity)
    records = []
    if not directory.exists():
        return records
    for path in directory.glob("*.json"):
        _not_link(path)
        record = json.loads(path.read_text(encoding="utf-8"))
        if (not isinstance(record, dict) or record.get("uploadId") != path.stem
                or record.get("projectRoot") != str(root)):
            raise ValueError("Invalid file transfer reservation; refresh the project")
        _upload_id(record["uploadId"])
        _name(record.get("name"))
        if not isinstance(record.get("expires"), (float, int)):
            raise ValueError("Invalid file transfer expiry")
        if record["expires"] <= time.time():
            _discard(path, record, root)
        else:
            records.append((path, record))
    return records


def assert_no_active_transfers(workspace, identity):
    """Call under project_lease before unregister; stale uploads are cleaned."""
    context = resolve_project(project=identity, workspace=Path(workspace))
    if _active(workspace, identity, context.project_dir):
        raise ValueError(f"Project {identity} is busy; finish or cancel active file uploads")


def _session(workspace, identity, payload, root):
    upload_id = _upload_id(payload.get("uploadId"))
    for path, record in _active(workspace, identity, root):
        if record["uploadId"] == upload_id:
            return path, record
    raise ValueError("Unknown or expired upload; start the upload again")


def _session_view(record):
    return {"uploadId": record["uploadId"], "name": record["name"], "size": record["size"],
            "offset": record["offset"], "expiresAt": _iso(record["expires"])}


def _open_file(path):
    info = _not_link(path)
    if info is None or not stat.S_ISREG(info.st_mode):
        raise ValueError(f"File does not exist: {path.name}")
    # O_NOFOLLOW closes the final-component symlink race on supported hosts.
    descriptor = os.open(path, os.O_RDONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0))
    stream = os.fdopen(descriptor, "rb")
    opened = os.fstat(stream.fileno())
    if opened.st_ino != info.st_ino or opened.st_dev != info.st_dev or opened.st_nlink != 1:
        stream.close()
        raise ValueError("File changed or is a link; refresh before reading")
    return stream


def _fingerprint(stream):
    before = os.fstat(stream.fileno())
    # Revision guards optimistic concurrency, not content integrity: identity,
    # size and nanosecond timestamps change on write, rename or replacement.
    # Upload integrity is verified separately against the full SHA256.
    digest = hashlib.sha256(
        f"{before.st_dev}:{before.st_ino}:{before.st_size}:{before.st_mtime_ns}:{before.st_ctime_ns}:".encode())
    after = os.fstat(stream.fileno())
    if (before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns, before.st_ctime_ns) != (
            after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns, after.st_ctime_ns):
        raise ValueError("File revision changed during read; refresh before reading")
    return digest.hexdigest(), after


def _file_row(path):
    with _open_file(path) as stream:
        revision, info = _fingerprint(stream)
    return {"name": path.name, "type": mimetypes.guess_type(path.name)[0] or "application/octet-stream",
            "size": info.st_size, "mtime": _iso(info.st_mtime), "revision": revision}


def _view(root, identity):
    directory = _uploads(root)
    rows = []
    if directory.exists():
        for path in sorted(directory.iterdir(), key=lambda item: item.name.casefold()):
            if path.name.startswith(_TEMP_PREFIX):
                continue
            info = _not_link(path)
            if info and stat.S_ISREG(info.st_mode):
                _name(path.name)
                rows.append(_file_row(path))
    return {"projectId": identity, "files": rows, "maxFileBytes": MAX_FILE_BYTES,
            "maxChunkBytes": MAX_CHUNK_BYTES, "maxReadBytes": MAX_CHUNK_BYTES}


def file_view(workspace, identity):
    with _project(workspace, identity) as root:
        _active(workspace, identity, root)
        return _view(root, identity)


def _existing(directory, name):
    return directory.exists() and any(path.name.casefold() == name.casefold() for path in directory.iterdir())


def begin_upload(workspace, identity, payload):
    name = _name(payload.get("name"))
    size = payload.get("size")
    if isinstance(size, bool) or not isinstance(size, int) or not 0 <= size <= MAX_FILE_BYTES:
        raise ValueError("File size must be between 0 and 20 MiB")
    digest = payload.get("sha256")
    if not isinstance(digest, str) or not re.fullmatch(r"[0-9a-fA-F]{64}", digest):
        raise ValueError("Full file sha256 is required")
    kind = payload.get("type", "application/octet-stream")
    if not isinstance(kind, str) or len(kind) > 200 or any(ord(char) < 32 for char in kind):
        raise ValueError("Invalid file type")
    with _project(workspace, identity) as root:
        records = _active(workspace, identity, root)
        directory = _uploads(root)
        if _existing(directory, name) or any(record["name"].casefold() == name.casefold() for _, record in records):
            raise ValueError("File already exists or is uploading; choose a different name")
        directory = _uploads(root, create=True)
        state = _reservations(workspace, identity, create=True)
        upload_id = uuid.uuid4().hex
        record = {"uploadId": upload_id, "projectRoot": str(root), "name": name, "size": size,
                  "type": kind, "sha256": digest.lower(), "offset": 0, "expires": time.time() + TRANSFER_TTL_SECONDS}
        path, part = state / f"{upload_id}.json", _part(root, upload_id)
        try:
            with part.open("xb"):
                pass
            _save(path, record)
        except BaseException:
            _discard(path, record, root)
            raise
        return _session_view(record)


def upload_chunk(workspace, identity, payload):
    with _project(workspace, identity) as root:
        path, record = _session(workspace, identity, payload, root)
        try:
            offset = _integer(payload.get("offset"), "chunk offset", MAX_FILE_BYTES)
            if offset != record["offset"]:
                raise ValueError("Upload chunk offset conflict; start the upload again")
            encoded = payload.get("data")
            if not isinstance(encoded, str) or len(encoded) > 4 * ((MAX_CHUNK_BYTES + 2) // 3):
                raise ValueError(f"Upload chunk exceeds {MAX_CHUNK_LABEL}")
            try:
                data = base64.b64decode(encoded, validate=True)
            except (binascii.Error, ValueError) as exc:
                raise ValueError("Invalid base64 upload chunk") from exc
            if not data or len(data) > MAX_CHUNK_BYTES or offset + len(data) > record["size"]:
                raise ValueError("Invalid upload chunk size")
            part = _part(root, record["uploadId"])
            info = _not_link(part)
            if info is None or info.st_size != offset:
                raise ValueError("Upload temporary file size changed; start the upload again")
            with part.open("ab") as stream:
                stream.write(data)
                stream.flush()
                os.fsync(stream.fileno())
            record["offset"] += len(data)
            record["expires"] = time.time() + TRANSFER_TTL_SECONDS
            _save(path, record)
            return _session_view(record)
        except BaseException:
            _discard(path, record, root)
            raise


def finish_upload(workspace, identity, payload):
    with _project(workspace, identity) as root:
        path, record = _session(workspace, identity, payload, root)
        try:
            part = _part(root, record["uploadId"])
            with _open_file(part) as stream:
                digest = hashlib.sha256()
                size = 0
                for piece in iter(lambda: stream.read(MAX_CHUNK_BYTES), b""):
                    size += len(piece)
                    digest.update(piece)
            if size != record["size"] or record["offset"] != size:
                raise ValueError("Upload size mismatch; start the upload again")
            if digest.hexdigest() != record["sha256"]:
                raise ValueError("Upload sha256 integrity mismatch; start the upload again")
            directory = _uploads(root)
            if _existing(directory, record["name"]):
                raise ValueError("File already exists; choose a different name")
            target = directory / _name(record["name"])
            # Windows rename is atomic and refuses to replace an existing file.
            # POSIX rename replaces targets, so use exclusive link creation there.
            # Both names share a directory, including external project disks.
            if os.name == "nt":
                os.rename(part, target)
            else:
                os.link(part, target)
                part.unlink()
            path.unlink()
        except BaseException:
            _discard(path, record, root)
            raise
        return _view(root, identity)


def cancel_upload(workspace, identity, payload):
    upload_id = _upload_id(payload.get("uploadId"))
    with _project(workspace, identity) as root:
        # Failed chunks and completed uploads already remove their reservation.
        # Repeated cleanup must preserve the original operation's diagnostic.
        # Search only this registered project's reservations, never other IDs.
        for path, record in _active(workspace, identity, root):
            if record["uploadId"] == upload_id:
                _discard(path, record, root)
                break
        return _view(root, identity)


def _expected(payload):
    revision = payload.get("expectedRevision")
    if not isinstance(revision, str) or not re.fullmatch(r"[0-9a-f]{64}", revision):
        raise ValueError("File expectedRevision is required; refresh before reading or deleting")
    return revision


def read_file_chunk(workspace, identity, payload):
    name, expected = _name(payload.get("name")), _expected(payload)
    offset = _integer(payload.get("offset", 0), "read offset", MAX_FILE_BYTES)
    length = _integer(payload.get("length", MAX_CHUNK_BYTES), "read chunk length", MAX_CHUNK_BYTES, minimum=1)
    with _project(workspace, identity) as root:
        path = _uploads(root) / name
        with _open_file(path) as stream:
            revision, info = _fingerprint(stream)
            if revision != expected:
                raise ValueError("File revision conflict; refresh before reading")
            if offset > info.st_size:
                raise ValueError("Read offset exceeds file size")
            stream.seek(offset)
            data = stream.read(length)
            after = os.fstat(stream.fileno())
            if (after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns, after.st_ctime_ns) != (
                    info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns):
                raise ValueError("File revision changed during read; refresh before reading")
        return {"name": name, "revision": revision, "offset": offset, "data": base64.b64encode(data).decode("ascii"),
                "nextOffset": offset + len(data), "eof": offset + len(data) == info.st_size}


def delete_file(workspace, identity, payload):
    name, expected = _name(payload.get("name")), _expected(payload)
    with _project(workspace, identity) as root:
        path = _uploads(root) / name
        row = _file_row(path)
        if row["revision"] != expected:
            raise ValueError("File revision conflict; refresh before deleting")
        _not_link(path)
        path.unlink()
        return _view(root, identity)
