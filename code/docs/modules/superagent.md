---
title: SuperAgent 智能任务编排规格
type: module-spec
created: 2026-11-03
updated: 2026-11-03
status: active
---

# SuperAgent 智能任务编排

> 本文是 `dsh-workbench-superagent` 插件的行为与边界规格。项目、需求、方案、测试和证据的权威来源仍是[开发工作台](workbench.md)；两者关系以本文第 2 节和 `workbench.md` 的「独立 SuperAgent 编排边界」为准。实现状态以[实施进度](../implementation-progress.md)中的证据为准，不能从规格文本推断功能已验收。

## 1. 定位

SuperAgent 是开发工作台的伴生插件，提供任务编排与执行机制，不是普通专业 Agent，也不替代主控 Agent：

- 主控 Agent 理解用户目标、判断是否建单、制定计划、选择 Agent、跟踪与汇总。
- Ticket 管理「要完成的工作」，Assignment 管理「一次分配」，Session 管理「一次 Agent 执行」，Eval 管理「结果是否被接受」，Policy/Mandate 管理「允许做什么」。
- Ticket 生命周期独立于 DSH Session；Session 结束不代表 Ticket 完成；重试在同一 Ticket 下追加 Assignment/Session。

首期只做单 Worker、串行阶段、人工确认关键决策的闭环；并行多 Agent、动态 Agent、定时/外部事件触发不在首期。

## 2. 与开发工作台的组织关系

### 2.1 一个产品模块，两个插件包

```text
code/packages/
  dev-workbench/     dsh-dev-workbench        项目、需求、方案、测试、证据与业务页面
  superagent/        dsh-workbench-superagent Ticket、Assignment、Session、Eval、Policy 与智能任务页面
```

- 产品上，智能任务编排是开发工作台的一个模块；工程上，它是独立插件包，单独构建、单独打包、单独启停。
- 两个包共享同一仓库、同一 pnpm workspace、同一套构建与打包脚本；不共享 storage domain，不共享 React 组件。
- `dsh-workbench-superagent` 不声明对 `dsh-dev-workbench` 的硬 peer 依赖；运行期通过 `ctx.get('testWorkbench')` 探测。

### 2.2 依赖方向

```text
superagent client ──remote.superagent──► superagent host
superagent host   ──WorkbenchPort──────► workbench host 公开方法
workbench host    ──✗──► superagent
workbench client  ──✗──► superagent
```

- SuperAgent 只调用 Workbench 公开的只读查询：`workspace`、`project`、`assets`、`history`、`task`。
- 不读 `requirements.yaml`、`proposals.yaml`、测试归档文件；避免绕过 Workbench 的缓存、版本和口径。
- Workbench 不 import SuperAgent，不在 Workbench 页面里硬编码智能任务入口。
- P2 若在 Workbench 页面增加“创建智能任务”按钮，通过可选 `remote.superagent` 桥接，仍不产生编译期依赖。

### 2.3 数据边界

- Workbench 仍是项目、需求、方案、测试运行和证据的权威。
- SuperAgent 账本只保存 `projectId`、来源资产 ID、快照摘要和本插件自己的任务/执行/审批数据。
- 不复制资产正文作为权威数据；资产变更后以 Workbench 当前值为准，历史 Ticket 保留当时摘要并标记“关联可能已变化”。
- 不建立跨插件外键；资产被删除时 Ticket 显示关联失效，历史记录仍可查看。

### 2.4 页面边界

- 左导航独立入口「智能任务」（id `superagent`，order `-5`），位于工作台五个业务域之后、平台入口之前。
- 不注册到 Workbench 的 domain 列表，不修改 Workbench 现有导航、页面和 `开发任务` 只读派生视图。
- 需要跳转时使用宿主 `layout.selectPanel`；执行会话使用 `uiWorkspace.openSession`。

### 2.5 降级

Workbench 未安装、未启用或查询失败时：

- 页面显示“未启用开发工作台”，禁用创建、派发、导入资产；历史 Ticket 只读。
- 不直接读文件系统兜底，不伪造项目列表，不把默认项目当作用户选择。
- 已创建的 Ticket 保持原状态；派发前重新校验项目，失败则 `BLOCKED` 并记录原因。

## 3. 术语与数据对象

| 对象 | 职责 | 关键关系 |
|---|---|---|
| Source | 任务来源（对话、工作台模块、API；事件/定时预留） | 一个 Source 可产生多个 Trigger |
| Trigger | 触发条件；首期只支持人工触发 | 一个 Trigger 产生一个 Thread/Ticket |
| Thread | 连续对话与上下文 | 可关联多个 Ticket |
| Ticket | 待完成工作的生命周期 | 1:N Assignment；可父子/依赖 |
| Assignment | 一次任务分配 | 1:N Session；同一时刻一个 active |
| Session | 一次 DSH Agent 执行 | 属于一个 Assignment |
| Agent | 执行资源与能力 | 静态注册，可被多个 Ticket 使用 |
| Executor | 启动/停止/投递原生会话 | 不拥有 Ticket |
| Channel | 主控、Worker、用户之间的消息 | 消息关联 Ticket/Assignment/Session |
| Policy | 允许执行什么 | 版本化；Ticket 保存快照 |
| Mandate | 特定范围内的授权 | 不可变；有项目/任务/策略版本/过期 |
| Eval | 结果评估 | 每个 Report 产生一个 gate |
| Review | 独立审核结论 | 绑定 commit 或资产版本；不替代 Eval |
| Report | Worker 对一次执行的汇报 | 关联 Assignment |
| Deliverable | 成果与证据 | 带版本、来源、locator |
| Approval | 待人工批准的操作 | 绑定项目、Ticket 版本、Policy 版本 |
| Event | 审计事件 | 只追加，不修改 |

### 3.1 核心字段

**Ticket**

```text
ticketId            SA-YYYYMMDD-NNN
projectId           工作台项目 ID
projectRoot         派发时解析的项目根
title, goal, kind   kind: analysis|bug|requirement（决定阶段模板）
sourceKind          来源：chat|workbench|api|event|schedule
status, stage      见状态机
stages[]            本次要经过的阶段
acceptance[]        {acId,text,status}
plan[]              {id,title,stage,agentId,instruction,role?,status?,dependsOn[]?}
policyId            创建时快照
autonomy            manual|confirm|auto（默认取项目策略）
priority            P0|P1|P2
mode                async（首期固定）
parentTicketId?     拆分来源
dependsOn[]         前置 Ticket
attempt, maxAttempts
activeAssignmentId?
activeStepId?       当前计划步骤（阶段内执行/审核步骤）
latestEvalId?, latestDecision?
revision            CAS
createdBy, createdAt, updatedAt, completedAt?
blockedReason?
origin?             续接来源 {kind,id,title,moduleId?,revision?,updatedAt?,summary?}
importedStages[]    已导入的历史阶段 {stage,source,artifactIds[],snapshotAt,snapshotHash?,summary}
contextStatus       complete|missing|stale
contextMissing[]    缺少的上下文项
links[]             {kind:'requirement'|'proposal'|'run'|'document'|'feedback'|'defect'|'ticket', id, title, digest?}
```

`kind` 决定阶段模板：

| kind | 阶段序列 | 说明 |
|---|---|---|
| `requirement` | 分析→需求→方案→开发→测试→交付 | 默认全流程；`requirement` 与 `document` 之外的类型不进入需求阶段 |
| `bug` / `defect` | 分析→开发→测试→交付 | 缺陷修复，不重写需求 |
| `analysis` | 分析 | 只做分析与结论，产出调研/分析报告 |
| `research` | 分析 | 只读调研；调研不产出需求资产，因此不续接需求阶段，要落需求另建 `requirement` 单 |
| `document` | 分析→需求→交付 | 文档撰写，需求阶段产出需求/文档正文并可被需求审核 |
| `refactor` | 方案→开发→测试→交付 | 结构重构，跳过需求与分析 |
| `config` | 分析→开发→测试→交付 | 配置变更，走轻量开发验证 |
| `change` | 分析 | 代码变更分析：只判断影响范围，不进入需求与开发阶段 |
| `test-design` | 分析→测试 | 测试设计：基于需求与产品文档产出可评审用例 |
| `test-run` | 分析→测试 | 测试执行与分析：执行、归因、给质量结论，不改需求与代码 |
| `automation` | 分析→开发→测试 | 自动化测试开发：按现有框架写脚本并本地验证 |
| `feature` | 分析→需求→方案→开发→测试→交付 | 完整功能研发，与默认六阶段一致 |
| 其他 | 全流程 | 未知类型按默认六阶段处理 |

工作入口（项目·工作任务）只声明 `kind` 与默认阶段范围，随交接一起传给主控；主控仍可在计划里增删阶段、调整顺序，入口不锁死路径。

