"""Read-only projections of manifest-owned test assets, without execution evidence."""
from __future__ import annotations

import csv
from datetime import date, datetime
import os
from pathlib import Path
import re
from typing import Any, Mapping

from security.paths import ensure_within
from utils.case_schema import canonical_case_id
from workbench.catalog import _catalog_requirements_path, _validate_id_format, apply_gates, audit, load_catalog
from workbench.defects import defect_ledger_path
from workbench.feedback import feedback_external_key, feedback_ledger_path
from workbench.io import load_data
from workbench.proposals import proposals_ledger_path


_IGNORED = {".git", ".cache", ".pytest_cache", ".mypy_cache", ".ruff_cache", "__pycache__", ".venv", "venv", "node_modules", "allure-report", "allure-results"}


def text(value: Any) -> str:
    return value.replace("\r\n", "\n").replace("\r", "\n").strip() if isinstance(value, str) else ""


def strings(value: Any) -> list[str]:
    return [item.strip() for item in value if isinstance(item, str) and item.strip()] if isinstance(value, list) else []


def revision_of(item: dict[str, Any]) -> int:
    """台账行的乐观锁版本号；老台账没有该字段时按 0 处理。"""

    raw = item.get("revision")
    if isinstance(raw, bool):
        return 0
    if isinstance(raw, int):
        return max(raw, 0)
    try:
        return max(int(str(raw).strip()), 0)
    except (TypeError, ValueError):
        return 0


def proposal_view(item: dict[str, Any], project: Path) -> dict[str, Any]:
    revisions = item.get("revisions")
    revisions = revisions if isinstance(revisions, list) else []
    return {
        "id": text(item.get("proposal_id")), "title": text(item.get("title")),
        "description": text(item.get("description")), "module": text(item.get("module")),
        "kind": text(item.get("kind")), "status": text(item.get("status")),
        "revision": revision_of(item),
        "plan": text(item.get("plan")), "impact": text(item.get("impact")),
        "source": text(item.get("source")) or proposals_ledger_path(project).relative_to(project).as_posix(),
        "linkedRequirementIds": strings(item.get("linked_requirement_ids")),
        "linkedFeedbackIds": strings(item.get("linked_feedback_ids")),
        "created": text(item.get("created")), "updatedAt": text(item.get("updated_at")),
        "revisions": [{"at": text(entry.get("at")), "fields": strings(entry.get("fields")),
                       "summary": text(entry.get("summary"))} for entry in revisions if isinstance(entry, dict)],
    }


def defect_view(item: dict[str, Any], project: Path) -> dict[str, Any]:
    """缺陷读取投影：字段名与 ``DefectRow`` 契约（camelCase）一致。

    模块在这里取 ``module_id``/``module``；asset_view 会在此之上按需求或用例反推模块。
    """
    path = ensure_within(defect_ledger_path(project), project, label="assets.defects")
    return {
        "id": text(item.get("defect_id")),
        "title": text(item.get("title")),
        "module": text(item.get("module_id")) or text(item.get("module")),
        "severity": text(item.get("severity")),
        "status": text(item.get("status")),
        "revision": revision_of(item),
        "expected": text(item.get("expected")),
        "actual": text(item.get("actual")),
        # 缺陷登记时选的「关联运行」落在 discovered_in；页面要能回读，否则永远显示未关联。
        "runId": text(item.get("discovered_in")),
        "caseIds": [canonical_case_id(value) for value in strings(item.get("case_ids"))],
        "regressionCaseIds": [canonical_case_id(value) for value in strings(item.get("regression_case_ids"))],
        "requirementIds": strings(item.get("requirement_ids")),
        "evidence": strings(item.get("evidence")),
        "source": path.relative_to(project).as_posix(),
    }


