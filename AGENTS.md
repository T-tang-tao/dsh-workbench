---
title: dsh-workbench 仓库说明
type: agent-guide
created: 2026-10-29
updated: 2026-11-06
status: active
audience: AI coding agents (进入 dsh-workbench 仓库时生效)
---

# dsh-workbench 仓库规则

本仓库是「开发工作台」项目的独立仓库，声明自身优先于 dsh-base 脚手架的 `AGENTS.md`；脚手架规则只在本仓库未规定时兜底（工具链通用约定）。

## 一、目录结构

```text
dsh-workbench/
├── AGENTS.md          ← 本文件
├── README.md          ← 项目介绍（是什么、怎么装、去哪读）
├── code/              ← 插件源码工程与唯一工程文档区（code/docs/）
└── workspace/         ← 资产工作区（需求 / 方案 / 用例 / 测试资产 / 报告）
```

| 目录 | 放什么 |
|---|---|
| `code/` | 插件源码、构建配置、代码级单测、唯一工程文档区 `code/docs/` |
| `workspace/` | 需求、方案、功能用例、pytest 用例与数据、测试环境、报告与证据 |

- **项目根目录** = 仓库根目录（本目录），即 `code` 与 `workspace` 的父目录。
- **资产工作区** = `workspace/`；`workspace/TEST_PROJECT.yaml` 的 `project.root` 为 `".."`，即仓库根。
- 本仓库在 dsh-base 脚手架中的位置是 `project/dsh-workbench/`；工作区清单登记项为 `path: dsh-workbench/workspace`。

## 二、路由

| 我要做什么 | 先读 | 验证 |
|---|---|---|
| 改插件行为 / 源码 | [code/AGENTS.md](code/AGENTS.md)、[code/docs/modules/workbench.md](code/docs/modules/workbench.md) | `code/` 内 `pnpm verify` |
| 改需求 / 方案 / 用例 / 资产 | [workspace/AGENTS.md](workspace/AGENTS.md) | 工作台业务逻辑 + `audit` |
| 打包与安装插件 | [code/README.md](code/README.md) | `pnpm pack:plugin` + SHA256 核对 |

## 三、硬约束

1. 业务规则单一真相源是 `code/docs/modules/workbench.md`；改行为先改规格再改代码。
2. 需求、方案、功能用例和测试资产可通过工作台页面，或直接执行页面调用的业务工具及落库流程，不要求操作前端；不得绕过已有校验和并发保护。没有专用落库接口时按对应 Agent 写作流程和第五节执行，不修改已 `active` 的需求正文或擅自推进状态。
3. `code/` 不纳入 dsh-base 根 pnpm workspace；在 `code/` 内自行 `pnpm install` / `pnpm verify`。
4. 临时产物写本仓库 `tmp/<task-id>/{artifacts,cache,logs,profiles,scratch}/`；收尾只清理自己的任务目录。
5. 插件安装到 `test` Profile（端口 3094），不部署 desktop。
6. 资产路径始终相对 `workspace/`；代码与资产的分离由 `workspace/TEST_PROJECT.yaml` 的 `source.repo` / `assets.*` 承担。

## 四、冲突处理

文档与代码不一致时停下报告，不要猜；不要为了让两边一致而直接改写已稳定的资产正文。

## 五、文档写作与归档

不在工作台里（用 Codex / Claude 直接打开本仓库）时按本节落文件。本节即完整规则；自检命令见第 6 条，人工核对清单见本节末尾。

