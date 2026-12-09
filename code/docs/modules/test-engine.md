---
title: 测试引擎 testrunner
type: module-spec
created: 2026-11-26
updated: 2026-11-27
status: active
---

# 测试引擎 testrunner

本规格定义开发工作台随包交付的 Python 测试引擎：它拥有测试作者可见的 HTTP/数据库/SSH/鉴权/断言能力与性能（Locust）驱动，以及托管 pytest 运行注册的 fixtures。执行内核、证据归档和项目资产仍归 `runtime/core/`、`runtime/dev_workbench/`、`runtime/workbench/`；本规格不复制 [Workbench 功能规格](workbench.md) 的业务规则。

## 1. 边界与放置

| 内容 | 位置 | 说明 |
|---|---|---|
| 引擎源码 | `packages/dev-workbench/runtime/testrunner/` | 与 `core/`、`dev_workbench/`、`workbench/` 同级；插件包内唯一实现 |
| 打包 | `package.json` 的 `files`、`runtime/pyproject.toml` 的 `packages.find`、`tools/check-package.mjs` | 三处一起改；tgz 内必须含引擎入口 |
| 安装后 | `%USERPROFILE%\.dsh\profiles\<profile>\node_modules\dsh-dev-workbench\runtime\testrunner\` | Host 的 `runtimeRoot` 为插件包内 `runtime`；pytest 的 `PYTHONPATH` 与 `TEST_RUNNER_ROOT` 已指向该根 |
| 可选依赖 | 配置的 Python 解释器（`pythonExecutable`） | Locust 不随 npm 包交付；引擎只检测并给出安装提示 |

`testrunner` 是引擎命名空间，不是测试资产根。测试 Agent 的自动化用例仍写在项目资产区的 `testcases/<模块>/...`，通过托管 runner 收集执行；测试 Agent 不修改插件 runtime。

## 2. 包结构

```text
testrunner/
├── api/          HTTP / 数据库 / SSH / 鉴权 / 断言 / JSON 路径 / 重试
├── perf/         Locust 配置、参数/统计、子进程执行器、PerfUser
├── availability.py  引擎可用性与统一安装提示
├── evidence.py      artifacts 目录、脱敏与 recorder.attach
└── fixtures.py      托管运行注册的 perf
```

接口能力模块从旧的 `core/utils/` 迁入 `testrunner/api/`；`core/utils` 下同名文件只做兼容再导出，新代码从 `testrunner.api` 引入。`core/` 继续保留 pytest 插件、运行器、证据校验、安全与用例 DSL；`testrunner` 不启动第二次运行器。

## 3. 套件路由

`TEST_PROJECT.yaml` 的 `execution.suites` 默认项目中，`api`、`workflow`、`perf` 全部指向 `testcases` 根目录；旧项目可以继续把套件指向顶层目录，但那样无法把性能用例和同模块 `case_data` 数据放在一起。

套件选择按身份而不是目录：

- 数据驱动用例：YAML `type` 缺省为 `api`；`suite=all` 或 `type==suite` 时选中。
- 原生 pytest：`pytestmark` 的套件标记精确匹配；没有套件标记视为 `api`，只在 `api` 与 `all` 下运行。因此 `--suite perf` 不会顺带运行未标记的 API 原生测试。
- `type` 只允许 `api`、`workflow`、`perf`；非法值在资产校验阶段失败，不静默归入某个套件。
- `level`、精确 case ID / nodeid 与 keyword 过滤沿用原执行契约。

## 4. 托管 fixtures

`core/runner/service.py` 构建 pytest 命令时注册 `testrunner.fixtures`。fixture 顶层不导入 Locust，重依赖在 fixture 内惰性加载。

| fixture | 作用域 | 契约 |
|---|---|---|
| `perf` | function | 返回绑定当前 env 的 `PerfRunner`；`run()` 启动 Locust 子进程、解析统计、attach 证据并执行阈值断言 |

显式 `--suite perf` 但驱动不可用：runner 在创建归档前失败。`--suite all` 下对相应用例调用 `pytest.skip`，报告明确“未验证”，不得计为通过。

## 5. 性能引擎

### 配置与参数

项目 env 的 `perf` 段：`base_url`（回退 `http.base_url`）、`headers`、`allow_prod`（默认 false）、`max_users`（默认 500）、`max_duration_s`（默认 900）。用例 YAML：

```yaml
type: perf
execution_model: pytest
inputs:
  users: 2
  spawn_rate: 1
  duration: 10s
expectations:
  p95_ms: 800
  error_rate: 0.01
