#!/usr/bin/env python3
"""按人的评审结论批量流转需求状态（默认 dry-run）。

输入：`<project>/docs/功能模块/需求评审记录.yaml`（人填，见 code/docs/modules/workbench.md
「需求评审记录与批量流转」）。脚本只执行人的结论，不替人下结论：
- pass   → 台账 status: active + changes.activated + 模块 README 评审记录行 + 产品文档 requirements 回填
- changes → 台账 status 不变 + changes.returned + README 评审记录行（结论「退回」）
- defer  → 只报告，不写盘
- 空字符串 → 未评审，跳过

用法：
    python tools/apply-requirement-review.py --project <项目目录>
    python tools/apply-requirement-review.py --project <项目目录> --init
    python tools/apply-requirement-review.py --project <项目目录> --apply
"""

from __future__ import annotations

import argparse
import datetime
import json
import re
import sys
from pathlib import Path

import yaml

LEDGER_REL = "docs/功能模块/requirements.yaml"
RECORD_REL = "docs/功能模块/需求评审记录.yaml"
CHECKLIST_REL = "docs/功能模块/需求评审清单.md"

CONCLUSIONS = {"pass", "changes", "defer"}
REVIEW_HEADER_CELL = "评审人"
REVIEW_COLUMNS = ("编号", "评审人", "日期", "结论", "依据")
CONCLUSION_LABEL = {"pass": "通过", "changes": "退回", "defer": "暂不评审"}
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
BASIS_MIN = 6
PRODUCT_DOC_NAME = "产品文档.md"


def _read_yaml(path: Path) -> dict:
    with path.open(encoding="utf-8-sig") as fh:
        data = yaml.safe_load(fh)
    return data if isinstance(data, dict) else {}


def _write_text(path: Path, text: str) -> None:
    path.write_text(text, encoding="utf-8", newline="\n")


def _parse_date(value: str) -> datetime.date | None:
    if not isinstance(value, str) or not DATE_RE.match(value.strip()):
        return None
    try:
        return datetime.date.fromisoformat(value.strip())
    except ValueError:
        return None


def _cells(line: str) -> list[str]:
    return [cell.strip() for cell in line.strip().strip("|").split("|")]


def _is_separator(cells: list[str]) -> bool:
    return bool(cells) and set("".join(cells)) <= set("-: ")


def _bump_version(value: str) -> str:
    match = re.search(r"(\d+)(?:\.(\d+))?", str(value or ""))
    if not match:
        return "v0.1"
    major = int(match.group(1))
    minor = int(match.group(2) or 0) + 1
    return f"v{major}.{minor}"


def _review_table(lines: list[str]) -> tuple[int, int, list[str]] | None:
    """返回（表头行号, 最后一行表体行号, 表头单元格）。找不到返回 None。"""
    for index, line in enumerate(lines):
        if not line.strip().startswith("|"):
            continue
        header = _cells(line)
        if not any(REVIEW_HEADER_CELL in cell for cell in header):
            continue
        last = index
        for probe in range(index + 1, len(lines)):
            if not lines[probe].strip().startswith("|"):
                break
            last = probe
        return index, last, header
    return None


def _row_for(header: list[str], rid: str, title: str, reviewer: str, date: str, conclusion: str, basis: str) -> str:
    values = {
        "编号": rid,
        "需求": rid,
        "评审人": reviewer,
        "日期": date,
        "结论": CONCLUSION_LABEL.get(conclusion, conclusion),
        "依据": basis,
        "名称": title,
        "标题": title,
    }
    out: list[str] = []
    for cell in header:
        hit = "—"
        for key, value in values.items():
            if key in cell:
                hit = value or "—"
                break
        out.append(hit)
    return "| " + " | ".join(out) + " |"


