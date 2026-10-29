"""Read-only remote Git analysis and externally owned, reviewable test plans."""
from __future__ import annotations

import base64
from contextlib import contextmanager
from copy import deepcopy
from datetime import datetime
import fnmatch
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from typing import Any
from urllib.parse import quote, urlsplit
import uuid

from security.paths import ensure_within
from workbench.catalog import load_catalog
from workbench.io import load_data

_ID_FIELDS = ("moduleIds", "requirementIds", "caseIds", "apiIds")
_SHA = re.compile(r"^[0-9a-fA-F]{40}(?:[0-9a-fA-F]{24})?$")
_SCAN_FIELDS = ("cursor", "lastAttemptAt", "lastSuccessAt", "lastError", "warnings")


def _now() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def _path(context) -> Path:
    raw = (context.manifest.get("assets") or {}).get("impact", "test_data/impact.json")
    if not isinstance(raw, str) or not raw.strip():
        raise ValueError("assets.impact must be a project-relative asset path")
    return ensure_within(context.project_dir / raw, context.project_dir, label="assets.impact")


def _default(context) -> dict[str, Any]:
    remote = (context.manifest.get("source") or {}).get("remote") or {}
    return {"source": {"url": remote.get("url", ""), "branch": remote.get("branch", "main"), "credentialId": "",
                       "scheduleEnabled": False, "scheduleTime": "09:00"},
            "mappings": [], "analyses": [], "plans": [], "cursor": "", "lastAttemptAt": "", "lastSuccessAt": "", "lastError": "",
            "warnings": []}


def _scan_path(context) -> Path | None:
    root = os.environ.get("TSTWB_STATE_DIR", "")
    if not root:
        return None
    identity = hashlib.sha256(str(context.project_dir.resolve()).encode()).hexdigest()
    return Path(root).resolve() / (identity + ".json")


def _load(context) -> tuple[dict[str, Any], str]:
    path = _path(context)
    state = _default(context)
    raw = path.read_bytes() if path.exists() else b""
    content = load_data(path, {})
    if not isinstance(content, dict):
        raise ValueError("impact asset must contain an object")
    for key in ("mappings", "analyses", "plans"):
        if not isinstance(content.get(key, []), list):
            raise ValueError(f"impact.{key} must contain an array")
    if not isinstance(content.get("source", {}), dict):
        raise ValueError("impact.source must contain an object")
    state.update(content)
    state["source"] = {**_default(context)["source"], **content.get("source", {})}
    scan_path = _scan_path(context)
    if scan_path and scan_path.exists():
        scan = load_data(scan_path)
        if not isinstance(scan, dict):
            raise ValueError("Host scan state must contain an object")
        state.update({key: scan[key] for key in _SCAN_FIELDS if key in scan})
        raw += b"\0" + scan_path.read_bytes()
    return state, hashlib.sha256(raw).hexdigest() if raw else ""


def _atomic_write(path: Path, state: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    # Plans and cursor share one atomic replacement: a failed save cannot skip commits.
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, prefix=".impact-", suffix=".tmp", delete=False) as stream:
            temporary = Path(stream.name)
            if path.suffix.lower() == ".json":
                json.dump(state, stream, ensure_ascii=False, indent=2)
            else:
                import yaml
                yaml.safe_dump(state, stream, allow_unicode=True, sort_keys=False)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        if temporary and temporary.exists():
            temporary.unlink()


def _persist(context, state: dict[str, Any]) -> None:
    scan = _scan_path(context)
    external = {key: value for key, value in state.items() if not scan or key not in _SCAN_FIELDS}
    # Assets are committed before the scan cursor; interrupted state writes are
    # recovered by the analysis range deduplication on the next scan.
    _atomic_write(_path(context), external)
    if scan:
        _atomic_write(scan, {key: state.get(key) for key in _SCAN_FIELDS})


@contextmanager
def _locked(context, expected_revision: str = ""):
    # The project asset is the shared authority even when Host scan cursors
    # live elsewhere. Always serialize CLI and Host writers on one lock file.
    path = _path(context)
    path.parent.mkdir(parents=True, exist_ok=True)
    lock = path.with_name(path.name + ".lock")
    # OS locks are released when a CLI child exits, including forced termination.
    # Keep the lock inode so another waiter cannot lock a different replacement.
    with lock.open("a+b") as stream:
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
            raise ValueError("Impact asset is busy; retry after the current operation") from exc
        try:
            state, revision = _load(context)
            if expected_revision and expected_revision != revision:
                raise ValueError("Impact revision conflict; refresh before saving")
            yield state
        finally:
            stream.seek(0)
            if os.name == "nt":
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(stream.fileno(), fcntl.LOCK_UN)


