---
title: SuperAgent 团队运行配置生效与看板优化实施报告
type: implementation-report
status: implemented
created: 2026-11-08
updated: 2026-11-08
scope: review-policy-team-runtime-ui
---

# SuperAgent 团队运行配置生效与看板优化实施报告

## 1. 结论

本轮把原“自我审核”统一为**团队独立审核**，并修正了“配置保存了但没有生效”的核心语义问题。

已落地：

- 需求审核和代码审核节点永久保留，不能再通过策略关闭、删除或跳过。
- `automatic` 表示执行完成后自动派发 Reviewer；`manual` 表示停在审核节点，等待用户点击“启动独立审核”。
- 人工启动只派发 Reviewer，不等于审核通过、阶段验收或最终验收。
- Reviewer 固定为需求 `agent-requirement-reviewer` / `requirement-reviewer` 和代码 `agent-code-reviewer` / `code-reviewer`，审核会话强制 `read-only`。
- 固定 Reviewer 绑定按 Host 上报成员的 `agentId + preset + enabled + assignable` 判断；缺失时显示“未绑定 · 请启用固定 Reviewer”，避免把静态 ID 伪装成可派发能力。
- `automatic` 下固定 Reviewer 不可用时，界面直接阻止保存；服务端派发失败则把 Ticket 收口为 `BLOCKED`，不留下“已保存、看似可重试、实际无法派发”的活动审核状态。
- 旧布尔审核配置自动迁移，新保存请求拒绝旧字段，避免两套审核语义并存。
- 看板“项目策略”收口为“团队运行设置”，按团队运行摘要、推进与审核、模型路由、运行上限、并发与写入隔离、代码交付权限六组组织，并明确展示未接入能力。

仍明确未接入：

- 按 Agent 或角色覆盖模型。
- 默认继承主控实际模型。
- 项目级并发配额。
- 同项目并行写入安全隔离。
- 自动推送、自动合并。

本轮已完成源码实现、静态验证、最新包打包安装、`test` Profile 在线 UI 验收和真实 Ticket 的部分运行链路验证：SA-001 验证人工启动固定需求 Reviewer，SA-002 验证自动派发、Worker 槽满排队及释放槽后的补派；两个 Ticket 的 `reviews` 均为空，没有把“启动审核”伪装成“审核通过”。最新包已安装到 3094，六个构建产物 SHA256 全部匹配；取消任务终态文案已在线复验。最新 `review.dispatch-started` 修复尚未在安装后通过新建 Ticket 再次在线闭环，超时释放及错误 Reviewer 身份拒绝仍只有单测覆盖。

## 2. 问题与根因

### 2.1 “配置没生效”不是单一开关问题

原设置把三种不同事实混在一个层面表达：

1. **已经消费的配置**：例如 `maxConcurrentWorkers`、尝试次数、超时。
2. **只在部分路径生效的配置**：例如自动审核、自动测试、自动推进。
3. **只有字段没有执行契约的配置**：例如角色模型、主控继承、项目级并发、自动推送、自动合并。

这会导致用户看到控件并保存成功，却无法从任务实际动作判断配置是否生效。

### 2.2 旧审核布尔字段混淆了“存在”和“派发”

旧字段 `autoRequirementReview` / `autoCodeReview` 同时承载两种含义：

- 需不需要独立审核；
- 审核是否自动开始。

关闭字段后，部分新计划可能不再生成审核节点；已有审核节点又可能被门禁挡住。结果看似“审核配置不生效”，实际是“节点存在性”和“派发时机”没有拆开。

正确模型应是：

- **独立性**：审核节点始终存在，不能关闭。
- **时机**：仅决定自动派发还是人工启动。
- **结论**：由 Reviewer 提交，并经 Host 的 Eval、门禁和人工验收链路消费。

### 2.3 未接入能力不能显示成可编辑开关

角色模型、项目并发、自动推送和自动合并缺少宿主执行契约。若 UI 先提供开关，只会产生“保存成功但不执行”的假配置。本轮因此采用能力矩阵：能执行的才允许编辑，不能执行的只显示原因和后续依赖。

### 2.4 自动派发还存在三个运行态缺口

审核语义和保存契约修正后，自动派发仍可能停在错误状态，根因不止一个：

