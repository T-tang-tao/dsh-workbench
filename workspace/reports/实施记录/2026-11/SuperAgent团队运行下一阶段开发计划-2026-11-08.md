---
title: SuperAgent 团队运行下一阶段开发计划
status: draft
created: 2026-11-08
branch: feat/datagov-p0
scope: SuperAgent 独立审核、模型路由、项目并发、写入隔离与自动交付门禁
---

# SuperAgent 团队运行下一阶段开发计划

## 1. 计划结论

本阶段不继续堆叠“看起来可配置、实际未生效”的开关，而是按以下顺序补齐运行契约：

1. 先用最新安装包完成独立审核的在线证据闭环。
2. 再开放只读模型可观测，确认真实的主控模型、角色模型和来源。
3. 在 Session-only 模型选择可验证后，接入团队模型路由。
4. 在项目配额、写入隔离和恢复语义可验证后，再开放项目级并发。
5. 自动推送与自动合并继续保持关闭，直到 Mandate、commit 绑定审核、冲突处理和审计形成闭环。

目标优先级固定为：

```text
Agent 显式覆盖 → 跟随主控实际模型 → 团队默认模型
```

任何一级解析失败都必须显式阻断并说明原因，禁止从聊天文本猜测模型，禁止静默回退到“看起来相似”的模型，禁止为了设置角色模型而修改普通会话的全局默认模型。

## 2. 当前基线

截至 2026-11-08，最近一次全量验证结果为：

- 86 个测试文件、847 条测试通过。
- typecheck、build、client、theme tokens 与 docs 检查通过。
- `code/docs` 为 2,284 / 2,400 行；`workspace/docs` 为 5,386 / 5,400 行。
- 分支：`feat/datagov-p0`。
- 基线提交：`ac2e244`。

已经实现并经源码与单测确认的能力：

- 独立审核节点永久存在，不能被关闭、删除或跳过。
- `automatic` 在执行完成后自动派发固定 Reviewer。
- `manual` 停在审核节点，由用户点击“启动独立审核”。
- Reviewer 固定为 `agent-requirement-reviewer` / `requirement-reviewer` 与 `agent-code-reviewer` / `code-reviewer`，权限强制 `read-only`。
- 审核派发支持槽满排队、释放槽补派、失败转 `BLOCKED`、取消态清理和 `review.dispatch-started` 审计。
- 看板已有团队运行摘要、推进与审核、模型路由、运行上限、并发与写入隔离、代码交付权限六组信息。
- 全局 `maxConcurrentWorkers` 已生效；项目级并发、Writer 锁、worktree、角色模型覆盖、主控模型继承、自动推送和自动合并均未接入。

仍未完成或尚未证明的边界：

- 最新安装包安装后尚未通过新建 Ticket 验证 `review.dispatch-started` 在线闭环。
- 超时释放槽位、错误 Reviewer 身份/Preset/Assignment/Session 拒绝目前只有单测覆盖。
- `SessionControllerPort` 只有 `create()`、`resolveAgent()`、`rename()`、`cancel()`，没有模型目录和模型投影读取。
- 上游 `selectModel()` 会同时保存全局默认模型，不能直接用于 Supervisor 角色 Session。
- 当前并发只有 Host 全局上限，跨项目统一统计；没有项目配额、同项目 Writer 锁或任务 worktree。

## 3. 目标与非目标

### 3.1 本阶段目标

- 用安装后在线证据证明独立审核链路真实可用。
- 让用户看清实际运行模型、来源、未知原因和下一次派发状态。
- 以 Session-only 方式实现安全的团队模型路由。
- 为同项目并发写入建立可恢复的隔离边界。
- 明确自动交付的能力门禁与审计前置条件。

### 3.2 非目标

