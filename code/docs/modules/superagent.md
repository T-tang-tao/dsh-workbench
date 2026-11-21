---
title: SuperAgent 智能任务编排规格
type: module-spec
created: 2026-11-03
updated: 2026-11-06
status: active
---

# SuperAgent 智能任务编排

> 本文是 DSH Workbench 单插件内 SuperAgent 业务模块的行为与边界规格。项目、需求、方案、测试和证据的权威来源仍是[开发工作台](workbench.md)；两者关系以本文第 2 节和 `workbench.md` 的「独立 SuperAgent 编排边界」为准。看板与驾驶舱的协作可视化客户端投影另见[协作可视化工程规格](collab-visualization.md)。实现状态以[实施进度](../implementation-progress.md)中的证据为准，不能从规格文本推断功能已验收。

## 1. 定位

SuperAgent 是 DSH Workbench 单插件内的主控编排业务模块，提供任务编排与执行机制，不是普通专业 Agent，也不替代主控 Agent：

- 主控 Agent 理解用户目标、判断是否建单、制定计划、选择 Agent、跟踪与汇总。Ticket 管理「要完成的工作」，Assignment 管理「一次分配」，Session 管理「一次 Agent 执行」，Eval 管理「结果是否被接受」，Policy/Mandate 管理「允许做什么」。
- Ticket 生命周期独立于 DSH Session；Session 结束不代表 Ticket 完成；重试在同一 Ticket 下追加 Assignment/Session。

首期只做单 Worker、串行阶段、人工确认关键决策的闭环；并行多 Agent、动态 Agent、定时/外部事件触发不在首期。

## 2. 与开发工作台的组织关系
### 2.1 一个插件包，多个内部业务模块
- 产品上智能任务编排是开发工作台的一个模块；工程上不再发布独立 `dsh-workbench-superagent` 插件，源码迁入 `code/packages/dev-workbench/src/superagent/`，与 TestWorkbench 同属唯一发布包 `dsh-dev-workbench`（一个 tgz、一个产品入口、一份 `cordis.patch.yml`），单独启停不再存在。
- 两者共享 TypeScript 工程、Remote namespace 注册与同一套构建/打包脚本；各自保留独立 storage domain 与页面组件。模块间通过 shared ports 与 InternalRegistry 注入协作，唯一 host `apply` 中 TestWorkbench 先注册、SuperAgent 后注册，SuperAgent 用 `registry.require('workbench')` 取内部只读接口，不再以 `ctx.get('testWorkbench')` 探测。Context Center/Quality 本期只保留目录与 ports 占位。

### 2.2 依赖方向

```text
superagent client ──remote.superagent──► superagent host（同包不同 namespace）
superagent host   ──WorkbenchPort──────► InternalRegistry.require('workbench') ──► TestWorkbench 内部只读接口
TestWorkbench      ──✗──► SuperAgent 业务模块
Workbench client   ──✗──► SuperAgent 业务模块
```

- 只调用 Workbench 内部只读查询 `workspace`/`project`/`assets`/`history`/`task`；不直接读 `requirements.yaml`、`proposals.yaml` 或测试归档，避免绕过缓存、版本与口径。
- Workbench 页面不 import SuperAgent 内部实现、不硬编码智能任务入口；P2 若加「创建智能任务」按钮，走同包 `remote.superagent` 桥接。两个 Remote namespace（`testWorkbench`、`superagent`）对外保持不变，页面、导航与入口 order/图标零改动。

### 2.3 数据边界
- Workbench 是项目、需求、方案、测试运行与证据的权威；SuperAgent 账本只存 `projectId`、来源资产 ID、快照摘要与本插件自己的任务/执行/审批数据，不复制资产正文作为权威数据。
- 资产变更以 Workbench 当前值为准，历史 Ticket 保留当时摘要并标记「关联可能已变化」；不建跨插件外键，资产删除时显示关联失效、历史仍可查看。

### 2.4 页面边界
- 独立左导航入口「智能任务」（id `superagent`，order `-5`），位于工作台五个业务域之后、平台入口之前；不注册 Workbench domain 列表、不改其导航与 `开发任务` 只读派生视图。
- 跳转用宿主 `layout.selectPanel`，执行会话用 `uiWorkspace.openSession`。

### 2.5 内部依赖缺失
- 单插件内 TestWorkbench 与 SuperAgent 同步注册，不再有「Workbench 未安装/未启用」的运行态；InternalRegistry 缺失 `workbench` 端口时 `require` 直接抛错，不静默降级。
- 内部只读查询失败：创建、派发、导入资产按原失败路径报错并记录原因，历史 Ticket 仍只读；不读文件系统兜底、不伪造项目列表、不把默认项目当用户选择。
- 已建 Ticket 保持原状态；派发前重新校验项目，失败则 `BLOCKED` 并记录原因。

### 2.6 组织模型与并发单位
扁平单层「一主控 + 多并行任务」，不新增 Agent 层级、不派生子主控（不存在二级主控）：
- **主控会话每项目一个**：由 `sa-orchestrator-<projectHash>` 确定性生成，重复打开复用同一会话。主控定位为「任务总控」——项目级唯一对话入口与调度台，理解目标、判断是否建单、拆分任务、跟踪汇总；只读、不占 Worker 槽（§9 `agent-orchestrator` 不可分配，只协调）。
- **并发单位是 Ticket**，不是会话也不是 Agent 层级：同一项目可并列多张 Ticket，各有独立 Assignment / Session / Guard / Mandate；`parentTicketId` 与 `dependsOn` 表达拆分与依赖。用户从主控进入是把目标拆成多张 Ticket 交给各自 Worker，而不是派生下级主控。
- **两项目 = 两主控会话**（按 projectHash 隔离）；Worker 槽是插件级全局计数（`activeWorkers()` 跨全部 Ticket 统计，不按项目过滤）。
- 首期全局 `maxConcurrentWorkers = 1`：同一时刻只一个 Worker，其余 READY 写 `queuedAt` 排队、按升序出队。P6-003 为每个 Assignment/Session 建立执行隔离租约：Git 项目优先使用独立 Worktree，非 Git 项目使用临时目录复制，测试数据/报告目录/端口通过租约隔离；共享只读会话不写入项目。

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
| `analysis` / `research` / `change` | 分析 | 只做分析与结论：`research` 只读调研、不产出需求资产（要落需求另建 `requirement` 单）；`change` 只判断代码变更影响范围 |
| `document` | 分析→需求→交付 | 文档撰写，需求阶段产出需求/文档正文并可被需求审核 |
| `refactor` | 方案→开发→测试→交付 | 结构重构，跳过需求与分析 |
| `config` | 分析→开发→测试→交付 | 配置变更，走轻量开发验证 |
| `test-design` / `test-run` | 分析→测试 | 测试设计与执行：设计侧基于需求与产品文档产出可评审用例；执行侧执行、归因并给质量结论，不改需求与代码 |
| `automation` | 分析→开发→测试 | 自动化测试开发：按现有框架写脚本并本地验证 |
| `feature` | 分析→需求→方案→开发→测试→交付 | 完整功能研发，与默认六阶段一致 |
| 其他 | 全流程 | 未知类型按默认六阶段处理 |

工作入口（项目·工作任务）只声明 `kind` 与默认阶段范围，随交接一起传给主控；主控仍可在计划里增删阶段、调整顺序，入口不锁死路径。

调研类任务只走分析阶段是硬约束：需求阶段默认附带 `step-requirements-review`（16.1），其审核对象是「本次交付的需求 artifactId」。若让只读调研进入需求阶段，执行方无法产出需求资产，审核必然判 `NEEDS_FIX`，返工计数耗尽后只能 `BLOCK`（SA-20261104-008 真实运行即为此路径）。

### 3.2 上下文续接与工作流投影

**ImportedStage**：需求来源导入 `analysis/requirements`，方案来源再导入 `design`；导入项标记阶段 `PASSED`，图上渲染为灰色「历史导入」节点，不伪造 Session。

