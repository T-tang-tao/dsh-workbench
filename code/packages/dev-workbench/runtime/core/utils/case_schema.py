"""Case DSL contract validation.

The executor intentionally accepts only structured action dictionaries. This module
moves the corresponding shape checks to the boundary so malformed cases fail before
any external side effect is attempted.
"""
from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path
from typing import Any, Iterable, Mapping

from security.redaction import redact
from testrunner.api.assert_engine import SUPPORTED_OPS

_ALLOWED_LAYERS = frozenset({"L1", "L2", "L3", "L4"})
_STEP_ID_TYPES = (str, int)
_ALLOWED_AUTH_MODES = frozenset({"anonymous", "authenticated"})
_DEFAULT_AUTH_MODE = "authenticated"
VALID_AUTOMATION_STATUSES = frozenset({"draft", "planned", "manual", "automated"})
HTTP_METHODS = frozenset({"GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"})


def automation_status(case: dict[str, Any]) -> str:
    automation = case.get("automation", {})
    if not isinstance(automation, dict):
        _fail("automation", "必须是对象")
    status = automation.get("status", "draft")
    if not isinstance(status, str) or status not in VALID_AUTOMATION_STATUSES:
        _fail("automation.status", f"必须是 {sorted(VALID_AUTOMATION_STATUSES)} 之一")
    return status


def parse_action(action: str, path: str = "action") -> tuple[str, Any, Any]:
    """Parse the closed action grammar before any lifecycle side effect."""
    if not isinstance(action, str) or not action.strip():
        _fail(path, "必须是非空字符串")
    text = action.strip()
    if text.startswith("ssh:"):
        command = text[4:].strip()
        if not command:
            _fail(path, "ssh 命令不能为空")
        return "ssh", None, command
    if text.startswith("page."):
        member = text[5:]
        if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)*", member):
            _fail(path, "page action 必须是合法成员路径")
        return "page", member, {}
    parts = text.split(None, 1)
    if parts[0].upper() in HTTP_METHODS:
        if len(parts) != 2 or not parts[1].startswith(("/", "http://", "https://")) or any(c.isspace() for c in parts[1]):
            _fail(path, "HTTP action 必须是 METHOD /path 或 METHOD http(s)://url")
        return "http", parts[0].upper(), parts[1]
    if text.startswith("/") and not any(c.isspace() for c in text):
        return "http", "GET", text
    _fail(path, "不支持的 action；请使用 HTTP、/path、page.member 或 ssh: command")


def canonical_case_id(case_id: str) -> str:
    """Keep ordinary IDs stable; sensitive display IDs use an opaque identity."""
    if redact(case_id) == case_id:
        return case_id
    return "case-id-sha256:" + hashlib.sha256(case_id.encode("utf-8")).hexdigest()


def execution_digest(source_digest: str, nodeid: str) -> str:
    """Bind a case/source fingerprint to one exact pytest execution instance."""
    return hashlib.sha256(json.dumps([source_digest, nodeid], ensure_ascii=False, separators=(",", ":")).encode("utf-8")).hexdigest()


