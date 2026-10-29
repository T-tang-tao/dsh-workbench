---
title: pytest 用例组织
---

# pytest 用例组织

按模块组织 `data/`、`api/`、`api_case/`、`business_case/` 和 `assertions.py`。模块目录名用中文模块名去数字前缀后的名称（示例为 `示例模块`），YAML 的 `meta.module` 与之一致。单接口用例显式表达步骤和验证，API helper 处理请求；business 仅编排真实多请求流程。共享逻辑由项目 conftest 组织。

示例 `sample/api_case/test_health_right_01.py` 绑定 YAML，保持 planned。替换为真实业务契约、实现和评审后才启用。运行时按实际 nodeid 或 canonical case ID 精确选择；关键词只叠加过滤，不作为唯一身份。
