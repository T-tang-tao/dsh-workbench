---
title: SuperAgent 团队模型路由与运行策略优化方案
type: analysis-design
status: final
created: 2026-11-08
updated: 2026-11-08
scope: analysis-design
baseline: ac2e2447e3b8b2fe53a56030f563568d677693ce
---

# SuperAgent 团队模型路由与运行策略优化方案

> 本文是本次 SuperAgent 团队审核、模型路由、并发边界与看板交互优化的最终汇总稿。代码判断基于当前工作树 `ac2e244` 及未提交改动；后续实施与在线证据以《SuperAgent团队运行配置生效与看板优化实施报告-2026-11-08.md》为准。团队独立审核已完成源码、定向测试、最新包安装和取消终态在线复验；固定审核派发与排队由安装前的真实 Ticket 验证，最新 `review.dispatch-started` 仍需在安装后新建 Ticket 闭环。

## 1. 结论与优先级

用户所说的“审核配置”在团队协作语义中应统一称为**团队独立审核**。执行 Agent 可以自查、自测，但自查不能替代固定 Reviewer 的只读审核结论。当前工作树已经把审核从“可选的布尔开关”改为“审核节点永久存在，只决定自动派发还是人工启动”：`automatic` 在执行完成后自动派发固定 Reviewer，`manual` 停在审核节点等待人工启动。该链路已有源码与定向测试，并在 3094 上通过 SA-001 / SA-002 验证人工启动、自动派发和 Worker 槽满后的补派；最新包安装后已在线复验取消终态文案，最新审核派发审计事件仍需用新 Ticket 复验。

“配置没有生效”目前不能归结为单一逻辑缺陷。当前最需要先排除的是版本与运行态问题：

1. 3094 的 test Profile 是否安装了包含最新审核实现的 package。
2. Profile 是否在安装后完整重启，而不是只刷新页面。
3. 页面读取到的是哪一个项目策略 revision。
4. 当前 Ticket 是否已经包含对应审核步骤，并且正处于可派发审核的状态。
5. 新策略是否只在后续派发生效，而当前运行的 Session 仍保持旧状态。

模型路由目前**没有接入**。Host 明确上报 `orchestratorModelInheritance=false` 和 `roleModelOverride=false`；Session 创建接口也不接受模型。模型必须在 Session 创建后通过 Session Controller 选择，再发送首条 prompt。更关键的是，当前 `selectModel()` 在设置 Session 模型的同时会在后台保存全局默认模型，因此直接拿它实现团队模型覆盖会污染普通会话的默认值。必须先有安全的 Session-only 契约，再开放可编辑的团队模型配置。

并发目前只有 Host 级全局 `maxConcurrentWorkers`，默认值为 1，且跨全部项目统计。当前没有项目级 Worker 配额，也没有同项目写入隔离。任务分支存在，但分支切换发生在同一个 checkout 中；默认值为 1 只形成事实上的串行，不能当作并行写入安全保证。在 worktree、独立 checkout 或项目写锁落地前，UI 不应提供可编辑的项目并发控件。

推荐优先级如下：

| 优先级 | 事项 | 交付形态 | 原因 |
| --- | --- | --- | --- |
| P0 | 补齐最新审核事件与异常链路在线证据 | 验证报告与证据 | 最新包已安装，取消终态已在线复验；仍需新 Ticket 验证 `review.dispatch-started`、超时释放与错误身份拒绝 |
| P0 | 明确模型选择的 Session-only 契约 | 上游 API 设计或兼容扩展 | 现有 `selectModel()` 会后台保存全局默认模型 |
| P1 | 只读模型可观测 | 主控实际模型、模型目录、有效来源 | 没有真实投影时，“继承主控”只是假配置 |
| P1 | 团队模型路由 MVP | 继承主控、团队固定模型、Agent 覆盖 | 满足按角色选择模型的核心诉求 |
| P1 | 看板信息架构重组 | 状态、策略、Ticket/Session 快照分层 | 让用户看到“已保存”和“已生效”的差别 |
| P2 | 并发可观测与项目写锁 | 项目队列、Writer 槽、等待原因 | 没有隔离时提高并发会造成工作树冲突 |
| P2 | 独立 worktree 后再开放多 Writer | 每 Ticket 独立目录与分支 | 这是项目级并发的安全前置 |
| 暂不开放 | 自动推送、自动合并 | 继续保持不可启用 | 尚缺独立审批、冲突处理和失败补偿闭环 |

## 2. 范围与证据

### 2.1 本次工作流边界

当前架构是“用户主控对话 + 项目主控 Session + Host 确定性派发 + 专业 Worker + 固定 Reviewer”：

```text
用户
  ↓ 表达目标、确认关键决策
项目主控 Agent
  ↓ 查资产、判断是否建单、拆分任务、汇总结果
Host
  ↓ 解析策略、选择 Agent、冻结执行上下文、维护状态机
专业 Worker / 固定 Reviewer
  ↓ 提交报告、审核记录、测试证据
Host Eval
  ↓ 判定门禁
人工验收 / 下一阶段
```

主控 Agent 负责“意图与路径”，Host 负责“确定性派发与状态推进”。本文不建议新增一个独立的“路由 Agent”：模型路由应是 Host 的纯确定性函数，结果必须可审计、可复现并冻结到 Session 记录；再增加一个模型判断角色只会引入不可控的二次推理。

### 2.2 关键源码证据

