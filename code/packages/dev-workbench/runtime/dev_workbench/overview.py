"""Multi-project projections and explicit functional-case review sidecars."""
from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

from runner.artifacts import atomic_json
from runner.project import assert_tool_project_scope, project_context, workspace_projects
from security.paths import ensure_within
from workbench.io import load_data


def review_path(context):
    raw = (context.manifest.get("assets") or {}).get("reviews", "test_data/functional-reviews.json")
    if not isinstance(raw, str) or not raw:
        raise ValueError("assets.reviews must be a project-relative path")
    return ensure_within(context.project_dir / raw, context.project_dir, label="assets.reviews")


def reviews(context):
    path = review_path(context)
    if not path.is_file():
        return {}
    value = load_data(path, {})
    if not isinstance(value, dict) or any(not isinstance(key, str) or not isinstance(status, bool) for key, status in value.items()):
        raise ValueError("Functional review sidecar must map case IDs to booleans")
    return value


def review_functional(context, case_ids, reviewed, actor="human:review"):
    """把评审结论写回功能用例 CSV 的「评审状态」列（P1：CSV 是唯一真相源）。

    历史 sidecar（`test_data/functional-reviews.json`）只作为缺列时的兜底，
    不再由本函数写入；`assets` 会在 sidecar 仍存在时给出废弃告警。
    """
    from dev_workbench.assets import asset_view
    from workbench.case_reviews import apply_reviews
    from workbench.io import atomic_write_text

    if not isinstance(reviewed, bool) or not isinstance(case_ids, list) or not case_ids or any(not isinstance(value, str) for value in case_ids):
        raise ValueError("caseIds and reviewed are required")
    view = asset_view(context)
    known = {row["caseId"]: row["source"].rsplit(":", 1)[0] for row in view["functionalCases"]}
    missing = set(case_ids) - set(known)
    if missing:
        raise ValueError("Functional case IDs do not exist in this project")
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    grouped: dict[str, dict[str, bool]] = {}
    for case_id in case_ids:
        grouped.setdefault(known[case_id], {})[case_id] = reviewed
    for source, updates in grouped.items():
        path = ensure_within(context.project_dir / source, context.project_dir, label="function cases")
        with path.open(encoding="utf-8", newline="") as stream:
            text = stream.read()
        new_text, changed = apply_reviews(text, updates, actor=actor, date=today)
        if changed:
            atomic_write_text(path, new_text)
    return asset_view(context)


def overview(workspace: Path, project_ids):
    """Aggregate every requested project that the workspace still registers.

    The dashboard hands us a selection that can drift from the workspace: a
    browser tab keeps a stale choice, or another window removes a project.
    Unregistered IDs are therefore ignored (listed in ignoredProjectIds) instead
    of failing the whole projection. Likewise, a registered project whose
    directory or TEST_PROJECT.yaml disappeared must only add one entry to
    errors -- the remaining projects still aggregate normally. Only a malformed
    payload is a hard error.
    """
    from dev_workbench.assets import asset_view
    from dev_workbench.cli import project_row
    registered = workspace_projects(workspace)
    if not isinstance(project_ids, list) or any(not isinstance(key, str) for key in project_ids):
        raise ValueError("Overview 的 projectIds 必须是字符串数组")
    selected: list[str] = []
    ignored: list[str] = []
    for raw in project_ids:
        bucket = selected if raw in registered else ignored
        if raw not in bucket:
            bucket.append(raw)
    rows, errors, total = [], [], {}
    for key in selected:
        try:
            context = project_context(registered[key])
            assert_tool_project_scope(context, workspace, key)
            view = asset_view(context)
            row = {"project": project_row(context), "summary": view["summary"], "errors": view["errors"], "warnings": view["warnings"]}
        except (ValueError, OSError) as exc:
            errors.append(f"{key}: {exc}")
            continue
        rows.append(row)
        errors.extend(f"{key}: {message}" for message in view["errors"])
        for metric, count in view["summary"].items():
            total[metric] = total.get(metric, 0) + count
    for metric in ("requirements", "coveredRequirements", "acceptanceCriteria", "coveredAcceptanceCriteria", "highRiskUncovered", "functionalCases", "automationCases", "implementedCases", "openDefects", "pendingReviews", "apiDefinitions", "apiCases", "businessScenarios", "testPlans", "defects"):
        total.setdefault(metric, 0)
    return {"projectIds": selected, "ignoredProjectIds": ignored, "projects": rows, "summary": total,
            "generatedAt": datetime.now().astimezone().isoformat(timespec="seconds"), "errors": errors}


