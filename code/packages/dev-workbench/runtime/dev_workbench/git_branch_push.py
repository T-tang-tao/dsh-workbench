"""把资产仓库当前分支推送到 origin（不建 PR、不合并、不 force）。

只允许人工从协作基线卡确认后调用；Git 推送本身仍是远端写操作，不做自动重试。
"""
from __future__ import annotations

import os
import subprocess
from pathlib import Path
from typing import Any

from dev_workbench.collaboration import _clean, _repo_root

TIMEOUT_SECONDS = 120
DEFAULT_BASELINE = "master"


def _git(root: Path, arguments: list[str], environment: dict[str, str]) -> tuple[int, str, str]:
    try:
        result = subprocess.run(
            ["git", "-C", str(root), *arguments],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=TIMEOUT_SECONDS,
            env=environment,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:  # noqa: BLE001
        return 1, "", str(exc)
    return result.returncode, result.stdout.strip(), result.stderr.strip()


def _first_line(value: str) -> str:
    lines = [line for line in value.splitlines() if line.strip()]
    return lines[0] if lines else ""


def push_current_branch(context: Any, payload: dict[str, Any] | None = None) -> dict[str, Any]:
    project = Path(getattr(context, "project_dir")).resolve()
    root, error = _repo_root(project)
    if root is None:
        return {"ok": False, "errorCode": "NOT_GIT_REPOSITORY", "errorMessage": error}
    manifest = getattr(context, "manifest", None) or {}
    config = manifest.get("collaboration") if isinstance(manifest, dict) else {}
    baseline = str((config or {}).get("baseline_branch") or DEFAULT_BASELINE).strip() or DEFAULT_BASELINE
    environment = os.environ.copy()
    environment.update({"GIT_TERMINAL_PROMPT": "0", "GCM_INTERACTIVE": "Never"})
    code, branch, stderr = _git(root, ["rev-parse", "--abbrev-ref", "HEAD"], environment)
    if code != 0 or not branch:
        return {"ok": False, "errorCode": "BRANCH_UNKNOWN", "errorMessage": f"无法读取当前分支：{_clean(_first_line(stderr))}"}
    branch = branch.strip()
    if branch == "HEAD":
        return {"ok": False, "errorCode": "DETACHED_HEAD", "errorMessage": "当前是分离 HEAD，先切到工作分支再推送"}
    if branch == baseline:
        return {"ok": False, "errorCode": "BASELINE_BRANCH", "errorMessage": f"当前在基线分支 {baseline}，不能直接推送"}
    code, remote, stderr = _git(root, ["config", "--get", "remote.origin.url"], environment)
    if code != 0 or not remote:
        return {"ok": False, "errorCode": "REMOTE_MISSING", "errorMessage": "没有配置 origin 远端"}
    code, output, stderr = _git(root, ["push", "-u", "origin", branch], environment)
    if code != 0:
        return {"ok": False, "errorCode": "GIT_PUSH_FAILED", "errorMessage": f"推送失败：{_clean(_first_line(stderr) or _first_line(output))}"}
    return {"ok": True, "branch": branch, "remote": _clean(remote, 500), "output": _clean(output or stderr, 1000)}
