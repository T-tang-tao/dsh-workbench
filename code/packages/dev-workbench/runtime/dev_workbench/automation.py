"""External API assets and their compilation into the existing pytest case DSL."""
from __future__ import annotations

from contextlib import contextmanager
from copy import deepcopy
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile
from typing import Any

import yaml
from jsonschema import Draft202012Validator

from security.paths import ensure_within
from utils.case_schema import HTTP_METHODS, validate_case


_KINDS = {"api": ("apis", "apis", "automation/apis.yaml"),
          "api-case": ("api_cases", "apiCases", "automation/api-cases.yaml"),
          "scenario": ("scenarios", "scenarios", "automation/scenarios.yaml")}


def _path(context, kind):
    field, _, default = _KINDS[kind]
    raw = (context.manifest.get("assets") or {}).get(field, default)
    if not isinstance(raw, str) or not raw.strip() or Path(raw).is_absolute():
        raise ValueError(f"assets.{field} must be a relative project YAML path")
    path = ensure_within(context.project_dir / raw, context.project_dir, label=f"assets.{field}")
    if path.suffix.lower() not in {".yaml", ".yml", ".json"}:
        raise ValueError(f"assets.{field} must be YAML or JSON")
    return path


def automation_case_paths(project_dir: Path):
    from runner.project import project_context
    if not (Path(project_dir) / "TEST_PROJECT.yaml").is_file():
        return []
    context = project_context(Path(project_dir))
    return [_path(context, kind) for kind in ("api-case", "scenario")]


def _read(context):
    rows, hashes = {}, []
    paths = [_path(context, kind) for kind in _KINDS]
    if len(set(paths)) != len(paths):
        raise ValueError("automation assets must use separate files")
    for kind, path in zip(_KINDS, paths):
        _, field, _ = _KINDS[kind]
        data = path.read_bytes() if path.exists() else b""
        hashes.append([path.relative_to(context.project_dir).as_posix(), hashlib.sha256(data).hexdigest()])
        parsed = yaml.safe_load(data.decode("utf-8-sig")) if data else {}
        entries = parsed.get(field, []) if isinstance(parsed, dict) else parsed
        if not isinstance(entries, list) or any(not isinstance(row, dict) for row in entries):
            raise ValueError(f"{path.name}: {field} must be an array of objects")
        rows[field] = entries
    return rows, hashlib.sha256(json.dumps(hashes).encode()).hexdigest()


def _string(value, field, *, required=False):
    if not isinstance(value, str) or (required and not value.strip()):
        raise ValueError(f"{field} must be {'a nonempty' if required else 'a'} string")
    return value.strip()


def _identity(value, field):
    identity = _string(value, field, required=True)
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}", identity):
        raise ValueError(f"{field} must be a stable ID using letters, digits, dot, underscore, colon or hyphen")
    return identity


def _json(value, field, expected):
    try:
        parsed = json.loads(value) if isinstance(value, str) else value
    except (ValueError, TypeError) as exc:
        raise ValueError(f"{field} must contain valid JSON") from exc
    if not isinstance(parsed, expected):
        raise ValueError(f"{field} must contain a JSON {expected.__name__}")
    return parsed


def _ids(value, field):
    if not isinstance(value, list) or any(not isinstance(item, str) or not item.strip() for item in value):
        raise ValueError(f"{field} must be an array of IDs")
    return list(dict.fromkeys(item.strip() for item in value))


