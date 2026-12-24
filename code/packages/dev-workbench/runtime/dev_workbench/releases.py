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
import json
import os
from pathlib import Path
import re
from typing import Any, Mapping

from security.paths import ensure_within
from workbench.io import WriteError, atomic_write_text, load_data
from workbench.ledger_io import dump_ledger_text
from workbench.lock import write_lock

from dev_workbench.collaboration import _repo_root, _run

DEFAULT_RELEASE_LEDGER = "docs/功能模块/releases.yaml"
DEFAULT_BASELINE = "master"
DEFAULT_TARGET = "dev"
RELEASE_STATUSES = ("draft", "active", "released", "archived")

MERGE_STATUSES = ("merged", "pushed", "branch_created", "not_started", "unknown")


def _text(value: Any) -> str:
    return value.strip() if isinstance(value, str) else ""


def _canonical_repository(value: Any) -> str:
    text = _text(value)
    match = re.fullmatch(r"([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+)", text)
    if not match or any(part in (".", "..") for part in match.groups()):
        return ""
    return "/".join(match.groups()).lower()


def _github_origin(root: Path) -> str:
    # Read original configured URL, not an insteadOf-rewritten transport address.
    value, _ = _run(root, ["config", "--get-all", "remote.origin.url"])
    if not value or len(value.splitlines()) != 1:
        return ""
    patterns = (r"(?:https?|ssh)://(?:[^@/]+@)?github\.com[:/]([^/]+)/([^/]+?)(?:\.git)?/?",
                r"(?:[^@/]+@)?github\.com:([^/]+)/([^/]+?)(?:\.git)?/?")
    for pattern in patterns:
        match = re.fullmatch(pattern, value.strip(), flags=re.IGNORECASE)
        if match:
            return _canonical_repository("/".join(match.groups()))
    return ""


def _registered_source_repo(context, repos: list["_Repo"]) -> "_Repo | None":
    manifest = context.manifest if isinstance(getattr(context, "manifest", None), Mapping) else {}
    source = manifest.get("source") if isinstance(manifest.get("source"), Mapping) else {}
    declared = _text(source.get("repo"))
    root = Path(context.project_root)
    expected = (Path(declared) if Path(declared).is_absolute() else root / declared) if declared else root
    try:
        expected = Path(os.path.abspath(expected))
        resolved = expected.resolve(strict=True)
        if expected != resolved:
            # Keep UI and Host's exact Git root gate consistent for links/junctions.
            return None
    except (OSError, RuntimeError):
        return None
    return next((repo for repo in repos if repo.root == expected and (not declared or "code" in repo.kinds)), None)


def _registered_source_repository(context, repos: list["_Repo"]) -> str:
    repo = _registered_source_repo(context, repos)
    return _github_origin(repo.root) if repo else ""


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


def _ledger_revision(data: Mapping[str, Any]) -> int:
    value = data.get("revision")
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else 0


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


def _write_state_path(context) -> Path:
    return Path(context.project_dir) / ".dev-workbench" / "release-state.json"


def _replayed(context, key: str) -> bool:
    if not key:
        return False
    state = load_data(_write_state_path(context), {})
    return isinstance(state, Mapping) and isinstance(state.get(key), Mapping)


def _remember_write(context, key: str, release_id: str, revision: int) -> None:
    if not key:
        return
    path = _write_state_path(context)
    state = load_data(path, {})
    state = dict(state) if isinstance(state, Mapping) else {}
    state[key] = {"releaseId": release_id, "revision": revision}
    path.parent.mkdir(parents=True, exist_ok=True)
    atomic_write_text(path, json.dumps(state, ensure_ascii=False, indent=2))


def _require_revision(payload: Mapping[str, Any]) -> int:
    if "expectedRevision" not in payload:
        raise WriteError("VALIDATION", "保存版本计划必须带 expectedRevision", {"field": "expectedRevision"})
    value = payload.get("expectedRevision")
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise WriteError("VALIDATION", "expectedRevision 必须是非负整数", {"field": "expectedRevision", "value": value})
    return value


