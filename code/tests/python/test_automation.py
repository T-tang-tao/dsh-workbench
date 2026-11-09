"""Automation assets remain external and execute through the real pytest pipeline."""
from __future__ import annotations

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import threading

import pytest
import yaml

from runner.project import project_context
from test_cli import assets, call


def automation():
    from dev_workbench import automation as module
    return module


def api(identity="health", path="/health"):
    return {"id": identity, "name": identity, "module": "system", "method": "GET", "path": path,
            "requestSchemaJson": "{}", "responseSchemaJson": "{}", "source": "manual", "deprecated": False}


def api_case(identity="demo_api_01", **changes):
    return {"caseId": identity, "title": "Health", "module": "system", "apiId": "health", "priority": "P1",
            "requirementIds": [], "functionalCaseIds": [], "inputJson": "{}",
            "assertionsJson": '[{"layer":"L1","expr":"http_status","op":"eq","value":200}]',
            "reviewed": True, "enabled": True, **changes}


def test_asset_roundtrip_revision_conflict_and_invalid_reference(assets):
    module = automation()
    context = project_context(assets[1])
    view = module.automation_view(context)
    assert view["apis"] == [] and not view["errors"]
    saved = module.save_asset(context, "api", api(), view["revision"])
    assert saved["apis"][0]["id"] == "health"
    with pytest.raises(ValueError, match="revision|changed|冲突"):
        module.save_asset(context, "api", api("other"), view["revision"])
    module.save_asset(context, "api-case", api_case(), saved["revision"])
    fresh = module.automation_view(context)
    assert fresh["apiCases"][0]["caseId"] == "demo_api_01"
    assert not fresh["errors"]
    before = (assets[1] / "automation/api-cases.yaml").read_bytes()
    with pytest.raises(ValueError, match="missing|不存在"):
        module.save_asset(context, "api-case", api_case("demo_api_02", apiId="absent"), fresh["revision"])
    assert (assets[1] / "automation/api-cases.yaml").read_bytes() == before


def test_openapi_preview_confirmation_local_refs_and_conflicts(assets):
    module = automation()
    context = project_context(assets[1])
    content = {"openapi": "3.0.3", "info": {"title": "Demo", "version": "1"},
               "paths": {"/health": {"get": {"operationId": "health", "responses": {"200": {"description": "ok",
                   "content": {"application/json": {"schema": {"$ref": "#/components/schemas/Health"}}}}}}}},
               "components": {"schemas": {"Health": {"type": "object", "properties": {"ok": {"type": "boolean"}}}}}}
    preview = module.import_openapi(context, json.dumps(content))
    assert preview["added"] == ["health"] and not preview["applied"]
    assert not module.automation_view(context)["apis"]
    applied = module.import_openapi(context, json.dumps(content), True, preview["revision"])
    assert applied["applied"]
    module.save_asset(context, "api-case", api_case())
    content["paths"]["/health"]["get"]["operationId"] = "renamed"
    blocked = module.import_openapi(context, json.dumps(content), True, module.automation_view(context)["revision"])
    assert blocked["conflicts"] and not blocked["applied"]
    content["paths"]["/health"]["get"]["responses"]["200"]["content"]["application/json"]["schema"] = {"$ref": "https://example.invalid/schema"}
    assert module.import_openapi(context, json.dumps(content))["errors"]


