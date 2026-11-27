"""单用例执行器：前置条件、步骤、断言与逆序清理。"""
from __future__ import annotations

import json
import os
import re
from typing import Any, Dict, List, Optional
from urllib.parse import quote

from jsonschema import Draft202012Validator
from referencing import Registry
from referencing.exceptions import NoSuchResource

from security.policy import PolicyViolation, enforce_action_policy, enforce_case_policy
from testrunner.api.assert_engine import evaluate_all
from utils.case_schema import parse_action, resolve_auth_mode, validate_case
from utils.context import RunContext, resolve
from utils.logger import log

_HTTP_METHODS = {"GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"}


def _schema_refs_are_local(value):
    if isinstance(value, dict):
        for keyword in ("$ref", "$dynamicRef", "$recursiveRef"):
            reference = value.get(keyword)
            if reference is not None and (not isinstance(reference, str) or not reference.startswith("#")):
                raise ValueError("remote JSON schema references are not allowed")
        for item in value.values():
            _schema_refs_are_local(item)
    elif isinstance(value, list):
        for item in value:
            _schema_refs_are_local(item)


def _schema_error(schema, instance, label):
    """Return a redacted validation error, never resolving remote references."""
    try:
        _schema_refs_are_local(schema)
        def no_remote_schema(uri):
            raise NoSuchResource(ref=uri)
        validator = Draft202012Validator(schema, registry=Registry(retrieve=no_remote_schema))
        error = next(iter(validator.iter_errors(instance)), None)
    except Exception as exc:
        return f"{label} schema could not be validated ({type(exc).__name__})"
    if error is None:
        return None
    path = ".".join(str(part) for part in error.absolute_path) or "$"
    return f"{label} schema mismatch at {path} ({error.validator})"


def _api_response_schema(api_definition, status):
    value = api_definition.get("responseSchemaJson", "{}")
    schemas = json.loads(value) if isinstance(value, str) else value
    if not isinstance(schemas, dict) or not schemas:
        return schemas
    status_schemas = all(isinstance(key, str) and re.fullmatch(r"[1-5](?:[0-9]{2}|XX)|default", key)
                         for key in schemas)
    if not status_schemas:
        return schemas
    return schemas.get(str(status), schemas.get(f"{status // 100}XX", schemas.get("default")))


def _api_definition(case, action_spec):
    if not isinstance(action_spec, dict) or not action_spec.get("api_id"):
        return None
    definitions = case.get("_api_definitions")
    return definitions.get(action_spec["api_id"]) if isinstance(definitions, dict) else None


def _declares_response_schema(case, step) -> bool:
    """该步骤是否声明了响应 Schema（需要解码 body 才能校验与留证）。"""
    api_definition = _api_definition(case, step) if isinstance(step, dict) else None
    return isinstance(api_definition, dict) and bool(api_definition.get("responseSchemaJson"))


def _parse_action(action: str):
    return parse_action(action)


# 这些 expr 前缀不读响应体；其余（含无前缀的裸 JSON 路径）都需要解码 body。
_NON_BODY_PREFIXES = ("http_status", "header.", "db:", "page.")


def _expr_reads_body(expr: str) -> bool:
    """判断一条断言的 expr 是否读取响应体。

    ``_resolve_expr`` 把 ``body.x`` 与无前缀的 ``x`` 都当作 body 路径，
    因此除明确的非 body 前缀外，一律视为需要响应体。
    """
    text = expr.strip()
    if not text:
        return False
    return not text.startswith(_NON_BODY_PREFIXES)


def _needs_json_body(case, step) -> bool:
    """判断某一步是否真的需要把响应体按 JSON 解析。

    只有两种情况需要：
      1) 该步骤声明了 ``extract``（要从响应体取值）；
      2) 存在作用于该 step、且 expr 读取响应体的断言。

    响应 Schema 校验不算「需要 body」：校验在响应体可解码时执行，不可解码时
    跳过（见 ``_execute_action``），不能反过来把解码强加给只断言状态码的用例。

    其余情况（只断言 http_status 或 header.*）不强制解码，避免把合法的
    非 JSON 响应（如 401 的 text/plain 提示页）误判为执行错误。
    """
    if isinstance(step, dict) and step.get("extract"):
        return True
    step_id = step.get("step_id") if isinstance(step, dict) else None
    for expected in case.get("expected", []) or []:
        if not isinstance(expected, dict):
            continue
        if not _expr_reads_body(str(expected.get("expr") or "")):
            continue
        target = expected.get("step")
        if target is None or target == step_id:
            return True
    return False


