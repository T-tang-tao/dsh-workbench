"""result.json 收集与落盘（Agent 消费的一级产物）。

结构由 core/report/result_schema.json 定义，utils/result_validation.py 校验：
    summary.{all,success,fail,error,skipped,pass_rate}
    cases[].{case_id,name,status,retries,steps[].data.assert_result,log_data,attachments,broke_at}

稳定字段（三框架提示词/技能依赖，改动需走变更记录）：
    summary.* / cases[].case_id / cases[].status / cases[].steps[].data.assert_result

扩展字段（不破坏契约，可在 case 级落档）：
    cases[].failure_class — issue #55：fail/error 时由 classify_failure() 分配，
    取值 env / script / product / data / unknown；success / skipped / pass_flaky
    时不写该字段，向后兼容旧 result.json。
"""
from __future__ import annotations

import hashlib
import json
import os
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from security.redaction import redact
from utils.case_schema import canonical_case_id
from utils.logger import get_case_id, log as _default_log
from utils.result_validation import quality_gate, validate_result


# issue #55: 失败归因分类使用的 exception 关键字映射。
# case_runner assigns failure categories when status is fail/error.
_ENV_EXC_TYPES = frozenset({
    "ConnectionError", "ConnectTimeout", "ReadTimeout", "Timeout",
    "NewConnectionError", "MaxRetryError", "ProxyError", "SSLError",
    "DNSError", "gaierror", "RemoteDisconnected",
})
_DATA_EXC_TYPES = frozenset({
    "LookupError", "MissingCredentials", "MissingAccount",
    "AuthorizationError", "AuthError",
})
_PRODUCT_EXC_TYPES = frozenset({
    "AssertionError", "SchemaError", "JSONDecodeError",
})
_SCRIPT_EXC_TYPES = frozenset({
    "KeyError", "TypeError", "AttributeError", "ImportError",
    "PolicyViolation", "RuntimeError", "NameError", "ValueError",
})

VALID_FAILURE_CLASSES = frozenset({"env", "product", "data", "unknown"})


def _warn_duplicate_result_json(
    existing_path: Path,
    *,
    run_id: Optional[str] = None,
    project: Optional[str] = None,
) -> None:
    """issue #70：落盘 result.json 前检测同名文件，命中则 warn（不阻断）。

    输出单条结构化日志，包含 timestamp / run_id / project / existing_path，
    便于事后按 run_id 检索重复落盘事件。重复通常意味着 run_id 复用或目录被外部占用，
    当前实现选择覆盖写入 + 留痕，不阻塞 runner 继续。
    """
    timestamp = datetime.now(timezone.utc).isoformat()
    fields = {
        "timestamp": timestamp,
        "run_id": run_id or "-",
        "project": project or "-",
        "existing_path": str(existing_path),
    }
    _default_log.warning(
        "result.json 重复落盘告警 event=duplicate_result_json "
        "timestamp=%(timestamp)s run_id=%(run_id)s project=%(project)s "
        "existing_path=%(existing_path)s",
        fields,
    )


def classify_failure(
    *,
    status: str,
    error: Optional[str] = None,
    exc_type: Optional[str] = None,
    env_check: Optional[Dict[str, Any]] = None,
    assert_results: Optional[List[Dict[str, Any]]] = None,
) -> str:
    """把单 case 失败归到 env / script / product / data / unknown。

    返回 ``""`` 表示「无需写 failure_class 字段」（success / skipped / pass_flaky），
    调用方据此决定是否在 result.json 中落档，保证向后兼容。

    优先级：
      1. status 非 fail/error -> 返回 ""
      2. env-check 整体失败 -> "env"
      3. exc_type 命中已知映射 -> 立即返回
      4. error 文本模糊匹配作为兜底
      5. status=fail 且有断言失败 -> "product"
      6. 其它 -> "unknown"

    env_check 形如 conftest._env_check_gate() 的返回值：{"passed": bool, "checks": [...]}。
    """
    if status not in ("fail", "error"):
        return ""

    if isinstance(env_check, dict) and env_check.get("passed") is False:
        return "env"

    if exc_type:
        if exc_type in _ENV_EXC_TYPES:
            return "env"
        if exc_type in _DATA_EXC_TYPES:
            return "data"
        if exc_type in _PRODUCT_EXC_TYPES:
            return "product"
        if exc_type in _SCRIPT_EXC_TYPES:
            return "script"

    err_text = (error or "").lower()
    if err_text:
        env_tokens = (
            "connectionerror", "connecttimeout", "readtimeout",
            "newconnectionerror", "maxretryerror", "gaierror",
            "timeout", "remote end closed", "connection reset",
            "connection refused", "name or service not known",
        )
        if any(token in err_text for token in env_tokens):
            return "env"
        data_tokens = (
            "missingcredentials", "missingaccount",
            "authorizationerror", "autherror", "credential",
        )
        if any(token in err_text for token in data_tokens):
            return "data"
        script_tokens = (
            "keyerror", "typeerror", "attributeerror",
            "policyviolation", "importerror", "nameerror",
        )
        if any(token in err_text for token in script_tokens):
            return "script"
        product_tokens = ("assertionerror", "schemaerror", "jsondecodeerror")
        if any(token in err_text for token in product_tokens):
            return "product"

    if status == "fail" and assert_results:
        if any(not item.get("passed") for item in assert_results if isinstance(item, dict)):
            return "product"

    return "unknown"