调研类任务只走分析阶段是硬约束：需求阶段默认附带 `step-requirements-review`（16.1），其审核对象是「本次交付的需求 artifactId」。若让只读调研进入需求阶段，执行方无法产出需求资产，审核必然判 `NEEDS_FIX`，返工计数耗尽后只能 `BLOCK`（SA-20261104-008 真实运行即为此路径）。

### 3.2 上下文续接与工作流投影

**ImportedStage**：需求来源导入 `analysis/requirements`，方案来源再导入 `design`；导入项标记阶段 `PASSED`，图上渲染为灰色「历史导入」节点，不伪造 Session。

**TaskContextView**：按当前阶段计算前置依赖（方案要需求、开发要方案、测试要开发交付、交付要测试证据），返回 `status/missing/stale/canContinue`。缺少任一前置上下文时 Ticket 进入 `BLOCKED`，事件 `context.missing`；UI 显示红色「缺少上下文，无法继续」和「补充上下文」入口，补充成功后回到 `READY`。

**陈旧快照**：`origin.updatedAt` 与资产当前 `updatedAt` 不一致，或来源已删除，`status=stale`，必须 `refreshContext` 重新导入；不静默使用旧快照。

**TaskWorkflow**：以主代理为根、阶段为节点的协作图；页面按执行记录过滤后横向排布。节点包含 `role/roleLabel/status/summary/agent/session/attempt/metrics{messages,toolCalls,durationMs}/artifacts[]/canOpenSession`；边分 `dispatch/report/retry/import`；`progress`、`currentStage`、`flowLabel`、`nextAction` 一起返回，页面直接回答「到哪一步、哪个流程、该干什么」。图里除已执行节点外，还要把「下一步且尚未开始」的阶段画成一张虚线卡片，主操作按钮直接放在这张卡片内（见 11.5）。

**NextAction**：`none|wait|start|retry|review|approve|provide-context|continue`，由 Ticket 状态、上下文、待审批和最近 gate 共同决定。`provide-context` 不是死路，进入补充抽屉。

**Assignment**

```text
assignmentId, ticketId, agentId
stepId?             计划步骤 ID（阶段内执行/审核）
role?               execute|review|test|deliver
instruction, context, expectedOutput, constraints
status, endReason
attempt
sessionIds[]        按时间追加
currentSessionId?
createdAt, endedAt?
```

**Session**

```text
sessionId, assignmentId, agentId
status
startedAt, endedAt?
lastEventCursor?
error?
```

**Report**

```text
reportId, ticketId, assignmentId
state               progress|ready|blocked|failed|dropped
summary
evidence[]          {acId, kind:'file'|'command'|'run'|'url'|'note', locator, note?}
deliverables[]      {kind,title,locator,digest?,version,source}
unresolved[]        string（仅阻塞交付的问题；非阻塞说明写 summary）
humanAction?
requestId
createdAt
```

**Eval**

```text
evalId, ticketId, assignmentId
stage
gate                PASS|FAIL|INCOMPLETE
checks[]            {code, ok, detail}
policyVersion
commit?             代码阶段评估时的 HEAD
reviewIds?          本次评估采信的审核记录
createdAt
```

**Review**

独立审核 Agent 的结论，与执行 Agent 的 Report 分离；执行方不能自审自过。

```text
reviewId, ticketId, assignmentId, sessionId
stage
reviewerAgentId
targetKind          requirement|code
result              PASS|NEEDS_FIX|BLOCKED
summary
findings[]          {id,severity,category,file?,line?,problem,impact?,suggestion?}
                    severity: BLOCKER|CRITICAL|MAJOR|MINOR|INFO
                    category: FUNCTIONAL|ARCHITECTURE|QUALITY|SECURITY|TEST|MAINTAINABILITY
checks              {requirement_match?,architecture_match?,security?,test_quality?}
commit?             代码审核绑定的 commit
base?               对比基准
artifactKind?, artifactId?, artifactRevision?   需求审核绑定的资产版本
round               同一目标第几轮审核
createdAt
```

- 代码审核的 `commit` 必须等于评估时的仓库 HEAD；HEAD 变化后旧审核记 `stale`，不能证明新代码已通过。
- `result=PASS` 时不得包含 `BLOCKER/CRITICAL/MAJOR` find；含阻断问题时只能 `NEEDS_FIX`。
- 需求审核必须绑定 `artifactId`；未绑定产物的审核不计入门禁。

**Approval / Mandate**

```text
approvalId
projectId, ticketId, assignmentId
ticketRevision, policyVersion
operation           tool/command/path/network
reason
status              PENDING|APPROVED|REJECTED|EXPIRED
scope               once|session|ticket
decidedBy?, decidedAt?, expiresAt?

mandateId
projectId, ticketId, agentId
operations[], paths[]
ticketRevision, policyVersion
approvalId
expiresAt?, revokedAt?
```

**Agent**

```text
agentId, name, description
domain, capabilities[]
preset
allowedTools[]
inputRequirement, outputFormat
permissionProfile
enabled
runtimeStatus       idle|busy|disabled（派生）
```

**Deliverable**

```text
deliverableId, ticketId, assignmentId
kind, title, locator, digest?
version, source
createdAt
```

## 4. 状态机

### 4.1 Ticket

```text
CREATED → PLANNING → READY → ASSIGNED → IN_PROGRESS → REVIEW → COMPLETED
                │         │           │            │
                └──────── BLOCKED ◄───┴────────────┘
                          │  ↑
                    PAUSED ┘  └── retry/continue
FAILED / CANCELLED 为终态
```

- `CREATED`：已建单，尚无计划。
- `PLANNING`：主控追问/制定计划。
- `READY`：可派发，等待槽位或人工启动。
- `ASSIGNED`：已创建 Assignment，尚未确认 Worker 收到。
- `IN_PROGRESS`：Worker 正在执行。
- `REVIEW`：gate 通过，等待人工决策。
- `BLOCKED`：失败、缺证据、待审批、依赖未满足。
- `PAUSED`：人工暂停，或“仅通过”后未继续。
- `COMPLETED`：所有阶段 PASSED 且最终决策 PASS。
- `FAILED`：人工终止、硬策略违规或不可恢复环境错误。
- `CANCELLED`：人工取消。

`READY` 同时承担「等人启动」与「等 Worker 槽」两种含义，用可选字段 `queuedAt` 区分：存在 `queuedAt` 表示已进入等待队列，按 `queuedAt` 升序出队；出队、派发成功或取消时清除。前端展示的等待对象（`waitingOn`）是派生值，不新增状态、不落库。

**取消语义**：`cancelTicket` 先落终态——Assignment `ENDED`/`CANCELLED`、Ticket `CANCELLED`、写入 `ticket.cancelled` 事件、清空 `queuedAt` 与 `activeAssignmentId`——然后立即返回；正在运行的执行会话中止与 Worker 队列 drain 转后台执行，异常不得外溢到调用方，也不得让调用方等待。前端在等待期间必须显示「取消中…」并禁用重复点击，取消前需二次确认；不允许因为会话挂住让按钮看起来没有响应。

### 4.2 Assignment / Session / Stage

```text
Assignment: PENDING → DISPATCHING → RUNNING → ENDED
endReason: COMPLETED|FAILED|INTERRUPTED|CANCELLED|TIMEOUT

Session: STARTING → RUNNING → SUCCEEDED|FAILED|INTERRUPTED|CANCELLED|TIMED_OUT

Stage: PENDING → READY → RUNNING → REVIEW → PASSED
                          └────→ FAILED（可重试）
```

### 4.3 决策表

`decideTicket` 只在 `REVIEW` 可用：

| 决策 | stage | Ticket |
|---|---|---|
| PASS | PASSED | 全部完成 → COMPLETED；否则 READY（pass-and-continue）或 PAUSED（pass-only） |
| NEEDS_REVIEW | 不变 | REVIEW |
| FAIL | FAILED | BLOCKED |
| INCOMPLETE | READY | BLOCKED |

`continueTicket(mode)`：`pass-only` 只记录通过并暂停；`pass-and-continue` 进入下一阶段。两者都必须有明确动作，不自动推进。

### 4.4 重试

- 入口仅 `BLOCKED` / `REVIEW`。
- `new-session`：同一 Assignment，追加 Session，`attempt+1`。
- `reassign`：新建 Assignment，可换 Agent。
- `resume`：仅人工接管后使用。
- 同一 Ticket 的旧 Session 永久保留，详情页全部可见。
- `maxAttempts` 默认 3；达到后保持 `BLOCKED`，提示拆分新 Ticket，不自动创建。
- 槽位已满时，重试把 Ticket 置回 `READY` 并写 `queuedAt` 排队，不丢重试意图；出队后以新 Assignment 执行。排队期间仍可 `pause` / `cancel`。

## 5. 数据与持久化

### 5.1 Storage domain

`defineDomain({name:'dev_workbench_superagent', version:1, tables:{...}})`，20 张表：

```text
config, sources, triggers, threads, tickets, assignments, sessions,
reports, evals, reviews, agents, policies, mandates, approvals, deliverables,
messages, notifications, effects, events, idempotency
```

