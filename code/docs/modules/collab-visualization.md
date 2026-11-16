---
title: 协作可视化工程规格
type: module-spec
created: 2026-11-16
updated: 2026-11-16
status: active
---

# 协作可视化工程规格

本文是 REQ-003~008 的**工程投影契约**：只规定客户端投影函数、组件挂载点和数据源边界；行为规则、AC 与边界以[需求正文](../../../workspace/docs/功能模块/协作可视化/README.md)为唯一依据，本文不复述。所有投影只读已加载快照，不新增后端接口、不新增持久化数据、不改导航与 Remote 接口。

## 1. 数据源与边界

| 契约 | 来源 | 约束 |
|---|---|---|
| `TaskWorkflow.ticket.plan / stages / acceptance / latestDecision` | SuperAgent 工作流快照 | 只读；`plan` 由主控生成，角色缺省按客户端规则推导，不回写 |
| `TaskWorkflow.nodes[].artifacts / metrics / attempts`、顶层 `lastEvent` | 同上 | 只读；`metrics.durationMs` 缺失按边界规则降级 |
| `TaskWorkflow.reviews`、`TicketDetailView.approvals` | Ticket 详情快照 | 阶段结论取 `reviews` 中该阶段最近一条 `ReviewView.result`；审批事件取 `approvals` |
| `TicketView.waitingOn / pendingApprovals / updatedAt` | 工作流快照中的 Ticket | 只读；`WaitingOn` 枚举不改 |
| 驾驶舱汇总 | Workbench 现有汇总 + 同周期一次 SuperAgent workflow 查询 | 提示条复用同一份快照，不单独轮询 |

模块实现集中在 `packages/dev-workbench/src/superagent/client/collab.ts`（纯投影）、`client/modules/collab.ts`（驾驶舱待决投影）及既有六个目标组件；`superagent/shared/api.ts` 禁止修改。

## 2. 纯投影函数契约

### 2.1 叙事条（REQ-003）
- `topologicalPending(plan: readonly PlanStep[], limit = 3): PlanStep[]`：仅取 `status === 'PENDING'`；按 `dependsOn` 拓扑序，依赖缺失或成环的步骤排末尾且保持输入顺序；返回前 `limit` 条。
- `narrativeOf(task: TaskWorkflow, now = Date.now())`：返回 `upcoming`（上述步骤）、`doing`（`currentActorLabel`、`lastEvent.message`、基于 `metrics.durationMs + now` 的已耗时）、`done`（最近 `PASSED` 阶段名、Ticket 级 `acceptance` 三态计数与覆盖比、`latestDecision` 文案）。覆盖与结论必须显式标注「Ticket 级」。
- `throttleStatusText(previous, next, now, lastChangedAt, minMs = 800)`：文案变化时未满 `minMs` 返回旧值，满期返回新值并重置时间戳；同一文案不重置。`NarrativeBar` 在做行必须调用该函数渲染，不得另起一套 `setTimeout` 节流；测试以渲染结果证明首条文案满 800ms 才替换。

### 2.2 意图轨道（REQ-004）
- `planRoleOf(step, stage)`：`role` 存在则用原值；缺失时 `testing→test`、`delivery→deliver`、其余 `execute`。仅用于渲染。
- `isStepBlocked(step, byId)`：任一 `dependsOn` 前置不是 `PASSED` 即为阻塞；缺失前置按阻塞处理。
- 阶段格渲染该阶段**全部**步骤，按拓扑序；未来阶段步骤强制未开始态，过去阶段保留真实 `status`；`TicketModal` 的 `PlanSteps` 删除按当前阶段过滤。计划为空时六个阶段格各自渲染「本阶段无计划步骤」，不是单个全局空态。

