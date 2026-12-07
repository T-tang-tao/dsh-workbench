---
title: SuperAgent 工作流现状审计（#121 Phase 0）
type: design
status: draft
created: 2026-12-07
updated: 2026-12-07
issues: 121
scope: 任务分级、并发与调度、质量门禁、度量与反馈、Phase 1–4 拆分
---

# SuperAgent 工作流现状审计（#121 Phase 0）

> **状态边界**：本文是 #121 Phase 0 的只读现状审计，不改变运行代码。结论来自仓库规格与实现静态走读，未在 `test` Profile 启动真实 Ticket，也未执行端到端验收；未验证项在 §8 明确列出。

## 1. 结论摘要

SuperAgent 已经具备一条可运行的研发闭环：`kind` 决定阶段模板，Host 维护 Ticket / Assignment / Session 状态，Worker 按阶段执行，Eval 做确定性验收，独立 Reviewer 绑定 HEAD 审核，人工审批与 PR CI 做最终门禁。反馈台账与反馈工作流也已经存在。

主要缺口不在「有没有流程」，而是任务复杂度、计划依赖和质量证据还未形成可验证闭环。#121 负责流程规模与交付门禁，工程审视强度另见 #122，两者不是同一分类。

1. **任务分级只有阶段模板，没有工程深度分级**。`kind` 决定走哪些阶段，但没有标准开发、深度工程审视、全面技术审计的触发契约；`feature` 与未知类型都落到全流程。
2. **质量门禁强在证据存在性，弱在工程质量**。Eval 能判定汇报、AC 证据、交付物、正式测试、审核绑定与提交一致性，但没有性能基线、复杂度、边界/并发审视和架构取舍的确定性要求。
3. **并发是全局单槽默认值**。`maxConcurrentWorkers` 默认 1，所有执行、审核、测试、交付 Assignment 共享同一槽位；有 FIFO 队列与恢复，但没有优先级、项目配额、公平性或容量压测证据。
4. **度量只有看板计数与阶段进度**。事件、Assignment、Session、Report、Eval、Review 都有时间戳，但没有周期时间、排队等待、重试率、返工率、测试证据来源比例等口径。
5. **反馈闭环有台账与关联字段，缺少自动闭环**。反馈可标记 `open/converted/closed` 并回填 `linked_requirement_id`，但没有自动关联 Ticket、按发布/验收关闭反馈或趋势统计。
6. **规则存在多条独立注入路径**。#123 已把 Worker、主控和 Reviewer 静态规则迁入 Prompt Pack，另有 Cordis preset、浏览器 catalog 与 Skill 发布清单；不能把打包目录当成实际会话上下文。

§7 的深度审视项由 #122 实现。#121 按 Issue 原范围依次处理 Quick Fix / Feature / Full Project 路由、分层证据、依赖与隔离、度量和反馈。当前不提高默认并发，也不把 CI、静态审阅或安装冒烟等同真实闭环。

## 2. 审计范围与证据边界

### 2.1 覆盖范围

| 维度 | 本次审计内容 |
|---|---|
| 任务分级 | Ticket `kind`、阶段模板、默认计划、Review 步骤、ProjectPolicy |
| 并发与调度 | Worker 槽位、队列、同 Ticket 保护、重试、停止、恢复、隔离 |
| 质量门禁 | 权限、仓库检查、Eval、Reviewer、人工审批、PR/CI |
| 度量 | 事件与账本字段、已有统计、缺失指标 |
| 反馈 | 反馈台账、反馈工作流、反馈→需求关联与状态 |

### 2.2 证据来源

