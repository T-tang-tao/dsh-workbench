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
| 待我决定汇总 | Workbench 现有汇总 + 同周期一次 SuperAgent workflow 查询 | 提示条复用同一份快照，不单独轮询 |

模块实现集中在 `packages/dev-workbench/src/superagent/client/collab.ts`（纯投影）、`client/modules/collab.ts`（驾驶舱待决投影）及既有六个目标组件；`superagent/shared/api.ts` 禁止修改。

## 2. 纯投影函数契约

### 2.1 叙事条（REQ-003）
- `topologicalPending(plan: readonly PlanStep[], limit = 3): PlanStep[]`：仅取 `status === 'PENDING'`；按 `dependsOn` 拓扑序，依赖缺失或成环的步骤排末尾且保持输入顺序；返回前 `limit` 条。
- `narrativeOf(task: TaskWorkflow, now = Date.now())`：返回 `upcoming`（上述步骤）、`doing`（`currentActorLabel`、`lastEvent.message`、基于 `metrics.durationMs + now` 的已耗时）、`done`（最近 `PASSED` 阶段名、Ticket 级 `acceptance` 三态计数与覆盖比、`latestDecision` 文案）。覆盖与结论必须显式标注「任务级」（覆盖口径仍取 Ticket 级 `acceptance`）。Ticket 终态完成、失败或取消不显示历史事件为正在执行，不累计耗时或将旧计划列成待办；记录仍可查看。
- `throttleStatusText(previous, next, now, lastChangedAt, minMs = 800)`：文案变化时未满 `minMs` 返回旧值，满期返回新值并重置时间戳；同一文案不重置。`NarrativeBar` 在做行必须调用该函数渲染，不得另起一套 `setTimeout` 节流；测试以渲染结果证明首条文案满 800ms 才替换。

### 2.2 意图轨道（REQ-004）
- `planRoleOf(step, stage)`：`role` 存在则用原值；缺失时 `testing→test`、`delivery→deliver`、其余 `execute`。仅用于渲染。
- `isStepBlocked(step, byId)`：任一 `dependsOn` 前置不是 `PASSED` 即为阻塞；缺失前置按阻塞处理。
- 阶段格渲染该阶段**全部**步骤，按拓扑序；未来阶段步骤强制未开始态，过去阶段保留真实 `status`；`TicketModal` 的 `PlanSteps` 删除按当前阶段过滤。计划为空时六个阶段格各自渲染「本阶段无计划步骤」，不是单个全局空态。

### 2.3 交付卡（REQ-005）
- `deliveryCardsOf(task, detail)`：对每个 `PASSED` 阶段产出一张卡，含执行者/审核者、`durationMs`、`attempts` 轮次、`messages/toolCalls`、`artifacts`、Ticket 级 `acceptance` 三态与原始条目、该阶段最近 `ReviewView.result`（`NEEDS_FIX→需修复`）。阶段结论不取 `latestDecision`。审核人由同阶段最新 Review 的 reviewerAgentId 与精确 assignmentId 匹配，缺名称显示记录 ID；无 Review 则未记录，不能把成功执行者当审核员；汇总审核覆盖同阶段限定，最近分派的耗时/轮次/消息/工具记录不表示全阶段。
- 折叠态固定三项：阶段名、任务级覆盖比、最近审核结论；卡内同时上屏三态计数 `met/unmet/pending`（如 3、1、1）并标注「任务级」。展开态逐条列出 `artifacts` 与 `acceptance` 全部条目，在任务单内保持，切换任务单重置。

### 2.4 待决汇聚（REQ-006）
- `isPendingTicket(ticket): boolean`：`waitingOn ∈ {start, approval, review, human}` 或 `pendingApprovals > 0`；`worker/queue/none` 不纳入。驾驶舱另据当前 nextAction 判定明确的人工作业；已完成/取消不复活，按项目与 Ticket 精确修订去重，同修订矛盾标未知。
- `waitingInfo(ticket, now, timeoutMs = 24 * 3600_000)`：`minutes = floor((now - updatedAt)/60000)`，`overdue` 为超过阈值；`updatedAt` 缺失或未来时间返回 `minutes: null, overdue: false`。常量集中一处。
- `TODO_SECTION.ticket` 指向驾驶舱；「去处理」先切项目再打开 Ticket 看板，项目不可访问禁用。项目总览和我的工作复用同一待办聚合：单一拥有项目与 Work ID 合并关联 Ticket、待审计划和当前成果审批，未绑定 Work 的 Ticket 原入口保留；跨项目失败隔离，分页未完整/快照矛盾或缺服务显式部分未知。跳 Work 前核对项目与修订，唯一待审计划定位其精确修订；审批仍走原 CAS 与理由。

