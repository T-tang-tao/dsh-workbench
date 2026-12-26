from __future__ import annotations

from dataclasses import dataclass
import json
import os
from pathlib import Path, PureWindowsPath
from typing import Any

from security.paths import PathViolation, ensure_within

from .io import load_data


MANIFEST_NAME = "TEST_PROJECT.yaml"
WORKSPACE_NAME = "DEV_WORKSPACE.yaml"
SUPPORTED_SCHEMA_VERSIONS = {1, 2}
CURRENT_SCHEMA_VERSION = 2
# Backward-compatible import for callers that used the old constant.
SUPPORTED_SCHEMA_VERSION = CURRENT_SCHEMA_VERSION


@dataclass(frozen=True)
class ProjectContext:
    project_id: str
    project_dir: Path
    project_root: Path
    manifest_path: Path | None
    manifest: dict[str, Any]
    output_dir: Path
    test_entry: Path
    suites: dict[str, Path] | None = None

    def suite_entry(self, suite: str) -> Path:
        if suite == "all" or not self.suites:
            return self.test_entry
        return self.suites.get(suite, self.test_entry)


def _resolve_from(base: Path, value: str | Path) -> Path:
    path = Path(value)
    return path.resolve() if path.is_absolute() else (base / path).resolve()


def load_manifest(path_or_dir: Path) -> tuple[Path, dict[str, Any]]:
    path = path_or_dir.resolve()
    manifest_path = path / MANIFEST_NAME if path.is_dir() else path
    data = load_data(manifest_path, None)
    if not isinstance(data, dict):
        raise ValueError(f"项目清单不存在或格式错误: {manifest_path}")
    if data.get("schema_version") not in SUPPORTED_SCHEMA_VERSIONS:
        raise ValueError(
            f"{manifest_path} schema_version={data.get('schema_version')}，"
            f"当前支持 {sorted(SUPPORTED_SCHEMA_VERSIONS)}"
        )
    project = data.get("project") or {}
    if not isinstance(project.get("id"), str) or not project["id"].strip():
        raise ValueError(f"{manifest_path} 缺少 project.id")
    return manifest_path, data


def load_workspace(path: Path) -> tuple[Path, dict[str, Any]]:
    resolved = path.resolve()
    workspace_path = resolved / WORKSPACE_NAME if resolved.is_dir() else resolved
    data = load_data(workspace_path, None)
    if not isinstance(data, dict):
        raise ValueError(f"工作区清单不存在或格式错误: {workspace_path}")
    if data.get("schema_version") not in SUPPORTED_SCHEMA_VERSIONS:
        raise ValueError(
            f"{workspace_path} schema_version={data.get('schema_version')}，"
            f"当前支持 {sorted(SUPPORTED_SCHEMA_VERSIONS)}"
        )
    if not isinstance(data.get("projects", {}), dict):
        raise ValueError(f"{workspace_path} 的 projects 必须是对象")
    return workspace_path, data


def workspace_projects(path: Path) -> dict[str, Path]:
    workspace_path, data = load_workspace(path)
    result: dict[str, Path] = {}
    for project_id, item in data.get("projects", {}).items():
        if isinstance(item, dict) and item.get("enabled") is False:
            continue
        raw = item.get("path") if isinstance(item, dict) else item
        if not isinstance(raw, str) or not raw.strip():
            raise ValueError(f"工作区项目 {project_id} 缺少 path")
        resolved = _resolve_from(workspace_path.parent, raw)
        result[str(project_id)] = resolved.parent if resolved.name == MANIFEST_NAME else resolved
    return result