def _api(row):
    row = deepcopy(row)
    for field in ("id", "name", "method", "path"):
        _string(row.get(field), field, required=True)
    row["id"] = _identity(row["id"], "api.id")
    row["method"] = row["method"].upper()
    if row["method"] not in HTTP_METHODS:
        raise ValueError("API method is unsupported")
    if not row["path"].startswith("/") or any(char.isspace() for char in row["path"]):
        raise ValueError("API path must start with / and contain no whitespace")
    for field in ("requestSchemaJson", "responseSchemaJson"):
        parsed = _json(row.get(field, "{}"), field, dict)
        # Response schemas may be keyed by HTTP status, while a request is one schema.
        schemas = parsed.values() if field == "responseSchemaJson" and parsed and all(re.fullmatch(r"[1-5][0-9X]{2}|default", key) for key in parsed) else [parsed]
        for schema in schemas:
            try:
                Draft202012Validator.check_schema(schema)
                _ensure_local_schema_refs(schema)
            except Exception as exc:
                raise ValueError(f"{field}: invalid JSON schema") from exc
        row[field] = json.dumps(parsed, ensure_ascii=False)
    row.setdefault("module", "")
    row.setdefault("source", "manual")
    if not isinstance(row.get("deprecated", False), bool):
        raise ValueError("api.deprecated must be boolean")
    row.setdefault("deprecated", False)
    return row


def _ensure_local_schema_refs(value):
    """Schema references must stay within the saved document; never resolve URLs."""
    if isinstance(value, dict):
        for keyword in ("$ref", "$dynamicRef", "$recursiveRef"):
            reference = value.get(keyword)
            if reference is not None and (not isinstance(reference, str) or not reference.startswith("#")):
                raise ValueError("JSON schema only supports local references")
        for item in value.values():
            _ensure_local_schema_refs(item)
    elif isinstance(value, list):
        for item in value:
            _ensure_local_schema_refs(item)


def _case(row):
    row = deepcopy(row)
    row["caseId"] = _identity(row.get("caseId"), "caseId")
    _string(row.get("title"), "title", required=True)
    row.setdefault("module", "")
    row["priority"] = str(row.get("priority", "P2")).upper()
    if row["priority"] not in {"P0", "P1", "P2", "P3"}:
        raise ValueError("priority must be P0, P1, P2 or P3")
    for field in ("reviewed", "enabled"):
        if not isinstance(row.get(field, False if field == "reviewed" else True), bool):
            raise ValueError(f"{field} must be boolean")
        row.setdefault(field, False if field == "reviewed" else True)
    for field in ("requirementIds", "functionalCaseIds"):
        row[field] = _ids(row.get(field, []), field)
    return row


def _step(row, apis, ordinal):
    if not isinstance(row, dict):
        raise ValueError("scenario steps must be objects")
    identity = _identity(row.get("id", f"step-{ordinal}"), "step.id")
    api_id = _string(row.get("apiId"), "apiId", required=True)
    if api_id not in apis:
        raise ValueError(f"API does not exist (missing): {api_id}")
    api = apis[api_id]
    request = _json(row.get("inputJson", "{}"), f"{identity}.inputJson", dict)
    invalid = set(request) - {"_path", "_query", "_headers", "_json", "auth"}
    if invalid:
        raise ValueError(f"{identity}.inputJson supports _path, _query, _headers, _json and auth; unknown: {sorted(invalid)}")
    for field in ("_path", "_query", "_headers"):
        if field in request and not isinstance(request[field], dict):
            raise ValueError(f"{identity}.inputJson.{field} must be an object")
    # Auth belongs to the case, never to requests sent over the wire.
    request.pop("auth", None)
    required_paths = set(re.findall(r"\{([^{}]+)\}", api["path"]))
    if not required_paths.issubset(request.get("_path", {})):
        raise ValueError(f"{identity}.inputJson._path must supply path parameters: {sorted(required_paths)}")
    extracts = _json(row.get("extractsJson", "{}"), f"{identity}.extractsJson", dict)
    for name, expression in list(extracts.items()):
        if not isinstance(expression, str) or not re.fullmatch(r"(?:\$\.)?[A-Za-z0-9_-]+(?:\[\d+\]|\.[A-Za-z0-9_-]+)*", expression):
            raise ValueError(f"{identity}.extractsJson supports dot paths and numeric array indexes")
        extracts[name] = expression[2:] if expression.startswith("$.") else expression
    assertions = _json(row.get("assertionsJson", "[]"), f"{identity}.assertionsJson", list)
    step = {"step_id": identity, "api_id": api["id"], "action": f"{api['method']} {api['path']}",
            "request_data": request, "extract": extracts}
    expected = []
    for assertion in assertions:
        if not isinstance(assertion, dict):
            raise ValueError(f"{identity}.assertionsJson entries must be objects")
        if assertion.get("op", "eq") not in {"exists", "not_exists"} and "value" not in assertion:
            raise ValueError(f"{identity}.assertionsJson entries require value (the executor assertion contract)")
        expected.append({**assertion, "step": identity})
    return step, expected