def impact_view(context) -> dict[str, Any]:
    state, revision = _load(context)
    return {"projectId": context.project_id, **deepcopy(state), "revision": revision,
            "errors": [state["lastError"]] if state.get("lastError") else []}


def _source(value: Any) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise ValueError("source must contain an object")
    if any(key.lower() in {"token", "password", "secret", "authorization"} for key in value):
        raise ValueError("Source accepts a credential reference only")
    url = value.get("url", "")
    if not isinstance(url, str) or not url.strip() or any(ord(char) < 32 for char in url):
        raise ValueError("A remote HTTP/HTTPS Git URL is required")
    url = url.strip()
    try:
        parsed = urlsplit(url)
        valid = parsed.scheme in {"http", "https"} and bool(parsed.hostname)
        if os.environ.get("dev_workbench_ALLOW_FILE_REMOTE") == "1":
            valid = valid or parsed.scheme == "file" and not parsed.netloc
        if not valid or parsed.username or parsed.password or parsed.query or parsed.fragment:
            raise ValueError("invalid remote")
        parsed.port
    except ValueError as exc:
        raise ValueError("Use a remote Git URL without embedded credentials or query parameters") from exc
    branch = value.get("branch", "main")
    if not isinstance(branch, str) or not branch or branch.startswith(("-", "/")) or branch.endswith(("/", ".", ".lock")) or re.search(r"[\s~^:?*\[\\\x00-\x1f]", branch) or any(part in branch for part in ("..", "@{", "//")):
        raise ValueError("Invalid Git branch")
    credential = value.get("credentialId", "")
    if not isinstance(credential, str) or len(credential) > 200 or any(ord(char) < 32 for char in credential):
        raise ValueError("Invalid credential reference")
    schedule = value.get("scheduleTime", "09:00")
    if not isinstance(schedule, str) or not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", schedule):
        raise ValueError("scheduleTime must be HH:MM")
    enabled = value.get("scheduleEnabled", False)
    if not isinstance(enabled, bool):
        raise ValueError("scheduleEnabled must be boolean")
    return {"url": url, "branch": branch, "credentialId": credential, "scheduleEnabled": enabled, "scheduleTime": schedule}


def _assets(context) -> dict[str, Any]:
    from dev_workbench.assets import asset_view
    view = asset_view(context)
    catalog = load_catalog(context.project_dir)
    for field, rows in (("requirement_id", catalog.requirements), ("case_id", catalog.cases)):
        identities = [row.get(field) for row in rows]
        if len(identities) != len(set(identities)):
            raise ValueError(f"Duplicate {field} prevents reliable impact analysis")
    automatic = {str(row["case_id"]): str(catalog.case_module(row) or "") for row in catalog.cases if row.get("case_id")}
    relations = {str(row["case_id"]): {"apiIds": [], "requirementIds": row.get("requirement_ids", []), "manualCaseIds": row.get("functional_case_ids", [])}
                 for row in catalog.cases if row.get("case_id")}
    apis: set[str] = set()
    api_modules = {}
    try:
        from dev_workbench.automation import automation_view
    except ImportError:
        pass
    else:
        automation = automation_view(context)
        if automation.get("errors"):
            raise ValueError("Automation assets are invalid: " + "; ".join(automation["errors"]))
        apis = {row["id"] for row in automation.get("apis", [])}
        api_modules = {row["id"]: row.get("module", "") for row in automation.get("apis", [])}
        for row in [*automation.get("apiCases", []), *automation.get("scenarios", [])]:
            automatic[row["caseId"]] = str(row.get("module", ""))
            relations[row["caseId"]] = {"apiIds": ([row["apiId"]] if row.get("apiId") else [step["apiId"] for step in [*row.get("steps", []), *row.get("cleanupSteps", [])]]),
                                         "requirementIds": row.get("requirementIds", []), "manualCaseIds": row.get("functionalCaseIds", [])}
    known_requirements = {row["id"] for row in view["requirements"]}
    known_manual = {row["caseId"] for row in view["functionalCases"]}
    for identity, relation in relations.items():
        missing = (set(relation["requirementIds"]) - known_requirements) | (set(relation["manualCaseIds"]) - known_manual)
        if missing:
            raise ValueError(f"{identity} contains missing asset references: {', '.join(sorted(missing))}")
    return {"view": view, "automatic": automatic, "relations": relations, "apiModules": api_modules,
            "manual": {row["caseId"]: row["module"] for row in view["functionalCases"]},
            "moduleIds": {row["id"] for row in view["modules"]}, "requirementIds": {row["id"] for row in view["requirements"]},
            "caseIds": set(automatic) | {row["caseId"] for row in view["functionalCases"]}, "apiIds": apis}


