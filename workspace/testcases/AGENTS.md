---
title: 开发工作台用例实现规则
type: agent-guide
created: 2026-10-23
status: active
---

# 用例实现规则

单接口用例直接表达步骤和断言：请求方法放模块 API helper，公共断言放 `assertions.py`；
只有真实的多请求业务流程才交给 business 编排。

- 变化输入与精确预期放绑定 YAML；账号只引用 `test_data/env-*.yaml` 里的别名。
- 性能用例放 `<模块>/perf/`，使用 `perf` fixture，Locust 场景放同目录 `scenarios.py`。数据仍在 `<模块>/data/`，`type` 写 `perf`；不要在测试模块顶层 import locust。
- `case_id` 全小写：`<前缀>_<模块>_<功能>_<测试点>_<两位序号>`，与 Python 函数去掉 `test_` 后逐段对应。
- 用例通过 `case_data("../data/<文件>.yaml")` 显式绑定，参数名 `business_case`。
- `planned` 未实现不得计入通过；未实现不伪造实现。
- 修改实现后旧摘要可能过期：保留历史归档，用新运行验证，不覆盖首次结果。
- 发现、精确选择、正式执行与报告统一走工作台共享服务或参数化 CLI。

被测地址来自 `test_data/env-selftest.yaml`（`http://127.0.0.1:3094`）；
无 token 访问应得到 401，这是既有 GATEWAY 需求的判定依据。
