"""Revision checked project registration; project files remain externally owned."""
from __future__ import annotations

from contextlib import contextmanager
import hashlib
import os
from pathlib import Path, PureWindowsPath
import re
import shutil
import tempfile
import time
from uuid import uuid4

import yaml

from runner.project import MANIFEST_NAME, SUPPORTED_SCHEMA_VERSIONS, WORKSPACE_NAME, load_workspace, project_context
from workbench.io import write_yaml

_RESERVED = re.compile(r"^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)", re.I)


def _id(value):
    if not isinstance(value, str) or not re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,79}", value, re.I) or value.endswith(".") or _RESERVED.match(value):
        raise ValueError("Invalid project ID; use letters, digits, dot, underscore or hyphen and avoid Windows reserved names")
    return value


def _validate_path(value, *, windows_host):
    if not isinstance(value, str) or not value.strip() or value != value.strip():
        raise ValueError("Project path must be a nonempty path")
    windows = PureWindowsPath(value)
    # Reject traversal, alternate streams, reserved device names and ambiguous
    # Windows suffixes even when the CLI is running on a different platform.
    if any(part == ".." or part.endswith((".", " ")) or PureWindowsPath(part).is_reserved() or re.search(r'[<>:"|?*\x00-\x1f]', part)
           for part in windows.parts if part != windows.anchor):
        raise ValueError("Invalid project path")
    if not windows_host and (windows.drive or value.startswith("\\")):
        raise ValueError("Windows project paths require Windows")
    if (windows.drive and not windows.is_absolute()) or (windows.root and not windows.drive and windows_host):
        raise ValueError("Drive-relative or root-relative project paths are not supported")


def _path(base: Path, value):
    _validate_path(value, windows_host=os.name == "nt")
    path = Path(value)
    return (base / path).resolve() if not path.is_absolute() else path.resolve()


def _projects_root(workspace_root: Path, value) -> Path | None:
    """解析「默认项目目录」。未配置时使用工作区根。

    允许相对路径（相对工作区根）与绝对路径；不做存在性校验——目录会在
    创建项目时按需建立。
    """
    if value is None:
        return workspace_root.resolve()
    if not isinstance(value, str):
        raise ValueError("projectsRoot 必须是字符串路径")
    text = value.strip()
    if not text:
        return workspace_root.resolve()
    _validate_path(text, windows_host=os.name == "nt")
    candidate = Path(text)
    return (workspace_root / candidate).resolve() if not candidate.is_absolute() else candidate.resolve()


def _default_project_dir(workspace_root: Path, identity: str, projects_root) -> Path:
    """按「显式 path > projectsRoot > 工作区根」派生新建项目目录。"""
    root = _projects_root(workspace_root, projects_root)
    return (root / identity).resolve()


def _within(path: Path, root: Path) -> bool:
    """判断 path 是否位于 root 之内（含 root 本身）。"""
    try:
        Path(path).resolve().relative_to(Path(root).resolve())
        return True
    except ValueError:
        return False

def _directory(path):
    return path.parent if path.name.lower() == MANIFEST_NAME.lower() else path


def _registrations(path, data):
    result = {}
    for key, item in data.get("projects", {}).items():
        _id(key)
        raw = item.get("path") if isinstance(item, dict) else item
        result[key] = _directory(_path(path.parent, raw))
    return result


def _available(path, data, identity, directory):
    registered = _registrations(path, data)
    if any(key.casefold() == identity.casefold() for key in registered):
        raise ValueError(f"Project ID is already registered: {identity}")
    if any(os.path.normcase(str(value)) == os.path.normcase(str(directory)) for value in registered.values()):
        raise ValueError(f"Project path is already registered: {directory}")