def _execute_action(action_spec, *, phase, index, http, ssh, page, ctx, api_definition=None):
    if not isinstance(action_spec, dict):
        return {"index": index, "action": str(action_spec), "status": "blocked", "error": "legacy lifecycle string is not executable"}, None, {}
    action = action_spec.get("action")
    if not isinstance(action, str) or not action.strip():
        return {"index": index, "action": action or "", "status": "blocked", "error": "structured action requires action"}, None, {}
    enforce_action_policy(action, ctx.get_runtime("env_name"), phase=phase)
    kind, method, target = _parse_action(action)
    request_data = resolve(action_spec.get("request_data", {}), ctx)
    if kind == "http" and api_definition is not None:
        try:
            request_schema = api_definition.get("requestSchemaJson", "{}")
            request_schema = json.loads(request_schema) if isinstance(request_schema, str) else request_schema
            schema_error = _schema_error(request_schema, request_data, "request")
        except (TypeError, ValueError):
            schema_error = "request schema could not be parsed"
        if schema_error:
            return {"index": index, "action": action, "status": "error", "error": schema_error}, None, request_data
    response = None
    try:
        if kind == "http" and http is not None:
            if isinstance(request_data, dict) and any(key in request_data for key in ("_path", "_query", "_headers", "_json")):
                for key, value in (request_data.get("_path") or {}).items():
                    target = target.replace("{" + key + "}", quote(str(value), safe=""))
                response = http.request(
                    method, target,
                    params=request_data.get("_query") or None,
                    headers=request_data.get("_headers") or None,
                    json=request_data.get("_json") if "_json" in request_data else None,
                )
            else:
                response = http.request(
                    method, target,
                    json=request_data if method != "GET" else None,
                    params=request_data if method == "GET" else None,
                )
        elif kind == "page" and page is not None:
            fn = page
            for attr in method.split("."):
                fn = getattr(fn, attr)
            response = fn(**(request_data or {}))
        elif kind == "ssh" and ssh is not None:
            rc, out, err = ssh.run(resolve(target, ctx))
            response = {"rc": rc, "out": out, "err": err}
        else:
            return {"index": index, "action": action, "status": "blocked", "error": "required client is unavailable"}, None, request_data
    except PolicyViolation:
        raise
    except Exception as exc:
        return {"index": index, "action": action, "status": "error", "error": str(exc)}, None, request_data
    if kind == "http" and api_definition is not None and hasattr(response, "json"):
        try:
            body = response.json()
            schema = _api_response_schema(api_definition, response.status)
            schema_error = _schema_error(schema, body, "response") if schema is not None and not getattr(response, "decode_error", None) else None
        except (TypeError, ValueError):
            schema_error = "response schema could not be parsed"
        if schema_error:
            return {"index": index, "action": action, "status": "error", "error": schema_error}, response, request_data
    return {"index": index, "action": action, "status": "success"}, response, request_data