- 不开放“自我审核”作为可选开关。
- 不让 Reviewer 获得业务资产写入、Git 写入或最终验收权限。
- 不在模型未知时伪造继承结果。
- 不在没有 Writer 隔离时把全局并发调高并声称项目可并行写。
- 不在缺少 Mandate、当前 commit 审核和冲突补偿时开放自动推送或自动合并。
- 本计划不直接修改已经冻结的需求正文或产品文档状态。

## 4. 实施原则

- **先证据、后开关**：UI 可以编辑某项能力前，Host 必须先具备执行契约和失败收口。
- **默认安全**：模型未知时阻断；写入隔离不可用时同项目 Writer 最大为 1；自动交付默认关闭。
- **单一真相源**：运行态以 Host 记录为准，客户端不根据策略字段推断能力是否支持。
- **快照不可漂移**：派发时冻结模型和策略快照，运行中的 Assignment 不因项目策略刷新而改变。
- **可恢复**：取消、超时、宿主重启、派发失败都必须释放相关并发与写入资源。
- **TDD**：每项先写失败测试，再做最小实现；只有完整验证与在线验收后才能更新能力矩阵。

## 5. 里程碑 A：审核在线证据闭环

### A1. 建立可重复的安装与重启验收记录

**目标文件**

- `workspace/reports/实施记录/2026-11/SuperAgent团队运行配置生效与看板优化实施报告-2026-11-08.md`
- `code/docs/modules/superagent.md`
- `code/docs/implementation-progress.md`

**执行内容**

- 记录安装包路径、版本、SHA256、Profile 路径、端口和完整重启时间。
- 记录安装前后插件包内容差异，避免把旧包行为写成新包证据。
- 在 `test` Profile（3094）完整重启，不使用热重载代替进程重启。

**验收标准**

- 安装包 SHA256 与构建产物一致。
- 重启记录能对应到确定的包版本。
- 文档明确写出验证时间和当前 commit。

### A2. 新建受控 Ticket 验证审核派发

**验证场景**

- 自动需求审核。
- 人工启动代码审核。
- 自动代码审核。
- Worker 槽满时的审核排队。
- 槽位释放后的审核补派。
- 取消 Ticket 后不存在 `RUNNING` Assignment/Session 残留。

**必须记录的字段**

- Ticket、Assignment、Session、Reviewer Agent、Preset、权限。
- `review.dispatch-started`、`review.dispatch-queued`、`ticket.queued` 等事件。
- 审核结论是否写入、是否被误当作最终验收。

**验收标准**

- UI 显示的策略模式与实际事件一致。
- Reviewer 无法写业务资产或执行 Git 写操作。
- 人工启动审核只表示“开始独立审核”，不写 PASS，也不代替最终验收。
- 取消后看板、Ticket 详情和底层台账都没有活动 Assignment/Session 残留。

### A3. 验证危险路径与超时恢复

**失败测试/在线场景**

- 非当前阶段启动审核必须拒绝。
- 执行 Agent 自审必须拒绝。
- 错误 Reviewer Agent、Preset、Assignment 或 Session 必须拒绝。
- Assignment 超时必须结束 Session 并释放槽位。
- 原子写失败时不得错误补队列。
- 宿主重启后遗留 Assignment/Session 必须收口。

**目标文件**

- `code/packages/superagent/tests/policyReviewService.test.ts`
- `code/packages/superagent/tests/cancel.test.ts`
- `code/packages/superagent/tests/queue.test.ts`
- `code/packages/superagent/src/host/service.ts`
- `code/packages/superagent/src/host/recovery.ts`

**通过标准**

- 拒绝原因可通过事件和 UI 追溯。
- 超时释放后下一条排队 Ticket 能继续执行。
- 取消、超时或重启不会造成永久槽位泄漏。
- 在线证据与单测证据分开记录，不把安装前 Ticket 结果冒充新版本结果。

## 6. 里程碑 B：模型只读可观测

### B1. 扩展 Session Controller 只读端口

**目标文件**

- `code/packages/superagent/src/host/runtime.ts`
- `code/packages/superagent/src/host/index.ts`
- `code/packages/superagent/tests/runtime.test.ts`

