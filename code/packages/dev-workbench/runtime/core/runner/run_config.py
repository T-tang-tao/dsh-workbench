"""Resolve a run configuration to a registered project and case selection."""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import yaml

from runner.io import load_data
from runner.project import ProjectContext, resolve_project, workspace_projects, WORKSPACE_NAME
from security.paths import ensure_within


@dataclass(frozen=True)
class RunConfig:
    context: ProjectContext
    env: str
    suite: str
    level: str
    report: str
    case_ids: tuple[str, ...]
    keyword: str | None = None
    run_id: str | None = None
    rerun_failed: str | None = None
    output: str | None = None
    nodeids: tuple[str, ...] = ()
    plan_id: str | None = None
    environment_override: dict | None = None


def _mapping(path: Path) -> dict:
    if not path.is_file():
        raise ValueError(f"配置文件不存在: {path}")
    try:
        data = load_data(path)
    except (OSError, UnicodeError, yaml.YAMLError) as exc:
        raise ValueError(f"配置文件无法读取: {path}: {exc}") from exc
    if not isinstance(data, dict):
        raise ValueError(f"配置文件必须是对象: {path}")
    return data


def load_run_config(config_path: str | Path) -> RunConfig:
    path = Path(config_path).resolve()
    config = _mapping(path)
    workspace = next((parent for parent in path.parents if (parent / WORKSPACE_NAME).is_file()), None)
    if workspace is None:
        raise ValueError(f"运行配置未位于已登记的工作区内: {path}")

    # 运行配置字段；环境内容与用例清单分别由 test_bed 和 test_set 提供。
    known = {"project", "test_bed", "test_set", "suite", "level", "report",
             "keyword", "run_id", "rerun_failed", "output"}
    unknown = config.keys() - known
    if unknown:
        raise ValueError(f"运行配置包含未知字段: {', '.join(sorted(unknown))}")

    # ── 必填：project + test_bed ──
    project = config.get("project")
    if not isinstance(project, str) or not project.strip():
        raise ValueError("运行配置缺少 project")
    projects = workspace_projects(Path(workspace))
    if project not in projects:
        raise ValueError(f"工作区未注册项目 {project}")
    context = resolve_project(project=project, workspace=Path(workspace))
    ensure_within(path, context.project_dir, label="run config")

    bed = config.get("test_bed")
    if not isinstance(bed, str) or not bed.strip():
        raise ValueError("运行配置必须提供 test_bed 路径")
    bed_path = ensure_within(context.project_dir / bed, context.project_dir / "test_data", label="test_bed")
    if bed_path.parent != (context.project_dir / "test_data").resolve() or not bed_path.name.startswith("env-") or bed_path.suffix != ".yaml":
        raise ValueError("test_bed 必须指向项目 test_data/env-<env>.yaml")
    env = bed_path.stem.removeprefix("env-")
    if not env or not bed_path.is_file():
        raise ValueError(f"测试床配置不存在或名称不合法: {bed_path}")

    # ── rerun_failed 与 test_set 互斥 ──
    rerun_failed = config.get("rerun_failed") or None
    test_set = config.get("test_set")
    if rerun_failed and test_set:
        raise ValueError("rerun_failed 与 test_set 不能同时使用（前者从上次运行提取失败用例，后者显式指定测试套）")

    # ── case_ids 来源二选一：test_set 或 rerun_failed ──
    case_ids: tuple[str, ...] = ()
    if test_set and not rerun_failed:
        if not isinstance(test_set, str) or not test_set.strip():
            raise ValueError("运行配置 test_set 必须是非空字符串")
        set_path = ensure_within(context.project_dir / test_set, context.project_dir, label="test_set")
        if set_path.suffix not in {".yaml", ".yml"}:
            raise ValueError("test_set 必须是 YAML 文件")
        suite_data = _mapping(set_path)
        if suite_data.keys() - {"name", "case_ids"}:
            raise ValueError("测试套只支持 name 和 case_ids")
        ids = suite_data.get("case_ids")
        if not isinstance(ids, list) or not ids or any(not isinstance(cid, str) or not cid.strip() or cid != cid.strip() for cid in ids):
            raise ValueError("测试套 case_ids 必须是非空且仅包含有效字符串的列表")
        if len(set(ids)) != len(ids):
            raise ValueError("测试套 case_ids 不允许重复")
        case_ids = tuple(ids)

    # ── 运行选择字段：YAML 有就用，缺省回退 TEST_PROJECT.yaml 的 execution 默认值 ──
    defaults = context.manifest.get("execution") or {}
    def setting(key: str, fallback: str) -> str:
        value = config.get(key, defaults.get("default_" + key, fallback))
        if not isinstance(value, str) or not value.strip():
            raise ValueError(f"运行配置 {key} 必须是非空字符串")
        return value
    suite = setting("suite", "api")
    level = setting("level", "all")
    report = setting("report", "json")

    # None 表示未指定，由执行准备阶段处理。
    keyword = config.get("keyword") or None
    run_id = config.get("run_id") or None
    output = config.get("output") or None

    return RunConfig(context, env, suite, level, report, case_ids,
                     keyword=keyword, run_id=run_id, rerun_failed=rerun_failed, output=output)