def upsert_review_row(readme: Path, rid: str, title: str, reviewer: str, date: str, conclusion: str, basis: str) -> str:
    """在模块 README 的评审记录表里写/更新一行，返回动作说明。"""
    text = readme.read_text(encoding="utf-8") if readme.is_file() else "# %s\n" % readme.parent.name
    lines = text.splitlines()
    row = _row_for(list(REVIEW_COLUMNS), rid, title, reviewer, date, conclusion, basis)
    found = _review_table(lines)
    if found is None:
        while lines and not lines[-1].strip():
            lines.pop()
        lines.extend(
            [
                "",
                "## 评审记录",
                "",
                "| " + " | ".join(REVIEW_COLUMNS) + " |",
                "| " + " | ".join("---" for _ in REVIEW_COLUMNS) + " |",
                row,
                "",
            ]
        )
        _write_text(readme, "\n".join(lines) + "\n")
        return "新建评审记录表并写入"
    header_index, last_index, header = found
    body = _row_for(header, rid, title, reviewer, date, conclusion, basis)
    for probe in range(header_index + 1, last_index + 1):
        cells = _cells(lines[probe])
        if _is_separator(cells):
            continue
        if cells and cells[0] == rid:
            if lines[probe].strip() == body.strip():
                return "评审记录已是最新"
            lines[probe] = body
            _write_text(readme, "\n".join(lines) + "\n")
            return "更新评审记录行"
    lines.insert(last_index + 1, body)
    _write_text(readme, "\n".join(lines) + "\n")
    return "追加评审记录行"


def _split_frontmatter(text: str) -> tuple[str, str] | None:
    match = re.match(r"^---\r?\n(.*?)\r?\n---\r?\n", text, re.S)
    if not match:
        return None
    return match.group(1), text[match.end():]


def _append_change_row(body: str, date: str, version: str, summary: str, actor: str) -> str:
    lines = body.splitlines()
    index = None
    for probe in range(len(lines) - 1, -1, -1):
        if not lines[probe].strip().startswith("|"):
            continue
        header = _cells(lines[probe])
        if any(key in "".join(header) for key in ("版本", "变更")):
            last = probe
            for scan in range(probe, len(lines)):
                if not lines[scan].strip().startswith("|"):
                    break
                last = scan
            index = (probe, last, header)
            break
    if index is None:
        return body
    _, last, header = index
    values = {"日期": date, "版本": version, "变更": summary, "说明": summary, "内容": summary, "作者": actor, "负责人": actor}
    out = []
    for cell in header:
        hit = "—"
        for key, value in values.items():
            if key in cell:
                hit = value
                break
        out.append(hit)
    lines.insert(last + 1, "| " + " | ".join(out) + " |")
    return "\n".join(lines) + ("\n" if body.endswith("\n") else "")


def update_product_doc(path: Path, rid: str, date: str, summary: str, actor: str) -> str:
    """回填产品文档 frontmatter 的 requirements / version / updated，并追加变更流水行。"""
    if not path.is_file():
        return "产品文档不存在，跳过"
    text = path.read_text(encoding="utf-8")
    split = _split_frontmatter(text)
    if split is None:
        return "产品文档缺 frontmatter，跳过"
    head, body = split
    data = yaml.safe_load(head) or {}
    if not isinstance(data, dict):
        return "产品文档 frontmatter 非映射，跳过"
    current = data.get("requirements")
    items = [str(item).strip() for item in current] if isinstance(current, list) else []
    if current in (None, "", []):
        items = []
    version = _bump_version(data.get("version"))
    changed = rid not in items
    if changed:
        items.append(rid)
        items = sorted(set(items))
    requirements_block = "requirements: []" if not items else "requirements:\n" + "\n".join("  - %s" % item for item in items)
    head = re.sub(r"^requirements:[^\n]*(?:\n[ \t]+-[^\n]*)*", requirements_block.replace("\\", "\\\\"), head, flags=re.M)
    head = re.sub(r"^version:.*$", "version: %s" % version, head, flags=re.M)
    head = re.sub(r"^updated:.*$", "updated: %s" % date, head, flags=re.M)
    new_body = _append_change_row(body, date, version, summary, actor) if changed else body
    _write_text(path, "---\n%s\n---\n%s" % (head, new_body))
    if changed:
        return "回填 requirements（%s），version %s" % (rid, version)
    return "requirements 已含该需求，仅刷新上游字段"