- 规格：[SuperAgent 规格](../modules/superagent.md)、[Prompt 契约](../prompt-contract.md)、[Prompt 架构决策](prompt-architecture.md)、[文档地图](../README.md)。
- 编排与状态：[service.ts](../../packages/dev-workbench/src/superagent/host/service.ts)、[dispatch.ts](../../packages/dev-workbench/src/superagent/host/dispatch.ts)、[slots.ts](../../packages/dev-workbench/src/superagent/host/slots.ts)、[recovery.ts](../../packages/dev-workbench/src/superagent/host/recovery.ts)、[autonomy.ts](../../packages/dev-workbench/src/superagent/host/autonomy.ts)。
- 质量门禁：[eval.ts](../../packages/dev-workbench/src/superagent/host/eval.ts)、[promotion.ts](../../packages/dev-workbench/src/superagent/host/promotion.ts)、[plan.ts](../../packages/dev-workbench/src/superagent/host/plan.ts)、[gh.ts](../../packages/dev-workbench/src/superagent/host/gh.ts)。
- 度量与反馈：[board.ts](../../packages/dev-workbench/src/superagent/host/board.ts)、[run-center.ts](../../packages/dev-workbench/src/superagent/host/run-center.ts)、[store.ts](../../packages/dev-workbench/src/superagent/host/store.ts)、[feedback-workflow.ts](../../packages/dev-workbench/src/host/feedback-workflow.ts)、[feedback.py](../../packages/dev-workbench/runtime/workbench/feedback.py)。
- 仓库检查：[package.json](../../package.json)、[plugin-release.yml](../../../.github/workflows/plugin-release.yml)、[check-docs.mjs](../../tools/check-docs.mjs)、[check-content.mjs](../../tools/check-content.mjs)。

### 2.3 判断口径

- **已符合**：规格与实现一致，且有测试或确定性代码路径。
- **设计缺失**：当前规格没有定义该能力。
- **实现缺失**：规格或 Issue 已有要求，但代码未实现。
- **待验证**：需要真实运行、压测或外部环境才能确认。

## 3. 任务分级现状

现行路由：小修沿用已确认的需求与方案上下文，保留开发、测试与交付；普通功能保留需求、方案与交付流程；完整项目采用六阶段。专项（含只读技术审计）保持原授权边界，不因风险扩大为开发。若用户明确确认小修或功能为高风险，草稿返回完整阶段与理由；缩短阶段的建单拒绝，已确认的完整计划不得省略执行和后续独立审核。只使用结构化 `workflowRisk`，不凭关键词分类；无字段的旧任务保持原行为。

### 3.1 已有分级：`kind` → 阶段模板

`stagesFor(kind)` 提供未显式指定阶段时的默认序列；`createTicket` 会为缺少 `analysis` 的序列前置分析阶段。下表描述模板，不是最终落库的阶段：

| kind | 阶段序列 | 判断 |
|---|---|---|
| `requirement` | 分析→需求→方案→开发→测试→交付 | 已符合；默认全流程 |
| `bug` / `defect` | 分析→开发→测试→交付 | 已符合；不重写需求 |
| `analysis` / `research` / `change` | 分析 | 已符合；调研只读 |
| `document` | 分析→需求→交付 | 已符合 |
| `refactor` | 方案→开发→测试→交付 | 已符合；跳过需求与分析 |
| `config` | 分析→开发→测试→交付 | 已符合 |
| `test-design` / `test-run` | 分析→测试 | 已符合 |
| `automation` | 分析→开发→测试 | 已符合 |
| `ui-design` | 方案 | 已符合 |
| `feature` / 未知 | 全流程 | 已符合；但无法区分轻量与完整需求 |

`defaultPlan(stages, policy)` 为每个阶段生成执行步骤，并在需求、开发、交付阶段追加独立审核步骤。`ProjectPolicy` 控制需求/代码审核模式、自动测试、自动重试、自动提交、推送/合并、重试上限与超时，但不控制「审视深度」。

### 3.2 缺口

