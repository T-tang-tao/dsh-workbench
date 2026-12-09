---
title: 项目用例实现规则
type: agent-guide
---

# 用例实现规则

单接口用例直接表达步骤和断言。请求方法放模块 API helper，公共断言放 assertions.py；仅将真实多请求业务流程交给 business 编排。变化的输入与精确预期值放绑定 YAML，账号从环境别名读取。

性能用例放 `<模块>/perf/`，使用 `perf` fixture，Locust 场景放 `perf/scenarios.py`。性能数据仍在 `data/`，`type` 写 `perf`；不要在测试模块顶层 import locust。显式 `--suite perf` 缺驱动时启动前失败，`all` 下跳过并标未验证。

planned 示例未实现，不作产品通过证据。修改实现后旧摘要可能过期，保留历史归档并通过新运行验证，不覆写首次结果。发现、精确选择、正式执行与报告通过测试工作台共享服务组织。
