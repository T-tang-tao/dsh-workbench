---
title: Prompt 管理与运行时装配架构决策
type: design
status: accepted
created: 2026-12-07
updated: 2026-12-07
issues: 123
decision: repo-markdown-prompt-pack
scope: Prompt Inventory、存储与装配方案比较、ADR、版本治理、Worker 试点迁移与回滚边界
---

# Prompt 管理与运行时装配架构决策

> **状态边界**：第 2 节为迁移前盘点，不是当前运行时清单。Worker 试点、主控与审核静态指令、八个 preset、客户端静态指令以及 Skill 打包清单已落地；第 7 节说明目前可验证的范围和结项缺口。现行 Prompt 行为仍以 [提示词契约](../prompt-contract.md)、[SuperAgent 规格](../modules/superagent.md) 和实现为准；本文同时保留目标架构与后续迁移边界。

## 1. 范围与非目标

本轮要回答四个问题：

1. 当前有哪些仓库自有文本会进入模型上下文，分别从哪里来、怎么装配、版本由什么决定。
2. Prompt 正文继续放 TypeScript、外置为仓库内 Markdown、构建期编译，还是引入远程 Registry。
3. 选定方案的稳定 ID、组合顺序、变量契约、失败策略和版本治理规则。
4. 第一阶段只迁移哪个 Agent/工作流，什么情况下必须回滚。

非目标：

- 不迁移工具权限、文件访问、命令 guard、Policy/Mandate、审批、Host 状态机和确定性 Eval；这些是代码强制边界，不是 Prompt。
- 不引入在线 Prompt 编辑器、数据库 Prompt Registry 或生产环境热更新。
- 不在本轮修改 `cordis.patch.yml`、`prompts.ts`、`promptBook.ts` 或任何运行代码。
- 不重写 SuperAgent 状态机、Agent 调度和 Eval 架构。

## 2. 现状 Prompt Inventory

### 2.1 注入面总览

| ID | 来源 | 用途 | 注入方式 | 版本来源 |
|---|---|---|---|---|
| PR-01 | `cordis.patch.yml` 的 `persona.prefix` | 8 个 Agent preset 的角色、职责与红线 | 会话创建时由 `@deepseek-ai/dsh-persona` 写入 system prompt | 插件包版本 + Git 提交 |
| PR-02 | `prompts.ts` 的 `rolePrompt()` | Worker 通用静态角色：只做本 Ticket、Git 受控、不启动正式测试、必须 report | `Runtime.section` 写入 system prompt，section `dsh-workbench-superagent`，order 92 | 源码版本 |
| PR-03 | `prompts.ts` 的 `ORCHESTRATOR_PROMPT` | SuperAgent 主控角色与建单/审批边界 | 主控会话创建时作为 `roleText` 写入同一 system prompt section | 源码版本 |
| PR-04 | `prompts.ts` 的 `buildWorkControlPrompt()` | 工作任务主控的项目绑定、项目选择与 Work 边界 | `Runtime.section` 写入 system prompt，section `dsh-workbench-work-control` | 源码版本 + 当前 Work 事实 |
| PR-05 | `prompts.ts` 的 `STAGE_INSTRUCTIONS` | 六个阶段各自该做什么 | 每次派发拼进 Worker 消息 | 源码版本 |
| PR-06 | `prompts.ts` 的 `buildWorkerPrompt()` | Worker 派发主体：Ticket、目标、阶段、权限、计划、来源、历史、验收标准、工作目录、report 契约 | 作为 user assignment 消息投递，并写入任务产物 `prompt.md` | 源码版本 + Ticket 事实 |
| PR-07 | `eval.ts` 的 `CHECK_CONTRACTS` + `prompts.ts` 的 `STAGE_CHECKS` | 把本阶段会被机检的规则文本注入 Worker | `acceptanceContractBlock()` 派生后进入 PR-06 | 源码版本；check 名与映射同批变更 |
| PR-08 | `promptBook.ts` 的 `PROMPT_SECTIONS` / `teamRules()` | 团队可编辑的沟通、Ticket 范围、交付规则 | 作为「团队规则」拼进 PR-06 | `prompt:versions` revision，最多 20 版，每段上限 4000 字符 |
| PR-09 | `skills/*/SKILL.md`、`skills-ui/*/SKILL.md` | 15 个按需加载的方法与模板 | `@deepseek-ai/dsh-skill-filesystem` 注册；`@deepseek-ai/dsh-tool-skill` 按需加载正文 | 插件包版本 + Git 提交 |
| PR-10 | `client/agent.ts`、`client/requirementTasks.ts`、`client/devTasks.ts`、`client/proposalTasks.ts` | 页面交接给专业 Agent 的任务 prompt：项目、资产根、目标、模式、期望产物、写回边界 | 会话首条 user 消息 | 源码版本 + 页面上下文 |
| PR-11 | `superagent/host/plan.ts` 的 `REVIEW_INSTRUCTION` | 需求、代码、交付汇总三类审核步骤指令 | 写入计划步骤 `instruction`，随派发进入 Worker 消息 | 源码版本 |
| PR-12 | `superagent/host/service.ts` 的 `workerPrompt()` 内联块 | 审核步骤要求、上一轮审核未通过修复要求 | 拼进 PR-06 | 源码版本 + 审核记录 |
| PR-13 | 仓库根 `AGENTS.md`、`workspace/AGENTS.md`、项目 `AGENTS.md` | 仓库、资产工作区和项目三级强制规则 | `@deepseek-ai/dsh-agent-instructions` 注入，`maxBytes: 65536` | 外部文件内容 + Git 提交 |

