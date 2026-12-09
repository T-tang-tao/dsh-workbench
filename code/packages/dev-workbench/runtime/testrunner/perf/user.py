"""Locust 用户基类：把 env 的认证头注入每个虚拟用户。

场景文件只在 worker 子进程中被导入；pytest 测试模块只 import ``testrunner.perf``，
因此未安装 Locust 时 API 套件仍可收集。
"""

from __future__ import annotations

import os

from locust import HttpUser, between


class PerfUser(HttpUser):
    wait_time = between(0.5, 1.5)
    abstract = False

    def on_start(self) -> None:
        try:
            from utils.config import load_env

            from .config import load_perf_config

            project_dir = os.environ["TEST_PROJECT_DIR"]
            env_name = os.environ.get("TEST_ENV", "test")
            env = load_env(env_name, project_dir)
            config = load_perf_config(env, env_name)
            self.client.headers.update(config.header_dict())
        except Exception as exc:  # noqa: BLE001 - 缺认证配置不应静默压测
            raise RuntimeError(f"性能用户初始化失败：{exc}") from None