1. `confirm + automatic` 曾被 autonomy 门禁提前返回，审核请求没有进入派发函数。
2. 执行 Assignment 结束后，Ticket 可能仍保留上一个执行步骤的 `activeStepId`；审核派发必须先切换到当前审核步骤，否则 Dispatcher 会按旧步骤创建 Assignment。
3. Worker 槽位满时创建的审核队列项在槽位释放后没有被稳定补派；自动派发自身失败时，也可能残留 `activeAssignmentId / activeStepId / queuedAt / reviewDispatchRequestedAt`。

当前修复把审核触发前移到 autonomy 门禁之前，在派发审核前显式写 `activeStepId`，并让队列按 `queuedAt + reviewDispatchRequestedAt` 区分普通执行与审核。自动或队列派发失败会写 `review.dispatch-failed`，将 Ticket 转 `BLOCKED` 并清空上述活动与排队字段；`maybeAutoAdvance()` 外层失败另写 `ticket.auto-advance-failed`，避免静默停留在不可继续状态。

## 3. 独立审核语义与状态机

### 3.1 永久审核节点

需求阶段和代码阶段都保持独立审核节点。策略变更不删除节点；已有 Ticket 在策略切换后仍可看出审核是否存在、当前处于等待、运行、通过或返工状态。

```text
执行完成
  → 审核节点存在
    → automatic: 自动派发 Reviewer
    → manual: 等待“启动独立审核”
      → 点击后派发 Reviewer
  → Reviewer 提交 Review
  → Host Eval / 门禁
    → 通过：推进阶段或等待人工门禁
    → 返工：执行 Agent 再次处理
```

### 3.2 状态与动作边界

| 对象 | 负责什么 | 不应承担什么 |
| --- | --- | --- |
| 执行 Agent | 实施、自测、提交 Report 和产物 | 不能用自己的自查替代独立审核 |
| Reviewer | 在只读会话中独立审查并提交 Review | 不能写代码、提交、推送、合并或修改验收结论 |
| Host | 补齐审核节点、派发、身份校验、Eval、门禁和状态流转 | 不能把人工启动等同审核通过 |
| 用户 | 决定是否人工启动审核、执行确认和最终验收 | 不需要手工修改 Ticket 状态 |

### 3.3 人工启动

- 当 Ticket 停在待审核节点且当前阶段策略为 `manual` 时，下一步动作是 `start-review`，界面显示“启动独立审核”。
- 用户点击后调用 `startReview(ticketId, targetKind)`。
- Host 校验 Ticket 状态、当前阶段、待办审核步骤、目标类型、项目审核模式、上下文完整性和现有活动 Assignment。
- 有空闲 Worker 时立即派发；槽位已满时写入统一队列，不要求用户稍后手工重试。
- 重复点击和旧派发请求由状态与幂等校验处理，不能生成两个并行审核 Assignment。

## 4. 固定 Reviewer 与只读约束

Reviewer 身份由 Host 常量决定，不由自定义计划或客户端任意指定。

| 审核目标 | Agent ID | Preset | 权限 |
| --- | --- | --- | --- |
| 需求审核 | `agent-requirement-reviewer` | `requirement-reviewer` | `read-only` |
| 代码审核 | `agent-code-reviewer` | `code-reviewer` | `read-only` |

派发、重派和提交审核三层均校验 Reviewer 身份与上下文：

- `normalizePlan()` 把自定义计划中的审核步骤规范化到固定 Reviewer。
- `Dispatcher.dispatch()` / `relaunch()` 选择固定 Reviewer，并对审核步骤强制 `read-only`。
- `submitReview()` 校验 Reviewer Agent、Preset、活动 Assignment、当前 Session、Ticket 阶段和审核步骤一致。
- 错误 Agent、错误 Preset、旧 Session、非当前活动 Assignment 和阶段不一致的提交均拒绝。

这样保证的是“独立审核”，不是执行 Agent 在同一会话中的自我确认。

### 4.1 绑定可见性

- **根因**：旧界面只渲染固定 Agent ID，没有检查 Host 实际上报成员是否启用、可派发，静态文案会让用户误以为 Reviewer 已经可用。
- **修复**：按 Host 上报成员的 `agentId + preset + enabled + assignable` 判断绑定，命中时显示“已绑定 · 成员名”，未命中时显示“未绑定 · 请启用固定 Reviewer”。
- **在线结果**：`test` Profile 中需求审核显示“已绑定 · 需求审核 Agent”，代码审核显示“已绑定 · 代码审核 Agent”。

## 5. 策略迁移与保存契约

### 5.1 旧配置迁移

