#!/usr/bin/env python
"""需求质量机检（R1-R11）。

只读检查：读取项目的 requirements.yaml 与各模块 README，按规则输出 FAIL/WARN。
退出码：存在 FAIL 为 1，否则 0。不联网、不启动服务。

用法：
    python tools/lint-requirements.py <项目目录>
    python tools/lint-requirements.py <项目目录> --json
    python tools/lint-requirements.py <项目目录> --allow tools/lint-baseline.json
    python tools/lint-requirements.py <项目目录> --report-dir <报告目录> [--subject <名称>]

--allow 指向「已知待修」清单：只有清单里按 rule + match 显式登记、且写了 reason 的
历史失败会被打印成 BASELINE 并放行；其余失败仍然 FAIL、仍然退出码 1。清单不是垃圾桶，
修掉一条就删一条，防止新违规混进白名单。

--json 只输出机器可读结果；--report-dir 额外落两份文件：
    <目录>/<subject>-<YYYYMMDDTHHMMSSZ>.json  机检原始结果（完整 FAIL/WARN）
    <目录>/<subject>-<YYYYMMDDTHHMMSSZ>.md    结论摘要（不超过 20 行，不贴 JSON）
"""
from __future__ import annotations

import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

import yaml

FAIL = "FAIL"
WARN = "WARN"
DEFAULT_GATES = {
    "coverage_statuses": ["active"],
}
ID_RE = re.compile(r"^[A-Z][A-Z0-9_]{1,15}-[A-Z][A-Z0-9-]*-\d+$")
AC_RE = re.compile(r"^([A-Z][A-Z0-9_]{1,15}-[A-Z][A-Z0-9-]*-\d+)-AC-\d+$")
VAGUE = ("友好", "合理", "尽量", "等等", "若干", "尽快", "大概", "较好", "基本上", "差不多")
CHINESE_MODULE_RE = re.compile(r"[\u4e00-\u9fff]")
ANOMALY_HINTS = ("异常", "失败", "错误", "报错", "超时", "拒绝", "无权限", "401", "403", "404", "409",
                 "422", "500", "超限", "上限", "空值", "为空", "并发", "越界", "边界", "恢复", "重试",
                 "静默", "缺失", "不成立", "不通过", "不合格")
SECTION_TITLES = (
    "背景与问题", "目标与非目标", "用户与场景", "行为规则",
    "验收标准", "边界与异常", "非功能", "依赖、风险与待确认",
)
SOURCE_ANCHOR = re.compile(r"(\d{4}-\d{2}-\d{2}|docs/|runtime/|src/|tools/|projects/|skills/|[A-Za-z0-9_.-]+/[A-Za-z0-9_./-]+|用户)")


class Report:
    def __init__(self) -> None:
        self.failures: list[str] = []
        self.warnings: list[str] = []
        self.checks = 0

    def fail(self, rule: str, message: str) -> None:
        self.failures.append(f"[{rule}] {message}")

    def warn(self, rule: str, message: str) -> None:
        self.warnings.append(f"[{rule}] {message}")


def _read_yaml(path: Path) -> dict:
    """读需求台账；缺失或 YAML 损坏时给出可读错误并以非 0 退出，不静默通过。"""
    if not path.is_file():
        raise SystemExit(f"requirements file not found: {path}")
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    except yaml.YAMLError as exc:
        raise SystemExit(f"requirements YAML cannot be parsed: {path}: {exc}") from exc
    except OSError as exc:
        raise SystemExit(f"requirements file cannot be read: {path}: {exc}") from exc
    if not isinstance(data, dict):
        raise SystemExit(f"requirements must be an object: {path}")
    return data


