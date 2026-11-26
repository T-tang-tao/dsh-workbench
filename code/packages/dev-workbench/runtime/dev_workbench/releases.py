"""Release-plan ledger and read-only Git projection.

``docs/功能模块/releases.yaml`` declares which requirements a release contains
and which branches carry them. Everything about merge state, baseline state and
remote freshness is derived from read-only Git commands; nothing is written back
to the ledger, and no fetch, checkout or index mutation happens here.

P1 scope: release list/detail projection, requirement join and branch/merge
state derivation. Test-asset ownership and blocker grading are later phases.
"""
from __future__ import annotations

from datetime import date, datetime
from pathlib import Path
import re
from typing import Any, Mapping

from security.paths import ensure_within
from workbench.io import load_data

from dev_workbench.collaboration import _repo_root, _run

DEFAULT_RELEASE_LEDGER = "docs/功能模块/releases.yaml"
DEFAULT_BASELINE = "master"
DEFAULT_TARGET = "dev"
RELEASE_STATUSES = ("draft", "active", "released", "archived")

MERGE_STATUSES = ("merged", "pushed", "branch_created", "not_started", "unknown")


def _text(value: Any) -> str:
    return value.strip() if isinstance(value, str) else ""


def _plain(value: Any) -> str:
    """YAML 未加引号的日期会被解析成 date/datetime，页面统一按字符串消费。"""
    if value is None:
        return ""
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    return str(value).strip()


def _strings(value: Any) -> list[str]:
    return [item.strip() for item in value if isinstance(item, str) and item.strip()] if isinstance(value, list) else []


def _blocker(code: str, level: str, message: str) -> dict[str, str]:
    return {"code": code, "level": level, "message": message}


def release_ledger_path(context) -> Path:
    """Resolve ``assets.releases`` or the default ledger inside the asset project."""
    project = Path(context.project_dir)
    manifest = context.manifest if isinstance(getattr(context, "manifest", None), Mapping) else {}
    assets = manifest.get("assets") if isinstance(manifest.get("assets"), Mapping) else {}
    relative = _text(assets.get("releases")) or DEFAULT_RELEASE_LEDGER
    return ensure_within(project / relative, project, label="assets.releases")


def _manifest_collaboration(context) -> Mapping[str, Any]:
    manifest = context.manifest if isinstance(getattr(context, "manifest", None), Mapping) else {}
    collaboration = manifest.get("collaboration")
    return collaboration if isinstance(collaboration, Mapping) else {}


def _is_git_repo(path: Path) -> bool:
    return path.is_dir() and (path / ".git").exists()


def _fetch_head(root: Path) -> Path:
    return root / ".git" / "FETCH_HEAD"


def _repo_candidates(context) -> list[tuple[str, Path]]:
    project = Path(context.project_dir)
    candidates: list[tuple[str, Path]] = [("assets", project)]
    manifest = context.manifest if isinstance(getattr(context, "manifest", None), Mapping) else {}
    source = manifest.get("source") if isinstance(manifest.get("source"), Mapping) else {}
    repo = _text(source.get("repo"))
    if repo:
        root = Path(getattr(context, "project_root"))
        code = Path(repo) if Path(repo).is_absolute() else root / repo
        candidates.append(("code", code))
    return candidates


def _open_repos(context) -> tuple[list["_Repo"], list[str], str]:
    """Return readable repos, errors and a freshness timestamp (ISO or "")."""
    repos: list[_Repo] = []
    errors: list[str] = []
    seen: set[str] = set()
    newest: tuple[float, str] = (0.0, "")
    for kind, path in _repo_candidates(context):
        root, error = _repo_root(path)
        if root is None:
            # 只有资产仓库缺失才算版本投影不可用；远端代码项目可能没有本地 code/。
            if kind == "assets":
                errors.append(error)
            continue
        key = str(root).lower()
        if key in seen:
            repo = next(item for item in repos if str(item.root).lower() == key)
            if kind not in repo.kinds:
                repo.kinds.append(kind)
            continue
        seen.add(key)
        repo = _Repo(root, [kind])
        repos.append(repo)
        head = _fetch_head(root)
        if head.is_file():
            stamp = head.stat().st_mtime
            if stamp > newest[0]:
                newest = (stamp, datetime.fromtimestamp(stamp).astimezone().isoformat(timespec="seconds"))
    return repos, errors, newest[1]