```

- `users` 必须 1–`max_users`，`duration` 支持整数秒、`Ns`、`Nm` 且不超过 `max_duration_s`；参数非法直接失败，不给默认负载。
- `expectations` 必须非空，支持 `p95_ms`、`p99_ms`、`avg_ms`、`error_rate`、`min_rps`；未知键失败，缺阈值不给通过。
- prod 环境默认拒绝；`allow_prod: true` 才放行。引擎无法从 Locust 任务推断 HTTP 方法，场景文件必须人工复核为只读。

### 执行与统计

- 测试：`testcases/<模块>/perf/test_<功能>_<测试点>_<两位序号>.py`；Locust 场景：同目录 `scenarios.py`（不命名为 `test_*.py`，避免被 pytest 收集）。
- 测试模块只 import `testrunner.perf`，调用 `perf.run("testcases/<模块>/perf/scenarios.py:HomeUser", users=..., spawn_rate=..., duration=..., expectations=...)`。
- `PerfRunner` 用当前解释器启动 Locust CLI 子进程（`--headless`、`--csv`、`--only-summary`、`--stop-timeout`），不把 gevent 放进 pytest 进程；超时为 duration+60 秒，超时杀进程并失败。
- 只读取 `Aggregated` 统计行；0 请求、缺 Aggregated、进程异常都判 error。`PerfStats` 暴露 requests、failures、error_rate、rps、avg/median/min/max、p95/p99 与 duration。
- 证据：`locust-stats.csv`、`locust-failures.csv`、`locust.log`（写入前脱敏）、`perf-summary.json` 写入 `artifacts/` 并 attach。阈值失败在证据落盘后抛出。
- 性能结论只描述本次场景、环境和负载，不推导容量上限或生产可用性。

## 6. 证据与结果

- 产物目录为本次 run 的 `artifacts/<safe-nodeid>-<sha1-8>/`；`result.json` 的 `attachments` 保存相对 POSIX 路径。
- 归档完整性仍只要求 `result.json` 与 `env-check.json`；额外证据不改变 `archiveComplete`、`effectivePass` 或质量门禁判定。
- 任何“零执行 / 零请求 / 未安装驱动 / 跳过”都不是通过；报告分别列出未验证与失败。
- 证据只增不改；重跑使用新 run，不覆盖首次失败。

## 7. 能力与 CLI

`dev_workbench.engines.capabilities()` 返回两个与 `EngineCapability` 契约一致的行：

| id | 名称 | suites | available |
|---|---|---|---|
| `pytest` | pytest | `api`、`workflow`、`all` | pytest 可导入 |
| `locust` | Locust 性能 | `perf` | `locust` 可导入 |

`dsh_dev_list_test_engines` 与 `engines` CLI 读取同一结果。显式 `perf` 的 `collect` 与 `run` 在驱动缺失时返回带解释器与安装命令的错误；`run` 在创建归档前失败。`suite=all` 不做整体失败，由 fixture 逐例标记未验证。

## 8. 测试 Agent 契约

- 测试 Agent 只写项目资产：CSV 功能设计、`testcases/<模块>/data`、性能实现、`test_data/env-*.yaml`、报告；不改插件 runtime，不改宿主源码。
- 写性能用例前先读 `test-workflow`、`test-design` 与 `assertion-check`；显式套件前用 `dsh_dev_list_test_engines` 确认驱动可用；缺驱动时先准备环境，不能把“未执行”写成通过。
- 性能测试模块禁止顶层直接导入 Locust；使用 `testrunner.perf` 与 fixtures，保证套件收集互不污染。
- 原生 pytest 用例必须标记 `pytestmark = pytest.mark.perf`；数据驱动用例写 `type: perf`。
- 账号只引用 env 别名；日志与性能证据按项目脱敏约定保存，不写凭据。

## 9. 失败语义

| 场景 | 行为 |
|---|---|
| 显式 perf 缺驱动 | 启动前失败，不创建归档；错误带 `python -m pip install locust` |
| `suite=all` 缺驱动 | 相应用例 skip，报告未验证；不改变其他套件执行 |
| 性能配置缺失/非法 | 显式套件失败，all 跳过；不默认 localhost |
| `prod` 且未 allow_prod | 显式套件失败；all 跳过并提示门禁 |
| Locust 超时/崩溃/0 请求/缺 Aggregated | error；不重试、不判通过 |
| 阈值缺失/未知 | 参数或 YAML 校验失败，不给默认阈值 |
| 证据目录不可写 | 记录日志，测试结论仍按实际断言；不得伪造附件 |

## 10. 非目标

- 不把测试资产根迁移为 `testrunner/`；测试仍在项目 `testcases/`。
- 不提供 UI 自动化测试能力（浏览器驱动、PageObject、UI 套件均不在交付范围）。
- 不实现性能的 YAML/DSL 场景；现有 `automation` DSL 继续只覆盖 API/workflow。
- 不自动安装 Locust。
- 不新增“测试引擎管理”页面；能力目录与 `engines`/`dsh_dev_list_test_engines` 提供只读可见性。
- 不做分布式/并行压测调度与容量评估。

## 11. 验证

- 引擎契约：`tests/python/test_testrunner_api_compat.py`、`test_testrunner_availability.py`、`test_testrunner_perf.py`、`test_testrunner_suite_routing.py`、`test_testrunner_fixtures.py`。
- 打包：`pnpm pack:plugin` 与 `node tools/check-package.mjs`；安装后用实际 `runtime/testrunner` 路径执行 `import testrunner`。
- 真实性能证据在 `test` Profile 的临时项目完成；未真实执行时按未验证列出，不写通过。