**TaskContextView**：按当前阶段计算前置依赖（方案要需求、开发要方案、测试要开发交付、交付要测试证据），返回 `status/missing/stale/canContinue`。缺少任一前置上下文时 Ticket 进入 `BLOCKED`，事件 `context.missing`；UI 显示红色「缺少上下文，无法继续」和「补充上下文」入口，补充成功后回到 `READY`。开发交付可由页面「粘贴文本」勾选「作为开发交付上下文挂入」显式导入（当前缺失含「开发交付」时默认勾选，避免挂了文本却因未勾选而 missing 不变）：`AttachContextInput.stage=development`，`importedStagesFor` 追加 development 阶段，用于没有专业开发会话产物的依赖实现 Ticket；导入内容仍是人提供的变更/验证说明，不伪造代码实现。挂载结果随 Ticket 持久化，重启/重载后 `importedStages` 不丢；若缺失已补齐但来源快照过期，挂载动作自动刷新来源快照并重算 `contextOf`，不留在「事件已记录、Ticket 仍 BLOCKED」的中间态。抽屉在「上下文完整但 Ticket 仍 BLOCKED」或存在 stale 时显示「重新导入并继续」，调用 `refreshContext` 并回写 Ticket 的 `contextStatus`、`blockedReason` 与 `READY` 状态；看板与详情必须读回写后的 Ticket，不用构建时旧字符串。

**陈旧快照**：`origin.updatedAt` 与资产当前 `updatedAt` 不一致，或来源已删除，`status=stale`，必须 `refreshContext` 重新导入；不静默使用旧快照。

**TaskWorkflow**：以主代理为根、阶段为节点的协作图；页面按执行记录过滤后横向排布。节点包含 `role/roleLabel/status/summary/agent/session/attempt/metrics{messages,toolCalls,durationMs}/artifacts[]/canOpenSession`；边分 `dispatch/report/retry/import`；`progress`、`currentStage`、`flowLabel`、`nextAction` 一起返回，页面直接回答「到哪一步、哪个流程、该干什么」。图里除已执行节点外，还要把「下一步且尚未开始」的阶段画成一张虚线卡片，主操作按钮直接放在这张卡片内（见 11.5）。

**NextAction**：`none|wait|start|retry|review|approve|provide-context|continue|resume`，由 Ticket 状态、上下文、待审批和最近 gate 共同决定。`PAUSED` 必须映射 `resume`（走 `resumeTicket`），不能用 `continue`——`continueTicket` 只接受 `READY`，否则按钮文案「恢复任务」点下去必然报「Ticket 当前状态 PAUSED，不能继续」。`provide-context` 不是死路，进入补充抽屉。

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
targetKind          requirement|code|integration
result              PASS|NEEDS_FIX|BLOCKED
summary
findings[]          {id,severity,category,file?,line?,problem,impact?,suggestion?}
                    severity: BLOCKER|CRITICAL|MAJOR|MINOR|INFO
                    category: FUNCTIONAL|ARCHITECTURE|QUALITY|SECURITY|TEST|MAINTAINABILITY