def workspace_revision(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _workspace_snapshot(path):
    raw = path.read_bytes()
    data = yaml.safe_load(raw)
    if not isinstance(data, dict) or data.get("schema_version") not in SUPPORTED_SCHEMA_VERSIONS:
        raise ValueError("Workspace manifest must contain an object with a supported schema_version")
    if not isinstance(data.get("projects", {}), dict):
        raise ValueError("Workspace projects must contain an object")
    return data, hashlib.sha256(raw).hexdigest()


@contextmanager
def project_lease(workspace, identity):
    """Keep removal mutually exclusive with project mutations and execution.

    The stable workspace lock survives removal/re-registration and an OS lock
    is released even when the CLI or a managed run is forcibly terminated.
    """
    identity = _id(identity)
    path, _ = load_workspace(Path(workspace))
    directory = path.parent / ".dev-workbench" / "project-locks"
    directory.mkdir(parents=True, exist_ok=True)
    with (directory / (identity.casefold() + ".lock")).open("a+b") as stream:
        if stream.tell() == 0:
            stream.write(b"0")
            stream.flush()
        stream.seek(0)
        try:
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as exc:
            raise ValueError(f"项目 {identity} 正忙（busy）：分析、保存、收集、探活或移除尚未完成，请稍后重试。") from exc
        try:
            yield
        finally:
            stream.seek(0)
            if os.name == "nt":
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(stream.fileno(), fcntl.LOCK_UN)


@contextmanager
def _locked(workspace, expected):
    path, _ = load_workspace(Path(workspace))
    if not isinstance(expected, str) or not re.fullmatch(r"[0-9a-f]{64}", expected):
        raise ValueError("缺少工作区版本号（expectedRevision）：请刷新后重新保存。")
    with path.with_name(path.name + ".lock").open("a+b") as stream:
        if stream.tell() == 0:
            stream.write(b"0")
            stream.flush()
        deadline = time.monotonic() + 10
        while True:
            stream.seek(0)
            try:
                if os.name == "nt":
                    import msvcrt
                    msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except OSError as exc:
                if time.monotonic() >= deadline:
                    raise ValueError("工作区正忙（busy）：配置保存或项目登记尚未完成，请稍后重试。") from exc
                time.sleep(0.03)
        try:
            data, revision = _workspace_snapshot(path)
            if revision != expected:
                raise ValueError("工作区配置已变更（revision conflict）：请刷新后重新保存。")
            _registrations(path, data)
            yield path, data
        finally:
            stream.seek(0)
            if os.name == "nt":
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(stream.fileno(), fcntl.LOCK_UN)


def _atomic_write(path, data, expected):
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, prefix=".workspace-", suffix=".tmp", delete=False) as stream:
            temporary = Path(stream.name)
            yaml.safe_dump(data, stream, allow_unicode=True, sort_keys=False)
            stream.flush()
            os.fsync(stream.fileno())
        revision = workspace_revision(temporary)
        if workspace_revision(path) != expected:
            raise ValueError("工作区配置已变更（revision conflict）：请刷新后重新保存。")
        os.replace(temporary, path)
        return revision
    finally:
        if temporary and temporary.exists():
            temporary.unlink()


def _view(path, data):
    from dev_workbench.cli import project_row
    from dev_workbench import RUNTIME_ROOT
    import sys
    rows = []
    warnings = []
    for key, directory in _registrations(path, data).items():
        item = data["projects"][key]
        if isinstance(item, dict) and item.get("enabled") is False:
            continue
        # 一个登记项坏掉不能让整张项目清单失效：跳过它并在 warnings 里点名披露，
        # 其他项目照常可切换；否则目录被删或清单损坏会把用户挡在工作台外面。
        try:
            context = project_context(directory, workspace_root=path.parent)
            if context.project_id != key:
                raise ValueError(f"清单 project.id {context.project_id} 与登记 ID 不一致")
        except Exception as error:  # noqa: BLE001 - 原样披露原因，不把异常类型丢给用户
            warnings.append(f"项目 {key} 无法读取，已跳过：{error}")
            continue
        rows.append(project_row(context))
    return {"configured": True, "workspaceRoot": str(path.parent), "pythonExecutable": sys.executable,
            "runtimeRoot": str(RUNTIME_ROOT), "projects": rows, "message": "", "warnings": warnings,
            "projectsRoot": data.get("projectsRoot") or "", "defaultProjectId": data.get("defaultProjectId") or ""}