CHANGE_ACTIONS = {"created", "updated", "reviewed", "activated", "returned"}
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _check_changes(data: dict, requirement_ids: set[str], report: "Report") -> None:
    """R11：变更流水格式。历史台账可能还没有 changes，缺字段不算失败。

    只做格式事实校验；记录内容是否充分由评审人判断。
    """
    raw = data.get("changes")
    if raw is None:
        return
    if not isinstance(raw, list):
        report.warn("R11", "changes 必须是数组")
        return
    for index, item in enumerate(raw, start=1):
        if not isinstance(item, dict):
            report.warn("R11", f"changes 第 {index} 条不是对象")
            continue
        date = str(item.get("date") or "").strip()
        identity = str(item.get("requirement_id") or "").strip()
        action = str(item.get("action") or "").strip()
        summary = str(item.get("summary") or "").strip()
        if not DATE_RE.match(date):
            report.warn("R11", f"changes 第 {index} 条 date 不是 YYYY-MM-DD: {date!r}")
        if not identity:
            report.warn("R11", f"changes 第 {index} 条缺少 requirement_id")
        elif identity not in requirement_ids:
            report.warn("R11", f"changes 第 {index} 条引用未登记需求 {identity}")
        if action not in CHANGE_ACTIONS:
            report.warn("R11", f"changes 第 {index} 条 action 非法: {action!r}")
        if not summary:
            report.warn("R11", f"changes 第 {index} 条缺少 summary")


def _readme_text(project: Path, docs: str | None) -> str | None:
    """读模块 README 正文；没声明目录或文件不存在时返回 ``None``（交给 R6/R7 报）。"""
    if not isinstance(docs, str) or not docs.strip():
        return None
    base = project / docs
    readme = base / "README.md" if base.is_dir() else base
    if not readme.is_file():
        return None
    try:
        return readme.read_text(encoding="utf-8")
    except OSError:
        return None


SECTION_NUMBER_RE = re.compile(r"^(\d+)\.\s+(.+)$")
SECTION_MIN_CHARS = 20


def _section_normalise(raw: str) -> tuple[str, int | None]:
    """把 ``8. 依赖、风险与待确认`` 拆成 ("依赖、风险与待确认", 8)；没有 ``N. `` 前缀时序号为 None。"""
    match = SECTION_NUMBER_RE.match(raw.strip())
    if not match:
        return raw.strip(), None
    return match.group(2).strip(), int(match.group(1))


def _requirement_sections(text: str, requirement_id: str) -> list[tuple[str, str]] | None:
    """取 ``## <需求ID>`` 章节里的 ``###`` 段：返回 [(段标题原文, 段正文)]，找不到该章节返回 None。

    只认二级标题行首词等于需求 ID 的章节；章节内部遇到下一个 ``## `` 即结束。这样
    ``需求索引``、评审表等其它二级章节不会混进来。
    """
    lines = text.splitlines()
    start: int | None = None
    for index, line in enumerate(lines):
        if not line.startswith("## "):
            continue
        heading = line[3:].strip()
        if heading and heading.split(maxsplit=1)[0] == requirement_id:
            start = index + 1
            break
    if start is None:
        return None
    collected: list[tuple[str, list[str]]] = []
    for line in lines[start:]:
        if line.startswith("## "):
            break
        if line.startswith("### "):
            collected.append((line[4:].strip(), []))
        elif collected:
            collected[-1][1].append(line)
    return [(raw, "\n".join(body)) for raw, body in collected]


def _check_section_structure(requirement_id: str, text: str | None, report: "Report") -> None:
    """R12：模块 README 的八段结构与顺序（段名清单复用 SECTION_TITLES，不另建一份）。"""
    if text is None:
        return
    sections = _requirement_sections(text, requirement_id)
    if sections is None:
        # README 里没有 ## <需求ID> 章节：R12 只管章节内部，缺整章不由这条规则判。
        return
    known = set(SECTION_TITLES)
    titles = [_section_normalise(raw)[0] for raw, _body in sections]

    # 1) 缺段：按「段名是否存在」判，避免缺一段后把后续每一段都报成顺序错。
    for position, expected in enumerate(SECTION_TITLES, start=1):
        if expected not in titles:
            report.fail("R12", f"{requirement_id} 缺少第 {position} 段「{expected}」")

    # 2) 顺序：只在「出现过的段」之间比序列，缺段已在上面单独报过。
    present_actual = [title for title in titles if title in known]
    present_expected = [title for title in SECTION_TITLES if title in set(titles)]
    if present_actual != present_expected:
        for expected, actual in zip(present_expected, present_actual):
            if expected != actual:
                position = SECTION_TITLES.index(expected) + 1
                report.fail(
                    "R12",
                    f"{requirement_id} 八段顺序错误：第 {position} 段应为「{expected}」，实际「{actual}」",
                )
                break

    # 3) 逐位检查标题写法（序号）与正文；顺序错的位置不再重复报标题不规范。
    for position, expected in enumerate(SECTION_TITLES, start=1):
        if position > len(sections):
            break
        raw, body = sections[position - 1]
        title, number = _section_normalise(raw)
        if title != expected:
            if title in known:
                continue
            report.fail(
                "R12",
                f"{requirement_id} 第 {position} 段标题不规范「{raw}」，应为「{position}. {expected}」",
            )
            continue
        if number != position:
            report.fail(
                "R12",
                f"{requirement_id} 第 {position} 段标题不规范「{raw}」，应为「{position}. {expected}」",
            )
            continue
        chars = len(re.sub(r"\s+", "", body))
        if chars == 0:
            report.fail("R12", f"{requirement_id} 第 {position} 段「{expected}」正文为空")
        elif chars < SECTION_MIN_CHARS:
            report.warn(
                "R12",
                f"{requirement_id} 第 {position} 段「{expected}」正文不足 {SECTION_MIN_CHARS} 字（{chars} 字）",
            )
    for position, (raw, _body) in enumerate(sections[len(SECTION_TITLES):], start=len(SECTION_TITLES) + 1):
        report.fail("R12", f"{requirement_id} 第 {position} 段标题不规范「{raw}」，应为「（无，八段已结束）」")