class Handler(BaseHTTPRequestHandler):
    paths = []

    def do_GET(self):
        type(self).paths.append(self.path)
        body = json.dumps({"ok": True, "id": 42}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


@pytest.fixture
def server(assets):
    Handler.paths = []
    http = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    worker = threading.Thread(target=http.serve_forever, daemon=True)
    worker.start()
    path = assets[1] / "test_data/env-alpha.yaml"
    path.write_text(yaml.safe_dump({"http": {"base_url": f"http://127.0.0.1:{http.server_port}",
        "probe": {"method": "GET", "path": "/health", "expected_status": [200]}}}), encoding="utf-8")
    yield http
    http.shutdown()
    worker.join()
    http.server_close()


def test_visual_assets_collect_execute_extract_and_keep_exact_evidence(assets, server):
    module = automation()
    context = project_context(assets[1])
    module.save_asset(context, "api", api())
    module.save_asset(context, "api", api("read", "/items/{id}"))
    module.save_asset(context, "api-case", api_case())
    module.save_asset(context, "api-case", api_case("demo_draft_01", reviewed=False))
    module.save_asset(context, "scenario", {"caseId": "demo_flow_01", "title": "Read created item", "module": "system",
        "priority": "P1", "requirementIds": [], "functionalCaseIds": [], "variablesJson": "{}", "reviewed": True,
        "enabled": True, "steps": [{"id": "create", "apiId": "health", "inputJson": "{}", "extractsJson": '{"item_id":"$.id"}',
        "assertionsJson": "[]"}, {"id": "read", "apiId": "read", "inputJson": '{"_path":{"id":"{item_id}"}}',
        "extractsJson": "{}", "assertionsJson": '[{"expr":"body.ok","op":"eq","value":true}]'}], "cleanupSteps": []})
    from workbench.catalog import audit
    from workbench.defects import defect_ledger_path
    from workbench.ledger_io import DEFAULT_LEDGER_HEADER
    from dev_workbench.assets import asset_view
    requirement_path = assets[1] / "governance/requirements.yaml"
    requirement_path.parent.mkdir()
    requirement_path.write_text(
        DEFAULT_LEDGER_HEADER + "\n" + yaml.safe_dump({"requirements": []}), encoding="utf-8"
    )
    defect_path = defect_ledger_path(assets[1])
    defect_path.parent.mkdir(parents=True)
    defect_path.write_text(yaml.safe_dump({"defects": [{
        "defect_id": "DFT-VISUAL", "title": "Health regression", "status": "resolved",
        "case_ids": ["demo_api_01"], "regression_case_ids": ["demo_flow_01"],
    }]}), encoding="utf-8")
    assert audit(assets[1])["errors"] == []
    assert asset_view(context)["errors"] == []
    process, collected = call(assets, "collect", "--suite", "all")
    assert process.returncode == 0, process.stderr
    items = {item["caseId"]: item for item in collected["items"] if item["caseId"]}
    assert set(items) == {"demo_api_01", "demo_draft_01", "demo_flow_01"}
    assert items["demo_draft_01"]["skipped"]
    process, run = call(assets, "run", "--suite", "all", "--run-id", "automation-flow", "--nodeid", items["demo_flow_01"]["nodeid"])
    assert process.returncode == 0, process.stderr
    result = json.loads((Path(run["outputDir"]) / "result.json").read_text(encoding="utf-8"))
    assert result["summary"]["executed"] == 1
    case = result["cases"][0]
    assert case["case_id"] == "demo_flow_01"
    assert case["instance_digest"] == items["demo_flow_01"]["digest"]
    assert "/items/42" in Handler.paths
    before = items["demo_flow_01"]["digest"]
    module.save_asset(context, "api", {**api("read", "/items/{id}"), "name": "Read updated"})
    _, collection = call(assets, "collect", "--suite", "all")
    assert next(item["digest"] for item in collection["items"] if item["caseId"] == "demo_flow_01") != before


def test_invalid_visual_asset_fails_collection_and_disabled_never_passes(assets, server):
    module = automation()
    context = project_context(assets[1])
    module.save_asset(context, "api", api())
    module.save_asset(context, "api-case", api_case(enabled=False))
    process, run = call(assets, "run", "--run-id", "disabled-automation", "--case", "demo_api_01")
    assert process.returncode != 0 and not run["effectivePass"]
    case_path = assets[1] / "automation/api-cases.yaml"
    case_path.write_text(yaml.safe_dump({"apiCases": [api_case(apiId="missing")]}), encoding="utf-8")
    process, collection = call(assets, "collect")
    assert process.returncode != 0 and collection["errors"]


def test_visual_failed_case_reruns_exact_instance_and_records_assertions(assets, server):
    module = automation()
    context = project_context(assets[1])
    module.save_asset(context, "api", api())
    module.save_asset(context, "api-case", api_case(assertionsJson='[{"expr":"body.id","op":"eq","value":99}]'))
    process, run = call(assets, "run", "--run-id", "api-failed", "--case", "demo_api_01")
    assert process.returncode == 1 and run["archiveComplete"], process.stderr
    evidence = json.loads((Path(run["outputDir"]) / "result.json").read_text(encoding="utf-8"))
    failed = evidence["cases"][0]
    assert failed["case_id"] == "demo_api_01" and failed["status"] == "fail"
    assert failed["steps"][0]["data"]["assert_result"][0]["expected"] == 99
    module.save_asset(context, "api-case", api_case(assertionsJson='[{"expr":"body.id","op":"eq","value":42}]'))
    process, rerun = call(assets, "run", "--run-id", "api-retry", "--rerun-failed", run["runId"])
    assert process.returncode == 0, process.stderr
    result = json.loads((Path(rerun["outputDir"]) / "result.json").read_text(encoding="utf-8"))
    assert len(result["cases"]) == 1 and result["cases"][0]["nodeid"] == failed["nodeid"]


def test_asset_delete_respects_api_references_and_stale_revision(assets):
    module = automation()
    context = project_context(assets[1])
    module.save_asset(context, "api", api())
    current = module.save_asset(context, "api-case", api_case())
    with pytest.raises(ValueError, match="referenced|引用"):
        module.delete_asset(context, "api", "health", current["revision"])
    fresh = module.delete_asset(context, "api-case", "demo_api_01", current["revision"])
    with pytest.raises(ValueError, match="revision|刷新后重试"):
        module.delete_asset(context, "api", "health", current["revision"])
    assert module.delete_asset(context, "api", "health", fresh["revision"])["apis"] == []


def test_scenario_rejects_forward_variables_missing_path_and_unknown_assertion_value(assets):
    module = automation()
    context = project_context(assets[1])
    module.save_asset(context, "api", api("read", "/items/{id}"))
    with pytest.raises(ValueError, match="_path|路径参数"):
        module.save_asset(context, "api-case", api_case(apiId="read"))
    module.save_asset(context, "api", api())
    with pytest.raises(ValueError, match="value"):
        module.save_asset(context, "api-case", api_case(assertionsJson='[{"expr":"http_status","expected":200}]'))
    with pytest.raises(ValueError, match="variable|变量"):
        module.save_asset(context, "api-case", api_case(apiId="read", inputJson='{"_path":{"id":"{later}"}}'))


def test_openapi_changed_path_cannot_break_existing_cases_on_confirmation(assets):
    module = automation()
    context = project_context(assets[1])
    document = {"openapi": "3.1.0", "paths": {"/health": {"get": {"operationId": "health", "responses": {"200": {"description": "ok"}}}}}}
    preview = module.import_openapi(context, document)
    assert module.import_openapi(context, document, True, preview["revision"])["applied"]
    module.save_asset(context, "api-case", api_case())
    original = (assets[1] / "automation/apis.yaml").read_bytes()
    document["paths"]["/items/{id}"] = document["paths"].pop("/health")
    changed = module.import_openapi(context, document, True, module.automation_view(context)["revision"])
    assert not changed["applied"] and changed["conflicts"]
    assert (assets[1] / "automation/apis.yaml").read_bytes() == original


def test_malformed_openapi_objects_report_errors_and_do_not_write_assets(assets):
    module = automation()
    context = project_context(assets[1])
    document = {"openapi": "3.1.0", "paths": {"/health": {"get": {
        "operationId": "health", "requestBody": ["invalid object"],
        "responses": {"200": {"description": "ok"}},
    }}}}
    result = module.import_openapi(context, document, True, module.automation_view(context)["revision"])
    assert result["errors"] and not result["applied"]
    assert not (assets[1] / "automation/apis.yaml").exists()


@pytest.mark.parametrize(("input_json", "missing_group"), [
    ('{"_json":{"name":"item"},"_headers":{"X-Token":"secret"}}', "_query"),
    ('{"_json":{"name":"item"},"_query":{"limit":1}}', "_headers"),
    ('{"_query":{"limit":1},"_headers":{"X-Token":"secret"}}', "_json"),
])
def test_openapi_required_request_groups_are_required_before_execution(assets, input_json, missing_group):
    from core.utils.executor import execute_case

    document = {
        "openapi": "3.1.0",
        "paths": {"/items": {"post": {
            "operationId": "create-item",
            "parameters": [
                {"name": "limit", "in": "query", "required": True, "schema": {"type": "integer"}},
                {"name": "X-Token", "in": "header", "required": True, "schema": {"type": "string"}},
            ],
            "requestBody": {"required": True, "content": {"application/json": {
                "schema": {"type": "object", "required": ["name"],
                           "properties": {"name": {"type": "string"}}},
            }}},
            "responses": {"201": {"description": "created"}},
        }}},
    }
    module = automation()
    imported = module.import_openapi(project_context(assets[1]), document)
    definition = imported["apis"][0]
    schema = json.loads(definition["requestSchemaJson"])
    assert set(schema["required"]) == {"_query", "_headers", "_json"}

    case = module.compile_case(api_case(
        apiId=definition["id"], inputJson=input_json, assertionsJson="[]"), {definition["id"]: definition})
    http = FakeHttp(FakeResponse(201, {"id": 42}))
    result = execute_case(case, http=http)

    assert result["status"] == "error"
    assert not http.calls, f"missing required {missing_group} must be rejected before sending"
    assert "request schema" in result["steps"][0]["data"]["error"].lower()


def test_cleanup_rejects_extractions_that_existing_executor_cannot_evaluate(assets):
    module = automation()
    context = project_context(assets[1])
    module.save_asset(context, "api", api())
    scenario = {**api_case("demo_business_01"), "steps": [{"id": "request", "apiId": "health"}],
                "cleanupSteps": [{"id": "cleanup", "apiId": "health", "extractsJson": '{"ignored":"id"}'}]}
    with pytest.raises(ValueError, match="cleanupSteps|清理步骤"):
        module.save_asset(context, "scenario", scenario)


class FakeResponse:
    def __init__(self, status, body):
        self.status = status
        self._body = body
        self.decode_error = None
        self.raw = type("Raw", (), {"headers": {"Content-Type": "application/json"}})()

    def json(self):
        return self._body


class FakeHttp:
    def __init__(self, *responses):
        self.responses = list(responses)
        self.calls = []

    def request(self, method, path, **kwargs):
        self.calls.append((method, path, kwargs))
        return self.responses.pop(0)


def test_visual_api_schemas_block_invalid_request_and_fail_invalid_response():
    from core.utils.executor import execute_case

    module = automation()
    definition = api()
    definition["requestSchemaJson"] = json.dumps({
        "type": "object", "required": ["_json"],
        "properties": {"_json": {"type": "object", "required": ["name"],
                                   "properties": {"name": {"type": "string"}}}},
    })
    definition["responseSchemaJson"] = json.dumps({
        "2XX": {"type": "object", "required": ["id"], "properties": {"id": {"type": "integer"}}},
        "default": {"type": "object", "required": ["error"]},
    })

    invalid_request = module.compile_case(
        api_case(inputJson='{"_json":{"name":42}}'), {"health": definition})
    http = FakeHttp(FakeResponse(200, {"id": 42}))
    result = execute_case(invalid_request, http=http)
    assert result["status"] == "error"
    assert not http.calls, "request schema mismatch must be rejected before sending"
    assert result["steps"][0]["result_step"] == "error"
    assert "request schema" in result["steps"][0]["data"]["error"].lower()

    invalid_response = module.compile_case(
        api_case(inputJson='{"_json":{"name":"item"}}'), {"health": definition})
    http = FakeHttp(FakeResponse(201, {"id": "not-an-integer"}))
    from core.utils.result_builder import CaseRecorder
    recorder = CaseRecorder("demo_api_01", "Health")
    result = execute_case(invalid_response, http=http, recorder=recorder)
    assert result["status"] == "error"
    assert result["steps"][0]["result_step"] == "error"
    assert result["steps"][0]["data"]["response"]["body"] == {"id": "not-an-integer"}
    assert "response schema" in result["steps"][0]["data"]["error"].lower()
    recorded = recorder.to_dict()["steps"][0]
    assert recorded["result_step"] == "error"
    assert recorded["data"]["response"]["body"] == {"id": "not-an-integer"}
    assert "response schema" in recorded["data"]["error"].lower()

    cleanup_api = api("cleanup", "/cleanup")
    cleanup_case = module.compile_case({
        "caseId": "demo_schema_cleanup_01", "title": "Rejected request still cleans up", "module": "system",
        "priority": "P1", "requirementIds": [], "functionalCaseIds": [], "variablesJson": "{}",
        "reviewed": True, "enabled": True,
        "steps": [{"id": "invalid", "apiId": "health", "inputJson": '{"_json":{"name":42}}'}],
        "cleanupSteps": [{"id": "cleanup", "apiId": "cleanup", "inputJson": "{}"}],
    }, {"health": definition, "cleanup": cleanup_api}, scenario=True)
    http = FakeHttp(FakeResponse(204, {}))
    result = execute_case(cleanup_case, http=http)
    assert result["status"] == "error"
    assert result["cleanup_results"][0]["status"] == "success"
    assert [call[1] for call in http.calls] == ["/cleanup"]


def test_visual_scenario_schema_validation_preserves_valid_flow():
    from core.utils.executor import execute_case

    module = automation()
    create = api("create", "/items")
    create["method"] = "POST"
    create["requestSchemaJson"] = json.dumps({
        "type": "object", "required": ["_json"],
        "properties": {"_json": {"type": "object", "required": ["name"],
                                   "properties": {"name": {"type": "string"}}}},
    })
    create["responseSchemaJson"] = json.dumps({
        "2XX": {"type": "object", "required": ["id"], "properties": {"id": {"type": "integer"}}},
        "default": {"type": "object", "required": ["error"]},
    })
    read = api("read", "/items/{id}")
    read["requestSchemaJson"] = json.dumps({
        "type": "object", "required": ["_path"],
        "properties": {"_path": {"type": "object", "required": ["id"],
                                  "properties": {"id": {"type": "integer"}}}},
    })
    read["responseSchemaJson"] = json.dumps({
        "type": "object", "required": ["ok"], "properties": {"ok": {"type": "boolean"}},
    })
    scenario = {
        "caseId": "demo_schema_flow_01", "title": "Schema-checked flow", "module": "system",
        "priority": "P1", "requirementIds": [], "functionalCaseIds": [], "variablesJson": "{}",
        "reviewed": True, "enabled": True,
        "steps": [
            {"id": "create", "apiId": "create", "inputJson": '{"_json":{"name":"item"}}',
             "extractsJson": '{"item_id":"$.id"}', "assertionsJson": "[]"},
            {"id": "read", "apiId": "read", "inputJson": '{"_path":{"id":"{item_id}"}}',
             "extractsJson": "{}", "assertionsJson": '[{"expr":"body.ok","op":"eq","value":true}]'},
        ],
        "cleanupSteps": [],
    }
    case = module.compile_case(scenario, {"create": create, "read": read}, scenario=True)
    http = FakeHttp(FakeResponse(201, {"id": 42}), FakeResponse(200, {"ok": True}))

    result = execute_case(case, http=http)

    assert result["status"] == "success"
    assert [step["result_step"] for step in result["steps"]] == ["success", "success"]
    assert http.calls[1][1] == "/items/42"


@pytest.mark.parametrize(("status", "body"), [
    (201, {"kind": "created"}),
    (202, {"kind": "accepted"}),
    (404, {"error": "missing"}),
])
def test_visual_api_selects_exact_family_and_default_response_schemas(status, body):
    from core.utils.executor import execute_case

    module = automation()
    definition = api()
    definition["responseSchemaJson"] = json.dumps({
        "201": {"type": "object", "required": ["kind"],
                "properties": {"kind": {"const": "created"}}},
        "2XX": {"type": "object", "required": ["kind"],
                "properties": {"kind": {"const": "accepted"}}},
        "default": {"type": "object", "required": ["error"]},
    })
    case = module.compile_case(api_case(assertionsJson="[]"), {"health": definition})

    result = execute_case(case, http=FakeHttp(FakeResponse(status, body)))

    assert result["status"] == "success"


def test_visual_api_schema_refs_cannot_resolve_remote_resources():
    from core.utils.executor import execute_case

    definition = api()
    definition["requestSchemaJson"] = json.dumps({
        "$ref": "https://example.invalid/request-schema",
    })
    case = automation().compile_case(api_case(), {"health": definition})
    http = FakeHttp(FakeResponse(200, {"ok": True}))

    result = execute_case(case, http=http)

    assert result["status"] == "error"
    assert not http.calls
    assert "could not be validated" in result["steps"][0]["data"]["error"]