def feedback_view(item: dict[str, Any]) -> dict[str, Any]:
    """反馈读取投影：字段名与 ``FeedbackRow`` 契约（camelCase）一致。

    CLI 的 ``feedback`` / ``create-feedback`` / ``update-feedback`` 必须返回这个形状，
    否则 Remote 的返回类型校验会判「missing required property value.id」。
    """
    return {
        "id": text(item.get("feedback_id")),
        **({"externalKey": feedback_external_key(item)} if feedback_external_key(item) else {}),
        **({"replayedExternal": True} if item.get("replayed_external") is True else {}),
        "title": text(item.get("title")),
        "description": text(item.get("description")),
        "module": text(item.get("module")),
        "severity": text(item.get("severity")),
        "status": text(item.get("status")),
        "revision": revision_of(item),
        "source": text(item.get("source")),
        "linkedRequirementId": text(item.get("linked_requirement_id")),
        "created": text(item.get("created")),
    }


def implemented(case: dict[str, Any], project: Path) -> bool:
    automation = case.get("automation")
    raw = text(automation.get("implementation")) if isinstance(automation, dict) else ""
    return bool(raw and ensure_within(project / raw, project, label="automation.implementation").is_file())


def _design_files(context, declarations: list[dict[str, Any]], errors: list[str]) -> list[Path]:
    project = context.project_dir
    roots = {project / "docs"}
    for module in declarations:
        raw = text(module.get("docs"))
        if raw:
            # 写入口已拦住新的越界 docs；这里对台账历史遗留值容错，避免
            # 单个模块声明越界就让资产扫描整体抛 ValueError。
            try:
                path = ensure_within(project / raw, project, label="module.docs")
            except ValueError:
                errors.append(f"模块 docs 越界，已跳过: {raw}")
                continue
            roots.add(path if path.is_dir() else path.parent)
    assets = context.manifest.get("assets") or {}
    declared = assets.get("designs", assets.get("functional_cases"))
    if declared is not None:
        values = declared if isinstance(declared, list) else [declared]
        if any(not isinstance(item, str) or not item.strip() for item in values):
            raise ValueError("assets.designs 必须是项目内路径或路径数组")
        roots = {ensure_within(project / item, project, label="assets.designs") for item in values}
    files = set()
    archive_root = context.output_dir.resolve()
    separate_archive = archive_root != project.resolve()
    for root in sorted(roots):
        relative = root.relative_to(project)
        if declared is not None and not root.exists():
            errors.append(f"assets.designs 指定的功能设计来源不存在: {relative.as_posix()}")
            continue
        if (separate_archive and root.is_relative_to(archive_root)) or any(part.lower() in _IGNORED for part in relative.parts):
            continue
        if root.is_file():
            if root.suffix.lower() == ".csv":
                files.add(root)
            continue
        for directory, children, names in os.walk(root, followlinks=False):
            current = ensure_within(directory, project, label="functional design directory")
            children[:] = [name for name in children if name.lower() not in _IGNORED and not (current / name).is_symlink()
                           and (not separate_archive or (current / name).resolve() != archive_root)]
            for name in names:
                candidate = current / name
                conventional = name == "功能用例.csv" or any("用例管理" in part or part == "测试用例" for part in candidate.relative_to(project).parts)
                if name.lower().endswith(".csv") and (declared is not None or conventional):
                    files.add(ensure_within(candidate, project, label="functional design"))
    return sorted(files)