### 2.3 交付卡（REQ-005）
- `deliveryCardsOf(task, detail)`：对每个 `PASSED` 阶段产出一张卡，含执行者/审核者、`durationMs`、`attempts` 轮次、`messages/toolCalls`、`artifacts`、Ticket 级 `acceptance` 三态与原始条目、该阶段最近 `ReviewView.result`（`NEEDS_FIX→需修复`）。阶段结论不取 `latestDecision`。
- 折叠态固定三项：阶段名、Ticket 级覆盖比、最近审核结论；卡内同时上屏三态计数 `met/unmet/pending`（如 3、1、1）并标注「Ticket 级」。展开态逐条列出 `artifacts` 与 `acceptance` 全部条目，在 Ticket 内保持，切 Ticket 重置。

### 2.4 待决汇聚（REQ-006）
- `isPendingTicket(ticket): boolean`：`waitingOn ∈ {start, approval, review, human}` 或 `pendingApprovals > 0`；`worker/queue/none` 不纳入。同一 Ticket 只产一条。
- `waitingInfo(ticket, now, timeoutMs = 24 * 3600_000)`：`minutes = floor((now - updatedAt)/60000)`，`overdue` 为超过阈值；`updatedAt` 缺失或未来时间返回 `minutes: null, overdue: false`。常量集中一处。
- `TODO_SECTION.ticket` 指向驾驶舱；「去处理」先切项目再打开 Ticket 看板，项目不可访问禁用。提示条计数与驾驶舱同一份快照。

### 2.5 审批事件与泳道（REQ-007/008）
- `FleetEventKind` 扩为 `'message' | 'report' | 'delegation' | 'approval'`；`buildFleetEvents` 把审批行从 `delegation` 改归 `approval`，委派计数相应减少；事件流上限 200 不变。
- `KIND_FILTERS` 增「审批」项，`approval` 行色类为 `warn`（沿用现有 token，不新增色值）；筛选与聚焦取交集。
- `timelineRange(events)`：取全部可见泳道可解析 `at` 的最早/最晚值；全相同或无有效时间时退化为等距。
- `timelinePointOf(item, range, trackWidth, index, minGap = 4, previousLeft?)`：`(at - min)/(max - min) * width`，与上一个点距离小于 `minGap` 时钳到 `prev + minGap`；缺时间按等距回落。时间比例按全部可见泳道归一；`PulseTimeline` 必须把上一点位置作为 `previousLeft` 传入，保证最小间距生效。泳道点必须携带全文，浮层显示全文，不使用 160 字截断文本。
- `timelineDefaultOpen(stats)`：`participantAgents > 1 || stagesTotal > 2`；quiet 过滤沿用「可见泳道数 > 8」，不新增占位文本。

## 3. 组件挂载点

| 组件 | 挂载与职责 |
|---|---|
| `BoardPanel.tsx` 中栏顶部 | 叙事条三行，可点落到完整计划/执行会话/交付明细；`timelineOpen` 初值改由 `timelineDefaultOpen(task.stats)` 决定 |
| `BoardPanel.tsx` 交付区 | `PASSED` 阶段交付卡列表，卡头折叠/展开，产出条目复用现有资产路由 |
| `TicketModal.tsx` 的 `PlanSteps` | 移除阶段过滤，展示全量计划，角色形状与状态填充复用 `labels.ts` |
| `PulseEvents.tsx` | 审批筛选、计数与 `warn` 色；页脚保留 200 上限提示 |
| `PulseTimeline.tsx` | 时间比例定位、最小间距、点击浮层（时间/类型/全文）与键盘可达 |
| `Cockpit.tsx` | 待决来源扩 `ticket`，同周期 workflow 查询、提示条、超时标记与「去处理」 |

## 4. 验证口径

投影函数单测必须覆盖：拓扑序（含缺失依赖/环）、800ms 节流、时间比例与最小时距、待决纳入判定、审批计数与委派计数消长。弱证据 AC 必须用 `react-dom/server` 渲染或交互级测试验证：六阶段空态、覆盖三态与 acceptance 条目、去处理跳转与项目不可访问禁用态、审批筛选行集与页脚、浮层全文。AC 逐条映射见需求台账；机检 `node tools/check-docs.mjs`；全量 `pnpm verify`。
