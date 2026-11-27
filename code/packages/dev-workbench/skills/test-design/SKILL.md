---
title: 测试设计与自动化实现
name: test-design
description: Use when designing or reviewing functional/API test specifications or implementing their automation from requirements and interface contracts.
---

# 测试设计与自动化实现

先读项目资料、模块接口契约、`TEST_PROJECT.yaml` 的 `assets.requirements` 和 `assets.cases`，以及项目 `testcases/AGENTS.md`。生命周期顺序调用 `test-workflow`，专项技能按名称调用。

## 1. 编写测试规格

先识别用户提供的用例表和业务层级，保留其表头、术语、列顺序与组织方式。功能用例按“所属系统 → 所属模块 → 业务场景”组织，在模块 `docs/功能模块/<模块>/02-用例管理/功能用例.csv` 编写用户动作和可观察业务结果；接口用例按接口契约设计，不用 HTTP 状态码和响应字段替代页面功能预期。字段与归档使用 [规格与数据模板](../../templates/specs/case-template.md)。

按业务流、等价类、边界、状态迁移、权限、异常恢复与幂等评估风险，再按用户本次范围选择场景。待确认规则单列，draft 需求允许整理设计但不能宣称业务评审通过；需求状态使用项目现有契约，不擅自引入新枚举。

一个场景沿用一个稳定 case_id，规格、数据、实现和报告通过它关联，不因为手工转自动化另建 FUNC/API 副本。评审结论明确“通过 / 待评审 / 待确认”，附评审依据；不从 `automation.reviewed` 推断业务批准。

CSV 拥有完整功能用例，同目录 `README.md` 补充需求/AC、依据、数据引用、清理、设计版本与自动化覆盖映射，不再复制整条用例或给 CSV 追加管理字段。评审意见回写所属资产，记录真实评审人、日期、结论与遗留项，再保存一致的版本快照。未评审时用例状态为待评审，执行状态为未执行；CSV 不作为 runner 输入或新增自动化用例计数。

## 2. 评审断言与隔离

检查预期能否回到 AC/接口契约，是否覆盖实际测试目标；调用 `assertion-check` 设计协议、业务、字段和必要的持久层检查。没有持久化目标的接口说明 L4 不适用原因。请求成功不等于浏览器跳转、会话有效或整个业务链已通过。

检查前置账号、权限、数据创建/清理、用例独立性和实现成本，决定 manual/planned/automated，并列出自动化覆盖的用例步骤与未覆盖项。功能目标可能由接口检查部分覆盖；同 case_id 不代表覆盖等价。先评审设计，再评审实现；已实现但业务规则待确认的资产保留两种状态，不把“代码已有”当“功能已验收”。

## 3. 实现与绑定（pytest）

| 资产 | 内容 |
|---|---|
| `02-用例管理/功能用例.csv` | 人类可直接阅读的业务用例：系统/模块/场景、前置、步骤、预期、级别、类型、阶段和实际状态 |
| `02-用例管理/README.md` | 需求/AC、依据、环境数据引用、清理、版本、评审记录和自动化覆盖映射 |
| `testcases/<module>/data/<功能>_<测试点>_<两位序号>.yaml` | case_id、需求/AC、priority/type、automation、inputs/expectations；链接规格，可在 notes 记录待确认项 |
| `testcases/<module>/api_case/test_<功能>_<测试点>_<两位序号>.py` | 单接口用例：明确组织步骤、调用 API 并验证响应；请求归模块 api，共用验证归 assertions.py |
| `testcases/<module>/business_case/test_<功能>_<测试点>_<两位序号>.py` | 业务用例：调用 business 编排并验证结果；YAML `type: workflow`，由运行参数 suite 选择 |
| `testcases/<module>/perf/test_<功能>_<测试点>_<两位序号>.py` | 性能用例：使用 `perf` fixture，场景在同目录 `scenarios.py`；YAML `type: perf` |
| `test_data/env-<env>.yaml` | 地址、连接信息、账号映射；性能的 `perf` 段；凭据沿用项目注入方式，规格和数据只引用账号别名 |

case_id 全小写 `<前缀>_<模块>_<功能>_<测试点>_<两位序号>`，与 Python 脚本去掉 `test_` 后逐段对应、编号一致；编号按测试点内从 `01` 递增、不回收。Python 用 `case_data("../data/<功能>_<测试点>_<两位序号>.yaml")` 显式绑定同模块数据（跨模块用 `case_data("data/<功能>_<测试点>_<两位序号>.yaml")`），参数名为 `business_case`，YAML `automation.implementation` 必须指向实际 Python 文件。请求字段名和接口路径属于实现/契约，变化的业务输入和精确预期值属于 YAML，用户名/密码实际值只由 env 提供。命名见 [命名规范](../../templates/specs/naming-convention.md)。

一份绑定数据由对应测试函数消费；多个不同断言流程应拆分绑定文件，避免同一 case 被多个函数重复执行。未实现标 planned，人工执行标 manual；实现、数据与评审齐备才标 automated。该状态只描述注册的自动化范围，`automation.reviewed` 记录实现评审；CSV 的功能执行状态需对应完整功能目标的实际证据，不能用部分接口通过填为通过。

纯设计场景先保留在 CSV 用例表和必要的设计说明中；若写入 pytest 的机器数据目录，当前内核即使对 planned/manual 也要求 implementation 是存在的 Python 文件。不要创建虚假成功实现来满足校验，也不要把尚未关联机器数据的设计计入 audit 自动化覆盖。

实现验证先检查发现、绑定和失败路径，随后通过 runner 单例及约定的模块回归。离线模拟验证必须标为离线，真实环境未准备时保留未验证结论。check/audit 的命令与完成条件由 test-workflow 定义。

## 4. 性能自动化（Locust）

- 目录：`testcases/<模块>/perf/test_<功能>_<测试点>_<两位序号>.py`；Locust 场景单独放同目录 `scenarios.py`（不被 pytest 收集）；数据 `type: perf`，`inputs` 含 `users`/`spawn_rate`/`duration`，`expectations` 含 `p95_ms`/`p99_ms`/`error_rate`/`min_rps`。
- 测试用 `perf` fixture：`stats = perf.run("testcases/<模块>/perf/scenarios.py:HomeUser", users=..., spawn_rate=..., duration="10s", expectations=...)`；阈值失败由引擎抛 AssertionError，CSV 与汇总自动 attach。
- 上限：`users` 1–500、`duration` ≤15 分钟；prod 环境默认禁止；任务应按项目授权保持只读，不把登录接口当作压测任务。
- 依赖：`python -m pip install locust`。缺失时显式 `--suite perf` 启动前失败；`--suite all` 跳过并标未验证。

## OpenAPI 与旧 DSL

OpenAPI 可辅助检查接口清单和生成草稿，不能推断业务期望或评审结论。工作台生成器目前输出旧 DSL 草稿；仅当项目使用兼容模型时直接使用。pytest 项目应按场景层级整理 CSV 用例及必要的 Markdown 说明，把 inputs/expectations 迁到模块 data，并在 Python 实现流程；不能混入 DSL `steps/expected/cleanup`。初始化兼容边界由命名规范中的模板入口说明。
