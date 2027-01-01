---
title: SuperAgent 智能任务编排规格
type: module-spec
created: 2026-11-03
updated: 2026-11-25
status: active
---

# SuperAgent 智能任务编排

> 本文是 DSH Workbench 单插件内 SuperAgent 业务模块的行为与边界规格。项目、需求、方案、测试和证据的权威来源仍是[开发工作台](workbench.md)；两者关系以本文第 2 节和 `workbench.md` 的「独立 SuperAgent 编排边界」为准。看板与驾驶舱的协作可视化客户端投影另见[协作可视化工程规格](collab-visualization.md)。实现状态以[实施进度](../implementation-progress.md)中的证据为准，不能从规格文本推断功能已验收。

## 1. 定位

SuperAgent 是 DSH Workbench 单插件内的主控编排业务模块，提供任务编排与执行机制，不是普通专业 Agent，也不替代主控 Agent：

- 主控 Agent 理解用户目标、判断是否建单、制定计划、选择 Agent、跟踪与汇总。Ticket 管理「要完成的工作」，Assignment 管理「一次分配」，Session 管理「一次 Agent 执行」，Eval 管理「结果是否被接受」，Policy/Mandate 管理「允许做什么」。
- Ticket 生命周期独立于 DSH Session；Session 结束不代表 Ticket 完成；重试在同一 Ticket 下追加 Assignment/Session。

SuperAgent 当前采用串行阶段与关键决策人工门禁。Host 配置 `maxConcurrentWorkers` 控制全局 Worker 槽位，默认值为 1；槽位繁忙时 READY Ticket 排队。执行超时默认 120 分钟；Ticket 最大尝试次数及审核/测试返工次数由项目策略控制。系统支持多张 Ticket 并存、Capability Catalog、执行隔离、Run Center 与只读迁移演练；不提供动态 Agent 生成、定时/外部事件触发或自动部署。

## 2. 与开发工作台的组织关系
### 2.1 一个插件包，多个内部业务模块
- 产品上智能任务编排是开发工作台的一个模块；工程上不再发布独立 `dsh-workbench-superagent` 插件，源码迁入 `code/packages/dev-workbench/src/superagent/`，与 TestWorkbench 同属唯一发布包 `dsh-dev-workbench`（一个 tgz、一个产品入口、一份 `cordis.patch.yml`），单独启停不再存在。
- 两者共享 TypeScript 工程、Remote namespace 注册与同一套构建/打包脚本；各自保留独立 storage domain 与页面组件。模块间通过 shared ports 与 InternalRegistry 注入协作，唯一 host `apply` 中 TestWorkbench 先注册、SuperAgent 后注册，SuperAgent 用 `registry.require('workbench')` 取内部只读接口，不再以 `ctx.get('testWorkbench')` 探测。Context Center 与 Quality 目前只有目录与 ports 类型占位，未提供可用的业务服务或页面入口。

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
- **主控会话按作用域一个**：项目主控由 `sa-orchestrator-<projectHash>` 确定性生成；Work 主控由 `sa-work-<workId>` 生成，工作区根取主项目根，无项目时取工作台工作区根；重复打开复用同一会话。主控定位为「任务总控」——项目或 Work 的唯一对话入口与调度台，理解目标、判断是否建单、拆分任务、跟踪汇总；只读、不占 Worker 槽（§9 `agent-orchestrator` 不可分配，只协调）。
- Work 主控的读取与绑定由 `workControlContext` / `bindWorkControl` 与内部 `WorkControlPort` 承担；Work 持久保存 `mainControl`（会话、工作区根、项目锚点、时间与主体），绑定不是 Work 状态变更，也不写 Work 状态历史。启动前由 owner 通过 recordWorkKickoff 在 Host 留下请求号并核对 Work、会话、工作区和项目范围。首次预留才允许发送，已受理或结果未知均不再派发，明确拒绝后可另发新请求。
- 从 Work 主控创建 Ticket 时按调用方会话自动写入 `{kind:'work'}` 链接；有项目关联时 Ticket 项目必须是关联项目之一，无项目 Work 不自动补关联，建单前必须显式选择项目。
- **并发单位是 Ticket**，不是会话也不是 Agent 层级：同一项目可并列多张 Ticket，各有独立 Assignment / Session / Guard / Mandate；`parentTicketId` 与 `dependsOn` 表达拆分与依赖。用户从主控进入是把目标拆成多张 Ticket 交给各自 Worker，而不是派生下级主控。创建 Ticket 时可声明已存在的同项目前置 Ticket；依赖不可重复，与 `plan[].dependsOn` 分开。所有前置 Ticket 进入 `COMPLETED` 后才允许启动或重试；被拒绝的启动不占 Worker 槽，需在前置完成后重新启动。取消、失败、仅进入审核而未完成均不满足依赖。
- 全局 Worker 槽由 Host 的 `maxConcurrentWorkers` 配置（默认值 1），`activeWorkers()` 跨所有 Ticket 统计实际执行；槽位容量由同一全局占用明细计算，未确认停止的历史执行仍计入占用，普通项目写租约只阻塞对应项目。READY Ticket 在槽位繁忙或目标项目有未释放写租约时记录 `queuedAt`。出队在可派发项中按时间顺序；租约仍占用时保留该任务原队列时间，其他项目可继续，不提前创建 Assignment 或共享写入。项目策略页展示真实 Worker 使用量和队列；全局槽位上限不自动提高，不提供项目级配额或分布式调度。同一项目仅允许经版本台账确认、固定 GitHub 仓库与任务分支、独立 worktree 且无未知停止或集成冲突的不同分支受控并行；未绑定版本、旧租约、非 Git 或测试写入保持项目互斥。同一仓库分支单写入者。Git 项目优先用 Worktree，非 Git 项目用隔离目录，测试数据与报告按租约隔离；显式申请的端口在同一 Host 内跨项目互斥，未确认停止的租约仍占用端口。写入/测试任务的项目根必须是可访问目录，否则拒绝派发。共享只读会话不写入项目。Windows 下 Git Worktree 的 add/remove 固定带 `-c core.longpaths=true`，避免深项目路径与隔离根拼接后超过 MAX_PATH；新建 Git 仓库无首次提交时，写/测试隔离预检明确提示先核对骨架并创建本地初始提交再重试（Host 不自动提交）；Worktree 创建或清理失败时不回退到共享写。
- 版本 Ticket 的 Git 仓库由维护人登记的 `repository` 与当前项目 Host 解析的 `source.repo` 精确匹配确认，禁止从资产目录的父 Git 仓库兜底。Ticket 保持可跨设备的仓库/集成分支/最终目标/负责人/初始提交，不持久冻结某台机器的源码路径；派发、重试、交接、Git 和 PR 操作每次重新核验登记源码根。执行租约区分 `projectRoot`（资产、报告、控制与端口作用域）与 `repoRoot`（创建、验证和回收真实 Git 工作树）；源码和资产可分离，任何版本种子或路径不可核实时禁止退回共享执行。详情按 Host 合并回执显示已合入版本；本地同步的版本分支包含该合并提交时展示确切候选 SHA 和待版本验收。仅同项目、同仓库、同版本目标的验收记录及 Git 祖先链（任务合并 → 验收提交 → 记录基线 → 已同步最终目标）均可核实时显示已合入最终目标，不推断部署。正式 Run 源码证据必须核验真实执行代码，不能将原始 checkout 的提交冒充隔离候选。
## 3. 术语与数据对象

| 对象 | 职责 | 关键关系 |
|---|---|---|
| Source | 任务来源，包括对话、工作台模块与 API | 一个 Source 可产生多个 Trigger |
| Trigger | 当前触发入口 | 人工提交并启动 Ticket；不支持定时、Webhook 或外部事件触发；一个 Trigger 产生一个 Thread/Ticket |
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
plan[]              {id,title,stage,agentId,instruction,role?,status?,dependsOn[]?,engineeringMode?}
policyId            创建时快照
autonomy            manual|confirm|auto（默认取项目策略）
priority            P0|P1|P2
mode                async（当前固定）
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
| `test-design` | 分析→设计功能用例（测试阶段） | 基于已确认需求和产品文档设计可评审用例、风险与覆盖缺口；只读核对证据，不启动正式测试 |
| `test-run` | 分析→测试执行 | 执行正式测试、归因并给质量结论，不改需求与代码 |
| `automation` | 分析→开发→测试 | 自动化测试开发：按现有框架写脚本并本地验证 |
| `feature` | 分析→需求→方案→开发→测试→交付 | 完整功能研发，与默认六阶段一致 |
| 其他 | 全流程 | 未知类型按默认六阶段处理 |

