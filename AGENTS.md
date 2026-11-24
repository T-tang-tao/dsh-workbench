---
title: dsh-workbench 仓库说明
type: agent-guide
created: 2026-10-29
updated: 2026-11-22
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
├── .github/workflows/ ← CI/CD：dev 构建 Artifact，v*.*.* tag 发布 GitHub Release
├── code/              ← 插件源码工程与工程文档区（code/docs/，含业务规格、索引与历史归档）
└── workspace/         ← 资产工作区（需求 / 方案 / 用例 / 测试资产 / 报告）
```

| 目录 | 放什么 |
|---|---|
| `.github/` | GitHub Actions 工作流；发布口径见 [CI/CD 说明](code/docs/ci-cd.md) |
| `code/` | 插件源码、构建配置、代码级单测、唯一工程文档区 `code/docs/` |
| `workspace/` | 需求、方案、功能用例、pytest 用例与数据、测试环境、报告与证据 |

- 构建产物（`.tgz`、校验文件）只由 CI 上传到 Actions Artifact 或 GitHub Release，**不提交进仓库**；本地产物写 `tmp/<task-id>/artifacts/`。

- **项目根目录** = 仓库根目录（本目录），即 `code` 与 `workspace` 的父目录。
- **资产工作区** = `workspace/`；`workspace/TEST_PROJECT.yaml` 的 `project.root` 为 `".."`，即仓库根。
- 本仓库在 dsh-base 脚手架中的位置是 `project/dsh-workbench/`；工作区清单登记项为 `path: dsh-workbench/workspace`。

## 计划归档与分支协作规则

- 已收尾计划只作历史证据，不作活跃开发入口；如要恢复或启动新方向，先建立明确的活跃需求/计划入口并确认范围。
- 开发任务每轮只认领一个 Task ID，只使用本轮指定的一个需求/计划文件作为唯一需求输入；可读取完成任务所必需的工程规格和源码，但不得要求用户整目录上传或顺手扩大范围。
- 日常开发必须从最新 `dev` 分支创建本轮专属分支，命名遵循 `work/<task-id>-<short-name>`；不得直接在 `dev` 或 `master` 上开发。
- 代码、测试、必要文档和状态/证据必须在同一分支、同一 PR 更新；PR 目标固定为 `dev`。
- 只有验证真实通过且 PR 已合并到 `dev` 后，任务才可标记「已合并到 dev」；用户/项目负责人确认后才能标记「已验收」。不得虚报测试、在线验收或合并。
- `master` 仅用于正式发布集成；不得将未验收的开发分支直接合入 master。
- 发布集成：`dev` 上已验收的内容整体合入 `master`（merge，不 rebase、不 squash），`master` 不接受独立提交；正式版本在 `master` 或 `dev` 的同一提交上打 `v<package.json version>` tag，由 CI 生成 Release。

```mermaid
flowchart LR
    D["dev（最新）"] -->|"切分支"| W["work/&lt;task-id&gt;-&lt;name&gt;"]
    W -->|"pnpm verify 通过<br/>PR → dev"| D
    D -->|"push：CI 验证 + 构建 Artifact"| A["Actions Artifact（30 天）"]
    D -->|"已验收内容整体合入"| M["master（发布集成）"]
    M -->|"打 tag v*.*.*"| R["GitHub Release<br/>tgz + SHA256SUMS.txt"]