| 缺口 | 事实 | 影响 | 判断 |
|---|---|---|---|
| 无 Standard / Deep / Audit 模式 | Ticket 没有工程深度字段，`instruction` 是自由文本 | 同一 `kind` 的任务无法稳定选择审视强度 | 设计缺失 |
| 无风险触发 | 不评估改动范围、关键路径、性能/并发风险 | 高风险任务可能只走标准检查 | 设计缺失 |
| 无快速修复分级 | `bug` 与 `feature` 之外的轻量修复仍可能走多阶段 | 小改动流程成本高 | 设计缺失 |
| 无模式持久化 | 没有 `engineeringMode` 或等价字段 | 重试/续接无法证明沿用同一模式 | 实现缺失（取决于 Phase 1 决策） |
| 无范围控制契约 | `instruction` 可要求全项目审计，但没有范围清单/退出条件 | 容易把审计扩大成无界重构 | 设计缺失 |

## 4. 并发与调度现状

### 4.1 已实现

- **全局槽位**：`DEFAULT_CONFIG.maxConcurrentWorkers` 默认 `1`；`WorkerSlotManager.reserve` 把「容量检查 → 派发落库」放在同一临界区，所有入口（start / review / retry / drain）共享。
- **占用口径**：`countOccupiedWorkers` 统计活跃 Ticket 上的 `DISPATCHING/RUNNING` Assignment，以及 `stop-pending/quarantined` 的 Assignment。审核、测试、交付 Assignment 与执行 Assignment 一样占槽。
- **队列**：槽满时 Ticket 回到 `READY` 并写 `queuedAt`，按 `queuedAt` 升序出队；重试也走同一队列，排队期间可暂停/取消。
- **同 Ticket 保护**：派发前校验 Ticket 状态与已有活动 Assignment；`relaunch` 校验当前 Assignment/Ticket 所有权，已有活动 Session 时拒绝重复重试。
- **停止与恢复**：统一停止协议写 `execution.stop-requested` / `stop-confirmed` / `stop-failed` / `quarantined`；启动时恢复扫描处理残留 Assignment/Session/隔离，确认不了停止则隔离保持 `quarantined` 并把 Ticket 转 `BLOCKED`。
- **超时**：项目 `timeoutMinutes` 默认 120，范围 1–1440；停止确认默认等待 15 秒。

### 4.2 缺口

| 缺口 | 事实 | 影响 | 判断 |
|---|---|---|---|
| 单全局槽默认 | `maxConcurrentWorkers = 1` | 审核与执行互相排队，吞吐低 | 已符合（保守默认），但缺少容量策略 |
| 无优先级 | 只有 `queuedAt` FIFO | 紧急缺陷可能排在长任务后 | 设计缺失 |
| 无项目配额/公平性 | 所有项目共享一个全局队列 | 单项目可占满槽位 | 设计缺失 |
| 无审核专用槽 | Reviewer 与 Worker 共享槽位 | 自动审核会阻塞开发推进 | 设计缺失 |
| 无排队/派发时延指标 | 事件里没有专门的 queue wait / dispatch latency 口径 | 无法评估调度健康度 | 实现缺失 |
| 无并发压测 | 现有测试覆盖槽位互斥与恢复，不覆盖高并发/多项目 | 并发缺陷可能被默认单槽掩盖 | 待验证 |

## 5. 质量门禁现状

命令、分层证据和跨层边界以[四层验收契约](workflow-quality-layers.md)为准。

### 5.1 分层

| 层 | 执行与证据 |
|---|---|
| L0 权限 | `PolicyEngine`、权限上限、命令黑名单、Mandate/审批、只读工具白名单 | 已符合；Prompt 不是安全边界 |
| L1 静态 | 人工 `quality-receipt.mjs L1`，独立记录每条命令、退出码与提交；发布包检查另留证据 |
| L2 单元 | 人工 `quality-receipt.mjs L2`，固定的窄单元集合；不会替代全仓验证 |
| L3 集成 | 真实 Workbench Run 归档及同项目、同源码版本校验，开发侧等效证据单独标注 |
| L4 真实流程 | 在维护者认可的 test Profile 完整执行 Worker → Report → Eval → 独立 Reviewer → 人工验收；目前没有新的真实验收记录 |
| CI | `plugin-release.yml`：`pnpm verify` + 打包 + 三平台 install smoke | 已符合；没有 E2E Ticket 任务 |

