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
        raise ValueError("影响分析资产（impact.json）必须是一个对象")
    for key in ("mappings", "analyses", "plans"):
        if not isinstance(content.get(key, []), list):
            raise ValueError(f"影响分析资产的 {key} 必须是数组")
    if not isinstance(content.get("source", {}), dict):
        raise ValueError("影响分析资产里的远端仓库配置必须是一个对象")
    state.update(content)
    state["source"] = {**_default(context)["source"], **content.get("source", {})}
    scan_path = _scan_path(context)
    if scan_path and scan_path.exists():
        scan = load_data(scan_path)
        if not isinstance(scan, dict):
            raise ValueError("宿主扫描状态必须是一个对象")
        state.update({key: scan[key] for key in _SCAN_FIELDS if key in scan})
    # revision 只覆盖用户可见的资产内容。宿主扫描游标(cursor/lastError)由后台写入，
    # 若计入 revision，后台每完成一次每日检查都会让页面手里的 revision 失效，
    # 用户随后点「保存配置」就会随机撞上 Impact revision conflict。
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
            raise ValueError("影响分析资产正忙（busy）：分析、保存或检查尚未完成，请稍后重试。") from exc
        try:
            state, revision = _load(context)
            if expected_revision and expected_revision != revision:
                raise ValueError("影响分析版本冲突（revision conflict）：后台刚更新过数据，请刷新页面后重试保存。")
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


def plan_run_projection(context) -> dict[str, dict[str, Any]]:
    """从运行归档派生计划的 runIds 与最近一次执行；不写资产、不推进 revision。"""
    from runner.artifacts import inspect_run
    output = context.output_dir
    if not output.exists():
        return {}
    groups: dict[str, list[dict[str, Any]]] = {}
    for path in output.rglob("run-manifest.json"):
        try:
            manifest = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if not isinstance(manifest, dict):
            continue
        plan_id = manifest.get("plan_id")
        identity = manifest.get("identity") or {}
        run_id = identity.get("run_id") if isinstance(identity, dict) else ""
        if not isinstance(plan_id, str) or not plan_id or not isinstance(run_id, str) or not run_id:
            continue
        try:
            modified = path.stat().st_mtime_ns
        except OSError:
            continue
        groups.setdefault(plan_id, []).append({"directory": path.parent, "runId": run_id,
                                                "state": str(manifest.get("state") or ""), "modified": modified})
    projection: dict[str, dict[str, Any]] = {}
    for plan_id, rows in groups.items():
        rows.sort(key=lambda row: (row["modified"], row["runId"]), reverse=True)
        newest = rows[0]
        inspection = inspect_run(newest["directory"], expected={"project": context.project_id})
        projection[plan_id] = {
            "runIds": [row["runId"] for row in rows[:20]],
            "latestRun": {"runId": newest["runId"], "state": newest["state"],
                          "archiveComplete": inspection["archive_complete"], "effectivePass": inspection["effective_pass"]},
        }
    return projection


def with_plan_runs(context, view: dict[str, Any]) -> dict[str, Any]:
    """计划视图返回前的投影；只改内存响应，不落盘。"""
    projection = plan_run_projection(context)
    for plan in view.get("plans") or []:
        rows = projection.get(str(plan.get("id") or ""))
        plan["runIds"] = rows["runIds"] if rows else []
        plan["latestRun"] = rows["latestRun"] if rows else None
    return view


