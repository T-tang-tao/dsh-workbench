---
title: SuperAgent 团队运行配置生效分析与看板交互优化建议
type: analysis-design
status: draft
created: 2026-11-08
updated: 2026-11-08
scope: analysis-only
---

# SuperAgent 团队运行配置生效分析与看板交互优化建议

> 本文基于当前工作树 `feat/datagov-p0`、基线 `ac2e244` 的源码走读与定向测试形成。只分析 SuperAgent 的独立审核、团队模型、并发、交付策略和看板交互，不修改业务实现、不修改真实项目策略、不触发真实 Ticket、不部署、不提交。文中“建议”不等于“已实现”。**文内的诊断执行片段（包括“20 个测试中 1 个失败”）是修复前历史快照；当前实现与验证结果以《SuperAgent团队运行配置生效与看板优化实施报告-2026-11-08.md》为准。**

## 1. 执行摘要

用户所说的“自我审核”应统一称为**团队独立审核**。执行 Agent 可以自查、自测，但自查不能替代独立 Reviewer；独立审核应由固定 Reviewer 在只读会话中完成，审核结论才可成为阶段门禁依据。

当前最需要处理的是审核契约，而不是增加更多开关：

| 优先级 | 结论 | 当前影响 | 建议 |
| --- | --- | --- | --- |
| P0 | `autoRequirementReview` / `autoCodeReview` 混用了“是否需要审核”和“是否自动派发”两种语义 | 关闭后，新任务可能没有审核节点；已有审核节点则被门禁挡住，界面看起来“配置保存了但不生效” | 改为 `automatic / manual` 两种派发模式；审核节点始终存在、不可关闭 |
| P0 | 审核身份、Session 与当前 Assignment 的一致性没有完全闭环 | 自定义计划、错误 Preset、旧 Session 或重试链路仍可能削弱独立审核保证 | Plan、Dispatcher、`relaunch()`、`submitReview()` 共用固定 Reviewer 定义并逐层校验 |
| P0 | 人工审核模式没有“启动独立审核”动作 | 到审核节点后主按钮仍可能显示“开始/去验收”，调用普通启动又会撞门禁 | 新增显式 `startReview()`；任务卡主按钮改为“启动独立审核” |
| P1 | 团队模型覆盖与主控模型继承没有安全宿主接口 | 现在做下拉框只能产生假配置，或污染其他新会话的全局默认模型 | 先补 Session-only 模型选择、主控实际模型查询和模型目录，再做按角色策略 |
| P1 | “同项目写任务串行”不是已实现的项目级不变量 | 当前只是全局单 Worker 的间接结果；提高全局并发后可能同时写同一目录 | 文案改为“同项目写入未隔离”；先补 worktree、任务分支和写锁，再开放项目并发 |
| P2 | “允许提交”“自动触发”“已审批”容易混为一谈 | 用户可能把 `autoCommit`、`autoPush`、`autoMerge` 理解为一条自动化流水线 | UI 分开展示能力、触发方式和审批依据；推送与合并继续保持逐次审批 |

建议的实施顺序是：**先修审核安全闭环及任务操作语义，再做看板信息架构，最后按宿主能力依次接入模型策略、项目并发和交付自动化。** 不建议先堆 UI 控件，再补底层语义。

## 2. 范围与证据

### 2.1 当前团队工作流

1. 用户在主控 Agent 会话中说明目标。
2. 主控判断是直接回答、续接已有任务、拆分任务，还是创建 SuperAgent Ticket。
3. Host 按 Ticket kind、项目策略和计划步骤选择执行 Agent。
4. Worker 在任务上下文中执行，通过 Report 汇报结果，不直接修改 Ticket 状态或验收结论。
5. 需求或代码执行完成后，固定 Reviewer 在只读权限下独立审核。
6. Host 执行 Eval、检查审核记录和门禁，再决定返工、推进或等待人工。
7. 需求确认、最终验收仍由人负责；业务资产仍归 Workbench。

### 2.2 本次判断依据

- 工程规格：`code/docs/modules/superagent.md`、`code/docs/data-model.md`。
- 审核与派发：`code/packages/superagent/src/host/plan.ts`、`agents.ts`、`dispatch.ts`、`service.ts`。
- 任务下一步：`code/packages/superagent/src/host/context.ts`。
- 客户端设置与任务操作：`code/packages/superagent/src/client/BoardPanel.tsx`。
- 共享契约：`code/packages/superagent/src/shared/api.ts`。
- 定向测试：`code/packages/superagent/tests/policyReview.test.ts`。

已执行（历史诊断快照，修复前）：

```text
pnpm exec vitest run packages/superagent/tests/policyReview.test.ts packages/superagent/tests/policyReviewService.test.ts packages/superagent/tests/policyView.test.ts --reporter=dot
结果：20 个测试中 1 个失败，19 个通过
失败项：keeps an independent review node when code review is manual
实际：manual 模式下只保留执行步骤，没有补出独立代码审核节点
```