| 能力 | 当前证据 | 当前判断 |
| --- | --- | --- |
| 审核模式 | `ProjectPolicy.requirementReviewMode/codeReviewMode` | 工作树已实现 `automatic/manual` |
| 审核节点 | `applyReviewPolicy`、默认计划中的审核步骤 | 审核节点永久保留，不能关闭或跳过 |
| 固定 Reviewer | `agents.ts` 中 `REVIEWER_AGENT/REVIEWER_PRESET` | 需求审核、代码审核分别固定 Agent 与 Preset |
| 只读权限 | `dispatch.ts` 与 `submitReview` 的身份、Preset、Assignment、Session 校验 | Reviewer 强制只读，执行方不能审自己 |
| 人工启动 | `service.startReview()` 与客户端 `store.startReview()` | 只负责派发 Reviewer，不写审核结论 |
| 模型创建 | `runtime.ts` 的 `SessionControllerPort.create()` | 创建参数中没有模型字段 |
| 模型投影 | Session Controller 的 `modelSelection` projection | 可通过投影读取实际模型，但 SuperAgent 尚未接入 |
| 模型副作用 | `dsh-api-session-controller` 的 `selectModel()` | 选择 Session 模型时会后台保存全局默认模型 |
| 全局并发 | `config.maxConcurrentWorkers`、`activeWorkers()` | 只有一个 Host 级全局上限，跨项目统计 |
| 写入隔离 | `ensureTaskBranch()` 与 `commitTask()` | 有任务分支约束，但仍使用同一工作目录 |
| 能力上报 | `WorkspaceCapabilities` | 模型继承、角色覆盖、项目并发、自动推送、自动合并均为 false |
| UI 现状 | `BoardPanel.tsx` 的 `TeamRuntimeSummary/PolicyDialog` | 已显示部分真实能力，但仍以能力说明为主，缺少有效模型与运行快照 |
| 模块规格 | `code/docs/modules/superagent.md` 第 16 章 | 已将审核、策略、模型边界写入规格 |

### 2.3 已实现、待复验与未接入的区分

| 状态 | 含义 | 当前事项 |
| --- | --- | --- |
| 已接入运行消费 | 代码路径实际读取并执行该字段 | `autonomy`、`autoTesting`、`autoRetry`、`autoCommit`、两个人工确认门禁、重试/超时上限、全局并发 |
| 已实现并部分在线验证 | 核心链路已有真实 Ticket 证据，异常与最新修复待复验 | 人工启动、自动派发、槽满排队补派已在 SA-001 / SA-002 验证；最新审计事件、取消收口、超时和错误身份拒绝待复验 |
| 仅有接口或说明 | 字段/能力位存在，但执行链不完整 | `autoPush`、`autoMerge`；Host 会拒绝启用 |
| 未接入 | 没有运行时能力 | 主控模型继承、Agent 模型覆盖、模型目录、项目 Worker 配额、项目写锁、worktree 隔离 |

### 2.4 本轮定向复验

为确认最终文档对应的审核实现不是只停留在规格层，本轮在 `code/` 下复跑：

```powershell
pnpm exec vitest run packages/superagent/tests/policyReview.test.ts packages/superagent/tests/policyReviewService.test.ts packages/superagent/tests/policyView.test.ts --reporter=dot
```

结果：

```text
Test Files  3 passed (3)
Tests       28 passed (28)
Duration    1.18s
```

覆盖永久审核节点、`automatic/manual` 语义、固定 Reviewer、身份与 Preset 校验、审核审计事件、取消状态收口与终态投影。最终完整验证为 86 文件 / 847 条通过。真实 Ticket 已验证预期 Reviewer Session、自动派发和排队补派；最新包安装后已在线复验取消终态文案，最新派发审计事件、超时释放和错误身份拒绝仍需新 Ticket 闭环。

### 2.5 最终交付边界

本文提出的实施顺序以“先证明生效，再开放配置”为原则：

1. 先用受控 Ticket 证明审核模式、固定 Reviewer、只读权限和事件链在 3094 上真实生效。
2. 再补模型目录与主控模型投影的只读可观测，不先暴露可编辑模型开关。
3. Session-only 模型选择契约落地后，再开放“继承主控 / 团队固定 / Agent 覆盖”。
4. 写入隔离或项目写锁落地后，再开放项目级并发。
5. 自动推送、自动合并继续禁用，直到审批、冲突处理和失败补偿闭环完成。

## 3. 配置分层与生效规则

### 3.1 四层配置

当前和推荐的数据边界应按四层拆分，避免所有设置都塞进一个“策略弹窗”：

| 层 | 示例 | 生命周期 | 编辑者 | 作用域 |
| --- | --- | --- | --- | --- |
| Host 安装配置 | 全局 Worker 上限、超时默认值、权限上限 | 进程启动 | 安装/运维 | 当前实例全部项目 |
| 项目策略 | 推进模式、审核模式、测试/重试、交付权限、团队模型、项目配额 | 持久化、带 revision | 项目负责人 | 单项目后续派发 |
| Agent 目录 | Agent 身份、Preset、角色、只读约束、模型覆盖 | 持久化/项目级 | 项目负责人 | 指定 Agent |
| Ticket/Session 快照 | 当次策略版本、有效模型、分支、deadline、权限 | 派发时冻结 | Host | 单次 Assignment/Session |

### 3.2 三个状态必须分开

设置页必须区分以下状态：

- **已保存**：CAS 保存成功，策略 revision 已增加。
- **已生效**：Host 已读取该 revision，并据此改变下一次派发或队列行为。
- **已验证**：真实 Ticket 产生了预期事件、Session、权限和产物。