def _ids(value: Any, label: str) -> list[str]:
    if value is None:
        return []
    if not isinstance(value, list) or any(not isinstance(item, str) or not item.strip() for item in value):
        raise ValueError(f"{label} must contain IDs")
    return list(dict.fromkeys(item.strip() for item in value))


def _references(value: dict[str, Any], assets: dict[str, Any]) -> dict[str, list[str]]:
    result = {}
    for field in _ID_FIELDS:
        result[field] = _ids(value.get(field), field)
        missing = sorted(set(result[field]) - assets[field])
        if missing:
            raise ValueError(f"Unknown {field}: {', '.join(missing)}")
    return result


def _mappings(value: Any, assets: dict[str, Any]) -> list[dict[str, Any]]:
    if not isinstance(value, list):
        raise ValueError("mappings must be an array")
    result = []
    for row in value:
        if not isinstance(row, dict):
            raise ValueError("Mapping must contain an object")
        pattern = row.get("pattern")
        if not isinstance(pattern, str) or not pattern.strip() or pattern.startswith(("/", "\\")) or ".." in pattern.split("/") or any(ord(char) < 32 for char in pattern):
            raise ValueError("Mapping pattern must be a repository-relative glob")
        references = _references(row, assets)
        if not any(references.values()):
            raise ValueError("Mapping must reference a module, requirement, case or API")
        result.append({"pattern": pattern, **references})
    return result


def configure_source(context, payload: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ValueError("Configuration must contain an object")
    assets = _assets(context)
    with _locked(context, payload.get("expectedRevision", "")) as state:
        source = _source({**state["source"], **payload.get("source", {key: value for key, value in payload.items() if key in state["source"]})})
        mappings = _mappings(payload.get("mappings", state["mappings"]), assets)
        if (source["url"], source["branch"]) != (state["source"]["url"], state["source"]["branch"]):
            state.update(cursor="", lastAttemptAt="", lastSuccessAt="", lastError="", warnings=[])
        if source["url"] != state["source"]["url"]:
            # The vault target is derived from the remote URL; drop the old
            # reference immediately so changing a repository cannot reuse it.
            source["credentialId"] = ""
        state.update(source=source, mappings=mappings)
        _persist(context, state)
    return impact_view(context)


def _environment(token: str = "", url: str = "", username: str = "x-access-token") -> dict[str, str]:
    environment = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
    environment.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull, GIT_TERMINAL_PROMPT="0", GCM_INTERACTIVE="Never", GIT_PAGER="cat")
    configuration = [("core.hooksPath", os.devnull), ("credential.helper", ""), ("protocol.allow", "never"),
                     ("protocol.http.allow", "always"), ("protocol.https.allow", "always"), ("http.followRedirects", "false")]
    if os.environ.get("dev_workbench_ALLOW_FILE_REMOTE") == "1":
        configuration.append(("protocol.file.allow", "always"))
    if token:
        if not isinstance(token, str) or any(ord(char) < 32 for char in token):
            raise ValueError("Invalid Git credential")
        if not isinstance(username, str) or any(ord(char) < 32 or char == ":" for char in username):
            raise ValueError("Invalid Git credential username")
        encoded = base64.b64encode(f"{username or 'x-access-token'}:{token}".encode()).decode("ascii")
        configuration.append((f"http.{url}.extraheader", f"Authorization: Basic {encoded}"))
    environment["GIT_CONFIG_COUNT"] = str(len(configuration))
    for index, (key, value) in enumerate(configuration):
        environment[f"GIT_CONFIG_KEY_{index}"] = key
        environment[f"GIT_CONFIG_VALUE_{index}"] = value
    return environment


def _git(cache: Path, arguments: list[str], environment: dict[str, str], allow_failure: bool = False) -> subprocess.CompletedProcess:
    process = subprocess.run(["git", "--git-dir", str(cache), *arguments], env=environment, capture_output=True, timeout=120)
    if process.returncode and not allow_failure:
        # Git errors may contain URLs/headers from remote servers; never persist them.
        raise ValueError(f"Git {arguments[0]} failed (exit {process.returncode}); check remote access, credentials and branch")
    return process


