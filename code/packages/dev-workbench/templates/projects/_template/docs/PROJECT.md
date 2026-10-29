---
title: 项目上下文模板
type: project-context
---

# 项目上下文

填写系统、版本、模块范围、需求与接口来源、业务评审状态、账号别名、前置数据、清理和重跑策略。未知规则标为待确认。

[需求](功能模块/requirements.yaml)、[缺陷](功能模块/defects.yaml)、[质量门禁](功能模块/quality-gates.yaml) 和 [变更验证](功能模块/pretest.yaml) 由项目清单关联。

源代码可在项目清单 `source.remote` 配置远程只读入口，本地克隆为可选项。访问令牌与真实凭据不复制到需求、用例或报告。

正式执行先收集非零目标、核验配置与必要探活及追踪。通过完整 result/env-check/run-manifest 联合验证形成结论。生产策略、写操作及授权边界由项目与当前任务决定。