| 旧字段 | 旧值 | 新字段 | 新值 |
| --- | --- | --- | --- |
| `autoRequirementReview` | `true` | `requirementReviewMode` | `automatic` |
| `autoRequirementReview` | `false` | `requirementReviewMode` | `manual` |
| `autoCodeReview` | `true` | `codeReviewMode` | `automatic` |
| `autoCodeReview` | `false` | `codeReviewMode` | `manual` |

缺少旧配置时使用新项目默认策略。新保存请求只接受 `automatic` / `manual`；再写旧字段会被拒绝，防止新旧语义同时存在。

### 5.2 乐观并发

`ProjectPolicy` 带 `revision`。保存时必须提交读取时的 revision；如果其他页面或会话已修改策略，服务端返回冲突，客户端保留草稿并提示重新加载，不能静默覆盖。

### 5.3 未保存保护

设置抽屉存在未保存修改时，关闭会先确认；保存失败或冲突时保留当前草稿，轮询刷新不会覆盖用户正在编辑的内容。

### 5.4 “已保存”与“已生效”

- 保存成功只证明 `ProjectPolicy` 以新 revision 持久化，不代表当前 Session 已经切换模型、权限或并发策略。
- 后续新建 Assignment、审核派发、重试、队列补派和自动推进读取新 revision；运行中的 Session 保持派发时冻结的模型与权限。
- 固定 Reviewer 缺失、自动派发无法组成有效执行链路时，客户端阻止保存；服务端仍保留最终校验，不能只依赖界面。

## 6. 团队运行设置 UI

### 6.1 信息架构

“自动执行”和“项目策略”改称“团队运行设置”，按“先看运行事实，再改策略”组织为团队运行摘要与五组设置，共六组：

1. **团队运行摘要**：执行方式、需求/代码审核派发方式、实际 Worker / 全局上限、队列、同项目写入隔离与 worktree 隔离状态。
2. **推进与审核**：自治级别、需求审核方式、代码审核方式、自动测试、自动返工、人工确认和最终验收门禁。
3. **模型路由**：展示“Agent 显式覆盖 → 跟随主控实际模型 → 团队固定模型”的目标顺序，并明确当前未接入。
4. **运行上限**：尝试次数、审核/测试返工次数和会话超时。
5. **并发与写入隔离**：实际 Worker / 全局上限、队列、同项目写入隔离状态、worktree 隔离状态。
6. **代码交付权限**：任务分支内提交、推送和合并能力边界。

审核方式使用“自动派发 / 人工启动”二选一，不再使用“是否审核”复选框。文案明确：

> 审核节点始终保留；人工启动只决定何时派发 Reviewer，不代表审核通过或最终验收。

### 6.2 操作可达性

- 页头常驻“运行设置”入口，窄屏侧栏隐藏时仍可打开。
- 320 / 520 宽度抽屉使用视口宽度，960 / 1280 宽度使用 720px 抽屉。
- 读取失败、保存失败、revision 冲突和未保存关闭都有明确反馈。
- 能力未接入时只展示状态与依赖，不显示可编辑假开关。

### 6.3 任务卡动作

| 场景 | 主按钮 |
| --- | --- |
| 人工审核待启动 | 启动独立审核 |
| 审核结果待查看或阶段待验收 | 查看 / 阶段验收 |
| 全部阶段满足最终门禁 | 最终验收 |

这样把“派发 Reviewer”“处理阶段审核”“执行最终验收”拆成不同动作，避免用户把任一步理解成自动通过。

## 7. 生效能力矩阵

| 能力 | 当前状态 | 实际行为 | UI 表达 |
| --- | --- | --- | --- |
| 审核节点永久保留 | 已生效 | 创建、启动、计划替换、队列和自动推进均补齐/保留审核节点 | 审核不能关闭 |
| 自动派发审核 | 已生效 | 执行完成后按项目策略派发固定 Reviewer | `automatic` |
| 人工启动审核 | 已生效 | 停在审核节点，点击后派发；槽位满则排队 | `manual` + “启动独立审核” |
| 审核队列补派 | 已生效 | 槽位释放后按 `reviewDispatchRequestedAt` 恢复审核派发 | 等待原因显示为 Worker 槽位 |
| 审核派发失败收口 | 已生效 | 自动/队列派发失败转 `BLOCKED` 并清除活动与排队字段 | 显示阻塞原因，不伪装成可重试审核 |
| Reviewer 只读 | 已生效 | 首次派发与重派均强制 `read-only` | 显示 Agent / Preset / `read-only` |
| 全局 Worker 上限 | 已生效 | Host 统一读取 `maxConcurrentWorkers` 并控制队列 | 显示实际 / 上限 |
| 项目级并发限制 | 未接入 | 没有项目级配额执行契约 | 显示未接入 |
| 同项目写入隔离 | 未接入 | 当前没有同项目写锁，也没有任务 worktree 隔离 | 显示“同项目写入未隔离” |
| 角色模型覆盖 | 未接入 | 没有安全 Session-only 模型选择契约 | 显示未接入 |
| 主控模型继承 | 未接入 | 无法查询并冻结主控实际模型 | 显示未接入 |
| 自动推送 / 自动合并 | 未接入 | 仍受逐次审批与 Mandate 约束 | 显示未接入 |

