from __future__ import annotations

import re
import shutil
import sys
from pathlib import Path
from typing import Any

from .io import load_data, write_yaml
from .ledger_io import DEFAULT_LEDGER_HEADER, dump_ledger_text

# 本模块可被直接导入（不经 dev_workbench 包），因此自带运行时路径引导，
# 与 dev_workbench/__init__.py 保持一致。
_RUNTIME_ROOT = Path(__file__).resolve().parent.parent
for _directory in (_RUNTIME_ROOT, _RUNTIME_ROOT / "core"):
    if str(_directory) not in sys.path:
        sys.path.insert(0, str(_directory))

# ---------------------------------------------------------------------------
# 项目上下文：唯一真相源在 ``core/runner/project.py``。
#
# 本模块只负责「项目生成与自检」（init_project / doctor / 占位符扫描）；
# 清单解析、项目根解析（project.root）与路径包含性校验统一由 runner 提供，
# 避免两份实现随迭代产生分歧。
# ---------------------------------------------------------------------------
from runner.project import (  # noqa: E402  (依赖上面的 sys.path 引导)
    CURRENT_SCHEMA_VERSION,
    MANIFEST_NAME,
    SUPPORTED_SCHEMA_VERSION,
    SUPPORTED_SCHEMA_VERSIONS,
    WORKSPACE_NAME,
    ProjectContext,
    _resolve_from,
    load_manifest,
    load_workspace,
    project_context,
    resolve_project,
    workspace_projects,
)

# ---------------------------------------------------------------------------
# 占位符检测：context-aware，避免 `<模块>` / `<场景>` 这类路径 token 被误判。
#
# 背景：模板 `_template/docs/PROJECT.md` 大量使用 `<token>` 形式：
#   - 路径示例：`<模块>` / `<场景>` / `<子流程>` / `<project-name>` / `<PAY>` 是
#     模板里的目录/常量占位，用户一看就知道"替换为路径或标识"
#   - 真实占位：`<系统名与一句话描述>` / `<待业务确认>` / `<人/联系方式>` 是
#     自然语言描述，用户要"写一段话"
#
# 启发式：路径 token 特征 = 单 token（无空格 / 标点）+ 字符数受限（≤ 4 CJK 或
# Latin 标识符）。真实占位通常带空格、连接词、标点或更长。修正后用户填完所有
# 业务字段即可让 WARN 清零，不必再为 `<模块>` 这类模板标识烦恼。
# ---------------------------------------------------------------------------
_PLACEHOLDER_RE = re.compile(r"<[^>\r\n]+>")
_PATH_TOKEN_CJK_RE = re.compile(r"^[\u4e00-\u9fff]{1,4}$")
_PATH_TOKEN_LATIN_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_\-]{0,15}$")
# 这些出现在 token 内部则强制判为"真占位"，不视作路径
_REAL_PLACEHOLDER_FLAGS = ("待", "未", "暂无", "占位", "TODO", "TBD")
_YAML_COMMENT_PREFIXES = ("#", "//")


def _is_real_placeholder(token: str) -> bool:
    """判断 `<...>` 是否为真占位（待用户写一段内容），而非路径 token。

    True  → 报告给用户
    False → 静默忽略（路径示例 / 模板标识）
    """
    inner = token[1:-1]
    if not inner:
        return False
    # 含空格 / 标点 → 自然语言
    if any(ch in inner for ch in " \t\n,，.。;；:/\\[]{}()!?*"):
        return True
    # 含"待 / 未 / 暂无 / 占位 / TODO / TBD" → 真占位
    for flag in _REAL_PLACEHOLDER_FLAGS:
        if flag in inner:
            return True
    # 纯 CJK 1-4 字 → 路径 token
    if _PATH_TOKEN_CJK_RE.match(inner):
        return False
    # 纯 Latin 标识符 → 路径 token
    if _PATH_TOKEN_LATIN_RE.match(inner):
        return False
    # 其他（混合 / 超长 CJK / 含数字开头 Latin 标识符等）→ 真占位
    return True


def _line_is_yaml_comment(line: str) -> bool:
    """判断单行是否为 yaml / 配置文件注释。"""
    stripped = line.lstrip()
    return any(stripped.startswith(prefix) for prefix in _YAML_COMMENT_PREFIXES)


