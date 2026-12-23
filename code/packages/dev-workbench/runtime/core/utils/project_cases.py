"""Manifest-owned case discovery and explicit pytest data binding."""
from pathlib import Path
import os

import yaml

from utils.case_schema import validate_case, validate_case_traceability
from utils.data_loader import expand_cases


def case_files(project_dir: str | Path) -> list[Path]:
    root = Path(project_dir).resolve()
    manifest_path = root / "TEST_PROJECT.yaml"
    manifest = (yaml.safe_load(manifest_path.read_text(encoding="utf-8")) or {}) if manifest_path.exists() else {}
    target = (root / manifest.get("assets", {}).get("cases", "test_data/cases")).resolve()
    if not target.is_relative_to(root):
        raise ValueError("assets.cases must be within project")
    paths = sorted(target.glob("*/data/*.yaml")) if target == root / "testcases" else sorted(target.rglob("*.yaml"))
    if any(not path.resolve().is_relative_to(root) for path in paths):
        raise ValueError("case data must be within project")
    return paths


def load_project_cases(project_dir: str | Path) -> dict[Path, list[dict]]:
    root = Path(project_dir).resolve()
    manifest = yaml.safe_load((root / "TEST_PROJECT.yaml").read_text(encoding="utf-8")) or {}
    req_path = (root / manifest.get("assets", {}).get("requirements", "docs/功能模块/requirements.yaml")).resolve()
    if not req_path.is_relative_to(root):
        raise ValueError("requirements must be within project")
    raw = yaml.safe_load(req_path.read_text(encoding="utf-8")) if req_path.exists() else {}
    requirements = (raw or {}).get("requirements", [])
    if not isinstance(requirements, list) or any(not isinstance(req, dict) or not isinstance(req.get("acceptance_criteria", []), list) for req in requirements):
        raise ValueError("requirements must contain structured requirements and acceptance criteria")
    index = {"requirements": {req["requirement_id"]: req for req in requirements},
             "acceptance_criteria": {ac["ac_id"]: req["requirement_id"] for req in requirements for ac in req.get("acceptance_criteria", [])}}
    result, seen = {}, set()
    for path in case_files(root):
        cases = expand_cases(path)
        for case in cases:
            validate_case(case, project_dir=root)
            validate_case_traceability(case, index)
            if case["case_id"] in seen:
                raise ValueError("duplicate canonical case identity in project")
            seen.add(case["case_id"])
        result[path.resolve()] = cases
    return result


def pytest_generate_tests(metafunc):
    import pytest

    if "business_case" not in metafunc.fixturenames:
        return
    root = Path(os.environ["TEST_PROJECT_DIR"]).resolve()
    try:
        catalog = load_project_cases(root)
        marker = metafunc.definition.get_closest_marker("case_data")
        if marker is None or len(marker.args) != 1 or not isinstance(marker.args[0], str):
            raise ValueError("business_case requires @pytest.mark.case_data(relative_yaml)")
        data = (Path(metafunc.module.__file__).parent / marker.args[0]).resolve()
        if data not in catalog:
            expected = root / "testcases" / "<模块>" / "data" / "*.yaml"
            raise ValueError(
                f"case_data 指向的 YAML 不属于本项目清单：{data}；"
                f"期望位置 {expected}，实现放在 testcases/<模块>/{{api_case,business_case,perf}}/test_*.py，"
                f"marker 用 \"../data/<文件>.yaml\""
            )
        implementation_file = Path(metafunc.module.__file__).resolve()
        module = implementation_file.relative_to(root / "testcases").parts[0]
        if data.parent != root / "testcases" / module / "data":
            raise ValueError("case_data must belong to the same module as its Python implementation")
        params = []
        for case in catalog[data]:
            implementation = (root / case["automation"]["implementation"]).resolve()
            if implementation != implementation_file:
                raise ValueError("automation.implementation must match bound test module")
            marks = [] if case["automation"]["status"] == "automated" else [pytest.mark.skip(reason="case is not automated")]
            params.append(pytest.param(case, id=case["case_id"], marks=marks))
        metafunc.parametrize("business_case", params)
    except (ValueError, TypeError, KeyError, AttributeError, OSError, yaml.YAMLError) as exc:
        raise pytest.UsageError(f"case_data: {exc}") from exc