## 8. 模型与并发后续设计

### 8.1 模型解析建议

用户提出“Agent 是否默认使用和主会话相同的模型”。建议把它设计成明确的三级解析，而不是共享主控 Session：

1. **Agent / 角色显式覆盖**：最高优先级。
2. **跟随主控**：读取当前主控会话的实际模型与推理档位。
3. **团队默认**：前两级都未指定时使用项目团队默认。

派发时必须把解析结果、来源和策略版本冻结到 Assignment 快照，界面显示“实际模型 / 来源 / 是否继承”。主控继承只继承模型选择，不共享上下文、权限、Session 身份或执行记录。

实现前置：

- Host 提供只读模型目录和主控实际模型查询。
- Session 创建接口支持安全传入模型，不修改全局默认模型。
- Assignment 增加模型快照字段。
- 重新派发时显示旧快照与新解析结果，避免运行中静默换模型。

### 8.2 并发与隔离建议

当前只有全局 `maxConcurrentWorkers`。即使默认值为 1 形成实际串行，也不能把它描述为项目级隔离；提高全局并发后，同一项目仍可能同时写同一目录。

建议分三层：

1. **全局并发**：保持现有 `maxConcurrentWorkers`，防止宿主资源过载。
2. **项目配额**：在项目策略中设置最大活动 Worker，但仍需下层写安全保证。
3. **同项目写隔离**：每个写任务使用独立 worktree / 任务分支，或引入项目级写锁；两者没有落地前不得开放同项目并行写。

UI 应先展示真实运行数和等待原因，再开放可编辑项目配额。否则用户只会看到更多开关，无法判断写入是否安全。

Writer 锁的最小契约应覆盖：项目路径规范化、获取/释放、超时、取消、宿主重启恢复；Reviewer 不抢 Writer 锁；第二个 Writer 只排队，不创建有效 Session；获取失败时 Assignment 不得进入 `RUNNING`。若采用 worktree，每个 Ticket 还需要固定基准 ref、任务分支、清理与冲突回收规则。

## 9. 实现文件

| 文件 | 改动 |
| --- | --- |
| `code/packages/superagent/src/shared/api.ts` | `ReviewDispatchMode`、ProjectPolicy 新模式、revision 与能力视图 |
| `code/packages/superagent/src/host/plan.ts` | 审核步骤补齐、固定 Reviewer 规范化与派发门禁 |
| `code/packages/superagent/src/host/agents.ts` | Reviewer Agent / Preset 常量与角色选择 |
| `code/packages/superagent/src/host/dispatch.ts` | 固定 Reviewer 派发、重派身份校验与只读权限 |
| `code/packages/superagent/src/host/service.ts` | 旧策略迁移、严格保存、自动/人工审核派发、`activeStepId` 切换、审核队列补派、失败收口和 `submitReview()` 校验 |
| `code/packages/superagent/src/host/index.ts` | `startReview` 宿主端口 |
| `code/packages/superagent/src/client/BoardPanel.tsx` | 团队运行摘要与五组运行设置、真实 Reviewer 绑定、能力矩阵和任务动作 |
| `code/packages/superagent/src/client/store.ts` | `startReview`、策略读取/保存、revision 冲突与草稿保护 |
| `code/packages/superagent/src/client/labels.ts` | “启动独立审核”“查看 / 阶段验收”“最终验收”动作文案 |
| `code/packages/superagent/src/client/styles.css` | 设置抽屉、运行摘要、窄屏入口与响应式布局 |
| `code/packages/superagent/tests/policyReview.test.ts` | 永久审核节点与人工派发门禁 |
| `code/packages/superagent/tests/policyReviewService.test.ts` | 人工启动、队列和固定 Reviewer |
| `code/packages/superagent/tests/policyView.test.ts` | 团队运行摘要与五组设置、Reviewer 绑定和未接入能力文案 |
| `code/packages/superagent/tests/loop.test.ts` | 审核步骤与真实 Assignment 状态对齐 |
| `code/docs/modules/superagent.md` | 当前审核、派发、Reviewer 和设置契约 |
| `code/docs/data-model.md` | 策略 revision、审核派发字段和超时字段 |