工作入口传入 `kind` 与默认阶段。主控草稿的 `workflowRoute` 标注小修（bug/defect）、功能（feature）、全流程（requirement/未知）或专用任务，给出原因及实际建单阶段；明确给出 `stages` 时标记自定义，缺分析时前置。小修复用既有需求和方案，不降低上下文、审核或权限门禁。

调研类任务只走分析阶段是硬约束：需求阶段默认附带 `step-requirements-review`（16.1），其审核对象是「本次交付的需求 artifactId」。若让只读调研进入需求阶段，执行方无法产出需求资产，审核必然判 `NEEDS_FIX`，返工计数耗尽后只能 `BLOCK`（SA-20261104-008 真实运行即为此路径）。

### 3.2 上下文续接与工作流投影

**ImportedStage**：需求来源导入 `analysis/requirements`，方案来源再导入 `design`；导入项标记阶段 `PASSED`，图上渲染为灰色「历史导入」节点，不伪造 Session。仅阶段完全由历史导入满足（PASSED 且无真实执行分派）时显示历史导入。明确重新排程修订或实际启动执行后，阶段卡以真实阶段状态及最新执行汇报为准，历史快照仍在上下文中保留。重试或审核多次汇报同一稳定资产 ID 时，卡片只显示新的产物记录，需求显示记录所绑定的确切版本 ID；原失败与历史产物留在完整记录，不以导入基线冒充当前交付。 总览及执行轨道复用实际节点的历史导入状态，不将导入阶段显示成新执行完成；已就绪阶段显示待执行。Host 流程名称和下一步说明使用同一任务类型词表（未知旧类型使用通用任务流程），不将完整功能研发、重构、测试等误标为分析流程。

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
unresolved[]        string（仅阻塞交付的问题；非阻塞残余风险用 residualRisks?: [{id,statement,impact,mitigation?,severity?:low|medium|high}] + residualRiskDeclared? 区分明确无风险与存量未声明）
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
reviewIds?          本次评估采信的审核记录；可选 executorModelId / reviewerModelId 由 Host 采信
createdAt
```
**Review**

独立审核 Agent 的结论，与执行 Agent 的 Report 分离；执行方不能自审自过。

```text
reviewId, ticketId, assignmentId, sessionId
stage
reviewerAgentId     审核 Agent ID；可选 modelId 由 Host 单方采信（provider/model，不信任 Agent 自报）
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

- `PASS` 不得包含 `BLOCKER/CRITICAL/MAJOR`；需求审核须绑定 `artifactId`。代码审核及汇总审核绑定当前 HEAD，HEAD 改变后原 Review 记为 stale。汇总审核须由 delivery 阶段显式的 `reviewTarget="integration"` 步骤提交，覆盖本 Ticket 全部 AC；任何 AC 非 `covered` 时拒绝 PASS。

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

`READY` 同时承担「等人启动」与「等待执行槽位（内部称 Worker 槽）」两种含义，用可选字段 `queuedAt` 区分：存在 `queuedAt` 表示已进入等待队列，按 `queuedAt` 升序出队；出队、派发成功或取消时清除。前端展示的等待对象（`waitingOn`）是派生值，不新增状态、不落库。

**取消语义**：`cancelTicket` 先落终态——Assignment `ENDED`/`CANCELLED`、Ticket `CANCELLED`、写入 `ticket.cancelled` 事件、清空 `queuedAt` 与 `activeAssignmentId`——然后立即返回；执行会话的写入授权同步撤销，Runtime 停止请求异步发出，调用方与队列都不等待。停止确认前隔离保持 `leased` 并写 `stop.state='stop-pending'`；确认后才释放隔离，超时、失败或 Runtime 无法观察则转 `quarantined` 并保留隔离，Ticket 详情显示待清理项（Ticket 已 `CANCELLED` 时保持终态）。前端在等待期间必须显示「取消中…」并禁用重复点击，取消前需二次确认；不允许因为会话挂住让按钮看起来没有响应。

### 4.2 Assignment / Session / Stage

```text
Assignment: PENDING → DISPATCHING → RUNNING → ENDED
endReason: COMPLETED|FAILED|INTERRUPTED|CANCELLED|TIMEOUT

Session: STARTING → RUNNING → SUCCEEDED|FAILED|INTERRUPTED|CANCELLED|TIMED_OUT

Stage: PENDING → READY → RUNNING → REVIEW → PASSED
                          └────→ FAILED（可重试）
```

### 4.3 决策表

页面在 REVIEW 用 decideTicketV2 提交决定。Host 只接受 owner，核对项目根、修订、策略和证据摘要，写入时再次校验。同请求同意图回读原回执并补齐唯一事件，冲突须重新核对。旧 decideTicket 与 decideApproval 远程写入口停用。一次 Assignment 覆盖整阶段时，汇报通过 Eval 后同阶段仍为 `PENDING` 的执行步骤一并记为完成（事件 `ticket.steps-attributed`），审核步骤不参与归集，验收因此不会被从未派发的执行步骤挡住：

| 决策 | stage | Ticket |
|---|---|---|
| PASS | PASSED | 全部完成 → COMPLETED，否则下一阶段 READY，不自动完成 Work |
| NEEDS_REVIEW | 不变 | REVIEW |
| FAIL | 不变 | BLOCKED，须提供理由 |
| INCOMPLETE | 不变 | BLOCKED，须提供理由 |

通过前须核对当前分派的 Eval、独审、审批和本阶段必需证据；终验进入 `COMPLETED` 前，凡跨阶段存在未表态残余风险（按阶段+步骤取最新有效且明确声明风险的 `ready` 汇报，新汇报未声明时不清除已知风险，仅 `PASS` 回执中的 `accept` 结算），即使关闭 `requireFinalAcceptance` 也须停在 `REVIEW`，由 owner 通过 `decideTicketV2` 提交 `riskDecisions[]`（`accept`/`reject`/`escalate-unresolved`，纳入 `contextHash`、`decisionIntentHash` 与回执，并幂等落库 `ticket.residual-risk-decided` 事件）；仅全部 `accept` 允许 `PASS`，存在 `reject`/`escalate-unresolved` 可直接退回 `BLOCKED` 并写入阻塞原因。退回不重派。工具审批由 owner 按申请原子决定，Git 限单次。写入中断时原请求只补授权和审计，不重复派发或恢复已消费的授权。

### 4.4 重试

- 入口仅 `BLOCKED` / `REVIEW`。
- `new-session`：同一 Assignment，追加 Session，`attempt+1`。 重派同步当前步骤及阶段为 RUNNING，失败回写 FAILED；历史步骤与证据不修改。
- `reassign`：新建 Assignment，可换 Agent。
- `resume`：仅人工接管后使用。
- 同一 Ticket 的旧 Session 永久保留，详情页全部可见。
- `maxAttempts` 默认 3，按当前步骤（旧任务按阶段）独立计数，含首次执行与历史 Session；派工 `attempt` 保持全局序号。达到后保持 `BLOCKED`，提示拆分新 Ticket，不自动创建。
- 槽位已满时，重试把 Ticket 置回 `READY` 并写 `queuedAt` 排队，不丢重试意图；出队后以新 Assignment 执行。排队期间仍可 `pause` / `cancel`。重试前必须先经统一停止协议确认旧执行已停止、旧隔离已确认释放；停止超时、无法观察或释放失败时不创建新 Session、不覆盖所有权，Ticket 转 `BLOCKED` 并记录 `RETRY_STOP_UNCONFIRMED`。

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
- 建单按 projectId 与 requestId 隔离幂等键，记录请求指纹并串行提交；同一项目同键不同请求拒绝，历史全局键只允许同项目重放。`report`、`decide`、`approve` 带 `requestId`，键包含 Ticket ID；重复请求不应产生第二条 Report/决策/授权。建单与汇报各写入点的崩溃恢复继续以持久回执核验。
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