coverage?           汇总审核的 AC 覆盖矩阵：[{acId,status,note?}]，status: covered|partial|uncovered
checks              {requirement_match?,architecture_match?,security?,test_quality?}
commit?             代码审核与汇总审核绑定的 commit
base?               对比基准
artifactKind?, artifactId?, artifactRevision?   需求审核绑定的资产版本
round               同一目标第几轮审核
createdAt
```

- 代码审核的 `commit` 必须等于评估时的仓库 HEAD；HEAD 变化后旧审核记 `stale`，不能证明新代码已通过。
- `result=PASS` 时不得包含 `BLOCKER/CRITICAL/MAJOR` find；含阻断问题时只能 `NEEDS_FIX`。
- 需求审核必须绑定 `artifactId`；未绑定产物的审核不计入门禁。
- 汇总审核（`targetKind="integration"`）只在交付阶段存在 `reviewTarget="integration"` 的审核步骤时可提交：必须绑定 `commit`（等于 HEAD），`coverage` 必须覆盖本 Ticket 全部 `acId`；任一 AC 不是 `covered` 时 `PASS` 被拒。它是交付前最后一道独立结论，不是新的审核阶段。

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

`decideTicket` 只在 `REVIEW` 可用；一次 Assignment 覆盖整阶段时，汇报通过 Eval 后同阶段仍为 `PENDING` 的执行步骤一并记为完成（事件 `ticket.steps-attributed`），审核步骤不参与归集，验收因此不会被从未派发的执行步骤挡住：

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

domain 版本保持 1：新增 `reviews`、`effects` 表，`tickets.activeStepId`、`tickets.queuedAt`、`assignments.stepId/role`、`evals.stage/commit/reviewIds`、`mandates.basis`，全部为可选表/字段，旧记录在打开的 schema 校验里直接通过，不做数据重写。P6-005 的 `migrationCheck(projectId)` 只读当前项目账本，生成确定性源/目标快照、dry-run 差异摘要和影子读对账，不执行写入、不切换真相源；正式字段迁移仍需单独批准并提供备份/恢复方案。后续只允许“加可选字段、加表”的兼容演进；改字段或删字段必须先提供手工迁移方案，再升版本并同步本段。

## 6. 流程

### 6.1 打开主控 / 建单

1. 用户在「智能任务」显式选择 Workbench 项目。
2. `ensureOrchestrator(projectId, sessionId)`：
   - 客户端先 `workspaces.create({path:projectRoot})`，用确定性 ID `sa-orchestrator-<projectHash>` 调 `sessions.create({workspaceId, agentPreset:'workbench-orchestrator', sessionId})`，使会话进入项目 Workspace 列表。
   - host 解析该 Session；不存在时兜底 `sessionController.create({sessionId, workspaceId, agentPreset})`。
   - 无论新建或复用，host 重新执行 `permissionPresets.set(agent.session,'read-only')`、`rename('开发工作台主控 Agent')`、注入系统提示与主控工具，保证客户端创建的会话同样受宿主约束。
   - 客户端随后 `sessions.refresh()`，先 `uiWorkspace.openWorkspace(workspaceId)` 选中项目工作区，再 `uiWorkspace.openSession(sessionId)`；重复打开不创建第二个会话。
3. 用户在主控会话描述目标。
4. 主控判断：简单问答直接回答、不建 Ticket；识别为可执行需求先提问澄清（一轮最多 4 条问题），答完把需求草稿全文输出到对话正文，用户明确回复通过后才写入 draft 需求资产并运行机检；对话里不显示任务卡。要建单走 `dsh_superagent_submit`，用户明确说「直接建单 / 马上执行」时可直接调用。
5. `draft` 入参：`title, goal, projectId, kind, stages[], acceptance[], agentId?, priority?, autonomy?, origin?`。工具只返回 `{draft:true,...}`，不写库、不建 Ticket。
6. `draft` 只返回结构化草稿文本：客户端不再注册 `conversation.input.dock`（`superagent-draft`）与 `tool.call.toolview` 的任务卡，对话里不出现可编辑卡片或「已交给 Agent」状态条；草稿由主控写进回复正文，确认与落库由需求写作流程承担（见 11.2）。
7. `submit` 入参：`goal, projectId, kind, stages[], acceptance[], plan[], agentId?, autonomy, sourceKind, requestId, parentTicketId?, dependsOn[], origin?`。`origin` 表示续接已有需求/方案/反馈/文档：host 自动生成 `importedStages`、把导入阶段标 PASSED 并从下一阶段开始。
8. host 校验项目、阶段、AC、Agent、策略、依赖；创建 Ticket `CREATED`，有计划则 `READY`，需澄清则 `PLANNING` 并回问。建单不自动派发，UI 或主控显式 `startTicket` 后才派发。
9. 页面级交接走可选客户端服务 `superagent.handoff`：`consult` 由专业 preset 直接开会话；`task` 打开对应项目主控并通过 `sendToOrchestrator(...,{openBoard:false,openConversation:true})` 发送结构化任务说明，主控只生成一张 draft 卡、不直接 submit；服务缺失时调用方回退 consult。

### 6.2 派发

1. 校验：`READY`、依赖已完成、无 active Assignment、项目存在、Policy 快照有效；按能力匹配选 Agent，创建 Assignment `PENDING`。
2. 全局 Worker 槽（默认 1）：忙则写 `queuedAt`、保持 `READY` 并记 `ticket.queued` 事件；出队按 `queuedAt` 升序，在状态变化后与每 15s 尝试；派发前 `revalidateMandates`，Policy 版本变了就撤销并重走审批。
3. 准备项目 workspace：缓存 `workspaceId`，否则 `workspaceRegistry.create(projectRoot)`。
4. 创建 Session `sa-worker-<ticket>-<assignment>-<attempt>`：`sessionController.create({sessionId, workspaceId, agentPreset})`，`resolveAgent` 后 `permissionPresets.set`，注册 Worker 工具、注入阶段提示、`rename`；随后写 `task.md` / `prompt.md`。
5. 通过 `AgentDelivery` 发送冻结消息：`messageId = MessageId('sa:assignment:' + assignmentId)`，`source = {kind:'dsh-workbench-superagent', form:'assignment', ticketId, assignmentId}`，`sessionPersistence` 去重（重复派发不产生第二条消息）。
6. Ticket `ASSIGNED → IN_PROGRESS`，Assignment `RUNNING`；用户可直接在 Worker 会话发消息接管，记 `agent/inbox/claimed`、状态不变，最终仍需 Report。

**启动期历史会话工作区修复（2026-11-17）**：历史 Worker 会话可能早于「Host 传 workspaceId」的版本创建，启动时补一次工作区成员关系；修复失败必须收敛，不在每次启动重复尝试。`sessions` 表记录可选字段 `workspaceRepair`（`{at, reason}`，domain 版本不变）：写入后启动修复直接跳过该会话，不再调 `workspaceRegistry.create`/`attachSession`；失败（如项目目录已删除、`realpath` 报 `ENOENT`）时写该标记（`reason` 为不含堆栈的可读原因）并给该 Ticket 记一条 `session.workspace-unavailable` 事件，同一 Session 不重复记录事件与日志。`SessionView` 透出 `workspaceRepair`，任务详情的会话列表在会话号后显示「工作区不可用」并以 `title` 给出原因；不把失效会话伪装成可用，也不因此阻断该 Ticket 的其它操作。修复成功不改写既有字段，不新建 Session、不改 Assignment 状态。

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
- Report 同时通过原生 inbox 转给主控（`form:'relay'`），正文必须带判定事实，不能只有一句摘要：首行 `[Ticket <id>] <阶段>阶段执行汇报`，随后逐行给出任务状态与 `revision`、`Assignment：<id>（<角色> · 第 N 次）`、`Eval：<gate> · <summary>`、阻塞原因、汇报摘要、产物、未解决项、`需要你处理：<nextAction.label>`（无人工作业时为「暂不需要人工动作」）、`状态版本：revision <n> · <updatedAt>`；deliver meta 带 `assignmentId`，让主控能区分旧汇报与当前状态。主控按此继续协调，Eval 未通过时不得对用户说成已完成。
- 未调用 Report 的执行不会被当作完成；gate 判 `INCOMPLETE`。

### 6.4 Eval

确定性 gate 分基础项与阶段项：存在匹配的 `ready` Report；每条 AC 至少一条证据（审核步骤以审核结论为准）；必需交付物存在且 locator 可解析；`unresolved` 为空（只有阻塞交付的问题才放入）；无未处理策略拒绝/待审批；Session 未取消、未超时、未报错；Policy 版本与快照一致；测试类声明走双轨——`run:<taskId>` 且 `archiveComplete && effectivePass`（来源「正式运行」），或 `workspace/` 内开发侧 pytest/junit 产物能解析出用例数、失败/错误数与 `exit=0` 且至少两份证据文件（来源「开发侧」），两者都不满足即不放行、`detail` 写明缺哪一项（`formal-test`）；不是「仅口头完成」；计划含审核步骤时需求审核必须通过并绑定本次交付的需求资产、代码审核必须通过且无 `BLOCKER/CRITICAL/MAJOR`、`commit` 等于当前 HEAD（`code-review-commit`），交付阶段还要求汇总审核通过、`commit` 等于 HEAD 且 AC 覆盖矩阵全为 `covered`（`integration-review` / `integration-coverage` / `integration-commit`）；交付阶段前序阶段必须全部 `PASSED/SKIPPED`（`stage-sequence`）；推送/合并前由 `promotionBlockers` 复核「当前 Commit 验收 PASS + 代码审核绑定同一 Commit」，旧结论不放行（见 6.7）。

结果：全部通过 → `PASS` → Ticket `REVIEW`；关键项失败 → `FAIL` → `BLOCKED`；证据不足/未完成 → `INCOMPLETE` → `BLOCKED`。

### 6.5 失败与恢复

- Worker 失败/无汇报空闲 → `BLOCKED` 并记原因；瞬态错误（408/429/5xx/ECONNRESET）同 Assignment 自动重试最多 3 次、15s 退避。
- 超时默认 120 分钟：取消 Session、Assignment `TIMEOUT`、Ticket `BLOCKED`。Host 重启：RUNNING Assignment 标 `INTERRUPTED`，Ticket `BLOCKED("执行中断")`，Mandate/Approval 过期，不自动重放；人工确认后可用 `new-session`/`reassign`/`resume` 重试。
- 投递失败不丢消息：落 `messages`/`notifications` 并入队 `deliver` effect，按 2s/5s/15s/30s/60s 退避重试；同一 Ticket 同一会话保序，重试耗尽后计入健康项并在面板显示。

### 6.6 审批

- Guard 拒绝 → 写事件；可审批操作生成 Approval `PENDING`，Ticket `BLOCKED`。
- Worker 可主动 `dsh_superagent_request_approval`，说明操作与理由。
- 人工批准（once/session/ticket）→ 写 Mandate（绑定 `projectId`、`ticketRevision`、`policyVersion`、操作、路径、过期）→ 通知 Worker → `IN_PROGRESS`。`ticket` 作用域的命令授权覆盖该 Ticket 后续命令，不按命令全文精确匹配（重试时命令文本会变）；批准后若原会话已中断，自动重新派发执行而不是退回「待执行」让用户再点，只有真实执行失败才消耗尝试次数。只读测试取证命令（`pytest`，含 `--junitxml`）与 `dev_workbench.cli --help` 不需要逐条审批。Mandate 同时记录 `basis`：审批产生的写 `{kind:'approval', approvalId, reason}`，人工直接授予的写 `{kind:'manual', reason}`；依据只用于审计与复核，不扩大权限。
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
| `pr` | 在 GitHub 仓库为已推送的任务分支创建 PR（`gh pr create`）；要求当前 HEAD 已有 review、通过 `promotionBlockers`、分支已推送、`origin` 是 github.com 远端；PR 正文由数据生成（需求 / AC / 评审结论 / 测试证据 / 变更范围 / 风险与回退）；记录 `ticket.pullRequest` 与 `git.pr-created` | 是 |
| `pr-status` | 读取 PR 状态、`mergeable` 与 `statusCheckRollup`，返回 `blockers` 与 `ready`；只读，不改远端 | 否 |
| `pr-merge` | 门禁通过后 `gh pr merge --merge`，随后把本地基线 `--ff-only` 到远端；要求 PR `OPEN`、无冲突、检查全部通过 | 是 |
| `merge` | `git switch <base>` 后 `git merge --no-ff <branch>`；要求干净工作区、当前 HEAD 已有 review、review 基线一致，且通过 `promotionBlockers`（验收 `PASS`、代码审核绑定同一 Commit、无阻断问题）；失败 `merge --abort` 并切回任务分支；**GitHub 远端仓库禁用，必须走 `push` → `pr` → `pr-merge`** | 是 |

- 发布门禁 `promotionBlockers` 由 `push` / `merge` / `pr` / `pr-merge` 共用：没有验收结论、验收非 `PASS`、验收对应旧 Commit、缺代码审核、审核非 `PASS`、存在阻断问题、审核对应旧 Commit，任一命中即拒绝并写 `git.denied` 事件；历史任务没有代码审核步骤时不额外要求审核记录。交付计划含汇总审核步骤时再叠加：缺汇总审核、汇总审核非 `PASS`、存在阻断问题、绑定 Commit 与 HEAD 不一致、或 AC 覆盖矩阵未覆盖全部验收标准，同样拒绝发布。
- PR 环节只支持 `github.com`：读 `remote.origin.url` 的配置原文判断远端，其它远端拒绝 `pr` / `pr-status` / `pr-merge`；GitHub 仓库的 `merge` 直接拒绝并提示改走 PR。凭据沿用本机 `gh auth`，工作台不分发令牌；`gh` 未安装或未登录时报错并提示 `gh auth login`。
- `pr-merge` 的前置判断：PR 必须 `OPEN`、`mergeable` 不为 `CONFLICTING`、`statusCheckRollup` 没有失败项、也没有未完成项；任一命中写 `git.pr-denied` 并拒绝，错误里带失败或未完成的检查名。
- 仅本 Ticket 的 Worker Session、且 Ticket 处于 `development` 或 `delivery` 阶段可调用；主控与其他阶段硬拒绝。
- `push`/`merge`/`pr`/`pr-merge` 的审批操作分别为 `git:push:<branch>`、`git:merge:<branch>:<base>`、`git:pr:<branch>`、`git:pr-merge:<branch>:<base>`；未授权时创建 once Approval、Ticket `BLOCKED`、事件 `git.approval-required`，Worker 必须 `report state=blocked`。批准后写 Mandate 并通知 Worker，重试同一操作即可执行；执行后 once Mandate 立即撤销。
- `review` 写入前会把 `<artifactsSubdir>/` 追加到仓库 `.git/info/exclude`，避免 review 产物把工作区变脏而阻断后续 `merge` 或切分支。
- 成功写事件：`git.fetched`、`git.pulled`、`git.rebased`、`git.branch`、`git.commit`、`git.reviewed`、`git.pushed`、`git.merged`、`git.pr-created`、`git.pr-merged`。
- PR 合并后本地基线同步失败（远端合并已生效但本地分叉）不掩盖成功：结果里返回 `syncWarning`，Ticket 的 `pullRequest` 仍标记 `MERGED` 并记录 `mergedAt`。
- 不做自动部署、远程仓库托管、合并队列或 PR 平台页面；PR 只在 GitHub 上创建与合并，人工审批始终是推送、建 PR 与合并的前置条件。

### 6.8 团队提示词版本

- 团队可编辑三段提示词：沟通方式、Ticket 范围、交付要求；允许段落为空，单段上限 4000 字符。
- 保存生成不可变版本（`revision` 递增，记录来源 panel/tool）；保存必须声明 `baseRevision`，过期直接拒绝并保留调用方草稿，不覆盖他人版本。
- 派发时读取当前版本，把非空段落拼成「团队规则」插入 Worker 提示词；保存不重启、不打断运行中的 Session，下一次派发生效。
- 首次保存记录内置默认文本（`prompt:builtin`）；默认文本变化时 `promptVersions.defaultChanged` 返回 `changed` 与旧默认，面板可提示「默认已更新」。历史最多保留 20 个版本，旧版本只读；版本内容随项目级存储持久化，不写入 Ticket 产物目录。Worker 提示词的分层、验收契约、去重与长度预算见 [Agent 提示词契约](../prompt-contract.md)；本节只管团队可编辑段落的版本化。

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
- 即使直接执行本地 pytest，也不能产生 `TaskView` 的 `archiveComplete/effectivePass`；开发侧结论只能以「开发侧等效证据」身份进入 Eval。
- 项目 `test_entry` 没有自动化用例（`collect` 为 0）时，Eval 接受开发侧 pytest/junit 产物作为等效证据：用例数、失败/错误数与退出码由 Host 从证据文件重新解析，至少两份文件，`detail` 标注来源为「开发侧」；解析不出或证据不全仍判不通过，模型自述不算。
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
- `git.fetched`/`git.pulled`/`git.rebased`/`git.branch`/`git.commit`/`git.reviewed`/`git.pushed`/`git.merged`/`git.pr-created`/`git.pr-merged`/`git.pr-denied`：记录 Git 流程节点；`git.approval-required` 标记 push/merge/PR 等待审批。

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
- 只读 `getCapabilityCatalog()` 将 Agent、Workbench Tool 与 Python Test Engine 统一为 Capability 视图；能力匹配仍只看 `stage/domain/capabilities` 与 `allowedTools`，不做模型自选。
- 预设由 Workbench 提供；SuperAgent 不复制 worker 预设，只新增 `workbench-orchestrator`。

## 10. 对外接口

### 10.1 Remote

namespace `superagent`：

```text
workspace()
board(projectId)
runCenter(projectId); migrationCheck(projectId)
projectPolicy(projectId); setProjectPolicy(projectId, patch)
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
agents(); getCapabilityCatalog()
ensureOrchestrator(projectId)
artifact(ticketId, path)
events(ticketId, after?)
config()
```

所有方法返回结构化结果或 `{error:{code,message}}`；错误码稳定，UI 直接映射中文。`getCapabilityCatalog()`、`runCenter(projectId)`、`migrationCheck(projectId)` 均为只读查询，不暴露底层存储写接口；`migrationCheck` 仅返回校验摘要、checksum、差异计数和影子读结论。

### 10.2 Agent 工具

- 主控：`dsh_superagent_draft`、`dsh_superagent_submit`、`dsh_superagent_read`、`dsh_superagent_agents`、`dsh_superagent_decide`、`dsh_superagent_ticket`。`draft` 只返回需求草稿文本，不渲染卡片、不建单；`submit` 用于用户已确认立即建单。
- `dsh_superagent_ticket` 是 Agent 改变 Ticket 状态的唯一入口：`op` 取 `start`（READY 启动，会派发 Worker）、`pause`、`resume`（PAUSED 回 READY，需再 start）、`retry`（BLOCKED/REVIEW）、`cancel`（任意未结束状态，落终态）、`fail`；`cancel`/`fail` 必须带 `reason`。验收通过仍由人在页面确认，`decideTicket` 的 PASS 不对 Agent 开放；Worker 会话不可调用；每次操作追加 `ticket.control` 事件记录操作与会话。
- Worker：`dsh_superagent_read`、`dsh_superagent_report`、`dsh_superagent_review`、`dsh_superagent_deliverable`、`dsh_superagent_git`。`dsh_superagent_git` 只在 `development`/`delivery` 阶段可用，审核会话只允许 status/log/diff/fetch/pr-status，push/merge/pr/pr-merge 自动创建审批。
- `dsh_superagent_review` 只对 `role='review'` 的 Assignment 开放，落 `Review` 记录：代码审核必须带当前 HEAD commit，需求审核必须带 `artifactId`；PASS 带阻断问题直接拒绝，不写入半成品记录。
- 工具按会话注册到 `agent.ctx.tools`，不全局污染；guard 内二次校验角色、Ticket、Assignment。
- 工具 schema 用 zod；输出同时提供 JSON schema 与文本渲染。

## 11. 页面

左导航「SuperAgent」（order -5），主面板 key `superagent`，右侧 `sidebar.right.pane.tab` 布局（id `@dev-dsh/workbench/superagent-board`，kind `dev-workbench-superagent-board`）。

### 11.1 入口与项目
- 进入先选项目（记忆上次项目），选中即打开该项目主控会话（`openWorkspace` → `openSession`），任务切换不新建会话。主控会话被归档时必须先 `unarchiveSession` 把它从宿主归档集合里摘出再打开，恢复失败不阻断进入；进入后 `pinSession` 置顶到项目分组顶部（已置顶跳过），置顶集合是宿主全局注册表、按会话归组展示。
- 打开主控会话时自动展开右侧「工作流」tab（左导航进入、原生侧栏点击、切回主控三条来源都算）；右侧 seat 未 adopt 时 `openTabIn` 会静默失败，必须按 `sidebarRight.mounted` 判断并重试。Worker 会话不自动打开右侧 tab。
- 从看板打开会话（任务卡、流程节点、底部/头部按钮）先关工作流 tab 并收起右栏再切会话，同时短暂抑制 `mounted` 触发的自动展开；统一走 `services.openConversation(sessionId)`，不在各按钮里分别调用 `openSession` 与 `openBoardTab`。
- 会话入口按语义拆成两个：**回到主控会话**只用 `workflow.orchestratorSessionId`（页头按钮、空态与引导），**查看执行会话**优先取 `RUNNING`/`STARTING` 节点的 sessionId、其次任一有 sessionId 的节点，不向主控回退；两者文案不得互换，按钮标题必须与真实打开的会话一致。
- 页面级交接走客户端服务 `superagent.handoff.openTask({projectId,title,body,origin?,moduleId?,acceptance?,stages?,kind?})`，只打开主控不打开看板；客户端服务不可用时调用方回退专业会话。项目页「工作任务」用只读服务 `superagent.project`（11.8），不建单、不改状态。
- 项目选择器在页头工具条（`select.sa-project-select`，选项为工作区已登记项目，当前项目不在列表时补进选项以保证受控 `value` 命中）：切换走 `switchProject(store, services, projectId)`，即完整「进入项目」路径（换主控会话、重新挂看板、写回记忆键），不是只改看板 `projectId`；切到当前项目或空 id 返回 `false` 不动作。切换期间选择器 `disabled` 并给「正在切换项目…」，失败走 `store.notify('切换项目失败：…')` 且停留原项目。项目来源优先级「工作台当前项目」（`localStorage` 键 `dsh.workbench.project:<workspaceRoot>`）> 工作区默认项目 > 项目列表首个；工作台侧切换后面板在下一轮刷新跟随；空项目或读取失败给重试，不回退到任意项目。
- 客户端所有异步读取都按「请求代次 + 所属上下文」落地，不允许用全局 `refreshing` 布尔闸门：`store` 维护项目代次（切项目递增）与任务选择代次（每次 `select` 递增），`board`/`workflow`/`detail`/上下文响应回来时校验 `epoch` 与 `projectId` 仍匹配才提交，不匹配直接丢弃；新项目的首个刷新不能被上一项目的在途刷新吞掉；失败必须显式报错或给重试，不保留上一项目的旧数据冒充当前项目。
- 两栏自适应：左栏待办（搜索 + 固定分组，288px）、中栏当前任务与工作流（自适应，事实/上下文/最近事件同列）；按看板容器宽度（`@container sa`）适配：<1100px 左栏 240px、<980px 左栏 220px，二者均保持双栏并隐藏顶部任务下拉；<760px 仅把页头工具条换到第二行，不改栏数；<620px 才隐藏左栏、改顶部任务下拉、主区域切单列。窄容器仍保留状态句、下一步、上下文条、阶段轨道与完整工作流图。
- 刷新策略：DSH 的 forwarded Remote event 通道只转发宿主固定白名单（`API_REMOTE_FORWARDED_EVENTS`），插件既不能注册第二个 source，`superagent/changed` 也不在白名单内，因此看板**不建立实时订阅**，统一走「页面可见时 2 秒轮询、隐藏时暂停」；状态点只显示 polling，不显示 live；宿主启动日志不得出现 `realtime channel unavailable`。新事件类型要走实时推送，必须先让宿主扩展白名单，不能靠插件再注册一个 source。
- 顶部常驻三步引导「说目标 → 主控建单 → 你验收」+ 三个目标模板，关闭状态记 `localStorage`，页头「?」重新展开。页头常驻「⚙ 运行设置」按钮，左栏底部同名入口在宽屏保留；抽屉分团队运行摘要与五组设置，共六组：团队运行摘要、推进与审核、模型路由、运行上限、并发与写入隔离、代码交付权限。顶部摘要显示执行方式、需求/代码审核派发方式、全局 `workers/maxWorkers`、队列、同项目写入与 worktree 隔离状态。模型路由只展示成员、Preset、主控继承与角色覆盖能力；未接入时不得渲染可选模型的假控件。并发区只读展示 Host 实际 Worker 数、全局上限和队列；项目级 Worker 配额、同项目写锁与 worktree 隔离未接入时，不得提供 `projectMaxWorkers` 一类假开关。读取中/失败禁止保存并可重读，未保存草稿不被轮询覆盖，关闭前确认，保存带 `expectedRevision`；保存成功后编辑框保持打开并显示新 revision，明确「后续派发与自动推进读取新策略，运行中的 Session 不会中途切换模型或权限」，不得把“已保存”显示成“已生效”或“已验收”。冲突保留草稿。模型覆盖、主控继承、自动推送、自动合并、项目级并发仅在 `WorkspaceCapabilities` 为 true 时显示可用。
- 措辞/状态色/时间格式唯一来源 `packages/dev-workbench/src/superagent/client/labels.ts`（`STAGE_LABEL`（design 统一叫「方案」）、`STATUS_LABEL`、`NODE_STATUS_LABEL`、`KIND_LABEL`、`TASK_KIND_LABEL`、`REPORT_LABEL`、`statusClass()`、`statusPhrase()`、`taskTypeLabel()`、`time()/clock()/duration()`），页面不得各写词表；`taskTypeLabel()` 先认 kind 带来的工作类型，验收态只改状态句不改类型名；`nextAction.label` 与卡片类型同称谓（有专属类型时写「验收测试设计」，不写「验收分析」）。轨道与「最近发生」取数在 `client/model.ts`（`buildStageRail()`、`recentItems()`），折叠常量在 `client/fold.ts`（`FOLD_AT`、`PREVIEW_CHARS`、`RECENT_MAX`）。
- 视觉只用 DSH `--dsw-alias-*` token；控件高 30px、圆角 8px，卡片圆角 10px 带 3px 状态条；不新造大色块或渐变。三级字号：区块标题 14px、正文 13px、标签/时间/指标统一 12px（替换协作区 9.5–11px 小字），任务标题 18px；间距统一 4/8/12/16/24px，区块之间留足、区块内部紧凑。团队、任务、通讯记录减少重复外框，以标题与分隔线组织；协作图保留独立画布。状态沿用语义令牌，颜色同时给中文状态文字。

### 11.2 任务导航与统一入口
- 左栏是「待办」不是台账：搜索按标题/ID/目标过滤；分组固定「待处理 / 进行中 / 阻塞 / 已完成」，已完成默认折叠、可展开。
- 任务卡三层：标题（≤2 行）/ 类型标签 + 相对更新时间 / `nextAction.label` + 所在阶段；类型与下一步同措辞时只出现一次；Ticket ID 只在卡片 `title` 与详情里；`aria-current` 标选中，切换任务后中栏回到顶部。
- 未选任务时显示统一入口说明（问题、记录、需求都交给主控 Agent，默认不让人选阶段）；主控判断直接回答/建单/续接/多任务拆分，高级用户可从 Ticket 详情建单。
- 主控识别到需求先提问澄清（一轮最多 4 条问题），答完在对话正文输出需求草稿全文（标题、优先级、风险、AC 与八段要点），不直接落库：用户明确回复「通过」后才写入 `requirements.yaml`（status: draft）与模块 README 八段，同一批补齐产品文档与功能用例，并当场运行 product-docs 与 audit 机检、把结论回报用户；用户要求「不通过 / 再改」时四个文件零改动，改完重新出草稿但不新增重复 `requirement_id`。对话里不出现任务卡、草稿数量徽标、底部草稿回执区，也不出现「已交给 Agent」常驻状态条；`dsh_superagent_draft` 只作为草稿文本的出参通道，不建单。
- 页面级「交给 Agent」两条通道：只读分析/专业共创走专业会话；要落业务资产、跨阶段或验收的走任务通道（打开对应项目主控并发送带来源/模块/验收/阶段的说明，主控查重后先提问澄清、再在对话正文给出需求草稿，用户确认后才落库或建单）。Issues「转为需求任务」是首个试点；客户端服务暂未注册时回退专业会话。

### 11.3 当前步骤条与阶段轨道
- 任务头按「标题 → 状态句及阻塞原因 → 目标摘要 → 辅助信息 → 阶段轨道」排列：先 18px 标题，再一行第三人称状态句 `statusPhrase(status, 当前阶段, 尝试次数)`（`BLOCKED` 时其下给阻塞原因）、两行目标摘要，最后一条辅助信息行把状态徽标/类型/待审批数、Ticket ID、重试次数、`flowLabel · 第 x/y 步 · 百分比`、上下文状态（完整/缺失/已过期）、「完整记录」入口低权重并列；等待时追等待对象（排队显示「队列第 N 位 · 等 Worker 槽」，否则「等审批 / 等 Worker 执行 / 等你验收」）。健康摘要只在非零时出现（`N/M 个 Worker 在跑 · N 个排队 · N 条投递待重试 · N 条投递失败`），计数必须等于对应列表长度。
- 阶段轨道 `buildStageRail()` 按 `analysis → delivery` 六段固定横向排列，每段给状态色与状态词（已完成/执行中/待验收/阻塞/未开始），当前阶段高亮；进度语义由轨道内不可见 `role="progressbar"`（`aria-valuenow`/`aria-valuemax`）承载，轨道本体是带 `aria-label` 的按钮组（可聚焦按钮不能塞进 progressbar 子树）。
- 点任一段就地展开：执行角色、状态、第 N 次执行、消息/工具/耗时、产物 chip、打开会话与任务详情；默认展开当前阶段，历史阶段折叠成一行摘要（`第 N 次尝试 · N 个产物 · 12m`）。证据正文默认限高 `FOLD_AT.lines` 行并给「展开全文/收起」与 `aria-expanded`，收起态不吞掉节点头与产物 chip；摘要只写真实存在的项，不拿状态词补位。
- 「有没有执行记录」按 `activeNodes()` 判断（有消息/工具/产物/摘要或历史导入），占位节点不算，空段统一显示「这个阶段还没有执行记录。」。验收唯一入口是「验收决策」四态，详情头部 REVIEW 按钮只跳转不直接判 PASS；「下一步」以图内虚线卡片为主入口，图下动作条兜底（图内已有卡片时只给补充上下文/看执行会话/完整记录），`none|wait` 时按钮禁用但必须解释在等谁等什么。任何状态都必须同时给出下一步动作。

### 11.4 上下文条与补充抽屉
- 完整：绿色「上下文完整」+ origin 与已导入阶段（悬停显示来源标题），「调整」打开抽屉；缺失：红色「缺少上下文，无法继续」+「补充上下文」；陈旧：黄色「重新导入并继续」。
- 抽屉两 tab：已有资产（需求/方案/运行，来自 `workbenchContext`）、粘贴文本（生成 `kind:'text'` origin），并显示已导入历史步骤；提交走 `attachContext`，`BLOCKED→READY`，auto 时继续；底部按状态给「补充并继续」/「保存上下文」，不把缺失做成死路。

### 11.5 单一紧凑看板的四块
- 中栏是**一个**看板，不做视图切换：依次为摘要条 `PulseHeader`、Agent 协作图 `AgentGraph`、Agent 团队 `AgentTeam`、协作任务 `PulseTasks`、通讯记录 `PulseEvents`；上下文条与「最近发生/通讯记录」动作条原样保留在最后。协作图保留独立画布；团队、任务、通讯记录减少重复外框，以 14px 区块标题与分隔线组织，统一字体、对齐与控件尺寸，保留既有筛选/展开/选中联动。四项摘要保持一行轻量展示；长标题与长路径允许换行，操作按钮不被挤压，完整内容仍走既有详情入口。
- 摘要条五项（数据来自 `TaskWorkflow.stats`）：阶段（`stagesPassed/stagesTotal`，已通过阶段数/总阶段数）、参与 Agent（该 Ticket 下状态不是 `PENDING` 的 Assignment 的 `agentId` 去重数）、运行 Worker（状态 `RUNNING`/`DISPATCHING` 的 Assignment 数，**按 Assignment 统计，不按图节点数推断**）、工作项（Ticket + `plan[]` 条数）、消息（`detail.messages.length`）一项一行；有选中节点时右侧显示可清除的「已聚焦：<整个任务/阶段/成员>」pill（与协作任务、通讯记录的聚焦说明同源，均来自 `focusSummary()`）。摘要条只回答「这份任务投影的推进与参与规模」，不等同于全局槽位占用：全局 Worker 数、`maxWorkers` 与项目排队数只出现在看板健康摘要（`board.health`），摘要条不重复也不冒充；重试是同一节点再执行，不派生第二张卡，也不额外计入参与 Agent 与运行 Worker。
- 协作图用 CSS flex 自动布局，不再绝对定位：主控卡居中置顶，其余成员按容器宽度自动折行居中（`justify-content:center`），卡片高度由内容撑开；画布容器 `max-height:440px`、横向 `overflow-x:hidden`、纵向滚动，**不产生横向滚动条**。节点宽 220px（窄容器 `max-width:100%` 不超过可用宽度）、高度随内容增长，标题与摘要各最多两行；连线由 `useLayoutEffect` 实测卡片 `getBoundingClientRect()` 后绘制三次贝塞尔（`M x1 y1 C x1 mid, x2 mid, x2 y2`），`ResizeObserver` 观察画布/主控/各卡重算，放大节点后仍按真实尺寸对齐端点；连线颜色取 `familyHue`（`--sa-accent/--sa-ok/--sa-warn/--sa-line-strong`），普通连线降对比度、聚焦链路加粗加强，运行中入边才加流动动画且受减少动态效果约束。卡片必须在 CSS 层覆盖基础 `.sa-node{position:absolute;min-height:150px}`，否则会重叠。
- 卡面依次展示：状态点（类名与 `statusClass()` 返回值对齐）、角色与中文状态文字、序号/「导」徽标/「重试 ×N」徽标（title 列出每次重试文案）、标题、两行摘要、`messages · toolCalls · duration` 真实执行指标、操作入口；状态同时给中文文字。**整体进度只由阶段轨道表达，卡片内不放任务总体进度条**（原 `progress.passed/total` 会被误读为 Agent 独立完成度，已移除）。下一步卡片保持虚线边框 + `.sa-node.next` + `.sa-node-cta > button.sa-btn.primary` 醒目的主按钮，让动作条的「定位」(`TaskActions.onLocate` 用 `querySelector('.sa-node.next')`，减少动态效果下瞬时滚动) 与键盘可达性继续成立。卡片内主按钮执行中显示「处理中…」并禁用；动作返回失败文案时按钮退出处理中并在卡片内就地显示原因（`.sa-node-error`，`role="alert"`），可再次点击重试；复位依赖 `task.updatedAt` 与 `nextAction.kind`，不能只等状态刷新。
- 阶段节点与真实记录分离：阶段节点只表达该阶段概览——`agentId`/`agentName` 取主执行 Assignment（该阶段最近一次角色缺省或 `execute` 的 Assignment），`activeRoleLabel` 取该阶段最近一次 Assignment 的角色，`attempts[]` 列出该阶段全部 Assignment（执行/审核/测试/交付，含 `roleLabel`、Agent、Session、状态、第 N 次）；最近一次不是执行时卡面另起一行显示「当前：审核 · 代码审核员」，多次记录显示「记录：执行 开发者 · 审核 代码审核员」，执行、审核与返工都能分别定位到 Assignment 和 Session。主控节点状态取主控会话真实状态（`RUNNING`/`IDLE`），不复制 Ticket 状态；图节点数不代表 Worker 数。
- 悬停/聚焦点亮「自身 + 父 + 子」整条链路（`neighborhoodOf`，`fleet-in-chain`），其余降透明；点节点=`onFocus(nodeId)`，再次点击同节点或 `Escape` 清除；`tabindex=0`、`role=button`、`aria-pressed`、Enter/Space 可操作、`:focus-visible` 给出焦点样式；窄容器折成整齐行、`aria-label="Agent 协作关系图"`。
- Agent 团队：成员卡网格（`auto-fill minmax(132px,1fr)`），卡上角色、阶段、状态、重试/导入徽标；选中成员在其下方就地展开 `AgentInspector`（角色/状态/阶段/第 N 次、消息·工具·耗时、负责的计划步骤、最近消息≤6、最终回报、配置与初始提示词占位为「—」、只读「打开会话」「任务详情」），不另开抽屉、不放任何写状态按钮。
- 协作任务：卡模型 `{id,subject,description,status,owner,blockedBy,writeScopes,warnings,ready}` 由 Ticket 与 `plan[]` 派生（`ticketId`/`plan[].id`、`title`/`plan[].title`、`goal`/`instruction`、`plan[].status`→`PLAN_STATUS_LABEL`→全部/进行中/待处理/已完成、`dependsOn` 合 `blockedBy`）；按 owner 分组（未认领置底）、状态筛选带计数、搜索；聚焦时对 `blockedBy` 做 BFS 点亮整条依赖链；点卡就地展开原文/渲染切换、归属跳转与最终回报；每组最多 10 条「更多」。选中阶段节点时按阶段（`plan[].stage`）收窄，显示该阶段的计划项与执行人，不再拿 `stage-development` 去比 `ownerId=agent-developer`。
- 通讯记录：合并 `events`/`messages`/`reports`/`reviews`/`approvals` 与分派/导入边，按时间倒序成单流；类型筛选（全部/消息/汇报/委派）带计数 + 文本搜索；行展开看全文、序号与时间、参与者卡（只读「打开会话」）；≥60 行截断并提示已隐藏条数。每行带结构化归属 `refs: {assignmentIds, sessionIds, agentIds, stage}`（消息取 `assignmentId`、汇报取 `assignmentId+sessionId`、审核取 `assignmentId+sessionId+reviewerAgentId+stage`、审批取 `assignmentId+sessionId`、委派边取目标阶段）；聚焦只按 `refs` 匹配，**不得用「正文包含节点 ID」判断关联**。
- 共享选中态：`selectedNodeId` 放在 `SuperagentBoard` 的 `useState`（不建 Context/Provider/总线，也不新增 store 字段），同一份值传给摘要条 pill、协作图高亮、团队收窄、任务分组收窄、通讯记录行收窄。
- 聚焦统一经 `packages/dev-workbench/src/superagent/client/fleet/focus.ts` 换算成显式模型 `{nodeId, baseNodeId, ticketId, ticketLevel, stage, assignmentIds, agentIds, sessionIds}`（`buildFleetFocus()`）后再分发给各面板，面板只调 `focusMatchesWorkItem()` / `focusMatchesEvent()`：主控节点=Ticket 级（全部工作项与记录）；阶段节点=阶段级（该阶段全部 Assignment，含执行、审核、返工，及其 Agent / Session）；重试记录挂在原节点的 `retryLabels` 上，不生成派生卡；传入 `xxx#retry` 旧焦点时仍归到基准节点，不产生第二个身份；协作任务卡的「归属：<agent>」按 Agent 身份匹配。换算不出归属时返回 `undefined`＝不筛选，不允许悄悄清空列表。切换任务或切换项目后清空 `selectedNodeId`，面板抬头显示「聚焦：<阶段/成员> · 清除聚焦」。

