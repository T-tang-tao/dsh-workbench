"""Guided, revision-checked project initialization without model-owned writes.

The Agent may only *inspect* and *prepare* a plan. Every write to the disk is
performed here, on the user's single confirmation, in one transaction: stage on
the same disk, validate, publish atomically, and register last.
"""
from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timezone
import copy
import hashlib
import json
import os
from pathlib import Path, PureWindowsPath
import re
import shutil
import stat
import subprocess
import tempfile
import threading
import time
import uuid
from urllib.parse import urlsplit

import yaml

from runner.project import MANIFEST_NAME, load_workspace, project_context
from security.paths import ensure_within
from workbench.io import write_yaml
from workbench.project import derive_prefix, init_project

from dev_workbench import project_acquire
from dev_workbench import project_init_store as init_store


MODES = {"unified", "existing", "remote-code-separate-docs"}
ACQUISITIONS = {"empty", "clone", "local-existing", "remote-only"}
REMOTE_LAYOUTS = {"project-root", "code-only"}
DOCS_SOURCES = {"create", "local-existing", "clone", "preserve"}
WORKSPACE_GIT = {"init", "skip", "preserve"}
PROJECT_GIT = {"init", "skip", "preserve"}
INIT_ID_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9-]{0,63}$")
REVISION_RE = re.compile(r"^[0-9a-f]{64}$")
_IDEMPOTENCY_RE = re.compile(r"^[A-Za-z0-9._:-]{1,200}$")
_MODULE_RE = re.compile(r"^[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*$")
_CREDENTIAL_FRAGMENTS = (
    "token", "password", "passwd", "secret", "authorization",
    "privatekey", "apikey", "accesstoken", "refreshtoken",
)
# 初始化只做工程事务：不再有「生成需求草稿」阶段（FB-20261031-002）。
PROGRESS_STAGES = (
    "validating-plan", "preparing-staging", "acquiring-code",
    "creating-workspace", "handling-git",
    "validating", "publishing", "registering", "completed",
)
STAGE_LABELS = {
    "validating-plan": "校验计划",
    "preparing-staging": "准备暂存目录",
    "acquiring-code": "获取代码",
    "creating-workspace": "创建工作区",
    "handling-git": "处理 Git",
    "validating": "校验",
    "publishing": "发布",
    "registering": "登记并打开项目",
    "completed": "完成",
}


class InitCancelled(ValueError):
    """Raised internally when a prepared initialization is cancelled."""


class Heartbeat:
    """Writes heartbeatAt every 5 seconds so a slow clone is not mistaken for a dead run."""

    def __init__(self, state_dir: Path, interval: float = init_store.HEARTBEAT_INTERVAL_SECONDS):
        self.path = Path(state_dir) / "status.json"
        self.interval = interval
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def touch(self) -> None:
        if not self.path.exists():
            return
        try:
            status = _read_json(self.path, "Initialization status")
        except ValueError:
            return
        status["heartbeatAt"] = _now()
        if status.get("state") == "running":
            status["updatedAt"] = status["heartbeatAt"]
        try:
            _write_json(self.path, status)
        except OSError:
            pass

    def start(self) -> "Heartbeat":
        self._thread = threading.Thread(target=self._loop, name="project-init-heartbeat", daemon=True)
        self._thread.start()
        return self

    def _loop(self) -> None:
        while not self._stop.wait(self.interval):
            self.touch()

    def stop(self) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=1)

    def __enter__(self) -> "Heartbeat":
        return self.start()

    def __exit__(self, *_) -> None:
        self.stop()


def _now() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")


def _canonical(value) -> bytes:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")


def _digest(value) -> str:
    return hashlib.sha256(_canonical(value)).hexdigest()


def _read_json(path: Path, label: str) -> dict:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise ValueError(f"{label} does not exist: {path}") from exc
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        raise ValueError(f"{label} is invalid: {path}") from exc
    if not isinstance(value, dict):
        raise ValueError(f"{label} must contain an object")
    return value


def _write_json(path: Path, value: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w", encoding="utf-8", dir=path.parent,
            prefix=f".{path.name}-", suffix=".tmp", delete=False,
        ) as stream:
            temporary = Path(stream.name)
            json.dump(value, stream, ensure_ascii=False, indent=2, sort_keys=True)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        if temporary is not None and temporary.exists():
            temporary.unlink()


def _write_status(state_dir: Path, status: dict) -> dict:
    """Persist status v2 fields so readers never see a half-migrated document."""
    status = dict(status)
    status["schemaVersion"] = init_store.STATUS_SCHEMA_VERSION
    status["stages"] = list(init_store.PROGRESS_STAGES)
    status["pid"] = status.get("pid") or os.getpid()
    status["owner"] = status.get("owner") or f"host:{os.getpid()}"
    status.setdefault("heartbeatAt", _now())
    status.setdefault("startedAt", _now())
    status.setdefault("finishedAt", "")
    _write_json(Path(state_dir) / "status.json", status)
    return status


def _restore_manifest_bytes(path: Path, raw: bytes) -> None:
    """Restore the exact workspace manifest bytes while its lock is held."""
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="wb", dir=path.parent, prefix=".workspace-restore-",
            suffix=".tmp", delete=False,
        ) as stream:
            temporary = Path(stream.name)
            stream.write(raw)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        if temporary is not None and temporary.exists():
            temporary.unlink()


def _reject_credentials(value, path="payload") -> None:
    """Credentials never enter a plan, a session or a log line."""
    if isinstance(value, dict):
        for key, item in value.items():
            normalized = re.sub(r"[^a-z0-9]", "", str(key).casefold())
            if any(fragment in normalized for fragment in _CREDENTIAL_FRAGMENTS):
                raise ValueError(
                    f"Credential fields are not accepted at {path}.{key}; use the system credential entry"
                )
            _reject_credentials(item, f"{path}.{key}")
    elif isinstance(value, list):
        for index, item in enumerate(value):
            _reject_credentials(item, f"{path}[{index}]")


def _object(value, label: str) -> dict:
    if not isinstance(value, dict):
        raise ValueError(f"{label} must contain an object")
    return value


def _text(value, label: str, *, maximum=200, required=False) -> str:
    if value is None and not required:
        return ""
    if not isinstance(value, str):
        raise ValueError(f"{label} must be a string")
    result = value.strip()
    if required and not result:
        raise ValueError(f"{label} is required")
    if len(result) > maximum or any(ord(char) < 32 for char in result):
        raise ValueError(f"{label} must contain 1-{maximum} printable characters")
    return result


def _choice(value, label: str, choices: set[str], default: str) -> str:
    result = default if value is None else value
    if not isinstance(result, str) or result not in choices:
        raise ValueError(f"{label} must be one of: {', '.join(sorted(choices))}")
    return result


def _safe_init_id(value) -> str:
    if not isinstance(value, str) or not INIT_ID_RE.fullmatch(value):
        raise ValueError("initId must use letters, digits or hyphens and be at most 64 characters")
    return value


def _safe_project_id(value) -> str:
    from dev_workbench.projects import _id

    return _id(value)


def _safe_revision(value, label="expectedRevision") -> str:
    if not isinstance(value, str) or not REVISION_RE.fullmatch(value):
        raise ValueError(f"{label} must be a 64-character lowercase SHA-256 digest")
    return value


def _safe_idempotency_key(value) -> str:
    if not isinstance(value, str) or not _IDEMPOTENCY_RE.fullmatch(value):
        raise ValueError("idempotencyKey must be 1-200 characters of letters, digits, dot, colon, dash or underscore")
    return value


def _workspace_context(workspace) -> tuple[Path, Path, dict, str]:
    from dev_workbench import projects

    manifest_path, data = load_workspace(Path(workspace))
    revision = projects.workspace_revision(manifest_path)
    return manifest_path.parent, manifest_path, data, revision


def _validate_portable_relative_or_absolute(value: str, label: str) -> None:
    windows = PureWindowsPath(value)
    if any(
        part == ".." or part.endswith((".", " ")) or PureWindowsPath(part).is_reserved()
        or re.search(r'[<>:"|?*\x00-\x1f]', part)
        for part in windows.parts
        if part != windows.anchor
    ):
        raise ValueError(f"{label} contains an unsafe path segment")


def _resolve_path(workspace_root: Path, value, label: str, *, allow_workspace=False, boundary: Path | None = None) -> Path:
    """解析并校验用户输入的路径。

    ``boundary`` 只用于已经确认形态的场景（自托管布局的 ``source.repo``/代码目录），
    默认为工作区根本身；错误消息里的 ``workspace`` 始终是配置的工作区根。
    """
    from dev_workbench import projects

    root = Path(boundary or workspace_root).resolve()
    text = _text(value, label, maximum=4096, required=True)
    _validate_portable_relative_or_absolute(text, label)
    path = projects._path(root, text)
    try:
        path.relative_to(root)
    except ValueError as exc:
        raise ValueError(
            f"{label} must stay within the configured workspace: {path} (workspace: {workspace_root})"
        ) from exc
    if path == root and not allow_workspace:
        raise ValueError(f"{label} cannot be the workspace root: {path}")
    return path


def _self_hosted_project_root(path: Path) -> Path | None:
    """自托管项目目录声明的项目根（= 该目录的父目录）；不是该形态返回 None。

    与 ``runner.project.self_hosted_layout`` 同一判据：目录自身含 ``TEST_PROJECT.yaml``，
    且 ``project.root`` 解析为其父目录（只允许一层前导 ``..``）。
    """
    from runner.project import resolve_project_root

    manifest = path / MANIFEST_NAME
    if not manifest.is_file():
        return None
    try:
        raw = yaml.safe_load(manifest.read_bytes())
        if not isinstance(raw, dict):
            return None
        project_root = resolve_project_root(manifest, raw)
    except (ValueError, OSError):
        return None
    return project_root if project_root == path.resolve().parent else None


def _is_self_hosted_dir(path: Path) -> bool:
    """该目录自身是否是自托管项目目录。"""
    return _self_hosted_project_root(path) is not None


def _resolve_source_path(workspace_root: Path, value, *, label: str = "sourcePath", strict: bool = True) -> Path:
    """接入来源目录：默认必须落在工作区根内。

    仅当该目录本身就是自托管项目目录（自身含 ``TEST_PROJECT.yaml`` 且 ``project.root``
    指向上一级）时允许等于工作区根——资产工作区根就是自托管项目的 ``workspace/``。
    预检与 prepare 共用这一条判定，避免「预检放行、点继续才被拒」；``strict=False``
    只用于只读预检：仍然放行到目录本身，由调用方把「这里不能直接接入」写成提示，
    好让用户看到清单到底哪里不合规。
    """
    path = _resolve_path(workspace_root, value, label, allow_workspace=True)
    if strict and path == workspace_root.resolve() and not _is_self_hosted_dir(path):
        raise ValueError(f"{label} cannot be the workspace root: {path}")
    return path


def _validate_source_repo(workspace_root: Path, project_root: Path, value: str) -> None:
    """Keep a manifest source.repo write from pointing outside the project.

    ``source.repo`` 是「相对项目根」的语义：相对值不许爬出项目根（``../x`` 一律拒绝），
    绝对值按形态边界判定。边界默认是工作区根；自托管布局（资产工作区根 = <项目根>/workspace）
    下边界是项目根，否则 ``source.repo: code`` 会被「必须在工作区根内」误杀。
    """
    from runner.project import boundary_for

    if not value or (value.startswith("<") and value.endswith(">")):
        return
    candidate = Path(value)
    if candidate.is_absolute():
        ensure_within(candidate, boundary_for(workspace_root, project_root), label="sourceRepo")
        return
    ensure_within((project_root / candidate).resolve(), project_root, label="sourceRepo")


def _stored_relative(workspace_root: Path, path: Path) -> str:
    root = workspace_root.resolve()
    resolved = path.resolve()
    try:
        return resolved.relative_to(root).as_posix()
    except ValueError:
        # 自托管布局：项目根是工作区根的父目录，相对路径按 ".." 表达（只用于展示与计划文本）。
        return Path(os.path.relpath(resolved, root)).as_posix()


def _project_init_base(workspace_root: Path) -> Path:
    workspace_root = workspace_root.resolve()
    base = (workspace_root / ".dev-workbench" / "project-init").resolve()
    try:
        base.relative_to(workspace_root)
    except ValueError as exc:
        raise ValueError("初始化状态目录不得通过 junction/symlink 指向工作区外") from exc
    return base


def _busy_detail(workspace_root: Path) -> str:
    base = _project_init_base(workspace_root)
    for status_path in sorted(base.glob("*/status.json")):
        try:
            value = init_store.normalize_status(
                _read_json(status_path, "status"), status_path.parent.name,
            )
        except ValueError:
            continue
        if value.get("state") == "running" and not init_store.infer_interrupted(value):
            return (
                f"初始化 {value['initId']} 正在 {value.get('stage', '')}"
                f"（心跳 {value.get('heartbeatAt', '')}）"
            )
    return "另一个初始化正在执行"


@contextmanager
def execution_lock(workspace_root: Path):
    """Serialize all project-init executions for one workspace."""
    base = _project_init_base(workspace_root)
    base.mkdir(parents=True, exist_ok=True)
    lock_path = base / ".execute.lock"
    with lock_path.open("a+b") as stream:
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
                    raise ValueError(f"工作区初始化繁忙：{_busy_detail(workspace_root)}") from exc
                time.sleep(0.03)
        try:
            yield
        finally:
            stream.seek(0)
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                import fcntl
                fcntl.flock(stream.fileno(), fcntl.LOCK_UN)