domain 版本当前保持 1：兼容扩展限于新增表及可选字段；旧记录无需整体重写。`migrationCheck(projectId)` 只读当前项目账本，生成确定性源/目标快照、dry-run 差异摘要和影子读对账，不执行迁移、不切换真相源。真实字段迁移须另行批准并给出备份/恢复方案。新增或删除字段前必须先提供兼容迁移方案并同步更新本节。

## 6. 流程

### 6.1 打开主控 / 建单

1. 用户在「智能任务」显式选择 Workbench 项目。
2. `ensureOrchestrator(projectId, sessionId)`：
   - 客户端先 `workspaces.create({path:projectRoot})`，用确定性 ID `sa-orchestrator-<projectHash>` 调 `sessions.create({workspaceId, agentPreset:'workbench-orchestrator', sessionId})`，使会话进入项目 Workspace 列表。
   - host 解析该 Session；不存在时兜底 `sessionController.create({sessionId, workspaceId, agentPreset})`。
   - 无论新建或复用，host 重新执行 `permissionPresets.set(agent.session,'read-only')`、`rename('开发工作台主控 Agent')`、注入系统提示与主控工具，保证客户端创建的会话同样受宿主约束。
   - 客户端随后 `sessions.refresh()`，先 `uiWorkspace.openWorkspace(workspaceId)` 选中项目工作区，再 `uiWorkspace.openSession(sessionId)`；重复打开不创建第二个会话。
3. 用户在主控会话描述目标。
4. 主控判断：简单问答直接回答、不建 Ticket；识别为可执行需求先提问澄清（一次只问 1 个问题，并给 2–4 个可点选项，推荐项排第一，不要提需要用户打字作答的开放问题），答完把需求草稿全文输出到对话正文，用户明确回复通过后才写入 draft 需求资产并运行机检；对话里不显示任务卡。要建单走 `dsh_superagent_submit`，用户明确说「直接建单 / 马上执行」时可直接调用。
5. `draft` 入参：`title, goal, projectId, kind, stages[], acceptance[], agentId?, priority?, autonomy?, origin?`。工具只返回 `{draft:true,...}`，不写库、不建 Ticket。
6. `draft` 只返回结构化草稿文本：客户端不再注册 `conversation.input.dock`（`superagent-draft`）与 `tool.call.toolview` 的任务卡，对话里不出现可编辑卡片或「已交给 Agent」状态条；草稿由主控写进回复正文，确认与落库由需求写作流程承担（见 11.2）。
7. `submit` 入参：`goal, projectId, kind, stages[], acceptance[], plan[], agentId?, autonomy, sourceKind, requestId, parentTicketId?, dependsOn[], origin?`。`origin` 表示续接已有需求/方案/反馈/文档：host 自动生成 `importedStages`、把导入阶段标 PASSED 并从下一阶段开始。
8. host 校验项目、阶段、AC、Agent、策略、依赖；创建 Ticket `CREATED`，有计划则 `READY`，需澄清则 `PLANNING` 并回问。建单不自动派发，UI 或主控显式 `startTicket` 后才派发。
9. 页面级交接走可选客户端服务 `superagent.handoff`：`consult` 由专业 preset 直接开会话；`task` 打开对应项目主控并通过 `sendToOrchestrator(...,{openBoard:false,openConversation:true})` 发送结构化任务说明，主控只生成一张 draft 卡、不直接 submit；服务缺失时调用方回退 consult。

### 6.2 派发

1. 校验：`READY`、依赖已完成、无 active Assignment、项目存在、Policy 快照有效；按能力匹配选 Agent，创建 Assignment `PENDING`。
2. 全局 Worker 槽（默认 1）：忙则写 `queuedAt`、保持 `READY` 并记 `ticket.queued` 事件；出队按 `queuedAt` 升序，在状态变化后与每 15s 尝试；排队的续接/新会话重试保留原 Assignment ID 和模式，重新校验状态、前置依赖、审批和停止确认，不能退化成新分派；派发前 `revalidateMandates`，Policy 版本变了就撤销并重走审批。所有派发入口共享同一个全局 `reserve()`，容量检查与 Assignment 落库在临界区内完成；`stop-pending/quarantined` 的 Assignment 继续占位，只有停止确认后才释放；`drainWorkerQueue()` 单飞，避免重复出队。
3. 准备项目 workspace：缓存 `workspaceId`，否则 `workspaceRegistry.create(projectRoot)`。
4. 创建 Session `sa-worker-<ticket>-<assignment>-<attempt>`：`sessionController.create({sessionId, workspaceId, agentPreset})`，`resolveAgent` 后 `permissionPresets.set`，注册 Worker 工具、注入阶段提示、`rename`；随后写 `task.md` / `prompt.md`。
5. 通过 `AgentDelivery` 发送冻结消息：`messageId = MessageId('sa:assignment:' + assignmentId)`，`source = {kind:'dsh-workbench-superagent', form:'assignment', ticketId, assignmentId}`，`sessionPersistence` 去重（重复派发不产生第二条消息）。
6. Ticket `ASSIGNED → IN_PROGRESS`，Assignment `RUNNING`；用户可直接在 Worker 会话发消息接管，记 `agent/inbox/claimed`、状态不变，最终仍需 Report。

**启动期历史会话工作区修复（2026-11-17）**：历史 Worker 会话可能早于「Host 传 workspaceId」的版本创建，启动时只尝试修复未使用隔离目录的历史会话成员关系。有隔离标识或执行根的会话不在启动时重新登记原生工作区，工作台继续按任务保留其记录；修复失败必须收敛，不在每次启动重复尝试。`sessions` 表记录可选字段 `workspaceRepair`（`{at, reason}`，domain 版本不变）：写入后启动修复直接跳过该会话，不再调 `workspaceRegistry.create`/`attachSession`；失败（如项目目录已删除、`realpath` 报 `ENOENT`）时写该标记（`reason` 为不含堆栈的可读原因）并给该 Ticket 记一条 `session.workspace-unavailable` 事件，同一 Session 不重复记录事件与日志。`SessionView` 透出 `workspaceRepair`，任务详情的会话列表在会话号后显示「工作区不可用」并以 `title` 给出原因；不把失效会话伪装成可用，也不因此阻断该 Ticket 的其它操作。修复成功不改写既有字段，不新建 Session、不改 Assignment 状态。 对已确认停止且已释放的独占执行租约，核对工作树不存在、路径及唯一 Worker 成员后，仅通过宿主 workspaceRegistry.delete 清理原生工作区登记；保留 Session 数据与任务证据。宿主能力缺失、成员不符或删除未确认，记为 workspace-cleanup-pending，启动时复查，不删除文件或常驻项目。

### 6.3 Worker 汇报

Worker 不向用户提问：交互工具（含 `ask_user_question`）在 Worker 会话被策略硬拒，缺口写入 `unresolved`，由主控继续协调；完成或阻塞时必须调用 `dsh_superagent_report`：

```text
state, summary, evidence[], deliverables[], artifacts[], unresolved[], residualRisks[]?, humanAction?, requestId
```

`artifacts[]`：`{kind:'requirement'|'proposal'|'run'|'document'|'feedback'|'defect', id, title, moduleId?, path?}`。host 把它持久化为带 `assetKind/assetId/assetModule/assetTitle` 的 Deliverable，并合并进 Ticket links；产物 chip 由此出现在工作流节点上。

