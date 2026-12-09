"""把单篇产品文档提交到当前 Git 分支（不推送、不建 PR）。

人工在页面上确认提交信息后调用；只 `git add` 指定文档并 `git commit -- <path>`，
不触碰其它暂存内容，也不执行 push/merge/rebase。
"""
from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Any

from security.paths import ensure_within

TIMEOUT_SECONDS = 30


def _text(value: Any) -> str:
    return "" if value is None else str(value).strip()


def _git(root: Path, arguments: list[str]) -> tuple[int, str, str]:
    try:
        result = subprocess.run(
            ["git", "-C", str(root), *arguments],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=TIMEOUT_SECONDS,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:  # noqa: BLE001
        return 1, "", str(exc)
    return result.returncode, result.stdout.strip(), result.stderr.strip()


def _first_line(value: str) -> str:
    lines = [line for line in value.splitlines() if line.strip()]
    return lines[0] if lines else ""


def commit_product_document(context: Any, payload: dict[str, Any]) -> dict[str, Any]:
    project = Path(getattr(context, "project_dir")).resolve()
    relative = _text(payload.get("docPath")).replace("\\", "/")
    message = _text(payload.get("message"))
    if not relative:
        return {"ok": False, "errorCode": "DOC_PATH_REQUIRED", "errorMessage": "缺少产品文档路径"}
    if not message:
        return {"ok": False, "errorCode": "MESSAGE_REQUIRED", "errorMessage": "提交信息不能为空"}
    try:
        path = ensure_within(project / relative, project, label="产品文档")
    except ValueError:
        return {"ok": False, "errorCode": "DOC_PATH_ESCAPE", "errorMessage": "产品文档路径越界"}
    if not path.is_file():
        return {"ok": False, "errorCode": "DOC_NOT_FOUND", "errorMessage": "产品文档不存在"}
    code, stdout, stderr = _git(project, ["rev-parse", "--show-toplevel"])
    if code != 0 or not stdout:
        return {"ok": False, "errorCode": "NOT_GIT_REPOSITORY", "errorMessage": f"项目不是 Git 仓库：{_first_line(stderr)}"}
    root = Path(stdout).resolve()
    try:
        git_relative = path.relative_to(root).as_posix()
    except ValueError:
        return {"ok": False, "errorCode": "DOC_OUTSIDE_REPOSITORY", "errorMessage": "产品文档不在 Git 仓库内"}
    code, stdout, stderr = _git(root, ["rev-parse", "--abbrev-ref", "HEAD"])
    if code != 0:
        return {"ok": False, "errorCode": "BRANCH_UNKNOWN", "errorMessage": f"无法读取当前分支：{_first_line(stderr)}"}
    branch = stdout.strip()
    if not branch or branch == "HEAD":
        return {"ok": False, "errorCode": "DETACHED_HEAD", "errorMessage": "当前是分离 HEAD，先切到一个工作分支再提交"}
    code, _, stderr = _git(root, ["add", "--", git_relative])
    if code != 0:
        return {"ok": False, "errorCode": "GIT_ADD_FAILED", "errorMessage": f"暂存产品文档失败：{_first_line(stderr)}"}
    code, _, _ = _git(root, ["diff", "--cached", "--quiet", "--", git_relative])
    if code == 0:
        return {"ok": False, "errorCode": "NO_CHANGES", "errorMessage": "产品文档没有可提交的改动"}
    code, _, stderr = _git(root, ["commit", "-m", message, "--", git_relative])
    if code != 0:
        return {"ok": False, "errorCode": "GIT_COMMIT_FAILED", "errorMessage": f"提交产品文档失败：{_first_line(stderr)}"}
    _, commit, _ = _git(root, ["rev-parse", "HEAD"])
    _, short, _ = _git(root, ["rev-parse", "--short", "HEAD"])
    if not commit:
        return {"ok": False, "errorCode": "COMMIT_UNKNOWN", "errorMessage": "提交完成但无法读取提交号"}
    return {"ok": True, "commit": commit.strip(), "short": short.strip(), "branch": branch, "files": [git_relative], "message": message}