def _state_dir(workspace_root: Path, init_id: str, *, create=False) -> Path:
    """State lives beside the other workbench metadata so a staged project can move atomically."""
    init_id = _safe_init_id(init_id)
    base = _project_init_base(workspace_root)
    state = (base / init_id).resolve()
    try:
        state.relative_to(base)
    except ValueError as exc:
        raise ValueError("initId escapes the workspace state directory") from exc
    if create:
        if state.exists() and (not state.is_dir() or state.is_symlink()):
            raise ValueError(f"Initialization state path is not a directory: {state}")
        state.mkdir(parents=True, exist_ok=True)
    return state


def _git_environment() -> dict[str, str]:
    env = os.environ.copy()
    for key in ("GIT_ASKPASS", "SSH_ASKPASS", "GIT_HTTP_EXTRA_HEADER", "GIT_CONFIG_PARAMETERS"):
        env.pop(key, None)
    env["GIT_TERMINAL_PROMPT"] = "0"
    env["GCM_INTERACTIVE"] = "Never"
    return env


def _git(path: Path, *arguments: str, timeout=120) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["git", *arguments], cwd=path, env=_git_environment(), capture_output=True,
        text=True, encoding="utf-8", errors="replace", timeout=timeout, check=False,
    )


def _git_state(path: Path) -> dict:
    result = {"isRepository": (path / ".git").exists(), "dirty": None, "branch": ""}
    if not result["isRepository"] or not path.is_dir():
        return result
    try:
        status = _git(path, "status", "--porcelain", timeout=30)
        if status.returncode == 0:
            result["dirty"] = bool(status.stdout.strip())
        branch = _git(path, "branch", "--show-current", timeout=30)
        if branch.returncode == 0:
            result["branch"] = branch.stdout.strip()
    except (OSError, subprocess.SubprocessError):
        result["dirty"] = None
    return result


