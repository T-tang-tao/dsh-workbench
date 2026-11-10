from __future__ import annotations

import csv
import re
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Mapping

from yaml import YAMLError

from .defects import defect_ledger_path
from .feedback import feedback_ledger_path, normalize_feedback_status
from .proposals import proposals_ledger_path
from .io import load_data, write_json
from .case_csv import read_table as read_case_table, reviewed_flag, split_multi
from .ledger_io import check_ledger_header
from .product_entries import parse_entry_refs
from .review_table import review_rows
from utils.case_schema import automation_status, canonical_case_id, validate_case
from utils.project_cases import case_files


@dataclass
class Catalog:
    project: Path
    requirements: list[dict[str, Any]] = field(default_factory=list)
    cases: list[dict[str, Any]] = field(default_factory=list)
    defects: list[dict[str, Any]] = field(default_factory=list)
    feedback: list[dict[str, Any]] = field(default_factory=list)
    proposals: list[dict[str, Any]] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    source_modules: dict[str, str] = field(default_factory=dict)
    visual_case_ids: set[str] = field(default_factory=set)

    def case_module(self, case: Mapping[str, Any]) -> str:
        """Resolve display membership without changing the executable case payload."""
        explicit = case.get("module")
        if isinstance(explicit, str) and explicit.strip():
            return explicit.strip()
        return self.source_modules.get(case.get("_source", ""), "")


# ---------------------------------------------------------------------------
# 引用存在性诊断标签（issue #31）
#
# audit 输出的错误/警告带前缀标签,让下游(agent / dashboard)能程序化分类:
#   [INVALID_REF]  case 引用了不存在的 requirement_id / acceptance_criteria
#                  （也会用于 ac_id 未同时关联所属 requirement_id 的场景）
#   [ZERO_COV]     requirement / acceptance_criteria 在索引中存在但没被任何
#                  case 引用 —— "合法存在但孤立",与 invalid-reference 语义不同
#   无标签          格式错误 / 重复 ID / 字段缺失等结构性错误
#
# 这条契约在 render_markdown 不变（仍渲染所有 errors/warnings）,
# 但 diagnostics 字段以结构化形式提供这两类,便于分类处理。
# ---------------------------------------------------------------------------
INVALID_REF_TAG = "[INVALID_REF]"
ZERO_COV_TAG = "[ZERO_COV]"
COVERAGE_STATUSES = {"active", "pending", "blocked", "draft", "deferred"}


@dataclass(frozen=True)
class RequirementIndex:
    """追踪 ID 索引（issue #31 引用存在性校验的数据源）。

    framework 定义接口,项目通过 ``requirements.yaml`` 提供数据。
    调用方应通过 ``RequirementIndex.load(project)`` 构建;``audit()`` 与
    ``validate_case_traceability`` 都接受此对象,避免重复读 yaml。
    """

    requirements: Mapping[str, dict[str, Any]]
    acceptance_criteria: Mapping[str, str]  # ac_id -> parent requirement_id
    prefix: str | None

    @classmethod
    def load(cls, project: Path) -> "RequirementIndex":
        """读项目 ``requirements.yaml`` 构造索引。

        行为与原 ``audit()`` 内部 inline 一致:
          - 重复 ID 抛 ``ValueError``（结构性问题,不适合静默吞掉）
          - ID 格式问题继续保留（不在 load 阶段过滤;由 audit 的 errors 上报）
        """
        project = project.resolve()
        req_path = _catalog_requirements_path(project)
        data = load_data(req_path, None)
        requirements: dict[str, dict[str, Any]] = {}
        acs: dict[str, str] = {}
        prefix = _extract_prefix(project)
        if isinstance(data, dict):
            for req in (data.get("requirements") or []):
                if not isinstance(req, dict):
                    continue
                req_id = str(req.get("requirement_id", "")).strip()
                if not req_id or req_id in requirements:
                    continue
                requirements[req_id] = req
                for ac in (req.get("acceptance_criteria") or []):
                    if not isinstance(ac, dict):
                        continue
                    ac_id = str(ac.get("ac_id") or "").strip()
                    if not ac_id or ac_id in acs:
                        continue
                    acs[ac_id] = req_id
        return cls(requirements=requirements, acceptance_criteria=acs, prefix=prefix)


# ---------------------------------------------------------------------------
# ID 格式规则（issue #27）
#
# 强约束：项目里所有稳定 ID 都必须能用前缀 + 字段语义反查。
#  - requirement_id: ``<PREFIX>-<DOMAIN>-<NN>``       例: ``OAMS-BASE-001``
#  - acceptance_criteria id: ``<requirement_id>-AC-NNN``  例: ``OAMS-BASE-001-AC-001``
#  - case_id: ``<prefix>_<module>_<功能>_<测试点>_<NN>``  例: ``oams_auth_login_right_01``
#    （当前规范全小写；校验兼容历史大写 ID，前缀比较不区分大小写）
#
# case_id 的结构规则是「分段 + 数字序号」，**不设长度上限**：前缀较长的项目
# （如 prefix=ORDER_CENTER，合法 ID ``order_center_order_amount_negative_01``
# 共 37 字符）必须能用。历史上这里曾有 32 字符的人为上限，导致长前缀项目被
# 误报「case_id 格式不合规」、驾驶舱整体显示「项目汇总存在读取问题」。
# 不要为 case_id 再引入任何其它长度阈值。
#
# 这些 regex 是工作面（与 audit 错误消息挂钩），不放过"看起来对、但实际双轨"
# 的 ID。校验只在 audit 阶段做：保留对老项目的渐进迁移，不让 data_loader 阶段
# 失败导致现有 case 全部跑不起来。
#
# requirement_id 末段必须为数字序号（NN）；不允许 ``OAMS-BASE-ABC`` /
# ``OAMS-BASE-`` / ``OAMS-BASE-001-FOO`` 这种"末段任意字符"的伪合规形态
# 通过 audit。
#
# 前缀段必须与 ``workbench.project.init_project`` 的 prefix 规则保持一致
# （``[A-Z][A-Z0-9_]{1,15}``，允许下划线）。两处规则一旦分叉，带 ``-`` 的项目 ID
# 会由 ``create_project`` 生成带下划线的前缀，却永远写不出合规的
# requirement_id / ac_id，audit 恒 FAIL（见回归测试 test_id_prefix_consistency）。
# ---------------------------------------------------------------------------
_REQUIREMENT_ID_RE = re.compile(r"^[A-Z][A-Z0-9_]{1,15}-[A-Z][A-Z0-9-]*-\d+$")
_AC_ID_RE = re.compile(r"^[A-Z][A-Z0-9_]{1,15}-[A-Z][A-Z0-9-]*-AC-\d+$")
_CASE_ID_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_]+_\d+$")


