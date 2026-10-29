from __future__ import annotations

import copy
import json
import re
from pathlib import Path
from typing import Any

import yaml

from .io import write_yaml


HTTP_METHODS = {"get", "post", "put", "patch", "delete", "head", "options"}


def _load_spec(path: Path) -> dict[str, Any]:
    text = path.read_text(encoding="utf-8")
    data = json.loads(text) if path.suffix.lower() == ".json" else yaml.safe_load(text)
    if not isinstance(data, dict) or "paths" not in data:
        raise ValueError("OpenAPI 文件缺少 paths")
    return data


def _sample(schema: dict[str, Any]) -> Any:
    if "example" in schema:
        return schema["example"]
    if "default" in schema:
        return schema["default"]
    if "enum" in schema and schema["enum"]:
        return schema["enum"][0]
    kind = schema.get("type")
    if kind == "object" or "properties" in schema:
        required = set(schema.get("required") or [])
        return {k: _sample(v or {}) for k, v in (schema.get("properties") or {}).items() if k in required or "example" in (v or {})}
    if kind == "array":
        return [_sample(schema.get("items") or {})]
    if kind in {"integer", "number"}:
        return schema.get("minimum", 1)
    if kind == "boolean":
        return True
    if schema.get("format") == "date":
        return "2026-01-01"
    if schema.get("format") == "date-time":
        return "2026-01-01T00:00:00Z"
    return "sample"


def _request_body(operation: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    body = operation.get("requestBody") or {}
    content = body.get("content") or {}
    media = content.get("application/json") or next(iter(content.values()), {})
    schema = media.get("schema") or {}
    example = media.get("example")
    value = copy.deepcopy(example if example is not None else _sample(schema))
    return (value if isinstance(value, dict) else {}), list(schema.get("required") or [])


def _response_status(operation: dict[str, Any], family: str, fallback: int) -> int:
    for raw in (operation.get("responses") or {}):
        if str(raw).startswith(family):
            try:
                return int(raw)
            except ValueError:
                continue
    return fallback


def _preferred_status(operation: dict[str, Any], choices: tuple[int, ...], fallback: int) -> int:
    responses = {str(key) for key in (operation.get("responses") or {})}
    return next((status for status in choices if str(status) in responses), fallback)


def _slug(value: str) -> str:
    return re.sub(r"[^A-Za-z0-9]+", "_", value).strip("_").upper() or "API"


def generate_cases(spec_path: Path, prefix: str) -> dict[str, Any]:
    spec = _load_spec(spec_path)
    cases: list[dict[str, Any]] = []
    seq = 1
    global_security = spec.get("security")
    for path, path_item in (spec.get("paths") or {}).items():
        if not isinstance(path_item, dict):
            continue
        inherited = path_item.get("parameters") or []
        for method, operation in path_item.items():
            if method.lower() not in HTTP_METHODS or not isinstance(operation, dict):
                continue
            params = [*inherited, *(operation.get("parameters") or [])]
            request: dict[str, Any] = {"_path": {}, "_query": {}, "_headers": {}, "_json": {}}
            for param in params:
                if not isinstance(param, dict) or "$ref" in param:
                    continue
                location = param.get("in")
                name = param.get("name")
                if not name or location not in {"path", "query", "header"}:
                    continue
                if param.get("required") or location == "path":
                    request[f"_{'headers' if location == 'header' else location}"][name] = _sample(param.get("schema") or {})
            body, required_body = _request_body(operation)
            request["_json"] = body
            request = {k: v for k, v in request.items() if v}
            success_status = _response_status(operation, "2", 200)
            operation_id = operation.get("operationId") or f"{method}_{_slug(path)}"
            requirement = operation.get("x-requirement-id")
            base = {
                "case_id": f"{prefix}_{_slug(operation_id)}_{seq:03d}",
                "title": f"{operation.get('summary') or operation_id}-正常请求",
                "priority": "P1",
                "type": "api",
                "tags": ["openapi-generated", "positive"],
                "requirement_ids": [requirement] if requirement else [],
                "acceptance_criteria": operation.get("x-acceptance-criteria") or [],
                "automation": {"status": "draft", "reviewed": False},
                "preconditions": [],
                "steps": [{"step_id": 1, "action": f"{method.upper()} {path}", "request_data": request}],
                "expected": [{"layer": "L1", "expr": "http_status", "op": "eq", "value": success_status}],
                "cleanup": [],
            }
            cases.append(base)
            seq += 1
            for field in required_body:
                negative = copy.deepcopy(base)
                negative["case_id"] = f"{prefix}_{_slug(operation_id)}_{seq:03d}"
                negative["title"] = f"{operation.get('summary') or operation_id}-缺少必填字段{field}"
                negative["tags"] = ["openapi-generated", "negative", "required"]
                negative["priority"] = "P1"
                negative["steps"][0]["request_data"].get("_json", {}).pop(field, None)
                negative["expected"][0]["value"] = _preferred_status(operation, (400, 422), 400)
                cases.append(negative)
                seq += 1
            security = operation.get("security", global_security)
            if security and any(str(x).startswith(("401", "403")) for x in (operation.get("responses") or {})):
                unauthorized = copy.deepcopy(base)
                unauthorized["case_id"] = f"{prefix}_{_slug(operation_id)}_{seq:03d}"
                unauthorized["title"] = f"{operation.get('summary') or operation_id}-未鉴权"
                unauthorized["tags"] = ["openapi-generated", "negative", "auth"]
                unauthorized["steps"][0]["request_data"].pop("_headers", None)
                unauthorized["expected"][0]["value"] = _preferred_status(operation, (401, 403), 401)
                cases.append(unauthorized)
                seq += 1
    return {
        "meta": {"source": str(spec_path), "generated_by": "workbench openapi", "review_required": True},
        "cases": cases,
    }


def write_generated(spec_path: Path, output: Path, prefix: str, force: bool = False) -> int:
    if output.exists() and not force:
        raise FileExistsError(f"输出已存在: {output}（使用 --force 才可覆盖）")
    data = generate_cases(spec_path, prefix)
    write_yaml(output, data)
    return len(data["cases"])