def _release_requirements(payload: Mapping[str, Any], requirement_index: Mapping[str, Any]) -> list[dict[str, str]]:
    raw = payload.get("requirements")
    raw = raw if isinstance(raw, list) else []
    rows: list[dict[str, str]] = []
    seen: set[str] = set()
    for item in raw:
        if not isinstance(item, Mapping):
            raise WriteError("RELEASE_LEDGER_INVALID", "需求条目必须是对象", {"field": "requirements"})
        requirement_id = _text(item.get("requirementId"))
        if not requirement_id:
            raise WriteError("RELEASE_LEDGER_INVALID", "需求条目缺少 requirement_id", {"field": "requirements"})
        if requirement_id in seen:
            raise WriteError("RELEASE_REQUIREMENT_DUPLICATE", f"重复纳入 {requirement_id}", {"requirementId": requirement_id})
        seen.add(requirement_id)
        if requirement_id not in requirement_index:
            raise WriteError("RELEASE_REQUIREMENT_UNKNOWN", f"{requirement_id} 不在需求台账", {"requirementId": requirement_id})
        row = {"requirement_id": requirement_id}
        for source, target in (("featureBranch", "feature_branch"), ("targetBranch", "target_branch"),
                               ("testAssetBranch", "test_asset_branch"), ("note", "note")):
            value = _text(item.get(source))
            if value:
                row[target] = value
        rows.append(row)
    return rows


def precheck_release_target(context, release_id: str) -> None:
    release_id = _text(release_id)
    if not release_id:
        return
    path = release_ledger_path(context)
    data = load_data(path, {}) if path.is_file() else {}
    rows = data.get("releases") if isinstance(data, Mapping) and isinstance(data.get("releases"), list) else []
    row = next((item for item in rows if isinstance(item, Mapping) and _text(item.get("release_id")) == release_id), None)
    if row is None:
        raise WriteError("RELEASE_NOT_FOUND", f"版本不存在：{release_id}", {"releaseId": release_id})
    status = _text(row.get("status")) or "draft"
    if status not in {"draft", "active"}:
        raise WriteError(
            "RELEASE_STATUS_LOCKED",
            f"版本 {release_id} 当前为 {status}，不能加入需求",
            {"releaseId": release_id, "status": status},
        )


def add_requirement_to_release(context, *, release_id: str, requirement_id: str, actor: str = "agent:dsh") -> dict[str, Any]:
    release_id = _text(release_id)
    requirement_id = _text(requirement_id)
    if not release_id:
        raise WriteError("VALIDATION", "缺少 releaseId", {"field": "releaseId"})
    if requirement_id not in _requirement_index(Path(context.project_dir)):
        raise WriteError("RELEASE_REQUIREMENT_UNKNOWN", f"{requirement_id} 不在需求台账", {"requirementId": requirement_id})
    path = release_ledger_path(context)
    project = Path(context.project_dir)
    with write_lock(project):
        before = path.read_text(encoding="utf-8") if path.is_file() else None
        data = load_data(path, {}) if path.is_file() else {}
        data = dict(data) if isinstance(data, Mapping) else {}
        current = _ledger_revision(data)
        rows = data.get("releases") if isinstance(data.get("releases"), list) else []
        target = next((item for item in rows if isinstance(item, Mapping) and _text(item.get("release_id")) == release_id), None)
        if target is None:
            raise WriteError("RELEASE_NOT_FOUND", f"版本不存在：{release_id}", {"releaseId": release_id})
        status = _text(target.get("status")) or "draft"
        if status not in {"draft", "active"}:
            raise WriteError("RELEASE_STATUS_LOCKED", f"版本 {release_id} 当前为 {status}，不能加入需求", {"releaseId": release_id, "status": status})
        requirements = target.get("requirements") if isinstance(target.get("requirements"), list) else []
        if any(isinstance(item, Mapping) and _text(item.get("requirement_id")) == requirement_id for item in requirements):
            return {**release_view(context), "ok": True, "releaseJoined": True, "replayed": True}
        for item in rows:
            if not isinstance(item, Mapping) or _text(item.get("release_id")) == release_id:
                continue
            for entry in item.get("requirements") if isinstance(item.get("requirements"), list) else []:
                if isinstance(entry, Mapping) and _text(entry.get("requirement_id")) == requirement_id:
                    raise WriteError(
                        "RELEASE_REQUIREMENT_ALREADY_ASSIGNED",
                        f"{requirement_id} 已属于版本 {_text(item.get('release_id'))}",
                        {"requirementId": requirement_id, "releaseId": _text(item.get("release_id"))},
                    )
        updated = dict(target)
        updated["requirements"] = [*requirements, {"requirement_id": requirement_id}]
        data["releases"] = [updated if item is target else item for item in rows]
        changes = data.get("changes") if isinstance(data.get("changes"), list) else []
        changes.append({
            "ts": datetime.now().astimezone().isoformat(timespec="seconds"),
            "release_id": release_id,
            "action": "requirement_added",
            "requirement_id": requirement_id,
            "actor": actor,
        })
        data["changes"] = changes
        data["revision"] = current + 1
        text = dump_ledger_text(data, before)
        atomic_write_text(path, text)
        if load_data(path, None) != data:
            if before is None:
                path.unlink(missing_ok=True)
            else:
                atomic_write_text(path, before)
            raise WriteError("VALIDATION", "写入后回读校验失败，已恢复", {"path": str(path)})
    return {**release_view(context), "ok": True, "releaseJoined": True, "replayed": False}