def _restore_project_permissions(root: Path, *, recursive: bool = True) -> bool:
    """让新项目重新继承父目录权限，并给当前用户完全控制。

    工作台宿主进程落盘的文件带保护型 DACL，且只有「认证用户：修改」而非所有者完全控制；
    发布后桌面端沙箱无法给会话补写权限（``SetNamedSecurityInfoW failed (Win32 5): grantWrite``），
    Agent 每一步命令都失败。这里只做加法：恢复继承关系，并为本机当前用户补一条完全控制条目
    （沙箱 provisioning 需要 WRITE_OWNER，仅继承来的「修改」不够）；不改文件内容、所有者与
    已有显式条目，失败时返回 False 由调用方记录告警。
    """
    if os.name != "nt" or not root.exists():
        return True
    command = ["icacls", str(root), "/inheritance:e", "/C", "/Q"]
    if recursive:
        command.append("/T")
    account = os.environ.get("USERNAME")
    if account:
        command += ["/grant", f"{account}:(OI)(CI)F"]
    try:
        completed = subprocess.run(
            command,
            capture_output=True, text=True, encoding="utf-8", errors="replace",
            timeout=180, check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return False
    return completed.returncode == 0


def _candidate_manifest(path: Path) -> Path | None:
    if path.is_file() and path.name.casefold() == MANIFEST_NAME.casefold():
        return path
    if not path.is_dir():
        return None
    for candidate in (path / MANIFEST_NAME, path / "workspace" / MANIFEST_NAME):
        if candidate.is_file():
            return candidate
    return None


def _assets_manifest(path: Path) -> Path | None:
    """资产目录自身的清单；不把项目根下的 workspace 清单误当成资产目录清单。"""
    candidate = path / MANIFEST_NAME
    return candidate if candidate.is_file() else None


def _non_empty_dir(path: Path) -> bool:
    return path.is_dir() and any(path.iterdir())


def _rmtree(path: Path) -> None:
    """Remove a tree even when Git objects are read-only on Windows."""
    if not path.exists():
        return

    def clear_readonly(function, target, _error) -> None:
        try:
            os.chmod(target, stat.S_IWRITE)
            function(target)
        except OSError:
            pass

    shutil.rmtree(path, onexc=clear_readonly)


def _project_root_has_user_content(path: Path) -> bool:
    """Ignore the acquire staging dir this init owns; everything else is user content."""
    if not path.exists():
        return False
    if not path.is_dir():
        return True
    return any(
        not item.name.startswith(".dev-workbench-acquire-")
        for item in path.iterdir()
    )


def _project_like(path: Path) -> bool:
    """目录是否已经形成项目结构：有清单、code/ 或 workspace/。"""
    if not path.is_dir():
        return False
    return _candidate_manifest(path) is not None or (path / "code").is_dir() or (path / "workspace").is_dir()


def _inspect_source(workspace_root: Path, value) -> dict:
    path = _resolve_source_path(workspace_root, value, strict=False)
    is_workspace_root = path == workspace_root.resolve()
    result = {
        "path": str(path), "exists": path.exists(),
        "isDirectory": path.is_dir(), "manifestPath": "",
        "projectId": "", "projectRoot": "", "projectDir": "",
        "assetsDir": "", "docsPath": "",
        "codeDir": str(path / "code"), "workspaceDir": str(path / "workspace"),
        "hasCode": (path / "code").is_dir(), "hasWorkspace": (path / "workspace").is_dir(),
        "git": _git_state(path), "warnings": [],
    }
    manifest = _candidate_manifest(path)
    if manifest is not None:
        raw = yaml.safe_load(manifest.read_bytes())
        if not isinstance(raw, dict):
            raise ValueError("Existing project manifest must contain an object")
        project = raw.get("project") if isinstance(raw.get("project"), dict) else {}
        result["manifestPath"] = str(manifest)
        result["projectId"] = str(project.get("id") or "")
        _apply_manifest_layout(result, manifest, raw, workspace_root)
    if is_workspace_root and not _is_self_hosted_dir(path):
        # 预检放行到目录本身是为了把「为什么不能直接接入」说清楚；准入仍由 prepare 把关。
        result["warnings"].append(
            "所选目录就是项目数据目录本身：只有当它是自托管项目（目录里有 TEST_PROJECT.yaml，"
            "且 project.root 指向上一级）时才能直接接入。请改选含 TEST_PROJECT.yaml 的项目目录。"
        )
    return result


def _apply_manifest_layout(result: dict, manifest: Path, raw: dict, workspace_root: Path) -> None:
    """按已发现清单解析项目根、代码目录与文档目录后再判定。

    预检只读：清单没写或写坏时如实披露原因，不把「解析不了」当成「没有代码」。
    """
    from runner.project import project_root_problem, resolve_project_root

    project_dir = manifest.parent.resolve()
    result["projectDir"] = str(project_dir)
    result["assetsDir"] = str(project_dir)
    try:
        project_root = resolve_project_root(manifest, raw)
    except ValueError as error:
        result["warnings"].append(f"项目配置里的项目根无法解析：{error}")
        result["codeDir"] = ""
        result["hasCode"] = False
        result["docsPath"] = ""
        result["hasWorkspace"] = False
        return
    result["projectRoot"] = str(project_root)
    result["git"] = _git_state(project_root)
    # 与真正接入同一份判定：预检就说清「这份清单按接入口径过不了」，
    # 不让用户点完「继续」才在 prepare 撞同一堵墙。
    problem = project_root_problem(manifest, raw, workspace_root)
    if problem:
        result["warnings"].append(f"按当前接入口径该清单无法直接登记：{problem}")
    source = raw.get("source") if isinstance(raw.get("source"), dict) else {}
    raw_repo = source.get("repo")
    code_dir: Path | None = None
    if isinstance(raw_repo, str) and raw_repo.strip() and not raw_repo.strip().startswith("<"):
        candidate = Path(raw_repo.strip())
        code_dir = (project_root / candidate).resolve() if not candidate.is_absolute() else candidate.resolve()
    else:
        default_code = project_root / "code"
        if default_code.is_dir():
            code_dir = default_code
    if code_dir is not None:
        result["codeDir"] = str(code_dir)
        result["hasCode"] = code_dir.is_dir()
    else:
        result["codeDir"] = ""
        result["hasCode"] = False
    docs = _manifest_docs(project_dir, raw)
    result["docsPath"] = str(docs[0]) if docs else ""
    result["hasWorkspace"] = bool(docs)


def _manifest_docs(project_dir: Path, raw: dict) -> list[Path]:
    """清单 assets 里存在的资产路径；用来判定「有没有项目文档目录」。"""
    assets = raw.get("assets") if isinstance(raw.get("assets"), dict) else {}
    found: list[Path] = []
    for value in assets.values():
        if not isinstance(value, str) or not value.strip() or value.strip().startswith("<"):
            continue
        candidate = (project_dir / value.strip()).resolve()
        if candidate.exists():
            found.append(candidate)
    return found


def inspect_project_init(workspace, payload):
    payload = _object(payload, "payload")
    _reject_credentials(payload)
    root, manifest_path, data, revision = _workspace_context(workspace)
    registered = []
    from dev_workbench import projects

    for identity, directory in projects._registrations(manifest_path, data).items():
        registered.append({"id": identity, "path": str(directory), "exists": directory.exists()})
    result = {
        "configured": True, "workspaceRoot": str(root), "expectedRevision": revision,
        "projects": registered, "warnings": [],
    }
    source_value = next(
        (payload[key] for key in ("sourcePath", "projectRoot", "path", "localCodePath") if payload.get(key)),
        None,
    )
    if source_value is not None:
        result["source"] = _inspect_source(root, source_value)
    return result


def _draft_input(payload: dict) -> dict:
    nested = payload.get("draft")
    if nested is not None:
        draft = _object(nested, "draft")
        merged = dict(draft)
        for key in ("initId", "expectedRevision"):
            if key in payload and key not in merged:
                merged[key] = payload[key]
        return merged
    return dict(payload)


def _validate_remote(value, label="remoteUrl") -> str:
    remote = _text(value, label, maximum=4096, required=True)
    if any(char.isspace() for char in remote):
        raise ValueError(f"{label} must not contain whitespace")
    # Windows drive paths look like a URL scheme to urlsplit. Honor an existing
    # local repository before URL validation on the host OS.
    local_path = Path(remote)
    if local_path.exists():
        return str(local_path.resolve())
    # Common SSH locator form: git@host:owner/repository.git. It carries a
    # username but never a password, so it is safe to pass to the Git client.
    if re.fullmatch(r"[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[^\s]+", remote):
        return remote
    try:
        parsed = urlsplit(remote)
    except ValueError as exc:
        raise ValueError(f"{label} is invalid") from exc
    if parsed.scheme:
        if parsed.scheme not in {"http", "https", "ssh", "file"}:
            raise ValueError(f"{label} must use http, https, ssh or file")
        if not parsed.hostname and parsed.scheme != "file":
            raise ValueError(f"{label} must include a host")
        if parsed.password or parsed.query or parsed.fragment:
            raise ValueError(f"{label} must not contain credentials, query parameters or fragments")
        if parsed.scheme in {"http", "https"} and parsed.username:
            raise ValueError(f"{label} must not contain embedded usernames")
        return remote
    raise ValueError(f"{label} must be a Git URL or an existing local repository")


def _validate_branch(value) -> str:
    branch = _text(value or "main", "branch", maximum=200, required=True)
    if (
        branch.startswith(("-", "/", ".")) or branch.endswith(("/", ".", ".lock"))
        or re.search(r"[\s~^:?*\[\\\x00-\x1f]", branch)
        or any(part in branch for part in ("..", "@{", "//"))
    ):
        raise ValueError("branch is invalid")
    return branch


def _validate_remote_branch(url: str, branch: str) -> None:
    """Fail before cloning when the remote is unreachable or the branch does not exist."""
    try:
        result = _git(Path.cwd(), "ls-remote", "--heads", url, branch, timeout=60)
    except (OSError, subprocess.SubprocessError) as exc:
        raise ValueError(f"无法访问远端仓库：{exc}") from exc
    if result.returncode != 0 or not result.stdout.strip():
        raise ValueError(f"远端仓库不存在分支 {branch}；请检查仓库地址或分支名")


def _publish_strategy_for(
    mode: str,
    acquisition: str,
    has_manifest: bool,
    project_root: Path | None = None,
    assets_dir: Path | None = None,
    docs_source: str = "create",
) -> str:
    """发布策略：register-only 只读登记；merge 只补缺失；publish 全新目录原子发布。"""
    if has_manifest and docs_source == "preserve":
        code_missing = (
            acquisition in {"empty", "clone"}
            and project_root is not None
            and not (Path(project_root) / "code").exists()
        )
        if not code_missing:
            return "register-only"
    if project_root is not None:
        root = Path(project_root)
        if root.is_dir() and any(root.iterdir()):
            return "merge"
    return "publish"


def _default_project_root(workspace_root: Path, project_id: str, projects_root) -> Path:
    """默认项目根跟随 DEV_WORKSPACE.yaml 的 projectsRoot；路径必须留在工作区内。"""
    from dev_workbench import projects

    target = projects._default_project_dir(workspace_root, project_id, projects_root)
    try:
        target.relative_to(workspace_root.resolve())
    except ValueError as exc:
        raise ValueError("默认项目目录不在配置的工作区内，请调整 projectsRoot 或显式指定项目根") from exc
    return target


def _relative_to_root(root: Path, path: Path) -> str:
    """相对项目根的 POSIX 路径；不在项目根内时回退为绝对路径。"""
    try:
        return path.resolve().relative_to(root.resolve()).as_posix()
    except ValueError:
        return path.resolve().as_posix()


def _normalize_draft(workspace_root: Path, source: dict, revision: str, data: dict | None = None) -> dict:
    source = dict(source)
    mode = _choice(source.get("mode"), "mode", MODES, "unified")
    acquisition_value = source.get("acquisition")
    acquisition_default = "empty" if mode == "unified" else ("local-existing" if mode == "existing" else "clone")
    acquisition = _choice(acquisition_value, "acquisition", ACQUISITIONS, acquisition_default)
    # Git 策略默认值随模式而定：统一仓库只在项目根建一次仓库（不在 workspace/ 内嵌套）；
    # 接入已有保持原样；远端代码 + 独立文档默认不动仓库，等用户在决策卡里明确选择。
    workspace_git = _choice(source.get("workspaceGit"), "workspaceGit", WORKSPACE_GIT,
                            "preserve" if mode == "existing" else "skip")
    project_git = _choice(source.get("projectGit"), "projectGit", PROJECT_GIT,
                          "init" if mode == "unified" else ("preserve" if mode == "existing" else "skip"))
    remote_layout = _choice(
        source.get("remoteLayout"), "remoteLayout", REMOTE_LAYOUTS,
        "project-root" if mode == "unified" else "code-only",
    )
    docs_source_default = "clone" if source.get("docsRemoteUrl") else "create"
    docs_source = _choice(source.get("docsSource"), "docsSource", DOCS_SOURCES, docs_source_default)
    docs_remote_url = _validate_remote(source["docsRemoteUrl"], "docsRemoteUrl") if source.get("docsRemoteUrl") else ""
    if mode == "existing" and acquisition != "local-existing":
        raise ValueError("existing mode only supports local-existing acquisition")
    if mode == "remote-code-separate-docs" and remote_layout == "project-root":
        raise ValueError(
            "remote-code-separate-docs requires a code-only code remote; "
            "use docsRemoteUrl for the independent document repository"
        )
    if remote_layout == "project-root" and docs_source == "clone":
        raise ValueError(
            "project-root remote already includes the document directory; docsSource cannot be clone"
        )
    if mode == "remote-code-separate-docs" and project_git == "init":
        raise ValueError(
            "remote-code-separate-docs mode manages code/.git and workspace/.git independently; "
            "projectGit cannot be init"
        )

    source_path_value = next(
        (source[key] for key in ("sourcePath", "projectRoot", "path") if source.get(key)),
        None,
    )
    source_path = None
    manifest = None
    manifest_data = {}
    if mode == "existing":
        if source_path_value is None:
            raise ValueError("existing mode requires sourcePath or projectRoot")
        source_path = _resolve_source_path(workspace_root, source_path_value)
        manifest = _candidate_manifest(source_path)
        if manifest is not None:
            manifest_data = yaml.safe_load(manifest.read_bytes())
            if not isinstance(manifest_data, dict):
                raise ValueError("Existing project manifest must contain an object")
        # 已有项目的 Git 拓扑保持原样，不在此模式下重新初始化仓库。
        workspace_git = "preserve"
        project_git = "preserve"

    manifest_project = manifest_data.get("project") if isinstance(manifest_data.get("project"), dict) else {}
    project_id_value = source.get("projectId") or manifest_project.get("id")
    project_id = _safe_project_id(project_id_value)
    if manifest is not None and manifest_project.get("id") and project_id != manifest_project.get("id"):
        raise ValueError("projectId differs from the existing TEST_PROJECT.yaml project.id")
    name = _text(source.get("name") or manifest_project.get("name") or project_id, "name", maximum=200, required=True)

    local_code = None
    if source.get("localCodePath"):
        local_code = _resolve_path(workspace_root, source["localCodePath"], "localCodePath")

    if mode == "existing":
        if source.get("projectRoot"):
            project_root = _resolve_path(workspace_root, source["projectRoot"], "projectRoot")
        elif manifest is not None:
            # 项目根只看清单声明：口径不通过就直接报这条原因，不退回「猜父目录」，
            # 否则真实的越界原因会被后面的 localCodePath/环境检查掩盖。
            from runner.project import project_root_problem, resolve_project_root

            problem = project_root_problem(manifest, manifest_data, workspace_root)
            if problem:
                raise ValueError(problem)
            project_root = resolve_project_root(manifest, manifest_data)
        else:
            project_root = source_path
        if source.get("assetsDir"):
            assets_dir = _resolve_path(workspace_root, source["assetsDir"], "assetsDir")
        elif manifest is not None:
            assets_dir = manifest.parent.resolve()
        else:
            assets_dir = source_path / "workspace"
    else:
        if acquisition == "local-existing":
            if local_code is None or not local_code.is_dir():
                raise ValueError("localCodePath must reference an existing directory for local-existing acquisition")
            project_root = local_code.parent
        else:
            raw_root = source.get("projectRoot")
            if raw_root:
                project_root = _resolve_path(workspace_root, raw_root, "projectRoot")
            else:
                project_root = _default_project_root(workspace_root, project_id, (data or {}).get("projectsRoot"))
        raw_assets = source.get("assetsDir") or "workspace"
        assets_dir = _resolve_path(
            workspace_root,
            (Path(_stored_relative(workspace_root, project_root)) / str(raw_assets)).as_posix(),
            "assetsDir",
        )
        if assets_dir.parent != project_root:
            raise ValueError("assetsDir must be a direct child of projectRoot for a new project")

    # 已有目录优先复用：清单存在时只登记，目录非空时只补缺失，绝不重建。
    if assets_dir.exists() and not assets_dir.is_dir():
        raise ValueError(f"资产目录已存在但不是目录：{assets_dir}")
    asset_manifest = _assets_manifest(assets_dir)
    if asset_manifest is not None:
        if docs_source == "clone":
            raise ValueError("目标文档目录已有项目清单，不能克隆覆盖；请选择 docsSource=preserve")
        docs_source = "preserve"
        workspace_git = "preserve"
        if manifest is None:
            existing_data = yaml.safe_load(asset_manifest.read_bytes())
            if not isinstance(existing_data, dict):
                raise ValueError("Existing project manifest must contain an object")
            existing_project = existing_data.get("project") if isinstance(existing_data.get("project"), dict) else {}
            existing_id = existing_project.get("id")
            if source.get("projectId") and existing_id and project_id != str(existing_id):
                from dev_workbench import projects

                registered = {
                    os.path.normcase(str(projects._directory(projects._path(
                        workspace_root, item.get("path") if isinstance(item, dict) else item,
                    ))))
                    for item in (data or {}).get("projects", {}).values()
                }
                if os.path.normcase(str(assets_dir)) not in registered:
                    raise ValueError(
                        f"项目标识「{source['projectId']}」与目录里的 TEST_PROJECT.yaml 标识「{existing_id}」不一致；请改用清单标识"
                    )
            if not source.get("projectId") and existing_id:
                project_id = _safe_project_id(str(existing_id))
            if not source.get("name") and existing_project.get("name"):
                name = _text(str(existing_project["name"]), "name", maximum=200, required=True)
    elif docs_source == "clone" and _non_empty_dir(assets_dir):
        raise ValueError("目标文档目录已存在内容，不能克隆覆盖；请选择 docsSource=local-existing 或 preserve")
    elif docs_source == "create" and _non_empty_dir(assets_dir):
        docs_source = "local-existing"
    if docs_source == "preserve" and asset_manifest is None:
        raise ValueError("docsSource=preserve requires an existing TEST_PROJECT.yaml in assetsDir")
    if docs_source == "local-existing" and not assets_dir.is_dir():
        raise ValueError("docsSource=local-existing requires an existing assetsDir")
    if docs_source == "clone" and not docs_remote_url:
        raise ValueError("docsRemoteUrl is required for docsSource=clone")
    if (assets_dir / ".git").is_dir():
        workspace_git = "preserve"
    if (project_root / ".git").is_dir() and project_git == "init":
        project_git = "preserve"
    if acquisition == "clone" and remote_layout == "project-root":
        project_git = "preserve"
    if docs_source == "clone":
        workspace_git = "preserve"
    effective_manifest = manifest or asset_manifest

    if manifest is not None and mode == "existing" and acquisition != "local-existing":
        raise ValueError("existing projects with TEST_PROJECT.yaml must use local-existing acquisition")

    if acquisition == "local-existing" and local_code is None:
        if manifest is not None:
            raw_repo = (manifest_data.get("source") or {}).get("repo") if isinstance(manifest_data.get("source"), dict) else None
            if isinstance(raw_repo, str) and raw_repo and not raw_repo.startswith("<"):
                local_code = (project_root / raw_repo).resolve()
        if local_code is None:
            candidate = project_root / "code"
            if candidate.is_dir():
                local_code = candidate.resolve()
            elif assets_dir != project_root:
                # 已有项目把代码放在项目根本身时，代码目录就是项目根。
                local_code = project_root.resolve()
    if acquisition == "local-existing" and (local_code is None or not local_code.is_dir()):
        raise ValueError("localCodePath must reference an existing directory for local-existing acquisition")
    if local_code is not None:
        # 边界与 source.repo 同一口径：自托管形态是项目根（代码就在 <项目根>/code），
        # 其余形态仍是工作区根。
        from runner.project import boundary_for

        ensure_within(local_code, boundary_for(workspace_root, project_root), label="localCodePath")

    remote_url = _validate_remote(source["remoteUrl"]) if source.get("remoteUrl") else ""
    branch = _validate_branch(source.get("branch"))
    docs_branch = _validate_branch(source.get("docsBranch") or branch)
    if acquisition in {"clone", "remote-only"} and not remote_url:
        raise ValueError("remoteUrl is required for clone or remote-only acquisition")

    # source.repo 是清单语义，相对项目根解析；远端只登记时用占位符表示「未落地」。
    source_repo = _text(source.get("sourceRepo"), "sourceRepo", maximum=1000)
    if not source_repo:
        if acquisition == "remote-only":
            source_repo = "<远端代码仓库>"
        elif manifest is not None:
            raw = (manifest_data.get("source") or {}).get("repo") if isinstance(manifest_data.get("source"), dict) else None
            source_repo = raw if isinstance(raw, str) else ""
        elif acquisition == "local-existing":
            source_repo = _relative_to_root(project_root, local_code)
        else:
            source_repo = "code"
    if not (mode == "existing" and manifest is not None):
        _validate_source_repo(workspace_root, project_root, source_repo)

    verification = source.get("verification")
    if isinstance(verification, str):
        verification = [verification]
    elif verification is None:
        verification = []
    elif not isinstance(verification, list):
        raise ValueError("verification must be a list of strings")
    verification = [_text(item, "verification[]", maximum=200, required=True) for item in verification]

    # 首条需求草稿随计划一起冻结并原样回传：界面据此展示「初始化草稿」，
    # 缺这一项会让计划的输出契约不成立（执行入口整段不渲染）。
    requirement_draft_input = _object(source.get("requirementDraft") or {}, "requirementDraft")
    requirement_draft = {
        "title": _text(requirement_draft_input.get("title"), "requirementDraft.title", maximum=200),
        "description": _text(requirement_draft_input.get("description"), "requirementDraft.description", maximum=2000),
        "moduleId": _text(requirement_draft_input.get("moduleId"), "requirementDraft.moduleId", maximum=100),
        "acceptance": _text(requirement_draft_input.get("acceptance"), "requirementDraft.acceptance", maximum=2000),
    }

    return {
        "mode": mode,
        "projectId": project_id,
        "name": name,
        "projectRoot": str(project_root),
        "assetsDir": str(assets_dir),
        "projectRootRelative": _stored_relative(workspace_root, project_root),
        "assetsDirRelative": _stored_relative(workspace_root, assets_dir),
        "acquisition": acquisition,
        "remoteLayout": remote_layout,
        "docsSource": docs_source,
        "docsRemoteUrl": docs_remote_url,
        "docsBranch": docs_branch,
        "workspaceGit": workspace_git,
        "projectGit": project_git,
        "remoteUrl": remote_url,
        "branch": branch,
        "localCodePath": str(local_code) if local_code else "",
        "sourceRepo": source_repo,
        "requirementDraft": requirement_draft,
        "verification": verification,
        "existingManifest": bool(effective_manifest),
        "manifestPath": str(effective_manifest) if effective_manifest else "",
        "sourcePath": str(source_path) if source_path else "",
        "publishStrategy": _publish_strategy_for(
            mode, acquisition, bool(effective_manifest), project_root, assets_dir, docs_source
        ),
        "expectedRevision": revision,
    }


def _revalidate_execution_draft(workspace_root: Path, draft: dict) -> dict:
    """Resolve frozen paths again after prepare to close junction/TOCTOU gaps."""
    result = dict(draft)
    from runner.project import boundary_for

    declared = _self_hosted_project_root(workspace_root.resolve())
    if declared is not None and Path(draft["projectRoot"]).resolve() == declared:
        # 自托管布局：项目根以清单声明为准，资产目录就是工作区根本身；不接受草稿里的其他组合。
        if draft["mode"] != "existing":
            raise ValueError("自托管布局只能用「接入已有项目」登记")
        project_root = declared
        assets_dir = workspace_root.resolve()
        if Path(draft["assetsDir"]).resolve() != assets_dir:
            raise ValueError("自托管布局的资产目录必须是工作区根；请重新准备计划")
    else:
        project_root = _resolve_path(workspace_root, draft["projectRoot"], "projectRoot")
        assets_dir = _resolve_path(workspace_root, draft["assetsDir"], "assetsDir")
        if draft["mode"] != "existing" and assets_dir.parent != project_root:
            raise ValueError("assetsDir must remain a direct child of projectRoot")
    result["projectRoot"] = str(project_root)
    result["assetsDir"] = str(assets_dir)
    result["projectRootRelative"] = _stored_relative(workspace_root, project_root)
    result["assetsDirRelative"] = _stored_relative(workspace_root, assets_dir)

    if draft.get("sourcePath"):
        source_path = _resolve_source_path(workspace_root, draft["sourcePath"])
        if draft.get("existingManifest"):
            candidate = _candidate_manifest(source_path)
            if candidate is None or candidate.resolve() != Path(draft["manifestPath"]).resolve():
                raise ValueError("已有项目清单在计划确认后发生变化；请重新准备计划")
        result["sourcePath"] = str(source_path)

    if draft.get("manifestPath"):
        manifest_path = _resolve_path(workspace_root, draft["manifestPath"], "manifestPath")
        if not manifest_path.is_file():
            raise ValueError("已有项目清单在计划确认后已消失；请重新准备计划")
        result["manifestPath"] = str(manifest_path)

    if draft.get("localCodePath"):
        local_code = _resolve_path(
            workspace_root, draft["localCodePath"], "localCodePath",
            boundary=boundary_for(workspace_root, project_root), allow_workspace=True,
        )
        if not local_code.is_dir():
            raise ValueError("localCodePath must still reference an existing directory")
        result["localCodePath"] = str(local_code)

    docs_source = draft.get("docsSource") or "create"
    asset_manifest = _assets_manifest(assets_dir)
    if docs_source == "preserve" and asset_manifest is None:
        raise ValueError("计划确认后资产目录不再有 TEST_PROJECT.yaml；请重新准备计划")
    if docs_source == "local-existing" and not assets_dir.is_dir():
        raise ValueError("计划确认后资产目录已消失；请重新准备计划")
    if docs_source == "clone" and _non_empty_dir(assets_dir):
        raise ValueError("计划确认后目标文档目录已存在内容，不能克隆覆盖；请重新准备计划")
    if draft.get("acquisition") == "clone" and draft.get("remoteLayout") == "project-root":
        if _project_root_has_user_content(project_root):
            raise ValueError("整仓克隆需要空项目根；目标目录已存在内容，请改用接入已有项目")
    if draft.get("docsSource") == "clone" and not draft.get("docsRemoteUrl"):
        raise ValueError("文档克隆地址在计划确认后缺失；请重新准备计划")

    if draft.get("publishStrategy") != "register-only":
        _validate_source_repo(workspace_root, project_root, draft.get("sourceRepo", ""))
    return result


def _plan_detection(draft: dict, analysis: dict | None = None) -> dict:
    project_root = Path(draft["projectRoot"])
    assets_dir = Path(draft["assetsDir"])
    source_path = Path(draft["sourcePath"]) if draft["sourcePath"] else project_root
    detection = {
        "sourcePath": str(source_path),
        "sourceExists": source_path.exists(),
        "sourceIsDirectory": source_path.is_dir(),
        "manifestPath": draft["manifestPath"],
        "existingProjectId": draft["projectId"] if draft["existingManifest"] else "",
        "existingProjectRoot": str(project_root) if draft["existingManifest"] else "",
        "existingAssetsDir": str(assets_dir) if draft["existingManifest"] else "",
        "hasCode": (project_root / "code").is_dir(),
        "hasWorkspace": assets_dir.is_dir(),
        "assetsManifest": str(_assets_manifest(assets_dir) or ""),
        "projectLike": _project_like(project_root),
        "projectRootNonEmpty": _non_empty_dir(project_root),
        "remoteLayout": draft.get("remoteLayout") or "code-only",
        "docsSource": draft.get("docsSource") or "create",
        "projectGit": _git_state(project_root),
        "assetsGit": _git_state(assets_dir),
        "workspaceGit": _git_state(assets_dir),
    }
    if draft["localCodePath"]:
        detection["localCodeGit"] = _git_state(Path(draft["localCodePath"]))
    if analysis is not None:
        detection["cloneAnalysis"] = analysis
        detection["remoteLayout"] = draft.get("remoteLayout") or "code-only"
        detection["hasCode"] = bool(analysis.get("hasCode"))
        detection["hasWorkspace"] = bool(analysis.get("hasWorkspace"))
        # 克隆暂存目录就在项目根下，不能据此判定「目标目录已非空」。
        detection["projectRootNonEmpty"] = False
    return detection


def _plan_warnings(draft: dict, detection: dict, analysis: dict | None = None) -> list[str]:
    warnings: list[str] = []
    project_root = Path(draft["projectRoot"])
    assets_dir = Path(draft["assetsDir"])
    if draft["acquisition"] == "remote-only":
        warnings.append("remote-only 模式不创建本地代码副本，本地白盒预检不可用")
    if draft["mode"] == "existing" and detection["projectGit"]["isRepository"]:
        warnings.append("现有 Git 拓扑保持不变")
    if draft["workspaceGit"] == "init" and detection["assetsGit"]["isRepository"]:
        warnings.append("workspace 已存在 Git 仓库；执行时保持不变，不会重复初始化")
    if draft["projectGit"] == "init" and detection["projectGit"]["isRepository"]:
        warnings.append("项目根已存在 Git 仓库；执行时保持不变，不会重复初始化")
    if draft["mode"] == "existing" and not draft["existingManifest"]:
        warnings.append("已有项目没有 TEST_PROJECT.yaml；执行时只补齐缺失的工作台骨架文件，不移动也不覆盖原代码")
    if draft["mode"] == "remote-code-separate-docs":
        warnings.append("code/.git 与 workspace/.git 相互独立，不会自动提交或推送")
    if draft["remoteUrl"] and not draft["remoteUrl"].startswith(("http://", "https://")):
        warnings.append("远端不是 http/https 地址，不会写入项目清单的 source.remote.url；本地变更影响分析不可用")
    if detection.get("assetsManifest") and (draft.get("docsSource") or "create") == "preserve":
        warnings.append("已发现现有项目清单；本次只登记，不改写任何项目文件")
    elif detection.get("assetsManifest"):
        warnings.append("资产目录已有 TEST_PROJECT.yaml；本次按复用处理，不会重建同名 workspace")
    elif _non_empty_dir(assets_dir) and (draft.get("docsSource") or "create") == "local-existing":
        warnings.append("资产目录已存在；本次只补齐缺失文件，不覆盖已有内容")
    if detection.get("projectRootNonEmpty") and detection.get("projectLike") and draft.get("publishStrategy") == "merge":
        warnings.append("目标目录已存在且已形成项目结构；本次按复用处理，只补缺失文件")
    if draft.get("acquisition") == "clone" and (draft.get("remoteLayout") or "code-only") == "project-root":
        warnings.append("远端按项目根整仓克隆；远端已有的 code/、workspace/ 与清单将原样保留")
    if (draft.get("docsSource") or "create") == "clone":
        warnings.append("文档仓库将克隆到资产目录；保留其 origin，不 add、不改 remote、不 push")
    if (draft.get("docsSource") or "create") == "preserve":
        warnings.append("文档目录按已有清单只登记，不改写 Git 拓扑")
    if draft.get("publishStrategy") == "register-only":
        warnings.append("已有清单项目只做只读预览与登记，不会改写任何文件")
    if analysis is not None:
        warnings.append(f"布局以克隆后的真实目录判定为准：{analysis.get('layout', '')}")
    warnings.append("初始化不创建远端、不推送；远端写操作需后续单独确认")
    return warnings


def _plan_blockers(draft: dict, detection: dict, analysis: dict | None = None) -> list[str]:
    blockers: list[str] = []
    project_root = Path(draft["projectRoot"])
    assets_dir = Path(draft["assetsDir"])
    docs_source = draft.get("docsSource") or "create"
    remote_layout = draft.get("remoteLayout") or "code-only"
    strategy = draft.get("publishStrategy") or _publish_strategy_for(
        draft["mode"], draft["acquisition"], bool(draft["existingManifest"]),
        project_root, assets_dir, docs_source,
    )

    def add(message: str) -> None:
        if message not in blockers:
            blockers.append(message)

    if strategy == "register-only":
        try:
            from dev_workbench.projects import _preview

            _preview(assets_dir, None)
        except Exception as exc:
            blockers.append(f"已有项目预览失败：{exc}")
        return blockers

    if assets_dir.exists() and not assets_dir.is_dir():
        add(f"资产目录已存在但不是目录：{assets_dir}")
    if project_root.exists() and not project_root.is_dir():
        add(f"目标项目路径已存在但不是目录：{project_root}")

    if strategy == "merge":
        if not project_root.is_dir():
            add("接入已有项目要求项目根是已存在的目录")
        if analysis is None and _non_empty_dir(project_root) and not _project_like(project_root) and draft["mode"] != "existing":
            add(f"目标目录非空且未发现项目结构，拒绝覆盖：{project_root}")
        if draft["acquisition"] == "clone":
            if analysis is None and remote_layout == "project-root" and _non_empty_dir(project_root):
                add("整仓克隆需要空项目根；目标目录已存在项目内容，请改用接入已有项目")
            code_path = project_root / "code"
            if code_path.exists() and any(code_path.iterdir()):
                add("代码目录已存在内容，不能再用克隆覆盖；请改用 local-existing 或换目录")
    else:
        if analysis is None and _non_empty_dir(project_root):
            add(f"目标目录非空，拒绝覆盖：{project_root}")
        if analysis is None and draft["acquisition"] == "clone" and remote_layout == "project-root" and _non_empty_dir(project_root):
            add("整仓克隆需要空项目根；目标目录已存在，请改用接入已有项目或换目录")

    if docs_source == "clone":
        if _non_empty_dir(assets_dir):
            add("目标文档目录已存在内容，不能克隆覆盖；请改用 local-existing 或 preserve")
    elif docs_source == "preserve":
        if _assets_manifest(assets_dir) is None:
            add("docsSource=preserve 需要资产目录已有 TEST_PROJECT.yaml")
    elif docs_source == "local-existing":
        if not assets_dir.is_dir():
            add("docsSource=local-existing 需要资产目录已存在")
    return blockers


def _plan_actions(draft: dict, detection: dict, analysis: dict | None = None) -> dict:
    create: list[str] = []
    preserve: list[str] = []
    clone = ""
    docs_clone = ""
    docs_source = draft.get("docsSource") or "create"
    remote_layout = draft.get("remoteLayout") or "code-only"
    strategy = draft.get("publishStrategy") or _publish_strategy_for(
        draft["mode"], draft["acquisition"], bool(draft["existingManifest"]),
        Path(draft["projectRoot"]), Path(draft["assetsDir"]), docs_source,
    )
    if strategy == "register-only":
        preserve = [str(Path(draft["assetsDir"]) / MANIFEST_NAME)]
    elif strategy == "merge":
        if docs_source != "preserve":
            create = ["workspace/ 骨架中尚不存在的文件"]
        if draft["acquisition"] == "empty" and not (Path(draft["projectRoot"]) / "code").exists():
            create.append(draft["projectRootRelative"] + "/code")
        if draft["acquisition"] == "clone":
            clone = draft["remoteUrl"]
        if docs_source == "clone":
            docs_clone = draft.get("docsRemoteUrl") or ""
        preserve = ["已有项目文件和源码目录"]
        if (Path(draft["assetsDir"])).is_dir():
            preserve.append("已有文档目录")
    else:
        if draft["acquisition"] == "clone" and remote_layout == "project-root":
            clone = draft["remoteUrl"]
            create = [draft["projectRootRelative"] + "/workspace（远端未包含时补齐）",
                      draft["projectRootRelative"] + "/README.md（远端未包含时补齐）",
                      draft["projectRootRelative"] + "/AGENTS.md（远端未包含时补齐）"]
            if analysis is not None and analysis.get("layout") == "workspace-only":
                create.append(draft["projectRootRelative"] + "/code（空目录，等待放入源码）")
            preserve = ["远端自带的 code/ 与 workspace/ 文件"]
        else:
            create = [draft["assetsDirRelative"], draft["projectRootRelative"] + "/README.md",
                      draft["projectRootRelative"] + "/AGENTS.md"]
            if draft["acquisition"] == "empty":
                create.append(draft["projectRootRelative"] + "/code")
                create.append(draft["projectRootRelative"] + "/code/docs/architecture.md")
            if draft["acquisition"] == "clone":
                clone = draft["remoteUrl"]
                if analysis is not None and analysis.get("layout") == "pure-code":
                    create.append(draft["projectRootRelative"] + "/code（远端内容整体移入）")
            if docs_source == "clone":
                docs_clone = draft.get("docsRemoteUrl") or ""
        if draft["workspaceGit"] == "init" and docs_source not in {"clone", "preserve"}:
            create.append(draft["assetsDirRelative"] + "/.git")
        if draft["projectGit"] == "init" and not (
            draft["acquisition"] == "clone" and remote_layout == "project-root"
        ):
            create.append(draft["projectRootRelative"] + "/.git")
    return {
        "create": list(dict.fromkeys(create)), "clone": clone, "docsClone": docs_clone,
        "preserve": preserve,
        "never": ["commit", "push", "create remote", "overwrite existing files"],
    }


def inspect_project_init_recovery(workspace, payload):
    """Read-only projection of what the last attempt left behind."""
    payload = _object(payload, "payload")
    init_id = _safe_init_id(payload.get("initId"))
    root, _, _, _ = _workspace_context(workspace)
    state = _state_dir(root, init_id)
    status = init_store.normalize_status(_read_json(state / "status.json", "status"), init_id)
    return _recovery_projection(state, init_id, status)


def _recovery_projection(state: Path, init_id: str, status: dict) -> dict:
    attempted = int(status.get("attempt") or 0)
    result: dict = {}
    plan: dict = {}
    if attempted:
        paths = init_store.attempt_paths(state, attempted)
        if paths["result"].exists():
            result = _read_json(paths["result"], "result")
        if paths["plan"].exists():
            plan = _read_json(paths["plan"], "plan")
    created = list(result.get("createdFiles") or [])
    project_root = Path(result.get("projectRoot") or "")
    leftovers = [
        item for item in created
        if project_root and (project_root / item).exists()
    ]
    recommended, reason = _recommend_recovery(status, result, plan, leftovers)
    return {
        "initId": init_id, "attempt": attempted,
        "terminalState": result.get("state") or status.get("state") or "",
        "leftovers": leftovers, "recommended": recommended, "reason": reason,
    }


def _recommend_recovery(status: dict, result: dict, plan: dict, leftovers: list[str]) -> tuple[str, str]:
    if status.get("state") == "completed":
        return "none", "初始化已完成，无需对账"
    if not result or not plan:
        return "preserve", "缺少 attempt 记录，无法判定残留归属，请手工处理"
    if result.get("published") and not result.get("registered"):
        return "adopt", "上次已发布但未登记；目标目录符合计划，可只补登记"
    if leftovers:
        return "cleanup", "attempt 记录了本次创建的产物，可只删除这些文件后重做"
    return "preserve", "没有可安全清理的记录，请手工核对"


def resolve_project_init_recovery(workspace, payload):
    """Apply adopt / cleanup / preserve after explicit confirmation."""
    payload = _object(payload, "payload")
    init_id = _safe_init_id(payload.get("initId"))
    action = _text(payload.get("action"), "action", maximum=20, required=True)
    if action not in {"adopt", "cleanup", "preserve"}:
        raise ValueError("对账动作只能是 adopt、cleanup 或 preserve")
    root, manifest_path, data, revision = _workspace_context(workspace)
    with execution_lock(root):
        recovery = inspect_project_init_recovery(workspace, {"initId": init_id})
        if action == "preserve":
            raise ValueError(recovery["reason"])
        if action != recovery["recommended"]:
            raise ValueError(f"当前建议的对账动作是 {recovery['recommended']}，不能执行 {action}")
        if action == "adopt":
            _adopt_published(workspace, root, manifest_path, revision, init_id)
        else:
            _cleanup_published(root, init_id)
        return inspect_project_init_recovery(workspace, {"initId": init_id})


def _adopt_published(workspace, root: Path, manifest_path: Path, revision: str, init_id: str) -> dict:
    """Register an already published project without touching its files."""
    from dev_workbench import projects

    state = _state_dir(root, init_id)
    status = init_store.normalize_status(_read_json(state / "status.json", "status"), init_id)
    attempt = int(status.get("attempt") or 0)
    paths = init_store.attempt_paths(state, attempt)
    plan = _read_json(paths["plan"], "plan")
    draft = _revalidate_execution_draft(root, plan["draft"])
    assets_dir = Path(draft["assetsDir"])
    with projects._locked(workspace, revision) as (path, workspace_data):
        preview = projects._preview(assets_dir, path.parent)
        projects._add(path, workspace_data, preview, revision)
    completed_revision = projects.workspace_revision(manifest_path)
    status["state"] = "completed"
    status["stage"] = "completed"
    status["error"] = ""
    status["updatedAt"] = _now()
    status["finishedAt"] = status["updatedAt"]
    result = {}
    if paths["result"].exists():
        result = _read_json(paths["result"], "result")
    result.update({
        "initId": init_id, "attempt": attempt, "published": True, "registered": True,
        "state": "completed", "errors": [], "finishedAt": status["finishedAt"],
        "revision": completed_revision,
    })
    _finish_attempt(state, attempt, status, result)
    return status


def _cleanup_published(root: Path, init_id: str) -> None:
    """Delete only the files recorded by the failed attempt, never user content."""
    state = _state_dir(root, init_id)
    status = init_store.normalize_status(_read_json(state / "status.json", "status"), init_id)
    attempt = int(status.get("attempt") or 0)
    paths = init_store.attempt_paths(state, attempt)
    if not paths["result"].exists():
        raise ValueError("缺少 attempt 结果记录，无法判定残留归属，请手工处理")
    result = _read_json(paths["result"], "result")
    project_root_value = result.get("projectRoot")
    if not project_root_value:
        raise ValueError("attempt 记录缺少项目根，无法安全清理")
    project_root = Path(project_root_value).resolve()
    for relative in sorted(result.get("createdFiles") or [], key=lambda item: str(item).count("/"), reverse=True):
        target = (project_root / relative).resolve()
        ensure_within(target, project_root, label="残留文件")
        if target.is_file() or target.is_symlink():
            target.unlink()
    for relative in sorted(result.get("createdDirs") or [], key=lambda item: str(item).count("/"), reverse=True):
        target = (project_root / relative).resolve()
        ensure_within(target, project_root, label="残留目录")
        try:
            if target.is_dir() and not any(target.iterdir()):
                target.rmdir()
        except OSError:
            pass


def prepare_project_init(workspace, payload):
    """Freeze the plan. Only the state directory and the acquire staging dir are written."""
    payload = _object(payload, "payload")
    _reject_credentials(payload)
    from dev_workbench import projects

    root, manifest_path, data, revision = _workspace_context(workspace)
    draft_input = _draft_input(payload)
    expected = draft_input.get("expectedRevision", payload.get("expectedRevision"))
    if expected is not None and expected != revision:
        raise ValueError("工作区版本已变化，请刷新后重新准备初始化计划")
    draft = _normalize_draft(root, draft_input, revision, data)
    _reject_credentials(draft, "draft")

    init_id = draft_input.get("initId") or payload.get("initId")
    init_id = _safe_init_id(init_id) if init_id else f"init-{uuid.uuid4().hex}"
    projects._available(manifest_path, data, draft["projectId"], Path(draft["assetsDir"]))

    state = _state_dir(root, init_id, create=True)
    plan_path = state / "plan.json"
    result_path = state / "result.json"
    status_path = state / "status.json"
    previous_status = (
        init_store.normalize_status(_read_json(status_path, "Initialization status"), init_id)
        if status_path.exists() else {}
    )
    previous_state = previous_status.get("state", "")
    if previous_state == "running":
        if not init_store.infer_interrupted(previous_status):
            raise ValueError(f"初始化 {init_id} 已经处于 {previous_state} 状态")
        previous_status["state"] = "interrupted"
        previous_status["stage"] = "interrupted"
        previous_status["finishedAt"] = _now()
        previous_status["updatedAt"] = previous_status["finishedAt"]
        previous_status["error"] = "初始化进程已停止响应（心跳超时），可对账后重做"
        _write_status(state, previous_status)
        previous_state = "interrupted"
    if previous_state == "completed":
        raise ValueError(f"初始化 {init_id} 已经完成，不能覆盖")
    if result_path.exists():
        previous_result = _read_json(result_path, "Initialization result")
        if previous_result.get("state") == "completed":
            raise ValueError(f"初始化 {init_id} 已经完成，不能覆盖")
        result_path.unlink()
    if previous_state in {"failed", "cancelled", "interrupted"}:
        recovery = inspect_project_init_recovery(workspace, {"initId": init_id})
        if recovery["recommended"] in {"adopt", "cleanup"}:
            raise ValueError(
                f"上次初始化仍有残留（{recovery['reason']}），请先对账：{recovery['recommended']}"
            )

    analysis = None
    acquired = None
    warnings: list[str] = []
    if draft["acquisition"] == "clone" and not _project_root_has_user_content(Path(draft["projectRoot"])):
        _write_status(state, {
            "initId": init_id, "state": "running", "stage": "acquiring-source",
            "attempt": int(previous_status.get("attempt") or 0), "cancelRequested": False,
            "error": "", "updatedAt": _now(), "heartbeatAt": _now(), "startedAt": _now(),
        })
        try:
            _validate_remote_branch(draft["remoteUrl"], draft["branch"])
            with Heartbeat(state):
                acquired = project_acquire.acquire_repository(
                    Path(draft["projectRoot"]), init_id, draft["remoteUrl"], draft["branch"],
                    state_dir=state, cancel_probe=lambda: _cancel_requested(state),
                )
                analysis = project_acquire.analyze_acquired(acquired)
                draft["acquiredPath"] = str(acquired)
                draft["acquiredLayout"] = analysis["layout"]
                if analysis["layout"] == "project-root":
                    draft["remoteLayout"] = "project-root"
                    if draft.get("gitTopology") == "dual":
                        draft["gitTopology"] = "single"
                elif analysis["layout"] in {"pure-code", "code-only"}:
                    draft["remoteLayout"] = "code-only"
                else:
                    draft["remoteLayout"] = "project-root"
                detection = _plan_detection(draft, analysis)
                warnings = _plan_warnings(draft, detection, analysis)
                if analysis["layout"] == "project-root" and draft.get("gitTopology") == "single":
                    warnings.append("远端仓库同时包含 code/ 与 workspace/，Git 拓扑为单仓")
                blockers = _plan_blockers(draft, detection, analysis)
                actions = _plan_actions(draft, detection, analysis)
        except InitCancelled as exc:
            if acquired is not None:
                _rmtree(acquired)
            _write_status(state, {
                "initId": init_id, "state": "cancelled", "stage": "cancelled",
                "attempt": int(previous_status.get("attempt") or 0), "cancelRequested": True,
                "error": str(exc), "updatedAt": _now(), "finishedAt": _now(),
            })
            raise ValueError("用户取消了初始化") from exc
        except (ValueError, OSError) as exc:
            if acquired is not None:
                _rmtree(acquired)
            _write_status(state, {
                "initId": init_id, "state": "failed", "stage": "acquiring-source",
                "attempt": int(previous_status.get("attempt") or 0), "cancelRequested": False,
                "error": str(exc), "updatedAt": _now(), "finishedAt": _now(),
            })
            raise
    if analysis is None:
        detection = _plan_detection(draft)
        warnings = _plan_warnings(draft, detection)
        blockers = _plan_blockers(draft, detection)
        actions = _plan_actions(draft, detection)
    pending = _pending_decisions(draft_input, draft)
    warnings = warnings + [
        f"「{item['label']}」未经你确认，暂用默认值 {item['value']}；如需变更请在方案里调整"
        for item in pending
    ]
    plan_core = {
        "schemaVersion": 1,
        "initId": init_id,
        "expectedRevision": revision,
        "draft": draft,
        "detected": detection,
        "actions": actions,
        "warnings": warnings,
        "blockingIssues": blockers,
        "pendingDecisions": pending,
        "analysis": analysis,
        "createdAt": _now(),
    }
    digest = _digest(plan_core)
    plan = {**plan_core, "planDigest": digest}
    _write_json(plan_path, plan)
    _write_status(state, {
        "initId": init_id, "state": "prepared", "stage": "validating-plan",
        "planDigest": digest, "expectedRevision": revision, "updatedAt": _now(),
        "error": "", "cancelRequested": False,
        "attempt": int(previous_status.get("attempt") or 0),
    })
    return {
        "initId": init_id, "planDigest": digest, "expectedRevision": revision,
        "attempt": int(previous_status.get("attempt") or 0),
        "plan": plan, "draft": draft, "detected": detection,
        "warnings": warnings, "blockingIssues": blockers,
        "mode": draft["mode"], "projectId": draft["projectId"], "state": "prepared",
    }


def _status_payload(state_dir: Path, init_id: str) -> dict:
    status_path = state_dir / "status.json"
    if not status_path.exists():
        raise ValueError(f"初始化 {init_id} 尚未准备")
    status = init_store.normalize_status(_read_json(status_path, "Initialization status"), init_id)
    interrupted = init_store.infer_interrupted(status)
    if interrupted:
        status["state"] = "interrupted"
        status["stage"] = status.get("stage") or "interrupted"
        status["updatedAt"] = _now()
        status["finishedAt"] = status["updatedAt"]
        status["error"] = status.get("error") or "初始化进程已停止响应（心跳超时），可对账后重做"
        status.setdefault("heartbeatAt", status["updatedAt"])
        try:
            _write_status(state_dir, status)
        except OSError:
            pass
    status["inferredState"] = "interrupted" if interrupted else status["state"]
    if status.get("state") in {"failed", "cancelled", "interrupted"}:
        try:
            status["recovery"] = _recovery_projection(state_dir, init_id, status)
        except (ValueError, OSError):
            pass
    result_path = state_dir / "result.json"
    if result_path.exists():
        status["result"] = _read_json(result_path, "Initialization result")
    plan_path = state_dir / "plan.json"
    if plan_path.exists():
        # 面板靠状态轮询拿计划；计划只在这里读，不参与执行判定。
        status["plan"] = _read_json(plan_path, "Initialization plan")
    return status


def get_project_init_status(workspace, payload):
    payload = _object(payload, "payload")
    init_id = _safe_init_id(payload.get("initId"))
    root, _, _, _ = _workspace_context(workspace)
    return _status_payload(_state_dir(root, init_id), init_id)


TERMINAL_STATES = {"completed", "failed", "cancelled", "interrupted"}


def _cancel_without_status(root: Path, init_id: str, state: Path, status_path: Path) -> dict:
    """Cancel a session whose plan was never frozen; always leave a readable cancelled status."""
    reached = _now()
    status = {
        "initId": init_id, "state": "cancelled", "stage": "cancelled",
        "schemaVersion": init_store.STATUS_SCHEMA_VERSION,
        "stages": list(init_store.PROGRESS_STAGES), "planDigest": "", "expectedRevision": "",
        "updatedAt": reached, "cancelledAt": reached, "startedAt": reached, "finishedAt": reached,
        "heartbeatAt": reached, "attempt": 0, "pid": os.getpid(), "owner": f"host:{os.getpid()}",
        "error": "用户在方案确认前取消了初始化，未创建或修改任何项目文件", "cancelRequested": True,
    }
    try:
        state.mkdir(parents=True, exist_ok=True)
        _write_json(status_path, status)
    except OSError:
        pass
    return status


def cancel_project_init(workspace, payload):
    """Cancel a running attempt, or force it to interrupted when its heartbeat is stale."""
    payload = _object(payload, "payload")
    init_id = _safe_init_id(payload.get("initId"))
    root, _, _, _ = _workspace_context(workspace)
    state = _state_dir(root, init_id)
    status_path = state / "status.json"
    if not status_path.is_file():
        return _cancel_without_status(root, init_id, state, status_path)

    status = init_store.normalize_status(_read_json(status_path, "Initialization status"), init_id)
    if status.get("state") in TERMINAL_STATES:
        return status

    if init_store.infer_interrupted(status):
        pid = int(status.get("pid") or 0)
        if pid > 0:
            _terminate_pid(pid)
        status["state"] = "interrupted"
        status["stage"] = "interrupted"
        status["finishedAt"] = _now()
        status["updatedAt"] = status["finishedAt"]
        status["error"] = "初始化进程已停止响应（心跳超时），已强制结束；残留产物请先对账"
        _write_status(state, status)
        return status

    status["cancelRequested"] = True
    status["updatedAt"] = _now()
    if status.get("state") == "prepared":
        status["state"] = "cancelled"
        status["stage"] = "cancelled"
        status["cancelledAt"] = status["updatedAt"]
        status["finishedAt"] = status["updatedAt"]
        status["error"] = "用户在执行前取消了初始化，未创建或修改任何项目文件"
    _write_status(state, status)
    return status


def _terminate_pid(pid: int) -> None:
    if os.name == "nt":
        subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"], capture_output=True, check=False)
    else:
        try:
            os.kill(pid, 9)
        except (ProcessLookupError, PermissionError):
            pass


def _record_attempt_index(state: Path, summary: dict) -> None:
    path = state / "attempts" / "index.json"
    entries: list[dict] = []
    if path.exists():
        value = _read_json(path, "attempt index")
        if isinstance(value.get("attempts"), list):
            entries = [item for item in value["attempts"] if isinstance(item, dict)]
    entries = [item for item in entries if item.get("attempt") != summary.get("attempt")]
    entries.append(summary)
    entries = entries[-init_store.ATTEMPT_LIMIT:]
    _write_json(path, {"attempts": entries})


def _begin_attempt(state: Path, init_id: str, plan: dict, status: dict) -> tuple[int, dict]:
    attempt = int(status.get("attempt") or 0) + 1
    paths = init_store.attempt_paths(state, attempt)
    paths["dir"].mkdir(parents=True, exist_ok=True)
    attempt_status = {
        **status, "attempt": attempt, "state": "running",
        "stage": "validating-plan", "startedAt": _now(), "finishedAt": "",
        "heartbeatAt": _now(), "updatedAt": _now(),
        "pid": os.getpid(), "owner": f"host:{os.getpid()}",
        "schemaVersion": init_store.STATUS_SCHEMA_VERSION,
        "stages": list(init_store.PROGRESS_STAGES),
        "initId": init_id,
    }
    _write_json(paths["plan"], plan)
    analysis = plan.get("analysis")
    if isinstance(analysis, dict):
        _write_json(paths["analysis"], analysis)
    _write_json(paths["status"], attempt_status)
    paths["log"].touch(exist_ok=True)
    _write_json(state / "status.json", attempt_status)
    _record_attempt_index(state, {
        "attempt": attempt, "state": "running", "stage": "validating-plan",
        "startedAt": attempt_status["startedAt"], "finishedAt": "", "error": "",
        "created": 0,
    })
    return attempt, attempt_status


def _finish_attempt(state: Path, attempt: int, status: dict, result: dict) -> None:
    paths = init_store.attempt_paths(state, attempt)
    paths["dir"].mkdir(parents=True, exist_ok=True)
    _write_json(paths["status"], status)
    _write_json(paths["result"], result)
    _write_json(state / "status.json", status)
    # 幂等重放读取根级 result.json；attempt 目录保留历史副本。
    _write_json(state / "result.json", result)
    _record_attempt_index(state, {
        "attempt": attempt, "state": result.get("state", status.get("state", "")),
        "stage": status.get("stage", ""),
        "startedAt": status.get("startedAt", ""),
        "finishedAt": result.get("finishedAt", ""),
        "error": (result.get("errors") or [""])[0],
        "created": len(result.get("createdFiles") or []),
    })


def _plan_digest(plan: dict) -> str:
    core = {key: value for key, value in plan.items() if key != "planDigest"}
    return _digest(core)


# 用户没作答、由系统按默认值补上的决定：必须在方案里标成「待定」，不能静默冻结（FB-20261031-005）。
MODE_TEXT = {
    "unified": "统一仓库项目",
    "existing": "接入已有项目",
    "remote-code-separate-docs": "远端代码 + 独立文档",
}
ACQUISITION_TEXT = {
    "empty": "创建空代码目录",
    "clone": "下载远端代码",
    "local-existing": "引用本地已有代码",
    "remote-only": "只登记远端仓库，不下载代码",
}
GIT_TEXT = {"init": "初始化独立仓库", "skip": "不初始化 Git", "preserve": "保持现有 Git 拓扑"}
REMOTE_LAYOUT_TEXT = {"project-root": "远端仓库根就是项目根", "code-only": "远端仓库只包含代码"}
DOCS_SOURCE_TEXT = {
    "create": "新建或补齐文档骨架",
    "local-existing": "复用本地已有文档目录",
    "clone": "克隆独立文档仓库",
    "preserve": "已有文档清单只登记",
}


def _pending_decisions(source: dict, draft: dict) -> list[dict]:
    """列出未由用户确认、由默认值补上的决定；跳过的题必须留下「待定」痕迹。"""
    pending: list[dict] = []

    def note(key: str, label: str, value: str, *, relevant: bool = True) -> None:
        if not relevant:
            return
        raw = source.get(key)
        if isinstance(raw, str) and raw.strip():
            return
        pending.append({"field": key, "label": label, "value": value})

    mode = draft["mode"]
    acquisition = draft["acquisition"]
    note("mode", "项目模式", MODE_TEXT.get(mode, mode))
    note("acquisition", "代码获取方式", ACQUISITION_TEXT.get(acquisition, acquisition), relevant=mode != "existing")
    note(
        "remoteLayout", "远端布局",
        REMOTE_LAYOUT_TEXT.get(draft.get("remoteLayout") or "code-only", draft.get("remoteLayout") or "code-only"),
        relevant=acquisition == "clone",
    )
    note(
        "docsSource", "文档来源",
        DOCS_SOURCE_TEXT.get(draft.get("docsSource") or "create", draft.get("docsSource") or "create"),
        relevant=mode != "existing" or source.get("docsRemoteUrl") is not None,
    )
    note(
        "docsRemoteUrl", "文档远端地址",
        draft.get("docsRemoteUrl") or "（未提供）",
        relevant=(draft.get("docsSource") or "create") == "clone",
    )
    note("projectGit", "项目 Git 策略", GIT_TEXT.get(draft["projectGit"], draft["projectGit"]), relevant=mode != "existing")
    note("workspaceGit", "文档 Git 策略", GIT_TEXT.get(draft["workspaceGit"], draft["workspaceGit"]), relevant=mode != "existing")
    note(
        "branch", "分支",
        draft["branch"] or "（默认分支）",
        relevant=acquisition in {"clone", "remote-only"} or draft["projectGit"] == "init" or draft["workspaceGit"] == "init",
    )
    note(
        "docsBranch", "文档分支",
        draft.get("docsBranch") or "（默认分支）",
        relevant=(draft.get("docsSource") or "create") == "clone",
    )
    return pending


def _cancel_requested(state_dir: Path | None) -> bool:
    if state_dir is None:
        return False
    try:
        return bool(_read_json(Path(state_dir) / "status.json", "status").get("cancelRequested"))
    except ValueError:
        return False


def _clone_code(url: str, branch: str, target: Path, *, label: str = "代码",
                state_dir: Path | None = None) -> None:
    """Clone without ever putting credentials on the command line; cancellable in flight."""
    target.parent.mkdir(parents=True, exist_ok=True)
    log_path = None
    if state_dir is not None:
        log_path = state_dir / f"clone-{label}.log"
    cancel_probe = (lambda: _cancel_requested(state_dir)) if state_dir is not None else (lambda: False)
    result = project_acquire.run_interruptible(
        ["git", "clone", "--branch", branch, "--single-branch", url, str(target)],
        cwd=target.parent, cancel_probe=cancel_probe, timeout=900, log_path=log_path,
    )
    if result.returncode != 0:
        detail = (result.stdout or "").strip().splitlines()
        message = detail[-1] if detail else f"git clone 失败（退出码 {result.returncode}）"
        raise ValueError(f"{label}获取失败：{message}")
    remote = _git(target, "remote", "get-url", "origin", timeout=30)
    if remote.returncode == 0 and remote.stdout.strip() != url:
        raise ValueError(f"克隆后的{label} origin 与计划中的远端不一致")


def _materialize_code(draft: dict, target: Path, *, label: str = "代码", state=None) -> None:
    """Move the prepared acquire tree instead of cloning again; fall back to clone if it vanished."""
    acquired_value = draft.get("acquiredPath")
    acquired = Path(acquired_value) if acquired_value else None
    if acquired is None or not acquired.is_dir():
        _clone_code(draft["remoteUrl"], draft["branch"], target, label=label, state_dir=state)
        return
    project_acquire.move_entries(acquired, target)


def _validate_clone_layout(target: Path, remote_layout: str) -> None:
    """Reject a clone whose real tree contradicts the frozen remote layout."""
    if remote_layout == "project-root":
        if not (target / "code").is_dir():
            raise ValueError("远端根下没有 code/，与 project-root 布局不符；请改用 remoteLayout=code-only")
        return
    if (target / "code").is_dir() or (target / "workspace").is_dir():
        raise ValueError("远端根下看起来是 code/ 与 workspace/ 的项目根布局；请改用 remoteLayout=project-root")


def _git_init(path: Path, branch: str) -> None:
    """按方案确认的分支初始化仓库，不沿用环境默认的 master（FB-20261031-015）。"""
    result = _git(path, "init", "-b", branch, timeout=60)
    if result.returncode != 0:
        # 老版本 Git 不支持 init -b：退化为 init + 改写 HEAD。
        result = _git(path, "init", timeout=60)
        if result.returncode != 0:
            detail = (result.stderr or result.stdout or "").strip()
            raise ValueError(f"git init 失败：{detail}")
        head = _git(path, "symbolic-ref", "HEAD", f"refs/heads/{branch}", timeout=30)
        if head.returncode != 0:
            detail = (head.stderr or head.stdout or "").strip()
            raise ValueError(f"git init 无法切换到方案确认的分支 {branch}：{detail}")
    current = _git(path, "rev-parse", "--abbrev-ref", "HEAD", timeout=30)
    actual = current.stdout.strip() if current.returncode == 0 else ""
    if actual and actual != branch:
        raise ValueError(f"git init 落在分支 {actual}，与方案确认的 {branch} 不一致")


def _mkdir_and_record(path: Path, base: Path, created_dirs: list[str]) -> None:
    """Create missing ancestors and remember every directory this run created."""
    missing: list[Path] = []
    current = path
    while not current.exists():
        missing.append(current)
        if current == current.parent:
            break
        current = current.parent
    path.mkdir(parents=True, exist_ok=True)
    for directory in reversed(missing):
        relative = _relative_to_root(base, directory)
        if relative not in created_dirs:
            created_dirs.append(relative)


def _merge_missing(
    staged: Path,
    target: Path,
    created: list[str],
    created_dirs: list[str],
    base: Path,
) -> None:
    """Copy only missing entries and remember directories created by this run."""
    _mkdir_and_record(target, base, created_dirs)
    for source in sorted(staged.rglob("*")):
        relative = source.relative_to(staged)
        if ".git" in relative.parts:
            continue
        destination = target / relative
        if source.is_dir():
            if not destination.exists():
                _mkdir_and_record(destination, base, created_dirs)
            continue
        if destination.exists():
            continue
        _mkdir_and_record(destination.parent, base, created_dirs)
        shutil.copy2(source, destination)
        created.append(_relative_to_root(base, destination))


def _created_relative(stage: Path, include_code: bool) -> list[str]:
    """列出本次真正新建的文件；克隆得到的代码与 Git 内部文件不算「新建」。"""
    result: list[str] = []
    for path in sorted(stage.rglob("*")):
        parts = path.relative_to(stage).parts
        if ".git" in parts:
            continue
        if parts and parts[0] == "code" and not include_code:
            continue
        if path.is_file():
            result.append("/".join(parts))
    return result


def _cleanup_created(root: Path, created: list[str], created_dirs: list[str]) -> None:
    """Remove files created by this run, then only the empty directories it made."""
    for relative in sorted(created, key=lambda item: item.count("/"), reverse=True):
        path = root / relative
        try:
            if path.is_file() or path.is_symlink():
                path.unlink()
        except OSError:
            continue
    for relative in sorted(created_dirs, key=lambda item: item.count("/"), reverse=True):
        path = root / relative
        try:
            if path.is_dir() and not any(path.iterdir()):
                path.rmdir()
        except OSError:
            continue


def _project_manifest_patch(manifest_path: Path, draft: dict) -> None:
    """Point the manifest at the real source without touching the rest of it."""
    manifest = yaml.safe_load(manifest_path.read_bytes())
    if not isinstance(manifest, dict):
        raise ValueError("项目清单格式错误")
    source = manifest.get("source")
    source = source if isinstance(source, dict) else {}
    source["repo"] = draft["sourceRepo"]
    remote_url = draft["remoteUrl"]
    if remote_url.startswith(("http://", "https://")):
        source["remote"] = {"url": remote_url, "branch": draft["branch"]}
    else:
        # ssh/file 远端不写进清单：工作台的变更影响分析只接受 http/https 地址。
        source.pop("remote", None)
    manifest["source"] = source
    write_yaml(manifest_path, manifest)


def _build_skeleton(
    state_dir: Path,
    draft: dict,
    warnings: list[str] | None = None,
    *,
    include_docs: bool = True,
    include_code: bool = False,
) -> Path:
    """Build only the missing project skeleton; never touches the target directory."""
    from workbench.project import init_project

    notes = warnings if warnings is not None else []
    skeleton = state_dir / "scratch" / "skeleton"
    if skeleton.exists():
        shutil.rmtree(skeleton)
    skeleton.mkdir(parents=True)
    if include_docs:
        assets = skeleton / "workspace"
        prefix = derive_prefix(draft["projectId"])
        init_project(None, assets, draft["projectId"], draft["name"], prefix, None, empty=True, project_root="..")
        _write_conventions(skeleton, assets, draft, notes)
    if include_code:
        code = skeleton / "code"
        code.mkdir(parents=True, exist_ok=True)
        (code / "README.md").write_text(
            f"# {draft['name']}\n\n在此放置项目源码与工程规则。\n", encoding="utf-8")
        architecture = _template_text("docs/engineering-architecture.md", {
            "PROJECT_NAME": draft["name"], "ASSETS_DIR": Path(draft["assetsDir"]).name,
            "TODAY": datetime.now(timezone.utc).date().isoformat(),
        })
        if architecture is None:
            notes.append("缺少工程架构模板 docs/engineering-architecture.md，未生成工程导航")
        else:
            docs_dir = code / "docs"
            docs_dir.mkdir(parents=True, exist_ok=True)
            (docs_dir / "architecture.md").write_text(architecture, encoding="utf-8")
    return skeleton


def _stage_publish(
    state_dir: Path,
    draft: dict,
    warnings: list[str] | None,
    created: list[str],
    created_dirs: list[str],
) -> tuple[Path, Path, bool]:
    """Build the whole new project in staging before publishing it."""
    notes = warnings if warnings is not None else []
    stage = state_dir / "scratch" / "stage"
    if stage.exists():
        _rmtree(stage)
    stage.mkdir(parents=True)
    docs_source = draft.get("docsSource") or "create"
    if draft["acquisition"] == "clone":
        remote_layout = draft.get("remoteLayout") or "code-only"
        target = stage if remote_layout == "project-root" else stage / "code"
        _materialize_code(draft, target, label="代码", state=state_dir)
        analysis_layout = draft.get("acquiredLayout")
        if analysis_layout == "workspace-only":
            (stage / "code").mkdir(parents=True, exist_ok=True)
        elif analysis_layout is None:
            _validate_clone_layout(target, remote_layout)
    if docs_source == "clone":
        _clone_code(draft["docsRemoteUrl"], draft.get("docsBranch") or draft["branch"], stage / "workspace", label="文档")
    skeleton = _build_skeleton(
        state_dir, draft, notes,
        include_docs=docs_source != "preserve",
        include_code=draft["acquisition"] == "empty",
    )
    manifest_existed = _assets_manifest(stage / "workspace") is not None
    _merge_missing(skeleton, stage, created, created_dirs, stage)
    return stage, stage / "workspace", manifest_existed


def _stage_merge(
    state_dir: Path,
    draft: dict,
    warnings: list[str] | None,
) -> tuple[Path, Path | None, Path | None]:
    """Build skeleton and clone stages for an existing project directory."""
    notes = warnings if warnings is not None else []
    project_root = Path(draft["projectRoot"])
    docs_source = draft.get("docsSource") or "create"
    skeleton = _build_skeleton(
        state_dir, draft, notes,
        include_docs=docs_source != "preserve",
        include_code=draft["acquisition"] == "empty" and not (project_root / "code").exists(),
    )
    code_stage: Path | None = None
    code_path = project_root / "code"
    if draft["acquisition"] == "clone" and (
        not code_path.exists() or (code_path.is_dir() and not any(code_path.iterdir()))
    ):
        code_stage = state_dir / "scratch" / "code"
        if code_stage.exists():
            _rmtree(code_stage)
        _clone_code(draft["remoteUrl"], draft["branch"], code_stage, label="代码", state_dir=state_dir)
        _validate_clone_layout(code_stage, "code-only")
    docs_stage: Path | None = None
    if docs_source == "clone":
        docs_stage = state_dir / "scratch" / "docs"
        if docs_stage.exists():
            _rmtree(docs_stage)
        _clone_code(draft["docsRemoteUrl"], draft.get("docsBranch") or draft["branch"], docs_stage, label="文档")
    return skeleton, code_stage, docs_stage


def _merge_skeleton_into_existing(
    skeleton: Path,
    project_root: Path,
    assets_dir: Path,
    created: list[str],
    created_dirs: list[str],
    warnings: list[str] | None = None,
) -> None:
    """Copy only missing skeleton files into an existing project; never overwrite."""
    notes = warnings if warnings is not None else []
    for name in ("README.md", "AGENTS.md"):
        source = skeleton / name
        destination = project_root / name
        if not source.is_file():
            continue
        if destination.exists():
            notes.append(f"已存在 {name}，未覆盖")
            continue
        shutil.copy2(source, destination)
        created.append(name)
    code = skeleton / "code"
    if code.is_dir():
        _merge_missing(code, project_root / "code", created, created_dirs, project_root)
    docs = skeleton / "workspace"
    if docs.is_dir():
        _merge_missing(docs, assets_dir, created, created_dirs, project_root)


def _move_stage_root(stage: Path, target: Path) -> None:
    """Move a staged clone into its final place; only an empty target may be replaced."""
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists():
        if target.is_dir() and not any(target.iterdir()):
            target.rmdir()
        else:
            raise ValueError(f"目标路径已存在内容，拒绝覆盖：{target}")
    os.rename(stage, target)


def _validate_staged_assets(staged_assets: Path, draft: dict) -> None:
    """Validate an existing or cloned manifest before publishing; identifiers must match."""
    from dev_workbench.projects import _preview

    manifest = _assets_manifest(staged_assets)
    if manifest is not None:
        data = yaml.safe_load(manifest.read_bytes())
        if not isinstance(data, dict):
            raise ValueError("项目清单格式错误")
        project = data.get("project") if isinstance(data.get("project"), dict) else {}
        existing_id = project.get("id")
        if existing_id and str(existing_id) != draft["projectId"]:
            raise ValueError(
                f"远端已有项目清单，标识「{existing_id}」与填写的「{draft['projectId']}」不一致；请改用清单标识"
            )
    _preview(staged_assets)


CONVENTIONS_DIR = "projects/_template"
PRODUCT_DOC_TEMPLATE = "docs/product-document.md"
PRODUCT_DOC_TEMPLATE_NAME = "产品文档模板.md"


def _package_templates() -> Path:
    """`packages/dev-workbench/templates`，按包内位置解析，不依赖当前工作目录。"""
    return Path(__file__).resolve().parents[2] / "templates"


def _template_text(relative: str, values: dict[str, str]) -> str | None:
    """读包内模板并替换占位；模板缺失返回 None，由调用方降级。"""
    path = _package_templates() / relative
    try:
        raw = path.read_text(encoding="utf-8-sig")
    except OSError:
        return None
    for key, value in values.items():
        raw = raw.replace("{{" + key + "}}", value)
    return raw


_FRONT_MATTER_UPDATED_RE = re.compile(r"^updated:s*.*$", re.MULTILINE)


def _stamp_front_matter(text: str) -> str:
    """front matter 的 updated 一律写生成当天，模板里写死的日期不再生效（FB-20261031-039）。"""
    today = datetime.now(timezone.utc).date().isoformat()
    if not text.startswith("---"):
        return text
    head, separator, rest = text.partition("\n---")
    if not separator:
        return text
    return _FRONT_MATTER_UPDATED_RE.sub(f"updated: {today}", head, count=1) + separator + rest


def _write_conventions(stage: Path, assets: Path, draft: dict, warnings: list[str]) -> None:
    """写项目约定三件套：README.md、AGENTS.md、资产目录下的产品文档模板。"""
    # {{TODAY}} 用生成当天日期，模板里的 updated 不再写死未来日期（FB-20261031 模板 front matter 硬编码）。
    values = {"PROJECT_NAME": draft["name"], "PROJECT_ID": draft["projectId"], "ASSETS_DIR": assets.name, "TODAY": datetime.now(timezone.utc).date().isoformat()}
    fallbacks = {
        "README.md": f"# {draft['name']}\n\n项目根目录。源码在 `code/`，工作台资产在 `workspace/`。\n",
        "AGENTS.md": (
            f"# {draft['name']} · 项目规则\n\n"
            "- `code/`：源码与工程规则。\n"
            "- `workspace/`：需求、方案、用例与测试资产。\n"
            "- 需求写入 `workspace/docs/功能模块/requirements.yaml`，新增条目一律 `status: draft`。\n"
            "- 不自动提交或推送；评审结论只能由人给出。\n"),
    }
    for name in ("README.md", "AGENTS.md"):
        text = _template_text(f"{CONVENTIONS_DIR}/{name}", values)
        if text is None:
            text = fallbacks[name]
            warnings.append(f"缺少项目约定模板 {CONVENTIONS_DIR}/{name}，已退化为最小正文")
        (stage / name).write_text(_stamp_front_matter(text), encoding="utf-8")

    source = _package_templates() / PRODUCT_DOC_TEMPLATE
    destination = assets / "docs" / PRODUCT_DOC_TEMPLATE_NAME
    if not source.is_file():
        warnings.append(f"缺少产品文档模板 {PRODUCT_DOC_TEMPLATE}，未生成 {PRODUCT_DOC_TEMPLATE_NAME}")
        return
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source, destination)


