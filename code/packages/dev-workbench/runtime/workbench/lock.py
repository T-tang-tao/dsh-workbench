"""项目级写锁：跨进程排他（Windows msvcrt / POSIX fcntl），进程内可重入。

从 ``writes.py`` 抽出，行为与搬迁前完全一致；``writes`` 门面继续再导出
:func:`write_lock` 与 ``LOCK_*`` 常量，供 feedback / proposals / defects 复用同一把锁。
"""
from __future__ import annotations

import os
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from .io import WriteError

LOCK_TIMEOUT_SECONDS = 2.0
LOCK_POLL_SECONDS = 0.02

LOCK_FILE_NAME = "write.lock"

_LOCK_STATE = threading.local()

def _project_for(path: Path) -> Path | None:
    current = Path(path).resolve()
    for parent in (current.parent, *current.parents):
        if (parent / "TEST_PROJECT.yaml").exists():
            return parent
    return None

def _acquire(stream: Any, project: Path) -> None:
    deadline = time.monotonic() + LOCK_TIMEOUT_SECONDS
    while True:
        try:
            if os.name == "nt":
                import msvcrt

                stream.seek(0)
                msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            return
        except OSError:
            if time.monotonic() >= deadline:
                raise WriteError(
                    "LOCKED",
                    f"项目 {project.name} 的写锁被占用，请稍后重试",
                    {"path": str(project / ".index" / LOCK_FILE_NAME)},
                ) from None
            time.sleep(LOCK_POLL_SECONDS)

def _release(stream: Any) -> None:
    try:
        if os.name == "nt":
            import msvcrt

            stream.seek(0)
            msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl

            fcntl.flock(stream.fileno(), fcntl.LOCK_UN)
    except OSError:
        pass


@contextmanager
def write_lock(project: Path | str):
    """项目级写锁；同一线程内可重入（嵌套调用共享同一把锁）。"""

    project_path = Path(project).resolve()
    depth = int(getattr(_LOCK_STATE, "depth", 0) or 0)
    if depth and getattr(_LOCK_STATE, "project", None) == project_path:
        _LOCK_STATE.depth = depth + 1
        try:
            yield project_path
        finally:
            _LOCK_STATE.depth = depth
        return
    directory = project_path / ".index"
    directory.mkdir(parents=True, exist_ok=True)
    lock_file = directory / LOCK_FILE_NAME
    with lock_file.open("a+b") as stream:
        # Windows locks byte ranges even beyond EOF. Only the holder may
        # initialize the sentinel; writing before locking can race a peer
        # holding byte zero and fail with an uncaught PermissionError.
        _acquire(stream, project_path)
        try:
            if os.fstat(stream.fileno()).st_size == 0:
                stream.write(b"0")
                stream.flush()
            _LOCK_STATE.depth = 1
            _LOCK_STATE.project = project_path
            try:
                yield project_path
            finally:
                _LOCK_STATE.depth = 0
                _LOCK_STATE.project = None
        finally:
            _release(stream)