class _StepContext:
    """recorder.step(...) 返回的上下文管理器，自动管理 result_step 状态。

    使用 with 时：
      __enter__ → result_step="started"
      无异常退出 __exit__ → result_step="done"
      异常退出 __exit__ → result_step="error"（异常继续冒泡）

    测试代码用 ``s.response = {...}`` / ``s.request_data = {...}`` 填充数据。
    """

    def __init__(self, record: Dict[str, Any], recorder: "CaseRecorder"):
        self._record = record
        self._recorder = recorder

    # ── with 协议 ──
    def __enter__(self):
        self._record["result_step"] = "started"
        _default_log.info("[步骤开始] step=%s name=%s status=started",
                          self._record["step_id"], self._record["step_name"])
        return self

    def __exit__(self, exc_type, exc, tb):
        if exc_type is not None:
            self._record["result_step"] = "error"
        elif self._record["result_step"] != "error":
            self._record["result_step"] = "done"
        _default_log.info("[步骤结果] step=%s name=%s status=%s", self._record["step_id"],
                          self._record["step_name"], self._record["result_step"])
        _default_log.debug("[步骤详情] step=%s data=%s", self._record["step_id"],
                           json.dumps(redact(self._record["data"]), ensure_ascii=False, default=str)[:4000])
        return False  # 不吞异常

    # ── 便捷属性 ──
    @property
    def request_data(self):
        return self._record["data"].get("request_data")

    @request_data.setter
    def request_data(self, value):
        self._record["data"]["request_data"] = value

    @property
    def response(self):
        return self._record["data"].get("response")

    @response.setter
    def response(self, value):
        self._record["data"]["response"] = value

    def fail(self, message: str):
        """在 with 内部标记此步骤为 error，然后可选择抛出异常。"""
        self._record["result_step"] = "error"
        self._record["data"]["error"] = message
        self._recorder.status = "error"
        self._recorder.error = message