def scoped_functional_case_draft(context, request):
    """Read a revision or append unreviewed functional cases for one exact draft version."""
    import csv
    import hashlib
    import io
    import os
    import tempfile

    from core.utils.case_schema import canonical_case_id
    from dev_workbench.assets import FUNCTIONAL_CASE_ALIASES
    from dev_workbench.automation import automation_view
    from dev_workbench.product_docs import (
        DEFAULT_DOCS_DIRECTORY, DOC_FILENAME, MAX_DOC_BYTES, README_FILENAME, _frontmatter,
        _scoped_document_path, _scoped_draft_source,
    )
    from workbench.case_reviews import _detect_eol, _render
    from workbench.catalog import _validate_id_format, load_catalog
    from workbench.lock import write_lock

    base_fields = {"moduleId", "requirementId", "requirementVersionId", "action"}
    if not isinstance(request, dict) or request.get("action") not in ("read", "write"):
        raise ValueError("Expected functional case draft read or write")
    action = request["action"]
    if set(request) != (base_fields if action == "read" else base_fields | {"expectedRevision", "cases"}):
        raise ValueError("Invalid scoped functional case fields")
    module, requirement_id, version_id = (request[key] for key in ("moduleId", "requirementId", "requirementVersionId"))
    if not all(isinstance(value, str) and value.strip() for value in (module, requirement_id, version_id)):
        raise ValueError("Missing exact functional case source")
    if module != module.replace("\\", "/"):
        raise ValueError("Invalid module path")
    project = Path(context.project_dir).resolve(strict=True)
    with write_lock(project):
        _, version = _scoped_draft_source(context, project, module, requirement_id, version_id)
        module_dir = f"{DEFAULT_DOCS_DIRECTORY}/{module}"
        for relative in (f"{module_dir}/{DOC_FILENAME}", f"{module_dir}/{README_FILENAME}",
                         f"{DEFAULT_DOCS_DIRECTORY}/{README_FILENAME}"):
            doc = _scoped_document_path(project, relative, existing=True)
            meta, _, error, _ = _frontmatter(doc.read_text(encoding="utf-8-sig"))
            if (error or not meta or meta.get("status") != "draft" or meta.get("requirement_version_id") != version_id
                    or meta.get("requirement_content_hash") != version["contentHash"]):
                raise ValueError("Functional cases require matching exact draft documentation")
        assets = context.manifest.get("assets") or {}
        source = assets.get("designs", assets.get("functional_cases"))
        if isinstance(source, list) and len(source) == 1:
            source = source[0]
        if (not isinstance(source, str) or not source.lower().endswith(".csv")
                or source != source.replace("\\", "/")):
            raise ValueError("Functional cases require one explicitly declared project CSV")
        target = _scoped_document_path(project, source, existing=True)
        original = target.read_bytes()
        rev = hashlib.sha256(original).hexdigest()
        bom = original.startswith(b"\xef\xbb\xbf")
        text = original.decode("utf-8-sig")
        rows = list(csv.reader(io.StringIO(text, newline=""), strict=True))
        if not rows or not rows[0]:
            raise ValueError("Functional case CSV lacks a header")
        header = list(rows[0])
        normalized = [name.strip().lower() for name in header]
        if any(not x for x in normalized) or len(set(normalized)) != len(normalized):
            raise ValueError("Functional case CSV header is ambiguous")
        if any(len(row) > len(header) for row in rows[1:]):
            raise ValueError("Functional case CSV has malformed rows")
        def find(field):
            return next((normalized.index(alias) for alias in FUNCTIONAL_CASE_ALIASES[field] if alias in normalized), None)
        case_column = find("caseId")
        if case_column is None:
            raise ValueError("Functional case CSV lacks case IDs")
        old_ids = [row[case_column] for row in rows[1:] if len(row)>case_column and row[case_column].strip()]
        known = {canonical_case_id(key).lower() for key in old_ids}
        if len(known) != len(old_ids):
            raise ValueError("Functional case CSV already has duplicate case IDs")
        # A draft writer must not accidentally bind a case to existing automation by matching its ID.
        automatic = automation_view(context)
        if automatic.get("errors"):
            raise ValueError("Cannot check existing automation case identities")
        reserved_ids = {case["case_id"] for case in load_catalog(project).cases if case.get("case_id")}
        for case in [*automatic.get("apiCases", []), *automatic.get("scenarios", [])]:
            if case.get("caseId"):
                reserved_ids.add(case["caseId"])
            reserved_ids.update(case.get("functionalCaseIds") or [])
        known.update(canonical_case_id(key).lower() for key in reserved_ids)
        ac_ids = {item["acId"] for item in version["content"]["acceptanceCriteria"]}
        receipt = {"docPath": target.relative_to(project).as_posix(), "revision": rev,
                   "requirementVersionId": version_id, "acceptanceCriteriaIds": sorted(ac_ids),
                   "existingCaseIds": old_ids, "reservedCaseIds": sorted(reserved_ids)}
        if action == "read":
            return receipt
        if request["expectedRevision"] != rev:
            raise ValueError("Functional case CSV revision changed; refresh before saving")
        cases = request["cases"]
        if not isinstance(cases, list) or not 1 <= len(cases) <= 50:
            raise ValueError("Expected a bounded nonempty functional case batch")
        prefix = str((context.manifest.get("project") or {}).get("prefix") or "").strip()
        if not prefix:
            raise ValueError("Project case ID prefix is missing")
        fields = {"caseId", "title", "priority", "suite", "preconditions", "steps", "expected", "acceptanceCriteriaIds"}
        covered = set()
        new_ids = []
        for case in cases:
            if not isinstance(case, dict) or set(case) != fields:
                raise ValueError("Unexpected functional case fields; review and execution status are not writable")
            for field in fields - {"acceptanceCriteriaIds"}:
                val = case[field]
                if not isinstance(val, str) or not val.strip() or len(val) > 4000 or "\x00" in val or val.lstrip().startswith(("=", "+", "-", "@")):
                    raise ValueError("Invalid functional case text")
            if case["priority"] not in ("P0", "P1", "P2") or case["suite"] not in ("functional", "manual", "evidence"):
                raise ValueError("Invalid functional case priority or suite")
            case_id = case["caseId"]
            if _validate_id_format(case_id, "case", prefix) or canonical_case_id(case_id).lower() in known:
                raise ValueError("Invalid or duplicate functional case ID")
            known.add(canonical_case_id(case_id).lower())
            new_ids.append(case_id)
            refs = case["acceptanceCriteriaIds"]
            if not isinstance(refs, list) or not refs or any(not isinstance(ref, str) or ref not in ac_ids for ref in refs) or len(set(refs)) != len(refs):
                raise ValueError("Functional case must reference exact source acceptance criteria")
            covered.update(refs)
        if covered != ac_ids:
            raise ValueError("Functional case batch must cover all source acceptance criteria")

        canonical = {"caseId":"case_id","title":"title","module":"module","priority":"priority","suite":"suite",
                     "preconditions":"preconditions","steps":"steps","expected":"expected","requirementsRaw":"requirement_ids",
                     "automationRaw":"automation_case_ids","reviewStatus":"review_status","acceptanceRaw":"acceptance_criteria",
                     "requirementVersionRaw":"requirement_version_id","requirementHashRaw":"requirement_content_hash"}
        indices = {}
        for key, name in canonical.items():
            index = find(key)
            if index is None:
                index = len(header)
                header.append(name)
                normalized.append(name)
            indices[key] = index
        old_rows = [row + [""] * (len(header) - len(row)) for row in rows[1:]]
        new_rows = []
        for case in cases:
            row = [""] * len(header)
            values = {key:case[key] for key in ("caseId","title","priority","suite","preconditions","steps","expected")}
            values.update(module=module, requirementsRaw=requirement_id, acceptanceRaw=";".join(case["acceptanceCriteriaIds"]),
                          automationRaw="", reviewStatus="pending", requirementVersionRaw=version_id,
                          requirementHashRaw=version["contentHash"])
            for key, value in values.items():
                row[indices[key]] = value
            new_rows.append(row)
        data = (("\ufeff" if bom else "") + _render([header, *old_rows, *new_rows], _detect_eol(text))).encode("utf-8")
        if len(data)>MAX_DOC_BYTES:
            raise ValueError("Functional case CSV exceeds bounded size")
        fd, temporary = tempfile.mkstemp(prefix=".functional-draft-", dir=target.parent)
        try:
            with os.fdopen(fd,"wb") as stream:
                stream.write(data)
                stream.flush()
                os.fsync(stream.fileno())
            current = _scoped_document_path(project, source, existing=True)
            if hashlib.sha256(current.read_bytes()).hexdigest()!=rev:
                raise ValueError("Functional case CSV revision changed before publication")
            os.replace(temporary, target)
        finally:
            Path(temporary).unlink(missing_ok=True)
        return {**receipt, "revision":hashlib.sha256(data).hexdigest(), "caseIds":new_ids,
                "acceptanceCriteriaIds":sorted(covered), "reviewStatus":"pending"}