def compile_case(row, apis, *, scenario=False):
    """Resolve references before collection, retaining definitions in the evidence digest."""
    row = _case(row)
    raw_steps = row.get("steps", []) if scenario else [{**row, "id": "request"}]
    cleanup = row.get("cleanupSteps", []) if scenario else []
    if not isinstance(raw_steps, list) or not raw_steps or not isinstance(cleanup, list):
        raise ValueError(f"{row['caseId']}: scenario must contain steps and cleanupSteps arrays")
    variables = _json(row.get("variablesJson", "{}"), "variablesJson", dict)
    available_variables = set(variables)
    steps, expected = [], []
    used = {}
    for index, raw in enumerate(raw_steps, 1):
        step, assertions = _step(raw, apis, index)
        _validate_variables(step["request_data"], available_variables)
        available_variables.update(step["extract"])
        _validate_variables(assertions, available_variables)
        steps.append(step)
        expected.extend(assertions)
        used[raw["apiId"]] = apis[raw["apiId"]]
    cleanups = []
    for index, raw in enumerate(cleanup, 1):
        step, assertions = _step(raw, apis, index)
        _validate_variables(step["request_data"], available_variables)
        if assertions:
            raise ValueError("cleanupSteps do not support assertions; add a verification step instead")
        if step["extract"]:
            raise ValueError("cleanupSteps do not support response extraction; extract values in a scenario step first")
        cleanups.append(step)
        used[raw["apiId"]] = apis[raw["apiId"]]
    case = {"case_id": row["caseId"], "title": row["title"], "module": row["module"], "priority": row["priority"],
            "type": "workflow" if scenario else "api", "steps": steps, "expected": expected, "cleanup": cleanups,
            "requirement_ids": row["requirementIds"], "functional_case_ids": row["functionalCaseIds"],
            "_params": variables, "_api_definitions": used,
            # 未评审或已停用的用例属「本轮范围外」：pytest 仍会跳过它，
            # 但它不计 p0_skipped、不否决门禁，只在摘要里单列披露。
            "out_of_scope": not (row["reviewed"] and row["enabled"]),
            "automation": {"status": "automated" if row["reviewed"] and row["enabled"] else "draft"}}
    input_data = _json(row.get("inputJson", "{}"), "inputJson", dict)
    case["auth"] = input_data.get("auth", row.get("auth", "authenticated"))
    validate_case(case)
    return case


def _validate_variables(value, available):
    if isinstance(value, dict):
        for item in value.values():
            _validate_variables(item, available)
    elif isinstance(value, list):
        for item in value:
            _validate_variables(item, available)
    elif isinstance(value, str):
        for token in re.findall(r"\{([^{}]+)\}", value):
            name = token[8:].strip() if token.startswith("extract ") else token
            if name in available or name in {"uuid", "ts"} or re.fullmatch(r"today(?:[+-]\d+)?", name) or name.startswith(("env.", "runtime.", "faker.")):
                continue
            if name.startswith("param.") and name[6:] in available:
                continue
            raise ValueError(f"Undefined or forward variable reference: {name}")


def _validated(rows):
    apis, cases, scenarios, errors = [], [], [], []
    api_ids, case_ids = set(), set()
    for raw in rows["apis"]:
        try:
            row = _api(raw)
            if row["id"] in api_ids:
                raise ValueError(f"duplicate API ID: {row['id']}")
            api_ids.add(row["id"])
            apis.append(row)
        except (ValueError, TypeError) as exc:
            errors.append(str(exc))
    index = {row["id"]: row for row in apis}
    for field, target in (("apiCases", cases), ("scenarios", scenarios)):
        for raw in rows[field]:
            try:
                row = _case(raw)
                if row["caseId"] in case_ids:
                    raise ValueError(f"duplicate automation case ID: {row['caseId']}")
                compile_case(row, index, scenario=field == "scenarios")
                case_ids.add(row["caseId"])
                target.append(row)
            except (ValueError, TypeError) as exc:
                errors.append(f"{raw.get('caseId', field)}: {exc}")
    return {"apis": apis, "apiCases": cases, "scenarios": scenarios}, errors