FUNCTIONAL_CASE_ALIASES = {
    "caseId": ("case_id", "caseid", "用例id", "用例编号"),
    "title": ("用例标题", "用例名称", "业务场景", "title", "scenario"),
    "module": ("所属模块", "模块", "module", "module_id"),
    "suite": ("类型", "测试类型", "type", "suite"),
    "priority": ("级别", "优先级", "priority"),
    "preconditions": ("前置条件", "preconditions"),
    "steps": ("操作步骤", "测试步骤", "steps"),
    "expected": ("预期结果", "期望结果", "expected"),
    "stage": ("阶段", "stage"),
    "status": ("实际状态", "用例状态", "状态", "status"),
    "reviewStatus": ("评审状态", "审阅状态", "review_status", "reviewed"),
    "requirementsRaw": ("需求id", "需求编号", "requirement_ids", "requirementids"),
    "acceptanceRaw": ("acceptance_criteria", "acceptance_criteria_ids", "acceptancecriteriaids", "验收标准id"),
    "requirementVersionRaw": ("requirement_version_id",),
    "requirementHashRaw": ("requirement_content_hash",),
    "automationRaw": ("自动化用例", "自动化用例id", "automation_case_ids"),
}


def _functional_cases(context, declarations, automation, errors, warnings):
    project = context.project_dir
    prefix = text((context.manifest.get("project") or {}).get("prefix")) or None
    rows, seen = [], {}
    module_names: dict[str, set[str]] = {}
    module_ids = {text(module.get("module_id")) for module in declarations}
    for module in declarations:
        identity = text(module.get("module_id"))
        if identity:
            for field in ("name", "title"):
                label = text(module.get(field))
                if label:
                    module_names.setdefault(label, set()).add(identity)
    aliases = FUNCTIONAL_CASE_ALIASES
    for path in _design_files(context, declarations, errors):
        try:
            with path.open(encoding="utf-8-sig", newline="") as stream:
                reader = csv.DictReader(stream, strict=True)
                headers = [text(value).lower() for value in reader.fieldnames or []]
                if not any(key in headers for key in aliases["caseId"]):
                    warnings.append(f"{path.relative_to(project).as_posix()}: CSV 缺少 case_id 列，未纳入功能设计")
                    continue
                has_review_column = any(key in headers for key in aliases["reviewStatus"])
                previous_line = reader.line_num
                for raw in reader:
                    line = previous_line + 1
                    previous_line = reader.line_num
                    if not any(text(value) for key, value in raw.items() if key is not None):
                        continue
                    source = f"{path.relative_to(project).as_posix()}:{line}"
                    normalized = {text(key).lower(): value for key, value in raw.items() if key is not None}
                    row = {field: next((text(normalized[key]) for key in keys if text(normalized.get(key))), "") for field, keys in aliases.items()}
                    original_id = row["caseId"]
                    issue = _validate_id_format(original_id, "case", prefix)
                    if issue:
                        errors.append(f"{source}: {issue}" + (" (missing case_id)" if not original_id else ""))
                    if original_id in seen and original_id:
                        errors.append(f"{source}: 重复功能设计 case_id {original_id}，首次位于 {seen[original_id]}")
                    seen.setdefault(original_id, source)
                    row["caseId"] = canonical_case_id(original_id)
                    candidates = module_names.get(row["module"], set())
                    if row["module"] not in module_ids and len(candidates) == 1:
                        row["module"] = next(iter(candidates))
                    row["source"] = source
                    row["reviewedInCsv"] = has_review_column
                    binding = automation.get(row["caseId"])
                    row["implemented"] = bool(binding and implemented(binding, project))
                    row["reviewed"] = row.pop("reviewStatus").lower() in {"true", "yes", "y", "1", "approved", "reviewed", "passed", "是", "已评审", "已通过", "评审通过"}
                    row["requirementIds"] = [value for value in re.split(r"[,;，；\s]+", row.pop("requirementsRaw")) if value]
                    acceptance_ids = [value for value in re.split(r"[,;，；\s]+", row.pop("acceptanceRaw")) if value]
                    if acceptance_ids:
                        row["acceptanceCriteriaIds"] = acceptance_ids
                    version_id, content_hash = row.pop("requirementVersionRaw"), row.pop("requirementHashRaw")
                    if version_id:
                        row["requirementVersionId"] = version_id
                    if content_hash:
                        row["requirementContentHash"] = content_hash
                    row["automationCaseIds"] = [canonical_case_id(value) for value in re.split(r"[,;，；\s]+", row.pop("automationRaw")) if value]
                    rows.append(row)
        except (OSError, UnicodeError, csv.Error) as exc:
            errors.append(f"{path.relative_to(project).as_posix()}: 无法读取功能设计 CSV: {exc}")
    return rows