- host 用 `execution.agent?.id` 映射 Session/Assignment；拒绝跨 Ticket 汇报。
- 幂等键为 `report-<ticketId>-<requestId>`；重复 requestId 返回已有 Report，不追加第二条。
- Ticket 已不在 `IN_PROGRESS`、Assignment 非 `RUNNING` 或 Session 非 `RUNNING` 时拒绝汇报：写 `report.rejected` 事件并返回错误，不静默忽略；Worker 必须重新读取状态或等待人工恢复。
- `progress`：只记事件，重置 idle 计时；`ready`：进入 Eval；`blocked/failed/dropped`：更新 Ticket/Assignment。
- Report 同时通过原生 inbox 转给主控（`form:'relay'`），正文必须带判定事实，不能只有一句摘要：首行 `[Ticket <id>] <阶段>阶段执行汇报`，随后逐行给出任务状态与 `revision`、`Assignment：<id>（<角色> · 第 N 次）`、`Eval：<gate> · <summary>`、阻塞原因、汇报摘要、产物、未解决项、`需要你处理：<nextAction.label>`（无人工作业时为「暂不需要人工动作」）、`状态版本：revision <n> · <updatedAt>`；deliver meta 带 `assignmentId`，让主控能区分旧汇报与当前状态。主控按此继续协调，Eval 未通过时不得对用户说成已完成。
- 未调用 Report 的执行不会被当作完成；gate 判 `INCOMPLETE`。

### 6.4 Eval

确定性 gate 分基础项与阶段项：存在匹配的 `ready` Report；每条 AC 至少一条证据（审核步骤以审核结论为准）；必需交付物存在且 locator 可解析；`unresolved` 为空（只有阻塞交付的问题才放入）；`residual-risk-declared` 记录残余风险声明状态（有风险 / 明确无风险 / 存量未声明）且不作为 Eval 门禁失败项；无未处理策略拒绝/待审批；Session 未取消、未超时、未报错；Policy 版本与快照一致；测试执行步骤、`kind=test` 或 `run:` 证据触发双轨校验，不看备注关键词：声明的每个当前 `run:<taskId>` 必须属于同项目、归档完整且通过，并匹配当前同一干净源码仓库的完整 Commit。正式运行 Host 在开始前和结束后独立观测干净 checkout；版本 Worker 使用当前可信 Session/Assignment 的独立 Git 租约路径和私有授权回读，不使用原始 checkout。释放后仅在原分派已完成、停止与回收确认、当前登记仓库与任务分支提交仍一致时复核精确历史归档。交付复用已核验的正式步骤时只允许原记录中的 Run/AC 与相同需求版本，并保留来源 Assignment/Eval，不冒充本次重新执行；无版本的历史记录仍可查看，不能作当前版本验收证据；本地记录不证明远端部署版本。深度审视中明确标记的历史基线可以引用同项目同仓库的旧版归档，但不能替代当前候选证据。没有声明当前正式运行时，才接受当前隔离源码租约（非版本旧流程仍按项目）的 `workspace/` 内能解析出用例数、失败/错误数与 `exit=0` 的至少两份开发侧 pytest/junit 证据文件（来源「开发侧」）。不满足则不放行，由 `formal-test` 写明原因；显式依赖链的终末正式归档步骤不能跳过或由准备、审核、其他阶段 PASS 代替，验收时按照同一步骤的最新 Assignment/Eval 绑定再次核对当前源码与正式运行归档，任务修订变化或待审批时拒绝推进；不是「仅口头完成」；计划含审核步骤时需求审核必须通过并绑定本次交付的需求资产、代码审核必须通过且无 `BLOCKER/CRITICAL/MAJOR`、`commit` 等于当前候选 HEAD，版本审核的只读工作树必须干净且当前任务分支仍匹配（`code-review-commit`），交付阶段还要求汇总审核通过、Git 候选的 `commit` 等于 HEAD 且 AC 覆盖矩阵全为 `covered`。无 Git 汇总审核由 Host 在派发时固定登记源码目录与摘要，只读审核租约须看到相同内容；提交以 `artifactRevision` 匹配摘要且禁止 Commit，Eval 与验收重新核对同一目录及摘要，失效须重新审核（`integration-review` / `integration-coverage` / `integration-commit`）；交付阶段前序阶段必须全部 `PASSED/SKIPPED`（`stage-sequence`）；推送/合并前由 `promotionBlockers` 复核「当前 Commit 验收 PASS + 代码审核绑定同一 Commit」，旧结论不放行（见 6.7）。

L1 静态、L2 单元、L3 集成与 L4 真实流程验收不能相互替代。任务完整记录的「证据」展示各级口径及最近的 L3 证据快照：未完成运行、受阻、失败、缺证、版本不匹配或当时通过。开发侧等效证据仍走原 Eval 路径，但不折算成正式 L3。记录保存验收时间与当时源码 SHA；独立审核、人工任务完成或一条正式 Run 都不会自动生成 L4 通过结论。

结果：全部通过 → `PASS` → Ticket `REVIEW`；关键项失败 → `FAIL` → `BLOCKED`；证据不足/未完成 → `INCOMPLETE` → `BLOCKED`。

### 6.5 失败与恢复

- Worker 失败/无汇报空闲 → `BLOCKED` 并记原因；瞬态错误（408/429/5xx/ECONNRESET）同 Assignment 自动重试最多 3 次、15s 退避。
- 超时默认 120 分钟：取消 Session、Assignment `TIMEOUT`、Ticket `BLOCKED`。Host 重启时启动恢复先向 Runtime 核验 `STARTING/RUNNING` Session 与所有 `leased` 租约的真实执行状态，只有可判定停止才释放隔离；旧 `hostEpoch` 的 `absent`、Runtime 不可观测或缺少 Session 记录一律 quarantine 并保留隔离（`sessionsProcessScoped=true` 时才允许跨进程确认），写 `recovery.runtime-unknown`，重复启动不重复告警。随后 RUNNING Assignment 标 `INTERRUPTED`，Ticket `BLOCKED("执行中断")`，Mandate/Approval 过期，不自动重放；人工确认后可用 `new-session`/`reassign`/`resume` 重试。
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
| `pr-merge` | 门禁通过后 向 GitHub 受控合并接口提交已审源 SHA，仅在服务端确认合并后把本地基线 `--ff-only` 到远端；要求 PR 同仓库、非草稿、可合并、分支及源/基线提交匹配审核，已配置检查无失败或等待 | 是 |
| `merge` | `git switch <base>` 后 `git merge --no-ff <branch>`；要求干净工作区、当前 HEAD 已有 review、review 基线一致，且通过 `promotionBlockers`（验收 `PASS`、代码审核绑定同一 Commit、无阻断问题）；失败只在确认为当前操作的情况下取消，核对恢复前不切回任务分支；**GitHub 远端仓库禁用，必须走 `push` → `pr` → `pr-merge`** | 是 |