只显示“保存成功”会让用户误以为运行中 Session 已经切换。运行中的模型、权限、分支和 deadline 不能在后台静默替换，否则审核证据与复现性都会失效。

### 3.3 配置解析顺序

推荐把“有效值”统一投影为只读视图：

```text
Host 边界
  → 项目策略
  → Agent 静态约束（Preset、assignable、read-only）
  → Ticket 冻结值
  → Assignment/Session 快照
```

最终展示时同时给出 `configured`、`effective`、`source` 与 `frozenAt`，而不是只显示表单值。

## 4. 团队独立审核：现状与整改建议

### 4.1 审核职责边界

| 角色 | 可以做什么 | 不可以做什么 |
| --- | --- | --- |
| 执行 Agent | 实现、自查、自测、提交执行报告 | 给自己的成果写审核 PASS |
| 需求 Reviewer | 只读检查需求完整性、可测性、边界、AC 映射 | 修改需求正文、执行开发、改写结论 |
| 代码 Reviewer | 只读检查 diff、需求/方案一致性、风险和测试覆盖 | 提交、推送、合并、写业务资产 |
| Host | 校验身份、固定 Agent、派发、Eval、状态推进 | 接受执行 Agent 的自审替代审核 |
| 用户 | 确认需求、最终验收、关键权限决策 | 不需要手工代替 Reviewer 写技术结论 |

### 4.2 `automatic` 与 `manual` 的准确语义

```text
automatic:
执行完成
  → Host 找到固定 review step
  → 派发固定 Reviewer
  → 等待 review 记录
  → Eval

manual:
执行完成
  → Ticket 停在待审核
  → 用户点击“启动独立审核”
  → Host 校验 ticket/step/assignment/session
  → 派发同一固定 Reviewer
  → 等待 review 记录
  → Eval
```

两种模式都不会删除审核节点，也不会让审核自动等于最终验收。人工启动只解决“何时派发 Reviewer”，不解决“审核是否通过”。

### 4.3 为什么看起来没有生效

建议按以下顺序做一次受控复验：

1. 核对 3094 test Profile 安装包的版本、文件时间和 SHA256。
2. 完整重启 Profile，确认插件加载的是新代码。
3. 新建一个专用验收 Ticket，避免旧 Ticket 的计划或运行状态干扰结论。
4. 在项目策略中分别验证“需求审核=人工、代码审核=自动”这种混合配置。
5. 保存后检查策略 revision 是否变化，并刷新后仍能读回。
6. 执行需求阶段，确认执行完成后自动出现固定需求 Reviewer。
7. 再执行代码阶段，确认自动派发代码 Reviewer，并检查其权限为 `read-only`。
8. 检查事件链是否存在 `review.dispatch-started`、`review.dispatch-queued` 或 `review.dispatch-rejected`。
9. 尝试人工启动非当前阶段或非对应类型的审核，应被明确拒绝，不应静默成功。
10. 修改代码产生新 HEAD 后，确认旧代码审核失效并需要重新审核。

如果以上前置都满足仍无效果，再进入实现排查；不应先在没有安装版本证据时猜业务逻辑缺陷。

### 4.4 审核功能的必要防护

- Reviewer Agent 与执行 Agent 必须是不同 `agentId`、不同 `preset`。
- Reviewer 的 Session 权限由 Host 强制，不接受模型或 Agent 自定义放宽。
- Reviewer 结论必须绑定当前需求资产版本或当前 commit。
- 审核记录不可由执行 Session 写入，也不可由同一审核 Session 覆盖为相反结论。
- 文档统一使用“独立审核”或“团队独立审核”，明确执行 Agent 自查不等于 Reviewer 审核。
- 人工启动、自动派发、审核通过、最终验收是四个不同事件，UI 不应合并成一个状态。

## 5. 团队模型路由设计

### 5.1 产品目标

项目负责人需要回答三个问题：

1. 当前主控实际使用什么模型。
2. 每个 Agent 下一次派发会使用什么模型，来源是什么。
3. 运行中的 Session 冻结了哪个模型，为什么不能立即替换。

团队模型路由只复制模型的 `provider/model/reasoningEffort`，不能继承主控 Session、聊天上下文、Workspace、权限、记忆或 Agent 身份。

### 5.2 推荐配置模型

```ts
type TeamModelMode = 'inherit' | 'fixed'

interface ModelSelection {
  provider: string
  model: string
  reasoningEffort?: string
}

interface TeamModelPolicy {
  teamModelMode: TeamModelMode
  teamModel?: ModelSelection
  agentModelOverrides?: Record<string, ModelSelection>
}
```

建议把上述字段并入现有 `ProjectPolicy`，继续使用 revision CAS；也可以单独建 `project-runtime-policy:<projectId>`，但必须只有一个真相源。本文推荐并入，因为用户看到的是一个项目级“团队运行策略”。

### 5.3 有效模型解析

```text
若 Agent 有显式覆盖
  → 使用 Agent 覆盖
否则若团队模式为 inherit
  → 读取本项目主控 Session 的实际模型
否则若团队模式为 fixed
  → 使用团队固定模型
否则
  → 阻断派发并显示原因
```

这不是“覆盖 → 主控 → 固定”的无条件三级回退。`inherit` 和 `fixed` 互斥；解析失败时禁止静默回退到某个系统默认值，否则用户看到的配置与实际执行会再次不一致。

主控模型必须从 Session projection 读取：

```ts
projection.values.modelSelection.next
  ?? projection.values.modelSelection.lastUsed
```

