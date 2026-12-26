"""Parameterized workspace CLI. Only the final JSON value is written to stdout."""
from __future__ import annotations

import argparse
from contextlib import contextmanager, redirect_stdout
from dataclasses import replace
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import threading
import time
from urllib.parse import urlsplit, urlunsplit

import yaml

from dev_workbench import CORE_ROOT, RUNTIME_ROOT


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise ValueError(message)


def parser():
    result = Parser(description="DSH test workbench: external assets, real pytest, verified evidence")
    result.add_argument("operation", choices=("init-workspace", "health", "workspace", "project", "assets", "check", "audit", "collect", "run", "history", "history-page", "artifact", "report-fingerprint", "overview", "cockpit", "automation", "save-automation", "scoped-test-asset", "scoped-product-doc-draft", "scoped-requirement-index-draft", "scoped-functional-case-draft", "import-openapi", "impact", "configure-source", "analyze-changes", "impact-suggestions", "version-plan", "credential-set", "credential", "functional-review", "engines", "create-project", "preview-project", "register-project", "remove-project", "migrate-projects", "files", "upload-begin", "upload-chunk", "upload-finish", "upload-cancel", "file-chunk", "delete-file", "environments", "environment-document", "environment-operation", "env-health", "feedback", "create-feedback", "update-feedback", "proposals", "create-proposal", "update-proposal", "revise-proposal", "create-defect", "update-defect", "update-workspace-config", "documents", "document", "document-history", "document-baseline", "document-version", "product-docs", "product-docs-baseline", "product-doc-review", "product-doc-commit", "push-branch", "create-pr", "pr-status", "pr-merge", "sync-baseline", "review-snapshot", "review-status", "confirm-product-document", "project-init-inspect", "project-init-prepare", "project-init-execute", "project-init-status", "project-init-cancel", "project-init-recovery", "project-init-resolve", "project-git", "requirement-create", "requirement-update", "requirement-versions", "module-create", "entity-patch", "write-preview", "validate-entity", "ledger-normalize", "ui-design-index", "releases", "save-release-plan", "set-release-status", "join-release-requirement"))
    result.add_argument("--workspace", required=True)
    result.add_argument("--project")
    result.add_argument("--env")
    result.add_argument("--suite", choices=("api", "workflow", "perf", "all"))
    result.add_argument("--level", choices=("P0", "P1", "P2", "all"))
    result.add_argument("--case", action="append", default=[])
    result.add_argument("--nodeid", action="append", default=[])
    result.add_argument("--keyword")
    result.add_argument("--report", choices=("json", "html", "allure"))
    result.add_argument("--output")
    result.add_argument("--rerun-failed")
    result.add_argument("--run-id")
    result.add_argument("--plan-id")
    result.add_argument("--environment-override")
    result.add_argument("--name")
    result.add_argument("--offset", type=int, default=0)
    result.add_argument("--limit", type=int, default=20)
    result.add_argument("--probe", action="store_true")
    result.add_argument("--json", action="store_true")
    result.add_argument("--input", action="store_true", help="Read the operation payload as JSON from stdin; never place credentials on argv")
    result.add_argument("--actor", default="agent:dsh", help="写入者身份，落到实体 updated_by 与 journal（默认 agent:dsh）")
    result.add_argument("--path", help="ledger-normalize 的文件路径；给了就按文件归一化，不读台账实体载荷")
    result.add_argument("--write", action="store_true", help="ledger-normalize 的 --path 模式默认 dry-run，加 --write 才落盘")
    return result


def project_row(context):
    return {"id": context.project_id, "name": str(context.manifest.get("project", {}).get("name") or context.project_id),
            "path": str(context.project_dir), "projectRoot": str(context.project_root)}


def workspace_view(workspace):
    from dev_workbench.projects import workspace_view as view
    return view(workspace)


def safe_address(value):
    if not isinstance(value, str):
        return ""
    url = urlsplit(value)
    if url.username or url.password:
        return urlunsplit((url.scheme, url.hostname or "", url.path, "", ""))
    # Environment discovery needs a service address, not authentication query parameters.
    return urlunsplit((url.scheme, url.netloc, url.path, "", ""))


def project_view(context):
    from workbench.catalog import load_catalog
    from security.paths import ensure_within
    from utils.case_schema import automation_status, canonical_case_id
    from dev_workbench.environments import list_environments
    from dev_workbench.project_settings import manifest_revision, project_conventions
    rows = list_environments(context)
    cases = []
    catalog = load_catalog(context.project_dir)
    for case in catalog.cases:
        automation = case.get("automation") or {}
        implementation = automation.get("implementation", "") if isinstance(automation, dict) else ""
        implementation_path = ensure_within(context.project_dir / implementation, context.project_dir, label="case implementation") if implementation else None
        cases.append({"caseId": canonical_case_id(str(case.get("case_id", ""))), "title": str(case.get("title", case.get("name", ""))),
                      "module": catalog.case_module(case), "suite": str(case.get("type", "api")), "priority": str(case.get("priority", "P2")),
                      "automation": automation_status(case), "source": str(case.get("_source", "")),
                      "implemented": bool(implementation_path and implementation_path.is_file())})
    from dev_workbench.automation import automation_view
    from dev_workbench.collaboration import collaboration_view
    automatic = automation_view(context)
    for case in [*automatic["apiCases"], *automatic["scenarios"]]:
        cases.append({"caseId": case["caseId"], "title": case["title"], "module": case["module"],
                      "suite": "workflow" if "steps" in case else "api", "priority": case["priority"],
                      "automation": "automated", "source": "automation", "implemented": not automatic["errors"] and case["enabled"]})
    execution = context.manifest.get("execution") or {}
    source = context.manifest.get("source")
    configured_checkout = source.get("repo") if isinstance(source, dict) else None
    checkout_path = Path(context.project_root) / configured_checkout.strip() if isinstance(configured_checkout, str) and configured_checkout.strip() else Path(context.project_root)
    return {"project": project_row(context), "environments": rows, "cases": cases,
            "sourceCheckoutPath": str(checkout_path),
            "defaultEnv": str(execution.get("default_env", "test")), "defaultSuite": str(execution.get("default_suite", "api")),
            "defaultLevel": str(execution.get("default_level", "all")), "defaultReport": str(execution.get("default_report", "json")),
            "revision": manifest_revision(context.manifest_path),
            "conventions": project_conventions(context),
            "collaboration": collaboration_view(context)}


def check_view(data):
    from security.redaction import redact
    safe = redact(data)
    return {"status": str(safe.get("status", "FAIL")), "errors": [str(value) for value in safe.get("errors", [])],
            "warnings": [str(value) for value in safe.get("warnings", [])], "notes": [str(value) for value in safe.get("notes", [])],
            "json": json.dumps(safe, ensure_ascii=False, indent=2)}