def _extract_prefix(project: Path) -> str | None:
    """从 ``TEST_PROJECT.yaml`` 读 project.prefix；若不存在则返回 ``None``。"""
    manifest_path = project / "TEST_PROJECT.yaml"
    if not manifest_path.exists():
        return None
    data = load_data(manifest_path, None)
    if not isinstance(data, dict):
        return None
    project_block = data.get("project") or {}
    prefix = project_block.get("prefix")
    return prefix.strip() if isinstance(prefix, str) and prefix.strip() else None


def _validate_id_format(value: str, kind: str, prefix: str | None) -> str | None:
    """ID 格式强校验：违反时返回错误消息；合规返回 ``None``。

    ``kind`` ∈ {requirement, ac, case}，影响选用哪条 regex。
    当 ``prefix`` 非空时额外检查 ID 必须以该前缀打头。
    """
    if not value or not isinstance(value, str):
        return f"{kind} ID 缺失"
    if kind == "requirement":
        if not _REQUIREMENT_ID_RE.match(value):
            return f"requirement_id 格式不合规: {value!r}（期望 <PREFIX>-<DOMAIN>-<NN>，如 OAMS-BASE-001）"
        if prefix and not value.startswith(prefix + "-"):
            return f"requirement_id 前缀必须是 {prefix}-：{value!r}"
    elif kind == "ac":
        if not _AC_ID_RE.match(value):
            return f"ac_id 格式不合规: {value!r}（期望 <REQUIREMENT_ID>-AC-<NN>，如 OAMS-BASE-001-AC-001）"
        if prefix and not value.startswith(prefix + "-"):
            return f"ac_id 前缀必须是 {prefix}-：{value!r}"
    elif kind == "case":
        if not _CASE_ID_RE.match(value):
            return f"case_id 格式不合规: {value!r}（期望 <prefix>_<module>_<功能>_<测试点>_<序号>，如 oams_auth_login_right_01；不设长度上限，长前缀如 ORDER_CENTER 同样合法）"
        if prefix and not value.lower().startswith(prefix.lower() + "_"):
            return f"case_id 前缀必须是 {prefix}_（大小写不敏感）：{value!r}"
    return None


def _display_path(path: Path, project: Path) -> str:
    try:
        return str(path.relative_to(project))
    except ValueError:
        return str(path)


def _items(path: Path, key: str, catalog: Catalog, required: bool = True) -> list[dict[str, Any]]:
    data = load_data(path, None)
    if data is None:
        message = f"缺少治理文件: {_display_path(path, catalog.project)}"
        (catalog.errors if required else catalog.warnings).append(message)
        return []
    if not isinstance(data, dict) or not isinstance(data.get(key, []), list):
        catalog.errors.append(f"{_display_path(path, catalog.project)} 的 {key} 必须是数组")
        return []
    return [x for x in data.get(key, []) if isinstance(x, dict)]


def load_catalog(project: Path) -> Catalog:
    project = project.resolve()
    catalog = Catalog(project=project)
    catalog.requirements = _items(_catalog_requirements_path(project), "requirements", catalog)
    catalog.defects = _items(defect_ledger_path(project), "defects", catalog, required=False)
    # 反馈台账是新增资产：新建项目与老项目还没有 feedback.yaml 时保持安静（首次记录反馈时由写入方创建），
    # 否则「缺少治理文件」会作为常驻警告出现在多个页面上。
    feedback_path = feedback_ledger_path(project)
    catalog.feedback = (
        [{**item, "status": normalize_feedback_status(item.get("status"))}
         for item in _items(feedback_path, "feedback", catalog, required=False)]
        if feedback_path.is_file() else []
    )
    # 方案台账是新增资产：老项目没有 proposals.yaml 时保持安静，不额外制造治理告警。
    proposals_path = proposals_ledger_path(project)
    if proposals_path.is_file():
        catalog.proposals = _items(proposals_path, "proposals", catalog, required=False)
    try:
        paths = case_files(project)
    except (ValueError, OSError) as exc:
        catalog.errors.append(str(exc))
        paths = []
    for path in paths:
        data = load_data(path, {}) or {}
        if not isinstance(data, dict) or not isinstance(data.get("cases", []), list):
            catalog.errors.append(f"{path.relative_to(project)} 的 cases 必须是数组")
            continue
        source = path.relative_to(project).as_posix()
        metadata = data.get("meta")
        module = metadata.get("module") if isinstance(metadata, dict) else None
        if isinstance(module, str) and module.strip():
            catalog.source_modules[source] = module.strip()
        for case in data.get("cases", []):
            if isinstance(case, dict):
                item = dict(case)
                item["_source"] = source
                catalog.cases.append(item)
    if (project / "TEST_PROJECT.yaml").is_file():
        # Reuse the manifest-owned compiler for reference validation only. Keep
        # visual cases out of legacy execution payloads, coverage and digests.
        from dev_workbench.automation import compiled_cases
        try:
            compiled = compiled_cases(project)
            catalog.visual_case_ids = {case["case_id"] for rows in compiled.values() for _, case in rows}
        except (OSError, ValueError, TypeError, YAMLError) as exc:
            catalog.errors.append(f"自动化资产无效: {exc}")
    return catalog


def _duplicates(items: list[dict[str, Any]], key: str) -> set[str]:
    seen: set[str] = set()
    dup: set[str] = set()
    for item in items:
        value = str(item.get(key, "")).strip()
        if value in seen:
            dup.add(value)
        elif value:
            seen.add(value)
    return dup


def _design_csv_files(project: Path) -> list[Path]:
    """功能设计 CSV 的发现口径（与页面 :mod:`dev_workbench.assets` 一致）。

    默认扫 ``docs/`` 下的 ``功能用例.csv`` 与「用例管理 / 测试用例」目录；清单声明了
    ``assets.designs`` / ``assets.functional_cases`` 时只扫声明目录里的全部 CSV。
    """
    try:
        manifest = load_data(project / "TEST_PROJECT.yaml", {}) or {}
    except (OSError, YAMLError, ValueError):
        manifest = {}
    assets = manifest.get("assets") if isinstance(manifest, dict) else None
    declared = (assets or {}).get("designs", (assets or {}).get("functional_cases"))
    roots: list[Path] = []
    if declared is not None:
        values = declared if isinstance(declared, list) else [declared]
        for item in values:
            if not isinstance(item, str) or not item.strip():
                continue
            path = (project / item).resolve()
            roots.append(path if path.is_dir() else path.parent)
    else:
        roots = [project / "docs"]
    found: list[Path] = []
    for root in roots:
        if not root.is_dir():
            continue
        for path in root.rglob("*.csv"):
            relative = path.relative_to(project)
            conventional = path.name == "功能用例.csv" or any(
                "用例管理" in part or part == "测试用例" for part in relative.parts
            )
            if declared is None and not conventional:
                continue
            found.append(path)
    return sorted(found)