def case_digest(case: dict[str, Any], *, project_dir: Path | None = None) -> str:
    payload = {key: value for key, value in case.items() if key != "_source"}
    if "case_id" in payload:
        payload["case_id"] = canonical_case_id(payload["case_id"])
    for key, default in {"priority": "P2", "type": "api", "steps": [], "expected": [], "cleanup": [], "tags": []}.items():
        payload.setdefault(key, default)
    if case.get("execution_model") == "pytest":
        if project_dir is None:
            _fail("project_dir", "pytest evidence requires project context")
        implementation = _implementation(case, project_dir)
        root = Path(project_dir).resolve()
        testcases = root / "testcases"
        sources = {implementation, *(testcases / "common").rglob("*.py")}
        if implementation.is_relative_to(testcases):
            module = implementation.relative_to(testcases).parts[0]
            # 跨模块业务用例追踪全部模块；模块用例只追踪自身和公共支撑。
            module_root = testcases if module == "business" else testcases / module
            sources.update(module_root.rglob("*.py"))
        sources.update(path for path in (root / "conftest.py", testcases / "conftest.py") if path.is_file())
        if any(not path.resolve().is_relative_to(root) for path in sources):
            _fail("Python sources", "Python sources must remain within project")
        payload["_python_sources"] = {
            path.relative_to(root).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()
            for path in sorted(sources)
        }
    return hashlib.sha256(json.dumps(payload, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode("utf-8")).hexdigest()


class CaseValidationError(ValueError):
    """Raised when a test case does not satisfy the executable Case DSL contract."""


# ---------------------------------------------------------------------------
# 引用存在性诊断标签（issue #31）
#
# 与 workbench.catalog.INVALID_REF_TAG / ZERO_COV_TAG 语义一致:
#   [INVALID_REF]  case 引用了不存在的 requirement_id / acceptance_criteria
#   [ZERO_COV]     在索引中存在但没被任何 case 引用（仅 audit 阶段报,
#                  validate_case_traceability 不报 —— 单 case 无从判定）
#
# case_schema 端只做 invalid-reference 校验;zero-coverage 是 audit 视角
# （"requirement 在索引里有,但谁都没引用"）与单 case 校验无关。
# ---------------------------------------------------------------------------
INVALID_REF_TAG = "[INVALID_REF]"


def _fail(path: str, message: str) -> None:
    raise CaseValidationError(f"{path}: {message}")


def _validate_action_list(case: dict[str, Any], field: str) -> None:
    value = case.get(field, [])
    if not isinstance(value, list):
        _fail(field, "必须是 list")

    for index, action_spec in enumerate(value):
        path = f"{field}[{index}]"
        if not isinstance(action_spec, dict):
            _fail(path, "必须是结构化 action 对象")
        parse_action(action_spec.get("action"), f"{path}.action")
        extract = action_spec.get("extract")
        if extract is not None and (not isinstance(extract, dict) or any(not isinstance(k, str) or not k.strip() or not isinstance(v, str) or not v.strip() for k, v in extract.items())):
            _fail(f"{path}.extract", "必须是非空变量名到非空路径的对象")


def _validate_steps(case: dict[str, Any]) -> set[Any]:
    value = case.get("steps", [])
    if not isinstance(value, list):
        _fail("steps", "必须是 list")

    step_ids: set[Any] = set()
    for ordinal, step in enumerate(value, 1):
        path = f"steps[{ordinal - 1}]"
        if not isinstance(step, dict):
            _fail(path, "必须是结构化 step 对象")

        step_id = step.get("step_id", ordinal)
        if isinstance(step_id, bool) or not isinstance(step_id, _STEP_ID_TYPES):
            _fail(f"{path}.step_id", "必须是字符串或整数")
        if isinstance(step_id, str) and not step_id.strip():
            _fail(f"{path}.step_id", "字符串不能为空")
        if step_id in step_ids:
            _fail(f"{path}.step_id", f"重复的 step_id: {step_id!r}")
        step_ids.add(step_id)

        parse_action(step.get("action"), f"{path}.action")

        extract = step.get("extract")
        if extract is not None:
            if not isinstance(extract, dict):
                _fail(f"{path}.extract", "必须是 dict")
            for name, expr in extract.items():
                if not isinstance(name, str) or not name.strip():
                    _fail(f"{path}.extract", "extract 变量名必须是非空字符串")
                if not isinstance(expr, str) or not expr.strip():
                    _fail(f"{path}.extract.{name}", "路径必须是非空字符串")

    return step_ids


def _validate_expected(case: dict[str, Any], step_ids: Iterable[Any]) -> None:
    value = case.get("expected", [])
    if not isinstance(value, list):
        _fail("expected", "必须是 list")

    known_steps = set(step_ids)
    for index, expected in enumerate(value):
        path = f"expected[{index}]"
        if not isinstance(expected, dict):
            _fail(path, "必须是 dict")

        layer = expected.get("layer", "L3")
        if not isinstance(layer, str) or layer not in _ALLOWED_LAYERS:
            _fail(f"{path}.layer", f"不支持: {layer!r}，支持 {sorted(_ALLOWED_LAYERS)}")

        expr = expected.get("expr")
        if not isinstance(expr, str) or not expr.strip():
            _fail(f"{path}.expr", "必须是非空字符串")

        op = expected.get("op", "eq")
        if not isinstance(op, str) or op not in SUPPORTED_OPS:
            _fail(f"{path}.op", f"不支持: {op!r}，支持 {sorted(SUPPORTED_OPS)}")

        if "step" in expected:
            step = expected["step"]
            if isinstance(step, bool) or not isinstance(step, _STEP_ID_TYPES) or step not in known_steps:
                _fail(f"{path}.step", f"引用了不存在的 step_id: {step!r}")


def _implementation(case: dict[str, Any], project_dir: Path) -> Path:
    raw = case.get("automation", {}).get("implementation")
    if not isinstance(raw, str) or not raw.strip() or Path(raw).is_absolute():
        _fail("automation.implementation", "must be a relative Python file")
    root = Path(project_dir).resolve()
    path = (root / raw).resolve()
    if not path.is_relative_to(root) or path.suffix != ".py" or not path.is_file():
        _fail("automation.implementation", "must exist within project")
    return path


def validate_case(case: dict[str, Any], *, project_dir: Path | None = None) -> dict[str, Any]:
    """Validate and return the original case for convenient executor chaining."""
    if not isinstance(case, dict):
        raise CaseValidationError("case: 必须是 dict")
    automation_status(case)
    model = case.get("execution_model", "dsl")
    if not isinstance(model, str) or model not in ("dsl", "pytest"):
        _fail("execution_model", "must be dsl or pytest")
    case_type = case.get("type", "api")
    if not isinstance(case_type, str) or case_type not in {"api", "workflow", "perf"}:
        _fail("type", "必须是 api / workflow / perf 之一")
    if model == "pytest":
        for field in ("inputs", "expectations"):
            if not isinstance(case.get(field), dict):
                _fail(field, "must be an object")
        for field in ("steps", "expected", "preconditions", "cleanup"):
            if case.get(field):
                _fail(field, "pytest logic belongs in Python")
        raw = case.get("automation", {}).get("implementation")
        if not isinstance(raw, str) or not raw.strip():
            _fail("automation.implementation", "must be a relative Python file")
        if project_dir is not None:
            _implementation(case, project_dir)
        for field in ("requirement_ids", "acceptance_criteria"):
            refs = case.get(field, [])
            if not isinstance(refs, list) or any(not isinstance(ref, str) or not ref.strip() for ref in refs):
                _fail(field, "must be an array of nonempty IDs")

    for field in ("preconditions", "steps", "expected", "cleanup"):
        # Omission means an empty list; an explicitly declared value must be a list.
        value = case.get(field, [])
        if not isinstance(value, list):
            _fail(field, "必须是 list")

    params = case.get("_params")
    if params is not None and not isinstance(params, dict):
        _fail("_params", "必须是 dict")

    auth_mode = case.get("auth", _DEFAULT_AUTH_MODE)
    if not isinstance(auth_mode, str) or auth_mode not in _ALLOWED_AUTH_MODES:
        _fail(
            "auth",
            f"必须是 {sorted(_ALLOWED_AUTH_MODES)} 之一；"
            f"缺省 {_DEFAULT_AUTH_MODE!r}（向后兼容）。",
        )

    _validate_action_list(case, "preconditions")
    step_ids = _validate_steps(case)
    _validate_expected(case, step_ids)
    _validate_action_list(case, "cleanup")
    return case


def validate_case_traceability(
    case: dict[str, Any],
    index: Mapping[str, Any],
) -> dict[str, Any]:
    """opt-in:校验 case 中 requirement_ids / acceptance_criteria 是否真在 index 里。

    与 ``validate_case`` 的关系:
      - ``validate_case`` 验 case DSL 形状(step/action/expected 结构)
      - 本函数验 case 引用的追踪 ID 是否能解析到 ``index``（来自
        ``workbench.catalog.RequirementIndex.load(project)``)

    为什么 opt-in: ``execute_case`` / ``case_schema`` 与项目文件系统零依赖,
    本函数允许项目侧在 conftest / 数据加载阶段显式传入 index 来加这道闸,
    而 framework 默认行为不变（向后兼容已有契约测试）。

    参数:
      case:  用例 dict,需含 ``requirement_ids`` 与 ``acceptance_criteria``
             (任一可空;空时本函数不触发任何引用的)
      index: 形如 ``RequirementIndex`` —— 含 ``requirements`` 与
             ``acceptance_criteria`` 两个 Mapping;本函数 duck-type,不强制
             引入 workbench 依赖

    异常:
      CaseValidationError —— 引用了不在 index 中的 requirement_id /
        acceptance_criteria,或 acceptance_criteria 关联的 requirement
        不在 case 的 requirement_ids 中
    """
    case_id = str(case.get("case_id", "<unknown>"))
    requirements: Mapping[str, Any] = index.get("requirements") or {}
    acceptance_criteria: Mapping[str, str] = index.get("acceptance_criteria") or {}
    req_ids = case.get("requirement_ids") or []
    ac_ids = case.get("acceptance_criteria") or []

    for req_id in req_ids:
        if req_id not in requirements:
            raise CaseValidationError(
                f"{INVALID_REF_TAG} {case_id}.requirement_ids[{req_id!r}]:"
                f" 引用不存在的需求 {req_id!r}"
            )
    for ac_id in ac_ids:
        if ac_id not in acceptance_criteria:
            raise CaseValidationError(
                f"{INVALID_REF_TAG} {case_id}.acceptance_criteria[{ac_id!r}]:"
                f" 引用不存在的验收标准 {ac_id!r}"
            )
        parent = acceptance_criteria[ac_id]
        if parent not in req_ids:
            raise CaseValidationError(
                f"{INVALID_REF_TAG} {case_id}.acceptance_criteria[{ac_id!r}]:"
                f" 未同时关联所属需求 {parent!r}"
            )
    return case


def resolve_auth_mode(case: dict[str, Any]) -> str:
    """Return the effective auth mode for a case (default = ``authenticated``).

    注意：此函数是**宽松降级**路径,与 ``validate_case`` 的严格校验**并存**:

      - 正常 case 加载路径(testcases 加载 → ``validate_case``):``auth`` 字段
        非法会直接抛 ``CaseValidationError``,case 不被加载
      - 底层调用者(executor / agent 直接构造 case dict / 测试桩):``auth``
        字段非法不应让整 case 报废,降级为 ``authenticated`` 跑完即可

    写新代码时:**永远先过 ``validate_case``**,只有绕过 schema 的最底层调用
    才能依赖本函数的 fallback 行为。fallback 不是"允许非法配置",而是
    "防止绕过 schema 的边角场景炸掉整 case"。
    """
    mode = case.get("auth", _DEFAULT_AUTH_MODE)
    if not isinstance(mode, str) or mode not in _ALLOWED_AUTH_MODES:
        return _DEFAULT_AUTH_MODE
    return mode
