"""Raw, unexpanded environment YAML with atomic revision checked authoring."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import re
import tempfile

import yaml

from runner.project import project_context, resolve_project
from security.paths import ensure_within
from dev_workbench.projects import _id as project_id, project_lease


def _id(value):
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,79}", value):
        raise ValueError("Environment ID must use letters, digits, underscore or hyphen")
    try:
        project_id(value)
    except ValueError as exc:
        raise ValueError("Environment ID must avoid Windows reserved names") from exc
    return value


def _directory(context):
    return ensure_within(context.project_dir / "test_data", context.project_dir, label="environments")


def _path(context, identity):
    return ensure_within(_directory(context) / f"env-{_id(identity)}.yaml", _directory(context), label="environment")


def _parse(raw):
    try:
        data = yaml.safe_load(raw)
    except yaml.YAMLError as exc:
        raise ValueError(f"Environment YAML is invalid: {exc}") from exc
    if not isinstance(data, dict):
        raise ValueError("Environment YAML must contain an object")
    return data


def _snapshot(context):
    manifest = context.manifest_path
    raw_manifest = manifest.read_bytes()
    document = yaml.safe_load(raw_manifest)
    if not isinstance(document, dict) or not isinstance(document.get("execution", {}), dict):
        raise ValueError("Project execution must contain an object")
    default = document.get("execution", {}).get("default_env", "test")
    files = {}
    digest = hashlib.sha256(raw_manifest)
    for path in sorted(_directory(context).glob("env-*.yaml")):
        ensure_within(path, _directory(context), label="environment")
        raw = path.read_bytes()
        files[path.stem.removeprefix("env-")] = (path, raw)
        digest.update(b"\0" + path.name.encode("utf-8") + b"\0" + raw)
    return {"manifest": document, "rawManifest": raw_manifest, "default": default,
            "files": files, "revision": digest.hexdigest()}


def environment_fingerprint(context):
    """Include every environment in registration's reviewed project snapshot."""
    return _snapshot(context)["revision"]


def validate_default_environment(context):
    snapshot = _snapshot(context)
    identity = _id(snapshot["default"])
    if identity not in snapshot["files"]:
        raise ValueError(f"Default environment file does not exist: env-{identity}.yaml")
    try:
        _parse(snapshot["files"][identity][1].decode("utf-8-sig"))
    except (ValueError, UnicodeError) as exc:
        raise ValueError(f"Default environment {identity}: {exc}") from exc
    return snapshot["revision"]


def _document(context, identity, snapshot):
    _id(identity)
    if identity not in snapshot["files"]:
        raise ValueError(f"Environment does not exist: {identity}")
    path, raw = snapshot["files"][identity]
    error, data = "", None
    content = raw.decode("utf-8-sig", errors="replace")
    try:
        # Never use the runtime loader: it expands ${VAR} and may redact values.
        parsed = _parse(raw.decode("utf-8-sig"))
        data = json.loads(json.dumps(parsed, ensure_ascii=False, default=str, allow_nan=False))
    except (ValueError, UnicodeError, TypeError, RecursionError) as exc:
        error = str(exc)
    return {"projectId": context.project_id, "id": identity, "path": str(path), "raw": content,
            "dataJson": json.dumps(data, ensure_ascii=False) if data is not None else "",
            "error": error, "revision": snapshot["revision"], "defaultEnv": snapshot["default"]}


def _view(context, snapshot):
    from dev_workbench.cli import safe_address
    rows = []
    for identity in snapshot["files"]:
        try:
            document = _document(context, identity, snapshot)
            data = json.loads(document["dataJson"]) if document["dataJson"] else {}
            http = data.get("http") or {}
            address = safe_address(http.get("base_url", "")) if isinstance(http, dict) else ""
            error = document["error"]
        except (ValueError, TypeError) as exc:
            address, error = "", str(exc)
        rows.append({"id": identity, "address": address, "isDefault": identity == snapshot["default"],
                     "error": error, "revision": snapshot["revision"]})
    return {"projectId": context.project_id, "defaultEnv": snapshot["default"],
            "revision": snapshot["revision"], "environments": rows}


def environment_view(context):
    return _view(context, _snapshot(context))


def list_environments(context):
    return environment_view(context)["environments"]


def environment_document(context, identity):
    return _document(context, identity, _snapshot(context))


def _atomic_write(path, raw, check, *, create=False):
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="wb", dir=path.parent, prefix=".environment-", suffix=".tmp", delete=False) as stream:
            temporary = Path(stream.name)
            stream.write(raw)
            stream.flush()
            os.fsync(stream.fileno())
        check()
        if create:
            # Link publishes all bytes at once and fails if an independent
            # writer created the destination after the revision check.
            os.link(temporary, path)
        else:
            os.replace(temporary, path)
    finally:
        if temporary and temporary.exists():
            temporary.unlink()


def mutate_environment(workspace, identity, payload):
    with project_lease(workspace, identity):
        context = resolve_project(workspace=Path(workspace), project=identity)
        snapshot = _snapshot(context)
        expected = payload.get("expectedRevision")
        if not isinstance(expected, str) or expected != snapshot["revision"]:
            raise ValueError("Environment revision conflict; refresh before saving")
        operation, environment = payload.get("operation"), _id(payload.get("id"))
        if operation not in {"create", "save", "copy", "delete", "default"}:
            raise ValueError("Unknown environment operation")
        exists = environment in snapshot["files"]
        if operation in {"create", "copy"}:
            if any(key.casefold() == environment.casefold() for key in snapshot["files"]):
                raise ValueError(f"Environment already exists: {environment}")
        elif not exists:
            raise ValueError(f"Environment does not exist: {environment}")

        def check():
            if _snapshot(context)["revision"] != expected:
                raise ValueError("Environment revision conflict; refresh before saving")

        path = _path(context, environment)
        if operation in {"create", "save", "copy"}:
            if operation == "copy":
                source = _id(payload.get("sourceId"))
                if source not in snapshot["files"]:
                    raise ValueError(f"Environment does not exist: {source}")
                raw = snapshot["files"][source][1]
                _parse(raw.decode("utf-8-sig"))
            else:
                content = payload.get("raw", "{}\n" if operation == "create" else None)
                if not isinstance(content, str):
                    raise ValueError("环境原始 YAML 不能为空")
                parsed = _parse(content)
                # 表单编辑回传的是整份文档的 JSON 序列化：落盘要还原成 YAML 表示，环境文档是人读资产，
                # 不能被一次保存改写成 JSON（FB-20261031-053）。
                if content.lstrip()[:1] in {"{", "["}:
                    raw = yaml.safe_dump(parsed, allow_unicode=True, sort_keys=False).encode("utf-8")
                else:
                    raw = content.encode("utf-8")
            path.parent.mkdir(parents=True, exist_ok=True)
            _atomic_write(path, raw, check, create=operation in {"create", "copy"})
        elif operation == "delete":
            if len(snapshot["files"]) <= 1:
                raise ValueError("Keep at least one environment")
            if snapshot["default"] == environment:
                raise ValueError("The default environment cannot be deleted; choose a different default first")
            check()
            path.unlink()
        else:
            _parse(snapshot["files"][environment][1].decode("utf-8-sig"))
            manifest = snapshot["manifest"]
            manifest.setdefault("execution", {})["default_env"] = environment
            raw = yaml.safe_dump(manifest, allow_unicode=True, sort_keys=False).encode("utf-8")
            _atomic_write(context.manifest_path, raw, check)
        return environment_view(project_context(context.project_dir))