## 10. 验证证据

### 10.1 定向测试

```text
审核审计、取消终态投影与策略审核回归：3 files / 34 tests passed
```

命令：

```text
pnpm exec vitest run packages/superagent/tests/terminalProjection.test.ts packages/superagent/tests/cancel.test.ts packages/superagent/tests/policyReviewService.test.ts --reporter=dot
```

覆盖重点：

- `startTicket()` 遇到审核节点时统一进入 `dispatchReview()`，成功派发写 `review.dispatch-started`。
- manual 模式保留独立审核节点；人工启动派发固定 Reviewer。
- Worker 槽位满时审核进入队列，槽位释放后按审核意图补派并切换到审核 `activeStepId`。
- `confirm + automatic` 不再被 autonomy 门禁提前挡住。
- 固定 Reviewer 缺失时，界面阻止保存“自动派发”；服务端派发失败将 Ticket 转 `BLOCKED`。
- 策略旧布尔字段迁移、错误身份 / Preset / Assignment / Session 拒绝和只读约束。
- 取消 Ticket 时清空 `activeAssignmentId`、`activeStepId`、`queuedAt`、`reviewDispatchRequestedAt`，当前阶段未完成步骤置 `CANCELLED`。
- 终态投影不再为 `CANCELLED / FAILED / COMPLETED` 显示“当前阶段”，取消任务显示“已停止阶段不会再派发新执行”。

证据：`tmp/superagent-team-runtime/artifacts/review-runtime-evidence.json`；真实 Ticket 证据见 10.4。

### 10.2 完整静态验证

```text
pnpm verify

86 test files passed
847 tests passed
typecheck passed
build passed
check-client passed
check-theme-tokens passed
check-docs passed
code/docs: 6 files / 2284 lines, 0 errors, 0 warnings
workspace/docs: 34 files / 5386 lines, 0 errors, 0 warnings
```

### 10.3 打包与安装

```text
dsh-dev-workbench: 278 files; 0 errors
dsh-workbench-superagent: 125 files; 0 errors
```

产物：

- `tmp/superagent-team-runtime/artifacts/dsh-dev-workbench.tgz`
  - SHA256 `19B39CDF1B21EA3384A70622810643840B2B6ABC069BC622C09B2F9D2D60A694`
- `tmp/superagent-team-runtime/artifacts/dsh-workbench-superagent.tgz`
  - SHA256 `4EB9CCA2F045914306BFA3BC4DEC6635AFF4D7EC5623A54AB4B72C9F3F3D19FA`

两个包已通过 `remove` + `add` 安装到 `test` Profile 并重启；workbench host/client/css 与 superagent host/client/css 六个安装产物和源码构建 SHA256 全部一致。逐项证据见 `tmp/superagent-team-runtime/artifacts/installed-build-hashes.json`。

### 10.4 在线 UI 与真实 Ticket 验收