def resolve_project_root(manifest_path: Path, data: dict[str, Any]) -> Path:
    """清单声明的项目根；只做语法与层级校验，不做包含性判定。

    目录预检要先把清单里写明的相对路径解析出来再说「有没有代码/文档」，
    而包含性判定属于接入校验，两者分开才能既如实披露又拦住越界。
    """
    raw = (data.get("project") or {}).get("root", ".")
    if not isinstance(raw, str) or not raw.strip():
        raise ValueError(f"{manifest_path} 的 project.root 必须是非空相对路径")
    # Manifest paths must have the same traversal semantics on Windows and POSIX.
    # Reject foreign absolute/drive-relative paths before normalizing separators.
    windows = PureWindowsPath(raw)
    if windows.drive or windows.root:
        raise ValueError(f"{manifest_path} 的 project.root 必须是相对路径")
    relative = Path(raw.replace("\\", "/"))
    if relative.is_absolute():
        raise ValueError(f"{manifest_path} 的 project.root 必须是相对路径")
    parts = [part for part in relative.parts if part not in {"", "."}]
    if parts.count("..") > 1 or (".." in parts and parts[0] != ".."):
        raise ValueError(f"{manifest_path} 的 project.root 只允许一层前导 ..")
    return (manifest_path.parent / relative).resolve()


def self_hosted_layout(manifest_dir: Path, project_root: Path, workspace_root: Path) -> bool:
    """自托管布局：清单就在工作区根本身，项目根恰为其父目录。

    资产工作区根就是项目根下的 ``workspace/``（清单 ``project.root: ".."``），
    仓库自测项目即此形态。只有「清单位于工作区根」且「项目根是工作区根的父目录」
    同时成立才算放行；清单在子目录或项目根更上层一律不算。
    """
    try:
        workspace = workspace_root.resolve()
        return manifest_dir.resolve() == workspace and Path(project_root).resolve() == workspace.parent
    except OSError:
        return False


def boundary_for(workspace_root: Path, project_root: Path) -> Path:
    """项目内相对路径（``source.repo`` 等）的包含性边界。

    默认是工作区根；自托管布局下项目根就是工作区根的父目录，边界随之抬到项目根，
    否则 ``source.repo: code`` 会被「必须在工作区根内」误杀。
    """
    try:
        workspace = workspace_root.resolve()
        return workspace.parent if Path(project_root).resolve() == workspace.parent else workspace
    except OSError:
        return Path(workspace_root)


def project_root_problem(manifest_path: Path, data: dict[str, Any], workspace_root: Path | None) -> str:
    """项目根不满足接入口径时的中文原因；通过返回空串。

    预检与接入共用这一份判定，避免「预检放行、真正接入被拒」。放行只有三种：
    项目根就是资产目录本身；清单在工作区根且项目根恰为其父目录（自托管布局）；
    其余情况项目根必须严格落在工作区根的子目录里——清单在子目录时，项目根解析成
    工作区根本身（或越界）一律拒绝，不再由「界内」兜底放行。
    """
    if workspace_root is None:
        return ""
    try:
        resolved = resolve_project_root(manifest_path, data)
    except ValueError as error:
        return str(error)
    manifest_dir = manifest_path.parent.resolve()
    workspace = workspace_root.resolve()
    if resolved == manifest_dir or self_hosted_layout(manifest_dir, resolved, workspace):
        return ""
    if resolved == workspace:
        return (
            f"{manifest_path} 的 project.root 解析到工作区根本身（{workspace}）：只有清单就位于工作区根、"
            f"且 project.root 恰为其父目录（\"..\"）的自托管布局允许这样解析。请把清单移到工作区根，"
            f"或把项目根改到工作区根的子目录。"
        )
    try:
        resolved.relative_to(workspace)
    except ValueError:
        return f"project.root 必须位于允许目录 {workspace} 内: {resolved}"
    return ""


def _project_root(manifest_path: Path, data: dict[str, Any], workspace_root: Path | None) -> Path:
    problem = project_root_problem(manifest_path, data, workspace_root)
    if problem:
        raise PathViolation(problem)
    return resolve_project_root(manifest_path, data)


