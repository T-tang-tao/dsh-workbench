from __future__ import annotations

import fnmatch
import os
import re
import subprocess
import sys
from datetime import datetime
from pathlib import Path
from typing import Any

from .io import load_data, write_json


RULES = [
    ("WB001", "high", "疑似硬编码密钥", re.compile(r"(?i)(password|passwd|secret|api[_-]?key|token)\s*[:=]\s*['\"][^'\"${<][^'\"]{5,}")),
    ("WB002", "high", "残留 Git 冲突标记", re.compile(r"^(<<<<<<<|=======|>>>>>>>)")),
    ("WB003", "high", "危险的动态/系统命令执行", re.compile(r"\b(eval|exec)\s*\(|shell\s*=\s*True|Runtime\.getRuntime\(\)\.exec")),
    ("WB004", "low", "调试语句进入提交", re.compile(r"\bprint\s*\(|console\.log\s*\(|\bdebugger\s*;")),
]
SOURCE_EXTENSIONS = {".py", ".js", ".jsx", ".ts", ".tsx", ".java", ".go", ".cs", ".kt", ".rb", ".php", ".rs", ".cpp", ".c", ".h"}


def _is_device(path: str) -> bool:
    return any(re.fullmatch(r"CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9]|LPT[1-9]", part.rstrip(" .").split(".")[0], re.IGNORECASE)
               for part in path.replace("\\", "/").split("/"))


def _normalize_rel(path: str) -> list[str]:
    """规范化相对路径为按 ``/`` 切分的 segments。"""
    return path.replace("\\", "/").strip("/").split("/") if path.replace("\\", "/").strip("/") else []


def _glob_match(path: str, pattern: str) -> bool:
    """Glob-style 匹配。

    规则：
      - ``*`` 匹配除 ``/`` 外任意字符序列（fnmatch 单段语义）
      - ``**`` 匹配跨任意级目录（含零级）
      - 其余按 fnmatch 段级处理

    与 ``fnmatch.fnmatch`` 的关键区别：
      ``fnmatch`` 把 ``**`` 当成普通字符串（不跨级），导致 ``**/test_*.py``
      在 root 直接命中的文件（如 ``test_cases.py``）上**不**匹配。本函数
      修正这一行为，让 ``**/test_*.py`` 能匹配 root 下的 ``test_cases.py``
      与 ``sub/dir/test_other.py`` 两种形态。
    """
    parts = _normalize_rel(path)
    pats = _normalize_rel(pattern)
    return _glob_match_segments(parts, pats)


def _glob_match_segments(parts: list[str], pats: list[str]) -> bool:
    if not pats:
        return not parts
    if pats[0] == "**":
        # ``**`` 允许吃掉 0..N 段
        for k in range(len(parts) + 1):
            if _glob_match_segments(parts[k:], pats[1:]):
                return True
        return False
    if not parts:
        return False
    if not fnmatch.fnmatch(parts[0], pats[0]):
        return False
    return _glob_match_segments(parts[1:], pats[1:])


def _git(repo: Path, *args: str, check: bool = True) -> str:
    proc = subprocess.run(
        ["git", "-C", str(repo), *args], capture_output=True, text=True, encoding="utf-8", errors="replace"
    )
    if check and proc.returncode:
        raise RuntimeError(proc.stderr.strip() or f"git {' '.join(args)} 执行失败")
    return proc.stdout


def _exists_ref(repo: Path, ref: str) -> bool:
    proc = subprocess.run(["git", "-C", str(repo), "rev-parse", "--verify", "--quiet", ref], capture_output=True)
    return proc.returncode == 0


def _detect_base(repo: Path, configured: str | None) -> str | None:
    for candidate in [configured, "origin/main", "main", "master", "HEAD^"]:
        if candidate and _exists_ref(repo, candidate):
            return candidate
    return None


def _changed(repo: Path, base: str | None, head: str, include_worktree: bool) -> tuple[list[str], str]:
    if base:
        range_spec = f"{base}...{head}"
        names = _git(repo, "diff", "--name-only", "--diff-filter=ACMR", range_spec).splitlines()
        patch = _git(repo, "diff", "--unified=0", "--no-color", range_spec)
    else:
        names = _git(repo, "diff-tree", "--root", "--no-commit-id", "--name-only", "-r", head).splitlines()
        patch = _git(repo, "show", "--format=", "--unified=0", "--no-color", head)
    if include_worktree:
        for args in (("diff", "--name-only", "--diff-filter=ACMR"), ("diff", "--cached", "--name-only", "--diff-filter=ACMR")):
            names.extend(_git(repo, *args).splitlines())
        patch += _git(repo, "diff", "--unified=0", "--no-color")
        patch += _git(repo, "diff", "--cached", "--unified=0", "--no-color")
        untracked = [p for p in _git(repo, "ls-files", "--others", "--exclude-standard").splitlines() if not _is_device(p)]
        names.extend(untracked)
        for rel in untracked:
            path = repo / rel
            if path.is_file() and path.stat().st_size <= 1_000_000:
                lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
                patch += f"\n+++ b/{rel}\n" + "\n".join(f"+{line}" for line in lines)
    return sorted(set(x.strip().replace("\\", "/") for x in names if x.strip() and not _is_device(x))), patch