def _parse_args(argv: list[str]) -> tuple[Path, bool, Path | None, str, Path | None, int]:
    """解析「项目目录 + 可选 --json / --report-dir / --subject / --allow」；不认识的位置参数返回错误码。"""
    positional: list[str] = []
    as_json = False
    report_dir: Path | None = None
    subject = "需求机检"
    allow: Path | None = None
    index = 1
    while index < len(argv):
        item = argv[index]
        if item == "--json":
            as_json = True
        elif item == "--report-dir" and index + 1 < len(argv):
            report_dir = Path(argv[index + 1])
            index += 1
        elif item == "--subject" and index + 1 < len(argv):
            subject = argv[index + 1].strip() or subject
            index += 1
        elif item == "--allow" and index + 1 < len(argv):
            allow = Path(argv[index + 1])
            index += 1
        elif item.startswith("-"):
            return Path("."), as_json, report_dir, subject, None, 2
        else:
            positional.append(item)
        index += 1
    if len(positional) != 1:
        return Path("."), as_json, report_dir, subject, None, 2
    return Path(positional[0]).resolve(), as_json, report_dir, subject, allow, 0


def _load_allowlist(path: Path) -> list[dict]:
    """读「已知待修」清单（baseline）。

    设计：默认零容忍；只有显式登记过的历史违规可以被放过，新违规一律仍然 FAIL。
    清单条目 = ``{"rule": "R4", "match": "<失败消息里的唯一片段>", "reason": "为什么还没修"}``，
    ``reason`` 必填，避免把清单当垃圾桶。
    """
    if not path.is_file():
        raise SystemExit(f"--allow 文件不存在: {path}")
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise SystemExit(f"--allow 文件无法解析: {path}: {exc}") from exc
    rows = data.get("known") if isinstance(data, dict) else None
    if not isinstance(rows, list):
        raise SystemExit(f"--allow 文件缺少 known 数组: {path}")
    entries: list[dict] = []
    for index, row in enumerate(rows, start=1):
        if not isinstance(row, dict):
            raise SystemExit(f"--allow 第 {index} 条不是对象")
        rule = str(row.get("rule") or "").strip()
        match = str(row.get("match") or "").strip()
        reason = str(row.get("reason") or "").strip()
        if not (rule and match and reason):
            raise SystemExit(f"--allow 第 {index} 条必须同时有 rule / match / reason")
        entries.append({"rule": rule, "match": match, "reason": reason})
    return entries


def _apply_allowlist(failures: list[str], entries: list[dict]) -> tuple[list[str], list[str]]:
    """把清单命中的失败挪进「已知待修」，返回 (仍阻塞, 已放行)。"""
    kept: list[str] = []
    allowed: list[str] = []
    for message in failures:
        hit = None
        for entry in entries:
            if message.startswith(f"[{entry['rule']}] ") and entry["match"] in message:
                hit = entry
                break
        if hit is None:
            kept.append(message)
        else:
            allowed.append(f"{message}  ← 已知待修：{hit['reason']}")
    return kept, allowed