- 发布门禁 `promotionBlockers` 由 `push` / `merge` / `pr` / `pr-merge` 共用：没有验收结论、验收非 `PASS`、验收对应旧 Commit、缺代码审核、审核非 `PASS`、存在阻断问题、审核对应旧 Commit，任一命中即拒绝并写 `git.denied` 事件；历史任务没有代码审核步骤时不额外要求审核记录。交付计划含汇总审核步骤时再叠加：缺汇总审核、汇总审核非 `PASS`、存在阻断问题、绑定 Commit 与 HEAD 不一致、或 AC 覆盖矩阵未覆盖全部验收标准，同样拒绝发布。
- PR 环节只支持 `github.com`：读 `remote.origin.url` 的配置原文判断远端，其它远端拒绝 `pr` / `pr-status` / `pr-merge`；GitHub 仓库的 `merge` 直接拒绝并提示改走 PR。凭据沿用本机 `gh auth`，工作台不分发令牌；`gh` 未安装或未登录时报错并提示 `gh auth login`。
- 任务分支 upstream 只跟踪同名 origin 任务分支，不指向版本集成分支；首次推送前无 upstream，推送使用明确的同名 refspec。远端任务分支存在但没有本地已核实检查点时拒绝默认从基线新建，须显式交接。人工交接需确切远端 SHA、旧写入者已停止的人工确认及接手身份；Host 在任何本地任务 ref 写入前持久化 pending 回执，失败保留并阻止派发；显式替换待确认检查点须重新确认，核实后写 confirmed 回执，首次接手前复查实际远端，用户另行启动。回执为人工确认而非跨设备 Runtime 观测，不提供分布式锁。 `pr-merge` 的前置判断：同一已核实仓库的合并在本 Host 内串行，每个等待调用获锁后重新检查身份、版本、审核快照与授权；PR 必须 `OPEN`、`mergeable` 为 `MERGEABLE`、同仓库非草稿，HEAD 与基线完整 SHA 对应最新人工核对，`statusCheckRollup` 没有失败或未完成项；任一命中写 `git.pr-denied` 并拒绝，错误里带失败或未完成的检查名。
- 仅本 Ticket 的 Worker Session、且 Ticket 处于 `development` 或 `delivery` 阶段可调用；主控与其他阶段硬拒绝。
- `push`/`merge`/`pr`/`pr-merge` 的审批操作分别为 `git:push:<branch>`、`git:merge:<branch>:<base>:<HEAD SHA>:<baseline SHA>`、`git:pr:<branch>`、`git:pr-merge:<repo>:<PR>:<base>:<HEAD SHA>:<baseline SHA>`；未授权时创建 once Approval、Ticket `BLOCKED`、事件 `git.approval-required`，Worker 必须 `report state=blocked`。批准后写 Mandate 并通知 Worker，重试同一操作即可执行；执行后 once Mandate 立即撤销。
- `review` 写入前会把 `<artifactsSubdir>/` 追加到仓库 `.git/info/exclude`，避免 review 产物把工作区变脏而阻断后续 `merge` 或切分支。
- 本地 merge/rebase 要求干净隔离工作区，不接管已经在途的 Git 操作。不套用 rerere 旧解决方式；失败记录 `git.integration-blocked` 的冲突相对路径、两个完整提交和恢复是否可确认。若恢复不可确认则保留隔离，人工核对回到干净的原分支与提交前不自动删工作树。同项目继续等租约，后续成功事件记录真实版本，不把回退当成冲突已解决。
- 成功写事件：`git.fetched`、`git.pulled`、`git.rebased`、`git.branch`、`git.commit`、`git.reviewed`、`git.pushed`、`git.merged`、`git.pr-created`、`git.pr-merged`。
- PR 合并后本地基线同步失败（远端合并已生效但本地分叉）不掩盖成功：结果里返回 `syncWarning`，Ticket 的 `pullRequest` 仍标记 `MERGED` 并记录 `mergedAt`。
- 不做自动部署、远程仓库托管、合并队列或 PR 平台页面；PR 只在 GitHub 上创建与合并，人工审批始终是推送、建 PR 与合并的前置条件。

### 6.8 团队提示词版本

- 团队可编辑三段提示词：沟通方式、Ticket 范围、交付要求；允许段落为空，单段上限 4000 字符。
- 保存生成不可变版本（`revision` 递增，记录来源 panel/tool）；保存必须声明 `baseRevision`，过期直接拒绝并保留调用方草稿，不覆盖他人版本。
- 派发时读取当前版本，把非空段落拼成「团队规则」插入 Worker 提示词；保存不重启、不打断运行中的 Session，下一次派发生效。
- 首次保存记录内置默认文本（`prompt:builtin`）；默认文本变化时 `promptVersions.defaultChanged` 返回 `changed` 与旧默认，面板可提示「默认已更新」。历史最多保留 20 个版本，旧版本只读；版本内容随工作区级存储持久化，不写入 Ticket 产物目录。Worker 提示词的分层、验收契约、去重与长度预算见 [Agent 提示词契约](../prompt-contract.md)；本节只管团队可编辑段落的版本化。

## 7. 权限与审批

### 7.1 有效权限

```text
effective = ticketPolicy ∩ hostCeiling ∩ activeMandates
```

- 注册的 SuperAgent 工作台工具调用在普通与严格模式均需匹配绑定的项目权限：Worker 限 Ticket 项目，主控限已登记的 Project 集合；显式单数及多项目参数均核对，多项目汇总仅允许非空授权子集，不以空数组表示全部。工作区、任务清单及任务日志等参数不含项目的读取必须由 Host 按当前授权投影或核对真实 Task 所属项目和工作区，拒绝无法限定的全局汇总及外部项目预览；旧专业会话和人工 Remote 不改变。会话授权在派发或主控绑定时固定工作区与项目 ID、项目根和资产目录（如已登记），工具调用核对当前真实登记及 Work 关联，禁止同 ID 跨工作区或重新登记目录继承旧权限；无法恢复授权身份的旧会话拒绝工具调用。Host 运行时按该范围再次校验实际项目解析（含取得写租约后），任务归属记录在正式运行启动时保存登记根，旧记录缺失归属证明仅维持人工历史读取；无项目参数仅允许明确授权的投影、当前会话反馈工作流或非项目引擎能力。这是工具级权限，不保证 OS 读隔离或对抗任意外部文件替换，不赋予新工具权限。 默认 Worker `workspace-write`、主控 `read-only`，策略网络关闭；Windows 原生沙箱仅限制写，不保证读或网络隔离。隔离验收在独立宿主 `dev-workbench.config` 明确启用 `strictNativeToolScope: true`（默认 false，仅为兼容旧宿主）：主控限绑定项目的工作台工具；Worker 校验分派/租约/项目，原生文件只读租约内显式普通绝对路径（物理目录使用由完整租约 ID 派生的固定短名；旧租约清理验证 data/report 根与 worktree 的确定性布局，路径不一致保留现场），开发/设计写租约可写限定文件；禁止链接、凭据/Git 元数据、工作区覆盖、通用命令、递归扫描、未知工具、Worker Git 和任意测试收集/执行，硬拒绝不可审批覆盖，必要操作走明确人工门禁。此为工具级约束，不保证对抗并发文件替换/恶意子进程；要求任意代码执行且严格读隔离时须独立且经验证的容器/虚拟机/远程执行世界。严格工具范围下，当前 Host 尚未连接经验证的独立受限执行器；普通开发执行（需要 Git、自测与真实交付证据）在首派、排队派发及所有重试前明确拒绝，提示缺少受限执行器，不创建 Assignment / Session / 租约，不消耗执行次数，也不提前停止或回收旧租约。已确认的测试资产编写步骤、只读审核和其他阶段保留各自的现有权限规则；本预检不赋予任何执行权限，不影响非严格模式。必须真正接入并验证隔离执行器后才得去除该前置阻塞。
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
- 主控拒绝全部 Workbench 写工具与正式运行；Worker 默认同样拒绝，例外仅为 design 阶段 proposal Draft 与 requirements 阶段当前执行步骤的已分派需求作者（requirement-engineer）通过版本服务创建 Draft。
  其余写工具与正式运行始终拒绝：
  `dsh_dev_start_run`、`dsh_dev_stop_run`、`dsh_dev_create_*`（受控 proposal/requirement Draft 除外）、`dsh_dev_update_*`、`dsh_dev_delete_*`、`dsh_dev_import_openapi`、`dsh_dev_write_environment`、`dsh_dev_upload_*`、`dsh_dev_prepare_project_init`、`dsh_dev_execute_project_init`、`dsh_dev_review_*`、`dsh_dev_confirm_*`。
- 需求阶段必须调用 `dsh_dev_create_requirement_draft`，校验当前 Ticket/Assignment/Step/Session/项目、expectedRevision、idempotencyKey；仅允许新 Draft 或已关联需求的新候选版本，不允许 releaseId、审批、启用或旧台账直写；汇报准确 requirementId、requirementVersionId 与证据。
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

Agent 通过插件包内的 preset 与 AgentRegistry 静态注册；当前不支持运行时动态生成 Agent：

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

namespace `superagent`。Remote 统一按 Host 固定的 `ctx.invocation.peer.principal` 检查调用身份：Agent principal 即使没有进程内会话标记、会话 ID 为空或与标记冲突，也必须在业务动作前拒绝。未带 Agent principal 的 UI/受信任内部调用继续走既有检查；进程内 Agent 会话标记仍不能绕过 Remote 守卫。共享包装和直接 Remote 均遵循此边界，角色专用工具保持原策略路径。接口如下：