- 版本保持 1：新增 `reviews`、`effects` 表与可选字段不升版本。`ctx.storageDomain` 的存储后端在打开单元时严格比较已存版本号，不识别 `compatibleVersions`，升版本会让既有项目直接 `version-mismatch` 打不开；因此 schema 演进限制为“只加可选字段、只加表”，需要改已有字段时必须先提供手工迁移方案再升版本。
- 所有写操作带 `revision` CAS；冲突返回 `conflict/revision`。
- 建单、`report`、`decide`、`approve` 带 `requestId`；`idempotency` 键包含 Ticket ID，重复请求直接返回上次结果，不产生第二条 Report/决策/授权。
- `messages` 记录每次投递意图（`messageId` 为去重键）；`notifications` 记录待投递项与 `deliveredAt`，投递失败由 `effects` 重试。
- `effects` 是持久副作用队列：`{kind, key, payload, status: pending|running|done|failed, attempts, dueAt, lastError}`。同一 `kind + key` 只保留一行；重复入队替换 payload 并立即到期，不改变队列顺序。失败按 2s/5s/15s/30s/60s 退避，6 次后置 `failed` 并计入健康项。
- `mandates.basis` 记录授权依据：`{kind:'approval'|'manual'|'policy', reason?, approvalId?, at}`。恢复或续跑前按当前 Policy 版本复核，依据失效则撤销并留事件。
- `events` 只追加，每 Ticket 最多 1000 条，超出滚动截断。
- 列表/状态索引在内存构建，启动时从表恢复；以表为唯一持久源。

### 5.2 文件

```text
<projectRoot>/.dev-workbench/superagent/<ticketId>/
  task.md
  context.json
  <assignmentId>/
    prompt.md
    report.json
    outputs/
```

- 路径统一 `path.resolve` + 前缀校验；拒绝 `..`、符号链接逃逸、跨项目路径。
- 账本目录不允许 Worker 写；Worker 只能写 `outputs/` 或项目允许路径。
- 文件只是证据副本；Ticket 状态、Eval、审批以 storage 为准。

### 5.3 迁移

domain 版本保持 1：新增 `reviews`、`effects` 表，`tickets.activeStepId`、`tickets.queuedAt`、`assignments.stepId/role`、`evals.stage/commit/reviewIds`、`mandates.basis`，全部为可选表/字段，旧记录在打开的 schema 校验里直接通过，不做数据重写。后续只允许“加可选字段、加表”的兼容演进；改字段或删字段必须先提供手工迁移方案，再升版本并同步本段。

## 6. 流程

### 6.1 打开主控 / 建单

1. 用户在「智能任务」显式选择 Workbench 项目。
2. `ensureOrchestrator(projectId, sessionId)`：
   - 客户端先 `workspaces.create({path:projectRoot})`，用确定性 ID `sa-orchestrator-<projectHash>` 调 `sessions.create({workspaceId, agentPreset:'workbench-orchestrator', sessionId})`，使会话进入项目 Workspace 列表。
   - host 解析该 Session；不存在时兜底 `sessionController.create({sessionId, workspaceId, agentPreset})`。
   - 无论新建或复用，host 重新执行 `permissionPresets.set(agent.session,'read-only')`、`rename('开发工作台主控 Agent')`、注入系统提示与主控工具，保证客户端创建的会话同样受宿主约束。
   - 客户端随后 `sessions.refresh()`，先 `uiWorkspace.openWorkspace(workspaceId)` 选中项目工作区，再 `uiWorkspace.openSession(sessionId)`；重复打开不创建第二个会话。
3. 用户在主控会话描述目标。
4. 主控判断：
   - 简单问答：直接回答，不建 Ticket。
   - 识别为可执行需求：先调用 `dsh_superagent_draft`，在对话中生成任务卡；用户在卡上修改、确认「交给 Agent 执行」后才建单并启动。
   - 用户明确说「直接建单 / 马上执行」：才可直接调用 `dsh_superagent_submit`。
5. `draft` 入参：`title, goal, projectId, kind, stages[], acceptance[], agentId?, priority?, autonomy?, origin?`。工具只返回 `{draft:true,...}`，不写库、不建 Ticket。
6. 对话内任务卡由 client 注册到 `conversation.input.dock`（`id:'superagent-draft'`, `order:30`），从 Chat 快照的 tool-result/running 节点读取草稿：默认紧凑，可展开编辑标题/目标/验收标准；唯一执行入口「保存并交给 Agent 执行」调用 `createFromDraft` → `startTicket`，成功后收为状态条并提供「查看任务/关闭」。`tool.call.toolview` 只保留内联只读回执。
7. `submit` 入参：`goal, projectId, kind, stages[], acceptance[], plan[], agentId?, autonomy, sourceKind, requestId, parentTicketId?, dependsOn[], origin?`。`origin` 表示续接已有需求/方案/反馈/文档：host 自动生成 `importedStages`，把导入阶段标 PASSED，并从下一阶段开始。
8. host 校验项目、阶段、AC、Agent、策略、依赖；创建 Ticket `CREATED`；有计划则 `READY`；需要澄清则 `PLANNING` 并回问。
9. 建单不自动派发；对话任务卡确认、UI 或主控显式 `startTicket` 后才派发。
10. 页面级交接走可选客户端服务 `superagent.handoff`：`consult` 仍由专业 preset 直接开会话；`task` 打开对应项目主控并通过 `sendToOrchestrator(...,{openBoard:false,openConversation:true})` 发送结构化任务说明，主控只生成一张 draft 卡，不直接 submit。服务缺失时调用方必须回退 consult。

### 6.2 派发

1. 校验：`READY`、依赖已完成、无 active Assignment、项目存在、Policy 快照有效。
2. 能力匹配选 Agent；创建 Assignment `PENDING`。
3. 全局 Worker 槽（默认 1）；忙则写 `queuedAt`、保持 `READY` 并记录 `ticket.queued` 事件。出队按 `queuedAt` 升序，在状态变化后与每 15s 尝试；派发前复核 Mandate 依据（`revalidateMandates`），Policy 版本已变则撤销并重新走审批。
4. 准备项目 workspace：缓存 `workspaceId`，否则 `workspaceRegistry.create(projectRoot)`。
5. 创建 Session `sa-worker-<ticket>-<assignment>-<attempt>`：
   - `sessionController.create({sessionId, workspaceId, agentPreset})`；
   - `resolveAgent` 后 `permissionPresets.set`；
   - 注册 Worker 工具，注入阶段提示，`rename`。
6. 写 `task.md` / `prompt.md`。
7. 通过 `AgentDelivery` 发送冻结消息：
   - `messageId = MessageId('sa:assignment:' + assignmentId)`
   - `source = {kind:'dsh-workbench-superagent', form:'assignment', ticketId, assignmentId}`
   - `sessionPersistence` 去重；重复派发不产生第二条消息。
8. Ticket `ASSIGNED → IN_PROGRESS`；Assignment `RUNNING`。
9. 用户可直接在 Worker 会话发消息接管；记录 `agent/inbox/claimed`，状态不变，最终仍需 Report。

### 6.3 Worker 汇报

Worker 必须调用 `dsh_superagent_report`：

```text
state, summary, evidence[], deliverables[], artifacts[], unresolved[], humanAction?, requestId
```

`artifacts[]`：`{kind:'requirement'|'proposal'|'run'|'document'|'feedback'|'defect', id, title, moduleId?, path?}`。host 把它持久化为带 `assetKind/assetId/assetModule/assetTitle` 的 Deliverable，并合并进 Ticket links；产物 chip 由此出现在工作流节点上。

- host 用 `execution.agent?.id` 映射 Session/Assignment；拒绝跨 Ticket 汇报。
- 幂等键为 `report-<ticketId>-<requestId>`；重复 requestId 返回已有 Report，不追加第二条。
- Ticket 已不在 `IN_PROGRESS`、Assignment 非 `RUNNING` 或 Session 非 `RUNNING` 时拒绝汇报：写 `report.rejected` 事件并返回错误，不静默忽略；Worker 必须重新读取状态或等待人工恢复。
- `progress`：只记事件，重置 idle 计时；`ready`：进入 Eval；`blocked/failed/dropped`：更新 Ticket/Assignment。
- Report 同时通过原生 inbox 转给主控（`form:'relay'`），主控可继续协调。
- 未调用 Report 的执行不会被当作完成；gate 判 `INCOMPLETE`。

### 6.4 Eval

确定性 gate 分基础项与阶段项：

