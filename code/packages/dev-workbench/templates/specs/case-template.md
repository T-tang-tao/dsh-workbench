---
title: 测试规格与机器数据模板
type: template
---

# 规格与数据

先维护模块 `用例管理/功能用例.csv` 的业务用例，再在同目录 README 补全需求/AC、契约来源、数据引用、清理、版本、评审与自动化覆盖映射。保留用户的表头与业务术语。

| 资产 | 单一职责 |
| --- | --- |
| 功能用例 CSV | 系统、模块、业务场景、前置、用户操作、可观察预期、级别、类型、阶段、实际状态 |
| 同目录 README | 设计依据、需求、评审版本、账号别名、自动化覆盖与待确认项 |
| 模块 data/*.yaml | 稳定 case_id、priority/type、需求与 AC、automation、inputs/expectations |
| Python 用例 | 步骤、调用与验证意图；请求机械细节放 API helper |
| 性能用例 | `type: perf` 使用 `perf` fixture；场景与阈值仍由 YAML 承载 |
| env-*.yaml | 地址、账号映射与环境依赖，真实凭据按项目注入 |

pytest 用例通过 `@pytest.mark.case_data("../data/health_right_01.yaml")` 绑定数据，参数使用 `business_case`。实现参考 [planned 示例](../projects/_template/testcases/sample/api_case/test_health_right_01.py) 与 [数据](../projects/_template/testcases/sample/data/health_right_01.yaml)。未实现不伪造通过；多函数消费同一 case 时明确拆分意图。

业务流程在 business 方法编排，用例保留验证；单接口用例不增加无意义 service 包装。精确预期来自已批准契约，动态 ID/时间/签名检查合理性质。请求成功仅证明接口目标，不能推断完整 UI 或模块目标已通过。

性能用例放 `testcases/<模块>/perf/`，Locust 场景放同目录 `scenarios.py`；使用 `perf` fixture，`inputs` 写 users/spawn_rate/duration，`expectations` 写 p95_ms/p99_ms/error_rate/min_rps。显式 `--suite perf` 在驱动缺失时启动前失败；未真实执行写“未验证”。

命名见 [命名规范](naming-convention.md)。模板为示例，不代表评审、环境可用或实际执行。