def save_release_plan(context, payload: Mapping[str, Any], *, actor: str = "agent:dsh") -> dict[str, Any]:
    path = release_ledger_path(context)
    project = Path(context.project_dir)
    idempotency_key = _text(payload.get("idempotencyKey"))
    expected = _require_revision(payload)
    requirement_index = _requirement_index(project)
    with write_lock(project):
        if _replayed(context, idempotency_key):
            return {**release_view(context), "ok": True, "replayed": True}
        before = path.read_text(encoding="utf-8") if path.is_file() else None
        data = load_data(path, {}) if path.is_file() else {}
        data = data if isinstance(data, Mapping) else {}
        data = dict(data)
        current = _ledger_revision(data)
        if expected != current:
            raise WriteError("RELEASE_LEDGER_CONFLICT", "台账已被修改，重新读取后再改", {"expectedRevision": expected, "currentRevision": current})
        declared = data.get("releases")
        declared = declared if isinstance(declared, list) else []
        release_id = _text(payload.get("releaseId"))
        existing = next((row for row in declared if isinstance(row, Mapping) and _text(row.get("release_id")) == release_id), None)
        if not release_id:
            raise WriteError("RELEASE_LEDGER_INVALID", "缺少 release_id；本期由人填写，不自动生成", {"field": "releaseId"})
        requested_status = _text(payload.get("status"))
        existing_status = _text(existing.get("status")) if existing else ""
        if requested_status and requested_status != existing_status and requested_status != "draft":
            raise WriteError("RELEASE_STATUS_HUMAN_ONLY", "Agent 只能写 draft；版本状态推进必须由人操作", {"field": "status"})
        status = existing_status or "draft"
        row = {
            "release_id": release_id,
            "name": _text(payload.get("name")) or release_id,
            "status": status,
            "target_branch": _text(payload.get("targetBranch")) or DEFAULT_TARGET,
            "baseline_branch": _text(payload.get("baselineBranch")) or DEFAULT_BASELINE,
            "owner": _text(payload.get("owner")),
            "planned_at": _text(payload.get("plannedAt")),
            "notes": _text(payload.get("notes")),
            "requirements": _release_requirements(payload, requirement_index),
        }
        existing_repo = _canonical_repository(existing.get("repository")) if existing else ""
        if "repository" in payload:
            requested_repo = _canonical_repository(payload.get("repository"))
            if not requested_repo:
                raise WriteError("RELEASE_REPOSITORY_INVALID", "仓库必须是 GitHub owner/repo 规范身份", {"field": "repository"})
            if requested_repo != existing_repo and actor != "human":
                raise WriteError("RELEASE_REPOSITORY_HUMAN_ONLY", "版本仓库登记或变更必须由维护人确认", {"field": "repository"})
            if requested_repo != existing_repo:
                if existing_status in ("released", "archived"):
                    raise WriteError("RELEASE_REPOSITORY_IMMUTABLE", "已发布或归档版本的仓库身份不可改写", {"releaseId": release_id})
                source_repos, _, _ = _open_repos(context)
                observed = _registered_source_repository(context, source_repos)
                if observed and observed != requested_repo:
                    raise WriteError("RELEASE_REPOSITORY_MISMATCH", "登记仓库与当前已配置源码仓库不一致", {"repository": requested_repo, "observed": observed})
            row["repository"] = requested_repo
        elif existing and "repository" in existing:
            # Preserve legacy metadata when an older form/agent does not submit the field.
            row["repository"] = existing["repository"]
        if existing_repo and existing and actor != "human":
            for field, default in (("target_branch", DEFAULT_TARGET), ("baseline_branch", DEFAULT_BASELINE), ("owner", "")):
                if row[field] != (_text(existing.get(field)) or default):
                    raise WriteError("RELEASE_GIT_TARGET_HUMAN_ONLY", "已登记版本的分支和负责人只能由维护人调整", {"field": field})
        test_asset_branch = _text(payload.get("testAssetBranch"))
        if test_asset_branch:
            row["test_asset_branch"] = test_asset_branch
        owners: dict[str, str] = {}
        for item in declared:
            if not isinstance(item, Mapping):
                continue
            other_id = _text(item.get("release_id"))
            if not other_id or other_id == release_id:
                continue
            for entry in item.get("requirements") if isinstance(item.get("requirements"), list) else []:
                if isinstance(entry, Mapping):
                    other_requirement = _text(entry.get("requirement_id"))
                    if other_requirement:
                        owners.setdefault(other_requirement, other_id)
        for entry in row["requirements"]:
            owner = owners.get(entry["requirement_id"])
            if owner:
                raise WriteError(
                    "RELEASE_REQUIREMENT_ALREADY_ASSIGNED",
                    f"{entry['requirement_id']} 已属于版本 {owner}",
                    {"requirementId": entry["requirement_id"], "releaseId": owner},
                )
        rows = [item for item in declared if not (isinstance(item, Mapping) and _text(item.get("release_id")) == release_id)]
        rows.append(row)
        data["schema_version"] = data.get("schema_version", 1)
        data["revision"] = current + 1
        data["releases"] = rows
        text = dump_ledger_text(data, before)
        atomic_write_text(path, text)
        reloaded = load_data(path, None)
        if reloaded != data:
            if before is None:
                path.unlink(missing_ok=True)
            else:
                atomic_write_text(path, before)
            raise WriteError("VALIDATION", "写入后回读校验失败，已恢复", {"path": str(path)})
        _remember_write(context, idempotency_key, release_id, current + 1)
    return {**release_view(context), "ok": True, "replayed": False}