CHANGE_ACTIONS = {"created", "updated", "reviewed", "activated", "returned"}


def _scalar(value: Any) -> str:
    """YAML 里未加引号的日期会被解析成 date/datetime，这里统一成字符串。"""
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    return text(value)


def _requirement_changes(data: Mapping[str, Any], known_ids: set[str], errors: list[str], warnings: list[str]) -> list[dict[str, Any]]:
    """把 requirements.yaml 顶层 changes 投影成页面可读的变更流水。

    变更记录是事实流水（谁在什么时候改了什么），与模块 README 的评审表
    （谁批准了什么）分工不同。格式问题只记为 warning：历史台账可能还没有
    这个字段，不能让缺记录变成审计失败。
    """
    raw = data.get("changes")
    if raw is None:
        return []
    if not isinstance(raw, list):
        warnings.append("requirements.changes 必须是数组，已忽略")
        return []
    rows: list[dict[str, Any]] = []
    for index, item in enumerate(raw, start=1):
        if not isinstance(item, dict):
            warnings.append(f"changes 第 {index} 条不是对象，已忽略")
            continue
        requirement_id = text(item.get("requirement_id"))
        action = text(item.get("action"))
        changed_on = _scalar(item.get("date"))
        summary = text(item.get("summary"))
        if requirement_id and requirement_id not in known_ids:
            warnings.append(f"changes 第 {index} 条引用未登记需求 {requirement_id}")
        if action and action not in CHANGE_ACTIONS:
            warnings.append(f"changes 第 {index} 条 action 非法: {action}")
        rows.append({
            "date": changed_on, "requirementId": requirement_id, "actor": text(item.get("actor")),
            "action": action, "from": text(item.get("from")), "to": text(item.get("to")),
            "summary": summary, "source": text(item.get("source")),
        })
    return rows


def _requirement_covered(row: dict[str, Any]) -> bool:
    """需求覆盖必须落到验收标准：仅有需求级用例、AC 全空时不算覆盖。

    没有验收标准的历史需求退回「需求级用例」判断，避免老台账永远无法覆盖。
    """
    criteria = row.get("acceptanceCriteria") or []
    if criteria:
        return any(ac.get("caseIds") for ac in criteria)
    return bool(row.get("caseIds"))


