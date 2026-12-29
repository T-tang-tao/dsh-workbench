"""只读 Git 协作状态投影。

项目清单声明 ``collaboration.mode: git`` 时，页面需要看到资产仓库与代码仓库
的当前分支、基线、HEAD、未提交文件、领先/落后与远端。本模块只运行只读 Git
命令（rev-parse / symbolic-ref / status / remote config / rev-list），不 fetch、
不切换分支、不读写 index，也不把凭据或令牌带出本机。
"""
from __future__ import annotations

import os
import re
import subprocess
from collections.abc import Mapping
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit, urlunsplit

GIT_TIMEOUT_SECONDS = 10
MAX_CHANGED_FILES = 20
DEFAULT_BASELINE = "master"
_CREDENTIALS = re.compile(r"(https?://)[^/@\s]+@")


def _text(value: Any) -> str:
    return "" if value is None else str(value).strip()


def _clean(value: Any, limit: int = 400) -> str:
    text = _text(value)
    text = _CREDENTIALS.sub(r"\1", text)
    return text if len(text) <= limit else text[:limit] + "…"


def _run(root: Path, arguments: list[str]) -> tuple[str | None, str]:
    try:
        result = subprocess.run(
            ["git", "-C", str(root), *arguments],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=GIT_TIMEOUT_SECONDS,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:  # noqa: BLE001 - 只读投影按失败降级
        return None, _clean(exc)
    if result.returncode != 0:
        detail = (result.stderr or result.stdout).strip().splitlines()
        return None, _clean(detail[0] if detail else f"git 退出码 {result.returncode}")
    return result.stdout.strip(), ""


def _repo_root(path: Path) -> tuple[Path | None, str]:
    if not path.is_dir():
        return None, f"路径不存在：{_clean(path)}"
    value, error = _run(path, ["rev-parse", "--show-toplevel"])
    if value is None:
        return None, f"不是 Git 仓库：{error}"
    return Path(value).resolve(), ""


def _branch_and_status(root: Path) -> tuple[str, str, list[str], str]:
    raw, error = _run(root, ["status", "--porcelain=v2", "--branch"])
    branch = ""
    head = ""
    changed: list[str] = []
    for line in (raw or "").splitlines():
        if line.startswith("# branch.oid "):
            value = line[len("# branch.oid "):].strip()
            head = "" if value in {"", "(initial)"} else value[:7]
        elif line.startswith("# branch.head "):
            value = line[len("# branch.head "):].strip()
            branch = "HEAD（分离）" if value == "(detached)" else value
        elif line.startswith("? ") or line.startswith("! "):
            changed.append(line[2:])
        elif line.startswith("1 ") or line.startswith("u "):
            # porcelain v2: 1/u <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>
            parts = line.split(" ", 8)
            if len(parts) == 9:
                changed.append(parts[8])
        elif line.startswith("2 "):
            # 2 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <X><score> <path>\t<origPath>
            parts = line.split(" ", 9)
            if len(parts) == 10:
                changed.append(parts[9].split("\t", 1)[0])
    return branch, head, changed, error


def _remote(root: Path) -> str:
    value, _ = _run(root, ["config", "--get", "remote.origin.url"])
    if not value:
        return ""
    try:
        parts = urlsplit(value)
        if parts.username or parts.password:
            host = parts.hostname or ""
            netloc = f"{host}:{parts.port}" if parts.port else host
            parts = parts._replace(netloc=netloc)
        return _clean(urlunsplit(parts), 500)
    except ValueError:
        return _clean(value, 500)


def _baseline_ref(root: Path, baseline: str) -> tuple[str, str]:
    raw, _ = _run(root, ["for-each-ref", "--format=%(refname)", f"refs/heads/{baseline}", f"refs/remotes/origin/{baseline}"])
    refs = [line.strip() for line in (raw or "").splitlines() if line.strip()]
    for ref in refs:
        if ref == f"refs/heads/{baseline}":
            return baseline, ""
    for ref in refs:
        if ref == f"refs/remotes/origin/{baseline}":
            return f"origin/{baseline}", ""
    return "", f"基线分支 {baseline} 不存在"


def _document_baseline_branch(root: Path | None, manifest: Any) -> str:
    """Resolve only read-only document comparisons, never Git write targets.

    Explicit project policy wins even when its ref is absent. For undeclared
    policy, prefer the document repository's verified origin default, then
    the legacy master convention or an existing main. Never infer from HEAD
    (it can be a work branch), or use the separate code repository's branch.
    """
    config = manifest.get("collaboration") if isinstance(manifest, Mapping) else None
    explicit = _text(config.get("baseline_branch")) if isinstance(config, Mapping) else ""
    if explicit or root is None:
        return explicit
    remote_head, _ = _run(root, ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"])
    prefix = "refs/remotes/origin/"
    if remote_head and remote_head.startswith(prefix):
        branch = remote_head[len(prefix):]
        commit, _ = _run(root, ["rev-parse", "--verify", f"{remote_head}^{{commit}}"])
        if commit and branch and branch != "HEAD":
            return branch
    for branch in (DEFAULT_BASELINE, "main"):
        ref, _ = _baseline_ref(root, branch)
        if ref:
            return branch
    return ""


def _repo_state(root: Path, kinds: list[str], baseline: str) -> dict[str, Any]:
    branch, head, changed, status_error = _branch_and_status(root)
    remote = _remote(root)
    base_ref, base_error = _baseline_ref(root, baseline)
    ahead: int | None = None
    behind: int | None = None
    merged = False
    error = ""
    if base_ref and head:
        counts, counts_error = _run(root, ["rev-list", "--left-right", "--count", f"{base_ref}...HEAD"])
        if counts:
            parts = counts.split()
            if len(parts) == 2 and all(part.isdigit() for part in parts):
                behind, ahead = int(parts[0]), int(parts[1])
        else:
            error = f"无法比较基线：{counts_error}"
        branches, _ = _run(root, ["branch", "--format=%(refname:short)", "--merged", base_ref])
        merged = branch in (branches or "").splitlines()
    elif not head:
        error = "仓库还没有提交"
    elif base_error:
        error = base_error
    if status_error and not error:
        error = status_error
    return {
        "repoRoot": str(root),
        "kinds": kinds,
        "branch": branch,
        "baseline": baseline,
        "head": head,
        "dirty": bool(changed),
        "changedCount": len(changed),
        "changed": changed[:MAX_CHANGED_FILES],
        "ahead": ahead,
        "behind": behind,
        "merged": merged,
        "remote": remote,
        "error": error,
    }


def collaboration_view(context: Any) -> dict[str, Any]:
    """读取项目清单的 collaboration 配置并返回只读仓库状态。"""
    manifest = getattr(context, "manifest", None)
    config = manifest.get("collaboration") if isinstance(manifest, Mapping) else None
    mode = _text(config.get("mode")) if isinstance(config, Mapping) else "local"
    if mode != "git":
        return {
            "available": False,
            "mode": "local",
            "reason": "未配置 collaboration.mode=git",
            "repos": [],
            "errors": [],
        }

    baseline = _text(config.get("baseline_branch")) or DEFAULT_BASELINE
    integration = _text(config.get("integration_branch"))
    project_root = Path(getattr(context, "project_root"))
    project_dir = Path(getattr(context, "project_dir"))
    source = manifest.get("source") if isinstance(manifest, Mapping) else {}
    source_repo = _text(source.get("repo")) if isinstance(source, Mapping) else ""
    code_path = (Path(source_repo) if os.path.isabs(source_repo) else project_root / source_repo) if source_repo else None

    candidates: list[tuple[str, Path]] = [("assets", project_dir)]
    if code_path is not None:
        candidates.append(("code", code_path))

    roots: dict[str, dict[str, Any]] = {}
    errors: list[str] = []
    for kind, path in candidates:
        root, error = _repo_root(path)
        if root is None:
            # 远端代码项目可能没有本地 code/；只有资产仓库缺失才算协作不可用。
            if kind == "assets":
                errors.append(error)
            continue
        key = os.path.normcase(str(root))
        entry = roots.setdefault(key, {"root": root, "kinds": []})
        if kind not in entry["kinds"]:
            entry["kinds"].append(kind)

    repos = [_repo_state(entry["root"], entry["kinds"], baseline) for entry in roots.values()]
    for repo in repos:
        if repo["error"]:
            errors.append(repo["error"])
    if not repos and not errors:
        errors.append("没有找到可读取的 Git 仓库")
    return {
        "available": True,
        "mode": "git",
        "baselineBranch": baseline,
        "integrationBranch": integration,
        "reason": "",
        "repos": repos,
        "errors": list(dict.fromkeys(errors)),
    }


def document_history(project_dir: Path, relative_path: str, limit: int = 20) -> dict[str, Any]:
    """只读列出单篇项目 Markdown 的 Git 提交历史，不读旧正文、不 checkout。"""
    project = Path(project_dir).resolve()
    raw_path = _text(relative_path).replace("\\", "/")
    if not raw_path:
        return {"available": False, "path": "", "commits": [], "errors": ["缺少文档路径"]}
    try:
        target = ensure_within_path(project / raw_path, project)
    except ValueError:
        return {"available": False, "path": raw_path, "commits": [], "errors": ["文档路径越界"]}
    if not target.is_file():
        return {"available": False, "path": raw_path, "commits": [], "errors": ["文档不存在"]}
    root, error = _repo_root(project)
    if root is None:
        return {"available": False, "path": raw_path, "commits": [], "errors": [error]}
    try:
        git_relative = target.relative_to(root).as_posix()
    except ValueError:
        return {"available": False, "path": raw_path, "commits": [], "errors": ["文档不在 Git 仓库内"]}
    count = min(max(int(limit), 1), 50)
    output, log_error = _run(root, [
        "log", f"-n{count}", "--date=short", "--pretty=format:%H%x09%h%x09%an%x09%ad%x09%s", "--follow", "--", git_relative,
    ])
    if log_error:
        return {"available": False, "path": raw_path, "commits": [], "errors": [log_error]}
    commits = []
    for line in (output or "").splitlines():
        parts = line.split("\t")
        if len(parts) >= 5:
            commits.append({"hash": parts[0], "short": parts[1], "author": parts[2], "date": parts[3], "subject": "\t".join(parts[4:])})
    return {"available": True, "path": raw_path, "commits": commits, "errors": []}


def ensure_within_path(path: Path, root: Path) -> Path:
    """避免 product_docs 的依赖反向进入本模块；只做一次 resolve 包含性校验。"""
    try:
        resolved = path.resolve()
    except OSError as exc:
        raise ValueError(str(exc)) from exc
    try:
        resolved.relative_to(root)
    except ValueError as exc:
        raise ValueError("path escapes project") from exc
    return resolved