def execute_case(
    case: Dict[str, Any], *, http=None, db=None, ssh=None, page: Optional[Any] = None,
    ctx: Optional[RunContext] = None, recorder=None, short_circuit_l1: bool = True,
    env_name: str | None = None,
) -> Dict[str, Any]:
    validate_case(case)
    if case.get("execution_model") == "pytest":
        raise ValueError("pytest data must execute through its Python implementation")
    ctx = ctx or RunContext({})
    effective_env = env_name or os.environ.get("TEST_ENV", "test")
    ctx.set_runtime("env_name", effective_env)
    enforce_case_policy(case, effective_env)
    auth_mode = resolve_auth_mode(case)
    if recorder:
        recorder.link(case.get("requirement_ids"), case.get("acceptance_criteria"))
        if hasattr(recorder, "set_auth_mode"):
            recorder.set_auth_mode(auth_mode)
    for key, value in (case.get("_params") or {}).items():
        ctx.set_param(key, value)
        # Backward compatibility: existing cases use {name} rather than {param.name}.
        ctx.set_var(key, value)

    precondition_results: List[Dict[str, Any]] = []
    cleanup_results: List[Dict[str, Any]] = []
    step_records: List[Dict[str, Any]] = []
    responses: Dict[Any, Any] = {}
    assert_results: List[Dict[str, Any]] = []
    broke_at: Any = None
    status = "success"
    primary_error: str | None = None

    try:
        for index, action in enumerate(case.get("preconditions", []) or [], 1):
            record, response, request_data = _execute_action(action, phase="preconditions", index=index, http=http, ssh=ssh, page=page, ctx=ctx)
            precondition_results.append(record)
            if response is not None and isinstance(action, dict):
                # Preconditions share the same RunContext as normal steps.
                # Their response may therefore be extracted for later steps.
                for var_name, path in (action.get("extract") or {}).items():
                    if hasattr(response, "json"):
                        from testrunner.api.jsonpath import get_path
                        value = get_path(response.json(), path)
                    else:
                        value = response.get(path) if isinstance(response, dict) else None
                    ctx.set_var(var_name, value)
            if record["status"] != "success":
                status = "error"
                primary_error = record.get("error")
                break

        if status == "success":
            for ordinal, step in enumerate(case.get("steps", []) or [], 1):
                step_id = step.get("step_id", ordinal) if isinstance(step, dict) else ordinal
                action = step.get("action", "") if isinstance(step, dict) else str(step)
                record, response, request_data = _execute_action(
                    step, phase="steps", index=step_id, http=http, ssh=ssh, page=page, ctx=ctx,
                    api_definition=_api_definition(case, step),
                )
                rec_data = {"request_data": request_data}
                if response is not None:
                    responses[step_id] = response
                    if hasattr(response, "json"):
                        # 是否需要 JSON 解码：只有步骤要提取变量，或断言引用了 body.
                        # 时才必须解码。纯文本/HTML 响应（例如 401 的 text/plain 页）
                        # 在只断言 http_status / header.* 时不应被判为解码失败——
                        # 那不是被测系统的错误，而是我们多做了不需要的工作。
                        needs_json = _needs_json_body(case, step)
                        # 声明了 response schema 的接口仍需解码：schema 校验与
                        # 证据留痕都要读到解析后的 body。但这种「为了校验而解码」
                        # 失败不升级为执行错误——解码失败只在断言真的读 body
                        # （或步骤要 extract）时才影响结论。
                        wants_body = needs_json or _declares_response_schema(case, step)
                        body = response.json() if wants_body else {}
                        decode_error = getattr(response, "decode_error", None) if needs_json else None
                        # #7 P1 修复：响应 body 解码失败时把 step 状态降级
                        # 为 error。ResponseWrapper.json() 兜底返回 {} +
                        # decode_error，旧 executor 没检查 decode_error，
                        # 导致用例被判 success——违反 #7 acceptance "非法
                        # JSON / 无法解码响应在 result 中体现为 error"。
                        # 修复后:decode_error 非空 → step status=error,
                        # primary_error 记录 decode 信息,broke_at 指向该
                        # step_id。
                        if decode_error and record.get("status") == "success":
                            record = dict(record)
                            record["status"] = "error"
                            record["error"] = f"JSON decode failed: {decode_error}"
                        response_dict: Dict[str, Any] = {
                            "status": response.status,
                            "body": body,
                        }
                        if decode_error:
                            response_dict["_decode_error"] = decode_error
                        rec_data["response"] = response_dict
                    else:
                        rec_data["response"] = response
                    for var_name, path in ((step.get("extract") or {}) if record["status"] == "success" else {}).items():
                        if hasattr(response, "json"):
                            from testrunner.api.jsonpath import get_path
                            value = get_path(response.json(), path)
                        else:
                            value = response.get(path) if isinstance(response, dict) else None
                        ctx.set_var(var_name, value)
                if record.get("error"):
                    rec_data["error"] = record["error"]
                step_records.append({"step_id": step_id, "step_name": action, "result_step": record["status"], "data": rec_data})
                if recorder:
                    recorded_step = recorder.step(action, request_data=request_data, response=rec_data.get("response"),
                                                  step_id=step_id, result_step=record["status"])
                    if record.get("error"):
                        recorded_step.fail(record["error"])
                if record["status"] != "success":
                    status = "error"
                    primary_error = record.get("error")
                    broke_at = step_id
                    break

        if status == "success":
            expected_list = case.get("expected", []) or []
            for expected in expected_list:
                step_idx = expected.get("step")
                response = responses.get(step_idx) if step_idx is not None else (list(responses.values())[-1] if responses else None)
                scope: Dict[str, Any] = {}
                if response is not None:
                    if hasattr(response, "json"):
                        scope.update(http_status=response.status, body=response.json(), headers=dict(response.raw.headers))
                    elif isinstance(response, dict) and "rc" in response:
                        scope.update(http_status=0 if response["rc"] == 0 else 1, body=response)
                if db is not None:
                    scope["db"] = db
                if page is not None:
                    scope["page"] = page
                records = evaluate_all([expected], scope, ctx, short_circuit_l1)
                assert_results.extend(records)
                if recorder:
                    for item in records:
                        recorder.assert_(item["layer"], item["expr"], item["op"], item["expected"], item["actual"], item["passed"], step_idx=step_idx)
                if not records[-1]["passed"] and records[-1]["layer"] == "L1" and short_circuit_l1:
                    broke_at = step_idx if step_idx is not None else (list(responses.keys())[-1] if responses else None)
                    break
            status = "success" if all(item["passed"] for item in assert_results) else "fail"
    finally:
        for reverse_index, action in enumerate(reversed(case.get("cleanup", []) or []), 1):
            original_index = len(case.get("cleanup", []) or []) - reverse_index + 1
            try:
                record, _, _ = _execute_action(
                    action, phase="cleanup", index=original_index, http=http, ssh=ssh, page=page, ctx=ctx,
                    api_definition=_api_definition(case, action),
                )
            except PolicyViolation as exc:
                record = {"index": original_index, "action": str(action), "status": "blocked", "error": str(exc)}
            cleanup_results.append(record)
            if record["status"] != "success" and status == "success":
                status = "error"
                primary_error = record.get("error")

    if recorder:
        recorder.precondition_results = precondition_results
        recorder.cleanup_results = cleanup_results
        recorder.broke_at = broke_at
        if status != "success":
            recorder.status = status
        if primary_error:
            recorder.error = primary_error
    if primary_error:
        log.error("用例执行异常：%s", primary_error)
    return {
        "status": status,
        "auth_mode": auth_mode,
        "steps": step_records,
        "assert_results": assert_results,
        "broke_at": broke_at,
        "precondition_results": precondition_results,
        "cleanup_results": cleanup_results,
        "error": primary_error,
    }