def _functional_case_rows(project: Path) -> tuple[list[dict[str, Any]], list[str]]:
    """功能用例 CSV 的逐行事实（含产品文档条目锚点与评审结论）。

    返回值第二项是「表头里根本没有『产品文档条目』列」的文件：整列缺失说明这份 CSV
    还没进入新模型（先建产品文档、再写用例），按文件报一次提示，而不是逐行刷
    「未填写」。列存在而单元格为空才是错误，由 audit 逐行判。
    """
    rows: list[dict[str, Any]] = []
    missing_anchor: list[str] = []
    for path in _design_csv_files(project):
        try:
            table = read_case_table(path)
        except (OSError, UnicodeError, csv.Error, ValueError):
            continue
        if not table.has_product_entries_column:
            missing_anchor.append(path.relative_to(project).as_posix())
        for raw in table.rows:
            case_id = canonical_case_id(raw["caseId"])
            if not case_id:
                continue
            rows.append({
                "caseId": case_id,
                "productDocEntries": parse_entry_refs(raw["productDocEntriesRaw"]),
                "requirementIds": split_multi(raw["requirementsRaw"]),
                "reviewed": reviewed_flag(raw["reviewStatus"]),
                "module": raw["module"],
                # 用例所属模块取 CSV 所在目录（docs/功能模块/<module_id>/功能用例.csv）：
                # 条目编号只在本模块内唯一，第 9 列必须按这个作用域解析。
                "moduleId": path.parent.name,
                "hasAnchorColumn": table.has_product_entries_column,
                "source": f"{path.relative_to(project).as_posix()}:{raw['_line']}",
            })
    return rows, missing_anchor


def _functional_case_ids(project: Path) -> set[str]:
    """功能用例 CSV 里的 case_id 集合（归一化后）。

    功能用例（``docs/功能模块/<module>/功能用例.csv``）与自动化执行项（``testcases/*.yaml``）
    是两类真实存在的用例：前者能评审、能派执行、能被缺陷引用，后者才参与执行。缺陷台账的
    「关联用例 / 回归用例」两种都允许，所以校验集合必须合并；否则页面能从功能用例里选到
    某个 ID，保存后 audit 却报「用例不存在」。
    """
    return {row["caseId"] for row in _functional_case_rows(project)[0]}


def _product_entry_index(project: Path) -> dict[str, Any]:
    """产品文档条目索引（懒导入 ``dev_workbench.product_docs``：它反向 import 本模块）。"""

    class _Context:
        project_dir = project

    from dev_workbench.product_docs import product_entry_index

    try:
        return product_entry_index(_Context())
    except Exception as exc:  # noqa: BLE001 - 索引失败降级成空索引，错误由调用方上报
        return {"available": False, "entries": {}, "modules": [], "active_entries": [],
                "errors": [f"产品文档条目索引不可用：{exc}"]}