**边界说明**：工具 schema、工具描述、`dsh_superagent_*` 参数约束、权限校验、Eval 判定和 Host 状态机不纳入 Prompt Pack。它们可以出现在 Prompt 文本里作为说明，但执行真相仍在代码。

### 2.2 八个 Agent preset

`cordis.patch.yml` 当前声明 8 个 preset（#123 正文写 7 个，实际多出 `project-init`）：

| Preset | 角色 | 主要 Prompt 特征 |
|---|---|---|
| `project-init` | 项目初始化顾问 | 只读检查，问题卡沟通，确认前不初始化 |
| `requirement-engineer` | 需求分析师 | 需求草稿、AC、台账与模块规则、人工评审边界 |
| `development-engineer` | 开发工程师 | 先计划后归档，确认后再实现，报告未验证项 |
| `dev-workbench` | 测试工程师 | 测试流程、证据分层、不伪造通过 |
| `workbench-orchestrator` | 主控 Agent | 建单、调度、验收、只读边界 |
| `requirement-reviewer` | 需求审核 Agent | 只读，结构化审核，只审需求 |
| `code-reviewer` | 代码审核 Agent | 只读，审 diff，绑定 HEAD，按严重级别判定 |
| `uiux-design-engineer` | UI/UX 设计工程师 | UI 影响判定、设计简报、隔离原型、不批准自己的设计 |

### 2.3 十五个 Skill

- `skills/`：`requirement-writing`、`product-doc-writing`、`test-workflow`、`test-design`、`assertion-check`、`env-check`、`error-retry`、`log-analysis`、`report-template`、`traceability`、`role-definition`。
- `skills-ui/`：`ui-impact-triage`、`ui-design-brief`、`ui-product-ux`、`ui-prototype`。

Skill 已经是外置 Markdown，但当前只有 frontmatter `name`/`description` 被发现，正文按需加载；没有统一 Prompt ID、独立版本和内容哈希。

### 2.4 当前装配方式

当前没有统一 Composer，各来源分别写入模型上下文：

1. **system prompt**：preset persona 前缀、`agent-instructions` 注入的 AGENTS 规则、时间上下文、`rolePrompt()` 或 `ORCHESTRATOR_PROMPT`、Work 控制段、Skill 元数据。
2. **user message**：页面交接任务 prompt；Worker assignment prompt；审核/修复/重派消息。
3. **按需工具结果**：`tool-skill` 加载的 Skill 正文。
4. **任务产物**：`prompt.md` 保存完整派发 prompt，用于事后核对。