1. 存在 `ready` Report，且 Assignment 匹配；
2. 每条 AC 至少一条证据（审核步骤以审核结论为准）；
3. 必需交付物存在且 locator 可解析；
4. `unresolved` 为空（只有阻塞交付的问题才放入）；
5. 无未处理策略拒绝/待审批；
6. Session 未取消、未超时、未报错；
7. Policy 版本与快照一致；
8. 测试类声明必须关联 Workbench 运行且 `archiveComplete && effectivePass`；
9. 不是“仅口头完成”；
10. 计划含审核步骤时：需求审核必须通过并绑定本次交付的需求资产，代码审核必须通过、无 `BLOCKER/CRITICAL/MAJOR` 且 `commit` 等于当前 HEAD（`code-review-commit`）；
11. 交付阶段：前序阶段必须全部 `PASSED/SKIPPED`，否则 `INCOMPLETE`（`stage-sequence`）；
12. 推送/合并前由 `promotionBlockers` 复核“当前 Commit 验收 `PASS` + 代码审核绑定同一 Commit”，旧结论不放行（见 6.7）。

结果：

- 全部通过 → `PASS` → Ticket `REVIEW`；
- 关键项失败 → `FAIL` → `BLOCKED`；
- 证据不足/未完成 → `INCOMPLETE` → `BLOCKED`。

P1 没有自动完成；最终完成必须有人工 `PASS` 决策。

### 6.5 失败与恢复

- Worker 失败/无汇报空闲：`BLOCKED`，记录原因。
- 瞬态错误（408/429/5xx/ECONNRESET）：同 Assignment 自动重试最多 3 次，15s 退避。
- 超时默认 120 分钟：取消 Session，Assignment `TIMEOUT`，Ticket `BLOCKED`。
- Host 重启：RUNNING Assignment 标 `INTERRUPTED`，Ticket `BLOCKED("执行中断")`，Mandate/Approval 过期，不自动重放。
- 人工确认后可用 `new-session`/`reassign`/`resume` 重试。
- 投递失败不丢消息：落 `messages`/`notifications` 并入队 `deliver` effect，按 2s/5s/15s/30s/60s 退避重试；同一 Ticket 同一会话保序，重试耗尽后计入健康项并在面板显示。
- 「空闲未汇报」需两次 `agent/status idle`（间隔 ≥5s）才在 1.5s 后判定；存在待审批、已有 Report、Session 非 `RUNNING` 都不判定。

### 6.6 审批

- Guard 拒绝 → 写事件；可审批操作生成 Approval `PENDING`，Ticket `BLOCKED`。
- Worker 可主动 `dsh_superagent_request_approval`，说明操作与理由。
- 人工批准（once/session/ticket）→ 写 Mandate（绑定 `projectId`、`ticketRevision`、`policyVersion`、操作、路径、过期）→ 通知 Worker → `IN_PROGRESS`。Mandate 同时记录 `basis`：审批产生的写 `{kind:'approval', approvalId, reason}`，人工直接授予的写 `{kind:'manual', reason}`；依据只用于审计与复核，不扩大权限。
- 项目策略变更（`autoCommit`/`autoPush`/`autoMerge`/需求确认/终验开关）递增 Policy 版本；活动 Mandate 因此失效，下一次派发或恢复前重新校验并撤销，需重新审批。
- 拒绝保持 `BLOCKED`。
- 硬拒绝操作不提供审批：shell 中的 `git commit/push/merge/rebase/reset --hard`、部署/上传、`rm -rf`、读写 `.git`、越界路径、正式测试启动。Git 写操作只能走 6.7 的受控工具，不回退到 shell。
- 不提供通用 `request_approval` 工具；需要审批的操作由受控工具（如 `dsh_superagent_git`）在 guard 中创建 Approval。

### 6.7 Git 开发流程

Worker 通过唯一受控工具 `dsh_superagent_git` 执行标准 Git 流程，不建设 Git 平台页面。

| op | 行为 | 审批 |
|---|---|---|
| `status` | 返回仓库根、当前分支、基线、HEAD、脏文件、remote、ahead/behind | 否 |
| `log` | 返回最近 `limit` 条提交（默认 10，最大 50）的 hash/short/author/date/subject | 否 |
| `diff` | 返回 `base...HEAD` 的 files/stat/patch；patch 超过 160000 字符截断 | 否 |
| `fetch` | `git fetch --prune <remote>`，只更新远端引用，不改工作区 | 否 |
| `branch` | 创建或切换到本 Ticket 的任务分支 `sa/<ticketId>`；基线优先 `origin/HEAD`，其次 `main`、`master`；工作区脏或已在其他 `sa/*` 分支时拒绝 | 否 |
| `pull` | 任务分支干净时 `fetch` 后 `merge --ff-only FETCH_HEAD`；分叉时拒绝并提示 rebase | 否 |
| `commit` | 在任务分支提交 `paths`（省略则 `-A`），空改动报错；返回 commit/short/files | 否 |
| `review` | 生成 `base...HEAD` 的 files/stat/patch，写 `.dev-workbench/superagent/<ticketId>/reviews/<base>-<head>.md`，登记 `kind:'review'` Deliverable 与 `git.reviewed` 事件 | 否 |
| `rebase` | 把任务分支变基到基线；要求干净工作区；已推送到 remote 的分支拒绝（避免 force push）；冲突 `rebase --abort` | 否 |
| `push` | 只推 `origin` 的当前任务分支；要求当前 HEAD 已有 review、最近一次验收 `PASS` 且验收 Commit 与当前 HEAD 一致 | 是 |
| `merge` | `git switch <base>` 后 `git merge --no-ff <branch>`；要求干净工作区、当前 HEAD 已有 review、review 基线一致，且通过 `promotionBlockers`（验收 `PASS`、代码审核绑定同一 Commit、无阻断问题）；失败 `merge --abort` 并切回任务分支 | 是 |

- `push`/`merge` 共用发布门禁 `promotionBlockers`：没有验收结论、验收非 `PASS`、验收对应旧 Commit、缺代码审核、审核非 `PASS`、存在阻断问题、审核对应旧 Commit，任一命中即拒绝并写 `git.denied` 事件；历史任务没有代码审核步骤时不额外要求审核记录。
- 仅本 Ticket 的 Worker Session、且 Ticket 处于 `development` 或 `delivery` 阶段可调用；主控与其他阶段硬拒绝。
- `push`/`merge` 的审批操作分别为 `git:push:<branch>`、`git:merge:<branch>:<base>`；未授权时创建 once Approval、Ticket `BLOCKED`、事件 `git.approval-required`，Worker 必须 `report state=blocked`。批准后写 Mandate 并通知 Worker，重试同一操作即可执行；执行后 once Mandate 立即撤销。
- `review` 写入前会把 `<artifactsSubdir>/` 追加到仓库 `.git/info/exclude`，避免 review 产物把工作区变脏而阻断后续 `merge` 或切分支。
- 成功写事件：`git.fetched`、`git.pulled`、`git.rebased`、`git.branch`、`git.commit`、`git.reviewed`、`git.pushed`、`git.merged`。
- 不做自动合并、自动部署、远程仓库托管或 PR 平台；review 是工作区内的 diff 记录，人工审批仍是合并的前置条件。

### 6.8 团队提示词版本

- 团队可编辑三段提示词：沟通方式、Ticket 范围、交付要求；允许段落为空，单段上限 4000 字符。
- 保存生成不可变版本（`revision` 递增，记录来源 panel/tool）；保存必须声明 `baseRevision`，过期直接拒绝并保留调用方草稿，不覆盖他人版本。
- 派发时读取当前版本，把非空段落拼成「团队规则」插入 Worker 提示词；保存不重启、不打断运行中的 Session，下一次派发生效。
- 首次保存记录内置默认文本（`prompt:builtin`）；默认文本变化时 `promptVersions.defaultChanged` 返回 `changed` 与旧默认，面板可提示「默认已更新」。
- 历史最多保留 20 个版本，旧版本只读；版本内容随项目级存储持久化，不写入 Ticket 产物目录。

## 7. 权限与审批

### 7.1 有效权限

```text
effective = ticketPolicy ∩ hostCeiling ∩ activeMandates
```

- 默认 Worker `workspace-write`；主控 `read-only`；网络关闭。
- 配置默认值：

```text
permissionCeiling: workspace-write
allowDangerFullAccess: false
maxConcurrentWorkers: 1
defaultTimeoutMinutes: 120
maxAttempts: 3
artifactsSubdir: .dev-workbench/superagent
```

- `danger-full-access` 仅在配置显式开启 + 人工批准后临时授予；Assignment 结束/重启即失效。

### 7.2 Guard 身份规则

全局 `ctx.tools.guard` 注册一次：

1. Session 在 SuperAgent 注册表：必须解析到 Ticket/Policy/Project；缺一 `deny`。
2. Session ID 以 `sa-` 开头但未注册：`deny`（注册竞态/重启残留）。
3. 其他 Session：`pass`（Workbench/平台会话不受影响）。

### 7.3 角色策略