def audit(project: Path) -> dict[str, Any]:
    catalog = load_catalog(project)
    # 文件头注释块是台账的书面契约（code/docs/data-model.md 5.5）：写协议的写后不变量
    # 只管得到走写协议的写入；旧版运行时副本或协议外直接改文件会把整块注释丢掉，
    # 只有这条只读审计能在机检里发现。
    ledger_path = _catalog_requirements_path(catalog.project)
    if ledger_path.is_file():
        header_problem = check_ledger_header(ledger_path)
        if header_problem:
            catalog.errors.append(f"requirements.yaml 文件头注释块不合约定：{header_problem}")
    # `index` 用于 case 端引用存在性校验 + 提供 prefix。
    # `audit()` 的循环里仍要自己重建 req_by_id / ac_by_id,因为它要做
    # 格式校验、重复 ID、ac_id 配对等增量判断;不能复用 index.load() 的
    # 结果(否则会被 dedup continue 跳掉这些检查 —— issue #31 refactor
    # 时已踩过:见 PR test_audit_rejects_* 系列回归)。
    index = RequirementIndex.load(catalog.project)
    prefix = index.prefix
    req_by_id: dict[str, dict[str, Any]] = {}
    ac_by_id: dict[str, str] = {}
    case_by_id: dict[str, dict[str, Any]] = {}
    diagnostics_invalid_ref: list[dict[str, Any]] = []
    diagnostics_zero_cov: list[dict[str, Any]] = []

    for dup in sorted(_duplicates(catalog.requirements, "requirement_id")):
        catalog.errors.append(f"重复需求 ID: {dup}")
    for dup in sorted(_duplicates(catalog.cases, "case_id")):
        catalog.errors.append(f"重复用例 ID: {dup}")
    for dup in sorted(_duplicates(catalog.defects, "defect_id")):
        catalog.errors.append(f"重复缺陷 ID: {dup}")

    for req in catalog.requirements:
        req_id = str(req.get("requirement_id", "")).strip()
        if not req_id:
            catalog.errors.append("存在缺少 requirement_id 的需求")
            continue
        if req_id in req_by_id:
            continue  # duplicate 已在上面报
        format_err = _validate_id_format(req_id, "requirement", prefix)
        if format_err:
            catalog.errors.append(format_err)
        req_by_id[req_id] = req
        criteria = req.get("acceptance_criteria") or []
        if not criteria:
            catalog.errors.append(f"需求 {req_id} 缺少 acceptance_criteria")
        for ac in criteria:
            if not isinstance(ac, dict) or not ac.get("ac_id") or not ac.get("text"):
                catalog.errors.append(f"需求 {req_id} 存在不完整验收标准")
                continue
            ac_id = str(ac["ac_id"])
            if ac_id in ac_by_id:
                catalog.errors.append(f"重复验收标准 ID: {ac_id}")
                continue
            ac_err = _validate_id_format(ac_id, "ac", prefix)
            if ac_err:
                catalog.errors.append(ac_err)
            if not ac_id.startswith(req_id + "-AC-"):
                catalog.errors.append(
                    f"ac_id {ac_id} 未与所属 requirement_id {req_id} 配对（应满足 {req_id}-AC-NNN）"
                )
            ac_by_id[ac_id] = req_id

    # 模块 README 评审表引用存在性（产品文档 BR-03）：评审表里写的需求 ID 必须能在台账里找到，
    # 否则就是「给一条不存在的需求记了评审结论」，页面会把它当孤儿数据展示。
    requirement_data = load_data(_catalog_requirements_path(catalog.project), {}) or {}
    declarations = requirement_data.get("modules", []) if isinstance(requirement_data, dict) else []
    declarations = [item for item in declarations if isinstance(item, dict)] if isinstance(declarations, list) else []
    reviews = review_rows(catalog.project, declarations)
    for requirement_id, review_row in reviews["rows"].items():
        if requirement_id in req_by_id:
            continue
        catalog.errors.append(
            f"{INVALID_REF_TAG} 评审表引用不存在的需求 {requirement_id}（{review_row['source']}）"
        )
        diagnostics_invalid_ref.append({
            "case_id": "",
            "reference_type": "review_table",
            "reference_id": requirement_id,
            "source": review_row["source"],
        })
    for requirement_id in reviews["duplicates"]:
        catalog.warnings.append(f"评审表里需求 {requirement_id} 出现多行，以最后一行为准")
    for display in reviews["unreadable"]:
        catalog.warnings.append(f"评审表不可读：{display}")
    for display in reviews["missing_columns"]:
        catalog.warnings.append(f"评审表缺少「需求 ID」或「结论」列，按未评审处理：{display}")

    req_to_cases: dict[str, list[str]] = {key: [] for key in req_by_id}
    ac_to_cases: dict[str, list[str]] = {key: [] for key in ac_by_id}
    automated = 0
    for case in catalog.cases:
        case_id = str(case.get("case_id", "")).strip()
        if not case_id:
            catalog.errors.append(f"{case.get('_source')} 存在缺少 case_id 的用例")
            continue
        if case_id in case_by_id:
            continue
        case_err = _validate_id_format(case_id, "case", prefix)
        if case_err:
            catalog.errors.append(case_err)
        case_by_id[case_id] = case
        fields = ("title", "priority", "type", "inputs", "expectations") if case.get("execution_model") == "pytest" else ("title", "priority", "type", "steps", "expected")
        for required in fields:
            if required not in case:
                catalog.errors.append(f"用例 {case_id} 缺少字段 {required}")
        try:
            validate_case(case, project_dir=project)
            if automation_status(case) == "automated":
                automated += 1
        except ValueError as exc:
            catalog.errors.append(f"用例 {case_id} DSL 无效: {exc}")
        req_ids = case.get("requirement_ids") or []
        ac_ids = case.get("acceptance_criteria") or []
        for name, refs in (("requirement_ids", req_ids), ("acceptance_criteria", ac_ids)):
            if not isinstance(refs, list) or any(not isinstance(ref, str) or not ref.strip() for ref in refs):
                catalog.errors.append(f"用例 {case_id} 的 {name} 必须是非空 ID 字符串数组")
        req_ids = [ref for ref in req_ids if isinstance(ref, str) and ref.strip()] if isinstance(req_ids, list) else []
        ac_ids = [ref for ref in ac_ids if isinstance(ref, str) and ref.strip()] if isinstance(ac_ids, list) else []
        if not req_ids:
            catalog.warnings.append(f"用例 {case_id} 未关联需求")
        if not ac_ids:
            catalog.warnings.append(f"用例 {case_id} 未关联验收标准")
        for req_id in req_ids:
            if req_id not in req_by_id:
                catalog.errors.append(f"{INVALID_REF_TAG} 用例 {case_id} 引用不存在的需求 {req_id}")
                diagnostics_invalid_ref.append({
                    "case_id": case_id,
                    "reference_type": "requirement",
                    "reference_id": req_id,
                })
            else:
                req_to_cases[req_id].append(case_id)
        for ac_id in ac_ids:
            if ac_id not in ac_by_id:
                catalog.errors.append(
                    f"{INVALID_REF_TAG} 用例 {case_id} 引用不存在的验收标准 {ac_id}"
                )
                diagnostics_invalid_ref.append({
                    "case_id": case_id,
                    "reference_type": "acceptance_criteria",
                    "reference_id": ac_id,
                })
            else:
                ac_to_cases[ac_id].append(case_id)
                expected_req = ac_by_id[ac_id]
                if expected_req not in req_ids:
                    catalog.errors.append(
                        f"{INVALID_REF_TAG} 用例 {case_id} 的验收标准 {ac_id} 未同时关联所属需求 {expected_req}"
                    )
                    diagnostics_invalid_ref.append({
                        "case_id": case_id,
                        "reference_type": "acceptance_criteria_parent",
                        "reference_id": ac_id,
                        "expected_parent": expected_req,
                    })

    for identity in sorted(catalog.visual_case_ids & case_by_id.keys()):
        catalog.errors.append(f"重复用例 ID: {identity}")
    known_case_ids = {canonical_case_id(value) for value in case_by_id} | {
        canonical_case_id(value) for value in catalog.visual_case_ids
    } | _functional_case_ids(project)

    # --- 功能用例的产品文档条目锚点：覆盖率的分母与分子都按条目算 -----------------
    # 用例不再锚需求 AC：改产品文档就知道哪些用例要改；需求只在自己的
    # impact_case_ids 里记录受影响的用例（反向引用）。
    functional_rows, missing_anchor_files = _functional_case_rows(project)
    for missing in missing_anchor_files:
        catalog.warnings.append(
            f"{missing} 缺少「产品文档条目」列（第 9 列必填，本轮未做锚点校验）")
    entry_index = _product_entry_index(project)
    entry_meta: dict[str, dict[str, Any]] = entry_index.get("entries") or {}
    for message in entry_index.get("errors") or []:
        catalog.warnings.append(message)
    # 「来源需求」写成认不出的编号 → 条目静默掉出归属，只能靠这里报出来（warning，不改判据）。
    for message in entry_index.get("warnings") or []:
        catalog.warnings.append(message)
    active_entries: list[str] = list(entry_index.get("active_entries") or [])
    entry_to_cases: dict[str, list[str]] = {identity: [] for identity in entry_meta}
    reviewed_functional = {row["caseId"] for row in functional_rows if row["reviewed"]}
    from dev_workbench.product_docs import entry_key

    for row in functional_rows:
        functional_id = row["caseId"]
        row_module = str(row.get("moduleId") or "")
        # 功能用例的「关联需求」只记来源、不进条目覆盖率，但它确实是需求侧的覆盖证据：
        # 一个需求被功能用例引用过就不该再报 [ZERO_COV]。
        for req_ref in row["requirementIds"]:
            if req_ref in req_to_cases and functional_id not in req_to_cases[req_ref]:
                req_to_cases[req_ref].append(functional_id)
        for identity in row["productDocEntries"]:
            # 条目编号只在用例所属模块里解析：两个模块各写 F-01 是正常的，
            # 不能靠「全局先声明者」决定这条用例锚到了谁。
            key = entry_key(row_module, identity)
            if key in entry_meta:
                # 同一用例重复写同一编号（或同一需求被同一条用例多次引用）只计一次，
                # 否则 case_ids 里出现重复项，任何「按用例数」的读数都会被这条噪音放大。
                if functional_id not in entry_to_cases[key]:
                    entry_to_cases[key].append(functional_id)
                continue
            # A 模块的用例写 B 模块的条目：名字确实存在，但跨模块引用本期一律不成立，
            # 报 warning 而不是静默命中别人家的同名条目。
            owners = sorted({str(meta.get("moduleId") or "")
                             for meta in entry_meta.values() if meta.get("entryId") == identity})
            if owners:
                catalog.warnings.append(
                    f"功能用例 {functional_id} 属于模块 {row_module or '?'}，却锚了模块 "
                    f"{'、'.join(item or '?' for item in owners)} 的产品文档条目 {identity}："
                    f"跨模块引用本期不计入覆盖（{row['source']}）")
                continue
            catalog.errors.append(
                f"{INVALID_REF_TAG} 功能用例 {functional_id} 引用不存在的产品文档条目 {identity}"
                f"（用例模块 {row_module or '?'}，{row['source']}）"
            )
            diagnostics_invalid_ref.append({
                "case_id": functional_id,
                "reference_type": "product_entry",
                "reference_id": identity,
                "module_id": row_module,
            })
        if row["hasAnchorColumn"] and not row["productDocEntries"]:
            catalog.errors.append(
                f"功能用例 {functional_id} 未填写「产品文档条目」（第 9 列必填，{row['source']}）")
    covered_entry_ids = {
        identity for identity, cases in entry_to_cases.items()
        if any(case_id in reviewed_functional for case_id in cases)
    }
    covered_entries = [identity for identity in active_entries if identity in covered_entry_ids]

    # 需求侧覆盖率：需求 ↔ 条目 的归属只认条目所在行的「来源需求」列
    # （唯一实现是 product_docs.entry_source_requirements，不在这里再解析一遍文档）。
    # 覆盖 = 条目被至少一条已评审功能用例锚中；没有来源需求的条目不摊派给任何需求。
    entry_sources: dict[str, list[str]] = {
        identity: list((meta or {}).get("sources") or []) for identity, meta in entry_meta.items()
    }
    requirement_entries: dict[str, list[str]] = {req_id: [] for req_id in req_by_id}
    for identity in entry_meta:  # 保持条目在文档里的出现顺序
        for req_ref in entry_sources.get(identity, []):
            if req_ref in requirement_entries:
                requirement_entries[req_ref].append(identity)
    entry_covered: dict[str, int] = {
        req_id: sum(identity in covered_entry_ids for identity in identities)
        for req_id, identities in requirement_entries.items()
    }

    # 需求只在 impact_case_ids 里反向标注「改这个需求要回头改哪些用例」。
    for req_id, req in req_by_id.items():
        impact = req.get("impact_case_ids") or []
        if not isinstance(impact, list) or any(
            not isinstance(item, str) or not item.strip() for item in impact
        ):
            catalog.errors.append(f"需求 {req_id} 的 impact_case_ids 必须是非空字符串数组")
            continue
        for case_ref in impact:
            if canonical_case_id(case_ref) not in known_case_ids:
                catalog.errors.append(
                    f"{INVALID_REF_TAG} 需求 {req_id} 的 impact_case_ids 引用了不存在的用例 {case_ref}"
                )
                diagnostics_invalid_ref.append({
                    "requirement_id": req_id,
                    "reference_type": "impact_case",
                    "reference_id": case_ref,
                })

    defect_rows = []
    for defect in catalog.defects:
        defect_id = str(defect.get("defect_id", "")).strip()
        if not defect_id:
            catalog.errors.append("存在缺少 defect_id 的缺陷")
            continue
        bad_reqs = [x for x in defect.get("requirement_ids", []) if x not in req_by_id]
        bad_cases = [x for x in defect.get("case_ids", []) if canonical_case_id(x) not in known_case_ids]
        if bad_reqs:
            catalog.errors.append(f"缺陷 {defect_id} 关联不存在的需求: {', '.join(bad_reqs)}")
        if bad_cases:
            catalog.errors.append(f"缺陷 {defect_id} 关联不存在的用例: {', '.join(bad_cases)}")
        regression = defect.get("regression_case_ids") or []
        bad_regression = [x for x in regression if canonical_case_id(x) not in known_case_ids]
        if bad_regression:
            catalog.errors.append(f"缺陷 {defect_id} 回归用例不存在: {', '.join(bad_regression)}")
        if defect.get("status") in {"resolved", "closed"} and not regression:
            catalog.warnings.append(f"已解决缺陷 {defect_id} 未沉淀回归用例")
        defect_rows.append({
            "defect_id": defect_id,
            "status": defect.get("status"),
            "requirements": defect.get("requirement_ids", []),
            "cases": defect.get("case_ids", []),
            "regression_cases": regression,
        })

    policy, policy_errors = _load_traceability_gates(catalog.project)
    catalog.errors.extend(policy_errors)
    statuses = policy["coverage_statuses"]
    req_states = {key: str(req.get("status", "draft")) for key, req in req_by_id.items()}
    ac_records = {str(ac["ac_id"]): ac for req in req_by_id.values() for ac in req.get("acceptance_criteria", []) if isinstance(ac, dict) and ac.get("ac_id")}
    ac_states = {key: str(ac_records[key].get("status", "draft")) for key in ac_by_id}
    for kind, states in (("requirement", req_states), ("acceptance_criteria", ac_states)):
        for key, state in states.items():
            if state not in COVERAGE_STATUSES:
                catalog.errors.append(f"{kind} {key} 存在未知 status: {state}")
    # Invalid declarations fail audit and cannot silently reduce the denominator.
    included_reqs = {key for key, state in req_states.items() if state in statuses or state not in COVERAGE_STATUSES}
    included_acs = {key for key, state in ac_states.items() if state in statuses or state not in COVERAGE_STATUSES}
    # zero-coverage：需求在本轮覆盖率分母内、且它的产品文档条目没有任何一条被「已评审」
    # 功能用例锚中。只为本轮覆盖率分母内的记录发 warning：draft/deferred 的需求本来就
    # 允许未覆盖，逐条上报会把真正的读取/结构问题淹没在几十条噪声里。诊断明细仍保留
    # 全部需求，并带上 status/included 与条目分母/分子，便于需要时还原完整视图。
    #
    # 验收标准不再发诊断：用例锚的是产品文档条目，AC 与用例之间已经没有直接关联，
    # 「这条 AC 没有用例引用」在新模型下恒为真——留着它只会和条目口径自相矛盾。
    for key in sorted(req_by_id):
        total_entries = len(requirement_entries[key])
        if entry_covered[key]:
            continue
        state = req_states[key]
        included = state in statuses or state not in COVERAGE_STATUSES
        diagnostics_zero_cov.append({
            "reference_type": "requirement",
            "reference_id": key,
            "status": state,
            "included": included,
            "entry_total": total_entries,
            "entry_covered": 0,
        })
        if included:
            catalog.warnings.append(
                f"{ZERO_COV_TAG} 需求 {key} 在索引中存在,但没有任何已评审用例锚中它的产品文档条目"
                f"（归属条目 {total_entries} 条）"
            )
    req_total, ac_total = len(req_by_id), len(ac_by_id)
    req_denominator, ac_denominator = len(included_reqs), len(included_acs)
    req_covered = sum(entry_covered[key] > 0 for key in included_reqs)
    ac_covered = sum(bool(ac_to_cases[key]) for key in included_acs)
    by_status = {}
    for state in sorted(set(req_states.values()) | set(ac_states.values())):
        by_status[state] = {
            "requirements": sum(value == state for value in req_states.values()),
            "requirements_included": sum(req_states[key] == state for key in included_reqs),
            "requirements_covered": sum(value == state and entry_covered[key] > 0 for key, value in req_states.items()),
            "acceptance_criteria": sum(value == state for value in ac_states.values()),
            "acceptance_criteria_included": sum(ac_states[key] == state for key in included_acs),
            "acceptance_criteria_covered": sum(value == state and bool(ac_to_cases[key]) for key, value in ac_states.items()),
        }
    # 高风险零覆盖只认需求：AC 不再是覆盖单位，按 AC 报会给出「高风险 AC 未覆盖」
    # 这种在新模型下恒成立、且与条目口径不一致的结论。
    high_risks = []
    for key, state in req_states.items():
        risk = req_by_id[key].get("risk", "medium")
        if risk in {"high", "critical"} and not entry_covered[key]:
            high_risks.append({
                "reference_type": "requirement",
                "reference_id": key,
                "risk": risk,
                "status": state,
                "included": key in included_reqs,
                "entry_total": len(requirement_entries[key]),
                "entry_covered": 0,
            })

    matrix = []
    for req_id, req in req_by_id.items():
        entries = requirement_entries[req_id]
        covered_in_row = sum(identity in covered_entry_ids for identity in entries)
        matrix.append({
            "requirement_id": req_id,
            "title": req.get("title", ""),
            "risk": req.get("risk", "medium"),
            "status": req_states[req_id], "included": req_id in included_reqs,
            "exclusion_reason": None if req_id in included_reqs else "status excluded by coverage_statuses",
            "case_ids": sorted(req_to_cases[req_id]),
            "impact_case_ids": sorted({
                canonical_case_id(item) for item in (req.get("impact_case_ids") or [])
                if isinstance(item, str) and item.strip()
            }),
            # 需求侧覆盖口径（唯一）：分子 = 被已评审功能用例锚中的条目数，
            # 分母 = 「来源需求」写明本需求的产品文档条目数（草稿文档里的条目也算，
            # 它确实描述了这条需求；全局条目覆盖率另有一套只收 active 文档的分母）。
            "entry_total": len(entries),
            "entry_covered": covered_in_row,
            "entry_coverage": round(covered_in_row / len(entries) * 100, 2) if entries else 0,
            "product_entries": [
                {"entry_id": str((entry_meta.get(key) or {}).get("entryId") or key),
                 "entry_key": key,
                 "module_id": str((entry_meta.get(key) or {}).get("moduleId") or ""),
                 "covered": key in covered_entry_ids,
                 "case_ids": sorted(entry_to_cases.get(key, []))}
                for key in entries
            ],
            "acceptance_criteria": [
                {"ac_id": ac.get("ac_id"), "covered_by": sorted(ac_to_cases.get(str(ac.get("ac_id")), [])),
                 "status": ac_states.get(str(ac.get("ac_id")), "draft"), "included": str(ac.get("ac_id")) in included_acs,
                 "exclusion_reason": None if str(ac.get("ac_id")) in included_acs else "status excluded by coverage_statuses"}
                for ac in req.get("acceptance_criteria", []) if isinstance(ac, dict)
            ],
        })
    # 需求侧条目覆盖率的全局数：分母 = 覆盖率分母内需求的归属条目总数，
    # 分子 = 其中被已评审功能用例锚中的条目数。
    entry_requirement_total = sum(len(requirement_entries[key]) for key in included_reqs)
    entry_requirement_covered = sum(entry_covered[key] for key in included_reqs)
    return {
        "generated_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "project": str(catalog.project),
        "summary": {
            "requirements": req_total,
            "acceptance_criteria": ac_total,
            "requirement_denominator": req_denominator, "acceptance_criteria_denominator": ac_denominator,
            "requirements_covered": req_covered, "acceptance_criteria_covered": ac_covered,
            "cases": len(case_by_id),
            "automated_cases": automated,
            "functional_cases": len(functional_rows),
            "reviewed_functional_cases": len(reviewed_functional),
            "defects": len(catalog.defects),
            # 产品文档条目覆盖率（唯一口径）：分母 = active 文档里定义过的条目数，
            # 分子 = 被至少一条「已评审」功能用例引用的条目数。
            "product_entries_denominator": len(active_entries),
            "product_entries_covered": len(covered_entries),
            "product_entry_coverage": round(len(covered_entries) / len(active_entries) * 100, 2) if active_entries else 0,
            "requirement_coverage": round(req_covered / req_denominator * 100, 2) if req_denominator else 0,
            # 需求侧条目覆盖：分母内需求的归属条目里，多少条被已评审用例锚中。
            "requirement_entry_total": entry_requirement_total,
            "requirement_entry_covered": entry_requirement_covered,
            "requirement_entry_coverage": round(entry_requirement_covered / entry_requirement_total * 100, 2) if entry_requirement_total else 0,
            "acceptance_criteria_coverage": round(ac_covered / ac_denominator * 100, 2) if ac_denominator else 0,
            "automation_coverage": round(automated / len(case_by_id) * 100, 2) if case_by_id else 0,
        },
        "coverage_policy": {"coverage_statuses": statuses, "missing_status": "draft", "fail_high_risk_zero_coverage": policy["fail_high_risk_zero_coverage"]},
        "coverage_by_status": by_status,
        "matrix": matrix,
        # 条目级覆盖率明细：分母里的条目逐条列出，谁被哪几条已评审用例引用一目了然。
        # 条目明细：列出索引里的全部条目（含 draft 文档），逐条带模块与文档状态；
        # 覆盖率分母另算，只数 active 文档（summary.product_entries_denominator）。
        "product_entries": [
            {
                "entry_id": str((entry_meta.get(key) or {}).get("entryId") or key),
                # 作用域身份（<module>/<entry>）：同名条目在不同模块各算一条。
                "entry_key": key,
                "module_id": (entry_meta.get(key) or {}).get("moduleId", ""),
                "doc_path": (entry_meta.get(key) or {}).get("docPath", ""),
                "doc_status": (entry_meta.get(key) or {}).get("status", ""),
                "case_ids": sorted(entry_to_cases.get(key, [])),
                "covered": key in covered_entry_ids,
            }
            for key in entry_meta
        ],
        "defects": defect_rows,
        "errors": catalog.errors,
        "warnings": catalog.warnings,
        "diagnostics": {
            "invalid_reference": diagnostics_invalid_ref,
            "zero_coverage": diagnostics_zero_cov,
            "high_risk_zero_coverage": high_risks,
        },
    }