def configuration(args, context):
    import importlib.util
    from runner.run_config import RunConfig
    from security.paths import ensure_within
    execution = context.manifest.get("execution") or {}
    env = args.env or execution.get("default_env", "test")
    if args.rerun_failed:
        from runner.artifacts import find_run_directory
        previous = find_run_directory(context.output_dir, args.rerun_failed, context.project_id)
        original = run_view(previous, context.project_id)["env"]
        if not original:
            raise ValueError("Previous run has no original environment identity")
        if args.env and args.env != original:
            raise ValueError(f"Rerun must use the original environment: {original}")
        env = original
    if not isinstance(env, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]*", env):
        raise ValueError("Environment must be an environment ID")
    path = ensure_within(context.project_dir / "test_data" / f"env-{env}.yaml", context.project_dir / "test_data", label="environment")
    if not path.is_file():
        raise ValueError(f"Environment file does not exist: {path}")
    if args.rerun_failed and (args.case or args.nodeid):
        raise ValueError("--rerun-failed cannot be combined with --case or --nodeid")
    plan_id = args.plan_id
    if plan_id is not None and (not plan_id.strip() or plan_id != plan_id.strip() or len(plan_id) > 200):
        raise ValueError("--plan-id must be a non-empty identifier without surrounding whitespace (max 200 characters)")
    override = None
    if args.environment_override:
        try:
            override = json.loads(args.environment_override)
        except ValueError as exc:
            raise ValueError("--environment-override must be valid JSON") from exc
        if not isinstance(override, dict):
            raise ValueError("--environment-override must be an object")
        reason = override.get("reason")
        if not isinstance(reason, str) or len(reason.strip()) < 5:
            raise ValueError("人工放行原因至少 5 个字符")
        revision = override.get("envRevision")
        if not isinstance(revision, str) or not revision:
            raise ValueError("--environment-override requires envRevision")
        from dev_workbench.environments import environment_fingerprint
        if revision != environment_fingerprint(context):
            raise ValueError("环境已变化，请重新检测后再决定是否放行")
        at = override.get("at")
        if not isinstance(at, str) or not at:
            raise ValueError("--environment-override requires at")
        failed = override.get("failed")
        override = {"reason": reason.strip(), "envRevision": revision, "at": at,
                    "actor": str(override.get("actor") or ""),
                    "failed": failed if isinstance(failed, list) else []}
    report = args.report or execution.get("default_report", "json")
    if args.operation == "run" and report in {"html", "allure"}:
        module, package = {"html": ("pytest_html", "pytest-html"), "allure": ("allure_pytest", "allure-pytest")}[report]
        if importlib.util.find_spec(module) is None:
            raise ValueError(f"{report} report requires {package}; install runtime/requirements.txt")
    return RunConfig(context=context, env=env, suite=args.suite or execution.get("default_suite", "api"),
                     level=args.level or execution.get("default_level", "all"), report=report,
                     case_ids=tuple(dict.fromkeys(args.case)), nodeids=tuple(dict.fromkeys(args.nodeid)), keyword=args.keyword,
                     run_id=args.run_id, output=args.output, rerun_failed=args.rerun_failed, plan_id=plan_id,
                     environment_override=override)