def automation_view(context):
    try:
        rows, revision = _read(context)
        normalized, errors = _validated(rows)
        # Keep malformed rows visible so engineers can repair external assets.
        return {"projectId": context.project_id, **(rows if errors else normalized), "revision": revision, "errors": errors, "warnings": []}
    except (OSError, ValueError, yaml.YAMLError) as exc:
        return {"projectId": context.project_id, "apis": [], "apiCases": [], "scenarios": [],
                "revision": "", "errors": [str(exc)], "warnings": []}


def validate_automation(context):
    return automation_view(context)


@contextmanager
def _write_lock(context):
    path = context.project_dir / ".dev-workbench-automation.lock"
    try:
        descriptor = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    except FileExistsError as exc:
        raise ValueError("Automation assets are being changed; retry after the current save") from exc
    try:
        os.close(descriptor)
        yield
    finally:
        path.unlink(missing_ok=True)


def _atomic_write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    content = json.dumps(value, ensure_ascii=False, indent=2) if path.suffix == ".json" else yaml.safe_dump(value, allow_unicode=True, sort_keys=False)
    descriptor, temporary = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as stream:
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        Path(temporary).unlink(missing_ok=True)


def _write_rows(context, kind, rows, revision):
    if _read(context)[1] != revision:
        raise ValueError("Asset revision changed while saving; refresh before saving")
    path = _path(context, kind)
    _, field, _ = _KINDS[kind]
    existing = yaml.safe_load(path.read_text(encoding="utf-8-sig")) if path.exists() else {}
    document = existing if isinstance(existing, dict) else {}
    _atomic_write(path, {**document, field: rows[field]})


def save_asset(context, kind, payload, expected_revision=""):
    if kind not in _KINDS or not isinstance(payload, dict):
        raise ValueError("kind must be api, api-case or scenario and payload must be an object")
    with _write_lock(context):
        rows, revision = _read(context)
        if expected_revision and expected_revision != revision:
            raise ValueError("Asset revision changed; refresh before saving (revision conflict)")
        _, field, _ = _KINDS[kind]
        identity_field = "id" if kind == "api" else "caseId"
        row = _api(payload) if kind == "api" else _case(payload)
        matched = [index for index, item in enumerate(rows[field]) if item.get(identity_field) == row[identity_field]]
        if len(matched) > 1:
            raise ValueError("Cannot update duplicate identities; repair the external asset first")
        if matched:
            rows[field][matched[0]] = row
        else:
            rows[field].append(row)
        _, errors = _validated(rows)
        if errors:
            raise ValueError("; ".join(errors))
        _write_rows(context, kind, rows, revision)
    return automation_view(context)


def delete_asset(context, kind, identity, expected_revision=""):
    if kind not in _KINDS:
        raise ValueError("kind must be api, api-case or scenario")
    with _write_lock(context):
        rows, revision = _read(context)
        if expected_revision and expected_revision != revision:
            raise ValueError("Asset revision changed; refresh before deleting")
        _, field, _ = _KINDS[kind]
        if kind == "api":
            referenced = [row.get("caseId") for row in rows["apiCases"] if row.get("apiId") == identity]
            referenced += [row.get("caseId") for row in rows["scenarios"] if any(step.get("apiId") == identity for step in [*row.get("steps", []), *row.get("cleanupSteps", [])])]
            if referenced:
                raise ValueError(f"API {identity} is referenced by: {', '.join(referenced)}")
        key = "id" if kind == "api" else "caseId"
        if not any(row.get(key) == identity for row in rows[field]):
            raise ValueError(f"Asset does not exist: {identity}")
        rows[field] = [row for row in rows[field] if row.get(key) != identity]
        _, errors = _validated(rows)
        if errors:
            raise ValueError("; ".join(errors))
        _write_rows(context, kind, rows, revision)
    return automation_view(context)