# ---------------------------------------------------------------------------
# Quality gate 配置的单一权威来源（issue #28）
#
# 之前 traceability 阈值在 ``requirements.yaml`` / ``quality-gates.yaml`` /
# 都有可能配置，``TEST_PROJECT.yaml`` 通过 ``assets.requirements`` 与
# ``assets.quality_gates`` 同时暴露两个入口，audit 实际只读 quality-gates，
# 改 requirements.yaml 无效，形成两套口径互相竞争。
#
# 唯一权威：``TEST_PROJECT.yaml`` 的 ``assets.requirements`` 路径下的
# ``traceability`` 段。``quality-gates.yaml`` 不再承载 traceability；
# 如果同时存在两份 traceability 配置，``apply_gates`` 直接报错，便于
# 迁移检测。
# ---------------------------------------------------------------------------
_DEFAULT_GATES = {
    "min_requirement_coverage": 0,
    "min_acceptance_criteria_coverage": 0,
    "min_automation_coverage": 0,
    "warnings_as_errors": False,
    # 规格（docs/modules/workbench.md「需求状态闭环与生命周期展示」）只把 active 计入覆盖率分母：项目未声明
    # traceability.coverage_statuses 时，draft/pending/blocked 都不进分母，
    # 否则未评审草稿会稀释覆盖率的真实口径。
    "coverage_statuses": ["active"],
    "fail_high_risk_zero_coverage": True,
}


