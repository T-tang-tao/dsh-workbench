"""Read-only readiness aggregation for registered test projects."""
from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path
from typing import Any

_URL_RE = re.compile(r"https?://[^\s]+", re.IGNORECASE)
_SECRET_RE = re.compile(r"(?i)(password|passwd|token|secret|api[_-]?key)\s*[=:]\s*[^\s,;]+")


def _safe_messages(values: Any) -> list[str]:
    """Keep diagnostics useful while avoiding URLs and inline secret values."""
    if not isinstance(values, list):
        return []
    result: list[str] = []
    for value in values:
        message = str(value)
        message = _URL_RE.sub("<url>", message)
        message = _SECRET_RE.sub(lambda match: f"{match.group(1)}=<redacted>", message)
        result.append(message)
    return result


def _check(status: str, errors: Any = None, warnings: Any = None) -> dict[str, Any]:
    return {
        "status": status,
        "errors": _safe_messages(errors),
        "warnings": _safe_messages(warnings),
    }


def build_status(
    project_id: str,
    project_dir: Path,
    doctor_report: dict[str, Any],
    audit_report: dict[str, Any],
    gate_failures: list[str],
) -> dict[str, Any]:
    """Convert existing in-memory reports into the stable status contract."""
    registration_errors: list[str] = []
    if not project_dir.is_dir():
        registration_errors.append("项目目录不存在")
    registration = _check("fail" if registration_errors else "pass", registration_errors, [])

    doctor_errors = _safe_messages(doctor_report.get("errors"))
    doctor_warnings = _safe_messages(doctor_report.get("warnings"))
    doctor_status = "fail" if doctor_errors else ("warning" if doctor_warnings else "pass")
    doctor_check = _check(doctor_status, doctor_errors, doctor_warnings)

    audit_errors = _safe_messages(audit_report.get("errors"))
    audit_warnings = _safe_messages(audit_report.get("warnings"))
    gate_messages = _safe_messages(gate_failures)
    audit_errors = list(dict.fromkeys(audit_errors + gate_messages))
    audit_status = "fail" if audit_errors else ("warning" if audit_warnings else "pass")
    audit_check = _check(audit_status, audit_errors, audit_warnings)

    checks = {"registration": registration, "doctor": doctor_check, "audit": audit_check}
    if any(item["status"] == "fail" for item in checks.values()):
        overall = "blocked"
        next_action = "修复 registration、doctor 或 audit 失败项后重试 status"
    elif any(item["status"] == "warning" for item in checks.values()):
        overall = "warning"
        next_action = "处理 doctor 或 audit 警告后再执行测试"
    else:
        overall = "ready"
        next_action = "状态检查通过，可使用 runner 执行测试"
    return {
        "schema_version": 1,
        "status": overall,
        "project": project_id,
        "checks": checks,
        "next_action": next_action,
    }


def _module_docs(project: Path, raw: Any) -> dict[str, Any]:
    from workbench.project import find_unresolved_placeholders

    if not isinstance(raw, str) or not raw.strip():
        return {"status": "missing", "path": None}
    path = (project / raw).resolve()
    if not path.is_relative_to(project.resolve()):
        return {"status": "invalid", "path": raw}
    files = sorted(path.rglob("*.md")) if path.is_dir() else ([path] if path.is_file() else [])
    if not files:
        return {"status": "missing", "path": raw}
    placeholder = re.compile(r"^\s*(?:[-*>]\s*)?(?:TODO|TBD|待补充|待填写|占位|暂无内容)(?:\s|[：:。.]|$)", re.I | re.M)
    try:
        texts = [file.read_text(encoding="utf-8") for file in files]
    except (OSError, UnicodeError):
        return {"status": "invalid", "path": raw}
    template = any(not text.strip() or find_unresolved_placeholders(text) or placeholder.search(text) for text in texts)
    return {"status": "template" if template else "ready", "path": raw}