**建议接口**

```ts
interface ModelOption {
  modelId: string
  label: string
  reasoningEfforts?: string[]
}

interface ModelSelectionView {
  modelId: string
  reasoningEffort?: string
  source: 'current' | 'next' | 'last-used' | 'unknown'
  resolvedAt: string
}

interface SessionControllerPort {
  listModels(): Promise<ModelOption[]>
  readModelSelection(sessionId: string): Promise<ModelSelectionView | { unknownReason: string }>
}
```

实际适配层可以读取 `next ?? lastUsed` 投影，但 SuperAgent 只依赖自己的端口契约，不把 DSH 内部对象直接泄露到客户端。

**失败测试**

- 模型目录读取失败时返回可读原因。
- 主控 Session 不存在时返回 `unknown`，不得猜测默认模型。
- 读取投影不能调用任何会修改全局默认模型的接口。

**验收标准**

- Host 能区分“模型目录不可用”“主控模型未知”“投影读取失败”。
- 现有 `create()` 请求不新增未经支持的 `modelId` 或 `model` 字段。
- 所有读取失败均有结构化错误码或原因。

### B2. 看板展示真实模型状态

**目标文件**

- `code/packages/superagent/src/shared/api.ts`
- `code/packages/superagent/src/host/service.ts`
- `code/packages/superagent/src/client/BoardPanel.tsx`
- `code/packages/superagent/src/client/styles.css`
- `code/packages/superagent/tests/policyView.test.ts`

**UI 内容**

- 主控实际模型。
- 模型来源：当前、下一次、最近使用或未知。
- 原因：目录不可用、Session 不存在、投影为空或适配器失败。
- 下一次 Agent 派发将使用“继承 / 固定 / 未知”中的哪一种解析结果。

**验收标准**

- 本里程碑只读，不提供模型编辑入口。
- 主控模型未知时明确显示阻断原因，不显示假值。
- 策略刷新不会改变已运行 Assignment 已冻结的模型快照。

## 7. 里程碑 C：安全团队模型路由

### C1. 扩展项目策略与 Assignment 快照

**目标文件**

- `code/packages/superagent/src/shared/api.ts`
- `code/packages/superagent/src/host/schema.ts`
- `code/packages/superagent/src/host/service.ts`
- `code/docs/data-model.md`

**建议模型**

```ts
interface ModelRef {
  modelId: string
  reasoningEffort?: string
}

interface ModelRoutingPolicy {
  mode: 'inherit' | 'fixed'
  fixed?: ModelRef
  agentOverrides: Record<string, ModelRef>
}

interface ModelSnapshot {
  requested?: ModelRef
  resolved?: ModelRef
  source: 'agent-override' | 'orchestrator' | 'team-default'
  policyRevision: number
  resolvedAt: string
}
```

**约束**

- `inherit` 与 `fixed` 互斥。
- Agent 显式覆盖优先级最高。
- `fixed` 必须引用模型目录中实际存在的模型。
- Reviewer 可以覆盖模型，但不得改变 `read-only` 权限。
- Assignment 保存派发时快照；重试时重新解析并记录新旧来源。

### C2. 实现 Session-only 模型选择

**目标文件**

- `code/packages/superagent/src/host/runtime.ts`
- `code/packages/superagent/src/host/dispatch.ts`
- `code/packages/superagent/tests/runtime.test.ts`
- `code/packages/superagent/tests/queue.test.ts`

**实现要求**

- 禁止直接调用会修改全局默认模型的 `selectModel()`。
- 使用适配器提供的 Session-only 选择路径，例如模型选择事件加首条 prompt 前拦截。
- 在首条 prompt 发出前冻结模型与推理档位；失败则 Session 不得进入有效 `RUNNING`。
- 两个并发 Session 的模型选择不得互相污染。
- 重启时用 Assignment 快照核对实际 Session 模型；不一致则阻断并要求重试。