def collection(spec):
    from dev_workbench.engines import ensure_suite
    from runner.service import build_environment, build_pytest_argv

    ensure_suite(spec.suite)
    environment = build_environment(spec)
    environment.pop("TEST_OUTPUT_DIR", None)
    with tempfile.TemporaryDirectory(prefix="dsh-test-collect-") as temporary:
        path = Path(temporary) / "collection.json"
        environment["dev_workbench_COLLECTION"] = str(path)
        result = subprocess.run([sys.executable, "-m", "pytest", *build_pytest_argv(replace(spec, report="json")), "--collect-only", "-q"],
                                cwd=spec.core_dir, env=environment, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8", errors="replace")
        if result.stdout:
            print(result.stdout, file=sys.stderr, end="")
        if result.stderr:
            print(result.stderr, file=sys.stderr, end="")
        if path.is_file():
            payload = json.loads(path.read_text(encoding="utf-8"))
        else:
            payload = {"items": [], "errors": [f"pytest collection produced no JSON document (exit {result.returncode})"]}
        return payload, 0 if result.returncode == 0 and not payload["errors"] else 2


def run_view(directory, project_id, include_case_proof=False):
    from runner.artifacts import inspect_run
    inspection = inspect_run(directory, expected={"project": project_id})
    plan_id = ""
    env_revision = ""
    environment_override = None
    try:
        manifest = json.loads((directory / "run-manifest.json").read_text(encoding="utf-8"))
        identity = manifest.get("identity", {})
        if not isinstance(identity, dict):
            identity = {}
        identity = {key: value for key, value in identity.items() if isinstance(value, str) and value}
        raw_plan = manifest.get("plan_id")
        plan_id = raw_plan if isinstance(raw_plan, str) else ""
        raw_revision = manifest.get("env_revision")
        env_revision = raw_revision if isinstance(raw_revision, str) else ""
        raw_override = manifest.get("environment_override")
        environment_override = raw_override if isinstance(raw_override, dict) else None
    except (OSError, ValueError, AttributeError):
        identity = {}
    view = {"runId": str(identity.get("run_id", directory.name)), "projectId": project_id,
            "env": str(identity.get("env", "")), "suite": str(identity.get("suite", "")), "outputDir": str(directory),
            "state": inspection["state"], "archiveComplete": inspection["archive_complete"],
            "effectivePass": inspection["effective_pass"], "errors": inspection["errors"], "planId": plan_id,
            "envRevision": env_revision, "environmentOverride": environment_override}
    if include_case_proof and inspection["archive_complete"] and inspection["effective_pass"]:
        cases = (inspection.get("result") or {}).get("cases", [])
        if len(cases) <= 1024:
            view["passedCases"] = [
                {"caseId": case["case_id"], "acceptanceCriteria": case.get("acceptance_criteria", []),
                 "requirementIds": case.get("requirement_ids", [])}
                for case in cases
                if case.get("status") in ("success", "pass_flaky") and case.get("executed") is True
                and case.get("finalized") is True and not case.get("out_of_scope", False)
            ]
    return view


def run_directories(context):
    from security.paths import ensure_within
    directories = {ensure_within(path.parent, context.output_dir, label="run directory") for path in context.output_dir.rglob("run-manifest.json")} if context.output_dir.exists() else set()
    return sorted(directories, key=lambda path: (path.stat().st_mtime_ns, str(path)), reverse=True)


def history(context):
    return [run_view(path, context.project_id) for path in run_directories(context)]


def history_page(context, offset, limit):
    if offset < 0 or not 1 <= limit <= 100:
        raise ValueError("history-page requires offset >= 0 and limit between 1 and 100")
    directories = run_directories(context)
    return {"items": [run_view(path, context.project_id) for path in directories[offset:offset + limit]],
            "offset": offset, "limit": limit, "total": len(directories)}


def artifact(args, context):
    from runner.artifacts import find_run_directory
    from security.ids import validate_run_id
    from security.paths import PathViolation, ensure_within
    run_id = validate_run_id(args.run_id)
    try:
        directory = find_run_directory(context.output_dir, run_id, context.project_id, allow_damaged=True)
        if not args.name:
            raise ValueError("--name is required for artifact")
        path = ensure_within(directory / args.name, directory, label="artifact")
    except PathViolation:
        # The shared path guard includes absolute filesystem diagnostics. Do not
        # expose them through the public evidence-reading interface.
        raise PathViolation("Artifact path must stay inside the run archive") from None
    if not path.is_file():
        raise ValueError("Artifact does not exist")
    content_type = {".json": "application/json", ".html": "text/html", ".xml": "application/xml"}.get(path.suffix, "text/plain")
    return {"name": path.relative_to(directory).as_posix(), "content": path.read_text(encoding="utf-8"), "contentType": content_type,
            "run": run_view(directory, context.project_id, include_case_proof=True)
            if path.name == "run-manifest.json" else run_view(directory, context.project_id)}


def report_fingerprint(context, run_id):
    import hashlib
    from runner.artifacts import find_run_directory
    from security.ids import validate_run_id
    from security.paths import ensure_within

    directory = find_run_directory(context.output_dir, validate_run_id(run_id), context.project_id, allow_damaged=True)
    fingerprint = hashlib.sha256()
    for name in ("run-manifest.json", "result.json", "env-check.json"):
        path = ensure_within(directory / name, directory, label="report evidence")
        fingerprint.update(name.encode("ascii") + b"\0")
        if not path.is_file():
            fingerprint.update(b"missing\0")
            continue
        with path.open("rb") as stream:
            fingerprint.update(hashlib.file_digest(stream, "sha256").digest())
    return {"fingerprint": fingerprint.hexdigest()}


def execute(args, config, cli_argv):
    from runner.service import prepare_run, run_pytest, evaluate_run_result
    from runner.artifacts import create_run, finalize_run, atomic_json
    from utils.logger import run_logging
    spec = prepare_run(config, core_dir=CORE_ROOT)
    if spec is None:
        raise ValueError("Previous run contains no failed cases to rerun")
    from dev_workbench.engines import ensure_suite

    ensure_suite(spec.suite)
    create_run(spec)
    atomic_json(spec.output_dir / "metadata.json", {"schemaVersion": 1, "argv": cli_argv,
                "executable": sys.executable, "workspaceRoot": str(Path(args.workspace).resolve()),
                "runtimeRoot": str(RUNTIME_ROOT), "projectId": spec.project, "env": spec.env,
                "suite": spec.suite, "level": spec.level, "report": spec.report,
                "caseIds": list(spec.selected_case_ids), "nodeids": list(spec.selected_nodeids), "rerunFailed": config.rerun_failed,
                "planId": spec.plan_id, "envRevision": spec.env_revision,
                "environmentOverride": spec.environment_override})
    with run_logging(spec.output_dir, spec.run_id, spec.project) as log:
        log.info("Run %s project=%s env=%s suite=%s level=%s", spec.run_id, spec.project, spec.env, spec.suite, spec.level)
        try:
            pytest_rc = run_pytest(spec)
        except KeyboardInterrupt:
            pytest_rc = 2
        except OSError as exc:
            log.error("Unable to start pytest: %s", exc)
            pytest_rc = 3
        inspection = finalize_run(spec.output_dir, pytest_rc)
        rc = evaluate_run_result(spec, pytest_rc, inspection)
    errors = list(inspection["errors"])
    if rc and not errors:
        errors.append(f"Run did not pass execution and quality gates (exit {rc})")
    return {"runId": spec.run_id, "projectId": spec.project, "env": spec.env,
            "envRevision": spec.env_revision, "outputDir": str(spec.output_dir), "exitCode": rc,
            "archiveComplete": inspection["archive_complete"], "effectivePass": inspection["effective_pass"],
            "state": inspection["state"], "errors": errors, "planId": spec.plan_id or ""}, rc


MAX_PAYLOAD_BYTES = 4 * 1024 * 1024
# 载荷读完后的静默期：调用方不关 stdin 时用它判定「已经全写完了」。
_PAYLOAD_IDLE_SECONDS = 0.35
# 首字节等待上限：调用方可能先起进程、过一会儿才写载荷（脚本、慢管道、并发启动）。
# 只等静默期会让「晚到的载荷」被当成空载荷，下游报出误导性的字段校验错误。
_PAYLOAD_START_SECONDS = 3.0


def _read_payload() -> dict:
    """从 stdin 读取 JSON 载荷，读到 EOF 或达到上限即停止。

    历史实现是 ``sys.stdin.read(MAX + 1)``：它会一直阻塞到读满 4 MiB 或遇到 EOF。
    调用方（DSH 宿主）写入载荷后若不关闭 stdin，进程会永久阻塞；实测表现为工作台
    「驾驶舱」一直停在「正在汇总选中项目…」。

    修法：把阻塞读放到后台线程，主线程最多等待 ``_PAYLOAD_IDLE_SECONDS`` 的静默期。
    线程一旦读到数据就续期；EOF 立刻结束；超时则采用已读到的内容。
    不用 ``select``：Windows 上对管道调用 select 会抛 WinError 10093。
    """
    buffer = bytearray()
    state = {"eof": False, "error": None, "last": time.monotonic()}
    # 测试与被嵌入场景可能把 stdin 换成无 .buffer 的文本流（如 StringIO）；
    # 这种流本身就是内存对象，直接同步读取即可，不需要也没有阻塞线程。
    raw = getattr(sys.stdin, "buffer", None)
    if raw is None:
        text = sys.stdin.read() or ""
        return json.loads(text) if text.strip() else {}

    def drain() -> None:
        try:
            while True:
                chunk = raw.read1(65536)
                if not chunk:
                    state["eof"] = True
                    return
                buffer.extend(chunk)
                state["last"] = time.monotonic()
                if len(buffer) > MAX_PAYLOAD_BYTES:
                    state["error"] = f"Operation payload exceeds {MAX_PAYLOAD_BYTES} bytes"
                    return
        except (OSError, ValueError, AttributeError) as exc:  # 包括管道被关闭
            state["error"] = str(exc)
        except BaseException:  # 线程内绝不外泄异常，否则会污染宿主测试进程
            state["eof"] = True

    # daemon 线程：进程可能带着一个仍阻塞在 stdin 上的读线程退出。
    # 这种情形下解释器退出会尝试再次取 stdin 缓冲锁，Windows 上抛
    # Fatal Python error（_enter_buffered_busy）。因此本函数返回后，
    # 若读线程仍存活，main() 走 os._exit 直接结束进程，跳过清理。
    worker = threading.Thread(target=drain, name="payload-reader", daemon=True)
    worker.start()
    started = time.monotonic()
    # 先给「首字节」一段宽限（_PAYLOAD_START_SECONDS），收到数据后再退回 0.35s 静默期。
    deadline = started + _PAYLOAD_START_SECONDS
    while not state["eof"] and state["error"] is None:
        if buffer:
            deadline = max(deadline, state["last"] + _PAYLOAD_IDLE_SECONDS)
        if time.monotonic() >= deadline:
            break
        time.sleep(0.02)
    _read_payload.lingering = worker.is_alive()  # type: ignore[attr-defined]
    if state["error"]:
        raise ValueError(state["error"])
    text = buffer.decode("utf-8-sig")
    if not text.strip():
        return {}
    return json.loads(text)


PROJECT_INIT_OPERATIONS = {
    "project-init-inspect": "inspect_project_init",
    "project-init-prepare": "prepare_project_init",
    "project-init-execute": "execute_project_init",
    "project-init-status": "get_project_init_status",
    "project-init-cancel": "cancel_project_init",
    "project-init-recovery": "inspect_project_init_recovery",
    "project-init-resolve": "resolve_project_init_recovery",
}

# 数据治理 P0 写协议的 7 个 operation：与其他写操作共用项目租约，但需要排队重试。
WRITE_PROTOCOL_OPERATIONS = frozenset({"requirement-create", "requirement-update", "requirement-versions", "module-create", "entity-patch", "write-preview", "validate-entity", "ledger-normalize", "join-release-requirement"})
LEGACY_PROJECT_MUTATIONS = frozenset({"product-doc-review", "product-doc-commit", "push-branch", "create-pr", "pr-merge", "sync-baseline"})
REQUIREMENT_VERSION_WRITE_ACTIONS = frozenset({"create-draft", "restore-as-draft", "approve", "activate", "recover-activation-deliveries", "ack-activation-delivery"})
WRITE_LEASE_SECONDS = 5.0
WRITE_LEASE_POLL_SECONDS = 0.05


@contextmanager
def _retrying_lease(workspace, project_id):
    """有界重试项目租约：并发写排队而不是立刻返回 busy，超时抛 LOCKED。"""
    from dev_workbench.projects import project_lease
    from workbench.io import WriteError

    deadline = time.monotonic() + WRITE_LEASE_SECONDS
    while True:
        lease = project_lease(workspace, project_id)
        try:
            lease.__enter__()
        except ValueError as error:
            busy = "正忙" in str(error) or "busy" in str(error)
            if not busy:
                raise
            if time.monotonic() >= deadline:
                raise WriteError(
                    "LOCKED",
                    f"项目 {project_id} 正忙，写租约等待超时",
                    {"projectId": project_id},
                ) from error
            time.sleep(WRITE_LEASE_POLL_SECONDS)
            continue
        try:
            yield
        finally:
            lease.__exit__(None, None, None)
        return


def _ledger_actor(args, payload: dict) -> str:
    """写者标识：``--actor`` → ``payload.actor`` → ``agent:dsh``。"""

    return str(getattr(args, "actor", "") or payload.get("actor") or "agent:dsh").strip() or "agent:dsh"


def _ledger_idempotency(payload: dict) -> str | None:
    value = payload.get("idempotencyKey")
    return str(value) if value else None


def _ledger_revision(payload: dict):
    """期望 revision：没传返回 None（不校验并发），传了必须是非负整数。"""

    if "expectedRevision" not in payload:
        return None
    value = payload.get("expectedRevision")
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        from workbench.io import WriteError

        raise WriteError(
            "VALIDATION",
            f"expectedRevision 必须是非负整数，收到 {value!r}",
            {"field": "expectedRevision", "value": value},
        )
    return value


def _ledger_cas_warning(payload: dict) -> dict:
    """没带 expectedRevision 的覆盖式更新要显式提示，避免静默覆盖。"""

    if "expectedRevision" in payload:
        return {}
    return {"warnings": ["未提供 expectedRevision：本次覆盖没有并发校验，可能覆盖他人的改动"]}


def _ledger_write(entity: str, call):
    """旧台账写操作统一信封：成功补 ``ok``，ValueError/KeyError 转可分类错误码。

    这些 operation（反馈/缺陷/方案）早于写协议，返回值是裸条目、错误是
    ``{"errors": [...]}``；Agent 无法按错误码分支。这里统一成与写协议一致的
    ``{"ok": true, **row}`` / ``WriteError`` 形态，不改变条目字段。
    """
    from workbench.io import WriteError

    try:
        row = call()
    except WriteError:
        raise
    except KeyError as error:
        raise WriteError("NOT_FOUND", f"{entity} 不存在：{error}", {"entity": entity}) from None
    except ValueError as error:
        raise WriteError("VALIDATION", str(error), {"entity": entity}) from None
    return {**row, "ok": True} if isinstance(row, dict) else row


def _write_protocol_result(operation: str, payload: dict, context, actor: str = "") -> dict:
    """执行写协议 operation；WriteError 统一转成 ``{"ok": false, ...}``。"""
    from workbench import writes

    name = (actor or payload.get("actor") or "agent:dsh")
    name = str(name).strip() or "agent:dsh"
    tool = operation.replace("-", "_")
    project = context.project_dir
    if operation == "join-release-requirement":
        from dev_workbench.releases import add_requirement_to_release
        return add_requirement_to_release(
            context,
            release_id=str(payload.get("releaseId") or ""),
            requirement_id=str(payload.get("requirementId") or ""),
            actor=name,
        )
    if operation == "requirement-create":
        return writes.create_requirement(project, payload, actor=name, tool=tool)
    if operation == "module-create":
        return writes.create_module(project, payload, actor=name, tool=tool)
    if operation == "requirement-update":
        return writes.update_requirement(project, payload, actor=name, tool=tool)
    if operation == "requirement-versions":
        versions = writes.requirement_versions
        action = str(payload.get("action") or "").strip()
        request = payload.get("request") if isinstance(payload.get("request"), dict) else {}
        if action == "recover-activation-deliveries":
            return versions.recover_activation_deliveries(project)
        if action == "ack-activation-delivery":
            return versions.acknowledge_activation_delivery(project, request)
        if action == "get":
            return versions.get_version(
                project,
                str(payload.get("requirementId") or ""),
                str(payload.get("requirementVersionId") or ""),
            )
        if action == "list":
            limit = payload.get("limit", 50)
            return versions.list_versions(
                project,
                str(payload.get("requirementId") or ""),
                cursor=payload.get("cursor") if isinstance(payload.get("cursor"), str) else None,
                limit=limit if isinstance(limit, int) and not isinstance(limit, bool) else 50,
            )
        if action == "create-draft":
            body = dict(request) if request else {key: value for key, value in payload.items() if key != "action"}
            release_id = str(body.get("releaseId") or "").strip()
            if release_id:
                from dev_workbench.releases import precheck_release_target
                precheck_release_target(context, release_id)
            result = versions.create_draft(project, body, actor=name, tool=tool)
            if not release_id or result.get("ok") is not True:
                return result
            from dev_workbench.releases import add_requirement_to_release
            from workbench.io import WriteError
            requirement_id = str(result.get("requirementId") or "").strip()
            if not requirement_id:
                return {
                    **result,
                    "releaseId": release_id,
                    "releaseJoined": False,
                    "releaseError": {
                        "code": "RELEASE_REQUIREMENT_UNKNOWN",
                        "message": "需求已保存但未返回 requirementId",
                    },
                }
            try:
                joined = add_requirement_to_release(
                    context,
                    release_id=release_id,
                    requirement_id=requirement_id,
                    actor=name,
                )
            except WriteError as error:
                return {
                    **result,
                    "releaseId": release_id,
                    "releaseJoined": False,
                    "releaseError": {"code": error.code, "message": error.message},
                }
            return {**result, "releaseId": release_id, "releaseJoined": True, "releaseRevision": joined.get("revision")}
        if action == "compare":
            return versions.compare(
                project,
                str(payload.get("fromVersionId") or ""),
                str(payload.get("toVersionId") or ""),
            )
        if action == "restore-as-draft":
            body = dict(request) if request else {key: value for key, value in payload.items() if key != "action"}
            return versions.restore_as_draft(
                project,
                str(payload.get("requirementVersionId") or ""),
                body,
                actor=name,
                tool=tool,
            )
        if action == "approve":
            body = dict(request) if request else {key: value for key, value in payload.items() if key != "action"}
            return versions.approve(
                project,
                str(payload.get("requirementVersionId") or ""),
                body,
                actor=name,
                tool=tool,
            )
        if action == "activation-preflight":
            return versions.activation_preflight(
                project,
                str(payload.get("requirementVersionId") or ""),
            )
        if action == "activate":
            body = dict(request) if request else {key: value for key, value in payload.items() if key != "action"}
            return versions.activate(
                project,
                str(payload.get("requirementVersionId") or ""),
                body,
                actor=name,
                tool=tool,
            )
        from workbench.io import WriteError
        raise WriteError(
            "VALIDATION",
            "未知需求版本 action",
            {"action": action, "allowed": ["get", "list", "create-draft", "compare", "restore-as-draft", "approve", "activation-preflight", "activate"]},
        )
    if operation == "entity-patch":
        return writes.patch_entity(
            project,
            entity=str(payload.get("entity") or ""),
            entity_id=str(payload.get("entityId") or ""),
            changes=payload.get("changes") if isinstance(payload.get("changes"), dict) else {},
            expected_revision=payload.get("expectedRevision"),
            actor=name,
            tool=tool,
            idempotency_key=payload.get("idempotencyKey"),
            force=bool(payload.get("force", False)),
        )
    if operation == "write-preview":
        return writes.preview_patch(
            project,
            entity=str(payload.get("entity") or ""),
            entity_id=str(payload.get("entityId") or ""),
            changes=payload.get("changes") if isinstance(payload.get("changes"), dict) else {},
            expected_revision=payload.get("expectedRevision"),
        )
    if operation == "ledger-normalize":
        entity = str(payload.get("entity") or "requirement").strip().lower()
        return writes.normalize_ledger(project, entity, actor=name)
    return writes.validate_entity(
        project,
        entity=str(payload.get("entity") or ""),
        entity_id=str(payload.get("entityId") or "") or None,
        changes=payload.get("changes") if isinstance(payload.get("changes"), dict) else None,
    )


def dispatch(args, argv):
    from runner.project import resolve_project
    workspace = Path(args.workspace).resolve()
    payload: dict = {}
    if args.input:
        try:
            payload = _read_payload()
        except (ValueError, UnicodeDecodeError) as error:
            if args.operation in WRITE_PROTOCOL_OPERATIONS or args.operation == "ledger-normalize":
                return {
                    "ok": False,
                    "error": {
                        "code": "VALIDATION",
                        "message": "载荷不是合法 JSON",
                        "detail": {"reason": str(error)[:300]},
                    },
                }, 0
            raise
    if not isinstance(payload, dict):
        raise ValueError("Operation payload must be an object")
    if args.input and not payload and (args.operation in WRITE_PROTOCOL_OPERATIONS or args.operation == "ledger-normalize"):
        # 空载荷不该伪装成字段校验错误（旧行为会报「entityId 不能为空」之类），
        # 那样调用方会去补字段，而真正的问题是载荷没送达。
        return {
            "ok": False,
            "error": {
                "code": "VALIDATION",
                "message": "未收到载荷：stdin 为空（或写入晚于 3 秒）",
                "detail": {"reason": "empty_payload", "hint": "启动进程后立即把 JSON 写入 stdin；只有带 --input 时才读取 stdin"},
            },
        }, 0
    if args.operation == "health":
        from dev_workbench.runtime_health import health
        return health(), 0
    if args.operation == "init-workspace":
        from dev_workbench.projects import initialize_workspace
        return initialize_workspace(workspace), 0
    if args.operation == "workspace":
        return workspace_view(workspace), 0
    if args.operation == "ledger-normalize" and args.path:
        # 按文件归一化：dry-run 只报 diff 与保留注释数，--write 才落盘；不追加 changes、不改 revision。
        from workbench.ledger_normalize import normalize_file

        return normalize_file(args.path, write=bool(args.write)), 0
    if args.operation in {"create-project", "preview-project", "register-project", "remove-project", "migrate-projects", "update-workspace-config"}:
        from dev_workbench import projects
        return getattr(projects, args.operation.replace("-", "_"))(workspace, payload), 0
    if args.operation in PROJECT_INIT_OPERATIONS:
        from dev_workbench import project_init
        operation = getattr(project_init, PROJECT_INIT_OPERATIONS[args.operation])
        return operation(workspace, payload), 0
    if args.operation == "project-git":
        from dev_workbench.project_git import project_git
        if not args.project:
            raise ValueError("project-git 需要 --project")
        return project_git(workspace, args.project, payload), 0
    if args.operation == "engines":
        from dev_workbench.engines import capabilities
        return capabilities(), 0
    if args.operation == "overview":
        from dev_workbench.overview import overview
        from workbench.io import read_snapshot
        with read_snapshot():
            return overview(workspace, payload.get("projectIds", [])), 0
    if args.operation == "cockpit":
        from dev_workbench.cockpit import cockpit
        from workbench.io import read_snapshot
        with read_snapshot():
            return cockpit(workspace), 0
    if args.operation in {"files", "upload-begin", "upload-chunk", "upload-finish", "upload-cancel", "file-chunk", "delete-file"}:
        from dev_workbench import files
        functions = {"files": "file_view", "upload-begin": "begin_upload", "upload-chunk": "upload_chunk",
                     "upload-finish": "finish_upload", "upload-cancel": "cancel_upload", "file-chunk": "read_file_chunk", "delete-file": "delete_file"}
        operation = getattr(files, functions[args.operation])
        return (operation(workspace, args.project) if args.operation == "files" else operation(workspace, args.project, payload)), 0
    if args.operation == "environment-operation":
        from dev_workbench.environments import mutate_environment
        return mutate_environment(workspace, args.project, payload), 0
    context = resolve_project(project=args.project, workspace=workspace)
    writes_or_executes = args.operation in {"functional-review", "save-automation", "credential-set", "configure-source", "create-feedback", "update-feedback",
                                            "create-proposal", "update-proposal", "revise-proposal", "create-defect", "update-defect",
                                            "analyze-changes", "impact-suggestions", "version-plan", "collect", "run", "confirm-product-document",
                                            "requirement-create", "requirement-update", "module-create", "entity-patch", "ledger-normalize", "ui-design-index",
                                            "save-release-plan", "set-release-status", "join-release-requirement"}
    writes_or_executes = writes_or_executes or args.operation in LEGACY_PROJECT_MUTATIONS
    writes_or_executes = writes_or_executes or args.operation == "requirement-versions" and str(payload.get("action") or "") in REQUIREMENT_VERSION_WRITE_ACTIONS
    writes_or_executes = writes_or_executes or args.operation == "check" and args.probe
    writes_or_executes = writes_or_executes or args.operation == "import-openapi" and payload.get("confirm", False)
    writes_or_executes = writes_or_executes or args.operation == "scoped-test-asset" and payload.get("action") == "write"
    writes_or_executes = writes_or_executes or args.operation in {"scoped-product-doc-draft", "scoped-requirement-index-draft"}
    writes_or_executes = writes_or_executes or args.operation == "scoped-functional-case-draft" and payload.get("action") == "write"
    if not writes_or_executes:
        from workbench.io import read_snapshot
        with read_snapshot():
            return dispatch_project(args, argv, workspace, payload, context)
    from dev_workbench.projects import project_lease  # noqa: F401  (保留导出给测试)
    with _retrying_lease(workspace, context.project_id):
        # Removal can win the race between initial lookup and acquiring the
        # lease. Re-read registration before importing or running project code.
        context = resolve_project(project=args.project, workspace=workspace)
        return dispatch_project(args, argv, workspace, payload, context)


def dispatch_project(args, argv, workspace, payload, context):
    if args.operation == "ui-design-index":
        from dev_workbench.ui_design import write_index
        from workbench.io import WriteError
        try:
            return write_index(context, payload), 0
        except WriteError as error:
            return {"ok": False, "error": {"code": error.code, "message": error.message, "detail": error.detail}}, 0
    if args.operation in WRITE_PROTOCOL_OPERATIONS:
        from workbench.io import WriteError
        try:
            result = _write_protocol_result(args.operation, payload, context, getattr(args, "actor", ""))
        except WriteError as error:
            return {"ok": False, "error": {"code": error.code, "message": error.message, "detail": error.detail}}, 0
        return result, 0
    if args.operation in {"environments", "environment-document"}:
        from dev_workbench.environments import environment_view, environment_document
        return (environment_view(context) if args.operation == "environments" else environment_document(context, payload.get("id", ""))), 0
    if args.operation == "env-health":
        from dev_workbench.environment_health import collect_health
        return collect_health(context, args.env or "test"), 0
    if args.operation == "project":
        return project_view(context), 0
    if args.operation == "assets":
        from dev_workbench.assets import asset_view
        return asset_view(context), 0
    if args.operation in {"releases", "save-release-plan", "set-release-status"}:
        from dev_workbench.releases import release_view, save_release_plan, set_release_status
        if args.operation == "releases":
            return release_view(context), 0
        # 页面与 Host 通过 payload 传写者身份，优先于 --actor 的默认值。
        actor = str(payload.get("actor") or _ledger_actor(args, payload))
        if args.operation == "save-release-plan":
            return save_release_plan(context, payload, actor=actor), 0
        return set_release_status(context, payload, actor=actor), 0
    if args.operation in {"documents", "document"}:
        from dev_workbench.documents import list_documents, read_document
        return (list_documents(context) if args.operation == "documents" else read_document(context, payload)), 0
    if args.operation == "document-history":
        from dev_workbench.collaboration import document_history
        return document_history(context.project_dir, payload.get("path", ""), payload.get("limit", 20)), 0
    if args.operation == "document-baseline":
        from dev_workbench.document_baseline import document_baseline
        return document_baseline(context, payload.get("path", "")), 0
    if args.operation == "document-version":
        from dev_workbench.document_baseline import document_version
        return document_version(context, payload.get("path", ""), payload.get("commit", "")), 0
    if args.operation in {"review-snapshot", "review-status", "confirm-product-document"}:
        from dev_workbench.review_snapshot import review_snapshot
        from dev_workbench.review_confirmations import confirmation_status, confirm_product_document
        if args.operation == "review-snapshot":
            snapshot = review_snapshot(context, payload.get("requirementId"))
            requirement = snapshot.pop("requirement")
            return {**snapshot, "requirementJson": json.dumps(requirement, ensure_ascii=False, sort_keys=True, default=str)}, 0
        if args.operation == "review-status":
            return confirmation_status(context, payload.get("requirementId")), 0
        return confirm_product_document(context, payload), 0
    if args.operation == "scoped-functional-case-draft":
        from dev_workbench.overview import scoped_functional_case_draft
        expected = payload.get("expectedProjectRoot")
        if not isinstance(expected, str) or Path(expected).resolve() != context.project_dir.resolve():
            raise ValueError("Functional case project scope changed")
        return scoped_functional_case_draft(context, {key: value for key, value in payload.items()
                                                     if key != "expectedProjectRoot"}), 0
    if args.operation in {"scoped-product-doc-draft", "scoped-requirement-index-draft"}:
        from dev_workbench.product_docs import create_scoped_draft, create_scoped_index_draft
        expected = payload.get("expectedProjectRoot")
        if not isinstance(expected, str) or Path(expected).resolve() != context.project_dir.resolve():
            raise ValueError("Product document project scope changed")
        writer = create_scoped_draft if args.operation == "scoped-product-doc-draft" else create_scoped_index_draft
        return writer(context, {key: value for key, value in payload.items()
                                if key != "expectedProjectRoot"}), 0
    if args.operation == "product-docs":
        from dev_workbench.product_docs import product_doc_report, render_product_docs
        report = product_doc_report(context)
        errors = [issue for module in report["modules"] for issue in module["issues"] if issue["level"] == "error"]
        # --json 输出版本规格定义的投影；人类可读模式追加每模块一行文本。
        payload_view = report if args.json else {**report, "text": render_product_docs(report)}
        return payload_view, 1 if report["errors"] or errors else 0
    if args.operation == "product-docs-baseline":
        from dev_workbench.product_docs_baseline import product_docs_baseline
        return product_docs_baseline(context), 0
    if args.operation == "product-doc-review":
        from dev_workbench.product_doc_review import review_product_document
        return review_product_document(context, payload), 0
    if args.operation == "product-doc-commit":
        from dev_workbench.product_doc_commit import commit_product_document
        return commit_product_document(context, payload), 0
    if args.operation == "push-branch":
        from dev_workbench.git_branch_push import push_current_branch
        return push_current_branch(context, payload), 0
    if args.operation == "create-pr":
        from dev_workbench.git_pr import create_pull_request
        return create_pull_request(context, payload), 0
    if args.operation == "pr-status":
        from dev_workbench.git_pr import pull_request_status
        return pull_request_status(context, payload), 0
    if args.operation == "pr-merge":
        from dev_workbench.git_pr import merge_pull_request
        return merge_pull_request(context, payload), 0
    if args.operation == "sync-baseline":
        from dev_workbench.sync_baseline import sync_baseline
        return sync_baseline(context, payload), 0
    if args.operation in {"feedback", "create-feedback", "update-feedback"}:
        from dev_workbench.assets import feedback_view
        from workbench.feedback import list_feedback, create_feedback, update_feedback_status
        if args.operation == "feedback":
            return {"feedback": [feedback_view(item) for item in list_feedback(context.project_dir)]}, 0
        actor = _ledger_actor(args, payload)
        if args.operation == "create-feedback":
            row = _ledger_write("feedback", lambda: create_feedback(
                context.project_dir,
                payload,
                actor=actor,
                idempotency_key=_ledger_idempotency(payload),
            ))
            return {**feedback_view(row), "ok": True}, 0
        row = _ledger_write("feedback", lambda: update_feedback_status(
            context.project_dir,
            payload.get("feedbackId", ""),
            payload.get("status", ""),
            payload.get("linkedRequirementId"),
            actor=actor,
            expected_revision=_ledger_revision(payload),
            idempotency_key=_ledger_idempotency(payload),
        ))
        return {**feedback_view(row), "ok": True, **_ledger_cas_warning(payload)}, 0
    if args.operation in {"proposals", "create-proposal", "update-proposal", "revise-proposal"}:
        from dev_workbench.assets import proposal_view
        from workbench.proposals import list_proposals, create_proposal, update_proposal_status, revise_proposal
        if args.operation == "proposals":
            return {"proposals": [proposal_view(item, context.project_dir) for item in list_proposals(context.project_dir)]}, 0
        actor = _ledger_actor(args, payload)
        if args.operation == "create-proposal":
            row = _ledger_write("proposal", lambda: create_proposal(
                context.project_dir,
                payload,
                actor=actor,
                idempotency_key=_ledger_idempotency(payload),
            ))
            return {**proposal_view(row, context.project_dir), "ok": True}, 0
        if args.operation == "revise-proposal":
            row = _ledger_write("proposal", lambda: revise_proposal(
                context.project_dir,
                payload.get("proposalId", ""),
                payload,
                payload.get("summary", ""),
                actor=actor,
                expected_revision=_ledger_revision(payload),
                idempotency_key=_ledger_idempotency(payload),
            ))
        else:
            row = _ledger_write("proposal", lambda: update_proposal_status(
                context.project_dir,
                payload.get("proposalId", ""),
                payload.get("status", ""),
                payload.get("linkedRequirementIds"),
                actor=actor,
                expected_revision=_ledger_revision(payload),
                idempotency_key=_ledger_idempotency(payload),
            ))
        return {**proposal_view(row, context.project_dir), "ok": True, **_ledger_cas_warning(payload)}, 0
    if args.operation in {"create-defect", "update-defect"}:
        from dev_workbench.assets import defect_view
        from workbench.defects import create_defect, update_defect_status
        actor = _ledger_actor(args, payload)
        if args.operation == "create-defect":
            row = _ledger_write("defect", lambda: create_defect(
                context.project_dir,
                payload,
                actor=actor,
                idempotency_key=_ledger_idempotency(payload),
            ))
            return {**defect_view(row, context.project_dir), "ok": True}, 0
        row = _ledger_write("defect", lambda: update_defect_status(
            context.project_dir,
            payload.get("defectId", ""),
            payload.get("status", ""),
            payload.get("regressionCaseIds"),
            actor=actor,
            expected_revision=_ledger_revision(payload),
            idempotency_key=_ledger_idempotency(payload),
        ))
        return {**defect_view(row, context.project_dir), "ok": True, **_ledger_cas_warning(payload)}, 0
    if args.operation == "functional-review":
        from dev_workbench.overview import review_functional
        return review_functional(context, payload.get("caseIds"), payload.get("reviewed")), 0
    if args.operation == "scoped-test-asset":
        from dev_workbench.test_assets import operate_test_asset
        return operate_test_asset(context, payload), 0
    if args.operation in {"automation", "save-automation", "import-openapi"}:
        from dev_workbench.automation import automation_view, save_asset, import_openapi
        if args.operation == "automation":
            return automation_view(context), 0
        if args.operation == "save-automation":
            return save_asset(context, payload.get("kind"), json.loads(payload.get("json", "{}")), payload.get("expectedRevision", "")), 0
        return import_openapi(context, payload.get("content", ""), payload.get("confirm", False), payload.get("expectedRevision", "")), 0
    if args.operation in {"credential", "credential-set"}:
        from dev_workbench.credentials import credential_view, store_credential
        from dev_workbench.impact import impact_view
        remote_url = impact_view(context)["source"].get("url", "")
        if args.operation == "credential-set":
            from dev_workbench.credentials import normalize_remote
            requested_remote = normalize_remote(payload.get("remoteUrl", ""))
            configured_remote = normalize_remote(remote_url)
            if requested_remote != configured_remote:
                raise ValueError("远端仓库配置已变化：请刷新页面后重新保存令牌")
            stored = store_credential(workspace, context.project_id, remote_url, payload.get("username", ""), payload.get("token", ""))
            # 令牌只落在系统凭据库里，资产里只留引用；不把引用写回仓库配置的话，
            # 分析时读不到 token，私有远端仓库永远取不到内容。
            from dev_workbench.impact import bind_credential
            bind_credential(context, stored.get("credentialId", ""))
            return stored, 0
        return credential_view(workspace, context.project_id, remote_url), 0
    if args.operation in {"impact", "configure-source", "analyze-changes", "impact-suggestions", "version-plan"}:
        from dev_workbench.impact import impact_view, configure_source, analyze, save_suggestions, save_plan, with_plan_runs
        if args.operation == "impact":
            view = impact_view(context)
        elif args.operation == "configure-source":
            value = json.loads(payload.get("json", "{}"))
            value["expectedRevision"] = payload.get("expectedRevision", "")
            view = configure_source(context, value)
        elif args.operation == "impact-suggestions":
            view = save_suggestions(context, payload.get("analysisId", ""), json.loads(payload.get("json", "[]")))
        elif args.operation == "version-plan":
            view = save_plan(context, json.loads(payload.get("json", "{}")), payload.get("expectedRevision", ""))
        else:
            from dev_workbench.credentials import read_credential, credential_id
            source = impact_view(context)["source"]
            analysis_source_url = source.get("url", "")
            credential = None
            if source.get("credentialId"):
                if source["credentialId"] != credential_id(workspace, context.project_id, source.get("url", "")):
                    raise ValueError("这个凭据引用不属于当前项目与该远端仓库（remote repository credential mismatch）：请重新保存令牌")
                credential = read_credential(workspace, context.project_id, source.get("url", ""))
                if credential is None:
                    raise ValueError("系统凭据库里找不到该远端仓库的令牌：请重新保存令牌")
            cache = Path(os.environ.get("TSTWB_STATE_DIR", str(Path.home() / ".dsh" / "dev-workbench" / "standalone"))) / "git"
            view = analyze(context, cache, token=(credential or {}).get("token", ""), base=payload.get("base", ""),
                           delayed=payload.get("delayed", False), username=(credential or {}).get("username") or "x-access-token",
                           expected_remote=analysis_source_url, branch_override=payload.get("branch", ""))
            if view.get("lastError") and not payload.get("delayed"):
                # 交互式「手动分析」失败时必须让页面看到失败，不能提示「已保存」。
                # 宿主每日检查(delayed)保持正常返回：它依赖返回体里的 lastError 安排 5 分钟后的重试。
                raise ValueError(f"影响分析未完成：{view['lastError']}")
        return with_plan_runs(context, view), 0
    if args.operation == "history":
        return history(context), 0
    if args.operation == "history-page":
        # 宿主经 stdin 传分页参数（与其它 operation 一致）；命令行 --offset/--limit 仅作兜底。
        offset = payload.get("offset", args.offset)
        limit = payload.get("limit", args.limit)
        try:
            offset = int(offset)
            limit = int(limit)
        except (TypeError, ValueError) as exc:
            raise ValueError("history-page 需要整数 offset 与 limit") from exc
        return history_page(context, offset, limit), 0
    if args.operation == "artifact":
        return artifact(args, context), 0
    if args.operation == "report-fingerprint":
        return report_fingerprint(context, args.run_id), 0
    if args.operation == "check":
        from workbench.project import doctor
        data = doctor(context.manifest_path, env=args.env, probe=args.probe)
        return check_view(data), 2 if data["status"] == "FAIL" else 0
    if args.operation == "audit":
        from workbench.catalog import audit, apply_gates
        data = audit(context.project_dir)
        failures = apply_gates(data, context.project_dir)
        errors = list(data.get("errors", [])) + list(failures)
        data.update(status="FAIL" if errors else "WARN" if data.get("warnings") else "PASS", errors=errors)
        return check_view(data), 2 if errors else 0
    config = configuration(args, context)
    if args.operation == "collect":
        from runner.service import prepare_run
        spec = prepare_run(config, core_dir=CORE_ROOT)
        if spec is None:
            raise ValueError("No failed cases available")
        from dev_workbench.engines import provider
        return provider(context).collect(spec)
    from dev_workbench.engines import provider
    return provider(context).run(args, config, argv)


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    # Clean before importing generic helpers: logger initialization can create a run.log.
    for name in list(os.environ):
        if name.startswith("TEST_"):
            del os.environ[name]
    operation = argv[0] if argv else ""
    from workbench.io import WriteError

    try:
        args = parser().parse_args(argv)
        with redirect_stdout(sys.stderr):
            payload, rc = dispatch(args, argv)
    except WriteError as exc:
        # 写协议失败一律走结构化 JSON，且 exit 0：宿主按 error.code 分类，
        # 不把可预期的冲突/冻结/校验失败当成进程崩溃。
        message = exc.message or exc.code
        print(message, file=sys.stderr)
        if operation in LEGACY_PROJECT_MUTATIONS:
            # Legacy human-operation Remote results use flat errorCode/errorMessage.
            payload, rc = {"ok": False, "errorCode": exc.code, "errorMessage": message}, 0
        else:
            payload, rc = {"ok": False, "error": {"code": exc.code, "message": exc.message, "detail": exc.detail}}, 0
    except (ValueError, OSError, TypeError, KeyError, yaml.YAMLError) as exc:
        message = "YAML document is invalid" if isinstance(exc, yaml.YAMLError) else str(exc)
        print(message, file=sys.stderr)
        payload, rc = {"errors": [message]}, 2
        if operation == "run":
            payload.update(runId="", outputDir="", exitCode=2, archiveComplete=False, effectivePass=False, state="failed")
        elif operation == "collect":
            payload["items"] = []
        elif operation in {"check", "audit"}:
            payload = check_view({"status": "FAIL", "errors": [message], "warnings": [], "notes": []})
    print(json.dumps(payload, ensure_ascii=False))
    sys.stdout.flush()
    if getattr(_read_payload, "lingering", False):
        # 调用方没有关闭 stdin，后台读线程仍阻塞在内核读取上；正常 return 会触发
        # 解释器 shutdown，Windows 上可能直接崩溃（_enter_buffered_busy）。
        # 输出已 flush，直接结束进程。
        os._exit(rc)
    return rc


if __name__ == "__main__":
    raise SystemExit(main())
