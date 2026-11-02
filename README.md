---
title: dsh-workbench
type: project-readme
created: 2026-10-29
updated: 2026-10-31
status: active
---

# dsh-workbench

开发工作台项目的独立仓库。仓库根是**项目根目录**，下分 `code/` 与 `workspace/`。

> 导航：[workspace/AGENTS.md](workspace/AGENTS.md)（资产规则）· [code/AGENTS.md](code/AGENTS.md)（工程规则）· [code/docs/modules/workbench.md](code/docs/modules/workbench.md)（功能规格）· 不在工作台里改本仓库时先读下文「项目约定（不在工作台时怎么改）」。

## 目录

| 目录 | 作用 |
|---|---|
| `code/` | DSH 插件源码工程，发布单元 `dsh-dev-workbench`。规格见 `code/docs/modules/workbench.md`。 |
| `workspace/` | 资产工作区：需求、方案、功能用例、pytest 用例与数据、测试环境、报告与证据。 |

在 dsh-base 脚手架中，本仓库位于 `project/dsh-workbench/`，并由工作区清单 `project/DEV_WORKSPACE.yaml` 登记为 `path: dsh-workbench/workspace`。

## 项目约定（不在工作台时怎么改）

这一节给**不在工作台里**的人或 Agent 读：可能是在 Codex、Claude Code 或任何编辑器里直接打开这个仓库。工作台的页面、技能与机检脚本都不在手上，「东西写在哪、怎么写、怎么归档」只能靠这份文件。同一套约束的精简硬规则见 [AGENTS.md](AGENTS.md) 的「五、文档写作与归档」。

### 1. 目录分工

| 目录 | 只能放 | 不能放 |
|---|---|---|
| `code/` | 插件源码（7 个包）、构建配置、代码级单测、插件规格 `code/docs/modules/workbench.md` | 需求正文、产品文档、功能用例、验收证据 |
| `workspace/` | 需求台账与模块 README、产品文档、功能用例 CSV、pytest 用例与数据、测试环境、报告与证据 | 源码、构建产物（`lib/`、`node_modules`）、缓存与日志 |

- 工程动作只在 `code/` 里执行；资产路径一律相对 `workspace/` 写，不写绝对路径。
- 临时产物写本仓库 `tmp/<task-id>/{artifacts,cache,logs,profiles,scratch}/`，收尾只清理自己的任务目录。

### 2. 需求怎么写

- 一条需求 = 台账条目（`workspace/docs/功能模块/requirements.yaml`）+ 所属模块 `README.md` 里的八段正文，两边以稳定需求 ID 对齐，不互相复制。
- 八段固定顺序与标题（`###` 级）：`1. 背景与问题` / `2. 目标与非目标` / `3. 用户与场景` / `4. 行为规则` / `5. 验收标准` / `6. 边界与异常` / `7. 非功能` / `8. 依赖、风险与待确认`（现有写法见 `workspace/docs/功能模块/网关/README.md`）。
- 新建需求一律 `status: draft`；验收标准写「给定…当…则…」，判据落到状态码、字段值、阈值、时长或错误码，禁用「友好 / 合理 / 尽量 / 等等 / 若干 / 尽快」。高风险需求至少两条 AC 且含异常或边界路径。
- 状态只有 `draft` → `active` 一个方向，且**只能由人评审推进**：评审记录写在该模块 `README.md` 的「评审表」（评审人、日期、结论、依据），有工作台时由「评审并启用」入口落盘。`active` 之后正文冻结，变更走新需求或变更记录。
- Agent 不得自行把需求改成 `active`，不得声称「已评审通过」，不得改已 `active` 的需求正文与 AC，也不得用删 draft、伪造用例、调低阈值的方式提升覆盖率。

### 3. 产品文档怎么写

- 每个模块一份 `workspace/docs/功能模块/<module_id>/产品文档.md`，与模块 README 同目录；骨架直接抄 [产品文档模板](workspace/docs/产品文档模板.md)，不要自创结构。
- 12 章固定骨架，标题写成 `## <序号>. <标题>`，顺序与文字不得增删改名：背景与问题 / 产品目标与非目标 / 用户与使用场景 / 核心概念与术语 / 业务流程 / 功能范围 / 业务规则 / 信息与权限 / 页面与交互 / 指标与口径 / 依赖、限制与风险 / 待确认问题与变更记录。
- 第 8 章必须是三张表：A 角色 × 对象 × 操作（允许 / 拒绝）、B 数据范围（对象 / 归属规则 / 可见范围 / 脱敏字段）、C 越权与失败行为（场景 / 期望 / 错误码 / 是否审计）。三张表都要有数据行，单用户也要显式写结论，空表等于没写。
- 每条 `F-xx` / `BR-xx` / `PERM-xx` 都带「来源需求」列，值必须是台账里存在的需求 ID；没有来源的条目写 `Q-xx` 待确认，不能凭空存在。
- 产品文档写「这个模块现在是什么」，模块 README 写「历史上怎么定下来的」：只写当前状态、只写已经成立的行为，计划中或未实现的进第 6 章「本期不包含」或第 12 章「待确认」。
- **产品文档不是需求分析报告**：痛点推导过程、方案取舍与候选方案对比、优先级讨论、评审过程与结论、排期与里程碑、任务拆解、需求状态与进度、台账统计数字都不进正文（第 12 章豁免；机检 PD11 按这套词表扫描）。
- 改产品文档时同时递增 frontmatter 的 `version`、更新 `updated`、在第 12 章变更记录追加一行；`status` 只能由人改成 `active`，Agent 不得声称「已评审通过」。需求进 `active` 后要补进该模块产品文档 frontmatter 的 `requirements`，否则该模块判为过期（PD7）。