**失败测试**

- 主控模型未知时 `inherit` 必须阻断。
- `fixed` 模型不存在时必须在创建 Session 前阻断。
- Session 选择器不可用时对应 capability 必须为 false。
- Reviewer Session 即使使用覆盖模型，权限仍保持 `read-only`。
- 重试改变模型时必须写入审计事件，不静默替换。

### C3. 开放模型路由 UI

**目标文件**

- `code/packages/superagent/src/client/BoardPanel.tsx`
- `code/packages/superagent/src/client/store.ts`
- `code/packages/superagent/src/client/labels.ts`
- `code/packages/superagent/tests/policyView.test.ts`
- `code/packages/superagent/tests/storeStaleResponses.test.ts`

**UI 结构**

- 团队默认：跟随主控或固定模型。
- Agent 覆盖：按角色展示当前解析结果与来源。
- Reviewer 绑定：显示固定只读身份与模型。
- 未保存保护、revision/CAS 冲突和保存后重读。
- 未知原因与具体修复动作。

**验收标准**

- 切换团队模型不改变普通会话的全局默认模型。
- 保存成功不等于已生效；看板分别显示“已保存”和“下一次派发生效”。
- 并发派发不会串用彼此模型。
- Ticket 详情可看到实际模型快照和策略版本。

## 8. 里程碑 D：项目并发与写入隔离

### D1. 让等待原因可解释

**目标文件**

- `code/packages/superagent/src/shared/api.ts`
- `code/packages/superagent/src/host/board.ts`
- `code/packages/superagent/src/host/service.ts`
- `code/packages/superagent/src/client/BoardPanel.tsx`

**建议字段**

```ts
type QueueReason = 'GLOBAL_SLOT' | 'PROJECT_QUOTA' | 'WRITER_LOCK' | 'UNKNOWN'
```

**验收标准**

- 全局 Worker 占满、项目配额占满、Writer 锁占用显示为不同原因。
- 队列位置、持有者、等待时长和下一次补派条件可追溯。
- 不同项目公平出队，不被单项目持续插队饿死。

### D2. 实现项目配额

**目标文件**

- `code/packages/superagent/src/shared/api.ts`
- `code/packages/superagent/src/host/service.ts`
- `code/packages/superagent/tests/queue.test.ts`

**失败测试**

- 项目配额达到上限时第二个 Writer 排队。
- 项目配额不能突破 Host 全局上限。
- Reviewer 不计入 Writer 配额，但仍受全局 Session/Worker 资源上限约束。
- 取消、超时或重启后项目配额恢复。

**验收标准**

- 设置面板只在 `projectWorkerLimit` capability 为 true 时开放编辑。
- 项目配额默认安全值不超过 1，除非写入隔离已启用并通过测试。

### D3. 建立同项目 Writer 锁或任务 worktree

**推荐顺序**

1. 先实现项目级 Writer 锁，保证同项目写任务最大并发为 1。
2. 再评估每个 Ticket 独立 worktree；worktree 必须固定 base ref、任务分支、清理规则和冲突回收。
3. Reviewer 不抢 Writer 锁，只读取已审计 commit 或快照。

**必须覆盖**

- 项目路径规范化。
- 获取、续租、释放和超时。
- 取消与宿主重启恢复。
- 锁持有者展示。
- 获取失败时 Assignment 不得进入 `RUNNING`。
- 第二个 Writer 只排队，不创建有效 Session。

**验收标准**

- 没有隔离时同项目 Writer 最大为 1。
- Reviewer 看到的 commit 与执行审计的 commit 一致。
- 锁释放后排队 Ticket 能继续，且不会重复派发。
- 失败原因和补偿动作可在看板与事件中追溯。

## 9. 里程碑 E：自动交付门禁

自动推送、自动合并继续保持关闭，直到以下事项全部具备：