该失败直接证明“人工审核模式”目前被实现成了“没有审核节点”，而不是“保留审核、等待人工启动”。

## 3. 配置归属与生效矩阵

### 3.1 四类配置不能混在一个抽屉里表达

| 配置层 | 应管理什么 | 当前载体 | UI 应如何表达 |
| --- | --- | --- | --- |
| Host 运行能力 | 全局 Worker 上限、默认超时、可用模型、Session 能力 | Host config、`SessionControllerPort` | 只读能力与上限；说明是否可被项目覆盖 |
| 项目团队策略 | 推进模式、审核派发模式、重试上限、人工门禁、交付许可 | `project-policy:<projectId>` | “只影响当前项目”，显示 revision 与生效时间 |
| Agent 目录 | 固定 Agent ID、Preset、角色、只读/可写边界 | `AGENTS` 常量与运行时 Agent 列表 | 展示成员及权限，不应伪装成普通项目布尔开关 |
| 单次 Assignment | 实际 Agent、模型快照、权限、Session、超时 | Assignment / Session 记录 | 在任务详情显示“本次实际使用”，不随策略静默改写 |

“团队运行设置”应是上述四层能力的**汇总视图**，而不是把所有字段都保存进同一个 `ProjectPolicy`。

### 3.2 当前配置生效矩阵

| 配置 | 当前真实语义 | 状态 | 用户可见问题 | 建议 |
| --- | --- | --- | --- | --- |
| `autonomy` | `manual / confirm / auto` 推进模式 | 已实现 | “自动执行”容易被理解为所有动作全自动 | UI 明确人工门禁始终优先 |
| `autoRequirementReview` | 布尔审核开关 | 语义错误 | `false` 被做成无审核节点或永久等待 | 改为 `requirementReviewMode` |
| `autoCodeReview` | 布尔审核开关 | 语义错误 | 同上，定向测试已复现 | 改为 `codeReviewMode` |
| `autoTesting` | 审核完成后是否自动进入测试 | 已接入 | 与独立审核、正式测试运行容易混淆 | 文案说明“只切换阶段，不代替测试执行” |
| `autoRetry` | 是否允许自动重试 | 已接入，受次数上限约束 | 用户看不到本次为何重试或停止 | 任务详情展示原因、次数和剩余额度 |
| `requireRequirementConfirmation` | 需求审核通过后等待人工确认 | 已接入 | 容易与“需求独立审核”重复理解 | 作为独立门禁单独展示 |
| `requireFinalAcceptance` | 全部阶段结束后等待人工最终验收 | 已接入 | 容易与阶段审核混淆 | 作为“最终验收”单独展示 |
| `maxAttempts` | 单 Ticket 执行尝试上限 | 已接入 | 名称与审核/测试重试上限关系不清 | 归入“失败与重试”组并解释计数范围 |
| `maxReviewRetries` | 审核退回后的返工上限 | 已接入 | UI 未说明触发条件 | 与重复问题检测一起展示 |
| `maxTestRetries` | 测试失败重试上限 | 已接入 | UI 未说明触发条件 | 与正式测试门禁一起展示 |
| `timeoutMinutes` | Assignment 会话超时并释放槽位 | 已接入 | 截止时间在任务卡不突出 | 显示剩余时间与超时处理方式 |
| `autoCommit` | 允许 Worker 调用 commit | 部分生效 | 容易被理解为 Host 会自动提交 | 文案改为“允许 Worker 提交”，不承诺自动触发 |
| `autoPush` | 自动推送 | 未接入 | 服务端明确拒绝启用 | 保持禁用并解释缺少能力 |
| `autoMerge` | 自动合并 | 未接入 | 服务端明确拒绝启用 | 保持禁用；未来仍需逐次审批 |
| `maxConcurrentWorkers` | Host 全局 Worker 槽位 | 已实现 | 不是项目级配额 | 显示“全局实际运行 / 上限” |
| 项目级并发 | 项目 Worker 配额与公平调度 | 未接入 | 当前无项目级并发输入 | 完成隔离与锁后再开放 |
| 按 Agent 模型 | 单 Agent / 角色模型覆盖 | 未接入 | 当前没有可靠 Session 级模型参数 | 先显示锁定能力，不显示假下拉框 |
| 主控模型继承 | 团队 Agent 使用主控模型策略 | 未接入 | 可能被误解为共享主控会话或上下文 | 以后只继承模型配置，不共享会话 |
| Agent Preset | 固定角色与工具边界 | 代码目录配置 | 用户只能看，不能安全改 | 成员表展示 Preset 与权限来源 |

### 3.3 规格与实现不一致

工程规格和看板当前仍出现“同项目写任务串行”，但源码没有项目写锁、Ticket worktree 或按项目串行派发的数据结构。当前之所以通常不冲突，是因为 Host 默认只有一个全局 Worker。