def find_unresolved_placeholders(text: str) -> list[str]:
    """扫描文本，列出所有"真占位"（排除 yaml 注释行 + 路径 token）。

    返回去重、按文件出现顺序排列的占位符列表。
    """
    placeholders: list[str] = []
    seen: set[str] = set()
    for line in text.splitlines():
        if _line_is_yaml_comment(line):
            continue
        for match in _PLACEHOLDER_RE.finditer(line):
            token = match.group(0)
            if token in seen:
                continue
            if not _is_real_placeholder(token):
                continue
            seen.add(token)
            placeholders.append(token)
    return placeholders


def _replace_placeholders(root: Path, project_id: str, name: str, prefix: str) -> None:
    replacements = {
        "<project-name>": project_id,
        "<系统名与一句话描述>": name,
        "<PAY>": prefix,
        "<PRJ>": prefix,
    }
    for path in root.rglob("*"):
        if not path.is_file() or path.suffix.lower() not in {".md", ".yaml", ".yml", ".py", ".example"}:
            continue
        text = path.read_text(encoding="utf-8")
        changed = text
        for old, new in replacements.items():
            changed = changed.replace(old, new)
        if changed != text:
            path.write_text(changed, encoding="utf-8")


# ---------------------------------------------------------------------------
# prefix 规则：唯一真相源。
#
# ``init_project``（校验器）与 ``dev_workbench.projects.create_project``（生成器）
# 必须共用同一套规则，否则生成出来的项目永远写不出合规的 requirement_id /
# ac_id（``workbench.catalog`` 的正则会以 prefix + "-" 做起点校验）。
#
# 允许下划线：项目 id 含 ``-`` 时会生成 ``XJ_OAMS`` 这类前缀，不允许下划线就
# 会形成"生成器造出校验器拒绝的 prefix"的死锁。
# ---------------------------------------------------------------------------
PREFIX_RE = re.compile(r"[A-Z][A-Z0-9_]{1,15}")
PROJECT_ID_RE = re.compile(r"[a-z0-9][a-z0-9._-]*", re.I)


def derive_prefix(project_id: str) -> str:
    """从项目 id 派生合规 prefix；与 ``PREFIX_RE`` 保持同一套规则。

    非 ``[A-Z0-9_]`` 的字符一律替换为 ``_``，超长截断，首字符非字母时补 ``P_``，
    最后补齐到 2 位。返回的字符串保证能通过 ``PREFIX_RE`` 校验。
    """
    prefix = re.sub(r"[^A-Z0-9_]", "_", project_id.upper())[:15]
    if not prefix or not prefix[0].isalpha():
        prefix = "P_" + prefix[:13]
    return prefix.ljust(2, "_")