### 11.6 空态与首屏
- 无任务时中栏空态说明「说清目标 → 主控建单」并给「打开主控会话」按钮，不留白板。首屏不滚动即可看到任务标题、一行状态句与阶段轨道，以及协作区（画布 + 动作条）与下一步主按钮；上下文条与最近发生排在协作区之后，首屏不得被展开的证据正文占满。

### 11.7 Ticket 详情
Tab：概览 / 执行 / 证据 / 权限 / 事件。

- 概览：目标、AC 与证据、计划步骤（当前阶段，标角色/状态/当前步骤）、阶段进度、gate/decision、阻塞原因、上下文。执行：Assignment/Session 时间线（全部 Session，标 `stepId` 与角色）、打开原生会话、重试/暂停/取消。证据：Report、审核记录（结果/轮次/commit/findings 分级）、交付物（资产引用）、Workbench 运行链接（`archiveComplete/effectivePass` 醒目）。权限：Policy/Mandate/Approval 列表与批准拒绝。事件：完整事件流倒序。
- 头部动作只保留当前状态唯一主操作（`READY` 按 `nextAction.kind` 开始或启动独立审核、`REVIEW` 查看阶段验收或最终验收、`PAUSED` 恢复、`ASSIGNED`/`IN_PROGRESS` 暂停），文案统一由 `ctaLabelForKind()` 生成，不得把阶段验收写成最终验收；取消与终止只在概览底部危险区；请求未返回时按钮禁用并显示「启动中…」「恢复中…」「暂停中…」；取消必须二次确认（「取消任务」→「确认取消任务」，可用「保留任务」退出），请求期间禁用。
- 验收决策四态：通过 / 需要人工复核 / 不完整退回 / 不通过；后两者必须填备注，备注为空时按钮禁用并说明原因。点下必须真的提交：请求期间按钮禁用并显示「验收中…」，host 拒绝（如「本阶段还有未完成的计划步骤」）在决策区内就地显示错误条，不得点了没反应。所有状态、按钮、错误用中文；空态说明当前情况与下一步。