因此该文案不能作为架构承诺。在隔离能力落地前，应统一改为：

```text
同项目写入未隔离
Host 当前仅有全局 Worker 上限；提高并发前需先提供任务 worktree 与写锁。
```

### 3.4 备选方案与取舍

| 方案 | 做法 | 优点 | 风险 | 结论 |
| --- | --- | --- | --- | --- |
| A. 只改看板文案 | 保留旧布尔值和现有派发逻辑，只替换按钮名称 | 改动最小 | 审核节点仍可能缺失，人工模式仍无合法动作，根因不解决 | 不采用 |
| B. 重解释旧布尔值 | `true=自动派发`、`false=人工派发`，但仍允许删审核节点 | 迁移字段少 | 语义仍不稳定，自定义计划和重试链路仍可绕过 | 不采用 |
| C. 固定审核节点 + 派发模式 | 审核永久存在，新增 `automatic / manual` 与 `startReview()` | 语义清晰，可审计、可测试，兼容旧配置 | 需要 Host、API、Store、UI 同步改造 | 推荐 |

模型与并发也应按同样原则做能力边界，而不是先做控件：

| 领域 | 高风险方案 | 推荐方案 |
| --- | --- | --- |
| Agent 模型 | 用全局默认模型切换模拟“单 Agent 模型” | 先补 Session-only 模型参数，再按角色保存模型快照 |
| 主控模型继承 | 把主控 Session 复用给 Worker / Reviewer | 只继承模型解析来源，不共享上下文、权限或 Session |
| 项目并发 | 仅增加项目配额输入框，让多个 Worker 同时写同一目录 | 先做 Ticket worktree、任务分支和写锁，再开放项目配额 |
| 自动推送/合并 | 把策略布尔值直接当执行器 | 保持未接入；先补独立能力、Mandate、HEAD 校验和审批链 |

## 4. 独立审核为什么看起来没有生效

### 4.1 布尔值把两个问题混成了一个开关

`autoRequirementReview=false` / `autoCodeReview=false` 同时可能表示：

- 不自动派发 Reviewer；
- 不需要独立审核；
- 等待人工审核；
- 人工可以直接验收。

实际代码没有为这几种情况定义清晰状态，于是不同入口产生不同结果：

- 新建 Ticket 的默认计划不生成审核步骤；
- 自定义计划可能只有执行步骤；
- 已存在审核步骤时，派发门禁又阻止 Reviewer 启动；
- 看板把审核等待和最终验收混在同一个“去验收”按钮中。

### 4.2 自定义计划与中途变更可能漏审

- `normalizePlan()` 会保留自定义审核步骤的 `agentId`，没有在规范化时强制替换为固定 Reviewer。
- `applyReviewPolicy()` 只有布尔值为 `true` 时才补审核节点。
- `onlyUnstarted=true` 时，只要阶段内存在 `RUNNING/PASSED/FAILED` 步骤，就可能跳过整个阶段的补审核。
- 策略保存会尝试为未启动阶段补审核，但当前规则无法清楚表达“执行已完成、审核尚未启动”的合法中间态。

### 4.3 人工等待没有合法动作

当前 `READY` 状态一律返回 `start`，而人工审核模式下 `startTicket()` 又会撞到 `reviewDispatchGate()`。用户在界面上看到的是“开始/重试/去验收”之一，但没有一个动作真正表达“现在派发固定独立 Reviewer”。

这不是 UI 文案小问题，而是缺少后端动作和状态派生：

```text
执行完成 -> 审核节点 PENDING -> 等待人工派发 -> 用户显式启动 -> Reviewer Assignment
```

### 4.4 审核提交身份仍未完全闭环

`submitReview()` 已校验 Ticket、Session 类型、Assignment 角色、目标类型、摘要、阻断问题、代码 HEAD 和需求资产，这是正确方向；但仍需补齐：

- 当前 Agent ID 是否为固定 Reviewer；
- Preset 是否为该 Reviewer 的固定 Preset；
- Store 中 Agent/Preset 是否与 Session 一致；
- Assignment、Session、Policy identity 是否三者一致；
- 是否只能由当前活动审核 Assignment 提交；
- 旧审核 Session 是否能提交迟到结论；
- `relaunch()` 审核重试是否仍使用固定 Reviewer 和只读权限。

其中 `relaunch()` 当前按原 Assignment 的 Agent 重试，并使用普通策略权限上限，而不是重新强制 `read-only`。这是审核权限边界必须优先修复的点。

### 4.5 现有测试只覆盖了一部分旧语义

现有测试能证明：

- 自动模式会补审核；
- 自动审核步骤不重复；
- 已开始的阶段不被改写；
- 策略切换后已有审核步骤不被删除。

但旧测试也把“关闭审核后阻止派发”当成预期，不能证明“审核始终存在、只在派发时机上区分自动/人工”。必须新增反例测试，而不是只改 UI 文案。

## 5. 目标审核契约

### 5.1 核心语义