def _requirements_path(project: Path) -> Path | None:
    """返回 ``assets.requirements`` 解析后的绝对路径；不存在或未配置返回 None。"""
    manifest_path = project / "TEST_PROJECT.yaml"
    if not manifest_path.exists():
        return None
    data = load_data(manifest_path, None)
    if not isinstance(data, dict):
        return None
    raw = (data.get("assets") or {}).get("requirements")
    if not isinstance(raw, str) or not raw.strip():
        return None
    candidate = Path(raw)
    resolved = candidate.resolve() if candidate.is_absolute() else (project / candidate).resolve()
    return resolved


def _catalog_requirements_path(project: Path) -> Path:
    configured = _requirements_path(project)
    if configured is not None:
        return configured
    requirements_dir = project / "docs" / "功能模块"
    if not requirements_dir.exists():
        requirements_dir = project / "docs" / "治理"
    if not requirements_dir.exists():
        requirements_dir = project / "governance"
    return requirements_dir / "requirements.yaml"


def _quality_gates_path(project: Path) -> Path | None:
    """返回 ``assets.quality_gates`` 解析后的绝对路径；不存在或未配置返回 None。"""
    manifest_path = project / "TEST_PROJECT.yaml"
    if not manifest_path.exists():
        return None
    data = load_data(manifest_path, None)
    if not isinstance(data, dict):
        return None
    raw = (data.get("assets") or {}).get("quality_gates")
    if not isinstance(raw, str) or not raw.strip():
        return None
    candidate = Path(raw)
    resolved = candidate.resolve() if candidate.is_absolute() else (project / candidate).resolve()
    return resolved