### 11.8 只读任务服务（superagent.project）

工作台「项目 · 工作任务」不维护任务台账，只读展示本项目已有 Ticket，客户端注册只读服务：

```text
list(projectId) -> { ticketId, title, status, stage, updatedAt, blockedReason?, waitingOn?, open }[]
open(projectId, ticketId) -> void
```

- `list` 只读该项目未归档 Ticket，按 `updatedAt` 倒序全部返回（调用方截断展示）；字段取自 Ticket 快照，不二次聚合、不改写状态词（文案仍由 `labels.ts` 提供）。
- `open` 表示「等你处理」：`REVIEW`、`BLOCKED`、已建单但未派发且未排队的 `READY`；`READY` 已写 `queuedAt` 属等槽位，不算；`ASSIGNED`/`IN_PROGRESS`/`PAUSED` 属执行中；`COMPLETED`/`FAILED`/`CANCELLED` 不算。`waitingOn` 直接透传 Ticket 派生值。
- `open(projectId, ticketId)` 复用既有入口：打开该项目主控会话、把该 Ticket 设为选中、打开右侧「工作流」tab；不新建会话、不派发任务。服务只读，不提供建单/submit/验收/改状态，调用方不得当成第二套任务状态机。
- 失败语义：主控会话不可用或 Ticket 读取失败时 `list` 抛出，调用方 catch 并在页面降级为一行说明，不得静默返回空数组；客户端服务暂未注册时按「模块未就绪」降级。