def _release_evidence(context, row: Mapping[str, Any], value: Any) -> dict[str, str]:
    """Validate the immutable identifiers and prove ancestry from local Git; no network or deployment."""
    raw = value if isinstance(value, Mapping) else {}
    commit = _text(raw.get("commit")).lower()
    digest = _text(raw.get("artifactSha256")).lower()
    artifact = _text(raw.get("artifactRef"))
    verification = _text(raw.get("verificationRef"))
    if (
        not re.fullmatch(r"(?:[a-f0-9]{40}|[a-f0-9]{64})", commit)
        or not re.fullmatch(r"[a-f0-9]{64}", digest)
        or not 0 < len(artifact) <= 240
        or not 0 < len(verification) <= 240
        or re.search(r"[\x00-\x1f\x7f]", artifact + verification)
    ):
        raise WriteError("RELEASE_EVIDENCE_REQUIRED", "需要完整 Commit SHA、安装包标识、SHA-256 和验收证据编号", {})
    baseline = _text(row.get("baseline_branch")) or _text(_manifest_collaboration(context).get("baseline_branch")) or DEFAULT_BASELINE
    repos, _, _ = _open_repos(context)
    registered = _canonical_repository(row.get("repository"))
    exact_source = _registered_source_repo(context, repos)
    if not registered or not exact_source or _github_origin(exact_source.root) != registered:
        raise WriteError("RELEASE_REPOSITORY_UNCONFIRMED", "发布证据必须来自已登记并核实的源码仓库", {})
    repos = [exact_source]
    for repo in repos:
        ref = f"refs/remotes/origin/{baseline}" if repo.remote(baseline) else f"refs/heads/{baseline}" if repo.local(baseline) else ""
        if not ref:
            continue
        tip, _ = _run(repo.root, ["rev-parse", "--verify", f"{ref}^{{commit}}"])
        if not tip or not re.fullmatch(r"(?:[a-f0-9]{40}|[a-f0-9]{64})", tip):
            continue
        actual, _ = _run(repo.root, ["rev-parse", "--verify", f"{commit}^{{commit}}"])
        if actual == commit and repo.is_ancestor(commit, tip) is True:
            return {
                "commit": commit, "artifactRef": artifact, "artifactSha256": digest,
                "verificationRef": verification, "baselineBranch": baseline, "baselineCommit": tip, "repository": registered,
            }
    raise WriteError("RELEASE_EVIDENCE_BASELINE", "本地 Git 无法证明该 Commit 已进入版本基线", {"baselineBranch": baseline})


