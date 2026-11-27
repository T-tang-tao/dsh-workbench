"""Real pytest selection and JSON discovery, separate from execution evidence."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path

import pytest
from _pytest.skipping import evaluate_skip_marks

from utils.case_schema import canonical_case_id, case_digest, execution_digest
from security.redaction import redact


BUSINESS_CASE_STASH_KEY = pytest.StashKey()


def business_case_for_item(item):
    value = item.stash.get(BUSINESS_CASE_STASH_KEY, None)
    if isinstance(value, dict):
        return value
    callspec = getattr(item, "callspec", None)
    if callspec:
        value = callspec.params.get("business_case", callspec.params.get("case"))
        if isinstance(value, dict):
            return value
    return None


def asset(item):
    return business_case_for_item(item)


def normalized_nodeid(nodeid):
    file, separator, selector = nodeid.partition("::")
    root = Path(os.environ["TEST_PROJECT_DIR"]).resolve()
    entry = Path(os.environ["dev_workbench_ENTRY"]).resolve()
    raw = Path(file)
    candidates = [raw] if raw.is_absolute() else [root / raw, (entry if entry.is_dir() else entry.parent) / raw]
    target = next((path.resolve() for path in candidates if path.is_file()), None)
    if target is None:
        return nodeid.replace("\\", "/")
    suite_root = entry if entry.is_dir() else entry.parent
    from dev_workbench.automation import automation_case_paths
    visual_asset = target in automation_case_paths(root)
    if not visual_asset and (not target.is_relative_to(suite_root) or (entry.is_file() and target != entry)):
        raise pytest.UsageError("Selected nodeid is outside the selected suite entry")
    return target.relative_to(root).as_posix() + separator + selector


class AutomationFile(pytest.File):
    """Manifest-owned visual cases participate in the normal fixture/evidence lifecycle."""

    def collect(self):
        from dev_workbench.automation import compiled_cases
        try:
            catalog = compiled_cases(Path(os.environ["TEST_PROJECT_DIR"]))
            rows = catalog.get(str(self.path.resolve()), [])
        except (ValueError, OSError, TypeError) as exc:
            raise pytest.UsageError(f"automation: {exc}") from exc
        for row, case in rows:
            def execute(case_runner, compiled=case):
                result = case_runner(compiled)
                assert result.passed, result.message

            item = pytest.Function.from_parent(self, name=case["case_id"], callobj=execute)
            item.stash[BUSINESS_CASE_STASH_KEY] = case
            item.add_marker(getattr(pytest.mark, case["type"]))
            item.add_marker(getattr(pytest.mark, case["priority"]))
            if not row["enabled"]:
                item.add_marker(pytest.mark.skip(reason="automation case is disabled"))
            elif not row["reviewed"]:
                item.add_marker(pytest.mark.skip(reason="automation case requires engineer review"))
            yield item


def pytest_collect_file(file_path, parent):
    from dev_workbench.automation import automation_case_paths
    if file_path.resolve() in automation_case_paths(Path(os.environ["TEST_PROJECT_DIR"])):
        return AutomationFile.from_parent(parent, path=file_path)


def native_digest(item):
    root = Path(os.environ["TEST_PROJECT_DIR"]).resolve()
    path = Path(item.path).resolve()
    sources = {path}
    for directory in (path.parent, *path.parents):
        if not directory.is_relative_to(root):
            break
        if (directory / "conftest.py").is_file():
            sources.add(directory / "conftest.py")
    # Native tests may use module-local helpers and shared fixtures too.
    sources.update(path.parent.rglob("*.py"))
    sources.update((root / "testcases/common").rglob("*.py"))
    payload = {source.relative_to(root).as_posix(): hashlib.sha256(source.read_bytes()).hexdigest()
               for source in sorted(sources) if source.resolve().is_relative_to(root)}
    return hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()


def native_suite(item) -> str:
    """原生 pytest 的套件身份：显式 marker 优先，未标记按 api（历史兼容）。"""
    return next((name for name in ("api", "workflow", "perf") if item.get_closest_marker(name)), "api")


def suite_matches(item, case, suite: str) -> bool:
    """统一数据驱动与原生 pytest 的套件过滤口径。"""
    if suite == "all":
        return True
    if isinstance(case, dict):
        return str(case.get("type") or "api").lower() == suite
    return native_suite(item) == suite


def item_view(item):
    case = asset(item)
    root = Path(os.environ["TEST_PROJECT_DIR"])
    marker_suite = next((name for name in ("api", "workflow", "perf") if item.get_closest_marker(name)), "")
    skip = evaluate_skip_marks(item)
    skipped = skip is not None
    reason = skip.reason if skip else ""
    relative_file = Path(item.path).resolve().relative_to(root.resolve())
    parts = relative_file.parts
    native_module = parts[1] if len(parts) > 2 and parts[0] == "testcases" else relative_file.parent.name if parts[0] != "testcases" else ""
    source_digest = case_digest(case, project_dir=root) if case else native_digest(item)
    return {
        "nodeid": item.nodeid, "caseId": canonical_case_id(str(case["case_id"])) if case else "",
        "title": str(case.get("title", case.get("name", item.name))) if case else item.name,
        "file": relative_file.as_posix(),
        "module": str(case.get("module") or native_module) if case else native_module,
        "suite": str(case.get("type") or "api") if case else (marker_suite or native_suite(item)),
        "priority": str(case.get("priority", "P2")).upper() if case else next((name for name in ("P0", "P1", "P2") if item.get_closest_marker(name)), "P2"),
        "skipped": skipped, "skipReason": reason,
        "digest": execution_digest(source_digest, item.nodeid),
    }


def pytest_configure(config):
    config._workbench_collection = {"items": [], "errors": []}


@pytest.hookimpl(hookwrapper=True, tryfirst=True)
def pytest_collection_modifyitems(config, items):
    # Run after suite/level filters and pytest's keyword selection.
    yield
    case_ids = set(json.loads(os.environ.get("dev_workbench_CASE_IDS", "[]")))
    nodeids = set(json.loads(os.environ.get("dev_workbench_NODEIDS", "[]")))
    normalized = {requested: normalized_nodeid(requested) for requested in nodeids}
    if not case_ids and not nodeids:
        return
    selected, deselected = [], []
    matched_ids, matched_nodes = set(), set()
    for item in items:
        case = asset(item)
        case_id = canonical_case_id(str(case.get("case_id", ""))) if case else ""
        actual = normalized_nodeid(item.nodeid)
        nodes = {requested for requested, target in normalized.items() if target == actual}
        matched = case_id in case_ids or bool(nodes)
        (selected if matched else deselected).append(item)
        if matched:
            if case_id in case_ids:
                matched_ids.add(case_id)
            matched_nodes.update(nodes)
    items[:] = selected
    if deselected:
        config.hook.pytest_deselected(items=deselected)
    missing = sorted((case_ids - matched_ids) | (nodeids - matched_nodes))
    if missing:
        message = "Selection did not match current suite/level/keyword: " + ", ".join(missing)
        config._workbench_collection["errors"].append(message)
        raise pytest.UsageError(message)


@pytest.hookimpl(trylast=True)
def pytest_collection_finish(session):
    views = [item_view(item) for item in session.items]
    session.config._workbench_collection["items"] = views
    if not session.config.option.collectonly:
        from utils.result_builder import RunResult
        for item, view in zip(session.items, views):
            if asset(item) is None:
                recorder = RunResult.instance().recorder(item.nodeid, name=item.name)
                recorder.case_digest = native_digest(item)
                recorder.instance_digest = view["digest"]


def pytest_collectreport(report):
    if report.failed:
        _COLLECTION_ERRORS.append(str(redact(str(report.longrepr))))


_COLLECTION_ERRORS = []


@pytest.hookimpl(trylast=True)
def pytest_sessionfinish(session, exitstatus):
    if not session.config.option.collectonly:
        return
    payload = session.config._workbench_collection
    payload["errors"].extend(_COLLECTION_ERRORS)
    if exitstatus and not payload["errors"]:
        if int(exitstatus) == 5:
            searched = "、".join(str(path) for path in session.config.args) or "（未指定路径）"
            payload["errors"].append(
                "没有收集到任何用例：请确认 testcases/<模块>/{api_case,business_case,perf}/ 下存在 test_*.py，"
                "且 @pytest.mark.case_data 指向同模块的 testcases/<模块>/data/*.yaml；"
                f"本次搜索路径：{searched}"
            )
        else:
            payload["errors"].append(f"pytest collection exited with code {int(exitstatus)}")
    output = os.environ.get("dev_workbench_COLLECTION")
    if output:
        Path(output).write_text(json.dumps(redact(payload), ensure_ascii=False), encoding="utf-8")
