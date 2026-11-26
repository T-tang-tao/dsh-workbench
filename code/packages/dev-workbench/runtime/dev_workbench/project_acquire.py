"""Interruptible acquisition primitives: clone a repository and inspect the real tree."""
from __future__ import annotations

import os
from pathlib import Path
import shutil
import signal
import stat
import subprocess
import tempfile
import time

POLL_SECONDS = 0.2
SKIP_SCAN = {".git", "node_modules", ".venv", "venv", "__pycache__", "dist", "build"}


def _remove_tree(path: Path) -> None:
    if not path.exists():
        return

    def clear_readonly(function, target, _error) -> None:
        try:
            os.chmod(target, stat.S_IWRITE)
            function(target)
        except OSError:
            pass

    shutil.rmtree(path, onexc=clear_readonly)


def _terminate_tree(process: subprocess.Popen) -> None:
    if process.poll() is not None:
        return
    if os.name == "nt":
        subprocess.run(
            ["taskkill", "/PID", str(process.pid), "/T", "/F"],
            capture_output=True, check=False,
        )
    else:
        try:
            os.killpg(os.getpgid(process.pid), signal.SIGKILL)
        except (ProcessLookupError, PermissionError):
            process.kill()
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        process.kill()


def run_interruptible(
    command: list[str], *, cwd: Path, cancel_probe, timeout: float = 900,
    log_path: Path | None = None,
) -> subprocess.CompletedProcess:
    """Run a command, polling cancel_probe every 200ms and killing the whole tree."""
    from dev_workbench.project_init import InitCancelled

    log_stream = None
    if log_path is not None:
        Path(log_path).parent.mkdir(parents=True, exist_ok=True)
        log_stream = open(log_path, "a", encoding="utf-8")
    else:
        log_stream = tempfile.TemporaryFile(mode="w+", encoding="utf-8")
    started = time.monotonic()
    environment = os.environ.copy()
    for key in ("GIT_ASKPASS", "SSH_ASKPASS", "GIT_HTTP_EXTRA_HEADER", "GIT_CONFIG_PARAMETERS"):
        environment.pop(key, None)
    environment["GIT_TERMINAL_PROMPT"] = "0"
    environment["GCM_INTERACTIVE"] = "Never"
    process = subprocess.Popen(
        command, cwd=str(cwd), stdout=log_stream, stderr=subprocess.STDOUT,
        text=True, start_new_session=(os.name != "nt"), env=environment,
    )
    try:
        while True:
            if cancel_probe():
                _terminate_tree(process)
                raise InitCancelled("用户取消了初始化")
            code = process.poll()
            if code is not None:
                break
            if time.monotonic() - started > timeout:
                _terminate_tree(process)
                raise ValueError(f"命令执行超过 {int(timeout)} 秒被终止：{' '.join(command[:3])}")
            time.sleep(POLL_SECONDS)
    finally:
        log_stream.flush()
        if log_path is None:
            log_stream.seek(0)
            output = log_stream.read()
            log_stream.close()
        else:
            log_stream.close()
            output = Path(log_path).read_text(encoding="utf-8", errors="replace")
    return subprocess.CompletedProcess(command, process.returncode, output, "")


def acquire_repository(project_root: Path, init_id: str, url: str, branch: str,
                       *, state_dir: Path, cancel_probe) -> Path:
    """Clone into <projectRoot>/.dev-workbench-acquire-<initId> so publish is a same-disk rename."""
    target = project_root / f".dev-workbench-acquire-{init_id}"
    if target.exists():
        _remove_tree(target)
    target.parent.mkdir(parents=True, exist_ok=True)
    result = run_interruptible(
        ["git", "clone", "--branch", branch, "--single-branch", url, str(target)],
        cwd=target.parent, cancel_probe=cancel_probe, timeout=900,
        log_path=state_dir / "clone.log",
    )
    if result.returncode != 0:
        _remove_tree(target)
        raise ValueError(f"克隆仓库失败：{(result.stdout or '').strip()[-400:]}")
    return target


def analyze_acquired(root: Path) -> dict:
    """Read-only scan of the cloned tree; layout decides where entries land at execute time."""
    entries = sorted(path.name for path in root.iterdir())
    has_code = (root / "code").is_dir()
    has_workspace = (root / "workspace").is_dir()
    has_manifest = (root / "TEST_PROJECT.yaml").is_file()
    files = 0
    total = 0
    for path in root.rglob("*"):
        try:
            relative = path.relative_to(root)
        except ValueError:
            continue
        if any(part in SKIP_SCAN for part in relative.parts):
            continue
        if path.is_file():
            files += 1
            try:
                total += path.stat().st_size
            except OSError:
                pass
    if has_manifest:
        layout = "initialized"
    elif has_code and has_workspace:
        layout = "project-root"
    elif has_code:
        layout = "code-only"
    elif has_workspace:
        layout = "workspace-only"
    else:
        layout = "pure-code"
    attributes = root / ".gitattributes"
    return {
        "root": str(root), "layout": layout, "entries": entries,
        "fileCount": files, "totalBytes": total,
        "hasCode": has_code, "hasWorkspace": has_workspace,
        "hasManifest": has_manifest, "hasGit": (root / ".git").is_dir(),
        "hasSubmodules": (root / ".gitmodules").is_file(),
        "hasLfs": attributes.is_file()
        and "filter=lfs" in attributes.read_text(encoding="utf-8", errors="replace"),
        "empty": not entries,
    }


def move_entries(source: Path, target: Path) -> list[str]:
    """Move each top-level entry; refuse to overwrite anything already there."""
    if target.exists() and any(target.iterdir()):
        raise ValueError(f"目标目录非空，拒绝合并克隆内容：{target}")
    target.mkdir(parents=True, exist_ok=True)
    moved: list[str] = []
    for entry in sorted(source.iterdir(), key=lambda item: item.name):
        destination = target / entry.name
        if destination.exists():
            raise ValueError(f"目标目录已存在同名文件，拒绝覆盖：{destination}")
        shutil.move(str(entry), str(destination))
        moved.append(entry.name)
    try:
        source.rmdir()
    except OSError:
        pass
    return moved