def init_project(template: Path | None, target: Path, project_id: str, name: str, prefix: str, source_repo: str | None, *,
                 empty: bool = False, project_root: str | None = None) -> Path:
    if not PROJECT_ID_RE.fullmatch(project_id):
        raise ValueError("project id 只能使用字母、数字、点、下划线和中划线")
    if not PREFIX_RE.fullmatch(prefix):
        raise ValueError("prefix 必须为 2-16 位大写字母、数字或下划线")
    target = target.resolve()
    if target.exists() and any(target.iterdir()):
        raise FileExistsError(f"目标目录非空，拒绝覆盖: {target}")
    target.mkdir(parents=True, exist_ok=True)
    for item in (() if empty else template.resolve().iterdir()):
        if item.name == "__pycache__":
            continue
        destination = target / item.name
        if item.is_dir():
            shutil.copytree(item, destination, ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
        else:
            shutil.copy2(item, destination)
    _replace_placeholders(target, project_id, name, prefix)
    manifest = {
        "schema_version": CURRENT_SCHEMA_VERSION,
        "project": {"id": project_id, "name": name, "prefix": prefix},
        "source": {"repo": source_repo or "<被测源码仓库路径>", "default_branch": "main"},
        "execution": {
            "test_entry": "testcases", "suites": {"api": "testcases", "workflow": "testcases/workflows", "ui": "testcases/ui", "perf": "testcases/perf"},
            "default_suite": "api", "default_env": "test", "default_level": "all" if empty else "P0", "default_report": "json",
        },
        "output": {"directory": "reports", "retention": {"mode": "manual", "keep_all": True, "sort_by": "run_id"}},
        "data": {"directory": "test_data"},
        "assets": {
            "requirements": "docs/功能模块/requirements.yaml",
            "defects": "docs/功能模块/defects.yaml",
            "quality_gates": "docs/功能模块/quality-gates.yaml",
            "pretest": "docs/功能模块/pretest.yaml",
            "cases": "testcases",
            "designs": "docs/功能模块",
        },
    }
    if project_root is not None:
        manifest["project"]["root"] = project_root
    if empty:
        manifest["source"] = {"remote": {"url": "", "branch": "main"}}
        manifest["assets"].update(apis="automation/apis.yaml", api_cases="automation/api-cases.yaml", scenarios="automation/scenarios.yaml")
        for directory in ("testcases", "testcases/workflows", "testcases/ui", "testcases/perf", "test_data",
                          "docs/功能模块", "automation", "reports"):
            (target / directory).mkdir(parents=True, exist_ok=True)
        for field, value in (("requirements", {"modules": [], "requirements": []}), ("defects", {"defects": []}),
                             ("quality_gates", {}), ("pretest", {}), ("apis", {"apis": []}),
                             ("api_cases", {"apiCases": []}), ("scenarios", {"scenarios": []})):
            path = target / manifest["assets"][field]
            if field == "requirements":
                # 新台账必须带头注释块：audit 与 product-docs 都按这个契约定 FAIL 口径。
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(dump_ledger_text(value, DEFAULT_LEDGER_HEADER), encoding="utf-8")
            else:
                write_yaml(path, value)
        write_yaml(target / "test_data/env-test.yaml", {"http": {"base_url": "${TEST_API_BASE_URL}", "timeout": 10}})
        (target / "conftest.py").write_text(
            '"""The managed CLI supplies the bundled pytest support.\n\n'
            '``utils.project_cases`` binds ``@pytest.mark.case_data(<yaml>)`` modules to\n'
            '``business_case`` parameters. Without it the marker is inert: every YAML case\n'
            'collapses into one pytest item and ``business_case`` is an unknown fixture.\n"""\n'
            'import os\nimport sys\nrunner_root = os.environ.get("TEST_RUNNER_ROOT")\n'
            'if not runner_root:\n    raise RuntimeError("Use dev-workbench managed collect/run")\n'
            'if runner_root not in sys.path:\n    sys.path.insert(0, runner_root)\n'
            'pytest_plugins = ["core.conftest", "utils.project_cases"]\n', encoding="utf-8")
    write_yaml(target / MANIFEST_NAME, manifest)
    return target / MANIFEST_NAME


def register_project(workspace: Path, project_id: str, project_path: Path) -> Path:
    workspace = workspace.resolve()
    workspace_path = workspace if workspace.suffix.lower() in {".yaml", ".yml"} else workspace / WORKSPACE_NAME
    data = load_data(workspace_path, {"schema_version": CURRENT_SCHEMA_VERSION, "projects": {}})
    if not isinstance(data, dict):
        raise ValueError(f"工作区清单格式错误: {workspace_path}")
    data.setdefault("schema_version", SUPPORTED_SCHEMA_VERSION)
    projects = data.setdefault("projects", {})
    if not isinstance(projects, dict):
        raise ValueError("工作区 projects 必须是对象")
    context = project_context(project_path)
    if context.project_id != project_id:
        raise ValueError(f"注册 ID {project_id} 与项目清单 ID {context.project_id} 不一致")
    try:
        stored = str(context.project_dir.relative_to(workspace_path.parent)).replace("\\", "/")
    except ValueError:
        stored = str(context.project_dir)
    existing = projects.get(project_id)
    existing_path = existing.get("path") if isinstance(existing, dict) else existing
    if existing_path and existing_path != stored:
        raise ValueError(f"项目 {project_id} 已注册到 {existing_path}，拒绝静默覆盖")
    projects[project_id] = {"path": stored, "enabled": True}
    write_yaml(workspace_path, data)
    return workspace_path


def doctor(manifest_path: Path, *, env: str | None = None, probe: bool = False) -> dict[str, Any]:
    errors: list[str] = []
    warnings: list[str] = []
    try:
        context = project_context(manifest_path)
    except ValueError as exc:
        return {"status": "FAIL", "project": None, "errors": [str(exc)], "warnings": [], "notes": []}
    data = context.manifest
    required_assets = (data.get("assets") or {})
    for key in ("requirements", "defects", "quality_gates", "pretest", "cases"):
        raw = required_assets.get(key)
        if not isinstance(raw, str) or not raw:
            errors.append(f"assets.{key} 未配置")
            continue
        if not _resolve_from(context.project_dir, raw).exists():
            errors.append(f"assets.{key} 不存在: {raw}")
    if not context.test_entry.exists():
        errors.append(f"execution.test_entry 不存在: {context.test_entry}")
    # 源码入口：source.repo 为可选本地克隆；配置了 source.remote 时本地缺失
    # 只记 notes（远程只读仍可读源码，仅本地白盒 pretest 不可用），不判 WARN。
    source = data.get("source") or {}
    remote = source.get("remote") if isinstance(source.get("remote"), dict) else {}
    remote_url = str((remote or {}).get("url") or "").strip()
    remote_configured = bool(remote_url) and not remote_url.startswith("<")
    notes: list[str] = []
    source_repo = source.get("repo")
    if not source_repo or str(source_repo).startswith("<"):
        if remote_configured:
            notes.append(
                "source.repo 未配置：本地白盒 pretest 不可用（需要时用 --repo 显式指定）；"
                "已登记 source.remote，可远程只读源码"
            )
        else:
            warnings.append("source.repo 尚未填写，Git 白盒预检不可用")
    else:
        resolved_source = _resolve_from(context.project_root, str(source_repo))
        if not resolved_source.exists():
            if remote_configured:
                notes.append(
                    f"source.repo 本地不可访问（{resolved_source}）：本地白盒 pretest 不可用；"
                    "已登记 source.remote，可远程只读源码"
                )
            else:
                warnings.append(f"source.repo 当前不可访问: {resolved_source}")
    env_dir = context.project_dir / "test_data"
    default_env = env or (data.get("execution") or {}).get("default_env", "test")
    if not isinstance(default_env, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]*", default_env):
        errors.append("execution.default_env 必须是非空环境 ID（字母、数字、下划线或中划线）")
    elif not (env_dir / f"env-{default_env}.yaml").exists():
        errors.append(f"缺少 test_data/env-{default_env}.yaml")
    project_doc = context.project_dir / "docs" / "PROJECT.md"
    if not project_doc.exists():
        project_doc = context.project_dir / "PROJECT.md"
    if project_doc.exists():
        placeholders = find_unresolved_placeholders(project_doc.read_text(encoding="utf-8"))
        if placeholders:
            warnings.append(f"PROJECT.md 仍有 {len(placeholders)} 类待填写占位符")
    requirements_file = required_assets.get("requirements")
    if isinstance(requirements_file, str):
        requirements_path = _resolve_from(context.project_dir, requirements_file)
        if requirements_path.exists() and "REQ-SAMPLE" in requirements_path.read_text(encoding="utf-8"):
            warnings.append("requirements.yaml 仍是示例需求，尚未导入真实需求")

    from utils.readiness import environment_readiness
    readiness = environment_readiness(context.project_dir, default_env, probe=probe)
    for check in readiness["checks"]:
        if not check["passed"]:
            errors.append(f"环境 {check['category']}: {check['name']}: {check['detail']}")
    if probe and readiness.get("probe_executed"):
        # 探活已经执行：状态由探活结果决定，不能被 source.repo 等静态提醒拉回「待确认」。
        # 可达 → PASS（除非静态检查本身有错误）；不可达 → FAIL，service 检查的 detail 已在 errors 里。
        status = "FAIL" if errors or readiness.get("status") != "ready" else "PASS"
    else:
        if readiness["status"] == "unverified":
            warnings.append("环境配置静态检查通过，尚未执行 --probe 验证服务可达性")
        status = "FAIL" if errors else ("WARN" if warnings else "PASS")
    return {
        "status": status,
        "environment": readiness,
        "project": context.project_id,
        "manifest": str(context.manifest_path),
        "test_entry": str(context.test_entry),
        "output_dir": str(context.output_dir),
        "errors": errors,
        "warnings": warnings,
        "notes": notes,
    }