组合顺序由调用点决定，冲突由模型自行消化，没有显式优先级或冲突检测。

### 2.5 主要差距

| 差距 | 事实 | 风险 |
|---|---|---|
| 双份主控角色 | `cordis.patch.yml` 的 `workbench-orchestrator` persona 与 `ORCHESTRATOR_PROMPT` 同时存在 | 两处措辞漂移后模型收到冲突指令 |
| 审核规则三处维护 | preset persona、`REVIEW_INSTRUCTION`、`workerPrompt()` 内联审核块 | 审核口径不一致，修改漏一处 |
| 无稳定 Prompt ID | 只能按文件、常量名或字符串定位 | Session 无法追溯实际使用的片段版本 |
| 无统一版本记录 | 只有插件版本和 `prompt.md` 全文 | 无法回答「这次执行用了哪版 Prompt」 |
| 正文与代码耦合 | 大部分正文是 TypeScript 常量 | 审阅 diff 困难，修改必须走代码变更 |
| 团队规则旁路 | PromptBook 可运行时修改，下一条派发生效 | 同一 Ticket 的不同 Assignment 可能使用不同团队规则，缺少与内置 Prompt 的隔离和覆盖审计 |
| 文档与测试口径漂移 | `prompt-contract.md` 的检查映射仍标「暂无机检」，实际已有 `promptContract.test.ts` | 维护者误判现有保障 |

## 3. 候选方案比较

### 方案 A：TypeScript 常量 + 统一 Registry/Composer

保留现有写法，把散落在 preset、`prompts.ts`、`service.ts`、客户端任务构造器里的正文收进一个模块，增加稳定 ID 和组合函数。

- 优点：改动最小；类型检查、单测和构建链路不变；无资源加载失败。
- 缺点：正文仍与代码耦合；Prompt 变更无法独立审阅；包外无法看到完整清单；版本只能跟代码走。
- 迁移成本：低。
- 失败模式：漏迁移某个调用点后仍能运行，但存在隐式旧路径。

### 方案 B：仓库内 Markdown Prompt Pack + manifest + Loader/Composer（推荐）

Prompt 正文放仓库内受版本控制的 Markdown；`manifest.yaml` 声明稳定 ID、类型、适用 Agent/阶段、变量和包含关系；代码只保留 Loader、Composer、动态事实和强制控制。

- 优点：正文可独立 diff/评审；manifest 可校验；稳定 ID 和版本可写入执行记录；与现有 Skill 的资源打包方式一致；无需远程服务。
- 缺点：需要 Loader、manifest schema、组合顺序、变量校验和打包测试；运行时多一次资源读取。
- 迁移成本：中。
- 失败模式：资源漏打包、路径解析错误、manifest 与文件不一致。必须构建期和安装后 smoke 双重校验，失败即拒绝派发。

### 方案 C：构建期把 Markdown 编译为 TypeScript 产物

源文件仍是 Markdown，但构建时生成一个 TS/JS 常量模块，运行时只引用生成物。

- 优点：运行时无文件 I/O；保留 Markdown 编辑体验；包内路径问题少。
- 缺点：多一层代码生成；生成物与源文件可能不同步；调试时要区分源文件和编译产物；仍需 manifest 和组合器。
- 迁移成本：中高。
- 失败模式：生成步骤被跳过或缓存陈旧，运行的是旧 Prompt；需要额外的生成物一致性检查。

### 方案 D：远程 Prompt Registry / 数据库 / 在线编辑器

- 优点：可不发版更新；集中管理多环境。
- 缺点：引入服务依赖、鉴权、网络失败、数据迁移和审计复杂度；当前没有跨版本分发或运行时编辑的真实需求。
- 结论：本轮明确不采用。Prompt 变更继续随代码发布，避免把行为规则变成不可审计的远程配置。

### 3.1 比较结论

| 维度 | A | B | C | D |
|---|---|---|---|---|
| 正文可独立评审 | 弱 | 强 | 强 | 强 |
| 运行时可审计 | 中 | 强 | 强 | 强 |
| 打包/安装风险 | 低 | 中 | 中 | 高 |
| 迁移成本 | 低 | 中 | 中高 | 高 |
| 需要新增基础设施 | 否 | 否 | 构建生成 | 是 |
| 适合当前阶段 | 过渡 | **采用** | 备选 | 拒绝 |