def _module_evidence(output: Path, project_id: str, env: str, config_fingerprint: str | None) -> tuple[dict[str, list[dict[str, Any]]], list[str]]:
    """Use only scoped, hash-verified latest pointers and complete successful runs."""
    from runner.artifacts import inspect_run

    evidence: dict[str, list[dict[str, Any]]] = {}
    diagnostics: list[str] = []
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]*", env):
        return evidence, ["invalid evidence environment"]
    if not isinstance(config_fingerprint, str) or not re.fullmatch(r"[a-f0-9]{64}", config_fingerprint):
        return evidence, ["current environment has no configuration fingerprint"]
    for index_path in sorted((output / "latest").glob(f"*/{env}.json")):
        try:
            index = json.loads(index_path.read_text(encoding="utf-8"))
            directory = (output / index["path"]).resolve()
            if directory.parent != output.resolve():
                raise ValueError("latest run path escapes report directory")
            suite = index_path.parent.name
            if index.get("schema_version") != 1 or index.get("suite") != suite or index.get("env") != env:
                raise ValueError("latest index scope mismatch")
            digest = hashlib.sha256((directory / "run-manifest.json").read_bytes()).hexdigest()
            if digest != index.get("manifest_sha256"):
                raise ValueError("latest manifest digest mismatch")
            inspection = inspect_run(directory, expected={"project": project_id, "env": env, "suite": suite, "run_id": index["run_id"]}, allow_legacy=False)
            if not inspection["archive_complete"] or not inspection["effective_pass"]:
                raise ValueError("latest run is incomplete or has not effectively passed")
            environment = json.loads((directory / "env-check.json").read_text(encoding="utf-8"))
            if environment.get("probe_verified") is not True or environment.get("probe_executed") is not True:
                raise ValueError("latest environment has no verified probe evidence")
            if environment.get("config_fingerprint") != config_fingerprint:
                raise ValueError("latest environment configuration fingerprint is stale")
            for case in inspection["result"]["cases"]:
                if case.get("identity_source") == "canonical" and case.get("executed") and case.get("finalized") and case["status"] in {"success", "pass_flaky"}:
                    evidence.setdefault(case["case_id"], []).append({"run_id": index["run_id"], "case_digest": case.get("case_digest")})
        except (OSError, ValueError, KeyError, TypeError) as exc:
            diagnostics.append(f"{index_path.relative_to(output).as_posix()}: {exc}")
    return evidence, diagnostics