1. **文件落位**：需求台账 `workspace/docs/功能模块/requirements.yaml`；单条需求正文与该模块评审表 `workspace/docs/功能模块/<module_id>/README.md`；产品文档 `workspace/docs/功能模块/<module_id>/产品文档.md`；功能用例 `同目录/功能用例.csv`；证据 `workspace/reports/**`；项目上下文 `workspace/docs/PROJECT.md`；接口与场景台账 `workspace/automation/**`。`code/` 只放源码、构建配置、代码级单测与插件规格，不放需求正文、产品文档、功能用例与验收证据；`workspace/` 不放源码、构建产物、缓存与日志。
2. **需求**：新建一律 `status: draft`，模块 README 按八段写（背景与问题 / 目标与非目标 / 用户与场景 / 行为规则 / 验收标准 / 边界与异常 / 非功能 / 依赖、风险与待确认），AC 写「给定…当…则…」，判据落到状态码、字段值、阈值、时长或错误码。台账条目与模块 README 以稳定需求 ID 对齐、不互相复制。高风险需求至少两条 AC 且含异常或边界路径。`active` 正文冻结，评审记录写模块 README 的「评审表」（评审人、日期、结论、依据）。
3. **产品文档**：抄 [workspace/docs/产品文档模板.md](workspace/docs/产品文档模板.md) 的 12 章骨架，标题 `## <序号>. <标题>` 不改名不增删；第 8 章 A（角色 × 对象 × 操作）/ B（数据范围）/ C（越权与失败行为）三表都要有数据行，单用户也要显式写结论，空表等于没写；条目带「来源需求」（没有来源的写 `Q-xx` 待确认）；只写当前状态，计划中的内容进第 6 章「本期不包含」或第 12 章「待确认」。
4. **状态只能人推进**：不得把需求改成 `active`，不得改已 `active` 的需求正文与 AC，不得声称「已评审 / 已评审通过」。产品文档的 `version` / `updated` / 变更记录由改动人维护，`status` 只能由人改成 `active`。
5. **不写需求阶段分析**：痛点推导、方案取舍与候选对比、优先级、评审过程、排期与里程碑、任务拆解、进度与台账统计一律不进产品文档正文（第 12 章除外）。禁用词：友好 / 合理 / 尽量 / 等等 / 若干 / 尽快；不留 `TODO` / `待补`。
6. **交付前自检**：`code/` 下 `$env:PYTHONPATH="packages\dev-workbench\runtime;packages\dev-workbench\runtime\core"` 后跑 `python -m dev_workbench.cli product-docs --workspace F:\AgentWork\dsh-base\project --project dsh-workbench --json` 与 `... audit --workspace F:\AgentWork\dsh-base\project --project dsh-workbench`，`errors` 为空；无工作台时按本节末尾的人工核对清单逐条过。
7. **禁止**：除需求写作流程按规范新建 draft 所需字段及追加记录外，不手改 `requirements.yaml` 机器字段；不改已 `active` 需求、不删历史条目（要废弃就标「已废弃」并留来源需求）、不改机检口径与覆盖率分母、不自动 `git commit` / `git push`、不覆盖他人已写内容、不在 `workspace/` 放构建产物与缓存。

### 人工核对清单

没有工作台时（用 Codex / Claude 直接改文件）逐条人工核对：

- [ ] 每条 `draft` 需求都有八段正文与评审表行；`active` 需求正文没被改过。
- [ ] 产品文档 12 章齐全、顺序正确；第 8 章 A / B / C 三张表都有数据行。
- [ ] 产品文档里没有需求阶段的分析、排期、进度与台账统计。
- [ ] `F-xx` / `BR-xx` / `PERM-xx` 的「来源需求」都能在台账里找到。
- [ ] 功能用例 CSV 的「所属模块」列写的是完整模块 ID。
- [ ] `workspace/` 内没有绝对路径、没有指向仓库外的相对链接。

外部 Agent 直接改仓库时工作台看不到改动：产品文档的 `version` / `updated` / 变更记录由改动人维护，需求状态仍只能在工作台页面里流转；交付说明里写明自检结论。

## 六、文档预算与归档

进入仓库先读 [code/docs/README.md](code/docs/README.md)（唯一文档地图 + 真相源矩阵）。根目录不设 `docs/`；工程文档统一在 `code/docs/`，项目需求与产品资产统一在 `workspace/docs/`。规则本身按作用域维护在本文件、`code/AGENTS.md`、`workspace/AGENTS.md` 与 `code/docs/modules/*.md`，其它文档引用而不复述。

1. **三条禁止**：`code/docs` 不写实施流水（git log 是真相源，索引留在 `code/docs/implementation-progress.md`）；`workspace/` 不放机器产物、缓存、临时报告与模板副本；一次性计划落地即归档，`code/docs` 顶层不得出现日期型计划文档。
2. **归档位置**：实施记录进 `workspace/reports/实施记录/<年-月>/*.md`；计划与设计稿进 `code/docs/archive/plans/`，并在 `code/docs/archive/README.md` 记一行结论（哪次提交吸收了它）；验收报告只入库 `workspace/reports/*.md`，运行产物与证据 JSON 留在本机（`.gitignore` 已覆盖）。
3. **预算**（超过即先归档再加内容，不为达标删规则）：`code/docs` ≤ 2,400 行、`workspace/docs` ≤ 5,400 行、单份模块规格 ≤ 820 行、单模块需求正文 ≤ 420 行、单模块产品文档 ≤ 340 行、实施记录索引 ≤ 160 行。
4. **机检**：`cd code && node tools/check-docs.mjs`（已并入 `pnpm verify`），检查预算、禁放位置与「模块需求正文 ↔ 产品文档成对」。机检不过不得提交。
5. **删改顺序**：先移历史流水与一次性计划，再合并重复段落，最后才动措辞；需求正文的 AC / BR / PERM 编号与文案、README 八段、产品文档 12 章骨架属于机检口径，任何情况下不得删改。