## 4. ADR 决策

### 4.1 决策

采用**方案 B**：仓库内 Markdown Prompt Pack + 显式 manifest + 统一 Loader/Composer；构建期和 CI 做静态校验，运行时不访问网络、不查数据库、不做热更新。

方案 C 作为未来性能或打包需要时的备选，不在本轮实施。方案 A 只作为迁移前的现状，不作为目标架构。

### 4.2 逻辑组件

| 组件 | 职责 | 不做什么 |
|---|---|---|
| Prompt Sources | `prompt-packs/` 下的 Markdown 正文与 manifest | 不存放权限、工具 guard、状态机 |
| Prompt Registry | 稳定 ID、类型、版本、适用 Agent/阶段、变量声明 | 不按目录遍历顺序决定组合 |
| Prompt Loader | 读取、解析、schema 校验、内容哈希、缓存 | 不静默跳过缺失文件 |
| Prompt Composer | 按显式清单组合、校验变量、检测循环/冲突/预算 | 不让后加载片段覆盖核心安全段 |
| Prompt Runtime | 向 Host 提供最终文本和元数据 | 不改写 Eval、Ticket 或权限 |
| Prompt Tests | manifest、组合、变量、预算、打包、行为回归 | 不用快照替代真实行为验证 |

建议目录只表达职责，不要求本轮创建：

```text
prompt-packs/
  manifest.yaml
  core/
  agents/
  workflows/
  tasks/
```

`prompt-packs/` 必须加入插件包 `files`，Loader 通过与 Skill 相同的包根解析方式定位资源；安装态缺少资源时启动或派发必须失败，不能只在开发态可用。

### 4.3 稳定 ID 与 manifest 契约

每个片段必须有稳定 ID，建议使用点分层级：

- `core.worker-safety`、`core.report-contract`
- `agent.requirement-engineer`、`agent.code-reviewer`
- `workflow.worker.stage.development`
- `task.requirement.handoff`、`task.test.handoff`

manifest 至少声明：

| 字段 | 说明 |
|---|---|
| `id` | 稳定且唯一，不以文件路径作为 ID |
| `version` | 片段整数版本，内容变更必须递增 |
| `type` | `core` / `agent` / `workflow` / `task` |
| `appliesTo` | Agent preset、阶段或任务类型 |
| `includes` | 显式包含的片段 ID 列表 |
| `variables` | 变量名、是否必需、默认值策略 |
| `budget` | 片段或组合后的字符上限 |
| `source` | 相对包根的 Markdown 路径 |

规则：

- 组合顺序必须来自 manifest 的显式列表，不依赖文件系统枚举。
- 变量只允许白名单替换；缺失必需变量、未知变量、循环 include、重复 ID、预算超限都在加载或组合阶段失败。
- 不允许静默回退到空 Prompt 或不安全的默认 Prompt。
- 核心安全段只能由代码引用，不能被项目规则、团队规则或用户规则覆盖。

### 4.4 组合顺序与优先级

目标组合顺序固定为：

1. `core`：身份、只处理本 Ticket、不启动正式测试、Git 受控、不部署、必须 report。由代码强制选择。
2. `agent`：当前 Agent preset 的角色与职责。
3. `workflow`：当前阶段或工作流片段。
4. `task`：本次任务类型模板。
5. `project`：项目/工作区 AGENTS 规则快照，只读。
6. `team`：PromptBook 团队规则，作为最后追加的可编辑层。

约束：

- 后层只能补充，不能删除或改写前层的安全红线；冲突检测发现同一 ID 重复或核心段被覆盖时失败。
- 动态事实（Ticket、目标、AC、来源、历史、权限）继续由代码组装，作为 user message，不写入 Prompt Pack 正文。
- 验收契约继续由 `eval.ts` 的 `CHECK_CONTRACTS` 派生，不从 Markdown 复制第二份 check 清单。
- 工具 schema、参数校验和权限仍由代码与平台提供，Prompt 只做说明。