def workspace_view(workspace):
    root = Path(workspace)
    path, data = load_workspace(root)
    # Fingerprint exactly the document used for this snapshot, even if an
    # independent writer replaces the manifest while project rows are read.
    data, revision = _workspace_snapshot(path)
    value = _view(path, data)
    value["revision"] = revision
    return value
def update_workspace_config(workspace, payload):
    """更新工作区级配置：默认项目目录（projectsRoot）与默认项目（defaultProjectId）。

    两个字段均可单独更新；留空表示清除。projectsRoot 支持相对路径（相对工作区根）
    与绝对路径，不做存在性校验。defaultProjectId 必须是已登记项目或空串。
    """
    with _locked(workspace, payload.get("expectedRevision")) as (path, data):
        if "projectsRoot" in payload:
            root = payload["projectsRoot"]
            if root is None:
                data.pop("projectsRoot", None)
            elif isinstance(root, str):
                text = root.strip()
                if text:
                    _validate_path(text, windows_host=os.name == "nt")
                    data["projectsRoot"] = text
                else:
                    data.pop("projectsRoot", None)
            else:
                raise ValueError("projectsRoot 必须是字符串")
        if "defaultProjectId" in payload:
            identity = payload["defaultProjectId"]
            if identity is None or (isinstance(identity, str) and not identity.strip()):
                data.pop("defaultProjectId", None)
            else:
                identity = _id(identity)
                if identity not in data.get("projects", {}):
                    raise ValueError(f"默认项目不存在: {identity}")
                data["defaultProjectId"] = identity
        value = _view(path, data)
        value["revision"] = _atomic_write(path, data, payload["expectedRevision"])
        return value



def _preview(directory, workspace_root: Path | None = None):
    from security.paths import ensure_within
    from dev_workbench.assets import asset_view
    from dev_workbench.impact import impact_view, _path as impact_path, _source
    from dev_workbench.cli import project_row
    from dev_workbench.environments import environment_fingerprint, validate_default_environment
    manifest = directory / MANIFEST_NAME
    raw_manifest = manifest.read_bytes()
    document = yaml.safe_load(raw_manifest)
    if not isinstance(document, dict):
        raise ValueError("Project manifest must contain an object")
    for field in ("project", "execution", "output", "source", "assets", "data"):
        if field in document and not isinstance(document[field], dict):
            raise ValueError(f"Project manifest {field} must contain an object")
    source = document.get("source", {})
    if "remote" in source and not isinstance(source["remote"], dict):
        raise ValueError("Project manifest source.remote must contain an object")
    context = project_context(directory, workspace_root=workspace_root)
    _id(context.project_id)
    environment_revision = validate_default_environment(context)
    if not context.test_entry.is_dir():
        raise ValueError("Project execution.test_entry directory does not exist")
    assets = context.manifest.get("assets")
    if not isinstance(assets, dict):
        raise ValueError("Project assets must be an object")
    for key in ("requirements", "defects", "quality_gates", "pretest", "cases"):
        raw = assets.get(key)
        if not isinstance(raw, str) or not raw.strip():
            raise ValueError(f"Project assets.{key} is required")
        path = ensure_within(context.project_dir / raw, context.project_dir, label=f"assets.{key}")
        if not path.exists():
            raise ValueError(f"Project assets.{key} does not exist: {raw}")
        if key != "cases":
            raw_document = path.read_bytes()
            parsed = yaml.safe_load(raw_document)
            # Legacy official templates explicitly allow an empty quality-gates file.
            # Accept blank/comment-only content without rewriting it; still reject explicit null or lists.
            optional_empty_gates = key == "quality_gates" and parsed is None and all(
                not line.strip() or line.lstrip().startswith("#")
                for line in raw_document.decode("utf-8-sig").splitlines()
            )
            if not isinstance(parsed, dict) and not optional_empty_gates:
                raise ValueError(f"Project assets.{key} must contain an object")
    config = impact_path(context)
    raw_config = config.read_bytes() if config.exists() else b""
    view = asset_view(context)
    if view["errors"]:
        raise ValueError("Invalid project assets: " + "; ".join(view["errors"]))
    impact = impact_view(context)
    source = _source({**impact["source"], "url": impact["source"].get("url") or "https://unconfigured.invalid"})
    if not impact["source"].get("url"):
        source["url"] = ""
    if context.manifest_path.read_bytes() != raw_manifest or (config.read_bytes() if config.exists() else b"") != raw_config or environment_fingerprint(context) != environment_revision:
        raise ValueError("Project revision changed during preview; retry")
    digest = hashlib.sha256(raw_manifest + b"\0" + raw_config + b"\0" + environment_revision.encode())
    return {"project": project_row(context), "revision": digest.hexdigest(), "source": source,
            "warnings": list(dict.fromkeys([*view["warnings"], *impact.get("warnings", [])]))}