def _added_lines(patch: str) -> list[tuple[str, int | None, str]]:
    current = ""
    line_no: int | None = None
    result = []
    for line in patch.splitlines():
        if line.startswith("+++ b/"):
            current = line[6:]
        elif line.startswith("@@"):
            match = re.search(r"\+(\d+)", line)
            line_no = int(match.group(1)) if match else None
        elif line.startswith("+") and not line.startswith("+++"):
            if not _is_device(current):
                result.append((current, line_no, line[1:]))
            if line_no is not None:
                line_no += 1
        elif not line.startswith("-") and line_no is not None:
            line_no += 1
    return result


def _redact(text: str) -> str:
    return re.sub(
        r"(?i)((?:password|passwd|secret|api[_-]?key|token)\s*[:=]\s*['\"])[^'\"]+",
        r"\1***REDACTED***",
        text,
    )[:240]


def _is_test(path: str) -> bool:
    lower = path.lower()
    name = Path(lower).name
    return any(part in lower.split("/") for part in ("test", "tests", "spec", "specs", "__tests__")) or name.startswith("test_") or ".test." in name or ".spec." in name


def _source_files(changed: list[str]) -> list[str]:
    return [path for path in changed if Path(path).suffix.lower() in SOURCE_EXTENSIONS and not _is_test(path)]


def _list_repo_files(repo: Path) -> list[Path]:
    return [p for p in repo.rglob("*") if not _is_device(str(p)) and p.is_file() and ".git" not in p.relative_to(repo).parts]


def _resolve_external_root(repo: Path, root_pattern: str) -> Path | None:
    """Resolve an external root entry. Returns None if path does not exist or is not a directory."""
    if not root_pattern:
        return None
    candidate = Path(root_pattern)
    if not candidate.is_absolute():
        candidate = (repo / candidate).resolve()
    if not candidate.exists() or not candidate.is_dir():
        return None
    return candidate


def _expand_placeholders(text: str, variables: dict[str, str] | None) -> str:
    if not variables:
        return text
    for key, value in variables.items():
        text = text.replace("{" + key + "}", value)
    return text


def _external_tests(
    repo: Path,
    external_specs: list[dict[str, Any]],
    variables: dict[str, str] | None = None,
) -> list[dict[str, Any]]:
    """Match external test files declared on a mapping. Returns one row per root spec.

    A row is {"root": <resolved absolute path>, "label": <original root string>,
              "matches": [<path relative to root>]}."""
    rows: list[dict[str, Any]] = []
    for spec in external_specs or []:
        if not isinstance(spec, dict):
            continue
        original_root = str(spec.get("root", ""))
        expanded_root = _expand_placeholders(original_root, variables)
        root_path = _resolve_external_root(repo, expanded_root)
        if root_path is None:
            continue
        matched: set[str] = set()
        for pattern in spec.get("tests", []) or []:
            if not isinstance(pattern, str):
                continue
            for p in root_path.rglob("*"):
                if _is_device(str(p)) or not p.is_file() or ".git" in p.relative_to(root_path).parts:
                    continue
                rel = str(p.relative_to(root_path)).replace("\\", "/")
                # 用 _glob_match 让 "**/test_*.py" 能命中 root 下的同名文件
                if _glob_match(rel, pattern):
                    matched.add(rel)
        rows.append({"root": str(root_path), "label": expanded_root, "matches": sorted(matched)})
    return rows