- `test` Profile 运行于 `http://127.0.0.1:3094/`，项目为 `workbench-flow-demo`。
- 需求 Reviewer 与代码 Reviewer 均显示“已绑定”，并展示 Agent、Preset 和 `read-only`。
- 团队运行摘要及五组设置全部存在，共六组：团队运行摘要、推进与审核、模型路由、运行上限、并发与写入隔离、代码交付权限。
- 需求审核从自动派发切到人工启动后保存为 `revision 3`，刷新并重新打开仍保持人工启动；恢复自动派发后保存为 `revision 4`，再次刷新后显示“策略已同步”，保存按钮禁用。验收结束已恢复项目原策略。
- 模型路由、项目级并发、同项目 Writer 锁、worktree 隔离、自动推送和自动合并均显示未接入，没有暴露可编辑假开关。
- 320 / 520 / 960 / 1280x900 四档宽度下页面与设置对话框均无横向溢出；1280x720 下 sticky footer 的保存/取消按钮仍可见。
- 最新构建安装后复验：取消任务显示“任务已取消，已停止阶段不会再派发新执行”，页面不再出现“当前阶段”；阶段轨道显示“需求 · 已取消”，运行 Worker 为 0。
- 两个固定 Reviewer 均显示已绑定：`已绑定 · 需求审核 Agent`、`已绑定 · 代码审核 Agent`；六组设置完整，1280x720 下 sticky footer 的保存按钮可见，1280 宽度无横向溢出。
- 历史 Ticket 验收（安装最新包前）：manual 模式先出现“请人工启动独立审核”门禁；人工启动后创建固定只读需求 Reviewer Assignment 与 Session，`reviews=[]`。automatic 模式在唯一 Worker 槽占用时进入队列，槽释放后创建并启动固定需求 Reviewer，清空 `queuedAt`，`reviews=[]`。
- 历史 SA-002 暴露自动派发审计事件缺口；最新源码已补齐 `review.dispatch-started`，但尚未在最新安装上通过新建 Ticket 复验。取消态文案修复已在最新安装上在线复验，取消状态收口由 10.1 定向测试覆盖。
- 当前截图：`tmp/superagent-team-runtime/artifacts/cancelled-task-after-latest-install-1280.png`、`team-runtime-settings-latest-1280x900.png`；历史 Ticket 与安装前证据：`online-ui-evidence.md`、`online-review-dispatch-evidence.md`、`online-review-dispatch-evidence.json`。

## 11. 未验证与限制

- `test` Profile（3094）已安装最新包；设置抽屉、Reviewer 绑定、保存持久化、六组设置、四档宽度矩阵和取消终态文案均已在线复验。
- SA-001 和 SA-002 已验证 manual 门禁、人工启动、固定 Reviewer、自动派发、Worker 槽满排队和释放槽后补派；两个 Ticket 都没有提交审核结论。这组 Ticket 来自安装最新包之前，不能替代最新 `review.dispatch-started` 验收。
- 最新源码补上了 SA-002 暴露的 `review.dispatch-started` 缺口；该事件尚未在最新安装上通过新建 Ticket 复验。取消后阶段 / 步骤 / 活动指针收口由单元测试覆盖，最新安装只复验了终态文案。
- 超时释放和错误 Reviewer 身份拒绝仍只有单元测试覆盖，没有真实 Ticket 证据。
- “保存 revision 3/4”只证明策略持久化与后续读取正确，不代表运行中的 Session 已切换模型、权限或并发策略。
- realtime 通道的重复注册告警仍存在，看板依靠 2 秒轮询；本轮未排查。
- 工作树包含其他并行任务改动，完整验证覆盖合并后的工作树。
- 在线验收时临时切换并恢复了 `ai-trading-os` 的需求审核模式；真实 Ticket 验证在 `workbench-flow-demo` 中进行。
- 未执行 `git commit` / `git push`。

## 12. 后续优先级

| 优先级 | 后续项 | 完成标准 |
| --- | --- | --- |
| P0 | 补齐最新审核事件在线证据 | 在最新安装上新建 Ticket，确认 `review.dispatch-started` 可观测 |
| P0 | 补齐审核异常链路在线证据 | 超时释放、错误 Reviewer 身份拒绝均有真实 Ticket 事件与终态证据；同时确认取消 Ticket 后无 `RUNNING` 阶段、步骤或活动 Assignment 残留 |
| P1 | 模型解析与快照 | 显式覆盖 → 跟随主控 → 团队默认；派发时冻结并显示实际来源 |
| P1 | 项目并发与写隔离 | 项目配额只在 worktree / 任务分支或项目写锁存在时开放 |
| P1 | 按 Agent 展示实际运行态 | 同时显示 Agent、Preset、实际模型、权限、Assignment 和 Session |
| P2 | 交付自动化独立建模 | 推送、合并分别定义审批、Mandate、HEAD 校验和失败恢复，不扩展为普通布尔开关 |

## 13. 相关文档

- [SuperAgent 团队运行配置生效分析与交互优化建议](./SuperAgent团队运行配置生效分析与交互优化建议-2026-11-08.md)
- [SuperAgent 团队模型路由与运行策略优化方案](./SuperAgent团队模型路由与运行策略优化方案-2026-11-08.md)
- [SuperAgent 架构与操作体验走读及优化建议](./SuperAgent架构与操作体验走读及优化建议-2026-11-08.md)
- [SuperAgent 模块规格](../../../../code/docs/modules/superagent.md)