- Worker 拒绝：`ask_user`、`present`、`plan`、`schedule_*`、`workflow`、`spawn_teammate`、`subagent*`、`send_message`、`wait_agent`、`list_agents`、`team_task_*`、`run_code`。
- 主控拒绝全部 Workbench 写工具与正式运行；Worker 默认同样拒绝，唯一例外是 `design` 阶段允许 `dsh_dev_create_proposal` 与 `dsh_dev_revise_proposal`（方案只写 draft）。
  其余写工具与正式运行始终拒绝：
  `dsh_dev_start_run`、`dsh_dev_stop_run`、`dsh_dev_create_*`（proposal 除外）、`dsh_dev_update_*`、`dsh_dev_delete_*`、`dsh_dev_import_openapi`、`dsh_dev_write_environment`、`dsh_dev_upload_*`、`dsh_dev_prepare_project_init`、`dsh_dev_execute_project_init`、`dsh_dev_review_*`、`dsh_dev_confirm_*`。
- 需求阶段的产品 Worker 通过 `requirement-writing` 技能直接写 `requirements.yaml`（只允许 draft）与模块 README；主控不代写。active 需求正文修改始终由人完成。
- 允许 `dsh_dev_get_*`、`dsh_dev_list_*`、`dsh_dev_read_*`；带 `projectId` 时必须等于 Ticket 的 `projectId`。
- 命令层拒绝：`dev_workbench.cli` 的 `start-run`/`run`/归档写入、`pytest` 归档命令、`git commit/push/merge/rebase/reset --hard`、部署/上传、`rm -rf`。Git 写操作只允许 6.7 的 `dsh_superagent_git`；shell 绕过仍硬拒绝。
- 不使用 `tools.restrict` 移除预设内工具；全部由 guard 按工具名拒绝。
- 原生 DSH approval 是执行边界，Ticket Approval 是业务授权；两层都记录，不互相替代。

### 7.4 正式测试边界

- Worker 不能创建 Workbench 正式运行。
- 即使直接执行本地 pytest，也不能产生 `TaskView` 的 `archiveComplete/effectivePass`。
- Eval 只接受 Workbench 运行记录作为正式测试证据。
- Guard 覆盖已知工具与 CLI 入口；无法覆盖的入口在验收中记录为限制。

## 8. 消息与事件

### 8.1 消息

```text
MessageSourceMap['dsh-workbench-superagent'] = {
  kind: 'dsh-workbench-superagent'
  form: 'assignment' | 'relay' | 'notice'
  ticketId: string
  assignmentId?: string
} & ContextFormed
```

- 消息 ID：`sa:assignment:*`、`sa:report:*`、`sa:notice:*`。
- 使用 `freezeMessage` + `sessionPersistence` 去重；重复投递不产生重复消息。
- 主控忙/不存在时排队；重新挂载后重放未读通知。

### 8.2 事件

- `agent/status`：驱动“空闲未汇报”检测。
- `agent/error`：驱动瞬态重试。
- `agent/disposed`：标记中断。
- `session/event`：只记录工具名、调用 ID、结果状态；`tool/call` 累加 `toolCalls`，消息事件累加 `messages`，500ms 节流写入 Session metrics，供工作流节点展示。
- `agent/inbox/claimed`：记录人工接管。
- `git.fetched`/`git.pulled`/`git.rebased`/`git.branch`/`git.commit`/`git.reviewed`/`git.pushed`/`git.merged`：记录 Git 流程节点；`git.approval-required` 标记 push/merge 等待审批。

### 8.3 Idle 判定

仅当同时满足：

- Assignment `RUNNING`、Session `RUNNING`；
- 无 pending Approval；
- 当前 Assignment 无 `ready` Report；
- 连续两次 `agent/status idle`（间隔 ≥5s）。

才判定 missing-report。`progress` 汇报、审批等待、人工接管、派发后首轮思考都重置计时。

## 9. Agent 注册表

首期静态注册，不动态生成：

| agentId | preset | 阶段 | 说明 |
|---|---|---|---|
| `agent-product` | `requirement-engineer` | requirements | 需求拆解与验收标准 |
| `agent-requirement-reviewer` | `requirement-reviewer` | requirements（审核步骤） | 需求独立审核：完整性、可测性、边界与验收映射 |
| `agent-architect` | `development-engineer` | design | 技术方案/影响分析 |
| `agent-developer` | `development-engineer` | development | 编码与自测 |
| `agent-code-reviewer` | `code-reviewer` | development（审核步骤） | 代码独立审核：对照 diff、需求与方案，输出分级问题 |
| `agent-tester` | `dev-workbench` | testing | 测试设计与证据核对，不启动正式测试 |
| `agent-orchestrator` | `workbench-orchestrator` | 全程 | 不可分配，只协调 |

- 计划步骤 `role='review'` 时固定选用对应审核 Agent（`pickAgentForStep`），忽略步骤里手写的 `agentId`；审核 Agent 不能被分配去执行步骤。
- 审核会话以 `read-only` 权限启动，只读文件、只读 Git（status/log/diff/fetch），不能写代码、提交、推送或合并。
- `runtimeStatus` 由当前 active Assignment 派生；`enabled` 默认 true。
- 能力匹配只看 `stage/domain/capabilities` 与 `allowedTools`，不做模型自选。
- 预设由 Workbench 提供；SuperAgent 不复制 worker 预设，只新增 `workbench-orchestrator`。

## 10. 对外接口

### 10.1 Remote

namespace `superagent`：

```text
workspace()
board(projectId)
projectPolicy(projectId)
setProjectPolicy(projectId, patch)
workflow(projectId, ticketId?)
workbenchContext(projectId)
assetDetail(projectId, kind, id)
attachContext(input)
refreshContext(ticketId)
tickets(filter?)
ticket(ticketId)
createTicket(input)
planTicket(ticketId, plan)
startTicket(ticketId)
continueTicket(ticketId, mode)
retryTicket(ticketId, mode)
pauseTicket(ticketId, reason?)
resumeTicket(ticketId)
cancelTicket(ticketId, reason?)
failTicket(ticketId, reason)
decideTicket(ticketId, decision, note?)
approvals(ticketId?)
decideApproval(approvalId, decision, scope)
mandates(ticketId?)
revokeMandate(mandateId)
agents()
ensureOrchestrator(projectId)
artifact(ticketId, path)
events(ticketId, after?)
config()
```

所有方法返回结构化结果或 `{error:{code,message}}`；错误码稳定，UI 直接映射中文。

### 10.2 Agent 工具

- 主控：`dsh_superagent_draft`、`dsh_superagent_submit`、`dsh_superagent_read`、`dsh_superagent_agents`、`dsh_superagent_decide`、`dsh_superagent_retry`。`draft` 只生成对话任务卡，`submit` 用于用户已确认立即建单。
- Worker：`dsh_superagent_read`、`dsh_superagent_report`、`dsh_superagent_review`、`dsh_superagent_deliverable`、`dsh_superagent_git`。`dsh_superagent_git` 只在 `development`/`delivery` 阶段可用，审核会话只允许 status/log/diff/fetch，push/merge 自动创建审批。
- `dsh_superagent_review` 只对 `role='review'` 的 Assignment 开放，落 `Review` 记录：代码审核必须带当前 HEAD commit，需求审核必须带 `artifactId`；PASS 带阻断问题直接拒绝，不写入半成品记录。
- 工具按会话注册到 `agent.ctx.tools`，不全局污染；guard 内二次校验角色、Ticket、Assignment。
- 工具 schema 用 zod；输出同时提供 JSON schema 与文本渲染。

## 11. 页面

左导航「SuperAgent」，主面板 key `superagent`。

### 11.1 入口与项目