当投影为空、不可迁移或为 `migration-required` 时，UI 显示“模型未知”，Host 阻断继承模式的派发，并提示用户切换到团队固定模型。不能从聊天文本、Session 标题、Agent 元数据或历史日志猜模型。

### 5.4 Session 创建时序

当前安全边界尚未满足：

```text
sessionController.create({ workspaceId, agentPreset, sessionId })
  → resolveAgent()
  → 设置权限和角色 Prompt
  → 发送首条 prompt
```

模型选择必须插入为：

```text
Host 解析并校验模型
  → create Session（不含模型）
  → selectModel(session-only, persistDefault=false)
  → 读取投影确认 next 为所选模型
  → 写入 ModelSnapshot
  → 发送首条 prompt
```

现有 `selectModel()` 会调用 `agentDefaultModel.saveSelection()`，因此“先改默认再恢复”不可接受：它会有并发竞态，也会污染其他会话。推荐由 Session Controller 增加明确语义，例如：

```ts
selectModel({
  sessionId,
  provider,
  model,
  reasoningEffort,
  persistDefault: false,
})
```

若上游短期不能改动，团队模型编辑功能应继续保持未接入，只做只读模型展示；不能用绕过内部字段或全局默认值补偿。

### 5.5 模型冻结快照

首次派发和每次重试都重新解析模型，并将结果冻结到 SessionRecord：

```ts
interface ModelSnapshot {
  provider: string
  model: string
  reasoningEffort?: string
  source: 'agent-override' | 'orchestrator' | 'team-default'
  resolvedAt: string
  policyRevision: number
}
```

约束：

- 首条 prompt 前必须写入快照。
- 运行中不可静默换模型。
- UI 明确区分“当前运行模型”和“下一次派发模型”。
- 重试是否沿用同一模型由重试类型决定；新 Session 必须记录新的解析原因。
- Reviewer 可以覆盖模型，但只读权限与固定 Preset 不受模型配置影响。

### 5.6 模型目录与失败态

UI 应展示 Host 真实返回的 provider/model 目录，而不是客户端硬编码：

| 状态 | UI 表现 | 保存/派发行为 |
| --- | --- | --- |
| 目录读取成功 | 展示可路由 provider/model | 允许选择 |
| provider 不可用 | 标红并显示原因 | 禁止保存或禁止派发 |
| 主控投影为空 | 显示“模型未知” | `inherit` 阻断，提示切 `fixed` |
| `migration-required` | 显示迁移要求 | 阻断并记录原因 |
| 选定模型校验失败 | 回显错误，不落假值 | 不创建首条 prompt |

## 6. 并发、队列与写入隔离

### 6.1 当前并发事实

```text
Host 全局 activeWorkers()
  = 全部 Ticket 中持有槽位的 Assignment 数
maxConcurrentWorkers
  = 一个 Host 级配置，不按项目过滤
默认值
  = 1
```

因此当前“同项目串行”只是全局单 Worker 的副作用，不是项目策略保证。即使某项目只有一张 Ticket，也没有项目级 Writer 锁。

### 6.2 任务分支不等于工作目录隔离

当前任务分支约束能防止在错误分支直接提交，但分支切换使用的是同一项目 checkout。两个 Ticket 同时运行时会面临：

- 一个 Ticket 切换分支，另一个 Ticket 的未提交改动被带过去。
- 两个 Worker 同时写同一文件。
- Reviewer 读取 diff 时工作树已经变化。
- 测试结果对应的工作树不再是执行时的工作树。
- 一个 Ticket rebase/merge 影响另一个 Ticket 的 HEAD。

所以“有 `sa/<ticketId>` 分支”不能证明安全并行。必须同时提供独立 worktree/checkout 或项目级写锁。

### 6.3 推荐的并发模型

| 层级 | 字段 | 建议 |
| --- | --- | --- |
| Host 上限 | `maxConcurrentWorkers` | 继续保留，作为实例硬上限 |
| 项目 Actor 配额 | `projectMaxWorkers` | 项目内最多同时运行的 Assignment 数 |
| 项目 Writer 配额 | `projectMaxWriters` | 项目内最多同时写工作树的 Writer 数 |
| Ticket 内并发 | `ticketMaxWorkers` | 首期固定为 1，避免同一 Ticket 自相冲突 |
| 写入隔离 | `writeIsolationMode` | `project-lock` 或 `worktree` |
| 队列原因 | `waitingReason` | 区分全局槽、项目槽、Writer 锁、依赖、人工门禁 |
| 公平性 | `queuePolicy` | 首期按排队时间全局 FIFO，项目配额保证单项目不饿死其他项目 |

推荐安全顺序：

```text
第一阶段：全局 1，项目可视化只读
第二阶段：取消全局单 Worker 前，先实现项目写锁
第三阶段：同一项目最多 1 Writer，允许多个只读 Reviewer 在无 Writer 时运行
第四阶段：独立 worktree 后开放项目多 Writer
第五阶段：再评估自动推送、自动合并
```

在没有独立 worktree 时，不建议在 UI 中提供 `projectMaxWriters > 1` 的编辑项。可以先展示项目活跃数、项目队列、锁持有者和等待原因，让用户知道为什么没有并行。

### 6.4 写入隔离的目标约束