def preview_project(workspace, payload):
    path, _ = load_workspace(Path(workspace))
    return _preview(_directory(_path(path.parent, payload.get("path"))), path.parent)


def _stored_project_path(path: Path, directory: Path) -> str:
    """登记到 DEV_WORKSPACE.yaml 的 path 值。

    自托管布局登记的资产目录就是工作区根，相对路径算出来是 ``.``；裸 ``.`` 在 YAML 1.1
    里会被解析成 ``null``（Host 的 ``fingerprint.ts`` 就用 1.1 读这份文件），Python 与 Node
    得到不同类型，登记会「看得见、取不到」。因此统一写成 ``./``。
    """
    try:
        stored = directory.relative_to(path.parent).as_posix()
    except ValueError:
        return str(directory)
    return "./" if stored in {"", "."} else stored


def _add(path, data, preview, expected):
    row = preview["project"]
    directory = Path(row["path"])
    _available(path, data, row["id"], directory)
    data.setdefault("projects", {})[row["id"]] = {"path": _stored_project_path(path, directory), "enabled": True}
    value = _view(path, data)
    value["revision"] = _atomic_write(path, data, expected)
    return value


def register_project(workspace, payload):
    with _locked(workspace, payload.get("expectedRevision")) as (path, data):
        preview = _preview(_directory(_path(path.parent, payload.get("path"))), path.parent)
        if not payload.get("projectRevision") or preview["revision"] != payload["projectRevision"]:
            raise ValueError("Project revision conflict; preview the project again before registering")
        return _add(path, data, preview, payload["expectedRevision"])


@contextmanager
def _project_staging_directory(parent: Path):
    # On Windows tempfile.mkdtemp can mistake a real access denial for a name
    # collision when os.access(parent, W_OK) is a false positive. Bound actual
    # collisions and let permission errors reach the caller immediately.
    for _ in range(3):
        temporary = parent / (".project-" + uuid4().hex)
        try:
            temporary.mkdir(mode=0o700)
        except FileExistsError:
            continue
        except PermissionError as error:
            raise ValueError(f"项目暂存目录不可写：{parent}。请检查目录权限或选择有写权限的位置。") from error
        try:
            yield temporary
        finally:
            try:
                shutil.rmtree(temporary)
            except FileNotFoundError:
                pass
        return
    raise ValueError(f"无法分配项目暂存目录：{parent}。请重试。")