```ts
type ReviewDispatchMode = 'automatic' | 'manual'

interface ProjectPolicy {
  requirementReviewMode: ReviewDispatchMode
  codeReviewMode: ReviewDispatchMode
}
```

固定语义：

- `automatic`：执行步骤完成后，Host 自动派发固定 Reviewer。
- `manual`：审核节点仍存在；执行完成后停在“等待人工启动独立审核”，用户点击后才派发。
- `manual` 只控制何时派发，不等于人工审核通过，也不允许人工直接写 PASS。
- 审核不可关闭、不可跳过、不可由执行 Agent 自查替代。
- 需求确认、最终验收、独立审核是三个不同门禁。

建议状态派生：

```text
required
  ├─ automatic -> dispatched -> recorded -> PASSED / NEEDS_FIX / BLOCKED
  └─ manual    -> waiting_for_dispatch -> dispatched -> recorded
```

`waiting_for_dispatch` 优先由当前计划步骤、策略和活动 Assignment 派生，不急于新增 TicketStatus，避免状态机重复存储。

### 5.2 固定 Reviewer 单一真相源

```ts
const REVIEWER = {
  requirement: {
    agentId: 'agent-requirement-reviewer',
    preset: 'requirement-reviewer',
  },
  code: {
    agentId: 'agent-code-reviewer',
    preset: 'code-reviewer',
  },
} as const
```

Plan 规范化、Dispatcher、`relaunch()`、`submitReview()` 和 UI 审核预览必须共用该定义。自定义计划只能表达“需要哪个审核目标”，不能指定任意执行 Agent 成为 Reviewer。

### 5.3 新增 `startReview()` 与人工派发队列

建议契约：

```ts
startReview(ticketId: string, targetKind: ReviewTargetKind): TicketDetailView
```

`startReview()` 表示“现在请求派发固定独立 Reviewer”，不是“人工审核通过”，也不能替代最终验收。必须校验：

- Ticket 处于可继续的 `READY` 状态，当前阶段没有运行中的执行 Assignment；
- 当前待执行步骤必须是 `role=review`，且其依赖的执行步骤已经 `PASSED`；
- `targetKind` 与当前阶段要求一致；
- 当前审核模式为 `manual`；`automatic` 模式由 Host 自动派发，不能由客户端伪装成自动派发；
- 固定 Reviewer 存在、启用、可分配，Agent ID 与 Preset 正确；
- 审核对象仍是当前交付：代码审核绑定当前交付 Commit，需求审核绑定本 Ticket 交付的需求资产；
- 权限强制为 `read-only`；
- 已有当前活动的审核 Assignment、Session 或待派发请求时幂等返回，不创建第二份 Assignment 或 Session；
- 成功后写入 `review.manual-started` 审计事件。

建议 Ticket 增加一个可选的“待派发意图”字段：

```ts
interface TicketRecord {
  reviewDispatchRequestedAt?: string
}
```

不要用 `queuedAt` 同时表达“用户已要求启动审核”和“正在等待全局 Worker 槽”：

| 字段 | 含义 | 谁写入 | 何时清除 |
| --- | --- | --- | --- |
| `reviewDispatchRequestedAt` | 用户已明确请求派发当前审核 | `startReview()` | 派发成功，或请求因阶段变化失效并审计取消 |
| `queuedAt` | 当前 Ticket 正在等待 Host 全局 Worker 槽 | 调度器 | 出队并开始派发，或 Ticket 被暂停/取消 |

推荐状态语义：

```text
manual、尚未点击
  -> 无 reviewDispatchRequestedAt、无 queuedAt
  -> 等待人工启动独立审核

点击时有空槽
  -> 写入 reviewDispatchRequestedAt
  -> 校验固定 Reviewer 与只读权限
  -> 派发成功
  -> 清除 reviewDispatchRequestedAt，保留 Assignment / Session / 审计记录

点击时无空槽
  -> 在同一持久化边界写入 reviewDispatchRequestedAt 与 queuedAt
  -> 显示“独立审核排队第 N 位”
  -> drain 时按固定 Reviewer 派发

重复点击
  -> 已有活动审核 Assignment / Session 或同一排队请求
  -> 幂等返回当前详情，不增加 revision、不重复写事件
```

队列实现需要注意：

1. `queuedAt` 仍按 Ticket 的全局入队时间排序，不为审核另建一套不透明的调度队列。
2. `reviewDispatchRequestedAt` 是队列类型判据：存在时必须走审核专用派发路径，不能调用普通 `startTicket()` 绕过人工门禁。
3. `drainWorkerQueue()` 出队前读取待派发意图；存在意图时调用内部的 `dispatchReviewNow()`，该内部方法再次校验阶段、固定 Reviewer、Preset、只读权限和审核对象。
4. 清理 `queuedAt` 与派发之间要避免 slot 竞态；若出队时槽位又被占用，保留 `reviewDispatchRequestedAt` 并重新排队，不能静默丢失用户请求。
5. 阶段、计划或审核目标在排队期间发生变化时，旧请求失效，写 `review.dispatch-canceled` 审计事件并提示用户重新启动独立审核。
6. 审核模式从 `manual` 切到 `automatic` 时，已经排队的审核请求不重复创建，可继续按原请求派发；从 `automatic` 切到 `manual` 只影响下一次审核派发。
7. 审核派发成功或失败后都要进入可解释状态：成功显示 Reviewer / Session，失败显示阻塞原因和可用恢复动作，不能只把 `queuedAt` 清掉。