def _load_checklist_hints(project: Path) -> dict[str, str]:
    path = project / CHECKLIST_REL
    if not path.is_file():
        return {}
    hints: dict[str, str] = {}
    lines = path.read_text(encoding="utf-8").splitlines()
    header: list[str] | None = None
    for line in lines:
        if not line.strip().startswith("|"):
            header = None
            continue
        cells = _cells(line)
        if header is None:
            header = cells
            continue
        if _is_separator(cells):
            continue
        if not any(cell == "需求 ID" for cell in header):
            continue
        row = dict(zip(header, cells))
        rid = row.get("需求 ID", "")
        grade = row.get("等级", "")
        stage = row.get("需求档状态", "")
        if rid:
            hints[rid] = "%s 级 · 需求档状态 %s" % (grade or "—", stage or "—")
    return hints


def _project_name(project: Path) -> str:
    manifest = project / "TEST_PROJECT.yaml"
    if manifest.is_file():
        try:
            data = _read_yaml(manifest)
        except Exception:
            data = {}
        node = data.get("project") if isinstance(data.get("project"), dict) else {}
        name = str(node.get("id") or node.get("name") or "").strip()
        if name:
            return name
    return project.name


def build_record(ledger: dict, hints: dict[str, str], project_name: str, grades: set[str] | None = None) -> str:
    lines = [
        "# 需求评审记录（人工填写；脚本只执行人的结论，不替人下结论）",
        "# conclusion: pass 评审通过转 active / changes 退回 / defer 暂不评审 / 空字符串=未评审",
        "# reviewer+date+basis 在 conclusion: pass 时必填；changes 时在 note 写退回原因",
        "schema: 1",
        "project: %s" % project_name,
        "reviews:",
    ]
    order = {str(item.get("module_id") or ""): index for index, item in enumerate(ledger.get("modules") or [])}
    requirements = [item for item in ledger.get("requirements") or [] if isinstance(item, dict)]
    requirements.sort(key=lambda item: (order.get(str(item.get("module_id") or ""), 99), str(item.get("requirement_id") or "")))
    skipped = 0
    for item in requirements:
        if str(item.get("status") or "") != "draft":
            continue
        rid = str(item.get("requirement_id") or "").strip()
        hint = hints.get(rid, "—")
        if grades:
            grade = hint.split(" ")[0].strip()
            if grade not in grades:
                skipped += 1
                continue
        lines.extend(
            [
                "  - requirement_id: %s" % rid,
                "    title: %s" % json.dumps(str(item.get("title") or ""), ensure_ascii=False),
                "    conclusion: \"\"",
                "    reviewer: \"\"",
                "    date: \"\"",
                "    basis: \"\"",
                "    hint: %s" % json.dumps(hint, ensure_ascii=False),
                "    note: \"\"",
            ]
        )
    if skipped:
        lines.append("# 另有 %d 条 draft 需求未列出（等级不在 --grades 过滤范围内）" % skipped)
    return "\n".join(lines) + "\n"