def create_project(workspace, payload):
    from workbench.project import derive_prefix, init_project
    identity = _id(payload.get("id"))
    name = payload.get("name")
    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 200 or any(ord(char) < 32 for char in name):
        raise ValueError("Project name must contain 1-200 characters")
    with _locked(workspace, payload.get("expectedRevision")) as (path, data):
        explicit = payload.get("path")
        # projectsRoot 缺省时回落到工作区清单里的配置，开发区默认就是工作区根。
        requested = payload.get("projectsRoot")
        if requested is None:
            requested = data.get("projectsRoot")
        target = _path(path.parent, explicit) if explicit is not None else _default_project_dir(path.parent, identity, requested)
        # {code,workspace} 形态要求项目根落在工作区根内；工作区外的项目沿用
        # 「单一资产目录」形态，其项目根就是资产目录本身。
        project_layout = explicit is None and _within(target, path.parent)
        asset_dir = target / "workspace" if project_layout else target
        _available(path, data, identity, asset_dir)
        existed = target.exists()
        if existed and (not target.is_dir() or any(target.iterdir())):
            raise ValueError(f"Target directory is nonempty; refusing to overwrite: {target}")
        target.parent.mkdir(parents=True, exist_ok=True)
        with _project_staging_directory(target.parent) as temporary:
            stage = temporary / "project"
            stage_assets = stage / "workspace" if project_layout else stage
            # 前缀派生与校验共用 workbench.project 的同一套规则，避免出现
            # "生成器造出校验器拒绝的 prefix"（带 "-" 的项目 id 必然生成 "_"）。
            prefix = derive_prefix(identity)
            init_project(None, stage_assets, identity, name.strip(), prefix, None, empty=True,
                         project_root=".." if project_layout else None)
            if project_layout:
                (stage / "code").mkdir(parents=True)
                (stage / "code" / "README.md").write_text(
                    f"# {name.strip()}\n\n在此放置项目源码与工程规则。\n", encoding="utf-8")
                # 清单里的源码目录指向同一项目根下的 code/，资产仍留在 workspace/。
                manifest_path = stage_assets / MANIFEST_NAME
                manifest = yaml.safe_load(manifest_path.read_text(encoding="utf-8"))
                manifest.setdefault("source", {})["repo"] = "code"
                write_yaml(manifest_path, manifest)
            # 暂存目录在工作区之外，先按「暂存位置」自检；落到最终位置后再按
            # 工作区根做包含性校验（见下方 _preview(asset_dir, path.parent)）。
            _preview(stage_assets)
            if existed:
                target.rmdir()  # Only an empty directory can be removed here.
            try:
                os.rename(stage, target)
            except BaseException:
                if existed and not target.exists():
                    target.mkdir()
                raise
            try:
                return _add(path, data, _preview(asset_dir, path.parent), payload["expectedRevision"])
            except BaseException:
                # Roll back only the files generated by this operation. Existing
                # project directories and their contents never enter this path.
                os.rename(target, stage)
                if existed:
                    target.mkdir()
                raise


def _assert_deletable(directory: Path, workspace_root: Path) -> None:
    """删除本地项目目录前的最低安全边界。

    工作台明确支持把项目登记在工作区之外（外部资产目录），因此不能用
    「必须位于工作区内」作为门槛，否则会与既有能力冲突。这里只拒绝那些
    一旦误删就会造成不可挽回损失的形态：

      1) 目标是工作区根目录或它的祖先 —— 会连带删除工作区本身；
      2) 目标是磁盘/文件系统根目录；
      3) 目标是符号链接 —— 实际删除位置可能与显示位置不同；
      4) 目标不是目录（文件或不存在）。

    删除目标本身来自 DEV_WORKSPACE.yaml 的登记路径，且调用前已加项目锁、
    已确认没有进行中的文件传输。
    """
    root = workspace_root.resolve()
    target = directory.resolve()
    # target 是工作区本身、或是工作区的祖先时，删除会连带破坏工作区。
    if target == root or target in root.parents:
        raise ValueError(f"拒绝删除工作区根目录或其上级目录: {target}；请仅取消项目登记。")
    if target == Path(target.anchor):
        raise ValueError("拒绝删除磁盘根目录")
    if directory.is_symlink():
        raise ValueError("拒绝删除符号链接目录；请先手动确认目标位置。")
    if not directory.is_dir():
        raise ValueError(f"项目目录不存在或不是目录: {target}")