任务详情建议增加派发派生状态，而不是新增持久化 TicketStatus：

```ts
type ReviewDispatchState =
  | 'waiting-for-user'
  | 'queued'
  | 'dispatching'
  | 'running'
  | 'recorded'
```

这些状态可由 `reviewDispatchRequestedAt`、`queuedAt`、活动 Assignment、当前 review 步骤和 Review 记录计算。这样不把展示状态写进状态机，也避免历史 Ticket 迁移时产生虚假的“审核已通过”。

### 5.4 旧配置迁移

| 旧值 | 新值 | 行为 |
| --- | --- | --- |
| `autoRequirementReview=true` | `requirementReviewMode='automatic'` | 保持自动派发 |
| `autoRequirementReview=false` | `requirementReviewMode='manual'` | 改为等待人工启动独立审核 |
| `autoCodeReview=true` | `codeReviewMode='automatic'` | 保持自动派发 |
| `autoCodeReview=false` | `codeReviewMode='manual'` | 改为等待人工启动独立审核 |

历史 Ticket 不能静默补造审核结论：

- 未启动阶段：在安全边界补齐审核节点。
- 当前执行中且缺审核节点：不重写运行中 Assignment，执行完成后必须先补审核节点。
- 已越过的历史阶段：保留原记录，标记审核覆盖缺口，在最终验收前要求人工确认或补一次独立审计。
- 运行中修改审核模式：只影响下一次派发，不取消或篡改当前审核 Assignment。

## 6. 团队模型策略

### 6.1 当前能力边界

当前宿主没有向 SuperAgent 提供安全的 Session 级模型参数：

- `SessionControllerPort` 只有创建、解析、重命名和取消接口；
- `EnsureSessionOptions` 只包含 sessionId、projectRoot、preset、permission、title 和角色提示；
- `ensureSession()` 无法传入模型或推理档位；
- `WorkspaceCapabilities` 当前如实返回 `roleModelOverride=false`、`orchestratorModelInheritance=false`。

因此当前不能通过调用全局模型切换接口来模拟“某 Agent 使用某模型”：那会改变其他新会话的默认值，不能证明当前 Assignment 真正使用目标模型。

### 6.2 建议的目标解析顺序

```text
单 Agent 显式覆盖
  -> 角色显式模型 / 主控继承
  -> 团队默认模型
  -> Host 默认模型
```

建议默认策略：

- 默认让 Worker 和 Reviewer **继承主控当前模型**。
- Reviewer 允许单独覆盖为更适合审查的模型或推理档位。
- “继承主控”只表示模型解析来源，不表示共享主控 Session、上下文或工具权限。
- 已经运行中的 Assignment 不因主控切模型而中途漂移；新 Assignment 使用新的快照。

### 6.3 模型能力接入前提

宿主至少需要提供：

- Session-only 的模型创建或切换；
- 主控实际模型查询；
- 可用模型目录及推理档位；
- 模型可用性、上下文长度与工具能力校验；
- Assignment 保存请求模型、解析模型、来源、回退原因和实际生效状态。

在能力未接入前，看板应只显示“模型覆盖未接入”“主控模型继承未接入”及阻塞原因，不显示可编辑下拉框或假开关。

### 6.4 推荐的成员模型表

未来接入后，团队成员表建议展示：

| 成员 | Preset | 模型来源 | 实际模型 | 权限 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 主控 Agent | 主会话 | 主会话 | 由宿主上报 | 协调、只读 | 运行中 |
| 开发 Agent | `development-engineer` | 默认继承主控 / 单 Agent 覆盖 | 解析后快照 | 按策略 | 空闲 |
| 需求 Reviewer | `requirement-reviewer` | 默认继承主控 / 角色覆盖 | 解析后快照 | 只读 | 空闲 |
| 代码 Reviewer | `code-reviewer` | 默认继承主控 / 角色覆盖 | 解析后快照 | 只读 | 空闲 |

## 7. 并发、隔离、重试与交付策略

### 7.1 当前调度事实

- `maxConcurrentWorkers` 是 Host 全局上限，默认 1，已实际消费。
- 没有项目级 Worker 配额。
- 没有项目写锁、Ticket worktree 或同项目写任务串行保证。
- 队列当前展示的是等待全局槽位的 Ticket。
- 当前全局单 Worker 降低了同项目冲突概率，但不能作为并发安全证明。