def _load_traceability_gates(project: Path) -> tuple[dict[str, Any], list[str]]:
    """读取 traceability 配置与冲突错误。

    返回 ``(gates, errors)``：``gates`` 是从唯一权威文件读到的阈值；
    ``errors`` 是配置冲突时的错误消息（直接挂到 audit 报告的 errors 上）。
    """
    errors: list[str] = []
    requirements_path = _catalog_requirements_path(project)
    gates: dict[str, Any] = dict(_DEFAULT_GATES)
    if requirements_path is not None and requirements_path.exists():
        data = load_data(requirements_path, {}) or {}
        section = data.get("traceability")
        if isinstance(section, dict):
            for key, value in section.items():
                if key in _DEFAULT_GATES:
                    gates[key] = value
        elif section is not None:
            errors.append(
                f"{_display_path(requirements_path, project)} 的 traceability 必须是对象"
            )

    # 冲突检测：quality-gates.yaml 若同时含 traceability 段，视为配置重复。
    quality_gates_path = _quality_gates_path(project)
    if quality_gates_path is not None and quality_gates_path.exists():
        data = load_data(quality_gates_path, {}) or {}
        legacy = data.get("traceability")
        if isinstance(legacy, dict) and legacy:
            req_display = (
                _display_path(requirements_path, project)
                if requirements_path is not None
                else "(未配置 assets.requirements)"
            )
            qg_display = _display_path(quality_gates_path, project)
            errors.append(
                "traceability 配置冲突：唯一权威来源是 "
                f"{req_display} 的 traceability 段，但 {qg_display} "
                "同时存在 traceability 配置。请把 traceability 段从 "
                f"{qg_display} 移除，或合并到 {req_display}。"
            )

    if not isinstance(gates["coverage_statuses"], list) or not all(isinstance(x, str) and x in COVERAGE_STATUSES for x in gates["coverage_statuses"]):
        errors.append("traceability.coverage_statuses 必须是已知状态数组: active/pending/blocked/draft/deferred")
        gates["coverage_statuses"] = list(_DEFAULT_GATES["coverage_statuses"])
    if type(gates["fail_high_risk_zero_coverage"]) is not bool:
        errors.append("traceability.fail_high_risk_zero_coverage 必须是布尔值")
        gates["fail_high_risk_zero_coverage"] = True
    return gates, errors