def main(argv: list[str]) -> int:
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:  # pragma: no cover - 老终端兜底
        pass
    parser = argparse.ArgumentParser(description="按需求评审记录批量流转需求状态")
    parser.add_argument("--project", required=True, help="项目目录（含 docs/功能模块/requirements.yaml）")
    parser.add_argument("--record", default="", help="评审记录文件（默认 docs/功能模块/需求评审记录.yaml）")
    parser.add_argument("--init", action="store_true", help="生成评审记录骨架（不覆盖已存在文件）")
    parser.add_argument("--force", action="store_true", help="与 --init 合用：覆盖已存在记录文件")
    parser.add_argument("--grades", default="", help="与 --init 合用：只列这些等级的需求，如 A,B（抄自需求评审清单）")
    parser.add_argument("--apply", action="store_true", help="真的写盘（默认 dry-run）")
    args = parser.parse_args(argv[1:])

    project = Path(args.project).resolve()
    ledger_path = project / LEDGER_REL
    if not ledger_path.is_file():
        print("未找到台账：%s" % ledger_path)
        return 2
    ledger = _read_yaml(ledger_path)
    record_path = Path(args.record).resolve() if args.record else project / RECORD_REL

    if args.init:
        if record_path.exists() and not args.force:
            print("评审记录已存在，未覆盖：%s（要重建加 --force）" % record_path)
            return 0
        hints = _load_checklist_hints(project)
        grades = {item.strip().upper() for item in args.grades.split(",") if item.strip()} or None
        _write_text(record_path, build_record(ledger, hints, _project_name(project), grades))
        drafts = sum(1 for item in ledger.get("requirements") or [] if isinstance(item, dict) and str(item.get("status") or "") == "draft")
        listed = sum(1 for line in record_path.read_text(encoding="utf-8").splitlines() if line.strip().startswith("- requirement_id:"))
        print("已生成评审记录骨架：%s（draft 需求 %d 条，本次列出 %d 条，hint 抄自需求评审清单）" % (record_path, drafts, listed))
        return 0

    if not record_path.is_file():
        print("未找到评审记录：%s（先跑 --init 生成骨架）" % record_path)
        return 2
    record = _read_yaml(record_path)
    reviews = record.get("reviews")
    if not isinstance(reviews, list) or not reviews:
        print("评审记录里没有 reviews 条目：%s" % record_path)
        return 2

    by_id = {str(item.get("requirement_id") or "").strip(): item for item in ledger.get("requirements") or [] if isinstance(item, dict)}
    module_docs = {str(item.get("module_id") or ""): str(item.get("docs") or "") for item in ledger.get("modules") or [] if isinstance(item, dict)}

    plans: list[tuple[str, str, str, dict]] = []
    errors: list[str] = []
    seen: set[str] = set()
    for entry in reviews:
        if not isinstance(entry, dict):
            errors.append("评审记录条目不是映射：%r" % (entry,))
            continue
        rid = str(entry.get("requirement_id") or "").strip()
        if not rid:
            errors.append("评审记录有条目缺 requirement_id")
            continue
        if rid in seen:
            errors.append("%s 在评审记录里重复出现" % rid)
            continue
        seen.add(rid)
        conclusion = str(entry.get("conclusion") or "").strip()
        if not conclusion:
            plans.append(("pending", rid, "未填写结论", entry))
            continue
        if conclusion not in CONCLUSIONS:
            errors.append("%s 的 conclusion 非法：%s（只允许 pass / changes / defer）" % (rid, conclusion))
            continue
        if rid not in by_id:
            errors.append("%s 不在台账 requirements 里" % rid)
            continue
        if conclusion == "pass":
            missing = [field for field in ("reviewer", "date", "basis") if not str(entry.get(field) or "").strip()]
            if missing:
                errors.append("%s conclusion=pass 但缺字段：%s" % (rid, ", ".join(missing)))
                continue
            if _parse_date(str(entry.get("date")).strip()) is None:
                errors.append("%s 的 date 不是 YYYY-MM-DD：%s" % (rid, entry.get("date")))
                continue
            if len(str(entry.get("basis")).strip()) < BASIS_MIN:
                errors.append("%s 的 basis 少于 %d 字，无法作为评审依据" % (rid, BASIS_MIN))
                continue
        if conclusion == "changes" and not str(entry.get("note") or "").strip() and not str(entry.get("basis") or "").strip():
            errors.append("%s conclusion=changes 但 note 与 basis 都为空，退回原因缺失" % rid)
            continue
        plans.append((conclusion, rid, "", entry))

    if errors:
        for message in errors:
            print("ERROR %s" % message)
        print("存在 %d 个 error，整批不写盘（fail closed）" % len(errors))
        return 1

    counts = {"pass": 0, "changes": 0, "defer": 0, "skip": 0, "pending": 0}
    for conclusion, rid, note, entry in plans:
        if conclusion == "pending":
            counts["pending"] += 1
            print("pending  %s  未填写结论" % rid)
            continue
        requirement = by_id.get(rid, {})
        status = str(requirement.get("status") or "").strip()
        docs = module_docs.get(str(requirement.get("module_id") or ""), "")
        if conclusion == "defer":
            counts["defer"] += 1
            print("defer    %s  暂不评审，不写盘" % rid)
            continue
        if not docs:
            errors.append("%s 所属模块没有 docs 声明，无法定位 README" % rid)
            continue
        base = project / docs
        readme = base / "README.md" if base.is_dir() else base
        doc_path = (base if base.is_dir() else base.parent) / PRODUCT_DOC_NAME
        title = str(requirement.get("title") or "")
        reviewer = str(entry.get("reviewer") or "").strip()
        date = str(entry.get("date") or "").strip() or datetime.date.today().isoformat()
        basis = str(entry.get("basis") or entry.get("note") or "").strip()
        actor = reviewer or "评审人"

        if conclusion == "pass":
            if status == "active":
                if _readme_has_row(readme, rid):
                    counts["skip"] += 1
                    print("skip     %s  台账已 active 且评审记录已在，跳过" % rid)
                    continue
                detail = "台账已 active，补写 README 评审记录行"
                if args.apply:
                    upsert_review_row(readme, rid, title, reviewer, date, "pass", basis)
                counts["skip"] += 1
                print("skip     %s  %s" % (rid, detail))
                continue
            detail = "active + README 评审记录 + 产品文档 requirements"
            if args.apply:
                requirement["status"] = "active"
                _append_change(ledger, rid, date, actor, "activated", status or "draft", "active", "评审通过：%s" % basis)
                upsert_review_row(readme, rid, title, reviewer, date, "pass", basis)
                update_product_doc(doc_path, rid, date, "需求 %s 评审通过后回填 requirements" % rid, actor)
            counts["pass"] += 1
            print("pass     %s  %s" % (rid, detail))
        else:  # changes
            reason = str(entry.get("note") or "").strip() or basis
            if args.apply:
                _append_change(ledger, rid, date, actor, "returned", status or "draft", status or "draft", "评审退回：%s" % reason)
                upsert_review_row(readme, rid, title, reviewer, date, "changes", reason)
            counts["changes"] += 1
            print("changes  %s  退回（status 保持 %s）" % (rid, status or "draft"))

    if args.apply:
        _write_ledger(ledger_path, ledger)
    print(
        "pass=%d changes=%d defer=%d skip=%d pending=%d errors=%d%s"
        % (counts["pass"], counts["changes"], counts["defer"], counts["skip"], counts["pending"], len(errors), "" if args.apply else "（dry-run，加 --apply 才写盘）")
    )
    for message in errors:
        print("ERROR %s" % message)
    return 1 if errors else 0