### 4.5 版本治理

| 对象 | 版本规则 | 记录位置 |
|---|---|---|
| 插件 | `packages/dev-workbench/package.json` 版本是发布唯一版本 | 包元数据、Release |
| Prompt Pack | manifest 声明 pack 版本；任一正文变更递增对应片段版本 | `manifest.yaml` + Git 提交 |
| 内容哈希 | 对规范化后的正文和 manifest 计算稳定哈希 | 构建产物、Session 审计元数据 |
| 团队规则 | PromptBook revision，CAS 保存，最多 20 版 | `prompt:versions` |
| Session | 记录 pack 版本、片段 ID+版本、组合哈希、插件版本 | Session/Report 审计字段 |
| 完整文本 | 继续写入任务产物 `prompt.md`，不默认写入普通日志 | 任务产物目录 |

变更流程：

1. Prompt 变更必须走 PR，diff 可审阅，说明影响 Agent/阶段和兼容性。
2. CI 校验 manifest schema、ID 唯一性、include 闭合、变量声明、预算和资源打包。
3. 只有通过测试和打包校验才随插件发布；不允许生产环境热更新。
4. 回滚以发布版本为单位：回退代码和 Prompt Pack 一起回退，不提供运行时降级到旧正文的旁路。
5. PromptBook 团队规则可独立回退 revision，但不得覆盖核心安全段。

安全边界：

- Prompt 是行为指导，不是安全边界；所有权限、工具 guard、路径限制、审批和 Eval 仍由代码执行。
- 项目级和团队级自定义只能追加规则，不能关闭核心红线或修改机检口径。
- 审计元数据只记录必要 ID、版本和哈希；完整正文的持久化继续受 `prompt.md` 现有产物边界约束。

### 4.6 取舍后果

- 接受新增 Loader/Composer 和 manifest 校验成本，换取正文可独立评审与可追溯。
- 接受运行时不热更新，换取变更与插件发布、测试证据和回滚点一致。
- 接受资源打包与安装态加载测试成本，换取不再依赖 `lib/` 内硬编码正文。

## 5. 试点迁移范围与回滚边界

### 5.1 试点选择

选择 **SuperAgent Worker 派发链路**作为第一个试点，因为它同时覆盖静态角色、阶段规则、动态事实和验收契约，且已有 `promptContract.test.ts` 与派发测试。

试点迁移：

- `rolePrompt()` 的静态角色正文。
- `STAGE_INSTRUCTIONS` 的六段阶段规则。
- `buildWorkerPrompt()` 中不随 Ticket 变化的框架文本与章节标题。

试点不迁移：

- `CHECK_CONTRACTS`、`STAGE_CHECKS`、Eval 判定和任何机检逻辑。
- Ticket、AC、来源、历史、权限、工作目录等动态事实的组装代码。
- 主控、Reviewer、UI/UX preset、客户端任务 prompt 和 Skill 正文。

### 5.2 迁移步骤

1. 建立 `prompt-packs/`、manifest schema、Loader/Composer 和校验测试。
2. 把试点正文逐字迁入 Markdown，保持文本等价；用现有测试和快照 diff 证明派发文本保持等价。
3. Worker 派发只走新 Composer，不保留运行时双读或静默回退。
4. 在开发态、测试态和打包安装态分别验证资源可加载、prompt 预算和去重检查通过。
5. 试点通过后，再按 preset、Skill 元数据、客户端任务 prompt、审核指令分批迁移；每批独立 PR 和回滚点。

### 5.3 回滚边界

- 任一阶段失败，回退整个发布版本，不在运行时切换到旧 TypeScript 正文。
- 旧正文可以作为测试 fixture 保留，但不得成为第二运行路径。
- 资源缺失、manifest 非法、变量缺失、组合循环、预算超限时安全失败，返回可诊断错误并拒绝派发；不得用空 Prompt 继续执行。
- Prompt Pack 回滚不得绕过工具权限、Host 状态机、Eval 或人工审批。

## 6. 后续实现范围（供 #123 拆分）