def execute_project_init(workspace, payload):
    """Serialize and execute one frozen initialization plan for the workspace."""
    payload = _object(payload, "payload")
    root, _, _, _ = _workspace_context(workspace)
    with execution_lock(root):
        return _execute_project_init_locked(workspace, payload)


def _execute_project_init_locked(workspace, payload):
    """Perform the frozen plan. Every write happens here, after the user's confirmation."""
    _reject_credentials(payload)
    from dev_workbench import projects
    from dev_workbench.projects import _preview

    init_id = _safe_init_id(payload.get("initId"))
    plan_digest = _safe_revision(payload.get("planDigest"), "planDigest")
    expected_revision = _safe_revision(payload.get("expectedRevision"))
    idempotency_key = _safe_idempotency_key(payload.get("idempotencyKey"))

    root, manifest_path, data, revision = _workspace_context(workspace)
    state = _state_dir(root, init_id, create=True)
    result_path = state / "result.json"
    if result_path.exists():
        previous = _read_json(result_path, "Initialization result")
        if previous.get("idempotencyKey") == idempotency_key:
            return previous
        raise ValueError("该初始化已经用另一个幂等键执行过；请重新准备计划")

    plan = _read_json(state / "plan.json", "Initialization plan")
    if plan.get("planDigest") != plan_digest or _plan_digest(plan) != plan_digest:
        raise ValueError("初始化计划摘要不匹配；请重新准备计划")
    if plan.get("expectedRevision") != expected_revision:
        raise ValueError("初始化计划的工作区版本不匹配；请重新准备计划")
    if revision != expected_revision:
        raise ValueError("工作区版本已变化，请刷新后重新准备初始化计划")
    if plan.get("blockingIssues"):
        raise ValueError("初始化计划仍有阻塞项：" + "；".join(plan["blockingIssues"]))

    draft = _revalidate_execution_draft(root, plan["draft"])
    strategy = draft.get("publishStrategy") or _publish_strategy_for(
        draft["mode"], draft["acquisition"], bool(draft["existingManifest"]),
        Path(draft["projectRoot"]), Path(draft["assetsDir"]), draft.get("docsSource") or "create",
    )
    status_path = state / "status.json"
    status = init_store.normalize_status(_read_json(status_path, "Initialization status"), init_id)
    if status.get("state") == "running" and init_store.infer_interrupted(status):
        status["state"] = "interrupted"
        status["stage"] = "interrupted"
        status["finishedAt"] = _now()
        status["updatedAt"] = status["finishedAt"]
        status["error"] = "初始化进程已停止响应（心跳超时），请先对账后重做"
        _write_status(state, status)
    if status.get("state") in {"running", "completed"}:
        raise ValueError(f"初始化 {init_id} 已经处于 {status.get('state')} 状态")
    attempt, status = _begin_attempt(state, init_id, plan, status)
    beat = Heartbeat(state).start()

    created: list[str] = []
    created_dirs: list[str] = []
    created_roots: list[Path] = []
    created_git_repos: list[Path] = []
    scratch = state / "scratch"
    published_root = Path(draft["projectRoot"])
    assets_dir = Path(draft["assetsDir"])
    stage: Path | None = None
    staged_assets: Path | None = None
    completed_revision = expected_revision
    source_status = ""
    docs_status = ""
    validations: list[dict] = []
    # 初始化只做工程事务：需求台账保持空骨架，也不替用户做首次提交（FB-20261031-002/003）。
    not_executed: list[str] = [
        "未登记业务需求：需求台账保持空骨架，业务需求请进入项目后按需登记（不需要可跳过）",
        "未执行首次提交：初始化不创建 Git 提交，需要时请确认后自行提交",
        "未创建远端、未推送：初始化只登记已有远端或本地 Git，远端写操作需后续单独确认",
    ]
    warnings: list[str] = list(plan.get("warnings") or [])
    published_new = False
    manifest_restored = True
    registration_committed = False

    def advance(stage_name: str) -> None:
        # 取消请求由 cancel_project_init 单独写入；这里必须合并回读，不能覆盖它。
        current = _read_json(status_path, "Initialization status")
        status["state"] = "running"
        status["stage"] = stage_name
        status["updatedAt"] = _now()
        status["heartbeatAt"] = status["updatedAt"]
        if current.get("cancelRequested"):
            status["cancelRequested"] = True
        _write_status(state, status)
        if status.get("cancelRequested"):
            raise InitCancelled("用户取消了初始化")

    def result_payload(state_name: str, errors: list[str], registered: bool) -> dict:
        return {
            "initId": init_id,
            "attempt": attempt,
            "published": published_new,
            "state": state_name,
            "projectId": draft["projectId"],
            "projectName": draft["name"],
            "projectRoot": str(published_root),
            "assetsDir": str(assets_dir),
            "createdFiles": list(created),
            "sourceStatus": source_status,
            "docsStatus": docs_status,
            "gitStatus": {"project": _git_state(published_root), "assets": _git_state(assets_dir)},
            "requirementId": "",
            "requirementPath": "",
            "validations": list(validations),
            "notExecuted": list(not_executed),
            "warnings": list(warnings),
            "errors": list(errors),
            "registered": registered,
            "idempotencyKey": idempotency_key,
            "revision": completed_revision,
            "finishedAt": _now(),
        }

    def rollback() -> None:
        acquired_value = draft.get("acquiredPath")
        _rollback(
            scratch, published_root, created, created_dirs, published_new,
            created_git_repos, created_roots, remove_published=manifest_restored,
            acquired=Path(acquired_value) if acquired_value else None,
        )

    def finalize_registration() -> dict:
        """Register and persist completion under one manifest lock.

        If either completion file cannot be written, restore the exact original
        manifest before removing files from this run. This prevents a project
        from remaining registered after its directory has rolled back.
        """
        nonlocal completed_revision, manifest_restored, registration_committed
        with projects._locked(workspace, expected_revision) as (path, workspace_data):
            manifest_before = path.read_bytes()
            preview = _preview(assets_dir, path.parent)
            projects._add(path, workspace_data, preview, expected_revision)
            completed_revision = projects.workspace_revision(manifest_path)
            validations.append({"name": "登记", "ok": True, "detail": f"项目 {draft['projectId']} 已登记"})
            try:
                if scratch.exists():
                    _rmtree(scratch)
                status["state"] = "completed"
                status["stage"] = "completed"
                status["updatedAt"] = _now()
                status["finishedAt"] = status["updatedAt"]
                result = result_payload("completed", [], True)
                _finish_attempt(state, attempt, status, result)
                registration_committed = True
                return result
            except BaseException as exc:
                try:
                    _restore_manifest_bytes(path, manifest_before)
                    completed_revision = projects.workspace_revision(path)
                except BaseException as restore_exc:
                    manifest_restored = False
                    raise ValueError(
                        f"项目已登记但完成状态写入失败，且工作区清单回滚失败；请按人工恢复步骤处理：{restore_exc}"
                    ) from exc
                rollback()
                raise

    try:
        advance("validating-plan")
        projects._available(manifest_path, data, draft["projectId"], assets_dir)
        validations.append({"name": "计划校验", "ok": True, "detail": "路径、版本与阻塞项检查通过"})

        if strategy == "register-only":
            # 已有清单：全程只读，只做预览与登记。
            advance("validating")
            _preview(assets_dir, root)
            validations.append({"name": "项目清单校验", "ok": True, "detail": "已有项目清单可被工作台读取"})
            not_executed.append("已有清单项目未改写任何文件")
            not_executed.append("未生成需求草稿：已有项目的需求台账由用户维护")
            advance("registering")
            return finalize_registration()

        advance("preparing-staging")
        if scratch.exists():
            _rmtree(scratch)
        scratch.mkdir(parents=True)
        validations.append({"name": "暂存目录", "ok": True, "detail": str(scratch)})

        advance("acquiring-code")
        if strategy == "publish":
            stage, staged_assets, manifest_existed = _stage_publish(
                state, draft, warnings, created, created_dirs,
            )
            docs_source = draft.get("docsSource") or "create"
            if draft["acquisition"] == "clone":
                source_status = (
                    f"已克隆项目仓库 {draft['remoteUrl']}（{draft['branch']}）"
                    if (draft.get("remoteLayout") or "code-only") == "project-root"
                    else f"已克隆代码仓库 {draft['remoteUrl']}（{draft['branch']}）"
                )
            elif draft["acquisition"] == "empty":
                source_status = "代码目录为空，等待工程师放入源码"
            elif draft["acquisition"] == "local-existing":
                source_status = f"引用本地已有代码：{draft['localCodePath']}"
                not_executed.append("本地已有代码未被复制或移动，保持原样")
            else:
                source_status = f"仅登记远端：{draft['remoteUrl']}（{draft['branch']}）"
                not_executed.append("remote-only 模式不创建本地代码副本，本地白盒预检不可用")
            if docs_source == "clone":
                docs_status = f"已克隆文档仓库 {draft['docsRemoteUrl']}（{draft.get('docsBranch') or draft['branch']}）"
            elif docs_source == "preserve":
                docs_status = "已有项目清单，只登记、不改写"
            elif docs_source == "local-existing":
                docs_status = f"复用本地已有文档目录：{assets_dir}"
            else:
                docs_status = "新建或补齐文档骨架"

            advance("creating-workspace")
            if not manifest_existed:
                _project_manifest_patch(staged_assets / MANIFEST_NAME, draft)
            validations.append({"name": "工作区骨架", "ok": True, "detail": str(staged_assets)})

            advance("handling-git")
            if manifest_existed:
                not_executed.append("远端已有项目清单，清单原样保留，未改写")
            if draft["projectGit"] == "init" and not (stage / ".git").exists():
                _git_init(stage, draft["branch"])
            if draft["workspaceGit"] == "init" and not (staged_assets / ".git").exists():
                _git_init(staged_assets, draft["branch"])
            if draft["projectGit"] != "init" and draft["workspaceGit"] != "init":
                not_executed.append("未初始化 Git 仓库")
            if docs_source == "clone":
                not_executed.append("克隆的文档仓库保留原 origin，未 add、未改 remote、未 push")

            advance("validating")
            try:
                _validate_staged_assets(staged_assets, draft)
                validations.append({"name": "项目清单校验", "ok": True, "detail": "暂存项目可被工作台读取"})
            except Exception as exc:
                raise ValueError(f"暂存项目校验失败：{exc}") from exc

            advance("publishing")
            target_existed = published_root.exists()
            if target_existed and (not published_root.is_dir() or _project_root_has_user_content(published_root)):
                raise ValueError(f"目标目录非空，拒绝覆盖：{published_root}")
            published_root.parent.mkdir(parents=True, exist_ok=True)
            if target_existed:
                published_root.rmdir()
            try:
                os.rename(stage, published_root)
            except BaseException:
                if target_existed:
                    published_root.mkdir(parents=True, exist_ok=True)
                raise
            stage = None
            published_new = True
            if not _restore_project_permissions(published_root):
                warnings.append(f"目录权限修复失败：{published_root}；Agent 会话可能无法写入该目录")
            validations.append({"name": "发布", "ok": True, "detail": str(published_root)})
        else:
            skeleton, code_stage, docs_stage = _stage_merge(state, draft, warnings)
            docs_source = draft.get("docsSource") or "create"

            advance("creating-workspace")
            if code_stage is not None:
                _move_stage_root(code_stage, published_root / "code")
                created_roots.append(published_root / "code")
                source_status = f"已克隆代码仓库 {draft['remoteUrl']}（{draft['branch']}）"
            elif draft["acquisition"] == "clone":
                source_status = "代码目录已存在，未执行克隆"
            elif draft["acquisition"] == "empty":
                source_status = "代码目录为空，等待工程师放入源码"
            elif draft["acquisition"] == "local-existing":
                source_status = f"引用本地已有代码：{draft['localCodePath']}"
                not_executed.append("本地已有代码未被复制或移动，保持原样")
            else:
                source_status = f"仅登记远端：{draft['remoteUrl']}（{draft['branch']}）"
                not_executed.append("remote-only 模式不创建本地代码副本，本地白盒预检不可用")

            if docs_stage is not None:
                _move_stage_root(docs_stage, assets_dir)
                created_roots.append(assets_dir)
                docs_status = f"已克隆文档仓库 {draft['docsRemoteUrl']}（{draft.get('docsBranch') or draft['branch']}）"
            elif docs_source == "preserve":
                docs_status = "已有项目清单，只登记、不改写"
                not_executed.append("已有文档目录未改写任何文件")
            elif docs_source == "local-existing":
                docs_status = f"复用本地已有文档目录：{assets_dir}"
            else:
                docs_status = "新建或补齐文档骨架"

            manifest_after_moves = _assets_manifest(assets_dir) is not None
            _merge_skeleton_into_existing(skeleton, published_root, assets_dir, created, created_dirs, warnings)
            if not manifest_after_moves:
                _project_manifest_patch(assets_dir / MANIFEST_NAME, draft)
            validations.append({"name": "工作区骨架", "ok": True, "detail": f"只补齐缺失文件：{assets_dir}"})

            advance("handling-git")
            if draft["workspaceGit"] == "init" and not (assets_dir / ".git").exists():
                _mkdir_and_record(assets_dir, published_root, created_dirs)
                # Remember the repository before running git so a partial init is
                # removed even when Git fails after creating .git.
                created_git_repos.append(assets_dir / ".git")
                _git_init(assets_dir, draft["branch"])
            else:
                not_executed.append("未改动已有项目与文档目录的 Git 拓扑")
            if docs_source == "clone":
                not_executed.append("克隆的文档仓库保留原 origin，未 add、未改 remote、未 push")

            advance("validating")
            try:
                _validate_staged_assets(assets_dir, draft)
                validations.append({"name": "项目清单校验", "ok": True, "detail": "已有项目可被工作台读取"})
            except Exception as exc:
                raise ValueError(f"项目校验失败：{exc}") from exc

            advance("publishing")
            # 补齐已有项目：目录由用户预先创建，只修根目录本身，不递归改动既有子文件权限。
            if not _restore_project_permissions(published_root, recursive=False):
                warnings.append(f"目录权限修复失败：{published_root}；Agent 会话可能无法写入该目录")
            validations.append({"name": "发布", "ok": True, "detail": f"只补齐缺失文件：{published_root}"})

        advance("registering")
        return finalize_registration()
    except InitCancelled as exc:
        if not registration_committed:
            rollback()
        status["state"] = "cancelled"
        status["stage"] = "cancelled"
        status["error"] = str(exc)
        status["updatedAt"] = _now()
        status["finishedAt"] = status["updatedAt"]
        result = result_payload("cancelled", [str(exc)], False)
        try:
            _finish_attempt(state, attempt, status, result)
        except OSError:
            pass
        return result
    except Exception as exc:
        if not registration_committed:
            rollback()
        status["state"] = "failed"
        status["stage"] = status.get("stage") or "validating-plan"
        status["error"] = str(exc)
        status["updatedAt"] = _now()
        status["finishedAt"] = status["updatedAt"]
        result = result_payload("failed", [str(exc)], False)
        try:
            _finish_attempt(state, attempt, status, result)
        except OSError:
            pass
        raise ValueError(str(exc)) from exc
    finally:
        beat.stop()

def _rollback(
    scratch: Path,
    published_root: Path,
    created: list[str],
    created_dirs: list[str],
    published_new: bool,
    created_git_repos: list[Path] | None = None,
    created_roots: list[Path] | None = None,
    *,
    remove_published: bool = True,
    acquired: Path | None = None,
) -> None:
    """Remove only what this run produced; user content is never touched."""
    if remove_published:
        for repository in reversed(created_git_repos or []):
            if repository.exists():
                _rmtree(repository)
        for root in reversed(created_roots or []):
            if root.exists():
                _rmtree(root)
        if published_new and published_root.exists():
            _rmtree(published_root)
        elif created or created_dirs:
            _cleanup_created(published_root, created, created_dirs)
    if scratch.exists():
        _rmtree(scratch)
    if acquired is not None and acquired.exists():
        _rmtree(acquired)