def _impact(
    repo: Path,
    source_files: list[str],
    config: dict[str, Any],
    variables: dict[str, str] | None = None,
) -> tuple[list[dict[str, Any]], list[str]]:
    mappings = (config.get("impact") or {}).get("mappings") or []
    rows = []
    unmapped = []
    all_files = [
        str(p.relative_to(repo)).replace("\\", "/")
        for p in _list_repo_files(repo)
    ]
    for source in source_files:
        patterns: list[str] = []
        external_specs: list[dict[str, Any]] = []
        for mapping in mappings:
            if any(_glob_match(source, pat) for pat in mapping.get("source", [])):
                patterns.extend(mapping.get("tests", []))
                for spec in mapping.get("external_test_roots") or []:
                    external_specs.append(spec if isinstance(spec, dict) else {})
        in_repo_tests = sorted({path for path in all_files for pattern in patterns if _glob_match(path, pattern)})
        external_rows = _external_tests(repo, external_specs, variables)
        external_match_count = sum(len(row["matches"]) for row in external_rows)
        impacted = in_repo_tests
        if (not patterns and not external_specs) or (not impacted and external_match_count == 0):
            unmapped.append(source)
        rows.append({
            "source": source,
            "test_patterns": sorted(set(patterns)),
            "external_test_roots": [spec.get("root", "") for spec in external_specs],
            "impacted_tests": impacted,
            "external_impacted_tests": external_rows,
        })
    return rows, unmapped


def _project_dir_for_config(config_dir: Path) -> Path:
    """Find the project root from a config directory without relying on its name."""
    resolved = config_dir.resolve()
    for candidate in (resolved, *resolved.parents):
        if (candidate / "TEST_PROJECT.yaml").is_file():
            return candidate
    return resolved


def _run_commands(repo: Path, config: dict[str, Any], enabled: bool, variables: dict[str, str]) -> list[dict[str, Any]]:
    results = []
    if not enabled:
        return results
    for item in config.get("commands") or []:
        command = item.get("command") if isinstance(item, dict) else None
        name = item.get("name", "unnamed") if isinstance(item, dict) else "invalid"
        if not isinstance(command, list) or not command or not all(isinstance(x, str) for x in command):
            results.append({"name": name, "status": "error", "returncode": -1, "detail": "command 必须是字符串数组", "executed": False})
            continue
        expanded = []
        for argument in command:
            for key, value in variables.items():
                argument = argument.replace("{" + key + "}", value)
            expanded.append(argument)
        try:
            timeout = int(item.get("timeout_seconds", 900))
            if timeout <= 0:
                raise ValueError("timeout_seconds 必须大于零")
        except (TypeError, ValueError) as exc:
            results.append({"name": name, "status": "error", "returncode": -1, "detail": str(exc), "executed": False})
            continue
        child_env = dict(os.environ, PYTHONUTF8="1", PYTHONIOENCODING="utf-8")
        try:
            proc = subprocess.run(expanded, cwd=repo, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout, env=child_env)
            results.append({
                "name": name,
                "status": "pass" if proc.returncode == 0 else "fail",
                "returncode": proc.returncode,
                "executed": True,
                "stdout": proc.stdout[-4000:],
                "stderr": proc.stderr[-4000:],
            })
        except (OSError, subprocess.TimeoutExpired) as exc:
            results.append({"name": name, "status": "error", "returncode": -1, "detail": str(exc), "executed": isinstance(exc, subprocess.TimeoutExpired)})
    return results


def pretest(repo: Path, config_path: Path | None, base: str | None, head: str, include_worktree: bool, run_commands: bool, variables: dict[str, str] | None = None) -> tuple[dict[str, Any], list[str]]:
    repo = repo.resolve()
    if _git(repo, "rev-parse", "--is-inside-work-tree").strip() != "true":
        raise RuntimeError(f"不是 Git 工作区: {repo}")
    config = load_data(config_path, {}) if config_path else {}
    config = config or {}
    detected_base = _detect_base(repo, base or (config.get("git") or {}).get("base"))
    changed, patch = _changed(repo, detected_base, head, include_worktree)
    findings = []
    ignores = set((config.get("scan") or {}).get("ignore_rules") or [])
    for path, line_no, line in _added_lines(patch):
        for rule_id, severity, title, pattern in RULES:
            if rule_id not in ignores and pattern.search(line):
                findings.append({"rule_id": rule_id, "severity": severity, "title": title, "file": path, "line": line_no, "excerpt": _redact(line.strip())})
    source_files = _source_files(changed)
    config_dir = config_path.resolve().parent if config_path else repo
    project_dir = _project_dir_for_config(config_dir)
    resolved_variables: dict[str, str] = {
        "python": sys.executable,
        "repo": str(repo),
        "config_dir": str(config_dir),
        "project_dir": str(project_dir),
        "workspace": str(next((parent for parent in (project_dir, *project_dir.parents) if (parent / "DEV_WORKSPACE.yaml").is_file()), project_dir)),
    }
    if variables:
        resolved_variables.update(variables)
    impact, unmapped = _impact(repo, source_files, config, resolved_variables)
    commands = _run_commands(repo, config, run_commands, resolved_variables)
    gates = config.get("gates") or {}
    failures = []
    high_count = sum(x["severity"] == "high" for x in findings)
    max_high = int(gates.get("max_high_findings", 0))
    if high_count > max_high:
        failures.append(f"高风险白盒发现 {high_count} 项，门禁允许 {max_high} 项")
    if gates.get("require_impact_mapping", True) and unmapped:
        failures.append(f"{len(unmapped)} 个源代码变更没有可执行的影响测试映射")
    if gates.get("require_test_command", True) and run_commands and not commands:
        failures.append("要求执行测试命令，但 pretest.yaml 未配置 commands")
    failed_commands = [x["name"] for x in commands if x["status"] != "pass"]
    if failed_commands:
        failures.append(f"预检命令失败: {', '.join(failed_commands)}")
    executed = any(command.get("executed") is True for command in commands)
    changed_without_source = bool(changed) and not source_files
    gate_status = "FAIL" if failures else ("partial" if changed_without_source else ("PASS" if executed else "advisory"))
    diagnostics = [{"code": "changed_without_source", "detail": "存在变更但无源文件，未验证源代码影响"}] if changed_without_source else []
    report = {
        "generated_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "repo": str(repo), "base": detected_base, "head": head,
        "include_worktree": include_worktree, "changed_files": changed,
        "source_files": source_files, "findings": findings,
        "impact": impact, "unmapped_source_files": unmapped,
        "commands_requested": run_commands, "commands_executed": executed, "commands": commands,
        "diagnostics": diagnostics,
        "gate": {"status": gate_status, "failures": failures},
    }
    return report, failures