- 左导航「SuperAgent」，order -5；主面板 key `superagent`，与右侧 `sidebar.right.pane.tab` 布局（id `@dev-dsh/workbench/superagent-board`，kind `dev-workbench-superagent-board`）配合。
- 进入后先选项目（记忆上次项目）；选中项目时打开该项目主控会话（`openWorkspace` 后 `openSession`），任务切换不新建会话。
- 主控会话被归档时，进入项目必须先把它从宿主归档集合里摘出来（`unarchiveSession`）再建会话/打开，否则会话目录过滤掉它、入口落到一个看不见的会话上；恢复失败不阻断进入（保底继续）。
- 进入项目后把主控会话置顶（`pinSession`），使其固定在项目分组顶部，不随新会话下沉；已置顶时跳过，避免每次进入都重排「最近置顶」顺序。置顶集合是宿主注册表全局的，按会话归组展示。
- 打开主控会话时自动打开并展开右侧「工作流」tab；来源包括左导航进入、原生侧栏点击主控会话、从其它会话切回主控会话。目标 Session 的右侧 seat 尚未 adopt 时 `openTabIn` 会静默失败，因此必须按 `sidebarRight.mounted` 判断并重试，不能调用一次后直接返回。Worker 会话不自动打开右侧 tab。
- 从看板打开会话（任务卡、流程图节点、底部「打开会话/看执行会话」、头部「打开主控会话」）必须先关闭当前工作流 tab 并收起右栏，再切换会话；同时短暂抑制 `mounted` 触发的自动展开，防止看板在同一 tick 内被重新打开。统一走 `services.openConversation(sessionId)`，不要在各按钮里分别调用 `openSession` 和 `openBoardTab`。
- 页面级任务交接通过可选客户端服务 `superagent.handoff.openTask({projectId,title,body,origin?,moduleId?,acceptance?,stages?,kind?})` 打开对应项目主控，不打开右栏看板；未安装 SuperAgent 的页面调用方必须回退专业会话。
- 项目页的「工作任务」通过只读客户端服务 `superagent.project` 读取任务清单与打开任务（见 11.8）；该服务不建单、不改状态。
- 右侧 tab 标题「工作流」，可直接关闭/重开；新开 tab 才应用注册标题。
- 面板使用两栏自适应布局：左栏待办列表（搜索 + 分组，288px）、中栏当前任务与工作流（自适应）。原来独立的右栏已并入中栏，事实、上下文来源与最近事件在同一列纵向排列。
- 项目跟随工作台：面板不提供第二个项目选择器，头部只读展示当前项目名（`title` 给全名，超长省略）。项目来源优先级为「工作台记住的当前项目」（`localStorage` 键 `dsh.workbench.project:<workspaceRoot>`）> 工作区默认项目 > 项目列表首个；工作台切换项目后面板在下一轮刷新跟随，面板内进入项目（任务卡、草稿、只读服务）也写回同一个键，两处不会各说各话。空项目或读取失败时给重试，不回退成「随便挑一个」。
- 容器宽度小于 1100px 时左栏收窄到 240px、隐藏顶部任务下拉，任务列表继续可见；小于 980px 时左栏 220px；小于 620px 才隐藏左栏并改用顶部任务下拉。小于 760px 时头部改两行（第一行标识与标题，第二行工具条整条换行），任务下拉占满剩余宽度、项目名限宽 118px 并省略；项目名与任务标题都不许截断到只剩租户前缀而无法辨认。窄容器下中栏保留状态句、下一步、上下文条、阶段轨道和完整工作流图。
- 面板顶部（常驻，可关闭）有一条三步引导：说目标 → 主控建单 → 你验收，附三个目标模板；关闭状态记在 `localStorage`，关闭后收成一行「说目标 → 主控建单 → 你验收」，页头「?」按钮可重新展开。
- 左栏底部是可切换的自主模式开关；下方「项目策略」打开策略面板（自主模式、9 个自动化开关、4 个上限，保存即写 `project-policy:<projectId>` 并同步未结束 Ticket）。策略面板与任务详情里的计划步骤、审核记录共同构成自主化的可见面。
- 措辞、状态色与时间格式只有一份来源 `packages/superagent/src/client/labels.ts`：`STAGE_LABEL`（design 统一叫「方案」）、`STATUS_LABEL`、`NODE_STATUS_LABEL`、`KIND_LABEL`、`TASK_KIND_LABEL`（草稿卡/任务卡共用，缺词会露出英文原值）、`REPORT_LABEL`、`statusClass()`、`statusPhrase()`、`taskTypeLabel()`、`time()`/`clock()`/`duration()`。页面不得再各写一份词表。`taskTypeLabel()` 先认 kind 带来的工作类型（如「测试设计」「测试执行」「变更分析」），验收态只改状态句、不改类型名；只有无专属类型的工作才按阶段派生「分析验收」「需求审核」等。`nextAction.label` 与之同一称谓：有专属类型时写「验收测试设计」「重试测试执行」，不写「验收分析」；需求、缺陷这类跨阶段工作仍按当前阶段称呼。
- 阶段轨道与「最近发生」的取数逻辑在 `packages/superagent/src/client/model.ts`（`buildStageRail()`、`recentItems()`），折叠常量在 `packages/superagent/src/client/fold.ts`（`FOLD_AT`、`PREVIEW_CHARS`、`RECENT_MAX`）。
- 视觉使用 DSH `--dsw-alias-*` token；控件高 30px、圆角 8px，卡片圆角 10px 并带 3px 状态条，正文 13px、元信息 12px。不新造大色块或渐变。

### 11.2 任务导航与统一入口

- 左栏是「待办」不是台账：顶部搜索框按标题/ID/目标过滤；分组固定为「待处理 / 进行中 / 阻塞 / 已完成」，已完成默认折叠、可展开。
- 任务卡固定三层：标题（最多两行）/ 类型标签 + 相对更新时间 / `nextAction.label` + 所在阶段。类型与下一步是同一措辞时只出现一次；Ticket ID 放在卡片 `title` 与详情里，不占卡片正文。卡片用 `aria-current` 标出选中项；切换任务后中栏滚动回顶部。
- 未选任务时显示统一入口说明：问题、记录、需求都交给主控 Agent；默认不让人选阶段。
- 主控会话负责判断直接回答、建单、续接或多任务拆分；高级用户仍可通过 Ticket 详情直接建单。
- 主控在对话中识别到需求时，先通过 `dsh_superagent_draft` 生成草稿，不直接落库。草稿以 `conversation.input.dock` 常驻卡展示在输入框上方（`id:'superagent-draft'`, `order:30`），不随消息滚走；默认紧凑显示标题、目标摘要与验收数，展开后可编辑标题/目标/验收标准；唯一主按钮「保存并交给 Agent 执行」，成功后收为「已交给 Agent · SA-xxx」并提供「查看任务/关闭」。多张草稿按 callId 去重、最新在前、分页切换；建单使用 `requestId = draft:<callId>` 幂等，只有 Ticket 仍为 READY 才启动。工具调用位置的 `tool.call.toolview` 仅保留只读回执，不再提供第二个执行入口。
- 页面级“交给 Agent”统一走咨询/任务两条通道：只读分析或专业共创走既有专业会话；需要落业务资产、跨阶段或验收的工作走任务通道，打开对应项目主控会话并发送带来源、模块、验收与阶段的任务说明，由主控查重后只生成一张任务卡，用户确认后才建单。Issues“转为需求任务”是首个试点；SuperAgent 未启用时回退专业会话。

### 11.3 当前步骤条与阶段轨道

- 上方显示 Ticket ID、状态徽标、待审批数。
- 紧接着一行第三人称状态句（`statusPhrase(status, 当前阶段, 尝试次数)`），先回答「现在谁在做什么、卡在哪」；`BLOCKED` 时其下再显示阻塞原因。
- 标题下显示目标摘要；元信息行显示 `flowLabel · 第 x/y 步 · 百分比`、上下文状态（完整/缺失/已过期）、尝试次数，以及「完整记录」入口。在等待时追加等待对象：排队中显示「队列第 N 位 · 等 Worker 槽」，否则显示「等审批 / 等 Worker 执行 / 等你验收」。
- 面板头部只在非零时显示健康摘要：`N/M 个 Worker 在跑 · N 个排队 · N 条投递待重试 · N 条投递失败`；计数必须等于对应列表长度，健康时不占位。
- 阶段轨道（`buildStageRail()`）：按 `analysis → delivery` 六段固定顺序横向排列，每段给状态色与状态词（已完成 / 执行中 / 待验收 / 阻塞 / 未开始），当前阶段高亮。进度语义由轨道内不可见的 `role="progressbar"` 元素承载（`aria-valuenow` / `aria-valuemax`），轨道本身是带 `aria-label` 的按钮组——可聚焦按钮不能塞进 progressbar 子树，否则会被读屏当作纯展示内容。
- 点击任一段就地展开该阶段节点：执行角色、状态、第 N 次执行、消息/工具/耗时、产物 chip、打开会话与任务详情；默认展开当前阶段，再点收起。历史阶段折叠成一行摘要（`第 N 次尝试 · N 个产物 · 12m`），不再铺开纵向长树。
- 段内证据正文默认限高三行（`FOLD_AT.lines`），超出给「展开全文 / 收起」并带 `aria-expanded`；收起态不吞掉节点头与产物 chip。
- 摘要只写「第 N 次尝试 / N 个产物 / 耗时」里真实存在的部分，没有就留空，不拿状态词补位（否则标题会出现「分析 · 已完成 · 已完成」）。
- 「有没有执行记录」按节点是否真跑过判断（`activeNodes()`：有消息、有工具、有产物、有摘要或是历史导入）；占位节点（0 消息 0 工具）不算记录，空段统一显示「这个阶段还没有执行记录。」
- 验收只有「验收决策」四态一个入口：详情头部 REVIEW 态按钮只负责跳到该决策区，不直接判 PASS。
- 「下一步」以图内卡片为主入口：`none|wait` 以外的状态下，协作图把「下一步且未开始」的阶段画成虚线卡片，卡片底部放主操作按钮，文案按 `nextAction.kind` 分派（开始/重试/验收/查看审批/补充上下文/恢复）。图下方的动作条保留兜底：画布收起或图内没有可点卡片时它是唯一入口；图内已有卡片时动作条只显示「在上方协作图里点这一步的卡片执行」与补充上下文/看执行会话/完整记录等次要入口，不重复同一个主按钮。`none|wait` 时按钮禁用，但必须解释在等谁、等什么。
- 任何状态都不能只显示状态列表；必须同时给出下一步动作。