| 阶段 | 范围 | 验收边界 |
|---|---|---|
| Phase 2A | Prompt Pack、manifest、Loader/Composer、校验测试 | 不改变现有行为；资源打包与失败关闭可测 |
| Phase 2B | Worker 试点迁移 | 文本等价、派发回归、安装态加载通过 |
| Phase 3A | 8 个 preset 与审核指令迁移 | 消除主控双份和审核三处维护 |
| Phase 3B | 客户端任务 prompt 与 Skill 元数据登记 | 稳定 ID、版本、变量契约完整 |
| Phase 4 | Session 审计元数据、版本追溯、回滚流程 | 可从 Session 定位 pack/片段版本；有回滚演练证据 |

Phase 2A 与 Worker 试点已完成。Phase 3A 的主控 Host 角色改由 `agent.orchestrator.role` 提供，项目主控与 Work 主控仍通过同一 Host 入口注入逐字等价的正文；Pack ID 保持 `worker` 以兼容既有审计记录，版本升为 2。本批不改变 `persona.prefix`、Work 动态绑定段或审核指令，主控角色去重与其它迁移仍待完成。

Phase 3A 的审核计划默认指令与审核派发段也已纳入 Prompt Pack。审核派发记录实际模板版本；对已保存的历史／自定义计划，仅在内容等于当前默认规则时才归因到对应规则版本。此批不迁移 preset persona，Host 权限和 Eval 门禁不变。

Phase 3A 已将八个 Cordis preset 的 persona 正文迁入 `prompt-packs/presets/`，每个正文有独立稳定 ID 与版本；Cordis 通过插件包自身的路径读取原始文本，继续由 DSH persona 解析 `{{model}}`。主控 Host 注入与 preset 注入仍各有职责，此批不合并两者的指令，也不改变工具、权限或模型设置。

Phase 3B 的项目初始化、开发任务拆解和方案审阅已使用浏览器端的版本化 catalog。它只维护静态描述、稳定 ID 和占位符；项目路径等运行时事实仍由页面传入，替换后的用户文本不做二次解释。通用 Agent 派发与需求任务的静态行为条款分别登记为 `client.agent.dispatch` 和 `client.requirement.tasks`，保持原路由、变量与权限。条款内容变更需提升对应组版本；动态绑定、实时资产路径和用户原话仍留在调用方。

Skill 正文仍由 Cordis 从原目录按需加载，不复制到 Prompt Pack。`prompt-packs/skill-catalog.json` 登记内置 Skill 的稳定 ID、版本、来源、实际使用的 preset 和按 LF 规范化后的 SHA-256。修改正文时，同步提升条目版本并重新计算哈希；新增、删除或改变 preset 使用范围时，同步更新登记。打包检查从解包产物验证正文和接线。该目录是发布清单，不代表每次 Session 实际读取了某个 Skill。

## 7. 维护流程与验收证据

### 7.1 改一条提示词时怎么做

1. 先定位注入位置和消费者（见第 2 节），确认改的是行为表述，不是权限、审批或机检。动态 Ticket、验收项和用户原文继续由调用方提供。
2. 服务端静态片段新增时分配稳定 ID，在 `prompt-packs/manifest.yaml` 注册版本、变量、包含项及预算；修改时提升受影响片段的版本，保持已有 ID。按第 4.4 节明确组合位置，覆盖正常、缺参和超预算路径。变更审核规则时同时验证历史或自定义指令不会被误记成当前默认版本。
3. 浏览器条款保留在客户端 catalog，提升相应条款组的版本；验证派发入口、动态字段和确认条件。Skill 则更新发布清单中的版本、哈希及 preset 接线，不能把“包里有”当成“会话使用过”。
4. 从 `code/` 执行 `pnpm verify`、`pnpm pack:plugin`，再执行发布流程的包检查及干净安装验证。PR 说明受影响的入口、哪些派发文本保持等价、哪些行为有意改变，并把自动化与真实会话证据分开记录。

### 7.2 如何核对一次执行