### 5.2 缺口

| 缺口 | 事实 | 影响 | 判断 |
|---|---|---|---|
| 无工程审视契约 | development 提示词没有性能、复杂度、边界/并发、架构取舍的统一要求 | 任务可能「测试通过但工程质量未知」 | 设计缺失（#121 目标） |
| 无性能基线与优化后证据 | Eval 没有 baseline / after / 测量环境字段 | 无法验证性能声明，也不应接受倍数承诺 | 设计缺失 |
| 无回归证明门禁 | 现有 check 只要求测试证据存在且可定位 | 不能证明「修改没破坏原有行为」的范围 | 设计缺失 |
| 无架构/过度重构判断 | 主观判断没有进入 Reviewer 清单 | 可能漏掉过度抽象或无关重构 | 设计缺失 |
| `verify` 不含 pytest | `verify:full` 才运行 `tests/python` | 默认本地/CI 可能漏 Python 回归 | 实现差异（需确认是否有意） |
| 无 test Profile E2E | CI 只做安装 smoke | 无法验证真实 Ticket 闭环 | 待验证 |

## 6. 度量与反馈现状

### 6.1 已有数据

- `EventRecord`：`eventId`、`ticketId`、`at`、`type`、`message`，可还原状态变化时间线。
- Assignment / Session：`createdAt`、`startedAt`、`endedAt`、`attempt`、`status`、`endReason`，可计算执行时长与尝试次数。
- Report / Eval / Review：`createdAt`、`gate`、`result`、`findings`、`commit`、`coverage`，可计算一次通过率、返工率与证据来源。
- `boardStats`：总数、运行、排队、待审核、阻塞、暂停、完成、需关注。
- `stageProgress`：阶段通过数与百分比。
- `run-center`：Session/Assignment 时长、等待对象、隔离资源、诊断信息。

### 6.2 缺失指标

| 指标 | 现状 | 缺口 |
|---|---|---|
| Lead time / cycle time | 有创建、完成时间戳 | 没有唯一口径与聚合 |
| 阶段停留时间 | 有 Stage 状态与事件 | 没有按阶段统计 |
| 队列等待 / 派发时延 | 有 `queuedAt` 与事件 | 没有定义或展示 |
| 重试率 / 返工率 | 有 `attempt`、Review findings、Eval | 没有统计口径 |
| 一次验收通过率 | 有 Eval gate | 没有趋势 |
| 测试证据来源比例 | 有正式 run / 开发侧证据分支 | 没有统计 |
| 缺陷逃逸/变更失败率 | 有反馈与缺陷台账 | 没有和发布/Ticket 关联 |
| 性能基线趋势 | 无 | 需 Phase 2 定义 |

### 6.3 反馈闭环

- `feedback.yaml` 台账支持 `open/converted/closed`，有 revision CAS 与 `linked_requirement_id` 回填。
- `FeedbackWorkflows` 维护反馈绑定的需求、方案、开发、功能用例、验证阶段草稿与审批 revision。
- 缺口：反馈与 SuperAgent Ticket 没有自动绑定；Ticket 完成/发布不会自动关闭反馈；没有反馈处理时长、转化率、重复反馈与优先级统计。

## 7. 缺口优先级与 Phase 1–4 拆分

### 7.1 缺口优先级

| ID | 缺口 | 严重度 | 建议阶段 |
|---|---|---|---|
| G1 | 三模式触发、范围控制与职责边界未定义 | 高 | Phase 1 |
| G2 | development 缺工程质量规则与证据契约 | 高 | Phase 1 + Phase 2 |
| G3 | 性能基线、复杂度、边界/并发、架构取舍无确定性门禁 | 高 | Phase 2 |
| G4 | 全面审计没有范围清单、发现分级与人工决策出口 | 中 | Phase 3 |
| G5 | 度量口径与反馈闭环缺失 | 中 | Phase 4 |
| G6 | 全局单槽、无优先级/配额/审核专用槽 | 中 | 可并行评估 |
| G7 | `verify` 不含 pytest、无 test Profile E2E | 中 | 质量门禁补强 |