def _source(value: Any) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise ValueError("远端仓库配置必须是一个对象")
    if any(key.lower() in {"token", "password", "secret", "authorization"} for key in value):
        raise ValueError("远端仓库配置只接受凭据引用：令牌请在上方「加密令牌」区保存，不要写进仓库配置")
    url = value.get("url", "")
    if not isinstance(url, str) or not url.strip() or any(ord(char) < 32 for char in url):
        raise ValueError("远端 Git URL 必填：请填写 HTTP/HTTPS 的远端仓库地址")
    url = url.strip()
    try:
        parsed = urlsplit(url)
        valid = parsed.scheme in {"http", "https"} and bool(parsed.hostname)
        if os.environ.get("dev_workbench_ALLOW_FILE_REMOTE") == "1":
            valid = valid or parsed.scheme == "file" and not parsed.netloc
        if not valid or parsed.username or parsed.password or parsed.query or parsed.fragment:
            raise ValueError("远端仓库地址无效")
        parsed.port
    except ValueError as exc:
        raise ValueError("请使用不含内嵌账号、查询参数或锚点的远端 Git URL") from exc
    branch = value.get("branch", "main")
    if not isinstance(branch, str) or not branch or branch.startswith(("-", "/")) or branch.endswith(("/", ".", ".lock")) or re.search(r"[\s~^:?*\[\\\x00-\x1f]", branch) or any(part in branch for part in ("..", "@{", "//")):
        raise ValueError("跟踪分支不合法：不能为空、不能以 - 或 / 开头，也不能包含空格或 ~ ^ : ? * [ \\ 等字符")
    credential = value.get("credentialId", "")
    if not isinstance(credential, str) or len(credential) > 200 or any(ord(char) < 32 for char in credential):
        raise ValueError("凭据引用不合法")
    schedule = value.get("scheduleTime", "09:00")
    if not isinstance(schedule, str) or not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", schedule):
        raise ValueError("每日检查时间必须是 HH:MM（例如 09:00）")
    enabled = value.get("scheduleEnabled", False)
    if not isinstance(enabled, bool):
        raise ValueError("每日检查开关必须是布尔值")
    return {"url": url, "branch": branch, "credentialId": credential, "scheduleEnabled": enabled, "scheduleTime": schedule}


def _assets(context) -> dict[str, Any]:
    from dev_workbench.assets import asset_view
    view = asset_view(context)
    catalog = load_catalog(context.project_dir)
    for field, rows in (("requirement_id", catalog.requirements), ("case_id", catalog.cases)):
        identities = [row.get(field) for row in rows]
        if len(identities) != len(set(identities)):
            raise ValueError(f"{field} 存在重复编号，无法可靠分析影响范围")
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
            raise ValueError("自动化资产不合法，无法分析影响范围：" + "；".join(automation["errors"]))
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
            raise ValueError(f"{identity} 引用了不存在的资产编号：{'、'.join(sorted(missing))}")
    return {"view": view, "automatic": automatic, "relations": relations, "apiModules": api_modules,
            "manual": {row["caseId"]: row["module"] for row in view["functionalCases"]},
            "moduleIds": {row["id"] for row in view["modules"]}, "requirementIds": {row["id"] for row in view["requirements"]},
            "caseIds": set(automatic) | {row["caseId"] for row in view["functionalCases"]}, "apiIds": apis}


def _ids(value: Any, label: str) -> list[str]:
    if value is None:
        return []
    if not isinstance(value, list) or any(not isinstance(item, str) or not item.strip() for item in value):
        raise ValueError(f"{label} 必须是编号数组")
    return list(dict.fromkeys(item.strip() for item in value))


def _references(value: dict[str, Any], assets: dict[str, Any]) -> dict[str, list[str]]:
    result = {}
    for field in _ID_FIELDS:
        result[field] = _ids(value.get(field), field)
        missing = sorted(set(result[field]) - assets[field])
        if missing:
            raise ValueError(f"{field} 引用了不存在的编号：{'、'.join(missing)}")
    return result


def _mappings(value: Any, assets: dict[str, Any]) -> list[dict[str, Any]]:
    if not isinstance(value, list):
        raise ValueError("影响映射必须是 JSON 数组")
    result = []
    for row in value:
        if not isinstance(row, dict):
            raise ValueError("影响映射的每一条规则必须是对象")
        pattern = row.get("pattern")
        if not isinstance(pattern, str) or not pattern.strip() or pattern.startswith(("/", "\\")) or ".." in pattern.split("/") or any(ord(char) < 32 for char in pattern):
            raise ValueError("影响映射的路径规则必须是仓库内相对 glob（例如 src/auth/**）")
        references = _references(row, assets)
        if not any(references.values()):
            raise ValueError("影响映射的每条规则至少要关联一个模块、需求、用例或接口")
        result.append({"pattern": pattern, **references})
    return result