- 用户明确授予且可撤销的 Mandate。
- 任务分支、base/HEAD 和远端校验。
- Reviewer 通过记录绑定当前 commit。
- 冲突检测、重试、拒绝和失败补偿。
- 人工最终验收或明确的项目 Policy。
- 推送与合并审计事件可完整追溯。
- 变更在审核后发生时必须自动使审核失效。

达到门禁后可先开放一个受控项目试点；未达到前，UI 只显示未接入原因和所需前置能力，不提供假开关。

## 10. TDD 执行顺序

每项按以下节奏执行：

1. 在对应测试文件写失败测试，确认测试因契约缺失而失败。
2. 只实现让该测试通过的最小代码。
3. 运行相关测试；不通过则修正实现，不放宽断言。
4. 补异常路径：取消、超时、重启、并发、错误身份、陈旧 revision。
5. 更新模块规格与能力矩阵，确保文案不超过实际能力。
6. 执行完整 `pnpm verify`。
7. 安装到 `test` Profile（3094），完整重启后做在线验收。

建议定向命令：

```powershell
cd code
pnpm exec vitest run packages/superagent/tests/runtime.test.ts
pnpm exec vitest run packages/superagent/tests/queue.test.ts
pnpm exec vitest run packages/superagent/tests/policyReviewService.test.ts
pnpm exec vitest run packages/superagent/tests/policyView.test.ts
pnpm exec vitest run packages/superagent
pnpm verify
```

## 11. 交付顺序与检查点

| 顺序 | 交付物 | 停止条件 | 用户检查点 |
| --- | --- | --- | --- |
| 1 | 审核在线闭环证据 | 任一结论、身份或取消残留无法解释 | 确认自动/人工审核和超时恢复 |
| 2 | 只读模型投影 | 主控模型未知时仍可能被猜测或继承 | 确认看板模型状态 |
| 3 | Session-only 模型路由 | 可能污染全局默认模型或并发 Session | 确认 Agent 覆盖与继承语义 |
| 4 | 项目配额 + Writer 锁 | 同项目写任务仍可能共享可变工作树 | 确认并发和隔离 |
| 5 | 自动交付门禁 | Mandate、commit 审核或补偿缺失 | 决定是否进入受控试点 |

每个检查点完成后停止，提交证据、改动文件、测试结果和未验证项，等待用户确认后再进入下一阶段。

## 12. 风险与待确认决策

### 12.1 已知风险

- DSH 上游模型选择 API 可能变化；SuperAgent 必须依赖自己的适配端口。
- 主控模型投影可能为空或在运行中变化，必须显式显示未知和快照。
- 仅靠全局并发值无法保证同项目写入安全。
- 项目级队列若只按时间排序，可能造成单项目饥饿。
- worktree 会增加磁盘、清理和冲突处理成本。
- 自动推送和自动合并会把代码错误直接扩大为远端副作用，必须保持关闭。

### 12.2 需要产品确认

- 团队默认模型与 Agent 覆盖是否允许按项目分别配置。
- Reviewer 是否强制“跟随主控”，还是允许固定为更强模型。
- 项目配额默认值是否固定为 1，何时允许提升。
- Writer 锁与 worktree 选择哪一种作为首个生产方案。
- 受控自动交付试点是否要求每次人工最终验收。

## 13. 完成定义

本阶段只有同时满足以下条件才能标记完成：

- 最新安装包上的审核派发、排队、超时、取消和拒绝路径均有在线证据。
- 主控模型与 Agent 实际模型可在看板查看来源和未知原因。
- 团队模型切换不会修改普通会话全局默认模型，不会污染并发 Session。
- 同项目写入在隔离不可用时严格串行，在隔离可用时经过并发与恢复测试。
- 自动推送与自动合并仍默认关闭，或已通过 Mandate、commit 审核、冲突处理和审计门禁。
- `pnpm verify` 通过，文档预算与机检通过。
- 能力矩阵、UI 文案、事件记录和真实验证证据一致。