- 一个 Ticket 的 Worker、Reviewer、测试执行指向同一不可变工作树快照。
- 一个 Ticket 的分支、base、HEAD、worktree 路径写入 TicketRecord。
- Reviewer 只读访问同一快照，不自行切换到另一个目录。
- Writer 锁按项目根目录归一化，防止同一项目的符号链接或子目录绕过。
- 锁超时、Session 取消、Profile 重启后必须可恢复，不能永久死锁。
- 队列出队前必须重新检查策略、依赖、锁和版本，不能在锁外“先占后等”。
- 如果 worktree 不覆盖业务资产目录，应优先使用项目写锁，不能让资产继续落到共享 checkout。

## 7. 项目策略生效矩阵

| 策略 | 当前状态 | 运行时行为 | 后续建议 |
| --- | --- | --- | --- |
| `autonomy` | 已接入 | `manual/confirm/auto` 控制人工推进与自动决策 | UI 文案改为“项目推进模式”，避免把自动执行理解为全自动交付 |
| `requirementReviewMode` | 已接入并部分在线验证 | 自动派发或人工启动固定需求 Reviewer；SA-001/SA-002 已验证 | 安装最新包，补审核审计、取消收口和异常证据 |
| `codeReviewMode` | 已接入，代码审核待在线验证 | 自动派发或人工启动固定代码 Reviewer | 验证新 commit 后旧审核失效及固定 Reviewer 拒绝链路 |
| `autoTesting` | 已接入 | 控制测试阶段自动启动 | 显示上次实际触发的测试 run |
| `autoRetry` | 已接入 | 受最大次数和超时限制 | UI 展示重试预算已消耗/剩余 |
| `autoCommit` | 已接入 | 只允许在任务分支提交；关闭时阻断 Worker 提交 | 建议默认关闭，由项目显式开启；无写隔离时尤其如此 |
| `requireRequirementConfirmation` | 已接入 | 需求阶段通过后等待人工确认 | 与“审核通过”分开展示 |
| `requireFinalAcceptance` | 已接入 | 最后阶段通过后等待人工验收 | 与“Ticket 完成”分开展示 |
| `maxAttempts` | 已接入 | 控制 Ticket 执行次数 | 展示已用/上限 |
| `maxReviewRetries` | 已接入 | 控制审核返工轮次 | 展示当前返工轮次 |
| `maxTestRetries` | 已接入 | 控制测试失败返工轮次 | 展示当前测试轮次 |
| `timeoutMinutes` | 已接入 | 写入 Assignment deadline，到期释放槽 | 在 Ticket 卡显示剩余时间 |
| `maxConcurrentWorkers` | 已接入，但为 Host 全局 | 跨项目控制 Worker 槽 | 不要把项目队列误读成该项目的独立配额 |
| `autoPush` | 未接入，Host 拒绝启用 | 保存时抛出“尚未接入” | 继续保持不可编辑或 disabled |
| `autoMerge` | 未接入，Host 拒绝启用 | 保存时抛出“尚未接入” | 继续保持不可编辑或 disabled |
| 模型继承/覆盖 | 未接入 | capability 为 false | 先解决 Session-only 模型契约 |
| 项目 Worker 配额 | 未接入 | capability 为 false | 先做项目写锁/隔离 |
| 项目写入隔离 | 未接入 | 没有 project lock/worktree | P2 安全前置 |

### 7.1 推荐默认团队模板

| 设置 | 推荐默认 | 说明 |
| --- | --- | --- |
| 项目推进模式 | `confirm` | 关键推进仍由人确认 |
| 需求审核 | `automatic` | 审核节点永久存在，默认自动派发 |
| 代码审核 | `automatic` | 质量门禁不依赖用户记得点按钮 |
| 自动测试 | 开启 | 由正式运行证据决定结果 |
| 自动重试 | 开启 | 受次数和超时限制 |
| 任务内提交 | 关闭 | 无写隔离时默认不自动改仓库历史 |
| 自动推送 | 不可启用 | 尚无执行链路与独立审批 |
| 自动合并 | 不可启用 | 尚无冲突处理和人工审批 |
| 需求确认 | 开启 | 需求通过不等于需求已获人确认 |
| 最终验收 | 开启 | 最终交付必须人工验收 |
| 模型模式 | `inherit` | 默认跟随项目主控实际模型 |
| Agent 覆盖 | 空 | 仅在需要成本或能力差异时按角色设置 |
| 项目并发 | 只读显示 | 先落地写锁/worktree |

## 8. 看板信息架构与交互优化

### 8.1 当前 UI 的问题

当前 `TeamRuntimeSummary` 已经比旧版诚实，会显示：

- 实际运行 Worker / 全局上限。
- 全局队列数量。
- 同项目写入未隔离。
- worktree 隔离未启用。
- 成员列表与 Preset。
- 模型继承、角色覆盖、项目并发是否接入。

但仍存在以下交互问题：

1. “自动执行”按钮容易被理解成自动完成全部工作，实际仍有需求确认、独立审核和最终验收。
2. “成员与模型”只显示能力未接入，没有主控实际模型、下一次派发模型和运行中冻结模型。
3. “上限与并发”把可编辑的数字上限和不可编辑的全局并发说明混在一起，用户不清楚哪些值会真正影响运行。
4. 保存成功后没有“下一次派发何时生效”“哪些运行中 Session 不受影响”的反馈。
5. 策略弹窗同时承担运行摘要、配置编辑和能力说明，信息层级过重。
6. 顶部快捷切换只覆盖 `confirm ↔ auto`，`manual` 无法从快捷按钮进入，容易让用户以为三个模式等价。
7. 计数器没有上下文：全局 Worker 数可能受其他项目占用，但页面没有说明“本项目占用多少、其他项目占用多少、项目队列多少”。
8. 模型区没有“当前主控模型未知”与“已知但不可选择”的区别，无法指导用户下一步操作。