### 11.4 上下文条与补充抽屉

- 上下文完整：绿色「上下文完整」，显示 origin 与已导入阶段（阶段名 + 悬浮显示来源标题），「调整」打开抽屉。
- 缺少：红色「缺少上下文，无法继续」+「补充上下文」；陈旧：黄色「重新导入并继续」。
- 抽屉两个 tab：已有资产（需求/方案/运行，来自 `workbenchContext`）、粘贴文本（生成 `kind:'text'` origin）；显示已导入历史步骤；提交后 `attachContext`，BLOCKED→READY，auto 时继续。
- 底部按钮：缺失时「补充并继续」，完整时「保存上下文」；不允许把缺失状态做成死路。

### 11.5 Agent 协作图与右侧信息

- 中栏「Agent 协作」默认展开画布，标题右侧可收起为一行「Agent 协作 · N 条执行记录」；切换任务保留用户当前的开合选择。展开后主控 Agent 卡片置顶居中，实际执行过的成员 Agent 卡片在下一行横向并行排列，并以主控卡片中线为轴左右对称（成员行整体居中，两侧留白相等，连线呈对称扇形）；每张卡片左侧 3px 状态条、角色标签、标题、摘要与底部状态条。白色点阵画布，宽度随容器自适应；成员数超出可视宽度时横向滚动并显示提示。
- 图与动作条同属一张卡：点阵画布在上、动作条在下，中间 1px 分隔线；动作条在画布收起或图内没有下一步卡片时给主操作，否则只给补充上下文（`BLOCKED/FAILED`）、看执行会话、完整记录与一行推进说明。收起画布只隐藏节点图，动作条仍在。
- 只渲染有执行记录的节点：`imported`、有 `sessionId`、状态为 `IN_PROGRESS/RUNNING/REVIEW/BLOCKED/FAILED/PASSED/COMPLETED`、`attempt>0` 或 `metrics.messages>0`；除下一步卡片外，未执行阶段不渲染，底部提示「已隐藏 N 个后续阶段」。
- 主控与成员之间用三次贝塞尔虚线连接，线中带箭头与标签：蓝色为正常分派，灰色为历史导入/已关闭，橙色为重试（尝试次数大于 1）；标签写动作短语「分派给 <角色>」「第 N 次重试」「汇报」「导入」。
- 主控卡片显示「主代理」、调度与管理、标题、`flowLabel · 当前阶段 · passed/total 步` 与底部状态条；成员卡片显示角色标签、序号/「导」徽标、阶段标题、两行摘要、底部状态条。
- 卡片状态：运行中/执行中（蓝）、待执行/未开始（灰）、已完成（绿）、阻塞/失败（橙/红）、历史导入（灰虚线）、已关闭（灰）；当前卡片蓝色描边；下一步卡片虚线描边，卡片内给主按钮，点击后到任务状态或 `nextAction.kind` 变化前显示「处理中…」并禁用。
- 点击成员卡片头部（或 `▾/▴`）展开：第 N 次执行、消息/工具/耗时、产物 chip、打开会话/任务详情；再次点击收起。展开时画布增高。
- 无执行记录且没有下一步时显示空态「还没有 Agent 执行记录」，说明下一步会作为可点卡片出现，不渲染空卡片。
- 中栏底部「最近发生」：`recentItems()` 把阻塞原因、待审批、上下文缺失/过期、等待态与最后一条事件合并成最多 3 条，按「先卡住的、再等你动手的、最后事件」排序；有事件时间时显示时钟。底部入口为补充或调整上下文、打开会话、完整记录。不再保留独立右栏，任务事实与上下文状态在上方头部与上下文条内呈现。
- 实时通道不可用时 2s 轮询兜底；事件文案最多 3 行，避免横向溢出。

### 11.6 空态与首屏

- 没有任务时中栏给空态：说明「说清目标 → 主控建单」并给「打开主控会话」按钮，不留白板。
- 首次进入面板顶部出现三步引导条（说目标 / 主控建单 / 你验收）与三个目标模板（修一个缺陷 / 做一条需求 / 跑一轮验收）；点模板复制文本并打开主控会话，关闭后不再出现。
- 首屏不滚动即可看到：任务标题、一行状态句与阶段轨道；紧接着是 Agent 协作区（画布 + 动作条），下一步卡片与它的主按钮在同一屏内可见。上下文条与最近发生排在协作区之后。画布默认展开、可收起，收起后动作条接管主操作；首屏不得被展开的证据正文占满。

### 11.7 Ticket 详情

Tab：概览 / 执行 / 证据 / 权限 / 事件。

- 概览：目标、AC 与证据、计划步骤（当前阶段，标出角色/状态/当前步骤）、阶段进度、gate/decision、阻塞原因、上下文。
- 执行：Assignment/Session 时间线（全部 Session，标注 stepId 与角色）、打开原生会话、重试/暂停/取消。
- 证据：Report、审核记录（结果/轮次/commit/findings 分级）、交付物（资产引用）、Workbench 运行链接；`archiveComplete/effectivePass` 醒目。
- 权限：Policy、Mandate、Approval 列表与批准/拒绝。
- 事件：完整事件流，倒序。
- 头部动作只保留当前状态唯一主操作：`READY` 开始执行、`REVIEW` 去验收、`PAUSED` 恢复、`ASSIGNED`/`IN_PROGRESS` 暂停；取消与终止只在概览底部危险区出现，不在头部重复。请求未返回时头部动作按钮禁用并显示「启动中…」「恢复中…」「暂停中…」，避免连点；取消必须二次确认：先点「取消任务」展开确认，再点「确认取消任务」才发请求，请求期间显示「取消中…」并禁用，点「保留任务」退出确认态。
- 验收决策四态：通过 / 需要人工复核 / 不完整退回 / 不通过；不通过与不完整退回必须填写备注才能提交，备注为空时按钮禁用并说明原因。

所有状态、按钮、错误使用中文；空态说明当前情况和下一步。

### 11.8 只读任务服务（superagent.project）

工作台的「项目 · 工作任务」不自己维护任务台账，只读展示本项目已有的 Ticket。客户端注册只读服务 `superagent.project`：

```text
list(projectId) -> {
  ticketId, title, status, stage, updatedAt, blockedReason?, waitingOn?, open
}[]
open(projectId, ticketId) -> void
```

- `list` 只读该项目未归档的 Ticket，按 `updatedAt` 倒序，全部返回（由调用方截断展示）；字段直接取自 Ticket 快照，不二次聚合、不改写状态词（状态文案仍由 `labels.ts` 提供，调用方只做展示）。
- `open` 表示「等你处理」：`REVIEW`、`BLOCKED`、以及已建单但尚未派发且未排队的 `READY`；`READY` 已写 `queuedAt` 属于等槽位，不算等你处理；`ASSIGNED` / `IN_PROGRESS` / `PAUSED` 属于执行中；`COMPLETED` / `FAILED` / `CANCELLED` 不算。`waitingOn` 直接透传 Ticket 的派生值，调用方不自行推断。
- `open(projectId, ticketId)` 复用既有入口：打开该项目主控会话、把该 Ticket 设为选中、打开右侧「工作流」tab；不新建会话、不派发任务。
- 服务只读：不提供建单、submit、验收、改状态等写操作；调用方不得把它当成第二套任务状态机。
- 失败语义：主控会话不可用或 Ticket 读取失败时 `list` 抛出，调用方必须 catch 并在页面上降级为一行说明；不得静默返回空数组冒充「没有任务」。
- 未安装 SuperAgent 时服务不存在，调用方按「插件未启用」降级，不阻塞页面其余区块。

## 12. 构建与安装

- `code/` 内两个包，各自 `tsconfig.host.json` / `tsconfig.client.json`；`.typert-protocol` 共用。
- `scripts/build.mjs`、`tools/pack-plugin.mjs`、`tools/check-client.mjs`、`tools/check-package.mjs`、`vitest.config.ts` 参数化，循环处理两个包。
- `check-package.mjs`：Workbench 保留 11 skills/runtime/四预设；SuperAgent 校验 `lib/host.js`、`lib/client.js`、`lib/typert.remote-client.js`、`cordis.patch.yml`、`preset-workbench-orchestrator`、无 skills/runtime、exports 完整。
- 产出两个 tgz；test Profile 同时安装；安装/升级顺序 Workbench → SuperAgent。
- 安装前移除旧 `dsh-workbench-superagent` 包，避免旧面板/旧账本残留。
- 不安装 desktop。

## 13. 失败与降级