## 12. 构建与安装

- `code/` 内只有一个包 `packages/dev-workbench`，一套 `tsconfig.host.json` / `tsconfig.client.json`；`.typert-protocol` 共用，SuperAgent 源码是该包内的 `src/superagent/` 业务模块；`scripts/build.mjs`、`tools/pack-plugin.mjs`、`tools/check-client.mjs`、`tools/check-package.mjs`、`vitest.config.ts` 均为单 target 单链，不再循环处理两个包；同一条 `cordis.patch.yml` 同时承载插件配置和全部 preset。
- `check-package.mjs` 只有一套规则：单包校验 7 个 agent preset（4 个 Workbench + 3 个 SuperAgent）及 1 个插件配置条目、11 skills、runtime 齐全，并校验合入后的 `lib/host.js`、`lib/client.js`、`lib/typert.remote-client.js`、`cordis.patch.yml` 与 exports 完整。
- 只产出一个 `dsh-dev-workbench.tgz`；test Profile 只安装这一个包，无安装/升级顺序；升级时安装前移除旧 `dsh-workbench-superagent` 包，避免旧面板/旧账本残留。
- 不安装 desktop。

## 13. 失败与降级

| 场景 | 行为 |
|---|---|
| 内部 `workbench` 端口缺失 | 单插件内不会发生：TestWorkbench 先注册并 `provide`，SuperAgent `registry.require` 为 fail-fast；若启动顺序被破坏则直接抛错，不静默降级 |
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

