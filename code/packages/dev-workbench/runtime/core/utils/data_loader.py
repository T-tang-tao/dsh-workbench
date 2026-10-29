"""用例数据加载与参数化展开。

支持：
- YAML 用例（默认）：结构由 utils.case_schema 校验；
- Excel 用例（可选，openpyxl）：首行=字段名，sheet=场景域；
- parametrize 展开：每行数据生成一条独立用例实例；
- 返回扁平化用例列表，每条可直接交给 executor 执行。

Agent 生成/维护用例只需改 YAML，不必碰脚本。
"""
from __future__ import annotations

from pathlib import Path
from typing import Any, Dict, List, Optional

from utils.case_schema import canonical_case_id, validate_case

try:
    import yaml
except ImportError as e:  # pragma: no cover
    raise ImportError("请安装 pyyaml：pip install pyyaml") from e


def load_yaml(path: str | Path) -> Dict[str, Any]:
    p = Path(path)
    if not p.exists():
        raise FileNotFoundError(f"用例文件不存在：{p}")
    return yaml.safe_load(p.read_text(encoding="utf-8")) or {}


def load_excel(path: str | Path, sheet: Optional[str] = None) -> Dict[str, Any]:
    """Excel -> 与 YAML 同构的 cases 列表。每行即一条 case 的字段。"""
    from openpyxl import load_workbook  # type: ignore

    wb = load_workbook(path, data_only=True)
    ws = wb[sheet] if sheet else wb.active
    rows = list(ws.iter_rows(values_only=True))
    header = [str(h) for h in rows[0]]
    cases = []
    for row in rows[1:]:
        if all(c is None for c in row):
            continue
        cases.append({header[i]: row[i] for i in range(len(header))})
    return {"cases": cases}


def _normalize_case(raw: Dict[str, Any], index: int) -> Dict[str, Any]:
    case = dict(raw)
    case.setdefault("case_id", f"CASE_{index:03d}")
    case.setdefault("priority", "P2")
    case.setdefault("type", "api")
    case.setdefault("steps", [])
    case.setdefault("expected", [])
    case.setdefault("cleanup", [])
    case.setdefault("tags", [])
    return case


def expand_cases(path: str | Path, fmt: Optional[str] = None) -> List[Dict[str, Any]]:
    """加载并展开用例（含 parametrize）。返回可直接执行的用例列表。"""
    p = Path(path)
    fmt = fmt or p.suffix.lstrip(".").lower()
    if fmt in ("xlsx", "xlsm"):
        data = load_excel(p)
    else:
        data = load_yaml(p)

    raw_cases = data.get("cases", []) or []
    expanded: List[Dict[str, Any]] = []
    seen_ids: set[str] = set()

    for i, rc in enumerate(raw_cases):
        for instance in expand_case(rc, i):
            case_id = instance["case_id"]
            if case_id in seen_ids:
                raise ValueError(f"cases[{i}] 展开后 canonical case_id 与其他用例重复")
            seen_ids.add(case_id)
            expanded.append(instance)
    return expanded


def expand_case(raw: Dict[str, Any], index: int = 0) -> List[Dict[str, Any]]:
    """Use the same normalized canonical instances for execution and evidence."""
    base = _normalize_case(raw, index)
    validate_case(base)
    params = base.pop("parametrize", None)
    if params is None:
        base["case_id"] = canonical_case_id(base["case_id"])
        return [base]
    if not isinstance(params, list):
        raise ValueError(f"cases[{index}].parametrize 必须是 list[dict]")
    expanded = []
    seen_ids: set[str] = set()
    for j, pset in enumerate(params):
        if not isinstance(pset, dict):
            raise ValueError(f"cases[{index}].parametrize[{j}] 必须是 dict")
        inst = dict(base)
        inst["case_id"] = canonical_case_id(f"{base['case_id']}[{_param_label(pset)}]")
        if inst["case_id"] in seen_ids:
            raise ValueError(f"cases[{index}].parametrize[{j}] 展开后 canonical case_id 重复")
        seen_ids.add(inst["case_id"])
        inst["_params"] = dict(pset)
        expanded.append(inst)
    return expanded


def _param_label(pset: Dict[str, Any]) -> str:
    return ",".join(f"{k}={v}" for k, v in pset.items())
