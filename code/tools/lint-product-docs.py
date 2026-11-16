#!/usr/bin/env python
"""产品文档机检（PD1-PD10）的薄封装。

判定只有一份实现：`packages/dev-workbench/runtime/dev_workbench/product_docs.py`。
本脚本 import 同一实现、把结果打印成「每模块一行 + 末尾汇总」，不重写任何规则。
只读检查：不联网、不启动服务、不写文件。

用法：
    python tools/lint-product-docs.py --workspace <工作区> --project <项目名或目录> [--json]

退出码：存在 error 级问题为 1；只有 warning 为 0（并打印提示）；参数或环境错误为 2。
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT / "packages" / "dev-workbench" / "runtime"
for path in (RUNTIME, RUNTIME / "core"):
    sys.path.insert(0, str(path))

STATES = ("ok", "draft", "stale", "missing", "invalid")
ERROR_LEVELS = {"error", "fail", "failure"}
# 判定实现 product_docs.py 的对外入口；改名时这里要跟着改，本脚本不复制规则。
ENTRY_POINT = "product_doc_report"


def _fail(message: str) -> int:
    print(f"lint-product-docs: {message}", file=sys.stderr)
    return 2


def _load_product_docs():
    try:
        from dev_workbench import product_docs
    except ImportError as exc:
        raise SystemExit(
            f"lint-product-docs: 找不到 dev_workbench runtime（{RUNTIME}）：{exc}\n"
            "该脚本只在源码仓 code/tools 下可用，不随插件安装包分发（与 lint-requirements.py 同口径）；"
            "请在含 code/packages/dev-workbench/runtime 的仓库检出里运行。"
        )
    return product_docs


def _resolve(workspace: str | None, project: str):
    """--project 既可以是工作区里登记的项目名，也可以是项目目录本身。"""
    from runner.project import resolve_project

    candidate = Path(project)
    if candidate.is_dir():
        return resolve_project(project=candidate.resolve().name, project_dir=candidate)
    if not workspace:
        raise SystemExit("lint-product-docs: --project 指向目录时需要 --workspace 才能按项目名定位")
    return resolve_project(workspace=Path(workspace), project=project)


def _view(product_docs, context) -> dict:
    entry = getattr(product_docs, ENTRY_POINT, None)
    if not callable(entry):
        raise SystemExit(
            f"lint-product-docs: dev_workbench.product_docs 缺少对外入口 {ENTRY_POINT}()。"
            "本脚本不复制判定规则，请让该模块保持这个入口名（只改 ENTRY_POINT 一行）。"
        )
    payload = entry(context)
    if not isinstance(payload, dict):
        raise SystemExit(f"lint-product-docs: {ENTRY_POINT}() 返回 {type(payload).__name__}，无法汇总")
    return payload


def _modules(payload: dict) -> list[dict]:
    rows = payload.get("modules")
    return [row for row in rows if isinstance(row, dict)] if isinstance(rows, list) else []


def _issues(module: dict) -> list[dict]:
    rows = module.get("issues")
    return [row for row in rows if isinstance(row, dict)] if isinstance(rows, list) else []


def _label(module: dict) -> str:
    for key in ("moduleId", "module_id", "name"):
        value = module.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return "(未命名模块)"


def _doc_path(module: dict) -> str:
    for key in ("docPath", "doc_path"):
        value = module.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return "-"


def _state(module: dict) -> str:
    value = module.get("state")
    return value.strip() if isinstance(value, str) and value.strip() else "invalid"


def _summary(payload: dict, modules: list[dict]) -> dict:
    declared = payload.get("summary")
    if isinstance(declared, dict) and all(isinstance(declared.get(key), int) for key in ("modules", *STATES)):
        return declared
    counts = {key: 0 for key in STATES}
    for module in modules:
        state = _state(module)
        counts[state if state in counts else "invalid"] += 1
    return {"modules": len(modules), **counts}


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="产品文档机检（薄封装 dev_workbench.product_docs）")
    parser.add_argument("--workspace", help="资产工作区根目录")
    parser.add_argument("--project", required=True, help="工作区里登记的项目名，或项目目录")
    parser.add_argument("--json", action="store_true", help="输出 product_docs 的原始投影 JSON")
    args = parser.parse_args(argv[1:])

    product_docs = _load_product_docs()
    try:
        context = _resolve(args.workspace, args.project)
    except ValueError as exc:
        return _fail(str(exc))
    payload = _view(product_docs, context)
    modules = _modules(payload)
    summary = _summary(payload, modules)

    if not modules:
        errors = payload.get("errors")
        detail = "；".join(str(item) for item in errors) if isinstance(errors, list) else ""
        if detail:
            return _fail(f"没有读到任何模块的产品文档判定结果（{context.project_dir}）：{detail}")
        # 台账还没声明模块（例如刚做完基线重置的空骨架）不是缺陷：没有模块就没有 PD 规则可判，
        # 报 0/0 并退出 0；只有「读不到」才算环境问题。
        print(
            f"lint-product-docs: modules=0 ok=0 draft=0 stale=0 missing=0 invalid=0"
            f"（{context.project_dir} 尚未声明模块）",
            file=sys.stderr,
        )
        return 0

    if args.json:
        print(json.dumps(payload, ensure_ascii=False, indent=2))
        print(
            f"modules={summary['modules']} ok={summary['ok']} draft={summary['draft']} "
            f"stale={summary['stale']} missing={summary['missing']} invalid={summary['invalid']}",
            file=sys.stderr,
        )
    else:
        width = max(len(_label(module)) for module in modules)
        print(f"{'STATE':<9}{'模块':<{width + 2}}{'文档路径':<52}问题数")
        failures: list[str] = []
        warnings: list[str] = []
        for module in modules:
            issues = _issues(module)
            errors = [issue for issue in issues if str(issue.get("level", "")).lower() in ERROR_LEVELS]
            others = [issue for issue in issues if issue not in errors]
            print(f"{_state(module):<9}{_label(module):<{width + 2}}{_doc_path(module):<52}{len(errors)}")
            for issue in errors:
                failures.append(f"FAIL  {_label(module)}  {issue.get('code', '-')}  {issue.get('message', '')}")
            for issue in others:
                warnings.append(f"WARN  {_label(module)}  {issue.get('code', '-')}  {issue.get('message', '')}")
        print(
            f"modules={summary['modules']} ok={summary['ok']} draft={summary['draft']} "
            f"stale={summary['stale']} missing={summary['missing']} invalid={summary['invalid']}"
        )
        for line in failures:
            print(line)
        for line in warnings:
            print(line)
        if warnings and not failures:
            print(f"提示：还有 {len(warnings)} 条 warning，按提示补齐后重跑；产品文档页与阶段门会继续提示待同步。")

    invalid = any(_state(module) == "invalid" for module in modules)
    blocking = invalid or any(
        str(issue.get("level", "")).lower() in ERROR_LEVELS for module in modules for issue in _issues(module)
    )
    return 1 if blocking else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