class _Repo:
    """One Git root with a lazily loaded ref table shared by every release row."""

    def __init__(self, root: Path, kinds: list[str]) -> None:
        self.root = root
        self.kinds = kinds
        self._refs: dict[str, set[str]] | None = None

    def refs(self) -> dict[str, set[str]]:
        if self._refs is None:
            raw, _ = _run(self.root, ["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes/origin"])
            table: dict[str, set[str]] = {}
            for line in (raw or "").splitlines():
                ref = line.strip()
                if ref.startswith("refs/heads/"):
                    table.setdefault(ref[len("refs/heads/"):], set()).add("local")
                elif ref.startswith("refs/remotes/origin/"):
                    name = ref[len("refs/remotes/origin/"):]
                    if name and name != "HEAD":
                        table.setdefault(name, set()).add("remote")
            self._refs = table
        return self._refs

    def has(self, branch: str) -> bool:
        return bool(branch) and branch in self.refs()

    def local(self, branch: str) -> bool:
        return "local" in self.refs().get(branch, set())

    def remote(self, branch: str) -> bool:
        return "remote" in self.refs().get(branch, set())

    def resolve(self, branch: str) -> str:
        """Prefer the local ref; fall back to ``origin/<branch>`` when only remote exists."""
        if not branch:
            return ""
        kinds = self.refs().get(branch, set())
        if "local" in kinds:
            return branch
        if "remote" in kinds:
            return f"origin/{branch}"
        return ""

    def is_ancestor(self, ancestor: str, descendant: str) -> bool | None:
        if not ancestor or not descendant:
            return None
        value, _ = _run(self.root, ["merge-base", "--is-ancestor", ancestor, descendant])
        return value is not None

    def merge_commit(self, feature: str, target: str) -> str:
        if not feature or not target:
            return ""
        value, _ = _run(self.root, ["rev-list", "--max-count=1", "--ancestry-path", f"{feature}..{target}"])
        return value or ""


def _locate(repos: list[_Repo], branch: str) -> _Repo | None:
    """Return the first repo carrying the branch (local or remote)."""
    if not branch:
        return None
    for repo in repos:
        if repo.has(branch):
            return repo
    return None


def _pattern_regex(pattern: str) -> re.Pattern[str] | None:
    """把 ``work/<task-id>-<name>`` 这类占位模式转成只读校验正则。"""
    if not pattern or "<" not in pattern:
        return None
    escaped = re.escape(pattern)
    escaped = re.sub(r"(\\<[^\\]+\\>)+", "[^/]+", escaped)
    return re.compile(f"^{escaped}$")


def _merge_state(repo: _Repo | None, feature: str, target: str, baseline: str, refs_fetched: bool) -> dict[str, Any]:
    """Derive merge status per design 4.3, strongest first; never invent facts."""
    local = repo.local(feature) if repo and feature else False
    remote = repo.remote(feature) if repo and feature else False
    state: dict[str, Any] = {
        "mergeStatus": "unknown", "mergeCommit": "", "inBaseline": None,
        "localRef": local, "remoteRef": remote, "featureRef": "", "targetRef": "", "baselineRef": "",
    }
    if repo is None or not feature:
        return state
    feature_ref = repo.resolve(feature)
    target_ref = repo.resolve(target) if target else ""
    baseline_ref = repo.resolve(baseline) if baseline else ""
    state["featureRef"] = feature_ref
    state["targetRef"] = target_ref
    state["baselineRef"] = baseline_ref
    if target_ref and repo.is_ancestor(feature_ref, target_ref):
        state["mergeStatus"] = "merged"
        state["mergeCommit"] = repo.merge_commit(feature_ref, target_ref)
        if baseline_ref:
            state["inBaseline"] = bool(repo.is_ancestor(feature_ref, baseline_ref))
    elif remote:
        state["mergeStatus"] = "pushed"
    elif local:
        state["mergeStatus"] = "branch_created"
    elif refs_fetched:
        state["mergeStatus"] = "not_started"
    return state


def _requirement_index(project: Path) -> dict[str, dict[str, str]]:
    from workbench.catalog import load_catalog

    catalog = load_catalog(project)
    return {
        _text(row.get("requirement_id")): {
            "title": _text(row.get("title")),
            "module": _text(row.get("module_id")),
            "status": _text(row.get("status")),
        }
        for row in catalog.requirements
        if _text(row.get("requirement_id"))
    }