### 8.2 推荐顶部状态条

建议在看板标题下增加一条可扫描的“生效状态条”，不超过两行：

```text
推进：确认模式
审核：需求-自动 / 代码-自动
模型：继承主控（主控 deepseek-chat）
并发：全局 1/1 · 本项目运行 1 · 项目队列 2
写入：同项目未隔离
策略：revision 7 · 已保存 / 生效中
```

状态色语义：

- 绿色：已知且已生效。
- 蓝色：仅配置，等待下一次派发。
- 黄色：未知、未验证或运行中冻结值与配置不同。
- 红色：阻断或未接入。

### 8.3 `PolicyDialog` 的六组结构

推荐把当前三组/四组拆成团队运行摘要与五组设置，顺序按“先看运行事实，再改策略”组织：

#### 组 1：团队运行摘要

- 当前执行方式、需求/代码审核派发方式。
- 全局 Worker `workers / maxWorkers`、队列与等待原因。
- 同项目写入隔离、worktree 隔离和代码交付权限摘要。
- 只读运行事实与下方可编辑策略分开，避免把“已保存”误读成“已生效”。

#### 组 2：推进与审核

- 项目推进模式：手动 / 确认 / 自动。
- 每个模式的“会自动做什么、仍会停在哪里”。
- 需求审核：自动派发 / 人工启动。
- 代码审核：自动派发 / 人工启动。
- 固定 Reviewer 标签：`agent-requirement-reviewer · requirement-reviewer · read-only`。
- 需求确认、最终验收作为独立人工门禁展示。
- 增加“预计行为预览”，例如：`执行完成 → 自动派发代码 Reviewer → Eval → 等待最终验收`。

#### 组 3：模型路由

只读里程碑先展示：

- 主控 Session ID 与状态。
- 主控实际模型及来源：`next` / `lastUsed`。
- 主控模型未知、不可迁移或模型目录失败的原因。
- 团队模式：继承主控或固定模型。
- 当前团队固定模型。
- 每个 Agent 的有效模型、来源、是否被锁定。
- Reviewer 标记“固定只读，不因模型变化获得写权限”。

可编辑里程碑再增加：

- 按 Agent 的模型覆盖。
- reasoning effort。
- provider/model 可用性。
- 还原为继承/团队默认。
- 保存前显示影响范围：“影响下一次派发，运行中 2 个 Session 不变”。

#### 组 4：运行上限

只放真正可编辑、已被 Host 消费的字段：

- 最大执行次数。
- 最大审核返工次数。
- 最大测试返工次数。
- 会话超时。

每项显示当前已消耗值、上限和超限后的行为，而不是只显示数字框。

#### 组 5：并发与写入隔离

只读状态：

- Host 全局运行/上限。
- 本项目的 Assignment 数。
- 其他项目占用数。
- 本项目队列及等待原因。
- 当前 Writer 锁持有者。
- 隔离模式：`none` / `project-lock` / `worktree`。
- 任务分支与工作目录一致性状态。

只有在 Host capability 为 true 时才出现项目配额编辑。没有隔离时，应明确写“提高并发会修改同一工作树，当前已禁用”。

#### 组 6：代码交付权限

- 任务分支提交。
- 推送。
- 合并。
- 自动推送/自动合并标注未接入。
- 展示“审核通过不自动等于可推送/可合并”。
- 每次权限变化显示会让哪些 Ticket 的 Policy 版本失效。

### 8.4 运行时反馈与错误文案

保存后不建议只显示 toast。应在弹窗和顶部状态条同时展示：

```text
策略 revision 8 已保存
下一次派发生效：需求审核、代码审核、模型路由
运行中不变：2 个 Session（启动时模型快照）
需要处理：本项目写入未隔离，项目并发仍为 1
```

错误提示应可行动：

| 错误 | 推荐提示 |
| --- | --- |
| 策略 revision 冲突 | “设置已被其他会话更新。重新读取后合并，不要直接覆盖。” |
| 主控模型未知 | “尚未读取到本项目主控的实际模型。可先发送一条主控消息，或切换为团队固定模型。” |
| 模型不可用 | “provider/model 当前不可路由。请重新选择或恢复继承。” |
| 自动推送未接入 | “此能力尚未接入，保存不会改变实际行为。” |
| Worker 槽已满 | “全局 Worker 已满，等待全局槽；不是项目配额限制。” |
| 项目写锁等待 | “同项目已有 Writer 持有工作树，等待其结束或取消。” |
| Reviewer 身份不匹配 | “该审核只能由固定 Reviewer 在当前审核步骤提交。” |

### 8.5 Ticket 详情中的模型与审核信息

推荐在 Ticket 详情增加一个“本次执行快照”区域：

```text
策略 revision：8
执行 Agent：agent-developer
实际模型：inherit(orchestrator) → provider/model
需求审核：agent-requirement-reviewer · read-only · PASS
代码审核：agent-code-reviewer · read-only · 待派发
Writer 槽：本 Ticket 持有
工作目录：worktree 路径或 shared project root
```

点击 Session 时，展示冻结模型与当前主控模型是否不同。这样用户能区分“下次会切换”和“本次运行没有切换”。

## 9. 共享 API 与数据模型建议

### 9.1 SessionController 端口扩展