### 7.2 Phase 1：工程质量契约与三模式

- **范围**：定义 Standard / Deep / Audit 的触发、职责、输入输出、失败模式与范围控制；更新 development 提示词与 Prompt 契约；只使用现有 Ticket `kind` / `instruction` / `plan` 承载，暂不新增状态机。
- **交付**：三模式规格（#122）、Prompt 契约更新、模式触发与范围控制的测试设计。
- **退出标准**：默认标准模式完全兼容；Deep/Audit 必须由明确指令或已确认计划触发；未触发的普通 Ticket 不加载全面审计要求。
- **非目标**：不新增 Agent、不改 Eval 架构、不引入大规模重构。

### 7.3 Phase 2：深度审视的可判定证据

- **范围**：把 Deep 模式的报告结构、性能基线/优化后数据、回归证据、Reviewer 清单与少量高价值 Eval check 落地。
- **交付**：报告 schema/模板、`CHECK_CONTRACTS` 新增项与阶段映射、Reviewer 清单、证据缺失/伪声明测试。
- **退出标准**：性能声明必须带基线或明确无法测量原因；没有可核查 locator 的证据不能通过；HEAD 绑定继续有效。
- **非目标**：不用关键词命中判断架构质量；不强制每个任务做全项目审计。

### 7.4 Phase 3：全面技术审计

- **范围**：项目级审计 Ticket/计划，覆盖架构、关键模块、性能、数据边界、安全/权限、测试体系与技术债务；先出分级发现，再决定是否建修复 Ticket。
- **交付**：审计范围模板、发现分级、覆盖率与未覆盖范围报告、人工决策出口。
- **退出标准**：审计不自动转大规模重构；发现项有严重度、触发条件、影响、证据与建议；范围外问题记录不顺手修改。
- **非目标**：不承诺「发现所有漏洞」；不以代码行数减少为 KPI。

### 7.5 Phase 4：度量与反馈闭环

- **范围**：定义指标字典（周期、排队、重试、返工、一次通过率、证据来源、缺陷逃逸、性能趋势）；从现有事件/账本聚合；反馈→Ticket→验收/发布→反馈关闭。
- **交付**：只读度量视图或报告、反馈自动关联与关闭规则、趋势基线。
- **退出标准**：指标口径可追溯到字段与事件；不新增第二套业务资产真相源；反馈状态与 Ticket 状态一致。
- **非目标**：不做实时大屏；不把估算指标伪装成精确值。

## 8. 未验证事项与风险

1. **未做真实 E2E**：本审计没有启动 `test` Profile 或真实 Ticket，任务分级、并发、质量门禁的运行时行为只按代码与测试静态判断。
2. **单槽默认值的掩盖效应**：`maxConcurrentWorkers = 1` 可能让高并发缺陷在本地与 CI 不可见；Phase 1/2 应补多 Worker 与多项目压测。
3. **主观质量不可机检**：架构优劣、过度重构、性能收益是否值得风险，必须留给 Reviewer/人工；Eval 只能检查证据存在性与可定位性。
4. **文档与实现漂移**：Prompt 架构文档记录实际 8 个 preset（Issue #123 正文写 7 个），说明清单类描述仍可能落后于代码；后续应以代码与单一来源表为准。
5. **度量数据质量**：事件 message 是自由文本，不能直接当结构化指标；Phase 4 需要先定义稳定字段，再做聚合。
6. **反馈闭环跨域**：反馈是 Workbench 资产，Ticket 是 SuperAgent 状态；自动绑定必须避免建立第二套业务资产真相源。

## 9. 参考

- [SuperAgent 规格](../modules/superagent.md)
- [Prompt 契约](../prompt-contract.md)
- [Prompt 架构决策](prompt-architecture.md)
- [需求与产品文档写作规则](../../../workspace/AGENTS.md)
- [CI/CD 说明](../ci-cd.md)