def project_context(manifest_path: Path, *, workspace_root: Path | None = None) -> ProjectContext:
    path, data = load_manifest(manifest_path)
    root = path.parent
    project = data["project"]
    execution = data.get("execution") or {}
    output = data.get("output") or {}
    test_entry = ensure_within(_resolve_from(root, execution.get("test_entry", ".")), root, label="execution.test_entry")
    output_dir = ensure_within(_resolve_from(root, output.get("directory", "reports")), root, label="output.directory")
    suites: dict[str, Path] = {}
    raw_suites = execution.get("suites") or {}
    if raw_suites and not isinstance(raw_suites, dict):
        raise ValueError(f"{path} 的 execution.suites 必须是对象")
    for suite, item in raw_suites.items():
        raw_entry = item.get("test_entry") if isinstance(item, dict) else item
        if not isinstance(raw_entry, str) or not raw_entry.strip():
            raise ValueError(f"{path} 的 execution.suites.{suite} 缺少 test_entry")
        suites[str(suite)] = ensure_within(_resolve_from(root, raw_entry), root, label=f"execution.suites.{suite}")
    return ProjectContext(
        project_id=project["id"].strip(),
        project_dir=root,
        project_root=_project_root(path, data, workspace_root),
        manifest_path=path,
        manifest=data,
        output_dir=output_dir,
        test_entry=test_entry,
        suites=suites,
    )


def assert_tool_project_scope(context: ProjectContext, workspace: Path, project_id: str) -> None:
    """Verify Host-bound workspace and registered roots after actual lookup/lease.

    Unscoped CLI and human requests keep their existing behavior. The Host sets
    the scope only for trusted registered tool calls; parameters cannot widen it.
    """
    raw = os.environ.get("TSTWB_TOOL_PROJECT_SCOPE")
    if not raw:
        return
    problem = "Workbench tool scope does not match current project registration"
    try:
        scope = json.loads(raw)
        root = scope["workspaceRoot"]
        projects = scope["projects"]
        if not isinstance(root, str) or not root.strip() or not isinstance(projects, list):
            raise ValueError(problem)
        workspace_root = workspace.resolve()
        if workspace_root.name == WORKSPACE_NAME:
            workspace_root = workspace_root.parent
        if workspace_root != Path(root).resolve() or context.project_id != project_id:
            raise ValueError(problem)
        matches = [item for item in projects if isinstance(item, dict) and item.get("id") == project_id]
        if len(matches) != 1:
            raise ValueError(problem)
        binding = matches[0]
        project_root, project_path = binding.get("projectRoot"), binding.get("projectPath")
        if not isinstance(project_root, str) or not project_root.strip() or Path(project_root).resolve() != context.project_root.resolve():
            raise ValueError(problem)
        if project_path is not None and (not isinstance(project_path, str) or not project_path.strip()
                                         or Path(project_path).resolve() != context.project_dir.resolve()):
            raise ValueError(problem)
    except (KeyError, TypeError, ValueError, OSError) as error:
        raise ValueError(problem) from error


def resolve_project(
    *,
    project: str | None,
    manifest: Path | None = None,
    workspace: Path | None = None,
    project_dir: Path | None = None,
) -> ProjectContext:
    if manifest:
        context = project_context(manifest)
        if project and project != context.project_id:
            raise ValueError(f"--project {project} 与清单 project.id={context.project_id} 不一致")
        return context
    if workspace:
        if not project:
            raise ValueError("使用 --workspace 时必须指定 --project")
        projects = workspace_projects(workspace)
        if project not in projects:
            raise ValueError(f"工作区未注册项目 {project}")
        workspace_path, _ = load_workspace(workspace)
        context = project_context(projects[project], workspace_root=workspace_path.parent)
        if context.project_id != project:
            raise ValueError(f"工作区 ID {project} 与项目清单 ID {context.project_id} 不一致")
        assert_tool_project_scope(context, workspace_path.parent, project)
        return context
    if project_dir:
        root = project_dir.resolve()
        candidate = root / MANIFEST_NAME
        if candidate.exists():
            return project_context(candidate)
        project_id = project or root.name
        return ProjectContext(project_id, root, root, None, {}, root / "reports", root)
    raise ValueError("无法定位项目；请使用 --manifest、--workspace + --project 或 --project-dir")