```ts
interface SessionControllerPort {
  create(request: Record<string, unknown>): Promise<{ sessionId: string; agentPreset?: string }>
  resolveAgent(sessionId: string): Promise<{ agent?: AgentHandle; error?: { code: string } }>
  rename(request: Record<string, unknown>): Promise<unknown>
  cancel(request: Record<string, unknown>): Promise<unknown>
  // 仅在上游提供安全语义后接入
  modelCatalog(): Promise<ModelCatalog>
  selectModel(request: SessionModelSelection & { persistDefault: false }): Promise<ModelSelection>
  projections(sessionId: string): Promise<SessionProjectionView>
}
```

在 `selectModel()` 没有 `persistDefault: false` 或等价语义前，不要把 `modelCatalog` 和可编辑覆盖设为 capability true。

### 9.2 项目策略扩展

```ts
interface ProjectRuntimePolicy {
  teamModelMode: 'inherit' | 'fixed'
  teamModel?: ModelSelection
  agentModelOverrides?: Record<string, ModelSelection>
  projectMaxWorkers?: number
  projectMaxWriters?: number
  writeIsolationMode?: 'none' | 'project-lock' | 'worktree'
  revision: number
}
```

约束：

- 所有字段继续走 `expectedRevision` CAS。
- `projectMaxWriters` 在 `writeIsolationMode=none` 时不能大于 1。
- Agent 覆盖必须有明确来源和“恢复继承”操作。
- 删除覆盖与显式选择同一模型是不同语义，UI 要区分。
- 策略修改不得改变 Reviewer 的只读身份约束。

### 9.3 WorkspaceCapabilities 扩展

只读阶段建议增加：

```ts
interface WorkspaceCapabilities {
  roleModelOverride: boolean
  orchestratorModelInheritance: boolean
  autoPush: boolean
  autoMerge: boolean
  projectWorkerLimit: boolean
  modelCatalog: boolean
  orchestratorModelRead: boolean
  projectWriteIsolation: boolean
}
```

能力位必须由 Host 根据真实执行路径返回，不能由客户端根据“字段存在”或“开关可点”推断。

### 9.4 视图字段建议

`SuperagentWorkspaceView` 增加：

```ts
interface TeamRuntimeView {
  orchestrator: {
    sessionId: string
    status: string
    model?: ModelSelection
    modelSource?: 'next' | 'lastUsed'
    modelError?: string
  }
  modelCatalog: {
    providers: { id: string; models: { id: string; reasoningEfforts?: string[] }[] }[]
    unavailableReason?: string
  }
  concurrency: {
    globalWorkers: number
    globalMaxWorkers: number
    projectWorkers: number
    otherProjectWorkers: number
    projectQueue: number
    writerLock?: { ticketId: string; sessionId: string; acquiredAt: string }
    isolationMode: 'none' | 'project-lock' | 'worktree'
  }
  policyRevision: number
  savedAt: string
  effectiveAt?: string
}
```

`SessionView` 增加 `modelSnapshot`，`TicketView` 增加 `policyRevision` 与 `writeSnapshot`。所有字段都应是可选，以兼容存量数据；缺字段显示“未知”，不能伪造默认值。

## 10. 实施顺序与验收标准

### 10.1 里程碑 A：审核在线复验

交付内容：

- 安装包版本与 SHA256 证据。
- Profile 完整重启记录。
- 新建受控 Ticket 的自动需求审核、人工代码审核、自动代码审核证据。
- Reviewer Agent、Preset、权限、Session 生命周期记录。
- 新 commit 导致旧审核失效的证据。
- 失败场景：非当前阶段审核、非固定 Reviewer、执行 Agent 自审均被拒绝。

通过标准：

- UI 显示的策略模式与实际事件一致。
- Reviewer 无法写业务资产或执行 Git 写操作。
- 人工启动不会写 PASS，也不会代替最终验收。
- 审核事件能解释为什么派发、为什么排队、为什么被拒绝。

### 10.2 里程碑 B：只读模型可观测

交付内容：

- Session Controller 端口扩展为模型目录、投影读取。
- Host 读取主控 `next ?? lastUsed`。
- 看板显示主控实际模型、未知原因和下一次派发状态。
- 只显示真实模型，不开放编辑覆盖。

通过标准：

- 主控投影为空时显示未知并阻断 `inherit`。
- 模型目录失败有可读原因。
- 运行中模型快照不被策略刷新改变。
- 没有调用会修改全局默认模型的接口。

### 10.3 里程碑 C：安全团队模型路由

交付内容：

- `inherit` / `fixed` 两种互斥模式。
- 按 Agent 显式覆盖。
- 派发前解析、Session-only 选择、投影校验、ModelSnapshot。
- 重试时重新解析并记录来源。
- Reviewer 模型可覆盖但权限不可变。

通过标准：

- 切换团队模型不改变普通会话的全局默认模型。
- 两个并发派发的模型选择不会互相污染。
- Session 首条 prompt 前模型已冻结。
- 投影失败时 Ticket 阻断并给出原因。
- 任何路径都不会从聊天文本推断模型。

### 10.4 里程碑 D：项目并发与写锁

交付内容：

- 项目 active/queue 指标。
- 项目 Writer 锁或独立 worktree。
- 项目配额 capability。
- 队列等待原因和锁持有者展示。
- 取消、超时、重启后的锁恢复。

通过标准：

- 同项目两个写 Ticket 不会共享同一可变工作树。
- Reviewer 看到的工作树与被执行审计的 commit 一致。
- 全局 Worker 占满与项目 Writer 占用显示为不同原因。
- 项目配额不能突破 Host 全局上限。
- 锁释放后能继续排队 Ticket，且不会重复派发。

### 10.5 里程碑 E：交付权限