def _diff_preview(cache: Path, baseline: str, head: str, environment: dict[str, str]) -> tuple[str, bool]:
    """Read at most 64 KiB of Git's own patch output; disable repository filters."""
    command = ["git", "--git-dir", str(cache), "-c", "diff.external=", "diff", "--no-ext-diff", "--no-textconv",
               "--no-renames", "--unified=3", baseline, head, "--"]
    process = subprocess.Popen(command, env=environment, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    try:
        content = process.stdout.read(65_537) if process.stdout else b""
        truncated = len(content) > 65_536
        if truncated:
            process.terminate()
        process.wait(timeout=10)
    finally:
        if process.poll() is None:
            process.kill()
        if process.stdout:
            process.stdout.close()
    content = content[:65_536]
    # Diff previews are advisory evidence. Keep the bounded byte budget even
    # when a repository contains non-UTF-8 source; never reject the complete
    # impact analysis because a preview cannot be decoded losslessly.
    return content.decode("utf-8", errors="replace"), truncated


def _redact_remote(value: Any, secrets: tuple[str, ...]) -> Any:
    """Remove credentials echoed by untrusted remote commit metadata or source."""
    if isinstance(value, str):
        for secret in secrets:
            value = value.replace(secret, "[REDACTED]")
        return value
    if isinstance(value, list):
        return [_redact_remote(item, secrets) for item in value]
    if isinstance(value, dict):
        return {key: _redact_remote(item, secrets) for key, item in value.items()}
    return value


def _expand(references: dict[str, list[str]], assets: dict[str, Any]) -> dict[str, list[str]]:
    result = {field: set(references.get(field, [])) for field in _ID_FIELDS}
    requirements = assets["view"]["requirements"]
    case_modules = {**assets["manual"], **assets["automatic"]}
    changed = True
    while changed:
        before = tuple(frozenset(result[key]) for key in _ID_FIELDS)
        for identity, module in assets["apiModules"].items():
            if module in result["moduleIds"]:
                result["apiIds"].add(identity)
        for row in requirements:
            if row["module"] in result["moduleIds"]:
                result["requirementIds"].add(row["id"])
            if row["id"] in result["requirementIds"]:
                result["caseIds"].update(row["caseIds"])
        for identity, module in case_modules.items():
            if module in result["moduleIds"]:
                result["caseIds"].add(identity)
        for identity, relation in assets["relations"].items():
            if set(relation["apiIds"]) & result["apiIds"] or set(relation["requirementIds"]) & result["requirementIds"]:
                result["caseIds"].add(identity)
            if identity in result["caseIds"]:
                result["apiIds"].update(relation["apiIds"])
                result["requirementIds"].update(relation["requirementIds"])
                result["caseIds"].update(relation["manualCaseIds"])
            if set(relation["manualCaseIds"]) & result["caseIds"]:
                result["caseIds"].add(identity)
        changed = before != tuple(frozenset(result[key]) for key in _ID_FIELDS)
    return {key: sorted(value) for key, value in result.items()}


def _plan(analysis: dict[str, Any], assets: dict[str, Any]) -> dict[str, Any]:
    references = {field: sorted({identity for match in [*analysis["matches"], *analysis["suggestions"]] for identity in match[field]}) for field in _ID_FIELDS}
    references = _expand(references, assets)
    return {"id": "plan-" + analysis["id"], "name": f"{analysis['branch']} · {analysis['head'][:8]}", "analysisId": analysis["id"],
            "version": analysis["head"][:12], "status": "draft", **references,
            "caseIds": [identity for identity in references["caseIds"] if identity in assets["automatic"]],
            "manualCaseIds": [identity for identity in references["caseIds"] if identity in assets["manual"]],
            "notes": "", "createdAt": analysis["createdAt"], "reviewedAt": "", "runIds": []}


def analyze(context, cache_root: str | Path, token: str = "", base: str = "", delayed: bool = False,
            username: str = "x-access-token", expected_remote: str = "") -> dict[str, Any]:
    secrets = tuple(dict.fromkeys(value for value in (token, quote(token, safe=""),
                    base64.b64encode(f"{username or 'x-access-token'}:{token}".encode()).decode("ascii")) if token and value))
    with _locked(context) as state:
        attempted = _now()
        try:
            source = _source(state["source"])
            if expected_remote and source["url"] != expected_remote:
                raise ValueError("Repository configuration changed during analysis; refresh and retry")
            assets = _assets(context)
            mappings = _mappings(state["mappings"], assets)
            environment = _environment(token, source["url"], username)
            identity = hashlib.sha256(f"{context.project_dir.resolve()}\n{source['url']}\n{source['branch']}".encode()).hexdigest()
            cache = Path(cache_root).resolve() / (identity + ".git")
            cache.mkdir(parents=True, exist_ok=True)
            if not (cache / "HEAD").is_file():
                initialized = subprocess.run(["git", "init", "--bare", "--template=", str(cache)], env=environment, capture_output=True, timeout=30)
                if initialized.returncode:
                    raise ValueError("Cannot initialize read-only Git cache")
            _git(cache, ["fetch", "--no-tags", "--no-recurse-submodules", source["url"], f"+refs/heads/{source['branch']}:refs/heads/analysis"], environment)
            head = _git(cache, ["rev-parse", "--verify", "refs/heads/analysis^{commit}"], environment).stdout.decode().strip()
            if not _SHA.fullmatch(head):
                raise ValueError("Invalid Git head")
            baseline = base or state["cursor"]
            if baseline and not _SHA.fullmatch(baseline):
                raise ValueError("Analysis base must be a full commit SHA")
            warnings = []
            if not baseline:
                parents = _git(cache, ["rev-list", "--parents", "-n", "1", head], environment).stdout.decode().split()[1:]
                if not parents:
                    state.update(cursor=head, lastAttemptAt=attempted, lastSuccessAt=attempted, lastError="",
                                 warnings=["Repository has one root commit; baseline established. A test plan will be created after new commits."])
                    _persist(context, state)
                    return impact_view(context)
                baseline = parents[0]
                warnings.append("First analysis compares the latest commit with its first parent; choose an explicit base to analyze older history.")
            if _git(cache, ["merge-base", "--is-ancestor", baseline, head], environment, allow_failure=True).returncode:
                raise ValueError("Repository history changed or base is unavailable; select an explicit ancestor commit before re-analysis")
            if baseline == head:
                state.update(lastAttemptAt=attempted, lastSuccessAt=attempted, lastError="", warnings=["No new commits since the last successful analysis."])
                _persist(context, state)
                return impact_view(context)
            existing = next((row for row in state["analyses"] if row["base"] == baseline and row["head"] == head and row["branch"] == source["branch"]), None)
            if existing:
                state.update(cursor=head, lastAttemptAt=attempted, lastSuccessAt=attempted, lastError="", warnings=[])
                _persist(context, state)
                return impact_view(context)
            changed = _git(cache, ["diff", "--name-status", "-z", "--no-renames", baseline, head, "--"], environment).stdout.decode("utf-8", errors="replace").split("\0")
            files = [{"path": changed[index + 1], "status": changed[index]} for index in range(0, len(changed) - 1, 2)]
            commit_data = _git(cache, ["log", "--format=%H%x00%s%x00", f"{baseline}..{head}", "--"], environment).stdout.decode("utf-8", errors="replace").split("\0")
            commits = [{"sha": commit_data[index].strip(), "subject": commit_data[index + 1]} for index in range(0, len(commit_data) - 1, 2)]
            diff_preview, diff_truncated = _diff_preview(cache, baseline, head, environment)
            matches, unmapped = [], []
            for changed_file in files:
                path = changed_file["path"]
                rows = [row for row in mappings if fnmatch.fnmatchcase(path, row["pattern"])]
                if rows:
                    references = {field: sorted({identity for row in rows for identity in row[field]}) for field in _ID_FIELDS}
                    matches.append({"path": path, **_expand(references, assets), "source": "mapping", "rationale": ", ".join(row["pattern"] for row in rows)})
                else:
                    unmapped.append(path)
            analysis = {"id": "impact-" + uuid.uuid4().hex[:16], "base": baseline, "head": head, "branch": source["branch"], "createdAt": attempted,
                        "delayed": bool(delayed), "commits": commits, "files": files, "matches": matches, "unmapped": unmapped, "suggestions": [],
                        "diffPreview": diff_preview, "diffTruncated": diff_truncated,
                        "summary": f"{len(commits)} commits, {len(files)} changed files, {len(unmapped)} files need Agent analysis",
                        "status": "pending-agent" if unmapped else "complete"}
            analysis = _redact_remote(analysis, secrets)
            preview = analysis["diffPreview"].encode("utf-8")
            if len(preview) > 65_536:
                analysis["diffPreview"] = preview[:65_536].decode("utf-8", errors="ignore")
                analysis["diffTruncated"] = True
            plan = _plan(analysis, assets)
        except (ValueError, OSError, subprocess.TimeoutExpired) as exc:
            state.update(lastAttemptAt=attempted, lastError=_redact_remote(str(exc), secrets), warnings=[])
            _persist(context, state)
            return impact_view(context)
        state["analyses"].insert(0, analysis)
        state["plans"].insert(0, plan)
        state.update(cursor=head, lastAttemptAt=attempted, lastSuccessAt=attempted, lastError="", warnings=warnings)
        _persist(context, state)
    return impact_view(context)


def save_suggestions(context, analysis_id: str, suggestions: list[dict[str, Any]]) -> dict[str, Any]:
    assets = _assets(context)
    with _locked(context) as state:
        analysis = next((row for row in state["analyses"] if row["id"] == analysis_id), None)
        if not analysis:
            raise ValueError("Unknown impact analysis")
        plan = next((row for row in state["plans"] if row["analysisId"] == analysis_id), None)
        if plan and plan["status"] != "draft":
            raise ValueError("Only draft plans accept Agent suggestions")
        if not isinstance(suggestions, list):
            raise ValueError("suggestions must contain an array")
        result, seen = [], set()
        for row in suggestions:
            if not isinstance(row, dict) or row.get("path") not in analysis["unmapped"] or row["path"] in seen:
                raise ValueError("Suggestion must reference a unique unmapped changed file")
            rationale = row.get("rationale", "")
            if not isinstance(rationale, str) or not rationale.strip():
                raise ValueError("Agent suggestion requires a rationale")
            references = _references(row, assets)
            if not any(references.values()):
                raise ValueError("Agent suggestion requires an asset reference")
            result.append({"path": row["path"], **_expand(references, assets), "source": "agent", "rationale": rationale.strip()})
            seen.add(row["path"])
        analysis["suggestions"] = result
        analysis["status"] = "complete" if set(analysis["unmapped"]) <= seen else "pending-agent"
        if plan:
            rebuilt = _plan(analysis, assets)
            for key in [*_ID_FIELDS, "manualCaseIds"]:
                plan[key] = rebuilt[key]
        _persist(context, state)
    return impact_view(context)


def save_plan(context, payload: dict[str, Any], expected_revision: str = "") -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ValueError("Plan must contain an object")
    assets = _assets(context)
    with _locked(context, expected_revision or payload.get("expectedRevision", "")) as state:
        plan = next((row for row in state["plans"] if row["id"] == payload.get("id")), None)
        if not plan:
            raise ValueError("Unknown test plan")
        status = payload.get("status", plan["status"])
        if status not in {"draft", "reviewed", "archived"}:
            raise ValueError("Invalid plan status")
        if plan["status"] == "archived" and status != "archived":
            raise ValueError("Archived test plans cannot be reopened")
        analysis = next((row for row in state["analyses"] if row["id"] == plan["analysisId"]), None)
        if status == "reviewed" and (not analysis or analysis["status"] != "complete"):
            raise ValueError("Resolve unmapped code changes before reviewing the test plan")
        refs = _references({**plan, **payload}, assets)
        manual = _ids(payload.get("manualCaseIds", plan["manualCaseIds"]), "manualCaseIds")
        if set(manual) - set(assets["manual"]):
            raise ValueError("Unknown manualCaseIds")
        if set(refs["caseIds"]) - set(assets["automatic"]):
            raise ValueError("Plan caseIds must reference executable automation assets")
        name, notes = payload.get("name", plan["name"]), payload.get("notes", plan["notes"])
        if not isinstance(name, str) or not name.strip() or not isinstance(notes, str):
            raise ValueError("Plan name and notes must contain text")
        version = payload.get("version", plan["version"])
        if not isinstance(version, str) or not version.strip() or len(version.strip()) > 200:
            raise ValueError("Plan version must contain 1 to 200 characters")
        version = version.strip()
        changed = (any(refs[field] != plan[field] for field in _ID_FIELDS)
                   or manual != plan["manualCaseIds"] or name.strip() != plan["name"]
                   or notes != plan["notes"] or version != plan["version"])
        if plan["status"] == "reviewed" and status == "reviewed" and changed:
            raise ValueError("Plan content changed; save as draft and review it again")
        plan.update(**refs, manualCaseIds=manual, name=name.strip(), notes=notes, version=version, status=status)
        plan["reviewedAt"] = _now() if status == "reviewed" else ""
        _persist(context, state)
    return impact_view(context)