### 4. 归档位置

| 内容 | 位置 |
|---|---|
| 需求台账 | `workspace/docs/功能模块/requirements.yaml`（由工作台页面写入，不手写正文） |
| 单条需求正文与评审表 | `workspace/docs/功能模块/<module_id>/README.md` |
| 模块产品文档 | `workspace/docs/功能模块/NN-<模块名>/产品文档.md` |
| 产品文档骨架 | `workspace/docs/产品文档模板.md` |
| 功能用例 | `workspace/docs/功能模块/<module_id>/功能用例.csv` |
| 技术方案、问题反馈、缺陷、质量门、预测试 | 同目录下的 `proposals.yaml`、`feedback.yaml`、`defects.yaml`、`quality-gates.yaml`、`pretest.yaml` |
| 接口与场景台账 | `workspace/automation/**` |
| pytest 用例与数据 | `workspace/testcases/**`、`workspace/test_data/**` |
| 验收证据与报告 | `workspace/reports/**` |
| 项目上下文与术语 | `workspace/docs/PROJECT.md`、`workspace/docs/GLOSSARY.md` |

模块目录命名：`docs/功能模块/<module_id 的路径段>`，不带数字前缀，末段必须逐段等于台账里的完整 `module_id`（子模块用 `/` 分层，如 `项目管理/需求管理`）；模块顺序取 `modules` 数组顺序，不靠目录名前缀排序。

### 5. 自检命令

有工作台时在 `code/` 下执行（PYTHONPATH 两段都要给，缺了会报 `No module named 'dev_workbench'`）：

```powershell
$env:PYTHONPATH="packages\dev-workbench\runtime;packages\dev-workbench\runtime\core"
python -m dev_workbench.cli product-docs --workspace F:\AgentWork\dsh-base\project --project dsh-workbench --json
python -m dev_workbench.cli audit --workspace F:\AgentWork\dsh-base\project --project dsh-workbench
```

- `product-docs` 判产品文档：12 章是否齐全、第 8 章三表是否有数据行、来源需求是否存在、是否覆盖该模块全部 `active` 需求、有无需求阶段内容词（PD1–PD11）；每个模块的 `state` 取 `ok` / `draft` / `stale` / `missing` / `invalid`，`errors` 为空才算过。
- `audit` 判台账与用例：`errors` 为空才算过。
- 在仓库根执行时，把 PYTHONPATH 换成 `code\packages\dev-workbench\runtime;code\packages\dev-workbench\runtime\core`，其余参数不变。

没有工作台时（Codex / Claude 直接改文件）逐条人工核对：

- [ ] 每条 `draft` 需求都有八段正文与评审表行；`active` 需求正文没被改过。
- [ ] 产品文档 12 章齐全、顺序正确；第 8 章 A / B / C 三张表都有数据行。
- [ ] 产品文档里没有需求阶段的分析、排期、进度与台账统计。
- [ ] `F-xx` / `BR-xx` / `PERM-xx` 的「来源需求」都能在台账里找到。
- [ ] 功能用例 CSV 的「所属模块」列写的是完整模块 ID。
- [ ] `workspace/` 内没有绝对路径、没有指向仓库外的相对链接。

### 6. 禁止事项

1. 不把需求阶段的分析（痛点推导、方案取舍、优先级、评审过程、排期、进度、台账统计）写进产品文档。
2. 不手改已 `active` 的需求正文与验收标准；不改需求状态——`draft` → `active` 只能由人评审推进。
3. 不删除需求与产品文档里的历史条目，要废弃就标「已废弃」并保留来源需求。
4. 不自动 `git commit` / `git push`；不覆盖他人已写的内容。
5. 不在 `workspace/` 里放构建产物、缓存、日志与依赖目录。
6. 不为了让检查通过而改机检口径（PD 规则、覆盖率分母、`traceability` 阈值）。

外部 Agent 直接改仓库时工作台看不到你做过什么：产品文档的 `version` / `updated` / 变更记录由改动人维护；需求状态仍只能在工作台页面里流转，直接改 `status` 视为越权，`audit` 与 `product-docs` 会按台账现状报出不一致。交付前跑一遍第 5 节，把结论写进交付说明。

## 常用命令

在 `code/` 下执行：

```powershell
pnpm install
pnpm verify          # typecheck + test + build + check-client
pnpm pack:plugin     # 产出 tmp/<task-id>/artifacts/dsh-dev-workbench.tgz
node tools/check-package.mjs
```

资产自检（Python runtime CLI）：

```powershell
python code/packages/dev-workbench/runtime/cli.py assets --workspace <dsh-base>/project --project dsh-workbench --json
python code/packages/dev-workbench/runtime/cli.py audit --workspace <dsh-base>/project --project dsh-workbench --json
```

## 安装到 test Profile

```powershell
dsh plugin --profile test remove
dsh plugin --profile test add <tgz 路径>
dsh --profile test --port 3094 --no-open
```

DSH 进程的工作目录应设为 dsh-base 仓库根，使默认工作区根 `project`（相对路径）解析到 `<dsh-base>/project`。

## 规则

见 [AGENTS.md](AGENTS.md)、[code/AGENTS.md](code/AGENTS.md)、[workspace/AGENTS.md](workspace/AGENTS.md)。