使用测试 Profile 内新建的普通 Ticket，分别记录第一次派发、重试和需要独立审核的派发。在任务完整记录的「执行」页展开本次 Session 的「派发提示词追溯」，按 Ticket/Assignment/Session 定位 `promptTrace`；历史会话缺记录时显示「未记录派发追溯」，不拿新版本补写旧证据。随后核对 pack 版本、实际记录的片段 ID/版本/内容哈希和合成哈希，并保留所用插件构建 SHA。将无变更与有变更两次派发分开比对：同样输入、规则和版本应可复现；改阶段规则应反映在对应片段上；历史审核指令不能获得当前默认片段标识。

团队规则、客户端首条消息、Cordis preset 和按需 Skill 的版本信息来源不同。不得把发布清单、浏览器 catalog 或仓库当前版本当作旧 Session 的实际组成。共享证据只包含版本、哈希、记录标识和验证结果，不附完整派发正文、用户原话或项目数据。

### 7.3 回滚演练

- 从已通过验证的两次构建取得当前及上一份完整插件包，校验两个包的 SHA-256。避免使用浮动版本或只换 Prompt 文件。
- 使用隔离测试 Profile。安装当前包，记录插件包、Pack 和片段版本；创建可识别的测试项目数据。停止宿主，卸载当前插件，安装上一份完整包后重启。先在测试 Profile 核对数据兼容性，不对真实工作区做降级试验。
- 核对上一份插件确实安装成功、原测试数据仍可读、全新派发绑定到上一份包的实际版本，且无权限的操作仍被代码拒绝。只记录可重现的命令、两个包的标识、观测结果和失败点；不要拿同版重装或 HTTP 200 代替回滚证据。
- 失败时保留日志与测试数据并恢复到之前验证过的包；不启用旁路或空 Prompt 回退。

### 7.4 代码交付与真实环境验收

| 核对项 | 已有证据 | 边界／仍需验证 |
|---|---|---|
| 静态迁移及兼容 | Worker、主控、审核、preset、浏览器及 Skill 切片已入 `dev`，对应 PR 有回归记录 | 动态 Ticket、验收项、历史和强制工具契约继续由调用者生成，不当成可编辑模板 |
| 发布包加载 | [完整验证、打包和三平台安装](https://github.com/T-tang-tao/dsh-workbench/actions/runs/47832264986)通过 | 安装启动与真实模型完成任务是不同的门槛 |
| 安装态运行时追溯 | Linux 隔离 Profile 安装 [`c528aa2` CI 构建](https://github.com/T-tang-tao/dsh-workbench/actions/runs/47832095412)；Worker 首派、暂停后重派、独立需求 Reviewer 的 Session 都匹配派发哈希。旧、新 Session 分别保留规则 revision 0、1 | `promptTrace` 记录 Host 派发及登记的片段；不宣称还原完整模型上下文。Cordis persona、浏览器首条消息、外部 AGENTS 文件及 Skill 按需读取是独立通道，不能用打包清单推断单次会话实际读取内容 |
| 模型传输与结构化结果入账 | 同一隔离安装态，回环替身驱动真实 Agent 工具调用：Worker 的进展 Report 入账；独立代码 Reviewer 的结论入账并绑定合成仓库当前 HEAD。另有[派发失败与重试回归](https://github.com/T-tang-tao/dsh-workbench/pull/137) | 回环替身只验证协议、权限路径和入账，预设输出不能证明真实模型理解提示词、完成任务和给出独立可验审核 |
| 发布回滚 | [Linux v4→v1 整包回退](https://github.com/T-tang-tao/dsh-workbench/pull/135)核对包与清单、启动、Runtime 就绪和测试数据保留 | 不声称其他系统的降级或旧版真实模型派发已通过 |

真实模型验收：在已连接并获准使用的 test Profile，仅用合成项目。先用 Worker 产出可机检的小变更与 Report，再让独立 Reviewer 对同一 HEAD 给出结构化结论，核对通过条件、会话追溯、旧审核失效和未执行项，不把模型自述作为通过凭据。本轮按维护者决定先完成 dev 代码收口；这项真实环境验收暂缓，留待维护者在测试时反馈。未执行，不计为通过。
