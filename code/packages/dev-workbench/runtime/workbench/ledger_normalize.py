"""台账归一化：一次性把 YAML 文本按当前 Dumper 重排，不做业务字段变更。

拆出来是因为它是「维护性操作」而非写入管线的一部分：``normalize_ledger`` 只在
接入写协议时跑一次，逻辑上要独立于 CAS / 幂等 / journal 的主路径。
"""
from __future__ import annotations

from pathlib import Path
from typing import Any

import yaml

from .entity_registry import get_entity
from .io import WriteError, atomic_write_text
from .ledger_io import _dump_yaml, _load_ledger, _verify_written
from .lock import write_lock


def ledger_line_stats(path: Path) -> dict[str, int]:
    """台账文本形态统计：行数、注释行数、块标量数。"""

    try:
        text = Path(path).read_text(encoding="utf-8")
    except OSError:
        return {"lines": 0, "comments": 0, "blocks": 0}
    lines = text.splitlines()
    return {
        "lines": len(lines),
        "comments": sum(1 for line in lines if line.lstrip().startswith("#")),
        "blocks": sum(1 for line in lines if line.rstrip().endswith((": |", ": |-"))),
    }


def _comment_lines(text: str | None) -> int:
    return sum(1 for line in (text or "").splitlines() if line.lstrip().startswith("#"))


def normalization_warnings(path: Path, text: str | None = None) -> list[str]:
    """写前告警：台账若还有注释行，首次整份重写会把它们抹掉。"""

    comments = _comment_lines(text) if text is not None else ledger_line_stats(path)["comments"]
    stats = {"comments": comments}
    if not stats["comments"]:
        return []
    return [
        f"台账 {Path(path).name} 尚有 {stats['comments']} 行注释：首次写入会把整份文件归一化，"
        "建议先运行 ledger-normalize 做一次性无逻辑变更提交"
    ]


def normalize_ledger(project: Path | str, entity: str, *, actor: str = "agent:dsh") -> dict[str, Any]:
    """把一份台账按当前 Dumper 归一化写回（不改业务字段），返回前后统计。"""

    project_path = Path(project).resolve()
    entity_name = str(entity or "").strip().lower() or "requirement"
    if entity_name == "all":
        # 四本台账一起归一化：真实工作区首次接入写协议时用它做一次性无逻辑变更提交，
        # 之后每次写入才只改被编辑的那几行。
        results = [normalize_ledger(project_path, name, actor=actor) for name in ("requirement", "feedback", "proposal", "defect")]
        return {
            "ok": True,
            "entity": "all",
            "entityId": "",
            "revision": 0,
            "replayed": False,
            "changed": any(item.get("changed") for item in results),
            "actor": actor,
            "results": results,
        }
    spec = get_entity(entity_name)
    path = spec.ledger_path(project_path)
    if not path.exists():
        raise WriteError("NOT_FOUND", f"台账不存在：{path}", {"entity": entity_name, "path": str(path)})
    before = ledger_line_stats(path)
    text_before = path.read_text(encoding="utf-8")
    data = _load_ledger(path, spec.yaml_key)
    text_after = _dump_yaml(data)
    changed = text_after != text_before
    if changed:
        # 归一化只允许改文本形态，不允许改语义：先把产物重新 parse 一遍比对，
        # 不等就拒绝写入（把"格式化"和"丢数据"彻底分开）。
        try:
            reparsed = yaml.safe_load(text_after)
        except yaml.YAMLError as error:
            raise WriteError(
                "VALIDATION",
                f"归一化产物不可解析，已拒绝写入：{error}",
                {"entity": entity_name, "path": str(path)},
            ) from None
        if reparsed != data:
            raise WriteError(
                "VALIDATION",
                "归一化会改变数据语义，已拒绝写入",
                {"entity": entity_name, "path": str(path)},
            )
        with write_lock(project_path):
            atomic_write_text(path, text_after)
            _verify_written(path, data)
    after = ledger_line_stats(path)
    before_lines = text_before.splitlines()
    after_lines = text_after.splitlines()
    unchanged = len(set(before_lines) & set(after_lines)) / max(1, len(before_lines))
    return {
        "ok": True,
        "entity": entity_name,
        "entityId": "",
        "revision": 0,
        "replayed": False,
        "changed": changed,
        "actor": actor,
        "path": str(path),
        "before": before,
        "after": after,
        "unchangedRatio": round(unchanged, 4),
    }