class CaseRecorder:
    """单个用例的记录器，由 fixture/插件持有，逐步填充。"""

    def __init__(self, case_id: str, name: str, nodeid: str = ""):
        self.case_id = case_id
        self.name = name
        self.nodeid = nodeid
        self.status: str = "success"
        self.retries: int = 0
        self.duration: float | None = None
        self.steps: List[Dict[str, Any]] = []
        self._step_index: Dict[Any, Dict[str, Any]] = {}
        self.assert_results: List[Dict[str, Any]] = []
        self.attachments: List[str] = []
        self.log_data: Optional[str] = None
        self.error: Optional[str] = None
        self.broke_at: Any = None
        self.requirement_ids: List[str] = []
        self.acceptance_criteria: List[str] = []
        self.precondition_results: List[Dict[str, Any]] = []
        self.cleanup_results: List[Dict[str, Any]] = []
        self.auth_mode: str = "authenticated"
        self.failure_class: str = ""
        self.priority = "P2"
        self.executed = False
        self.finalized = False
        self.identity_source = "nodeid" if case_id == nodeid else "case_id"
        self.case_digest: str | None = None
        self.instance_digest: str | None = None
        # 未评审/已停用的自动化用例属本轮范围外：仍记 skipped，但不计入
        # p0_skipped，也不否决 quality_gate，只在摘要里单列披露。
        self.out_of_scope = False

    def link(self, requirement_ids=None, acceptance_criteria=None):
        """记录需求与验收标准链接，供执行结果反向追踪。"""
        self.requirement_ids = list(requirement_ids or [])
        self.acceptance_criteria = list(acceptance_criteria or [])

    def set_auth_mode(self, mode: str) -> None:
        """记录本用例在哪个 auth 模式下跑，结果可见。"""
        self.auth_mode = mode

    def step(self, step_name, request_data=None, response=None, step_id=None, result_step="done") -> "_StepContext":
        """记录一个测试步骤，返回可 with 的上下文管理器。

        with recorder.step("POST /login", request_data=payload) as s:
            resp = http.post(...)
            s.response = {"status": resp.status, "body": resp.json()}
        # 退出 with 自动 result_step="done"；异常冒泡时自动 result_step="error"

        非 with 用法可直接写入步骤记录，但 result_step 不会被自动更新。
        """
        if step_id is None:
            step_id = len(self.steps) + 1
        record = {
            "step_id": step_id,
            "step_name": step_name,
            "result_step": result_step,
            "data": {"request_data": request_data, "response": response, "assert_result": []},
        }
        self.steps.append(record)
        self._step_index[step_id] = record
        _default_log.info("[步骤记录] step=%s name=%s", step_id, step_name)
        _default_log.debug("[步骤详情] step=%s request=%s response=%s", step_id,
                           json.dumps(redact(request_data), ensure_ascii=False, default=str)[:4000],
                           json.dumps(redact(response), ensure_ascii=False, default=str)[:4000])
        return _StepContext(record, self)

    def assert_(self, layer, expr, op, expected, actual, passed, step_idx=None):
        rec = {"layer": layer, "expr": expr, "op": op, "expected": expected, "actual": actual, "passed": passed}
        self.assert_results.append(rec)
        _default_log.log(20 if passed else 40, "[断言结果] %s step=%s [%s] %s %s | expected=%s actual=%s",
                         "PASS" if passed else "FAIL", step_idx, layer, expr, op,
                         redact(expected), redact(actual))
        # 按真实 step_id 定位；未指定 step 时仍归档到最后一个已执行步骤。
        if self.steps:
            if step_idx is None:
                target = self.steps[-1]
            else:
                target = self._step_index.get(step_idx)
                if target is None:
                    raise ValueError(f"断言引用了未记录的 step_id: {step_idx!r}")
            target["data"]["assert_result"].append(rec)
        if not passed:
            self.status = "fail"

    def attach(self, path: str):
        self.attachments.append(path)

    def to_dict(self) -> Dict[str, Any]:
        payload: Dict[str, Any] = {
            "case_id": self.case_id,
            "name": self.name,
            "nodeid": self.nodeid,
            "priority": self.priority,
            "executed": self.executed,
            "finalized": self.finalized,
            "identity_source": self.identity_source,
            "case_digest": self.case_digest,
            "instance_digest": self.instance_digest,
            "out_of_scope": self.out_of_scope,
            "duration": self.duration,
            "status": self.status,
            "retries": self.retries,
            "broke_at": self.broke_at,
            "error": self.error,
            "auth_mode": self.auth_mode,
            "requirement_ids": self.requirement_ids,
            "acceptance_criteria": self.acceptance_criteria,
            "steps": self.steps,
            "log_data": self.log_data,
            "attachments": self.attachments,
            "precondition_results": self.precondition_results,
            "cleanup_results": self.cleanup_results,
        }
        if self.status in ("fail", "error"):
            payload["failure_class"] = self.failure_class or classify_failure(
                status=self.status,
                error=self.error,
                assert_results=self.assert_results,
            )
        return payload


