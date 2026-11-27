---
title: pytest 用例组织
---

# pytest 用例组织

按模块组织 `data/`、`api/`、`api_case/`、`business_case/`、`perf/` 和 `assertions.py`。模块目录名用中文模块名（示例为 `示例模块`），YAML 的 `meta.module` 与之一致。单接口用例显式表达步骤和验证，API helper 处理请求；business 仅编排真实多请求流程；性能用 `perf` fixture。共享逻辑由项目 conftest 组织。

示例 `sample/api_case/test_health_right_01.py` 绑定 YAML，保持 planned。替换为真实业务契约、实现和评审后才启用。运行时按实际 nodeid 或 canonical case ID 精确选择；关键词只叠加过滤，不作为唯一身份。

性能用例：`perf/` 下使用 `perf` fixture，Locust 场景放 `perf/scenarios.py`。数据仍在 `data/`，`type` 写 `perf`；驱动缺失时显式套件失败，`all` 下跳过并标未验证。安装：`python -m pip install locust`。