def configure_source(context, payload: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ValueError("仓库配置必须是一个对象")
    assets = _assets(context)
    with _locked(context, payload.get("expectedRevision", "")) as state:
        previous = state["source"]
        if "source" in payload:
            incoming = payload["source"]
            if not isinstance(incoming, dict):
                raise ValueError("远端仓库配置必须是一个对象")
        else:
            incoming = {key: value for key, value in payload.items() if key in previous}
        merged = {**previous, **incoming}
        if not merged.get("credentialId") and merged.get("url", "") == previous.get("url", ""):
            # 页面保存仓库配置时不回传凭据引用（令牌只存在系统凭据库里）。
            # 地址没变就沿用已绑定的凭据，否则每次「保存配置」都会把令牌绑定擦掉，
            # 用户明明保存过令牌，分析却永远拿不到它。
            merged["credentialId"] = previous.get("credentialId", "")
        source = _source(merged)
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


def bind_credential(context, credential_id: str) -> dict[str, Any]:
    """把已存进系统凭据库的令牌引用记到仓库配置上。

    令牌本身只存在系统凭据库里，资产里只留引用；没有这一步，分析时
    读不到 token，远端私有仓库取不到内容。
    """
    if not isinstance(credential_id, str) or not credential_id.strip() or len(credential_id) > 200:
        raise ValueError("凭据引用不合法")
    with _locked(context) as state:
        if not state["source"].get("url"):
            raise ValueError("请先保存远端仓库配置，再保存该仓库的令牌")
        state["source"] = {**state["source"], "credentialId": credential_id.strip()}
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
            raise ValueError("Git 凭据不合法")
        if not isinstance(username, str) or any(ord(char) < 32 or char == ":" for char in username):
            raise ValueError("Git 凭据用户名不合法")
        encoded = base64.b64encode(f"{username or 'x-access-token'}:{token}".encode()).decode("ascii")
        configuration.append((f"http.{url}.extraheader", f"Authorization: Basic {encoded}"))
    environment["GIT_CONFIG_COUNT"] = str(len(configuration))
    for index, (key, value) in enumerate(configuration):
        environment[f"GIT_CONFIG_KEY_{index}"] = key
        environment[f"GIT_CONFIG_VALUE_{index}"] = value
    return environment


def _git_secrets(environment: dict[str, str]) -> tuple[str, ...]:
    """Authorization headers configured for this one git call, so they can be redacted."""
    values = [value for key, value in environment.items() if key.startswith("GIT_CONFIG_VALUE_")]
    return tuple(dict.fromkeys(value for value in values if value))


def _git(cache: Path, arguments: list[str], environment: dict[str, str], allow_failure: bool = False) -> subprocess.CompletedProcess:
    process = subprocess.run(["git", "--git-dir", str(cache), *arguments], env=environment, capture_output=True, timeout=120)
    if process.returncode and not allow_failure:
        # Git errors may echo URLs/headers from remote servers: redact, then keep only the last line
        # so "远端没有 main 分支" and "TLS 握手失败" do not collapse into the same message.
        detail = _redact_remote(process.stderr.decode("utf-8", errors="replace").strip(), _git_secrets(environment))
        detail = " ".join(str(detail).split())[-200:]
        suffix = f"：{detail}" if detail else "：请检查仓库地址、凭据与跟踪分支"
        raise ValueError(f"拉取远端仓库失败（git {arguments[0]} 退出码 {process.returncode}）{suffix}")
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


def _branch_name(value: Any) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ValueError("分析分支不能为空")
    branch = value.strip()
    if branch.startswith(("-", "/")) or branch.endswith(("/", ".", ".lock")) or re.search(r"[\s~^:?*\[\\\x00-\x1f]", branch) or any(part in branch for part in ("..", "@{", "//")):
        raise ValueError("分析分支不合法：不能以 - 或 / 开头，也不能包含空格或 ~ ^ : ? * [ \\ 等字符")
    return branch


def analyze(context, cache_root: str | Path, token: str = "", base: str = "", delayed: bool = False,
            username: str = "x-access-token", expected_remote: str = "", branch_override: str = "") -> dict[str, Any]:
    secrets = tuple(dict.fromkeys(value for value in (token, quote(token, safe=""),
                    base64.b64encode(f"{username or 'x-access-token'}:{token}".encode()).decode("ascii")) if token and value))
    with _locked(context) as state:
        attempted = _now()
        try:
            source = _source(state["source"])
            if expected_remote and source["url"] != expected_remote:
                raise ValueError("分析期间远端仓库配置已变化，请刷新后重试")
            target_branch = _branch_name(branch_override) if branch_override else source["branch"]
            assets = _assets(context)
            mappings = _mappings(state["mappings"], assets)
            environment = _environment(token, source["url"], username)
            identity = hashlib.sha256(f"{context.project_dir.resolve()}\n{source['url']}\n{target_branch}".encode()).hexdigest()
            cache = Path(cache_root).resolve() / (identity + ".git")
            cache.mkdir(parents=True, exist_ok=True)
            if not (cache / "HEAD").is_file():
                initialized = subprocess.run(["git", "init", "--bare", "--template=", str(cache)], env=environment, capture_output=True, timeout=30)
                if initialized.returncode:
                    raise ValueError("无法初始化只读 Git 缓存目录")
            _git(cache, ["fetch", "--no-tags", "--no-recurse-submodules", source["url"], f"+refs/heads/{target_branch}:refs/heads/analysis"], environment)
            head = _git(cache, ["rev-parse", "--verify", "refs/heads/analysis^{commit}"], environment).stdout.decode().strip()
            if not _SHA.fullmatch(head):
                raise ValueError("远端返回的提交号不合法")
            baseline = base or state["cursor"]
            if baseline and not _SHA.fullmatch(baseline):
                raise ValueError("比较起点必须是完整的提交 SHA")
            warnings = []
            if not baseline:
                parents = _git(cache, ["rev-list", "--parents", "-n", "1", head], environment).stdout.decode().split()[1:]
                if not parents:
                    state.update(cursor=head, lastAttemptAt=attempted, lastSuccessAt=attempted, lastError="",
                                 warnings=["仓库只有一个根提交，已建立基线；产生新提交后会生成版本测试计划。"])
                    _persist(context, state)
                    return impact_view(context)
                baseline = parents[0]
                warnings.append("首次分析以最新提交与其第一个父提交比较；要分析更早的历史，请指定比较起点。")
            if _git(cache, ["merge-base", "--is-ancestor", baseline, head], environment, allow_failure=True).returncode:
                raise ValueError("仓库历史已变化或比较起点不可用；请先选择一个可用的祖先提交再分析")
            if baseline == head:
                state.update(lastAttemptAt=attempted, lastSuccessAt=attempted, lastError="", warnings=["上次成功分析之后没有新提交。"])
                _persist(context, state)
                return impact_view(context)
            fingerprint = hashlib.sha256(json.dumps(mappings, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()
            same_range = next((row for row in state["analyses"]
                               if row["base"] == baseline and row["head"] == head and row["branch"] == target_branch), None)
            if same_range and same_range.get("mappingFingerprint") == fingerprint:
                state.update(cursor=head, lastAttemptAt=attempted, lastSuccessAt=attempted, lastError="", warnings=[])
                _persist(context, state)
                return impact_view(context)
            if same_range:
                warnings.append("影响映射已更新，已按最新映射重新分析同一提交范围。")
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
            analysis = {"id": "impact-" + uuid.uuid4().hex[:16], "base": baseline, "head": head, "branch": target_branch, "createdAt": attempted,
                        "mappingFingerprint": fingerprint,
                        "delayed": bool(delayed), "commits": commits, "files": files, "matches": matches, "unmapped": unmapped, "suggestions": [],
                        "diffPreview": diff_preview, "diffTruncated": diff_truncated,
                        "summary": f"{len(commits)} 个提交、{len(files)} 个变更文件、{len(unmapped)} 个文件待 Agent 分析",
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
            raise ValueError("未找到该提交影响分析")
        plan = next((row for row in state["plans"] if row["analysisId"] == analysis_id), None)
        if plan and plan["status"] != "draft":
            raise ValueError("只有草稿状态的版本测试计划可以接收 Agent 建议")
        if not isinstance(suggestions, list):
            raise ValueError("Agent 建议必须是 JSON 数组")
        result, seen = [], set()
        for row in suggestions:
            if not isinstance(row, dict) or row.get("path") not in analysis["unmapped"] or row["path"] in seen:
                raise ValueError("每条 Agent 建议只能引用一个尚未关联的变更文件")
            rationale = row.get("rationale", "")
            if not isinstance(rationale, str) or not rationale.strip():
                raise ValueError("Agent 建议必须填写理由")
            references = _references(row, assets)
            if not any(references.values()):
                raise ValueError("Agent 建议必须关联模块、需求、用例或接口")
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
        raise ValueError("版本测试计划必须是一个对象")
    assets = _assets(context)
    with _locked(context, expected_revision or payload.get("expectedRevision", "")) as state:
        plan = next((row for row in state["plans"] if row["id"] == payload.get("id")), None)
        if not plan:
            raise ValueError("未找到该版本测试计划")
        status = payload.get("status", plan["status"])
        if status not in {"draft", "reviewed", "archived"}:
            raise ValueError("版本测试计划状态不合法")
        if plan["status"] == "archived" and status != "archived":
            raise ValueError("已归档的版本测试计划不能重新开启")
        analysis = next((row for row in state["analyses"] if row["id"] == plan["analysisId"]), None)
        if status == "reviewed" and (not analysis or analysis["status"] != "complete"):
            raise ValueError("请先处理未关联的代码变更，再审阅版本测试计划")
        refs = _references({**plan, **payload}, assets)
        manual = _ids(payload.get("manualCaseIds", plan["manualCaseIds"]), "manualCaseIds")
        if set(manual) - set(assets["manual"]):
            raise ValueError("手工功能用例编号不存在")
        if set(refs["caseIds"]) - set(assets["automatic"]):
            raise ValueError("计划里的自动化用例必须来自可执行的自动化资产")
        name, notes = payload.get("name", plan["name"]), payload.get("notes", plan["notes"])
        if not isinstance(name, str) or not name.strip():
            raise ValueError("版本测试计划名称不能为空")
        if not isinstance(notes, str):
            raise ValueError("版本测试计划备注必须是文本，可以留空")
        version = payload.get("version", plan["version"])
        if not isinstance(version, str) or not version.strip() or len(version.strip()) > 200:
            raise ValueError("版本号 version 必须为 1 至 200 个字符")
        version = version.strip()
        changed = (any(refs[field] != plan[field] for field in _ID_FIELDS)
                   or manual != plan["manualCaseIds"] or name.strip() != plan["name"]
                   or notes != plan["notes"] or version != plan["version"])
        if plan["status"] == "reviewed" and status == "reviewed" and changed:
            raise ValueError("计划内容已变更：请先保存草稿，再重新审阅（review it again）")
        plan.update(**refs, manualCaseIds=manual, name=name.strip(), notes=notes, version=version, status=status)
        plan["reviewedAt"] = _now() if status == "reviewed" else ""
        _persist(context, state)
    return impact_view(context)