### 2.5 审批事件（REQ-007）
- `FleetEventKind` 扩为 `'message' | 'report' | 'delegation' | 'approval'`；`buildFleetEvents` 把审批行从 `delegation` 改归 `approval`，委派计数相应减少；事件流上限 200 不变。
- `KIND_FILTERS` 增「审批」项，`approval` 行色类为 `warn`（沿用现有 token，不新增色值）；筛选与聚焦取交集。

## 3. 组件挂载点

| 组件 | 挂载与职责 |
|---|---|
| `BoardPanel.tsx` 中栏顶部 | 叙事条三行，可点落到完整计划/执行会话/交付明细 |
| `BoardPanel.tsx` 交付区 | `PASSED` 阶段交付卡列表，卡头折叠/展开，产出条目复用现有资产路由 |
| `TicketModal.tsx` 的 `PlanSteps` | 移除阶段过滤，展示全量计划，角色形状与状态填充复用 `labels.ts` |
| `PulseEvents.tsx` | 审批筛选、计数与 `warn` 色；页脚保留 200 上限提示 |
| `Cockpit.tsx` | 待决来源扩 `ticket`，同周期 workflow 查询、提示条、超时标记与「去处理」 |

## 4. 验证口径

投影函数单测必须覆盖：拓扑序（含缺失依赖/环）、800ms 节流、待决纳入判定、审批计数与委派计数消长。弱证据 AC 必须用 `react-dom/server` 渲染或交互级测试验证：六阶段空态、覆盖三态与 acceptance 条目、去处理跳转与项目不可访问禁用态、审批筛选行集与页脚。AC 逐条映射见需求台账；机检 `node tools/check-docs.mjs`；全量 `pnpm verify`。

## 任务详情与运行中心

- Agent 中心按当前项目校验看板任务、流程任务和运行行的归属。混入其他项目时按读取失败处理，不覆盖该项目上次成功的快照。运行卡片的诊断、事件、执行根和汇报按展示层证据规则脱敏，保留相对定位。会话精选工具结果缺失时显示未上报，只有明确返回空列表才计为 0 条。

- 阶段轨道展示六阶段及状态；Ticket 状态、步骤状态、Assignment/Session 记录分开呈现，不互相替代。上下文面板显示来源、版本、新鲜度与权限判断；必需上下文缺失、拒绝或权限未知时阻断，过期内容按 Step 策略阻断或请求显式人工确认。
- Step 审核由 Host 选择固定 Reviewer 并以只读权限执行。审核和代码交付门禁绑定精确资产版本或 HEAD commit；旧版本审核不能为新版本放行。
- 研发用时按任务路线汇总。排队用时为同次成功派发从进入队列到开始准备的时间，派发用时为准备开始到 Assignment 确认为运行中的时间。重试按成功派发分别计样本。阶段停留按阶段分组，取每张 Ticket 最新一次有进入时间和验收时间的通过阶段，包含等待和审核时间。缺失、逆序和未确认的样本不计；每组至少三个有效样本才显示中位数。
- Run Center 汇总 Ticket、Assignment、Session、报告、事件和隔离资源用于诊断；任务终态不自动证明成果已验收或测试有效通过。任务状态、空态、等待原因与下一步动作以真实记录和派生规则显示。研发指标按当前项目 Ticket 及任务类型的默认路线分组（小修、功能、完整项目、专项）；完成数是 `COMPLETED`，终态分母包括完成、失败、取消，不把运行中的任务当失败。交付用时是完成任务的 `completedAt - createdAt`，排除缺失或逆序样本，不按 Assignment 重复计数；每次打开或刷新从账本重算，有效样本少于三个只显示样本数。进阶指标同样从原账本派生：首次执行验收每 Ticket × 阶段取最早可定位的非 Reviewer Eval，首审每 Ticket × 阶段 × 目标取身份匹配的首个独立 Review；同一时间戳出现相反结论时不计该样本。返工为至少收到一次 `NEEDS_FIX` 的 Ticket / 有独立 Review 的 Ticket，不把重试或超时算进返工。阻塞统计为当前 `BLOCKED` 数，不推算历史阻塞时长。执行周期从最早可靠的 Assignment 开始到完成，排除缺时点、逆序和重用同一 Assignment 可能覆盖首次开始的任务。无样本显示缺失，不推断质量下降。停止未确认时显示 `QUARANTINED`/`STOP_PENDING`/`RUNTIME_UNKNOWN` 诊断，说明隔离为何保留以及需人工确认停止后重试或强制释放。
- 看板按容器宽度适配列布局；状态、时间、任务类型、错误和审核文案使用客户端统一标签及 DSH 主题 token。关键操作应有键盘可达性、中文名称、加载中与就地失败反馈。