def release_view(context) -> dict[str, Any]:
    """Project the release ledger joined with requirements and read-only Git state."""
    project = Path(context.project_dir)
    ledger = release_ledger_path(context)
    errors: list[str] = []
    warnings: list[str] = []

    requirement_index = _requirement_index(project)
    repos, git_errors, last_fetched = _open_repos(context)
    git_available = bool(repos)
    refs_fetched = bool(last_fetched)

    if not git_available:
        warnings.append("RELEASE_GIT_UNAVAILABLE：没有可读取的 Git 仓库，分支与合并状态显示为待确认。")

    collaboration = _manifest_collaboration(context)
    configured_baseline = _text(collaboration.get("baseline_branch")) or DEFAULT_BASELINE
    configured_target = _text(collaboration.get("integration_branch")) or configured_baseline
    pattern = _pattern_regex(_text(collaboration.get("work_branch_pattern")))

    ledger_found = ledger.is_file()
    data: Any = load_data(ledger, {}) if ledger_found else {}
    if ledger_found and not isinstance(data, Mapping):
        errors.append("RELEASE_LEDGER_INVALID：releases.yaml 顶层必须是对象")
        data = {}
    declared = data.get("releases") if isinstance(data, Mapping) else None
    if declared is None:
        declared = []
    if not isinstance(declared, list):
        errors.append("RELEASE_LEDGER_INVALID：releases 必须是数组")
        declared = []

    active_members: dict[str, list[str]] = {}
    rows: list[dict[str, Any]] = []
    for entry in declared:
        if not isinstance(entry, Mapping):
            errors.append("RELEASE_LEDGER_INVALID：版本计划条目必须是对象")
            continue
        release_id = _text(entry.get("release_id"))
        if not release_id:
            errors.append("RELEASE_LEDGER_INVALID：版本计划缺少 release_id")
            continue
        status = _text(entry.get("status")) or "draft"
        if status not in RELEASE_STATUSES:
            errors.append(f"RELEASE_LEDGER_INVALID：{release_id} 的状态 {status} 非法")
            status = "draft"
        target_default = (
            _text(entry.get("target_branch")) or configured_target or DEFAULT_TARGET
        )
        baseline = _text(entry.get("baseline_branch")) or configured_baseline
        release_test_branch = _text(entry.get("test_asset_branch"))
        raw_requirements = entry.get("requirements")
        raw_requirements = raw_requirements if isinstance(raw_requirements, list) else []
        if not raw_requirements:
            warnings.append(f"RELEASE_EMPTY_REQUIREMENTS：{release_id} 还没有需求集合")

        seen: set[str] = set()
        requirements: list[dict[str, Any]] = []
        blockers: list[dict[str, str]] = []
        for raw in raw_requirements:
            if not isinstance(raw, Mapping):
                errors.append(f"RELEASE_LEDGER_INVALID：{release_id} 的需求条目必须是对象")
                continue
            requirement_id = _text(raw.get("requirement_id"))
            if not requirement_id:
                errors.append(f"RELEASE_LEDGER_INVALID：{release_id} 的需求条目缺少 requirement_id")
                continue
            if requirement_id in seen:
                errors.append(f"RELEASE_REQUIREMENT_DUPLICATE：{release_id} 重复纳入 {requirement_id}")
                continue
            seen.add(requirement_id)
            if status == "active":
                active_members.setdefault(requirement_id, []).append(release_id)

            known = requirement_index.get(requirement_id)
            requirement_blockers: list[dict[str, str]] = []
            if known is None:
                errors.append(f"RELEASE_REQUIREMENT_UNKNOWN：{requirement_id} 不在需求台账")
                requirement_blockers.append(_blocker("RELEASE_REQUIREMENT_UNKNOWN", "error", "需求 ID 不在需求台账"))

            feature = _text(raw.get("feature_branch"))
            target = _text(raw.get("target_branch")) or target_default
            test_branch = _text(raw.get("test_asset_branch")) or feature or release_test_branch
            if not feature:
                requirement_blockers.append(_blocker("RELEASE_BRANCH_NOT_FOUND", "warning", "未声明特性分支，无法确认分支状态"))
            elif pattern is not None and pattern.match(feature) is None:
                warnings.append(f"RELEASE_BRANCH_PATTERN：{feature} 不符合工作分支命名模式")

            repo = _locate(repos, feature)
            if git_available and feature and repo is None:
                if refs_fetched:
                    requirement_blockers.append(
                        _blocker("RELEASE_BRANCH_NOT_FOUND", "warning", "本机与远端都不存在该特性分支")
                    )
                else:
                    requirement_blockers.append(
                        _blocker("RELEASE_REF_NOT_FETCHED", "warning", "本机未获取远端引用，无法确认分支是否存在")
                    )
            target_missing = git_available and bool(target) and not any(item.resolve(target) for item in repos)
            if target_missing:
                requirement_blockers.append(_blocker("RELEASE_TARGET_MISSING", "error", f"目标分支 {target} 不存在"))
            declared_test_branch = _text(raw.get("test_asset_branch")) or release_test_branch
            if git_available and declared_test_branch and not any(item.has(declared_test_branch) for item in repos):
                requirement_blockers.append(
                    _blocker("RELEASE_TEST_BRANCH_MISSING", "error", f"测试资产分支 {declared_test_branch} 不存在")
                )

            state = _merge_state(repo, feature, target, baseline, refs_fetched) if feature else {
                "mergeStatus": "unknown", "mergeCommit": "", "inBaseline": None,
                "localRef": False, "remoteRef": False, "featureRef": "", "targetRef": "", "baselineRef": "",
            }
            if not git_available or target_missing:
                state["mergeStatus"] = "unknown"
                requirement_blockers.append(
                    _blocker("RELEASE_GIT_UNAVAILABLE", "warning", "Git 不可用，分支与合并状态待确认")
                )
            elif state["mergeStatus"] == "unknown":
                requirement_blockers.append(
                    _blocker("RELEASE_MERGE_UNKNOWN", "warning", "缺少合并证据，状态待确认")
                )

            blockers.extend(requirement_blockers)
            requirements.append({
                "requirementId": requirement_id,
                "title": known["title"] if known else "",
                "module": known["module"] if known else "",
                "requirementStatus": known["status"] if known else "待确认",
                "featureBranch": feature,
                "targetBranch": target,
                "testAssetBranch": test_branch,
                "mergeStatus": state["mergeStatus"],
                "mergeCommit": state["mergeCommit"],
                "inBaseline": state["inBaseline"],
                "localRef": state["localRef"],
                "remoteRef": state["remoteRef"],
                "note": _text(raw.get("note")),
                "blockers": requirement_blockers,
            })

        unique_blockers: list[dict[str, str]] = []
        seen_blockers: set[tuple[str, str]] = set()
        for item in blockers:
            key = (item["code"], item["message"])
            if key in seen_blockers:
                continue
            seen_blockers.add(key)
            unique_blockers.append(item)

        rows.append({
            "releaseId": release_id,
            "name": _text(entry.get("name")) or release_id,
            "status": status,
            "targetBranch": target_default,
            "baselineBranch": baseline,
            "owner": _text(entry.get("owner")),
            "plannedAt": _plain(entry.get("planned_at")),
            "notes": _text(entry.get("notes")),
            "requirements": requirements,
            "blockers": unique_blockers,
            "mergedCount": sum(1 for row in requirements if row["mergeStatus"] == "merged"),
            "inBaselineCount": sum(1 for row in requirements if row["inBaseline"] is True),
            "unknownCount": sum(1 for row in requirements if row["mergeStatus"] == "unknown"),
            "checkedAt": datetime.now().astimezone().isoformat(timespec="seconds"),
        })

    for requirement_id, release_ids in active_members.items():
        if len(release_ids) > 1:
            warnings.append(
                f"RELEASE_MULTIPLE_ACTIVE：{requirement_id} 同时出现在多个 active 版本计划（{'、'.join(release_ids)}）"
            )

    rows.sort(key=lambda row: row["plannedAt"], reverse=True)
    rows.sort(key=lambda row: row["status"] != "active")
    total_requirements = sum(len(row["requirements"]) for row in rows)
    summary = {
        "releases": len(rows),
        "requirements": total_requirements,
        "merged": sum(row["mergedCount"] for row in rows),
        "inBaseline": sum(row["inBaselineCount"] for row in rows),
        "unknown": sum(row["unknownCount"] for row in rows),
        "blockers": sum(len(row["blockers"]) for row in rows),
    }
    return {
        "projectId": context.project_id,
        "generatedAt": datetime.now().astimezone().isoformat(timespec="seconds"),
        "ledgerPath": ledger.relative_to(project).as_posix(),
        "ledgerFound": ledger_found,
        "git": {
            "available": git_available,
            "reason": "" if git_available else "没有可读取的 Git 仓库",
            "lastFetchedAt": last_fetched,
            "refsFetched": refs_fetched,
            "repos": [{"kind": repo.kinds, "root": str(repo.root)} for repo in repos],
            "errors": list(dict.fromkeys(git_errors)),
        },
        "releases": rows,
        "summary": summary,
        "errors": list(dict.fromkeys(errors)),
        "warnings": list(dict.fromkeys(warnings)),
    }