阶段内的执行、审核、测试、交付由 plan 步骤表达，**不新增阶段**，避免与既有六阶段状态机形成两套真相。阶段到工作台域的归属（`analysis`/`requirements`→需求、`design`→方案、`development`/`delivery`→交付、`testing`→测试）以 `workbench.md` 的「阶段与域归属」为唯一出处，本文不复述；新增或改名阶段必须同批更新那处映射。

- 建单未提供 plan 时，按 `defaultPlan(stages, policy)` 生成：每个阶段一个执行步骤，`requirements/design/analysis` 用 `role='execute'`、`testing` 用 `role='test'`、`delivery` 用 `role='deliver'`（测试失败因此走返工而不是普通重试）；`requirements` 额外追加 `step-requirements-review`、`development` 额外追加 `step-development-review`，均为 `role='review'`，`dependsOn` 指向同阶段执行步骤；`delivery` 追加 `step-delivery-review`（`role='review'`、`reviewTarget='integration'`）。步骤可用可选字段 `reviewTarget` 显式指定审核对象，缺省按阶段推导（需求→`requirement`，其余→`code`），旧计划没有该字段时行为不变。
- 步骤状态 `PENDING|RUNNING|PASSED|FAILED|SKIPPED|CANCELLED`；`dependsOn` 只用于展示与派发顺序，不能替代 Eval 门禁。派发取当前阶段第一个非 `PASSED/SKIPPED` 的步骤（`activeStepId` 优先），Assignment 写入 `stepId/role`，该步骤置 `RUNNING`。
- 阶段验收要求本阶段已跟踪步骤全部 `PASSED/SKIPPED`，否则 Ticket 不前进。
- 审核步骤的会话权限强制 `read-only`，Agent 由 `pickAgentForStep` 固定为对应审核 Agent，忽略步骤里手写的 `agentId`。
- 需求审核固定为 `agent-requirement-reviewer` / `requirement-reviewer`，代码审核固定为 `agent-code-reviewer` / `code-reviewer`；Reviewer 身份、Preset、只读权限、Assignment、Step、Session 与 Ticket 当前阶段在提交审核时全部校验。客户端必须按 Host 实际上报成员的 `agentId + preset + enabled + assignable` 显示“已绑定 / 未绑定”，不能只渲染静态固定 ID；`automatic` 下固定 Reviewer 不可用时，客户端阻止保存，并在摘要与审核分组显示不可生效原因。