def asset_view(context) -> dict[str, Any]:
    project = context.project_dir
    requirements_path = ensure_within(_catalog_requirements_path(project), project, label="assets.requirements")
    defects_path = ensure_within(defect_ledger_path(project), project, label="assets.defects")
    feedback_path = ensure_within(feedback_ledger_path(project), project, label="assets.feedback")
    proposals_path = ensure_within(proposals_ledger_path(project), project, label="assets.proposals")
    catalog = load_catalog(project)
    report = audit(project, catalog)
    # 质量门禁与审计报告、状态报告共用 catalog.apply_gates，页面不做第二套口径。
    gate_failures = apply_gates(report, project)
    errors, warnings = list(report["errors"]), list(report["warnings"])
    assets = context.manifest.get("assets") or {}
    if "designs" in assets and "functional_cases" in assets and assets["designs"] != assets["functional_cases"]:
        warnings.append("assets.designs 与 assets.functional_cases 不同，采用 assets.designs")
    requirement_data = load_data(requirements_path, {}) or {}
    declarations = requirement_data.get("modules", []) if isinstance(requirement_data, dict) else []
    declarations = [module for module in declarations if isinstance(module, dict)] if isinstance(declarations, list) else []
    product_changes = _requirement_changes(requirement_data, {text(row.get("requirement_id")) for row in catalog.requirements}, errors, warnings)
    matrix = {row["requirement_id"]: row for row in report["matrix"]}
    # This projection carries inherited display metadata; raw catalog cases remain
    # untouched because they also feed execution digests and evidence validation.
    automation = {canonical_case_id(text(case.get("case_id"))): {**case, "module": catalog.case_module(case)}
                  for case in catalog.cases if text(case.get("case_id"))}
    requirements = []
    for requirement in catalog.requirements:
        identity = text(requirement.get("requirement_id"))
        coverage = matrix.get(identity, {})
        criteria = coverage.get("acceptance_criteria", [])
        linked = {row["ac_id"]: row.get("covered_by", []) for row in criteria}
        requirement_changes = [row for row in product_changes if row["requirementId"] == identity and row["date"]]
        requirements.append({
            "id": identity, "title": text(requirement.get("title")), "description": text(requirement.get("description")),
            "updatedAt": max((row["date"] for row in requirement_changes), default=""),
            "module": text(requirement.get("module_id")), "risk": text(requirement.get("risk")), "status": text(requirement.get("status")),
            "revision": revision_of(requirement),
            "source": text(requirement.get("source")) or requirements_path.relative_to(project).as_posix(),
            "caseIds": [canonical_case_id(value) for value in strings(coverage.get("case_ids"))],
            "acceptanceCriteria": [{"id": text(ac.get("ac_id")), "text": text(ac.get("text")),
                                    "caseIds": [canonical_case_id(value) for value in strings(linked.get(text(ac.get("ac_id"))))]}
                                   for ac in requirement.get("acceptance_criteria", []) if isinstance(ac, dict)],
        })
    functional = _functional_cases(context, declarations, automation, errors, warnings)
    from dev_workbench.automation import automation_view
    from dev_workbench.impact import impact_view
    from dev_workbench.overview import reviews
    automatic = automation_view(context)
    errors.extend(automatic["errors"])
    warnings.extend(automatic["warnings"])
    new_cases = [*automatic["apiCases"], *automatic["scenarios"]]
    review_states = reviews(context)
    if review_states:
        warnings.append("test_data/functional-reviews.json 已废弃：评审状态以功能用例 CSV 的「评审状态」列为准，sidecar 仅在 CSV 缺该列时兜底")
    for row in functional:
        if not row.get("reviewedInCsv"):
            row["reviewed"] = review_states.get(row["caseId"], row["reviewed"])
        matches = [case for case in new_cases if row["caseId"] in case["functionalCaseIds"] or row["caseId"] == case["caseId"]]
        linked = row["automationCaseIds"] + ([row["caseId"]] if row["caseId"] in automation else []) + [case["caseId"] for case in matches]
        row["automationCaseIds"] = list(dict.fromkeys(linked))
        row["requirementIds"] = list(dict.fromkeys(row["requirementIds"] + [req["id"] for req in requirements if row["caseId"] in req["caseIds"]] + [identity for case in matches for identity in case["requirementIds"]]))
        row["implemented"] = row["implemented"] or bool(matches and not automatic["errors"])
        known_automation = set(automation) | {case["caseId"] for case in new_cases}
        for identity in row["automationCaseIds"]:
            if identity not in known_automation:
                errors.append(f"功能用例 {row['caseId']} 引用缺失自动化资产 {identity}")
        for identity in row["requirementIds"]:
            if identity not in {req["id"] for req in requirements}:
                errors.append(f"功能用例 {row['caseId']} 引用缺失需求 {identity}")
    for requirement in requirements:
        requirement["caseIds"] = list(dict.fromkeys(requirement["caseIds"] + [row["caseId"] for row in functional if requirement["id"] in row["requirementIds"]] + [row["caseId"] for row in new_cases if requirement["id"] in row["requirementIds"]]))
        # Functional case drafts are design traceability, not the existing automation coverage KPI.
        for ac in requirement["acceptanceCriteria"]:
            linked_designs = [row["caseId"] for row in functional if requirement["id"] in row["requirementIds"]
                              and ac["id"] in row.get("acceptanceCriteriaIds", [])]
            if linked_designs:
                ac["functionalCaseIds"] = list(dict.fromkeys(linked_designs))

    orphan_cases = [row for row in functional if not strings(row.get("requirementIds"))]
    if orphan_cases:
        samples = "、".join(row["caseId"] for row in orphan_cases[:5])
        warnings.append(
            f"CASE_WITHOUT_REQUIREMENT：{len(orphan_cases)} 条功能用例未关联需求（{samples}{' 等' if len(orphan_cases) > 5 else ''}）；"
            "这些用例通过后也不能计入需求覆盖"
        )
    plan_view = impact_view(context)
    requirement_modules = {row["id"]: row["module"] for row in requirements}
    defects = []
    for defect in catalog.defects:
        row = defect_view(defect, project)
        if not row["module"]:
            row["module"] = next((requirement_modules.get(identity, "") for identity in strings(defect.get("requirement_ids")) if requirement_modules.get(identity)), "")
        if not row["module"]:
            row["module"] = next((text(automation[canonical_case_id(identity)].get("module")) for identity in strings(defect.get("case_ids")) if canonical_case_id(identity) in automation), "")
        defects.append(row)
    feedback = [feedback_view(item) for item in catalog.feedback]
    proposals = [proposal_view(item, project) for item in catalog.proposals]
    modules = {text(item.get("module_id")): text(item.get("name")) or text(item.get("title")) for item in declarations if text(item.get("module_id"))}
    # 模块聚合口径是「已声明的模块 ∪ 需求/功能用例/自动化用例/缺陷引用的模块」：用例里的 module
    # 必须能在模块行上聚合出 automationCases/implementedCases 计数（见 tests/python/test_assets.py
    # 的 test_static_case_modules_inherit_file_metadata_without_changing_execution_payload）。
    # 但导航口径只认 requirements.yaml 的 modules 声明（workbench.md「模块 ID 与模块目录」），
    # 所以模块行额外带 declared 标记，客户端据此把只出现在用例 module 字段里的模块挡在模块树与
    # 模块筛选之外，计数仍保留在投影上供审计与执行页使用。
    declared_ids = {text(item.get("module_id")) for item in declarations if text(item.get("module_id"))}
    declared_names = {text(item.get("name")): text(item.get("module_id")) for item in declarations
                      if text(item.get("module_id")) and text(item.get("name"))}

    def canonical_module(value: str) -> str:
        # 资产里可能存的是模块显示名（如「订单」）而不是模块 ID（如 orders）。模块树、模块筛选与
        # 模块下拉都以 ID 为唯一标识，这里统一收敛，避免同一模块在页面上出现两项、写回时又落成显示名。
        value = text(value)
        if not value or value in declared_ids:
            return value
        return declared_names.get(value, value)

    for row in [*requirements, *functional, *automation.values(), *new_cases, *defects, *feedback, *proposals]:
        row["module"] = canonical_module(row.get("module"))
        identity = text(row.get("module"))
        if identity:
            modules.setdefault(identity, identity)
    module_rows = []
    for identity, name in modules.items():
        module_requirements = [row for row in requirements if row["module"] == identity]
        included = [row for row in module_requirements if matrix.get(row["id"], {}).get("included", True)]
        draft_requirements = sum(1 for row in module_requirements if text(row.get("status")) != "active")
        bindings = [row for row in automation.values() if text(row.get("module")) == identity]
        additions = [row for row in new_cases if row["module"] == identity and row["caseId"] not in automation]
        module_rows.append({"id": identity, "name": name or identity, "declared": identity in declared_ids,
                            "requirements": len(included), "requirementsTotal": len(module_requirements), "draftRequirements": draft_requirements,
                            "coveredRequirements": sum(_requirement_covered(row) for row in included),
                            "functionalCases": sum(row["module"] == identity for row in functional), "automationCases": len(bindings) + len(additions),
                            "implementedCases": sum(implemented(row, project) for row in bindings) + (len(additions) if not automatic["errors"] else 0)})
    summary = report["summary"]
    included_requirements = {row["requirement_id"] for row in report["matrix"] if row.get("included", True)}
    included_rows = [row for row in requirements if row["id"] in included_requirements]
    # 覆盖率分母取 included 需求声明的 AC 总数（不按 AC status 过滤）：否则 AC 全是 draft 时
    # audit 分母为 0，页面出现「验收标准覆盖 0/0」却仍显示 100% 需求覆盖（F610）。
    acceptance_total = sum(len(row["acceptanceCriteria"]) for row in included_rows)
    covered_criteria = sum(1 for row in included_rows for ac in row["acceptanceCriteria"] if ac["caseIds"])
    # Requirement-level additions are merged above after the catalog audit;
    # derive this KPI from the final projection so its coverage basis matches.
    high_risk_uncovered = sum(
        requirement["risk"] in {"high", "critical"}
        and requirement["id"] in included_requirements
        and not requirement["caseIds"]
        for requirement in requirements
    ) + sum(
        row.get("included", True)
        for row in report["diagnostics"]["high_risk_zero_coverage"]
        if row["reference_type"] == "acceptance_criteria"
    )
    # 产品文档投影（PD1..PD10）是只读附加键：任何失败都降级成 available:false，
    # 绝不改变其它键（既有 summary/modules 精确断言依赖它们原样输出）。
    try:
        from dev_workbench.product_docs import product_doc_report
        product_docs = product_doc_report(context)
    except Exception as exc:  # noqa: BLE001 - 投影失败不得影响资产快照其它键
        product_docs = {"available": False, "errors": [f"产品文档检查失败：{exc}"], "warnings": [], "modules": [],
                        "summary": {"modules": 0, "ok": 0, "draft": 0, "stale": 0, "missing": 0, "invalid": 0}}
    return {
        "projectId": context.project_id, "generatedAt": datetime.now().astimezone().isoformat(timespec="seconds"),
        "requirements": requirements, "functionalCases": functional, "defects": defects, "feedback": feedback, "proposals": proposals, "modules": module_rows,
        "changes": product_changes, "qualityGates": {"failures": gate_failures}, "productDocs": product_docs,
        "summary": {"requirements": summary.get("requirement_denominator", summary["requirements"]),
                    "coveredRequirements": sum(_requirement_covered(row) for row in included_rows),
                    "acceptanceCriteria": acceptance_total,
                    "coveredAcceptanceCriteria": covered_criteria,
                    "highRiskUncovered": high_risk_uncovered,
                    "functionalCases": len(functional), "automationCases": len(set(automation) | {row["caseId"] for row in new_cases}),
                    "implementedCases": sum(implemented(case, project) for case in automation.values()) + (sum(row["caseId"] not in automation for row in new_cases) if not automatic["errors"] else 0),
                    "pendingReviews": sum(not row["reviewed"] for row in functional),
                    "apiDefinitions": len(automatic["apis"]), "apiCases": len(automatic["apiCases"]),
                    "businessScenarios": len(automatic["scenarios"]), "testPlans": sum(row["status"] != "archived" for row in plan_view["plans"]),
                    "defects": len(defects),
                    "openDefects": sum(row["status"].lower() not in {"closed", "已关闭"} for row in defects),
                    "openFeedback": sum(row["status"] not in {"converted", "closed"} for row in feedback),
                    "openProposals": sum(row["status"] not in {"implemented", "rejected"} for row in proposals)},
        "errors": list(dict.fromkeys(errors)), "warnings": list(dict.fromkeys(warnings)),
    }