```

### dev 更新后的 test Profile 自动同步

- **只要 `dev` 代码更新，就自动构建并安装 test Profile，不再询问是否更新。** 标准命令是 `cd code && pnpm dev:sync`：`pnpm verify` → `pnpm pack:plugin` → `node tools/check-package.mjs` → 停旧 3094 实例 → `dsh plugin --profile test remove/add` → 重启 → 核对安装 `lib/host.js` 与源码构建 SHA256。
- 本地钩子：`code` 下执行一次 `pnpm hooks:install`，安装 `post-merge` / `post-checkout`；钩子只在当前分支为 `dev` 时后台触发同步，`work/*` 分支不自动安装。
- 同步镜像到 `tmp/dev-sync/`：包在 `artifacts/`、日志在 `logs/`、安装前 Profile/旧包备份在 `backup/`、状态在 `state.json`；失败时保留备份并报告，不静默吞错。
- GitHub 侧仍由 `.github/workflows/plugin-release.yml` 在 `dev` push 后自动执行 verify + 打包 + 上传 Actions Artifact；本地 `pnpm dev:sync` 不创建 GitHub Release，也不把 tgz 提交进仓库。
- 构建/发布不作为工作台产品能力实现；工作台只可在未来做只读的构建/发布可见性。

## 二、路由

| 我要做什么 | 先读 | 验证 |
|---|---|---|
| 改插件行为 / 源码 | [code/AGENTS.md](code/AGENTS.md)、[工程文档地图](code/docs/README.md)；再按改动范围定位对应模块规格 | `code/` 内 `pnpm verify` |
| 改需求 / 方案 / 用例 / 资产 | [workspace/AGENTS.md](workspace/AGENTS.md) | 工作台业务逻辑 + `audit` |
| 改 Work / Project 关联、Work 执行与成果闭环 | [Work 规格](code/docs/modules/work.md)、[Work 数据模型](code/docs/work-data-model.md)、[文档地图](code/docs/README.md) | `code/` 内 `pnpm verify` |
| 打包与安装插件 | [code/README.md](code/README.md) | `pnpm pack:plugin` + SHA256 核对 |

### Agent 工作流与任务路由

工作台不是「所有任务先读源码」的统一流程。Agent 必须先识别任务类型，再按任务契约加载上下文；不得把产品、需求、方案或测试设计任务擅自转成代码走读。

- **专业会话（consult）**：用户要分析、咨询或共创时，直接进入对应专业 Preset；按该任务的只读/写作边界工作，不自动创建 SuperAgent Ticket。
- **主控任务（task）**：涉及跨阶段推进、业务资产交付或需要验收时，进入当前项目的 SuperAgent 主控。主控先查现有资产与任务、判断直接回答/续接/拆分/建单；对话里先给分析结论（不显示任务卡），用户确认后才创建并启动 Ticket。用户明确要求直接建单执行时按明确指令处理。
- **SuperAgent 执行**：按任务 kind 选择阶段与前置上下文；缺失或过期上下文先补充/重新导入。Worker 全局并发由 Host 配置控制（默认 1），繁忙时 Ticket 排队；Host 负责 Eval、独立审核与 Ticket 状态流转，Agent 不直接改状态或 Eval。关键授权与验收遵循项目 Policy 和人工门禁。
- **业务资产仍归 Workbench**：SuperAgent 的任务、阶段、审批和审计记录独立持久化；需求、方案、测试、报告等业务资产仍以 Workbench 项目资产为准。SuperAgent 产物按既有 Workbench 流程审核、归档，不建立第二套业务资产真相源。

任务上下文按类型选择，而不是机械地全量读取：

| 任务类型 | 优先读取 | 何时读取源码 |
|---|---|---|
| 需求编写 / 需求评审 | 项目上下文、需求写作规范、模块索引、现有需求、反馈与相关产品资料 | 仅当任务明确涉及现状核实或实现约束时 |
| 方案审阅 | 模块 README、现有需求、关联反馈、相关产品/技术资料 | 需要验证技术可行性时再读相关代码 |
| 产品文档 | active 需求、现有产品文档、12 章模板、功能用例及模块规则 | 仅为核实当前实现行为时 |
| 功能用例设计 | 已确认需求、对应产品文档、既有 CSV 与测试规范 | 不默认走读源码；需求/产品定义不足时先指出缺口 |
| 开发实现 | 需求与验收标准、已确认产品文档、技术方案、工程规则与架构规格 | 计划确认并获准开始开发后，读取相关代码 |
| 测试设计 / 执行 | 需求、产品文档、功能用例、接口/场景资产、环境与测试规则 | 仅在定位实现差异或缺陷原因时读取相关代码 |
| 代码分析 / 重构 | 项目规则、工程架构与模块规格、目标代码及相关测试 | 任务本身即要求分析源码时 |

上下文发生冲突时，以对应领域的权威来源为准；发现规格、资产与实现不一致，先报告差异和影响，不自行选择一方覆盖另一方。

## 三、硬约束

1. 业务规则以对应模块规格为准：Workbench 查 `code/docs/modules/workbench.md`，SuperAgent 查 `code/docs/modules/superagent.md`；工程结构查 `code/docs/architecture.md`。先通过文档地图定位，再按需检索相关章节，禁止把整份模块规格设为所有源码任务的必读文件。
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
2. **规格吸收与归档边界**：实施记录与验收报告用于追溯执行事实、测试结果和验收证据，不代替当前规格。已收尾功能中仍有效的产品行为、领域边界、数据契约和工程约束，应在实现/验收收尾时并入对应的现行模块规格、数据模型或架构文档；不要另建一份与现行规格重复的“已完成说明”。归档计划只作为历史设计与任务证据；其目标、任务状态和未来设想不得被当作当前行为。已吸收规则以现行规格为准；未吸收的内容必须明确未实施、暂缓或待确认。


3. **预算分两层，分工不同**（行数按内容行计：文件末尾的换行不另算一行，与 `wc -l` 一致）。
   - **单文件上限是硬约束**：它管「这一份要能一次读完」，超了就是结构该拆。单份模块规格 ≤ 820 行、数据模型 ≤ 450 行、提示词契约 ≤ 120 行、文档地图 ≤ 80 行、架构总览 ≤ 60 行、实施记录索引 ≤ 160 行、单模块需求正文 ≤ 420 行、单模块产品文档 ≤ 340 行。
   - **总量是趋势指标**：它管「整体有没有无感膨胀」，不管单条内容好坏。`code/docs` 越过 5,000 行报 WARN、越过 6,000 行拦截；`workspace/docs` 越过 5,800 行报 WARN、越过 6,600 行拦截。
   - **两层判断互不否决**：总量管整体规模，单文件上限管「这一份能否一次读完」；两者各自独立。越过告警线先确认没有重复段落；越过拦截线先归档或合并，不为达标删规则。
4. **机检**：`cd code && node tools/check-docs.mjs`（已并入 `pnpm verify`），检查预算、禁放位置与「模块需求正文 ↔ 产品文档成对」。机检不过不得提交。
5. **删改顺序**：先移历史流水与一次性计划，再合并重复段落，最后才动措辞；需求正文的 AC / BR / PERM 编号与文案、README 八段、产品文档 12 章骨架属于机检口径，任何情况下不得删改。