STATUS_ORDER = {"draft": 0, "active": 1, "released": 2, "archived": 3}


def set_release_status(context, payload: Mapping[str, Any], *, actor: str = "agent:dsh") -> dict[str, Any]:
    if actor != "human":
        raise WriteError("RELEASE_STATUS_HUMAN_ONLY", "版本状态只能由人推进", {"actor": actor})
    path = release_ledger_path(context)
    project = Path(context.project_dir)
    expected = _require_revision(payload)
    target = _text(payload.get("status"))
    release_id = _text(payload.get("releaseId"))
    if target not in RELEASE_STATUSES:
        raise WriteError("VALIDATION", f"非法版本状态 {target}", {"field": "status"})
    with write_lock(project):
        before = path.read_text(encoding="utf-8") if path.is_file() else None
        data = load_data(path, {}) if path.is_file() else {}
        data = dict(data) if isinstance(data, Mapping) else {}
        current = _ledger_revision(data)
        if expected != current:
            raise WriteError("RELEASE_LEDGER_CONFLICT", "台账已被修改，重新读取后再改", {"expectedRevision": expected, "currentRevision": current})
        rows = data.get("releases") if isinstance(data.get("releases"), list) else []
        row = next((item for item in rows if isinstance(item, Mapping) and _text(item.get("release_id")) == release_id), None)
        if row is None:
            raise WriteError("RELEASE_LEDGER_INVALID", f"版本不存在：{release_id}", {"releaseId": release_id})
        old = _text(row.get("status")) or "draft"
        if STATUS_ORDER[target] <= STATUS_ORDER[old]:
            raise WriteError("RELEASE_LEDGER_INVALID", f"状态只能向前推进：{old} → {target}", {"from": old, "to": target})
        requirements = row.get("requirements") if isinstance(row.get("requirements"), list) else []
        if target == "active" and not requirements:
            raise WriteError("RELEASE_LEDGER_INVALID", "推进为 active 前必须有需求集合", {"releaseId": release_id})
        if target == "released" and payload.get("confirmed") is not True:
            raise WriteError("RELEASE_STATUS_CONFIRM_REQUIRED", "标记已发布需要人工确认基线合并证据", {"releaseId": release_id})
        if target == "released" and (old != "active" or not requirements):
            raise WriteError("RELEASE_LEDGER_INVALID", "只有已有需求的 active 版本可以登记发布", {"releaseId": release_id})
        evidence = _release_evidence(context, row, payload.get("evidence")) if target == "released" else None
        row["status"] = target
        data["changes"] = data.get("changes") if isinstance(data.get("changes"), list) else []
        data["changes"].append({
            "ts": datetime.now().astimezone().isoformat(timespec="seconds"),
            "release_id": release_id,
            "from": old,
            "to": target,
            "actor": actor,
            "reason": _text(payload.get("reason")),
            **({"evidence": evidence} if evidence is not None else {}),
        })
        data["revision"] = current + 1
        text = dump_ledger_text(data, before)
        atomic_write_text(path, text)
        if load_data(path, None) != data:
            if before is None:
                path.unlink(missing_ok=True)
            else:
                atomic_write_text(path, before)
            raise WriteError("VALIDATION", "写入后回读校验失败，已恢复", {"path": str(path)})
    return {**release_view(context), "ok": True}