### 7.2 建议的并发目标

分三步实现：

1. **隔离**：每个写任务使用独立 worktree、任务分支和产物目录。
2. **锁**：对共享资产、Git 基线和项目级操作获取可恢复写锁。
3. **配额**：调度器原子获取全局槽位与项目槽位，记录等待原因、项目公平性和超时释放。

在 worktree、写锁和恢复清理没有完成前，不开放项目并发输入框，也不承诺“同项目并行安全”。

### 7.3 重试与超时

建议 UI 把运行限制归为一组，并显示实际行为：

- 执行尝试上限：包含首次执行；耗尽后停止并提示拆分任务。
- 审核返工上限：重复问题达到阈值后停止自动返工。
- 测试重试上限：正式测试失败后的重试额度。
- Session 超时：到期终止并释放槽位，任务转为可解释的阻断状态。
- 自动重试：只在策略允许、额度未耗尽且无人工审批/门禁时发生。
- 未来可选：指数退避、连续同因失败暂停、项目级熔断；这些尚未接入。

### 7.4 交付权限

必须区分三种状态：

| 状态 | 示例 | 含义 |
| --- | --- | --- |
| 允许 | `autoCommit=true` | Worker 可以调用 commit；Host 不等同于自动替它提交 |
| 自动触发 | 未来 `autoPush` | Host 在某事件后主动发起操作 |
| 已审批 | Mandate / Approval | 本次操作已有明确授权，仍受 HEAD 和审核门禁约束 |

当前 `autoPush`、`autoMerge` 未接入，服务端会拒绝启用。即使未来接入，也不能绕过审核、Mandate、当前 HEAD 校验和人工审批策略。

## 8. 看板信息架构与交互优化

### 8.1 设计目标

- 用户第一眼看出“谁在做、卡在哪、为什么卡、下一步会发生什么”。
- 配置项只展示真实能力和真实作用域。
- 审核、需求确认、最终验收三个门禁视觉上分开。
- 运行中 Assignment 与“下一次派发生效”的策略分开。
- 禁用项说明原因，不用灰色控件让用户猜。

### 8.2 入口与命名

保留页头快捷入口，但建议：

- “项目策略”改名为“团队运行设置”，副标题“当前项目 · 只影响后续派发”。
- 顶部“自动执行”改为“推进模式”，选项为“手动 / 确认 / 自动”，快捷开关只切换确认与自动，不偷偷改变手动模式。
- “⚙ 运行设置”保留，避免用户只依赖快捷开关。

### 8.3 推荐抽屉结构

```text
┌ 团队运行设置    项目: datagov    revision 7    ×
│ 推进[确认] 审核[自动/自动] Worker[1/1] 队列[2] 写入[未隔离] 模型[未接入]
│
│ 流程与审核
│   推进模式          [手动] [确认] [自动]
│   需求独立审核      [自动派发] [人工启动]   审核不可关闭
│   代码独立审核      [自动派发] [人工启动]   固定只读 Reviewer
│   需求人工确认      [开]
│   最终人工验收      [开]
│
│ 团队与模型
│   主控 Agent        当前模型由主会话上报
│   需求 Reviewer     requirement-reviewer · 只读
│   代码 Reviewer     code-reviewer · 只读
│   模型策略          未接入：缺少 Session 级模型能力
│
│ 调度与并发
│   Host Worker       0 / 1
│   队列              2（项目 1，阶段：开发）
│   项目级并发        未接入
│   写入隔离          未启用；不可承诺同项目并行写
│
│ 失败与重试
│   执行尝试 / 审核返工 / 测试重试 / 会话超时
│
│ 交付与权限
│   允许 Worker 提交 [开]  说明：不是自动提交
│   自动推送          未接入
│   自动合并          未接入
│
│ 影响范围：本项目
│ 生效时间：下一次派发；运行中 Assignment 不改变
│ [取消] [保存设置]
└
```

### 8.4 审核交互

人工审核模式下，任务卡应显示：

```text
开发执行已完成
等待：启动代码独立审核

将派发：代码审核 Agent · code-reviewer · 只读
审核对象：当前交付记录与交付 Commit
[启动独立审核] [查看交付]

不会把本次操作计为“验收通过”
```

用户点击后若全局 Worker 槽已满，应切换为明确的排队态，而不是报“稍后重试”：

```text
代码独立审核已排队 · 第 2 位
Agent：代码审核 Agent · code-reviewer · 只读
等待：全局 Worker 槽释放后自动派发
审核对象：当前交付记录与交付 Commit
[查看任务记录] [暂停任务]

阶段仍保持“审核未开始”；本次动作只记录派发请求，不会计为审核通过或最终验收。
```

自动审核模式下显示：

```text
代码独立审核进行中
Reviewer: 代码审核 Agent · 只读
Session: sa-worker-...
[查看审核会话]
```