def _payload(project: Path, manifest: dict, report: "Report", acceptance_count: int, modules_count: int) -> dict:
    """机检结果的机器可读形状：结论、计数、逐条 FAIL/WARN，不含人读叙述。"""
    identity = str(((manifest.get("project") or {}).get("id")) or "").strip()
    return {
        "schema_version": 1,
        "tool": "lint-requirements",
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "project": {"id": identity, "path": project.as_posix()},
        "summary": {
            "requirements": report.checks,
            "acceptance_criteria": acceptance_count,
            "modules": modules_count,
            "failures": len(report.failures),
            "warnings": len(report.warnings),
        },
        "failures": list(report.failures),
        "warnings": list(report.warnings),
    }


def _write_report(directory: Path, subject: str, payload: dict) -> tuple[Path, Path]:
    """落原始 JSON + ≤20 行摘要 md；返回 (json, md)。"""
    directory.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    base = directory / f"{subject}-{stamp}"
    json_path = base.with_name(base.name + ".json")
    md_path = base.with_name(base.name + ".md")
    json_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=False) + "\n", encoding="utf-8")
    summary = payload["summary"]
    status = "PASS" if not summary["failures"] else "FAIL"
    lines = [
        f"# 需求机检摘要 · {status}",
        "",
        f"- 生成时间：{payload['generated_at']}",
        f"- 项目：{payload['project']['id'] or '(未命名)'}",
        f"- 需求 {summary['requirements']} 条 / AC {summary['acceptance_criteria']} 条 / 模块 {summary['modules']} 个",
        f"- FAIL {summary['failures']} 条，WARN {summary['warnings']} 条",
        f"- 原始结果：{json_path.name}",
    ]
    if payload["failures"]:
        lines.append("")
        lines.append("## FAIL（前 10 条）")
        lines.extend(f"- {message}" for message in payload["failures"][:10])
    if payload["warnings"]:
        lines.append("")
        lines.append("## WARN（前 5 条）")
        lines.extend(f"- {message}" for message in payload["warnings"][:5])
    md_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return json_path, md_path