def remove_project(workspace, payload):
    identity = _id(payload.get("projectId"))
    delete_files = payload.get("deleteFiles", False)
    if not isinstance(delete_files, bool):
        raise ValueError("deleteFiles 必须是布尔值")
    with project_lease(workspace, identity), _locked(workspace, payload.get("expectedRevision")) as (path, data):
        registered = data.get("projects", {})
        if identity not in registered:
            raise ValueError(f"Project is not registered: {identity}")
        from dev_workbench.files import assert_no_active_transfers
        assert_no_active_transfers(workspace, identity)
        directory = None
        if delete_files:
            raw = registered[identity]
            directory = _directory(_path(path.parent, raw.get("path") if isinstance(raw, dict) else raw))
            _assert_deletable(directory, path.parent)
        del registered[identity]
        value = _view(path, data)
        value["revision"] = _atomic_write(path, data, payload["expectedRevision"])
        if delete_files:
            # 先完成登记变更并落盘，再删除文件：即使删除中途失败，工作区状态也已
            # 一致，用户可手动清理残留目录，不会出现「已删文件但仍在册」的状态。
            import shutil
            removed = directory.exists()
            try:
                if removed:
                    shutil.rmtree(directory)
            except OSError as exc:
                raise ValueError(f"项目登记已移除，但本地目录删除失败: {directory}: {exc}") from exc
            value["deletedPath"] = str(directory)
            value["deleted"] = removed
        return value

def _relocate(source: Path, target: Path, manifest_rel: Path = Path(".")) -> None:
    """把项目目录从 source 移到 target。

    同盘使用 ``os.rename``（原子且瞬时）；跨盘时 ``os.rename`` 会报 EXDEV，
    此时退化为「复制到临时目录 + 校验 + 替换 + 删除源」，任何一步失败都不留
    半成品：临时目录会被清理，源目录保持原样。

    ``manifest_rel`` 是项目清单相对项目根的位置（``{code,workspace}`` 形态为
    ``workspace``），跨盘复制后据此确认资产完整。
    """
    target.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.rename(source, target)
        return
    except OSError as exc:
        if getattr(exc, "errno", None) not in {18, 17}:  # EXDEV / EXDEV(win 跨卷)
            raise
    import shutil
    staging = target.with_name(f".{target.name}.migrating")
    if staging.exists():
        shutil.rmtree(staging)
    try:
        shutil.copytree(source, staging)
        if not (staging / manifest_rel / MANIFEST_NAME).is_file():
            raise ValueError(f"复制后缺少项目清单: {staging / manifest_rel / MANIFEST_NAME}")
        os.rename(staging, target)
    except BaseException:
        shutil.rmtree(staging, ignore_errors=True)
        raise
    shutil.rmtree(source)


def _project_scope(directory: Path):
    """返回 (项目根, 资产目录相对项目根的相对路径)。

    清单声明 ``project.root`` 时项目根是资产目录的上一级；未声明时两者相同。
    清单不可解析时退化为「资产目录即项目根」，保证迁移仍可执行。
    """
    try:
        context = project_context(directory)
        return context.project_root, context.project_dir.relative_to(context.project_root)
    except (OSError, ValueError):
        return directory.resolve(), Path(".")


def _migrate_plan(path, data, projects_root):
    """计算迁移计划：每个已登记项目的当前项目根与目标项目根。"""
    if not isinstance(projects_root, str) or not projects_root.strip():
        raise ValueError("请先配置默认项目目录（projectsRoot）再迁移")
    root = _projects_root(path.parent, projects_root)
    plan = []
    for identity, directory in _registrations(path, data).items():
        source_root, asset_rel = _project_scope(directory)
        target_root = (root / identity).resolve()
        same = os.path.normcase(str(source_root)) == os.path.normcase(str(target_root))
        conflict = None
        if not same:
            if target_root.exists() and (not target_root.is_dir() or any(target_root.iterdir())):
                conflict = f"目标目录已存在且非空: {target_root}"
            elif not source_root.is_dir():
                conflict = f"源项目目录不存在: {source_root}"
        plan.append({"projectId": identity, "from": str(source_root), "to": str(target_root),
                     "assetFrom": str(directory), "assetTo": str(target_root / asset_rel),
                     "status": "in-place" if same else ("conflict" if conflict else "move"),
                     "reason": conflict or ""})
    return plan


