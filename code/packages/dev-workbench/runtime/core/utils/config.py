"""环境配置加载（多环境 + 多账号 + 密钥外部化）。

约定：
- 每个环境一个文件：env-<env>.yaml，位于清单定位的测试项目 `test_data/` 下；
- 切换环境：runner 的 --env test|staging|prod；同一份用例靠 env 文件区分地址/账号；
- 敏感值一律写 ${ENV_VAR} 占位，运行期从 OS 环境变量或 .env 文件解析，**绝不落明文**；
- .env 仅作为密钥源（用于 ${VAR} 解析），不会并入配置树，避免配置被密钥污染；
- Agent 在用例里通过 {env.xxx} 引用（如 {env.accounts.admin.token}），不直接读文件。

路径固定为 `<project_dir>/test_data/env-<env>.yaml`，不从 cwd、框架目录或旧项目目录回退。
"""
from __future__ import annotations

import os
import re
from pathlib import Path
from typing import Any, Dict, Optional

try:
    import yaml
except ImportError as e:  # pragma: no cover
    raise ImportError("请安装 pyyaml：pip install pyyaml") from e

from utils.logger import log

_STATE: Dict[str, Any] = {"env": None, "env_name": None, "missing_variables": []}

# 支持 ${VAR} 与 ${VAR:-default}
_ENVVAR = re.compile(r"\$\{([^{}]+)\}")


def _load_dotenv(*roots: Path) -> Dict[str, str]:
    """从多个根目录加载 .env，返回 {KEY: VALUE}（靠后优先）。仅用于 ${VAR} 解析。"""
    secrets: Dict[str, str] = {}
    for root in roots:
        env_file = root / ".env"
        if not env_file.exists():
            continue
        for line in env_file.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, _, val = line.partition("=")
            key, val = key.strip(), val.strip().strip('"').strip("'")
            secrets[key] = val
    return secrets


def _resolve_env_vars(obj: Any, secrets: Dict[str, str], missing: list[str] | None = None) -> Any:
    """递归解析 ${VAR} / ${VAR:-default}。解析顺序：OS 环境变量 > .env > default > 空串。"""
    if isinstance(obj, str):
        def repl(m: "re.Match") -> str:
            token = m.group(1)
            name, sep, default = token.partition(":-")
            val = os.environ.get(name)
            if val is None:
                val = secrets.get(name)
            if val is None:
                if sep:  # 提供了 :-default
                    return default
                log.warning("环境变量 %s 未设置且无可选默认值（${%s}）", name, token)
                if missing is not None and name not in missing:
                    missing.append(name)
                return ""
            return val
        return _ENVVAR.sub(repl, obj)
    if isinstance(obj, list):
        return [_resolve_env_vars(v, secrets, missing) for v in obj]
    if isinstance(obj, dict):
        return {k: _resolve_env_vars(v, secrets, missing) for k, v in obj.items()}
    return obj


def load_env(env_name: str, project_dir: Optional[str] = None) -> Dict[str, Any]:
    """加载并返回指定环境的配置（缓存到模块级单例）。"""
    if not project_dir:
        raise ValueError("缺少 TEST_PROJECT_DIR，无法定位项目 test_data")
    data_dir = Path(project_dir).resolve() / "test_data"
    config_path = data_dir / f"env-{env_name}.yaml"
    merged: Dict[str, Any] = {}
    if config_path.exists():
        merged = yaml.safe_load(config_path.read_text(encoding="utf-8")) or {}
        if not isinstance(merged, dict):
            raise ValueError(f"环境配置必须是对象: {config_path}")

    secrets = _load_dotenv(data_dir)

    if not config_path.exists():
        raise FileNotFoundError(f"缺少项目环境配置: {config_path}")

    missing: list[str] = []
    merged = _resolve_env_vars(merged, secrets, missing)

    _STATE["env"] = merged
    _STATE["env_name"] = env_name
    _STATE["missing_variables"] = missing
    return merged


def missing_variables() -> list[str]:
    return list(_STATE["missing_variables"])


def get_env() -> Dict[str, Any]:
    """获取已加载的环境配置；未加载则返回空字典（不自动推断）。"""
    return _STATE["env"] or {}


def get_env_name() -> Optional[str]:
    return _STATE["env_name"]


def get(path: str, default: Any = None) -> Any:
    """按点路径取环境配置，如 get('db.host') 或 get('accounts.admin.token')。"""
    cur: Any = get_env()
    for part in path.split("."):
        if not isinstance(cur, dict) or part not in cur:
            return default
        cur = cur[part]
    return cur


def set_env_value(path: str, value: Any) -> None:
    """运行时覆盖某个环境配置（仅供 fixture 注入，不建议用例内调用）。"""
    cur = get_env()
    parts = path.split(".")
    for part in parts[:-1]:
        cur = cur.setdefault(part, {})
    cur[parts[-1]] = value