def release_view(context) -> dict[str, Any]:
    """Project the release ledger joined with requirements and read-only Git state."""
    project = Path(context.project_dir)
    ledger = release_ledger_path(context)
    errors: list[str] = []
    warnings: list[str] = []

    requirement_index = _requirement_index(project)
    repos, git_errors, last_fetched = _open_repos(context)
    git_available = bool(repos)
    source_repo = _registered_source_repo(context, repos)
    observed_repository = _github_origin(source_repo.root) if source_repo else ""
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

    # Pin to the actual status-change snapshot rather than recomputing against today's branch tips.
    evidence_by_release: dict[str, dict[str, str]] = {}
    changes = data.get("changes") if isinstance(data, Mapping) else None
    for change in changes if isinstance(changes, list) else []:
        if not isinstance(change, Mapping) or change.get("to") != "released":
            continue
        value = change.get("evidence")
        required = ("commit", "artifactRef", "artifactSha256", "verificationRef", "baselineBranch", "baselineCommit")
        if isinstance(value, Mapping) and all(_text(value.get(key)) for key in required):
            evidence_by_release[_text(change.get("release_id"))] = {
                **{key: _text(value[key]) for key in required}, "recordedAt": _plain(change.get("ts")),
                **({"repository": _canonical_repository(value.get("repository"))} if _canonical_repository(value.get("repository")) else {}),
            }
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
        registered_repository = _canonical_repository(entry.get("repository"))
        repository_status = ("unregistered" if not registered_repository else "unavailable" if not observed_repository else "confirmed" if registered_repository == observed_repository else "mismatch")
        # Legacy plans remain readable; explicit plans must never borrow merge facts
        # from the asset repository or any other checkout with the same branch name.
        code_repos = ([source_repo] if repository_status == "confirmed" and source_repo else []) if registered_repository else repos
        code_git_available = bool(code_repos)
        code_refs_fetched = refs_fetched if not registered_repository else bool(source_repo and repository_status == "confirmed" and _fetch_head(source_repo.root).is_file())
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

            repo = _locate(code_repos, feature)
            if code_git_available and feature and repo is None:
                if code_refs_fetched:
                    requirement_blockers.append(
                        _blocker("RELEASE_BRANCH_NOT_FOUND", "warning", "本机与远端都不存在该特性分支")
                    )
                else:
                    requirement_blockers.append(
                        _blocker("RELEASE_REF_NOT_FETCHED", "warning", "本机未获取远端引用，无法确认分支是否存在")
                    )
            target_missing = code_git_available and bool(target) and not any(item.resolve(target) for item in code_repos)
            if target_missing:
                requirement_blockers.append(_blocker("RELEASE_TARGET_MISSING", "error", f"目标分支 {target} 不存在"))
            declared_test_branch = _text(raw.get("test_asset_branch")) or release_test_branch
            if git_available and declared_test_branch and not any(item.has(declared_test_branch) for item in repos):
                requirement_blockers.append(
                    _blocker("RELEASE_TEST_BRANCH_MISSING", "error", f"测试资产分支 {declared_test_branch} 不存在")
                )

            state = _merge_state(repo, feature, target, baseline, code_refs_fetched) if feature else {
                "mergeStatus": "unknown", "mergeCommit": "", "inBaseline": None,
                "localRef": False, "remoteRef": False, "featureRef": "", "targetRef": "", "baselineRef": "",
            }
            if not code_git_available or target_missing:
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

        if repository_status != "confirmed":
            warning = {"unregistered": "版本仓库尚未由维护人登记；Git 写入目标不可确认", "unavailable": "当前已登记代码仓库的 origin 不可核验", "mismatch": "版本登记仓库与当前已登记源仓库不一致"}[repository_status]
            unique_blockers.append(_blocker("RELEASE_REPOSITORY_" + repository_status.upper(), "warning" if repository_status != "mismatch" else "error", warning))
        rows.append({
            "repository": registered_repository,
            "repositoryStatus": repository_status,
            "repositoryObserved": observed_repository,
            "releaseId": release_id,
            "name": _text(entry.get("name")) or release_id,
            "status": status,
            "targetBranch": target_default,
            "baselineBranch": baseline,
            "owner": _text(entry.get("owner")),
            "plannedAt": _plain(entry.get("planned_at")),
            "notes": _text(entry.get("notes")),
            **({"evidence": evidence_by_release[release_id]} if release_id in evidence_by_release else {}),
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
        "repositoryObserved": observed_repository,
        "generatedAt": datetime.now().astimezone().isoformat(timespec="seconds"),
        "revision": _ledger_revision(data) if isinstance(data, Mapping) else 0,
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