def _resolve_refs(value, document, trail=()):
    if isinstance(value, list):
        return [_resolve_refs(item, document, trail) for item in value]
    if not isinstance(value, dict):
        return value
    if "$ref" in value:
        ref = value["$ref"]
        if not isinstance(ref, str) or not ref.startswith("#/"):
            raise ValueError("OpenAPI only supports local $ref references")
        if ref in trail:
            raise ValueError(f"OpenAPI recursive schema is unsupported: {ref}")
        target = document
        try:
            for part in ref[2:].split("/"):
                target = target[part.replace("~1", "/").replace("~0", "~")]
        except (KeyError, TypeError) as exc:
            raise ValueError(f"OpenAPI reference does not exist: {ref}") from exc
        resolved = _resolve_refs(target, document, (*trail, ref))
        if not isinstance(resolved, dict):
            raise ValueError(f"OpenAPI reference must resolve to an object: {ref}")
        return {**resolved, **{key: _resolve_refs(item, document, trail) for key, item in value.items() if key != "$ref"}}
    return {key: _resolve_refs(item, document, trail) for key, item in value.items()}


def _content_schema(content):
    if not content:
        return {}
    if not isinstance(content, dict):
        raise ValueError("OpenAPI content must be an object")
    media = next((item for key, item in content.items() if key == "application/json" or key.endswith("+json")), None)
    if media is None:
        raise ValueError("OpenAPI non-JSON content is unsupported by the API executor")
    if not isinstance(media, dict):
        raise ValueError("OpenAPI media type must be an object")
    return media.get("schema", {})


def _openapi_rows(content):
    document = yaml.safe_load(content) if isinstance(content, str) else content
    if not isinstance(document, dict) or not str(document.get("openapi", "")).startswith("3."):
        raise ValueError("OpenAPI 3.x document is required")
    paths = document.get("paths")
    if not isinstance(paths, dict):
        raise ValueError("OpenAPI paths must be an object")
    rows, seen = [], set()
    for path, raw in paths.items():
        item = _resolve_refs(raw, document)
        if not isinstance(item, dict):
            raise ValueError(f"OpenAPI path item is invalid: {path}")
        for method, operation in item.items():
            if not isinstance(method, str):
                raise ValueError("OpenAPI path item keys must be strings")
            if method.upper() not in HTTP_METHODS:
                if method in {"parameters", "summary", "description", "servers"} or method.startswith("x-"):
                    continue
                raise ValueError(f"Unsupported OpenAPI path operation: {method}")
            if not isinstance(operation, dict):
                raise ValueError(f"OpenAPI operation must be an object: {method} {path}")
            if operation.get("callbacks"):
                raise ValueError("OpenAPI callbacks are unsupported")
            identity = operation.get("operationId") or "api-" + hashlib.sha256(f"{method.upper()} {path}".encode()).hexdigest()[:16]
            if identity in seen:
                raise ValueError(f"duplicate OpenAPI operationId: {identity}")
            seen.add(identity)
            properties = {}
            required_groups = []
            path_parameters, operation_parameters = item.get("parameters", []), operation.get("parameters", [])
            if not isinstance(path_parameters, list) or not isinstance(operation_parameters, list):
                raise ValueError("OpenAPI path and operation parameters must be arrays")
            parameters = [*path_parameters, *operation_parameters]
            for parameter in parameters:
                if not isinstance(parameter, dict) or parameter.get("in") not in {"path", "query", "header"}:
                    raise ValueError("OpenAPI parameter must be a path, query or header parameter")
                if not isinstance(parameter.get("name"), str) or not parameter["name"].strip() or "content" in parameter:
                    raise ValueError("OpenAPI parameter requires name and schema")
                field = {"path": "_path", "query": "_query", "header": "_headers"}[parameter["in"]]
                group = properties.setdefault(field, {"type": "object", "properties": {}})
                group["properties"][parameter["name"]] = parameter.get("schema", {})
                if parameter.get("required"):
                    group.setdefault("required", []).append(parameter["name"])
                    if field not in required_groups:
                        required_groups.append(field)
            body = operation.get("requestBody")
            if body:
                if not isinstance(body, dict):
                    raise ValueError("OpenAPI requestBody must be an object")
                properties["_json"] = _content_schema(body.get("content"))
                if body.get("required") is True:
                    required_groups.append("_json")
            responses = operation.get("responses")
            if not isinstance(responses, dict) or not responses:
                raise ValueError(f"OpenAPI operation requires responses: {identity}")
            response_schemas = {str(status): _content_schema(response.get("content")) for status, response in responses.items() if isinstance(response, dict)}
            if len(response_schemas) != len(responses):
                raise ValueError(f"OpenAPI response must be an object: {identity}")
            rows.append(_api({"id": identity, "name": operation.get("summary") or identity, "module": (operation.get("tags") or [""])[0],
                "method": method.upper(), "path": path, "requestSchemaJson": json.dumps({
                    "type": "object", "properties": properties,
                    **({"required": required_groups} if required_groups else {}),
                }),
                "responseSchemaJson": json.dumps(response_schemas), "source": "openapi", "deprecated": bool(operation.get("deprecated", False))}))
    return rows