def migrate_projects(workspace, payload):
    """把已登记项目迁移到 projectsRoot 下。支持 dry-run 与失败回滚。

    约定：
      - dryRun=true 只返回计划表，不触碰文件系统；
      - 实际迁移时逐个加项目锁（避开忙碌项目），移动目录后更新工作区清单；
      - 任一项目失败则回滚已经移动的目录，并恢复原始清单，保持「要么全成、要么全不动」；
      - 未登记目录（例如历史遗留）不参与迁移，也不删除。
    """
    dry_run = payload.get("dryRun", False)
    if not isinstance(dry_run, bool):
        raise ValueError("dryRun 必须是布尔值")
    projects_root = payload.get("projectsRoot")
    path, data = load_workspace(Path(workspace))
    plan = _migrate_plan(path, data, projects_root)
    conflicts = [row for row in plan if row["status"] == "conflict"]
    pending = [row for row in plan if row["status"] == "move"]
    result = {"dryRun": dry_run, "projectsRoot": str(_projects_root(path.parent, projects_root)),
              "plan": plan, "moved": [], "skipped": [row["projectId"] for row in plan if row["status"] == "in-place"],
              "conflicts": [{"projectId": row["projectId"], "reason": row["reason"]} for row in conflicts],
              "errors": []}
    if dry_run or not pending:
        result["ok"] = not conflicts
        return result
    if conflicts:
        # 有冲突时不执行任何移动：宁可整体不做，也不做一半。
        result["ok"] = False
        result["errors"].append("存在冲突项目，已取消本次迁移（未改动任何文件）")
        return result

    moved = []
    try:
        for row in pending:
            identity = row["projectId"]
            with project_lease(path, identity):
                source = Path(row["from"])
                target = Path(row["to"])
                asset = Path(row["assetTo"])
                _relocate(source, target, asset.relative_to(target))
                moved.append({"projectId": identity, "from": str(source), "to": str(target),
                              "assetTo": str(asset)})
                # 立即校验迁移后项目仍可解析，坏掉就回滚这一项。
                try:
                    context = project_context(asset)
                    if context.project_id != identity:
                        raise ValueError(f"迁移后项目 ID 不一致: {context.project_id} != {identity}")
                except Exception as exc:
                    raise ValueError(f"迁移后项目校验失败 {identity}: {exc}") from exc
        # 全部目录就位后再一次性写入清单：中途失败不会留下半更新的登记。
        expected = payload.get("expectedRevision")
        updated = {key: dict(value) if isinstance(value, dict) else value for key, value in data.get("projects", {}).items()}
        for item in moved:
            # 与 _add 保持同一约定：工作区内的项目写成相对路径，工作区外才写绝对路径。
            target = Path(item["assetTo"])
            try:
                stored = target.relative_to(path.parent.resolve()).as_posix()
            except ValueError:
                stored = str(target)
            entry = updated[item["projectId"]]
            if isinstance(entry, dict):
                entry["path"] = stored
            else:
                updated[item["projectId"]] = stored
        data["projects"] = updated
        result["revision"] = _atomic_write(path, data, expected)
        result["moved"] = moved
        result["ok"] = True
        return result
    except BaseException as exc:
        # 回滚：把已经移动的目录原样搬回，清单尚未写入因此无需恢复。
        for item in reversed(moved):
            try:
                _relocate(Path(item["to"]), Path(item["from"]),
                          Path(item["assetTo"]).relative_to(Path(item["to"])))
            except BaseException:
                pass
        result["moved"] = []
        result["ok"] = False
        result["errors"].append(str(exc))
        raise


def initialize_workspace(workspace):
    """用户主动开户时创建空清单；纯读取路径仍由 load_workspace 报缺失错误。

    只在清单不存在时写入 schema_version:1 / projects:{}，已存在则原样返回视图，
    不覆盖用户已有配置。创建采用同目录临时文件 + os.replace，避免半写清单。
    """
    root = Path(workspace)
    path = root / WORKSPACE_NAME
    if not path.exists():
        root.mkdir(parents=True, exist_ok=True)
        temporary = None
        try:
            with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=root,
                                             prefix=".workspace-", suffix=".tmp", delete=False) as stream:
                temporary = Path(stream.name)
                yaml.safe_dump({"schema_version": 1, "projects": {}}, stream,
                               allow_unicode=True, sort_keys=False)
                stream.flush()
                os.fsync(stream.fileno())
            if not path.exists():
                os.replace(temporary, path)
        finally:
            if temporary and temporary.exists():
                temporary.unlink()
    return workspace_view(root)