### 16.2 审核门禁

- Eval 在当前阶段存在审核步骤、或本次汇报来自审核 Assignment 时启用 `requirement-review`、`code-review`、`code-review-commit`、`integration-review`、`integration-coverage`、`integration-commit` 检查；普通执行步骤不受影响（兼容存量 Ticket）。
- 缺审核、审核未通过、审核 stale 一律 `INCOMPLETE`，不能 PASS。
- PASS 条件：需求审核 `result=PASS` 且 `artifactId` 等于本阶段交付的需求资产；代码审核 `result=PASS`、无 `BLOCKER/CRITICAL/MAJOR` findings、`commit` 等于仓库 HEAD；交付汇总审核 `result=PASS`、无阻断 findings、`commit` 等于仓库 HEAD，且 `coverage` 把本 Ticket 每条 `acId` 都标成 `covered`。
- 审核对象必须来自本 Ticket：`submitReview` 在 `targetKind="requirement"` 时校验 `artifactId` 命中本 Ticket `deliverables` 里 `assetKind="requirement"` 的 `assetId`，对不上直接拒绝写入，避免审核 Agent 拿别的需求或凭空 ID 换一个 PASS。
- 审核汇报可以不附验收证据（审核不是成果交付），但审核记录必须存在并绑定目标版本；审核记录只由审核 Agent 通过 `dsh_superagent_review` 写入，执行 Agent 不能调用该工具，也没有改判入口。
- 独立审核节点永久保留，不能删除、关闭或跳过。`automatic` 在执行完成后自动派发固定 Reviewer；`manual` 停在审核节点，等待 `startReview()`。人工启动只派发 Reviewer，不代表审核通过，也不替代最终验收。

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

- 阻断问题指纹：同一阶段连续两轮 `NEEDS_FIX` 的 `BLOCKER/CRITICAL/MAJOR` findings 按 `severity|category|file|line|problem` 归一化后排序拼接，两轮完全相同即判返工没有改动被审内容，直接 `BLOCK`，不等 `maxReviewRetries` 用尽。`autoAction` 保留原语义，供 `decideNext` 之外的旧调用与测试使用；`manual` / `confirm` 永不自动派发，`confirm` 只在用户验收通过后前进。

### 16.4 项目策略

config key `project-policy:<projectId>`，默认值：

```text
autonomy=confirm
requirementReviewMode=automatic  codeReviewMode=automatic  autoTesting=true  autoRetry=true  autoCommit=true
autoPush=false  autoMerge=false
requireRequirementConfirmation=true  requireFinalAcceptance=true
maxAttempts=3  maxReviewRetries=2  maxTestRetries=2  timeoutMinutes=120
```

- `setProjectPolicy` 校验整数 1–20，`timeoutMinutes` 校验 1–1440；保存使用 `expectedRevision` CAS，成功回传新 revision，冲突不覆盖；同步未结束 Ticket 的 `autonomy/maxAttempts`，切到 `auto` 时立即评估 `REVIEW` 并排空队列。
- 旧 key `project:<id>:autonomy` 仍作为回退读取，升级不丢已有项目设置。
- `autoCommit=true` 只表示允许自动提交任务分支；推送、合并仍走审批，不因策略放宽。
- 策略是决策的最后一道闸（`policyGate`）：`requireFinalAcceptance=true` 时最后阶段通过后停在 `REVIEW` 等人工；`requireRequirementConfirmation=true` 时需求阶段通过后不自动进入下一阶段；`autoTesting=false` 时不自动启动测试阶段。`requirementReviewMode` / `codeReviewMode` 只决定对应审核的派发时机（`codeReviewMode` 同时控制交付阶段 `integration` 汇总审核），创建、启动、计划替换、队列派发与自动推进始终保留需求、代码与交付汇总审核节点并统一经 `reviewDispatchGate`。
- `automatic` 审核触发前移到 autonomy / `policyGate` 之前，避免 `confirm` 模式提前返回而不派发审核。
- 派发审核前必须先把 `Ticket.activeStepId` 切到对应审核步骤并清空活动 Assignment 与排队标记；不能沿用上一个执行步骤创建 Assignment。
- 旧配置 `autoRequirementReview` / `autoCodeReview` 只在读取时迁移：`true → automatic`、`false → manual`；新策略保存拒绝旧字段，避免新旧开关同时存在却无法判断谁生效。
- `autoCommit=false` 时 Worker 的 Git 提交被拒绝并把 Ticket 置为 `BLOCKED`，等待人工提交或重新开启策略；`autoPush/autoMerge` 打开也不绕过审批与正式测试门禁。
- Worker 槽位满时审核同时写 `queuedAt` 与 `reviewDispatchRequestedAt`；槽位释放后按 `queuedAt` 排序，以 `reviewDispatchRequestedAt` 判定审核意图并补派，不降级成普通执行。
- Assignment 首次派发与同 Assignment 重试写入 `deadlineAt`；到期结束 Assignment/Session、将 Ticket 标为 `BLOCKED`、记录 `assignment.timed-out`、释放槽并补队列；重启恢复先处理超时。超时收口是「状态写成功才补队列」：Assignment/Session/Ticket 任一状态写失败会追加 `ticket.timeout-cleanup-failed` 事件并跳过本轮 `drainWorkerQueue()`，避免 Ticket 未收口就给同项目排队项派发并发 Worker；`assignment.timed-out` 的时长按该 Assignment 的 `deadlineAt`/`startedAt` 推算，不读当前策略（策略可能已被改）；`runtime.cancel` 失败只追加 `ticket.timeout-cancel-failed` 事件，不推翻已收口的终态，也不跳过必要补队列。
- 被策略拦下只追加 `ticket.auto-gated` 事件说明原因，Ticket 状态与当前步骤保持不变，人工处理后可继续。
- 自动或队列审核派发失败时，Ticket 转 `BLOCKED`，清空 `activeAssignmentId` / `activeStepId` / `queuedAt` / `reviewDispatchRequestedAt`，写 `review.dispatch-failed`；`maybeAutoAdvance()` 外层失败另写 `ticket.auto-advance-failed`，不留下看似可重试的活动审核状态。
- 取消 Ticket 时结束活动 Assignment，清空 `activeAssignmentId` / `activeStepId` / `queuedAt` / `reviewDispatchRequestedAt`，当前阶段未完成的 stage / plan 步骤置 `CANCELLED`，已通过或跳过步骤保留。

### 16.5 兼容与迁移
- Storage domain 保持 `version: 1`：只新增表与 optional 字段，不升版本。`ctx.storageDomain` 打开单元时严格比较已存版本号、不识别 `compatibleVersions`，升版本会让既有项目 `version-mismatch` 打不开。
- 旧 Ticket 的计划步骤缺 `role` / `status` 时按 `execute` / `PENDING` 解释；旧 Eval 记录保留，新门禁只对升级后的汇报生效。
- 审核记录写入后不可被同一 Session 覆盖结论；新 Commit 必须产生新的审核记录。审核 Agent 不得调用 `dsh_superagent_git` 的 `commit/push/merge/rebase/branch/pr/pr-merge`，不得写业务资产；只可只读查询 `pr-status`。
- 不修改已 `active` 的需求正文；不自动 commit / push。

### 16.6 不变量

- 执行方不能审自己：审核 Agent 与执行 Agent 必须是不同 agentId、不同 preset，且审核会话只读。
- 测试结论只认真实产物（`run:` locator + `archiveComplete/effectivePass`，或可解析的开发侧 pytest/junit 证据 + `exit=0`），模型自述不算通过。
- 审核记录绑定 commit 或资产版本；代码变更后旧审核失效，必须重新审核。
- 人工启动审核只创建或恢复 Reviewer 派发，不写审核结论、不改变验收决定；审核结论仍只能由固定 Reviewer 通过 `dsh_superagent_review` 提交。
- 决策与派发只由 Host 执行；Agent 只能通过工具写记录，不能直接改 Ticket 状态或 Eval。