| 场景 | 行为 |
|---|---|
| Workbench 未启用 | 页面禁用创建/派发；历史只读；不崩溃 |
| 项目被移除/根变化 | 派发前拒绝；Ticket `BLOCKED` |
| 资产被删除 | 关联失效提示；历史仍可查看 |
| Session 创建失败 | Assignment `FAILED`；Ticket `BLOCKED`；可重试 |
| 权限预检失败 | 禁止派发；Ticket 不进入 `READY` |
| 审批过期 | Mandate 失效；Worker 收到通知；Ticket `BLOCKED` |
| 投递失败 | 消息落库并入 `deliver` effect 退避重试；耗尽后计入健康项，面板显示待重试/失败条数 |
| Worker 槽满 | Ticket 保持 `READY` 并写 `queuedAt`；按 `queuedAt` 升序出队，面板显示位次 |
| Host 重启 | 未完成执行标中断；不自动重放 |
| 存储冲突 | 返回 `conflict/revision`；UI 刷新后重试 |

## 14. 非目标（首期）

- 并行多 Agent / Agent Teams / 动态 Agent 生成。
- 定时、Webhook、外部事件触发；跨工作区任务。GitHub Issues 的拉取与导入由工作台按项目的「手动/自动」设置执行（见 `workbench.md`），不构成本插件的 Trigger；本插件仍只接受人工建单与人工启动。
- 工作流市场、自动合并/部署、自动写回 Workbench 资产。
- 自建消息总线、Agent Runtime、沙箱。
- Worker 启动正式测试；同步执行；自动拆分/依赖调度。
- Workbench 页面内的直接创建按钮（P2）。

## 15. 验收映射

| REQ-001 验收 | 本文落点 |
|---|---|
| 统一入口提交任务 | 6.1、10.1、11.2 |
| 主控理解并决定建单 | 6.1、1 |
| Ticket/Session 独立 | 4、5、6.5 |
| 分配指定 Agent | 6.2、9 |
| 追踪 Assignment/Session | 11.3 |
| 失败重试不新建业务任务 | 4.4、6.5 |
| 记录日志与成果 | 5.2、6.3、11.3 |
| 按 AC 判断完成 | 6.4 |
| Policy 控制高风险 | 7 |
| 页面查看完整链路 | 11.3 |
| 需求/代码独立审核 | 16.2、9 |
| 自主决策与返工 | 16.3、4.3 |
| 项目自主化配置 | 16.4、10.1 |

## 16. 自主研发闭环

### 16.1 计划步骤

阶段内的执行、审核、测试、交付由 plan 步骤表达，**不新增阶段**，避免与既有六阶段状态机形成两套真相。

- 建单未提供 plan 时，按 `defaultPlan(stages, policy)` 生成：每个阶段一个执行步骤，`requirements/design/analysis` 用 `role='execute'`、`testing` 用 `role='test'`、`delivery` 用 `role='deliver'`（测试失败因此走返工而不是普通重试）；`requirements` 额外追加 `step-requirements-review`、`development` 额外追加 `step-development-review`，均为 `role='review'`，`dependsOn` 指向同阶段执行步骤。
- 步骤状态：`PENDING|RUNNING|PASSED|FAILED|SKIPPED`；`dependsOn` 用于展示与派发顺序，不能替代 Eval 门禁。
- 派发取当前阶段第一个非 `PASSED/SKIPPED` 的步骤（`activeStepId` 优先），Assignment 写入 `stepId/role`，该步骤置 `RUNNING`。
- 阶段验收要求本阶段已跟踪步骤全部 `PASSED/SKIPPED`，否则 Ticket 不前进。
- 审核步骤的会话权限强制 `read-only`，Agent 由 `pickAgentForStep` 固定为对应审核 Agent，忽略步骤里手写的 `agentId`。

### 16.2 审核门禁

- Eval 在当前阶段存在审核步骤、或本次汇报来自审核 Assignment 时启用 `requirement-review`、`code-review`、`code-review-commit` 检查；普通执行步骤不受影响（兼容存量 Ticket）。
- 缺审核、审核未通过、审核 stale 一律 `INCOMPLETE`，不能 PASS。
- PASS 条件：需求审核 `result=PASS` 且 `artifactId` 等于本阶段交付的需求资产；代码审核 `result=PASS`、无 `BLOCKER/CRITICAL/MAJOR` findings、`commit` 等于仓库 HEAD。
- 审核对象必须来自本 Ticket：`submitReview` 在 `targetKind="requirement"` 时校验 `artifactId` 命中本 Ticket `deliverables` 里 `assetKind="requirement"` 的 `assetId`，对不上直接拒绝写入，避免审核 Agent 拿别的需求或凭空 ID 换一个 PASS。
- 审核汇报可以不附验收证据（审核不是成果交付），但审核记录必须存在并绑定目标版本。
- 审核记录只由审核 Agent 通过 `dsh_superagent_review` 写入；执行 Agent 不能调用该工具，也没有改判入口。

### 16.3 决策引擎

`decideNext` 在 `auto` 模式接管原来只有 advance/retry 的二分判断：

| 输入 | 决策 | 动作 |
|---|---|---|
| 待审批 >0 或命中人工门禁 | `WAIT_APPROVAL` | 保持 `BLOCKED`，写 `ticket.auto-decision` |
| `REVIEW` + gate PASS + 有下一步 | `DISPATCH` | 同阶段派发下一步骤 |
| `REVIEW` + gate PASS + 无下一步 | `CONTINUE` | `advanceTicket` |
| 审核 `NEEDS_FIX` 且连续两轮阻断问题指纹相同 | `BLOCK` | 直接停下等人工，不再消耗返工轮次 |
| 审核 `NEEDS_FIX` 且未超 `maxReviewRetries` | `REPAIR` | 重置本阶段步骤，重派执行修复 |
| 审核 `MISSING/STALE` | `RE_REVIEW` | 重置审核步骤，重派审核 |
| 测试失败且未超 `maxTestRetries` | `REPAIR` | 回退到方案里的 `development` 阶段重派执行修复，`testing` 阶段置 `PENDING`，修完复审后再重跑测试 |
| 可重试且 `autoRetry` | `RETRY` | 同 Assignment 新会话重试 |
| 超过 `maxAttempts/maxReviewRetries` | `BLOCK` | 保持 `BLOCKED` 等人工 |
| 其余保守场景 | `WAIT_USER` | 等人工决策 |

- 阻断问题指纹：同一阶段连续两轮 `NEEDS_FIX` 的 `BLOCKER/CRITICAL/MAJOR` findings 按 `severity|category|file|line|problem` 归一化后排序拼接；两轮完全相同即判定返工没有改动被审内容，直接 `BLOCK`，不等 `maxReviewRetries` 用尽。
- `autoAction` 保留原语义，供 `decideNext` 之外旧调用与测试使用。
- `manual` / `confirm` 永不自动派发；`confirm` 只在用户验收通过后前进。

### 16.4 项目策略

config key `project-policy:<projectId>`，默认值：

```text
autonomy=confirm
autoRequirementReview=true  autoCodeReview=true  autoTesting=true  autoRetry=true  autoCommit=true
autoPush=false  autoMerge=false
requireRequirementConfirmation=true  requireFinalAcceptance=true
maxAttempts=3  maxReviewRetries=2  maxTestRetries=2  timeoutMinutes=120
```

- `setProjectPolicy` 校验整数 1–20、写回策略并同步未结束 Ticket 的 `autonomy/maxAttempts`；切到 `auto` 时对 `REVIEW` 立即评估并排空队列。
- 旧 key `project:<id>:autonomy` 仍作为回退读取，升级不丢已有项目设置。
- `autoCommit=true` 只表示允许自动提交任务分支；推送、合并仍走审批，不因策略放宽。
- 策略是决策的最后一道闸（`policyGate`）：`requireFinalAcceptance=true` 时最后阶段通过后停在 `REVIEW` 等人工；`requireRequirementConfirmation=true` 时需求阶段通过后不自动进入下一阶段；`autoTesting=false` 时不自动启动测试阶段；`autoRequirementReview/autoCodeReview=false` 时审核步骤不自动派发（计划阶段也会跳过对应审核步骤）。
- `autoCommit=false` 时 Worker 的 Git 提交被拒绝并把 Ticket 置为 `BLOCKED`，等待人工提交或重新开启策略；`autoPush/autoMerge` 打开也不绕过审批与正式测试门禁。
- 被策略拦下只追加 `ticket.auto-gated` 事件说明原因，Ticket 状态与当前步骤保持不变，人工处理后可继续。

### 16.5 不变量

- 执行方不能审自己：审核 Agent 与执行 Agent 必须是不同 agentId、不同 preset，且审核会话只读。
- 测试结论只认工作台正式运行证据（`run:` locator + `archiveComplete/effectivePass`），模型自述不算通过。
- 审核记录绑定 commit 或资产版本；代码变更后旧审核失效，必须重新审核。
- 决策与派发只由 Host 执行；Agent 只能通过工具写记录，不能直接改 Ticket 状态或 Eval。
| 插件在 DSH 运行 | 12、13 |