自动推送和自动合并保持关闭，直到以下能力全部具备：

- 明确 Mandate 与可撤销授权。
- 任务分支和 base/HEAD 校验。
- 冲突检测、重试与失败补偿。
- Reviewer 通过记录绑定当前 commit。
- 人工最终验收或明确的项目 Policy。
- 推送/合并审计事件可追溯。

## 11. 测试方案

### 11.1 审核测试

- 自动需求审核：执行完成后只派发固定需求 Reviewer。
- 人工需求审核：执行完成后停在待审核，点击后只派发 Reviewer。
- 自动代码审核与人工代码审核的混合配置。
- 非当前阶段启动审核失败。
- 执行 Agent 尝试提交审核失败。
- Reviewer Preset/Agent 不匹配失败。
- Reviewer 提交后不能覆盖结论。
- 新 commit 使旧代码审核 stale。
- Reviewer 只读权限不能运行 commit/push/merge/branch。

### 11.2 模型测试

- `inherit` 读取主控 `next`；`next` 为空时读取 `lastUsed`。
- 两者都为空时阻断，不猜测。
- `fixed` 使用团队模型。
- Agent 覆盖优先于团队模式。
- 非法 provider/model 阻断且不发送首条 prompt。
- `selectModel` 失败时不产生运行中 Assignment。
- 两个 Session 并发选择不同模型，不修改全局默认。
- 运行中策略切换不改变当前 Session 快照。
- 重试时模型来源和快照版本正确。

### 11.3 并发与写入测试

- 全局 Worker 上限为 1 时跨项目排队。
- 项目上限存在时不同项目可以公平出队。
- 无写隔离时禁止同项目第二个 Writer。
- 项目写锁按规范化绝对路径生效。
- 锁持有者取消、超时、Session 结束后释放。
- Profile 重启恢复锁与 deadline。
- 项目队列显示区分全局槽、项目槽、Writer、依赖和人工门禁。

### 11.4 UI 测试

- 策略保存后 revision 递增，刷新可读回。
- CAS 冲突不覆盖他人的新配置。
- 模型未知、模型不可用、未接入有独立状态。
- 运行中快照与下一次派发值不同时同时显示。
- 不可用的自动推送/自动合并不产生可保存的假开关。
- 快捷推进按钮不会把 `manual` 偷偷切换成其他模式。
- 移动端/窄屏下团队运行摘要与五组策略共六组仍可阅读，关键状态不被折叠隐藏。

### 11.5 静态验证

实现阶段完成后执行：

```powershell
cd code
pnpm verify
node tools/check-docs.mjs
```

通过标准：

- 单元测试、类型检查、构建、client 检查、theme token 检查和 docs 检查全部通过。
- 不因模型接入改变既有 Session 创建请求的业务字段。
- 文档预算与模块规格检查通过。
- 不新增第二条业务资产真相源，也不绕开 Workbench 写入协议。

## 12. 风险、边界和需要确认的产品决策

### 12.1 已明确的风险

1. `selectModel()` 修改全局默认模型是接入 Agent 覆盖的硬前置条件。
2. 没有写入隔离时提高项目并发会产生工作树覆盖和审核对象漂移。
3. 主控模型投影可能为空或不可迁移，必须允许阻断而不是猜测。
4. 运行中 Session 不可静默换模型，否则审核证据和复现性失效。
5. 审核通过、需求确认与最终验收必须分别表达，不能合并成“自动交付”。
6. Reviewer 只读权限不能因模型覆盖或项目策略改变。
7. 自动提交默认开启与“无写隔离”同时存在时会扩大仓库变更风险，建议把默认值改为关闭并由项目显式开启。

### 12.2 需要产品确认的问题

1. Reviewer 是否允许显式覆盖模型，还是只允许继承主控或团队固定模型；本文建议允许模型覆盖但不允许权限放宽。
2. 主控模型未知时，是要求用户先打开主控并发送消息，还是直接建议切换为团队固定模型；本文建议两者都给出一键入口。
3. 团队固定模型是项目级还是工作区级共享配置；本文推荐项目级，避免成本边界和项目策略互相污染。
4. 项目并发配额按 Writer 计数，还是按所有 Assignment 计数；本文推荐全局按 Assignment，项目层分别统计 Actor 与 Writer。
5. worktree 是否覆盖 `workspace/` 业务资产；如果覆盖不足，应先使用项目写锁，不能直接开放项目多 Writer。
6. `autoCommit` 默认值是否改为 false；本文建议改为 false，特别在当前共享 checkout 架构下。
7. 项目主控实际模型不可读时，看板应阻断整个团队派发，还是只阻断 `inherit` 模式；本文推荐只阻断 `inherit`，固定模型仍可运行。

## 13. 本轮未验证项

- 最新包已安装到 3094，六个构建产物 SHA256 匹配，取消终态文案已在线复验；当前最新 `review.dispatch-started` 修复尚未通过安装后新建 Ticket 复验。
- 超时释放、错误 Reviewer 身份拒绝与代码审核新 commit 失效尚未在真实 Ticket 上验证。
- 真实主控 Session 的模型 projection 返回值和 `selectModel()` 行为。
- 模型目录当前可路由的 provider 与失败 provider。
- `dsh-api-session-controller` 在目标实例上的全局默认模型副作用。
- 项目级写入隔离、项目 Worker 配额、自动推送和自动合并的实际执行链路。

在上述项目获得证据前，看板应明确显示“未验证”或“未接入”，不能用保存成功的配置结果代替运行时证据。