def _readme_has_row(readme: Path, rid: str) -> bool:
    if not readme.is_file():
        return False
    lines = readme.read_text(encoding="utf-8").splitlines()
    found = _review_table(lines)
    if found is None:
        return False
    header_index, last_index, _ = found
    for probe in range(header_index + 1, last_index + 1):
        cells = _cells(lines[probe])
        if cells and cells[0] == rid:
            return True
    return False


def _append_change(ledger: dict, rid: str, date: str, actor: str, action: str, from_status: str, to_status: str, summary: str) -> None:
    changes = ledger.setdefault("changes", [])
    if not isinstance(changes, list):
        ledger["changes"] = changes = []
    changes.append(
        {
            "date": date,
            "requirement_id": rid,
            "actor": actor,
            "action": action,
            "from": from_status,
            "to": to_status,
            "summary": summary,
        }
    )


def _write_ledger(path: Path, ledger: dict) -> None:
    header = ""
    raw = path.read_text(encoding="utf-8")
    match = re.match(r"^((?:#[^\n]*\n)+)", raw)
    if match:
        header = match.group(1)
    body = yaml.safe_dump(ledger, allow_unicode=True, sort_keys=False, width=200)
    _write_text(path, header + body)


if __name__ == "__main__":
    sys.exit(main(sys.argv))