class RunResult:
    """全局运行结果收集器（单例）。"""

    _instance: Optional["RunResult"] = None

    def __init__(self):
        self.meta: Dict[str, Any] = {}
        self.cases: List[Dict[str, Any]] = []
        self.registry: Dict[str, CaseRecorder] = {}
        self.env_check: Optional[Dict[str, Any]] = None

    @classmethod
    def instance(cls) -> "RunResult":
        if cls._instance is None:
            cls._instance = cls()
        return cls._instance

    @classmethod
    def reset(cls):
        cls._instance = None

    def start(self, **meta):
        self.meta.update(meta)

    def recorder(self, nodeid: str, case_id: str = "", name: str = "") -> CaseRecorder:
        if nodeid not in self.registry:
            self.registry[nodeid] = CaseRecorder(case_id or nodeid, name or nodeid, nodeid=nodeid)
        return self.registry[nodeid]

    def add_case(self, case_dict: Dict[str, Any]):
        case = dict(case_dict)
        case.setdefault("priority", "P2")
        case.setdefault("executed", case.get("status") in {"success", "fail", "pass_flaky"})
        case.setdefault("finalized", case.get("status") != "incomplete")
        case.setdefault("identity_source", "case_id")
        case.setdefault("requirement_ids", [])
        case.setdefault("acceptance_criteria", [])
        case.setdefault("out_of_scope", False)
        self.cases.append(case)

    def set_env_check(self, data: Dict[str, Any]):
        self.env_check = data

    def build(self) -> Dict[str, Any]:
        counts = {"success": 0, "fail": 0, "error": 0, "skipped": 0, "pass_flaky": 0, "incomplete": 0}
        for c in self.cases:
            st = c.get("status", "success")
            counts[st] = counts.get(st, 0) + 1
        all_count = len(self.cases)
        executed = sum(bool(case.get("executed")) for case in self.cases)
        out_of_scope_skipped = sum(
            case.get("status") == "skipped" and bool(case.get("out_of_scope")) for case in self.cases
        )
        # 只有范围内（已评审且启用）的 P0 跳过才否决门禁；未评审/停用属范围外。
        p0_skipped = sum(
            case.get("status") == "skipped"
            and case.get("priority") == "P0"
            and not bool(case.get("out_of_scope"))
            for case in self.cases
        )
        considered = all_count - counts["skipped"]
        passed = counts["success"] + counts["pass_flaky"]
        pass_rate = "0%" if considered == 0 else f"{round(passed / considered * 100)}%"
        # 分母口径必须随数字一起发布：skipped 不计入分母，只读 pass_rate 会把
        # "大部分被跳过"误读成"全部通过"。这里显式带上分子/分母、选中数与跳过数。
        basis = f"{passed}/{considered} executed ({all_count} selected, {counts['skipped']} skipped"
        if p0_skipped:
            basis += f", {p0_skipped} P0"
        if out_of_scope_skipped:
            basis += f", {out_of_scope_skipped} 范围外"
        summary = {
            "all": all_count,
            "selected": all_count,
            "executed": executed,
            "success": counts["success"],
            "fail": counts["fail"],
            "error": counts["error"],
            "skipped": counts["skipped"],
            "pass_flaky": counts["pass_flaky"],
            "incomplete": counts["incomplete"],
            "p0_skipped": p0_skipped,
            "out_of_scope_skipped": out_of_scope_skipped,
            "pass_rate": pass_rate,
            "pass_rate_basis": basis + ")",
        }
        result = {
            "schema_version": 3,
            "state": self.meta.get("state", "completed"),
            "attempt": int(self.meta.get("attempt", 1)),
            "run_id": self.meta.get("run_id"),
            "project": self.meta.get("project"),
            "suite": self.meta.get("suite"),
            "env": self.meta.get("env"),
            "level": self.meta.get("level"),
            "start": self.meta.get("start"),
            "end": time.strftime("%Y-%m-%d %H:%M:%S"),
            "summary": summary,
            "cases": self.cases,
            "environment_passed": self.env_check.get("passed") if self.env_check is not None else None,
        }
        result["quality_gate"] = quality_gate(result)
        return result

    @staticmethod
    def _atomic_json(path: Path, value: Any) -> None:
        payload = json.dumps(redact(value), ensure_ascii=False, indent=2)
        fd, temp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                handle.write(payload)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temp_name, path)
        except BaseException:
            try:
                os.unlink(temp_name)
            except FileNotFoundError:
                pass
            raise

    def write(self, out_dir: str) -> Path:
        out = Path(out_dir)
        out.mkdir(parents=True, exist_ok=True)
        result_path = out / "result.json"
        # issue #70: result.json 落盘前检测同名文件，命中则 warn 但不阻断。
        # 期望路径：run_id 在每轮 runner 启动时由 security.ids 生成/校验，
        # 正常情况下不会撞名；命中通常意味着复用 run_id 重复执行或目录被外部进程占用，
        # 此时需在 run 日志留痕，便于审计与排障，但不应中断当前落盘。
        if result_path.exists():
            _warn_duplicate_result_json(
                result_path,
                run_id=self.meta.get("run_id"),
                project=self.meta.get("project"),
            )
        original = self.build()
        validate_result(original)
        result = redact(original)
        for raw_case, safe_case in zip(original["cases"], result["cases"]):
            if raw_case["identity_source"] != "nodeid":
                safe_case["case_id"] = canonical_case_id(raw_case["case_id"])
            nodeid = raw_case.get("nodeid")
            if nodeid and nodeid != safe_case.get("nodeid"):
                # Redaction can merge distinct parameter IDs; publish a stable
                # opaque locator without retaining the sensitive source text.
                safe_case["nodeid"] = "nodeid-sha256:" + hashlib.sha256(nodeid.encode("utf-8")).hexdigest()
                if raw_case["identity_source"] != "canonical" and raw_case["case_id"] == nodeid:
                    safe_case["case_id"] = safe_case["nodeid"]
        validate_result(result)
        self._atomic_json(result_path, result)
        environment = dict(self.env_check) if self.env_check is not None else {
            "passed": True, "checks": [], "scope": "not_required", "probe_executed": False,
            "detail": "selected pytest cases did not request the environment fixture",
        }
        environment.update({key: result[key] for key in ("run_id", "project", "suite", "env")})
        self._atomic_json(out / "env-check.json", environment)
        return result_path


def current_case_id() -> str:
    return get_case_id()