```text
workspace()
team()
board(projectId, summary?)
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
ticketDecisionContext(ticketId); decideTicketV2({ticketId, requestId, expectedRevision, contextHash, decision, note?})
approvals(ticketId?)
decideApprovalV2(ticketId, approvalId, approve, scope, requestId)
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
- `dsh_superagent_ticket` 是 Agent 改变 Ticket 状态的唯一入口：`op` 取 `start`（READY 启动，会派发 Worker）、`pause`、`resume`（PAUSED 回 READY，需再 start）、`retry`（BLOCKED/REVIEW）、`cancel`（任意未结束状态，落终态）、`fail`；`cancel`/`fail` 必须带 `reason`。验收通过仍由人在页面确认，`decideTicketV2` 的 PASS 不对 Agent 开放；Worker 会话不可调用；每次操作追加 `ticket.control` 事件记录操作与会话。
- Worker：`dsh_superagent_read`、`dsh_superagent_report`、`dsh_superagent_review`、`dsh_superagent_deliverable`、`dsh_superagent_git`。`dsh_superagent_git` 只在 `development`/`delivery` 阶段可用，审核会话只允许 status/log/diff/fetch/pr-status，push/merge/pr/pr-merge 自动创建审批。
- `dsh_superagent_review` 只对 `role='review'` 的 Assignment 开放，落 `Review` 记录：代码审核必须带当前 HEAD commit，需求审核必须带 `artifactId`；PASS 带阻断问题直接拒绝，不写入半成品记录。
- 工具按会话注册到 `agent.ctx.tools`，不全局污染；guard 内二次校验角色、Ticket、Assignment。
- 工具 schema 用 zod；输出同时提供 JSON schema 与文本渲染。

## 11. 当前任务看板

Workbench 侧栏有四个业务域，Agent 中心是其中的独立入口（默认页「运行总览」）；SuperAgent 另有「智能任务」入口（panel key 与 Remote namespace 为 `superagent`）。SuperAgent 以项目为上下文，用户切换项目时进入对应主控会话；主控负责建单、规划和汇总，Worker 会话负责执行。本节的看板是项目主控会话内的上下文面板，负责单项目的建单、审核、验收与运行设置；Agent Center 是工作台侧的另一个入口，承载跨项目总览、项目画布与执行记录，其页面契约见[导航、待我决定与项目档案页规格](workbench-cockpit.md)。

- 页面布局（2026-11-23）：主栏是看板 `conversation.view`（view id `superagent-board`，只在项目主控会话注册），右栏是可折叠的「对话」tab（kind `dev-workbench-superagent-chat`）。进入项目时自动选中看板并打开/展开对话栏；普通会话不出现看板视图、不自动打开对话栏。从 Work 交给主控沿用同一个 SuperAgent 看板及右栏对话：使用已验证的 Work 项目绑定与会话上下文，不另建面板；无有效项目绑定时不自动落到其它项目；打开会话只调用一次 `openSession`，重复调用会拿到已释放的会话引用并在主栏、右栏各出现一个对话。项目主控的看板偏好必须先于 `openSession` 与 `conversation.view` 注册写入：宿主在会话绑定和视图槽变化时按偏好恢复视图，偏好写晚了该次恢复只能落到默认对话，主栏与右栏就会各出现一个对话。宿主在空白会话（`session.blank`）时让 `DefaultConversationViews` 返回 null，因此主控会话即使还没有对话，也必须由 `conversation.hero.frame` 的 hoc 层把 hero 内容换成看板；普通空白会话保持 `display:contents`，不改变宿主 hero。发送第一条消息后会话转为 active，看板继续按偏好渲染。
- 看板视图激活时隐藏主栏的会话头与 composer（对话由右栏承载）；折叠右栏后看板占满主栏，可用宿主右栏按钮或看板「回到主控会话」重新展开。看板是定高应用壳：高度沿 flex 链从宿主滚动视口经 `[data-conversation-scroll]`、viewArea 传到 `.sa-hub`，任务栏与主区各自滚动、外层会话视口不滚，并保留 `overflow-y:auto` 兜底防止内容被裁死；不得只依赖 `height:100%`，宿主会话活跃时 viewArea 为 `flex:1 0 auto; min-height:auto`（内容撑高），百分比高度会解析成 auto，导致内层拿不到高度、面板整块滚不动。

- 从看板打开执行/主控会话统一使用 `services.openConversation(sessionId)`：保持看板在主栏，打开并聚焦右栏「对话」tab、按需展开，不再关闭看板或收起右栏。回到主控使用 `workflow.orchestratorSessionId`；查看执行会话优先选择运行中节点，否则选择最近可用的执行会话，不以主控会话冒充执行会话。
- 项目级交接通过 `superagent.handoff.openTask(...)` 打开主控并发送来源、目标和验收上下文；未注册时允许降级为专业会话。消息入队后必须再次 `openConversation` 主控会话，让宿主按已写入的看板偏好重新绑定并选中 `superagent-board`；只靠进入项目时的一次 `openBoardTab` 会在会话尚未活跃时错过页签挂载，主栏停在默认对话。Workbench 项目工作任务页通过只读 `superagent.project` 列出 Ticket，不建单、不改状态。
- 项目选择来自当前工作区已登记列表。项目列表在应用生命周期内缓存：进入项目时若目标不在快照里，先强制重读一次工作区再判断，不能把过期快照报成「项目不存在」；工作区本身读取失败时报真实原因，不掩盖成未登记。切换项目更换主控会话与看板上下文，失败显示可重试错误并保留原项目；不得将其他项目的旧响应显示为当前数据。
- 客户端异步响应按 `projectId` 和请求代次校验；旧项目或旧任务响应必须丢弃。看板采用轮询：页面可见时每 2 秒读取，隐藏时暂停，不声明实时订阅。
- 当前看板组织待办导航、阶段/工作流摘要、执行团队与近期事件。Ticket、Assignment 和 Session 是队列、状态与活动执行者的事实来源；节点数不等同 Worker 数。空态、失败、等待原因和可执行下一步必须可见。
- 设置摘要展示 Host 实际上报的 Worker 数/全局上限、队列、策略和能力。Host 默认全局 Worker 上限为 1；不提供项目级 Worker 配额；已绑定版本的独立任务分支可受控并行，其他写任务沿用项目写锁。模型路由、自动推送、自动合并未接入时不提供可操作开关；执行隔离状态根据真实租约投影。设置读取失败时禁止保存；保存带 `expectedRevision`，冲突不得覆盖本地草稿。
- 状态/文案/时间格式由 `packages/dev-workbench/src/superagent/client/labels.ts` 提供；事件与工作流视图使用同一 Ticket 快照和稳定对象引用，不以消息正文猜测归属。
- 看板健康摘要与 Agent Center 同口径：`workers` / `maxWorkers` / `effects*` 是 Host 全局值，只取一次、不按项目相加；`queue` 由 Host 按项目计算，可合计。不得把各项目上报的 workers 相加，也不得把 Agent 目录成员数当成 Worker 数。
- Agent Center 项目画布的 Pod 复用本模块 `buildFleetForest()` 投影（过滤 orchestrator 节点、参与者只来自 `attempts`、重试不派生第二张卡），不另建第二套图模型，也不在 SuperAgent 侧维护第二份页面状态。

### 11.1 任务导航与统一入口
- 左栏按待处理、进行中、阻塞、已完成分组；支持标题/ID/目标搜索，已完成组默认折叠。Ticket 卡显示标题、工作类型、最近活动、下一步动作与阶段；切换 Ticket 后详情回到顶部。
- 无选中任务时提供描述目标的入口。主控负责查重、澄清、决定直接回答或建单、拆分并汇总；简单咨询不必建 Ticket。需求内容先以对话草稿呈现，需求保存和启用必须走 Workbench 需求版本服务与人工确认，不以对话回复或 Ticket 完成替代产品资产评审。

### 11.2 当前步骤、上下文与执行详情
客户端展示和研发指标口径见[协作可视化](collab-visualization.md#任务详情与运行中心)。

### 11.3 协作可视化与核验

项目推进沉浸模式（DSH 0.4.0-rc.1）默认先展示当前成果/验收、下一步，原协作图、团队、阶段交付和完整记录仍可达。依据面板按 Work/Ticket/AC 及当前修订读取持久报告；Worker 记录绑定精确分派和 session，宿主原生 conversation slot 含输入组件故不可用作只读视图。只在显式打开当前非终态工作主控并重新核验绑定后渲染 native conversation；历史主控与执行记录不 retain、不 bind、不派工，缺证据明确未知。执行目录复用隔离看板快照，按当前 Work 的单号、角色、标题或会话查找，切单后重新核对归属；没有可核实的回执不算登记产出。窄内容区通过工作列表/看板/依据逐页切换，关闭记录支持 Escape 与焦点归还。非沉浸原生项目看板入口保留。叙事条、阶段轨道、阶段交付卡、待决汇聚与审批事件的纯投影和交互验收契约见[协作可视化工程规格](collab-visualization.md)，本节不重复其逐函数细节。查看执行会话须使用对应 Session；回到主控须使用 orchestratorSessionId，不以主控会话冒充执行会话。看板页面可见时轮询更新、隐藏时暂停，不声明实时订阅。

- 任务头按「标题 → 状态句及阻塞原因 → 目标摘要 → 辅助信息 → 阶段轨道」排列：先 18px 标题，再一行第三人称状态句 `statusPhrase(status, 当前阶段, 尝试次数)`（`BLOCKED` 时其下给阻塞原因）、两行目标摘要，最后一条辅助信息行把状态徽标/类型/待审批数、任务单编号、重试次数、`flowLabel · 第 x/y 步 · 百分比`、上下文状态（完整/缺失/已过期）、「完整记录」入口低权重并列；等待时追等待对象（排队显示「队列第 N 位 · 等待执行槽位」，否则按 `WAITING_ON_LABEL` 显示「等你启动 / 执行中 / 等审批 / 等你验收 / 等你处理」）。健康摘要只在非零时出现（`执行中 N/M · N 个排队 · N 条投递待重试 · N 条投递失败`），计数必须等于对应列表长度。
- 阶段轨道 `buildStageRail()` 按 `analysis → delivery` 六段固定横向排列，每段给状态色与状态词（已完成/执行中/待验收/阻塞/未开始），当前阶段高亮；进度语义由轨道内不可见 `role="progressbar"`（`aria-valuenow`/`aria-valuemax`）承载，轨道本体是带 `aria-label` 的按钮组（可聚焦按钮不能塞进 progressbar 子树）。
- 点任一段就地展开：执行角色、状态、第 N 次执行、消息/工具/耗时、产物 chip、打开会话与任务详情；默认展开当前阶段，历史阶段折叠成一行摘要（`第 N 次尝试 · N 个产物 · 12m`）。证据正文默认限高 `FOLD_AT.lines` 行并给「展开全文/收起」与 `aria-expanded`，收起态不吞掉节点头与产物 chip；摘要只写真实存在的项，不拿状态词补位。
- 「有没有执行记录」按 `activeNodes()` 判断（有消息/工具/产物/摘要或历史导入），占位节点不算，空段统一显示「这个阶段还没有执行记录。」。验收唯一入口是「验收决策」四态，详情头部 REVIEW 按钮只跳转不直接判 PASS；「下一步」以图内虚线卡片为主入口，图下动作条兜底（图内已有卡片时只给补充上下文/看执行会话/完整记录），`none|wait` 时按钮禁用但必须解释在等谁等什么。任何状态都必须同时给出下一步动作。
### 11.4 上下文条与补充抽屉
- 独立看板的团队运行设置、补充上下文、写需求和只读技术审计弹窗在打开时接收焦点，Tab 与 Shift+Tab 在可用控件间循环，Esc 只关闭当前弹窗并恢复触发位置。保存或提交中沿用关闭限制，未保存的团队设置仍需确认。上下文抽屉随所属项目或任务切换而关闭，所有看板操作弹窗绑定打开时的工作区、项目选择代次及本次弹窗身份；同项目刷新不影响当前草稿；跨 Work、工作区或项目的过期建单和发送回执不选中任务、弹出详情或显示成功提示，已完成的原项目建单不撤销。需求仅发往本次校验并绑定的主控会话；发送前项目、选择代次或会话不符则中止（切走再切回仍为过期操作），跨项目的策略读取、保存与自主级别切换回执不得污染新项目。资产读取失败显示原位重试，过期读取或保存回执不得改写当前选择和详情。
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

- 概览：目标、AC 与证据、计划步骤（当前阶段，标角色/状态/当前步骤）、阶段进度、gate/decision、阻塞原因、上下文。执行：Assignment/Session 时间线（全部 Session，标 `stepId` 与角色）、打开原生会话、重试/暂停/取消。证据：Report、审核记录（结果/轮次/commit/findings 分级）、交付物（资产引用）、Workbench 运行链接（`archiveComplete/effectivePass` 醒目）。权限：Policy/Mandate/Approval 列表与批准拒绝。事件：倒序事件流；消息/汇报/审核/审批事件正文、运行中心事件和任务最近进展沿用证据展示脱敏，先脱敏再截断/展开，保留相对定位与原始台账。 任务详情会话交付物按已应用 Report 回执中的精确交付物 ID、Ticket、Assignment、版本与 Session 关联投影，重试共用 Assignment 时不得把另一会话的成果重复列入。旧记录、直接登记或冲突/缺失来源的交付物单独显示为来源会话未核实，不作为某次会话交付事实；只读投影不修改台账或验收门禁。 评测区区分当前 Eval 与已结算的历史 Eval，历史按分派、记录ID、时间与结果分页展示，保留失败原因；重试成功不覆盖旧评测，未完成回执不进入历史。
- 头部动作只保留当前状态唯一主操作（`READY` 按 `nextAction.kind` 开始或启动独立审核、`REVIEW` 查看阶段验收或最终验收、`PAUSED` 恢复、`ASSIGNED`/`IN_PROGRESS` 暂停），文案统一由 `ctaLabelForKind()` 生成，不得把阶段验收写成最终验收；取消与终止只在概览底部危险区；请求未返回时按钮禁用并显示「启动中…」「恢复中…」「暂停中…」；取消必须二次确认（「取消任务」→「确认取消任务」，可用「保留任务」退出），请求期间禁用。
- 验收决策四态：通过 / 需要人工复核 / 不完整退回 / 不通过；后两者须填备注（存在拒绝或转阻塞的残余风险表态时可自动合成原因一键退回返工），无原因时按钮禁用并说明。证据页区分展示每份 Report 的残余风险清单、明确无风险与未声明三态；终验阶段存在待确认残余风险时，决策区逐条展示并要求全部选「接受」才启用「通过」。点下必须真的提交：请求期间按钮禁用并显示「验收中…」，host 拒绝（如「本阶段还有未完成的计划步骤」）在决策区内就地显示错误条，不得点了没反应。所有状态、按钮、错误用中文；空态说明当前情况与下一步。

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

## 14. 当前不支持的能力

- Agent Teams 与多 Worker 并发执行；当前使用一个全局 Worker 槽位，Ticket 可排队等待派发。
- 动态 Agent 生成、定时触发、Webhook、外部事件、跨工作区任务、工作流市场、自建消息总线、Agent Runtime 或沙箱。
- 自动部署与自动合并；推送和合并须通过受控 Git 流程及逐次人工审批。
- Worker 自行启动正式测试；正式测试由工程师在工作台启动。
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

- 建单未提供 plan 时，按 `defaultPlan(stages, policy)` 生成：每个阶段一个执行步骤，`requirements/design/analysis` 用 `role='execute'`、`testing` 用 `role='test'`、`delivery` 用 `role='deliver'`（测试失败因此走返工而不是普通重试）；`requirements` 额外追加 `step-requirements-review`、`development` 额外追加 `step-development-review`，均为 `role='review'`，`dependsOn` 指向同阶段执行步骤；`delivery` 追加 `step-delivery-review`（`role='review'`、`reviewTarget='integration'`）。开发执行步骤可在已确认计划显式选 `engineeringMode=deep`；Worker 与随后负责当前代码的独立 Reviewer 收到模式标记。缺省为标准，不因文字触发，不提供审计或新增权限。步骤可用可选字段 `reviewTarget` 显式指定审核对象，缺省按阶段推导（需求→`requirement`，其余→`code`），旧计划没有该字段时行为不变。
- 步骤状态 `PENDING|RUNNING|PASSED|FAILED|SKIPPED|CANCELLED`；新建与修改计划时，Host 拒绝重复步骤 ID，以及指向不存在、当前或后续步骤的 `dependsOn`；以 Ticket 的实际阶段与阶段内派发顺序为准，不替代 Eval 门禁，也不启用并行调度。派发取当前阶段第一个非 `PASSED/SKIPPED` 的步骤（`activeStepId` 优先），Assignment 写入 `stepId/role`，该步骤置 `RUNNING`。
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

| `REVIEW` + gate PASS + 有下一步 | `DISPATCH` | 同阶段派发下一步骤 |
| `REVIEW` + gate PASS + 无下一步 | `CONTINUE` | `advanceTicket` |
| 审核 `NEEDS_FIX` 且连续两轮阻断问题指纹相同 | `BLOCK` | 停止自动返工，等待人工 |
| 审核 `NEEDS_FIX` 且未超策略重试上限 | `REPAIR` | 重置本阶段步骤，重派修复 |
| 审核 `MISSING/STALE` | `RE_REVIEW` | 重置审核步骤并重派 |
| 测试失败且未超策略重试上限 | `REPAIR` | 回退 development 修复后重跑测试 |
| 可重试且 `autoRetry` | `RETRY` | 同 Assignment 新会话重试 |
| 超过任一重试上限 | `BLOCK` | 保持 `BLOCKED` 等人工 |
| 其余保守场景 | `WAIT_USER` | 等待人工决策 |


- 阻断问题指纹：同一阶段连续两轮 `NEEDS_FIX` 的 `BLOCKER/CRITICAL/MAJOR` findings 按 `severity|category|file|line|problem` 归一化后排序拼接，两轮完全相同即判返工没有改动被审内容，直接 `BLOCK`，不等 `maxReviewRetries` 用尽。`autoAction` 保留原语义，供 `decideNext` 之外的旧调用与测试使用；`manual` / `confirm` 永不自动派发，`confirm` 只在用户验收通过后前进。

### 16.4 项目策略

config key `project-policy:<projectId>`，默认值：

```text
autonomy=confirm
requirementReviewMode=automatic  codeReviewMode=automatic  autoTesting=true  autoRetry=true  autoCommit=true
autoPush=false  autoMerge=false
requireRequirementConfirmation=true  requireFinalAcceptance=true  reviewerDistinctModel=false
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
- Assignment 首次派发与同 Assignment 重试写入 `deadlineAt`；到期结束 Assignment/Session、将 Ticket 标为 `BLOCKED`、记录 `assignment.timed-out`、释放槽并补队列；重启恢复先处理超时。超时收口是「状态写成功才补队列」：Assignment/Session/Ticket 任一状态写失败会追加 `ticket.timeout-cleanup-failed` 事件并跳过本轮 `drainWorkerQueue()`，避免 Ticket 未收口就给同项目排队项派发并发 Worker；`assignment.timed-out` 的时长按该 Assignment 的 `deadlineAt`/`startedAt` 推算，不读当前策略（策略可能已被改）；隔离不在超时路径直接释放，而是先写 `stop-pending`，确认停止后由 StopCoordinator 释放，未确认则 `quarantined` 并保留隔离，不伪造已清理。同项目写隔离的 `acquire` 在进程内按规范化 `projectRoot` 互斥，版本任务另按 Host 验证的远端仓库身份串行认领，临界区覆盖分支冲突检查、租约目录创建与落库；已绑定版本的 Git 写租约固定仓库与任务分支，未知、旧版、非 Git、测试写入、未确认停止或集成冲突均不能作为并行放行凭证；启动恢复保留 `leased` 租约；无记录或已 `released`/`failed` 的残留租约目录如仍有工作树也须保留，不能递归删除未知成果。Git 工作树回收先核实停止、租约路径、干净状态与持久提交引用，正常 `worktree remove` 后复核目录和 Git 登记均消失；任何失败保留租约并显示待回收，不等同于停止失败或已清理。正式停止后，运行数据及报告非空时先核验普通文件、大小与 SHA-256 清单，再保留原路径并记录独立回执；回收工作目录和空端口锁，不递归删除异常端口内容。重启保留未知非空产出及回执目录，回执不一致时拒绝继续清理。
- 被策略拦下只追加 `ticket.auto-gated` 事件说明原因，Ticket 状态与当前步骤保持不变，人工处理后可继续。
- 自动或队列审核派发失败时，Ticket 转 `BLOCKED`，清空 `activeAssignmentId` / `activeStepId` / `queuedAt` / `reviewDispatchRequestedAt`，写 `review.dispatch-failed`；`maybeAutoAdvance()` 外层失败另写 `ticket.auto-advance-failed`，不留下看似可重试的活动审核状态。
- 取消 Ticket 时结束活动 Assignment，清空 `activeAssignmentId` / `activeStepId` / `queuedAt` / `reviewDispatchRequestedAt`，当前阶段未完成的 stage / plan 步骤置 `CANCELLED`，已通过或跳过步骤保留；隔离与停止状态按 stop-pending/quarantine 规则延后处理，不在取消路径直接释放。 跨宿主重启恢复：只有 Runtime 的独立停止观察可以解除旧执行的不确定状态。取消请求被接受、当前进程内未附着、逻辑终态或未知 epoch 都不等于物理停止。恢复扫描同时覆盖无活动租约但停止未确认的旧 Session/Assignment；按精确 Session 身份核验，保留原请求、隔离和事件。运行中心展示全局占用与跨项目阻塞来源；只有 owner 可对匹配项目、执行单、Assignment、Session 的历史停止记录发起“重试停止核验”。确认前不强制释放、不提高槽位上限；已确认停止但清理失败只能凭相同可信停止回执补跑原隔离清理。