审核完成后再进入“阶段验收/下一阶段”，不要继续把 `review/approve` 主按钮统一写成“去验收”。建议按动作建立固定映射：

| 派生状态 / 下一步 | 主按钮 | 行为 |
| --- | --- | --- |
| 等待人工启动独立审核 | 启动独立审核 | 调用 `startReview()`；不是验收 |
| 独立审核已排队 | 查看排队详情 | 展示槽位、队列位次和取消/暂停方式 |
| 自动审核已派发 | 查看审核会话 | 只进入 Reviewer Session |
| 审核记录已形成 | 查看审核结果 | 展示 findings、checks 和绑定对象 |
| 阶段审核与门禁均通过 | 阶段验收 / 进入下一阶段 | 执行独立的人类门禁动作 |
| 所有阶段完成且策略要求人工验收 | 最终验收 | 完成 Ticket；不得与前两类按钮复用文案 |


### 8.5 保存与反馈

建议保留现有优点：

- `revision` 乐观并发；
- 未保存草稿提示；
- 读取失败禁止保存；
- 轮询刷新不覆盖脏草稿；
- 真实 Worker、队列和成员状态。

再补：

- 保存前显示影响预览：作用域、生效时间、运行中 Assignment 是否受影响。
- 保存后显示新 revision 和“已影响的新增/待派发任务数”。
- 配置冲突时保留草稿，并提供“重新读取并比较”。
- 关键变更写入审计事件，例如审核模式、交付许可和人工门禁变化。
- 禁用能力显示阻塞原因和所需前置能力，而不是仅显示“未接入”。

### 8.6 响应式与可访问性

- 240 px 以上工作流节点保持可滚动，不因新增审核信息压缩到不可读。
- 设置抽屉在 320 / 520 / 960 / 1280 宽度下分别验证单列、分组和成员表折叠。
- 分段控件提供可见文本，不依赖颜色区分自动/人工。
- 所有状态同时有文字和图标；键盘可聚焦；错误用 `role=alert`。
- Reviewer 卡片明确标“只读”，不能只靠浅色标签暗示。

## 9. 分阶段实施方案

### 阶段 1：审核安全闭环，P0

- 将审核字段改为 `requirementReviewMode` / `codeReviewMode`。
- 新建、自定义计划、计划替换和中途策略变更始终保留审核节点。
- 固定 Reviewer 单一真相源；规范化时覆盖自定义 reviewer agentId。
- 新增 `startReview()`、Remote、Store、看板和审计事件。
- 补齐 `submitReview()` 身份、Session、Preset 和当前 Assignment 校验。
- `relaunch()` 审核重试仍派发固定 Reviewer，并强制 `read-only`。
- 覆盖 retry、reassign、resume、队列、恢复、自动推进等所有入口。

### 阶段 2：看板语义与操作重构，P0

- 把“项目策略”改为“团队运行设置”并重排四组信息架构。
- 审核开关改为派发模式分段控件，显示“审核不可关闭”。
- 人工审核任务卡增加“启动独立审核”主操作和 Reviewer 预览。
- 顶部摘要拆成“推进 / 审核 / Worker / 队列 / 隔离 / 模型能力”。
- 修正“同项目写任务串行”等不成立文案。
- 增加保存影响预览和配置审计入口。

### 阶段 3：并发与隔离，P1

- 先实现 Ticket worktree、任务分支、共享资产写锁和恢复清理。
- 再引入项目 Worker 配额、全局配额、队列等待原因和公平调度。
- 完成前维持全局单 Worker 默认，不开放项目并发。

### 阶段 4：团队模型策略，P1

- 宿主提供 Session-only 模型选择、主控实际模型查询和模型目录。
- 实现“Agent -> 角色 / 主控继承 -> 团队默认 -> Host 默认”的解析。
- Assignment 保存模型快照、来源、回退原因和实际生效状态。
- UI 先显示真实模型，再开放继承与角色覆盖。

### 阶段 5：交付自动化，P2

- 明确 `autoCommit` 只是许可，不自动触发。
- `autoPush`、`autoMerge` 在能力和审批链完整前保持禁用。
- 即使接入，也必须保留审核、Mandate、HEAD 和最终验收门禁。

## 10. 测试与验收

### 10.1 审核与状态机

1. `manual` 新建 Ticket 仍包含独立审核节点。
2. `manual` 执行完成后不自动派发，停在“等待人工启动”。
3. `startReview()` 后派发固定 Reviewer。
4. 重复 `startReview()` 幂等，不创建第二个 Assignment 或 Session。
5. 槽位满时 `startReview()` 写入派发请求并排队，而不是拒绝“稍后重试”。
6. 队列出队后仍派发固定 Reviewer / Preset / `read-only`，不会退回普通执行 Agent。
7. 未点击人工启动的 `manual` 审核不会进入队列。
8. 队列等待期间阶段、计划或审核目标变化时，旧派发请求失效并留下审计记录。
9. 自定义计划把执行 Agent 写成 Reviewer 时被规范化。
10. 阶段中途切换审核模式不会漏审。
11. 审计事件和 revision 正确更新。