def import_openapi(context, content, confirm=False, expected_revision=""):
    view = automation_view(context)
    result = {"projectId": context.project_id, "apis": [], "added": [], "changed": [], "removed": [], "conflicts": [],
              "revision": view["revision"], "applied": False, "errors": list(view["errors"])}
    try:
        incoming = _openapi_rows(content)
        current = {row["id"]: row for row in view["apis"]}
        imported = {row["id"]: row for row in incoming}
        result["apis"] = incoming
        result["added"] = sorted(set(imported) - set(current))
        result["changed"] = sorted(identity for identity in imported.keys() & current.keys() if imported[identity] != current[identity])
        result["removed"] = sorted(identity for identity, row in current.items() if row.get("source") == "openapi" and identity not in imported)
        referenced = {row.get("apiId") for row in view["apiCases"]}
        referenced.update(step.get("apiId") for row in view["scenarios"] for step in [*row.get("steps", []), *row.get("cleanupSteps", [])])
        result["conflicts"] = [f"API {identity} is referenced and cannot be removed" for identity in result["removed"] if identity in referenced]
        result["conflicts"].extend(f"API {identity} is manually maintained" for identity in result["changed"] if current[identity].get("source") != "openapi")
        manual = [row for row in view["apis"] if row.get("source") != "openapi" and row["id"] not in imported]
        merged_rows = {"apis": [*manual, *incoming], "apiCases": view["apiCases"], "scenarios": view["scenarios"]}
        _, merge_errors = _validated(merged_rows)
        result["conflicts"].extend(
            f"Import would invalidate existing automation assets: {error}" for error in merge_errors
        )
        if confirm and not result["conflicts"] and not result["errors"]:
            if not expected_revision:
                raise ValueError("Confirming an OpenAPI import requires the preview revision")
            with _write_lock(context):
                _, revision = _read(context)
                if revision != expected_revision:
                    raise ValueError("Asset revision changed; preview the import again")
                rows, _ = _read(context)
                rows["apis"] = merged_rows["apis"]
                _write_rows(context, "api", rows, revision)
            result["applied"] = True
            result["revision"] = automation_view(context)["revision"]
    except (ValueError, TypeError, KeyError, yaml.YAMLError) as exc:
        result["errors"].append(str(exc))
    return result


def compiled_cases(project_dir):
    from runner.project import project_context
    context = project_context(Path(project_dir))
    rows, _ = _read(context)
    normalized, errors = _validated(rows)
    if errors:
        raise ValueError("; ".join(errors))
    apis = {row["id"]: row for row in normalized["apis"]}
    return {str(_path(context, kind)): [(row, compile_case(row, apis, scenario=kind == "scenario")) for row in normalized[field]]
            for kind, field in (("api-case", "apiCases"), ("scenario", "scenarios"))}