### 16.5 兼容与迁移
- Storage domain 保持 `version: 1`：只新增表与 optional 字段，不升版本。`ctx.storageDomain` 打开单元时严格比较已存版本号、不识别 `compatibleVersions`，升版本会让既有项目 `version-mismatch` 打不开。
- 旧 Ticket 的计划步骤缺 `role` / `status` 时按 `execute` / `PENDING` 解释；旧 Eval 记录保留，新门禁只对升级后的汇报生效。
- 审核记录写入后不可被同一 Session 覆盖结论；新 Commit 必须产生新的审核记录。审核 Agent 不得调用 `dsh_superagent_git` 的 `commit/push/merge/rebase/branch/pr/pr-merge`，不得写业务资产；只可只读查询 `pr-status`。
- 不修改已 `active` 的需求正文；不自动 commit / push。

### 16.6 不变量

- 执行方不能审自己：审核 Agent 与执行 Agent 必须是不同 agentId、不同 preset，且审核会话只读；当项目策略开启 `reviewerDistinctModel=true` 时，Eval 的 `reviewer-distinct` 额外要求 Host 采信的审核模型与执行模型异源（忽略 `reasoningEffort`，同源或模型未记录均判 `INCOMPLETE`；策略关闭时只记录不阻断，存量缺字段按未记录兼容）。 Host 只在已授权的 Worker 汇报与审核工具调用时读取 `sessionController.projections` 的 `sequenced` 同一 Session 请求头 `modelSelection.lastUsed`；待选模型、配置、迁移缓存、历史尝试均不能替代本次观测。人工或自动通过前重查当前阶段审核在最新策略下的模型证据，不追认或回溯已完成阶段。
- 测试结论只认真实产物（`run:` locator + `archiveComplete/effectivePass`，或可解析的开发侧 pytest/junit 证据 + `exit=0`），模型自述不算通过。
- 审核记录绑定 commit 或资产版本；代码变更后旧审核失效，必须重新审核。
- 人工启动审核只创建或恢复 Reviewer 派发，不写审核结论、不改变验收决定；审核结论仍只能由固定 Reviewer 通过 `dsh_superagent_review` 提交。
- 决策与派发只由 Host 执行；Agent 只能通过工具写记录，不能直接改 Ticket 状态或 Eval。