def apply_gates(report: dict[str, Any], project: Path) -> list[str]:
    """只返回门禁（traceability 阈值）新增的失败项。

    调用方通常在已含 ``report["errors"]`` 的列表上追加本函数结果；若这里再把
    基础错误带回来，同一条错误会被计数两次（曾是 audit 报 18 条实为 12 条的原因）。
    需要完整错误集的调用方请自行合并 ``report["errors"]``。
    """
    gates, config_errors = _load_traceability_gates(project)
    failures = list(config_errors)
    summary = report["summary"]
    checks = (
        ("min_requirement_coverage", "requirement_coverage", "需求覆盖率"),
        ("min_acceptance_criteria_coverage", "acceptance_criteria_coverage", "验收标准覆盖率"),
        ("min_automation_coverage", "automation_coverage", "自动化覆盖率"),
    )
    for config_key, metric_key, label in checks:
        minimum = gates.get(config_key)
        if minimum is not None and summary[metric_key] < float(minimum):
            failures.append(f"{label} {summary[metric_key]}% 低于门禁 {minimum}%")
    if gates.get("fail_high_risk_zero_coverage"):
        for risk in report.get("diagnostics", {}).get("high_risk_zero_coverage", []):
            if risk["included"]:
                failures.append(f"高风险 {risk['reference_type']} {risk['reference_id']} 零覆盖")
    if gates.get("warnings_as_errors"):
        failures.extend(report["warnings"])
    return failures


def render_markdown(report: dict[str, Any], gate_failures: list[str]) -> str:
    s = report["summary"]
    policy = report.get("coverage_policy") or {}
    diagnostics = report.get("diagnostics") or {}
    invalid_refs = diagnostics.get("invalid_reference") or []
    zero_covs = diagnostics.get("zero_coverage") or []
    lines = [
        "# 测试追踪审计报告", "",
        f"生成时间：{report['generated_at']}", "",
        "## 结论", "",
        f"质量门禁：{'FAIL' if gate_failures else 'PASS'}", "",
        "| 指标 | 数值 |", "|---|---:|",
        f"| 需求 | {s['requirements']} |",
        # 验收标准不再参与覆盖判定：只报总数，否则基线重置后会是一整排恒 0，看不出是没跑还是没覆盖。
        f"| 验收标准 | {s['acceptance_criteria']}（不计入任何分母） |",
        f"| 需求覆盖分母 | {s['requirement_denominator']} |",
        f"| 已覆盖需求（分母内） | {s['requirements_covered']} |",
        f"| 用例 | {s['cases']} |", f"| 自动化用例 | {s['automated_cases']} |",
        f"| 需求覆盖率 | {s['requirement_coverage']}% |",
        f"| 自动化覆盖率 | {s['automation_coverage']}% |", "",
        "## 覆盖口径", "",
        f"- coverage_statuses（纳入分母）：{', '.join(policy.get('coverage_statuses', [])) or '无'}",
        f"- 缺少 status：按 {policy.get('missing_status', 'draft')} 处理。未知状态报错并保守纳入分母。",
        f"- 分母内高风险零覆盖门禁：{str(policy.get('fail_high_risk_zero_coverage', True)).lower()}。排除项仍列出风险。", "",
        "| 状态 | 需求总数 | 需求分母 | 需求已覆盖 |",
        "|---|---:|---:|---:|",
    ]
    for state, counts in (report.get("coverage_by_status") or {}).items():
        lines.append(f"| {state} | {counts['requirements']} | {counts['requirements_included']} | {counts['requirements_covered']} |")
    lines += ["", "## 高风险零覆盖", "", "| 类型 | ID | 风险 | 状态 | 分母处理 |", "|---|---|---|---|---|"]
    high_risks = diagnostics.get("high_risk_zero_coverage") or []
    for row in high_risks:
        lines.append(f"| {row['reference_type']} | {row['reference_id']} | {row['risk']} | {row['status']} | {'纳入' if row['included'] else '排除（仍有高风险覆盖缺口）'} |")
    if not high_risks:
        lines.append("| - | - | - | - | 无 |")
    lines += ["",
        "## 引用存在性诊断（issue #31）", "",
        f"- [INVALID_REF] case 引用不存在的需求/验收标准: {len(invalid_refs)} 条",
        f"- [ZERO_COV] 索引中存在但零覆盖: {len(zero_covs)} 条", "",
        "## 需求到用例", "",
        "| 需求 | 风险 | 状态 | 分母处理 | 关联用例 | 产品文档条目覆盖 |", "|---|---|---|---|---|---|",
    ]
    for row in report["matrix"]:
        disposition = "纳入" if row["included"] else f"排除: {row['exclusion_reason']}"
        # 覆盖率的单位是产品文档条目（需求侧口径与页面一致）；条目为 0 时写「—」，
        # 0/0 的百分比没有意义。AC 明细仍留在 JSON 的 acceptance_criteria 里，不进这张表。
        entries = f"{row['entry_covered']}/{row['entry_total']}" if row["entry_total"] else "—"
        lines.append(f"| {row['requirement_id']} {row['title']} | {row['risk']} | {row['status']} | {disposition} | {', '.join(row['case_ids']) or '-'} | {entries} |")
    lines += ["", "## 门禁失败", ""] + ([f"- {x}" for x in gate_failures] or ["- 无"])
    lines += ["", "## 错误（按 [TAG] 分类）", ""] + (
        [f"- {x}" for x in report["errors"]] or ["- 无"]
    )
    lines += ["", "## 警告", ""] + ([f"- {x}" for x in report["warnings"]] or ["- 无"])
    return "\n".join(lines) + "\n"


def write_audit(report: dict[str, Any], output: Path, gate_failures: list[str], *, deduplicate=False) -> Path:
    from workbench.artifacts import publish_report
    return publish_report(output, {"traceability.json": report, "traceability.md": render_markdown(report, gate_failures)}, category="audit", gate="FAIL" if gate_failures else "PASS", deduplicate=deduplicate)