def render_markdown(report: dict[str, Any]) -> str:
    lines = [
        "# Git 正式测试前预检报告", "",
        f"门禁：{report['gate']['status']}",
        f"范围：{report['base'] or '<root>'}...{report['head']}",
        f"变更文件：{len(report['changed_files'])}，源代码文件：{len(report['source_files'])}", "",
        f"commands_requested：{str(report.get('commands_requested', False)).lower()}",
        f"commands_executed：{str(report.get('commands_executed', False)).lower()}", "",
        "## 门禁结论", "",
    ]
    lines += [f"- {x}" for x in report["gate"]["failures"]] or [f"- {report['gate']['status']}"]
    if not report.get("commands_executed", False):
        lines.append("- 未执行预检命令；当前仅有扫描与影响分析，缺少命令执行证据。")
    lines += ["", "## 范围诊断", ""]
    lines += [f"- {item['code']}：{item['detail']}" for item in report.get("diagnostics", [])] or ["- 无"]
    lines += ["", "## 白盒发现", "", "| 级别 | 规则 | 位置 | 说明 |", "|---|---|---|---|"]
    for item in report["findings"]:
        lines.append(f"| {item['severity']} | {item['rule_id']} | {item['file']}:{item['line'] or '-'} | {item['title']} |")
    if not report["findings"]:
        lines.append("| - | - | - | 无 |")
    lines += ["", "## 影响测试", "", "| 源文件 | 仓库内命中 | 外部命中 | 合计 |", "|---|---:|---:|---:|"]
    if report["impact"]:
        for item in report["impact"]:
            in_repo = len(item["impacted_tests"])
            ext_count = sum(len(row["matches"]) for row in item.get("external_impacted_tests") or [])
            lines.append(f"| {item['source']} | {in_repo} | {ext_count} | {in_repo + ext_count} |")
    else:
        lines.append("| - | 0 | 0 | 0 |")
    lines += ["", "## 外部影响测试", ""]
    if report["impact"] and any(item.get("external_impacted_tests") for item in report["impact"]):
        lines += ["| 源文件 | 外部根 | 命中文件 |", "|---|---|---|"]
        for item in report["impact"]:
            for ext_row in item.get("external_impacted_tests") or []:
                if not ext_row["matches"]:
                    continue
                for match in ext_row["matches"]:
                    lines.append(f"| {item['source']} | {ext_row['label']} | `{match}` |")
    else:
        lines.append("- 无")
    lines += ["", "## 执行命令", "", "| 名称 | 状态 | 返回码 |", "|---|---|---:|"]
    for item in report["commands"]:
        lines.append(f"| {item['name']} | {item['status']} | {item['returncode']} |")
    if not report["commands"]:
        lines.append("| 未执行（需 --run） | skipped | - |")
    return "\n".join(lines) + "\n"


def write_report(report: dict[str, Any], output: Path) -> Path:
    from workbench.artifacts import publish_report
    return publish_report(output, {"pretest-report.json": report, "pretest-report.md": render_markdown(report)}, category="pretest", gate=report["gate"]["status"])