def main(argv: list[str]) -> int:
    # 机器输出必须与终端代码页无关：中文 Windows 默认 cp936，管道里会直接崩。
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except (AttributeError, OSError):
        pass
    project, as_json, report_dir, subject, allow, status = _parse_args(argv)
    if status != 0:
        print(__doc__)
        return status
    allowed_entries = _load_allowlist(allow) if allow is not None else []
    if not (project / "TEST_PROJECT.yaml").is_file():
        raise SystemExit(f"TEST_PROJECT.yaml not found in {project}")
    manifest = yaml.safe_load((project / "TEST_PROJECT.yaml").read_text(encoding="utf-8")) or {}
    rel = (manifest.get("assets") or {}).get("requirements") or "docs/功能模块/requirements.yaml"
    req_path = project / rel
    data = _read_yaml(req_path)
    modules = data.get("modules") or []
    requirements = data.get("requirements") or []
    traceability = data.get("traceability") or {}
    report = Report()

    # ---- 基础结构 ----
    if not isinstance(modules, list) or not isinstance(requirements, list):
        raise SystemExit("modules 与 requirements 必须是数组")
    declared = {}
    for module in modules:
        if not isinstance(module, dict):
            report.fail("R7", "modules 中存在非对象条目")
            continue
        identity = str(module.get("module_id") or "").strip()
        if not identity:
            report.fail("R7", "模块缺少 module_id")
            continue
        if identity in declared:
            report.fail("R7", f"重复模块 {identity}")
        declared[identity] = module.get("docs")
        # R10：模块 ID 一律中文业务名，支持用 / 分层（如 项目管理/需求管理）。
        # 目录相对路径必须与完整模块 ID 逐段相等；排序由 modules 数组决定，不靠数字前缀。
        segments = identity.split("/")
        if any(not segment.strip() for segment in segments):
            report.fail("R10", f"模块 ID 不能包含空层级: {identity!r}")
        elif any(segment != segment.strip() for segment in segments):
            report.fail("R10", f"模块 ID 层级不能带首尾空白: {identity!r}")
        elif any(re.match(r"^\d+[-_]", segment) for segment in segments):
            report.fail("R10", f"模块 {identity} 的 ID 仍带数字前缀；模块 ID 只用中文业务名，顺序由 modules 数组决定")
        elif not all(CHINESE_MODULE_RE.search(segment) for segment in segments):
            report.warn("R10", f"模块 {identity} 不是全中文名称；新模块请用中文业务名（如 网关、项目管理/需求管理）")
        docs = module.get("docs")
        if isinstance(docs, str) and docs.strip():
            parts = Path(docs).parts
            if len(parts) < len(segments):
                report.fail("R10", f"模块 {identity} 的目录 {docs} 层级少于模块 ID 层级")
            else:
                tail = list(parts[-len(segments):])
                actual = "/".join(tail)
                if actual != identity:
                    report.fail("R10", f"模块 {identity} 的目录 {docs} 末 {len(segments)} 段为 {actual}，与模块 ID 不一致")

    # ---- R1 / R2 / R3 / R4 / R5 ----
    seen_req: set[str] = set()
    seen_ac: set[str] = set()
    ac_by_req: dict[str, list[dict]] = {}
    for requirement in requirements:
        report.checks += 1
        if not isinstance(requirement, dict):
            report.fail("R1", "requirements 中存在非对象条目")
            continue
        identity = str(requirement.get("requirement_id") or "").strip()
        title = str(requirement.get("title") or "").strip()
        if not identity:
            report.fail("R1", "存在缺少 requirement_id 的需求")
            continue
        if not ID_RE.match(identity):
            report.fail("R1", f"需求 ID 格式不合规: {identity}")
        if identity in seen_req:
            report.fail("R1", f"重复需求 ID: {identity}")
        seen_req.add(identity)
        module_id = str(requirement.get("module_id") or "").strip()
        if not module_id:
            report.fail("R7", f"{identity} 缺少 module_id")
        elif module_id not in declared:
            report.fail("R7", f"{identity} 引用未声明的模块 {module_id}")
        status = str(requirement.get("status") or "draft").strip()
        risk = str(requirement.get("risk") or "medium").strip()
        source = str(requirement.get("source") or "").strip()
        description = str(requirement.get("description") or "").strip()

        if not source:
            report.fail("R4", f"{identity} 缺少 source")
        elif not SOURCE_ANCHOR.search(source):
            report.fail("R4", f"{identity} 的 source 缺少可定位锚点: {source}")

        if not description:
            report.fail("R8", f"{identity} 缺少 description")
        elif len(description) > 800:
            report.warn("R8", f"{identity} 的 description 超过 800 字（{len(description)}）")

        criteria = requirement.get("acceptance_criteria") or []
        if not isinstance(criteria, list) or not criteria:
            report.fail("R3", f"{identity} 没有验收标准")
            criteria = []
        ac_by_req[identity] = [ac for ac in criteria if isinstance(ac, dict)]
        anomaly = False
        for ac in criteria:
            if not isinstance(ac, dict):
                report.fail("R3", f"{identity} 存在非对象 AC")
                continue
            ac_id = str(ac.get("ac_id") or "").strip()
            text = str(ac.get("text") or "").strip()
            match = AC_RE.match(ac_id)
            if not ac_id:
                report.fail("R2", f"{identity} 存在缺少 ac_id 的 AC")
            elif not match:
                report.fail("R2", f"AC ID 格式不合规: {ac_id}")
            elif match.group(1) != identity:
                report.fail("R2", f"AC {ac_id} 未与所属需求 {identity} 配对")
            if ac_id in seen_ac:
                report.fail("R2", f"重复 AC ID: {ac_id}")
            seen_ac.add(ac_id)
            if len(text) < 12:
                report.fail("R3", f"{ac_id} 文本过短（{len(text)} 字）")
            elif text == title:
                report.fail("R3", f"{ac_id} 只是复述需求标题")
            if any(word in text for word in ANOMALY_HINTS):
                anomaly = True
            # 反例引用（「友好」「合理」等被明确禁止的措辞）不算违规：
            # 去掉引号包裹的片段后再扫描，避免把"在讨论模糊词"判成"使用了模糊词"。
            scanned = re.sub(r"[「『\"“][^」』\"”]*[」』\"”]", "", text)
            for word in VAGUE:
                if word in scanned:
                    report.warn("R9", f"{ac_id} 含模糊措辞「{word}」: {text[:40]}")
                    break
        # R5 只对 draft（正在准备评审的需求）是硬门；已 active 的历史需求不因
        # 规则上线而失败，但缺陷仍要暴露出来，因此降级为 WARN 并提示迁移。
        severity = "FAIL" if status != "active" else "WARN"
        report_fn = report.fail if severity == "FAIL" else report.warn
        if risk == "high":
            if len(ac_by_req[identity]) < 2:
                report_fn("R5", f"{identity} 为 high 风险但 AC 少于 2 条")
            elif not anomaly:
                report_fn("R5", f"{identity} 为 high 风险但没有异常或边界 AC")

        # ---- R6：active 必须有评审记录 ----
        if status == "active":
            docs = declared.get(module_id)
            review = _review_row(project, docs, identity)
            if review is None:
                report.fail("R6", f"{identity} 已 active 但模块 README 评审表中无记录")
            else:
                missing = [field for field in ("评审人", "日期", "结论", "依据") if not review.get(field)]
                if missing:
                    report.fail("R6", f"{identity} 评审记录缺少字段: {', '.join(missing)}")

        # ---- R12：模块 README 八段结构（deferred 也检查，不因状态豁免） ----
        _check_section_structure(identity, _readme_text(project, declared.get(module_id)), report)

    # ---- R7：每个声明模块至少一条需求，或至少一个有需求的子模块 ----
    used = {str(item.get("module_id") or "").strip() for item in requirements if isinstance(item, dict)}
    for module_id in declared:
        if module_id in used:
            continue
        if any(other.startswith(module_id + "/") and other in used for other in declared):
            continue
        report.fail("R7", f"模块 {module_id} 已声明但没有需求（也没有有需求的子模块）")

    # ---- R11：变更流水格式 ----
    _check_changes(data, {str(item.get("requirement_id") or "").strip() for item in requirements if isinstance(item, dict)}, report)

    # ---- R3 补充：AC 平均覆盖检查之外，校验 coverage_statuses 合法 ----
    statuses = traceability.get("coverage_statuses")
    if statuses is not None:
        allowed = {"active", "pending", "blocked", "draft", "deferred"}
        if not isinstance(statuses, list) or any(item not in allowed for item in statuses):
            report.fail("R1", f"traceability.coverage_statuses 非法: {statuses!r}")

    known = report.failures
    if allowed_entries:
        report.failures, known = _apply_allowlist(known, allowed_entries)
    payload = _payload(project, manifest, report, len(seen_ac), len(declared))
    payload["known_failures"] = known
    if report_dir is not None:
        json_path, md_path = _write_report(report_dir, subject, payload)
        payload["report"] = {"json": json_path.as_posix(), "summary": md_path.as_posix()}
    if as_json:
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    else:
        print(f"lint-requirements: {report.checks} requirements, "
              f"{len(seen_ac)} ACs, {len(declared)} modules; "
              f"{len(report.failures)} FAIL, {len(report.warnings)} WARN")
        for message in report.failures:
            print(f"FAIL {message}")
        for message in known:
            print(f"BASELINE {message}")
        for message in report.warnings:
            print(f"WARN {message}")
        if report_dir is not None:
            print(f"report: {payload['report']['json']}")
            print(f"summary: {payload['report']['summary']}")
    return 1 if report.failures else 0


def _review_row(project: Path, docs: str | None, requirement_id: str) -> dict | None:
    """在模块 README 的评审表里查找一行；找不到返回 None。"""
    if not docs:
        return None
    base = project / docs
    readme = base / "README.md" if base.is_dir() else base
    if not readme.is_file():
        return None
    lines = readme.read_text(encoding="utf-8").splitlines()
    header: list[str] | None = None
    for line in lines:
        if not line.strip().startswith("|"):
            header = None
            continue
        cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
        if header is None:
            header = cells
            continue
        if set("".join(cells)) <= set("-: "):
            continue
        # 同一份 README 里还有需求索引表；只认评审表，避免把索引行当成评审记录。
        if not any("评审人" in cell for cell in header):
            continue
        if cells and cells[0] == requirement_id:
            return dict(zip(header, cells))
    return None


if __name__ == "__main__":
    sys.exit(main(sys.argv))