### 10.2 身份与权限反例

1. 执行 Agent 提交审核失败。
2. 错误 Reviewer Agent ID 提交失败。
3. 错误 Reviewer Preset 提交失败。
4. 非当前活动审核 Assignment 提交失败。
5. 旧审核 Session 提交迟到结论失败。
6. `relaunch()` 仍使用固定 Reviewer。
7. `relaunch()` 仍强制 `read-only`。
8. Reviewer 不能写代码、commit、push、merge 或改验收状态。

### 10.3 门禁覆盖

- 新 Ticket、自定义计划、计划替换、策略变更。
- 启动、重试、重新分配、恢复、队列派发、自动推进。
- 需求审核、代码审核、人工确认、最终验收的组合。
- 工具权限、HEAD 绑定、需求资产绑定和审核证据缺失。
- 超时、Session 失败、Host 重启恢复和过期 Assignment。

### 10.4 UI 验收

- 320 / 520 / 960 / 1280 宽度可用。
- 人工审核主按钮文字与实际动作一致。
- 禁用能力不显示可编辑假控件，并给出阻塞原因。
- 保存影响范围和生效时间可见。
- 运行中配置不被新策略静默改变。
- 键盘、焦点、错误提示和不依赖颜色的状态表达通过检查。

## 11. 当前不建议实施的能力

- 不新增“关闭独立审核”选项。
- 不把执行 Agent 自查计入独立审核通过。
- 不在没有 worktree 与写锁时开放同项目并行写。
- 不用全局模型切换接口模拟按 Agent 覆盖。
- 不把“继承主控模型”描述为共享主控会话或上下文。
- 不让自动推送、自动合并绕过审核、Mandate、HEAD 校验和人工审批。
- 不允许 UI 直接修改 Ticket 审核结论、阶段状态或历史 Review。
- 不把旧 Ticket 静默补成“当时已经审核”。

## 12. 待确认的产品决策

以下决策会改变后续实施顺序；括号内为本文推荐值：

1. **审核默认模式**：新项目默认 `automatic`，旧配置 `false` 迁移为 `manual`；审核节点始终存在。（推荐）
2. **人工审核排队**：点击“启动独立审核”后若槽位已满，进入统一 Worker 队列，而不是要求用户稍后重试。（推荐）
3. **模型默认解析**：默认继承主控实际模型，角色或单 Agent 显式覆盖优先；只继承模型来源，不共享 Session/上下文。（推荐）
4. **Reviewer 模型**：允许单独使用更适合审查的模型或推理档位，但仍保持固定 Preset、只读和身份校验。（推荐）
5. **项目级并发**：只有具备 Ticket worktree、任务分支和写锁的项目才可开启项目配额；其余项目继续受全局单 Worker 限制。（推荐）
6. **历史审核缺口**：最终验收前必须人工确认或补一次独立审计，不能把缺失审核静默视为通过。（推荐）
7. **交付自动化**：`autoPush`、`autoMerge` 作为独立安全策略域接入，不继续扩展为普通 `ProjectPolicy` 布尔开关。（推荐）
8. **默认开关策略**：模型覆盖、主控模型继承、项目级并发、自动推送、自动合并当前均不显示可编辑控件，只显示能力未接入及阻塞原因。（推荐）

## 13. 代码锚点与本轮边界

主要锚点：

- `code/packages/superagent/src/shared/api.ts`：`ProjectPolicy`、`NextActionKind`、`WorkspaceCapabilities`。
- `code/packages/superagent/src/host/agents.ts`：`REVIEWER_AGENT`、`pickAgentForStep()`。
- `code/packages/superagent/src/host/plan.ts`：`normalizePlan()`、`applyReviewPolicy()`、`reviewDispatchGate()`。
- `code/packages/superagent/src/host/service.ts`：`defaultPlan()`、`setProjectPolicy()`、`startTicket()`、`retryTicket()`、`drainWorkerQueue()`、`submitReview()`、`git()`。
- `code/packages/superagent/src/host/dispatch.ts`：`dispatch()`、`relaunch()`。
- `code/packages/superagent/src/host/context.ts`：`nextActionFor()`。
- `code/packages/superagent/src/host/runtime.ts`：`SessionControllerPort`、`EnsureSessionOptions`、`ensureSession()`。
- `code/packages/superagent/src/client/BoardPanel.tsx`：`POLICY_REVIEW_FLAGS`、`TeamRuntimeSummary`、`PolicyDialog`、`ctaLabel()`、`WorkflowTree`。
- `code/packages/superagent/tests/policyReview.test.ts`：人工审核模式下独立审核节点回归测试。

本轮交付只更新分析设计文档；未修改业务源码、真实项目策略或运行中 Ticket。下一步建议先确认审核契约，再实施阶段 1 的最小修复，随后进入看板重排。