def module_readiness(project_id: str, project_dir: Path, env: str, *, environment: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    """Requirements own module declarations; case references own membership."""
    from utils.case_schema import automation_status, case_digest, validate_case
    from utils.data_loader import expand_case
    from utils.readiness import environment_readiness
    from workbench.catalog import _catalog_requirements_path, load_catalog
    from workbench.io import load_data
    from workbench.project import project_context

    project_dir = project_dir.resolve()
    context = project_context(project_dir)
    catalog = load_catalog(project_dir)
    data = load_data(_catalog_requirements_path(project_dir), {}) or {}
    declarations = data.get("modules", []) if isinstance(data, dict) else []
    if not isinstance(declarations, list):
        declarations = []
    modules_by_id = {}
    duplicates = set()
    for item in declarations:
        if not isinstance(item, dict) or not isinstance(item.get("module_id"), str) or not item["module_id"].strip():
            continue
        module_id = item["module_id"]
        if module_id in modules_by_id:
            duplicates.add(module_id)
        else:
            modules_by_id[module_id] = dict(item)
    modules = list(modules_by_id.values())
    req_modules = {str(req.get("requirement_id", "")): req.get("module_id") for req in catalog.requirements}
    mapped_paths = {(project_dir / item["docs"]).resolve() for item in modules if isinstance(item.get("docs"), str)}
    mapped_paths = {path for path in mapped_paths if path.is_relative_to(project_dir)}
    roots = {project_dir / "docs" / "功能模块"}
    roots.update(path.parent for path in mapped_paths)
    for root in sorted(roots):
        if root.resolve().is_relative_to(project_dir) and root.is_dir():
            for path in sorted(root.iterdir()):
                if path.resolve().is_relative_to(project_dir) and path.is_dir() and path.resolve() not in mapped_paths:
                    if path.name in modules_by_id:
                        continue
                    modules.append({"module_id": path.name, "status": "unknown", "docs": path.relative_to(project_dir).as_posix()})
    current_environment = environment if environment is not None else environment_readiness(project_dir, env)
    if current_environment.get("passed") is not True:
        evidence, archive_diagnostics = {}, ["current environment configuration is blocked"]
    else:
        evidence, archive_diagnostics = _module_evidence(context.output_dir, project_id, env, current_environment.get("config_fingerprint"))
    rows = []
    for module in modules:
        module_id = module["module_id"]
        docs = _module_docs(project_dir, module.get("docs"))
        cases = []
        for case in catalog.cases:
            references = case.get("requirement_ids", [])
            if isinstance(references, list) and any(isinstance(ref, str) and req_modules.get(ref) == module_id for ref in references):
                cases.append(case)
        automated = []
        expected_cases = []
        diagnostics = []
        invalid_cases = False
        if module_id in duplicates:
            diagnostics.append("duplicate module declaration")
        if docs["status"] in {"missing", "invalid"}:
            diagnostics.append(f"module docs {docs['status']}")
        for case in cases:
            try:
                validate_case(case, project_dir=project_dir)
                for field in ("requirement_ids", "acceptance_criteria"):
                    references = case.get(field, [])
                    if not isinstance(references, list) or any(not isinstance(ref, str) or not ref.strip() for ref in references):
                        raise ValueError(f"{field} must be an array of nonempty ID strings")
                if automation_status(case) == "automated":
                    instances = expand_case(case)
                    if not instances:
                        raise ValueError("automated case has no expanded instances")
                    automated.append(case)
                    expected_cases.extend(instances)
            except ValueError as exc:
                invalid_cases = True
                diagnostics.append(f"{case.get('case_id', '<unknown>')}: {exc}")
        valid_ids, run_ids = set(), set()
        for case in expected_cases:
            matches = evidence.get(case["case_id"], [])
            current = [item for item in matches if item["case_digest"] == case_digest(case, project_dir=project_dir)]
            if current:
                valid_ids.add(case["case_id"])
                run_ids.update(item["run_id"] for item in current)
            elif matches:
                diagnostics.append(f"{case['case_id']}: evidence case_digest is stale")
        if automated:
            diagnostics.extend(archive_diagnostics)
        evidence_status = "verified" if expected_cases and len(valid_ids) == len(expected_cases) else ("partial" if valid_ids else "missing")
        state = str(module.get("status", "unknown"))
        if module_id in duplicates or docs["status"] == "invalid" or invalid_cases:
            readiness = "blocked"
        elif state in {"deferred", "inactive", "disabled"}:
            readiness = "inactive"
        elif state == "template":
            readiness = "template"
        elif state == "unknown" or state not in {"active", "pending", "draft", "blocked"}:
            readiness = "unknown"
            diagnostics.append("module has no active declaration")
        elif state == "blocked" or docs["status"] == "missing":
            readiness = "blocked"
        elif docs["status"] == "template":
            readiness = "template"
        elif evidence_status == "verified":
            readiness = "evidence-ready"
        elif automated:
            readiness = "case-ready"
        else:
            readiness = "documented"
        rows.append({"module_id": module_id, "status": readiness, "docs": docs,
                     "cases": {"total": len(cases), "automated": len(automated)},
                     "evidence": {"status": evidence_status, "run_ids": sorted(run_ids), "case_ids": sorted(valid_ids)},
                     "diagnostics": diagnostics})
    return rows


def product_docs_section(project_dir: Path) -> dict[str, Any]:
    """产品文档检查（PD1..PD15）：只提示，不改既有 checks/status 与文案。"""
    from dev_workbench.product_docs import product_doc_report
    from workbench.project import project_context

    try:
        report = product_doc_report(project_context(project_dir))
    except Exception as exc:  # noqa: BLE001 - 产品文档是附加检查，失败只降级
        report = {"available": False, "errors": [f"产品文档检查不可用：{exc}"], "warnings": [], "modules": [],
                  "summary": {"modules": 0, "ok": 0, "draft": 0, "stale": 0, "missing": 0, "invalid": 0}}
    issues: list[dict[str, Any]] = []
    for message in report.get("errors") or []:
        issues.append({"level": "error", "code": "product-docs", "moduleId": "", "path": "", "message": str(message)})
    for module in report.get("modules") or []:
        state = str(module.get("state", ""))
        identity = str(module.get("moduleId", ""))
        path = str(module.get("docPath", ""))
        issue = {"level": "", "code": "product-docs", "moduleId": identity, "path": path, "message": ""}
        if state == "invalid":
            codes = "、".join(sorted({str(item.get("code", "")) for item in module.get("issues") or []
                                      if item.get("level") == "error"}))
            issue.update(level="error", message=f"模块 {identity} 产品文档 {path} 校验失败（{codes or 'PD'}）")
        elif state == "missing":
            issue.update(level="warning", message=f"模块 {identity} 缺少产品文档 {path}")
        elif state == "draft":
            issue.update(level="warning", message=f"模块 {identity} 产品文档 {path} 仍为 {module.get('status') or 'draft'} 状态，等待确认")
        elif state == "stale":
            details = []
            if module.get("uncoveredRequirements"):
                details.append("未覆盖基线需求 " + "、".join(str(value) for value in module["uncoveredRequirements"]))
            if module.get("unknownRequirements"):
                details.append("来源需求不在基线 " + "、".join(str(value) for value in module["unknownRequirements"]))
            details.extend(str(item.get("message", "")) for item in module.get("issues") or []
                           if item.get("level") == "warning" and item.get("code") not in {"PD6", "PD7"})
            issue.update(level="warning", message=f"模块 {identity} 产品文档 {path} " + "；".join(details))
        else:
            continue
        issues.append(issue)
    return {"available": bool(report.get("available")), "summary": report.get("summary") or {}, "issues": issues}


def status(project_id: str, project_dir: Path, *, env: str | None = None, probe: bool = False) -> dict[str, Any]:
    """Run the read-only project checks and return an aggregated report."""
    from workbench.catalog import apply_gates, audit
    from workbench.project import doctor, project_context

    doctor_report = doctor(project_dir, env=env, probe=probe)
    audit_report = audit(project_dir)
    gate_failures = apply_gates(audit_report, project_dir)
    report = build_status(project_id, project_dir, doctor_report, audit_report, gate_failures)
    report["environment"] = doctor_report.get("environment")
    selected_env = env or project_context(project_dir).manifest.get("execution", {}).get("default_env", "test")
    report["modules"] = module_readiness(project_id, project_dir, selected_env, environment=report["environment"])
    product_docs = product_docs_section(project_dir)
    report["product_docs"] = product_docs
    report["summary"] = {"product_docs": product_docs["summary"]}
    if any(row["status"] == "blocked" for row in report["modules"]):
        report.update(status="blocked", next_action="修复模块文档或用例阻断项后重试 status")
    elif report["status"] == "ready" and any(row["status"] in {"template", "unknown"} for row in report["modules"]):
        report.update(status="warning", next_action="补齐模块映射和模板内容后再执行测试")
    return report


def render_status(report: dict[str, Any], format_name: str) -> str:
    if format_name == "json":
        return json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    lines = [
        f"[status] project={report['project']} status={report['status']}",
        f"[status] registration={report['checks']['registration']['status']} "
        f"doctor={report['checks']['doctor']['status']} audit={report['checks']['audit']['status']}",
        f"[status] next={report['next_action']}",
    ]
    for name, check in report["checks"].items():
        for error in check["errors"]:
            lines.append(f"[status] {name} ERROR {error}")
        for warning in check["warnings"]:
            lines.append(f"[status] {name} WARN {warning}")
    for module in report.get("modules", []):
        lines.append(f"[status] module={module['module_id']} status={module['status']} automated={module['cases']['automated']} evidence={module['evidence']['status']}")
    product_docs = report.get("product_docs") or {}
    counts = product_docs.get("summary") or {}
    if product_docs:
        lines.append("[status] product-docs modules={} ok={} draft={} stale={} missing={} invalid={}".format(
            counts.get("modules", 0), counts.get("ok", 0), counts.get("draft", 0),
            counts.get("stale", 0), counts.get("missing", 0), counts.get("invalid", 0)))
        for issue in product_docs.get("issues") or []:
            level = "ERROR" if issue.get("level") == "error" else "WARN"
            lines.append(f"[status] product-docs {level} {issue.get('message', '')}")
    return "\n".join(lines) + "\n"
