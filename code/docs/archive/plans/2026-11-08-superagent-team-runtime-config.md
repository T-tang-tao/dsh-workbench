---
title: SuperAgent Team Runtime Configuration Implementation Plan
type: archive
status: archived
---

# SuperAgent Team Runtime Configuration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make SuperAgent review dispatch, reviewer identity, queueing, policy migration, and team-runtime UI semantics match the behavior the Host can actually enforce.

**Architecture:** Project policy stores review dispatch modes, while independent review steps remain permanent plan nodes. The Host owns manual review scheduling through `startReview()`, always dispatches the fixed readonly Reviewer, and exposes only capabilities it can enforce. The client renders automatic/manual dispatch as an operation choice and labels unsupported model, project-quota, auto-push, and auto-merge capabilities as unavailable.

**Tech Stack:** TypeScript, React, Zustand, Vitest, DSH storage/runtime ports, pnpm.

**Spec:** `workspace/reports/实施记录/2026-11/SuperAgent团队运行配置生效分析与交互优化建议-2026-11-08.md`

## Global Constraints

- Preserve all existing parallel worktree changes; patch target symbols only.
- Do not run `git reset`, `git clean`, `git commit`, or `git push`.
- Independent review nodes are permanent and cannot be closed, deleted, or skipped.
- `automatic` dispatches a Reviewer after execution completes; `manual` waits for `startReview()`.
- Manual review dispatch never counts as review passed or final acceptance.
- Requirement Reviewer is `agent-requirement-reviewer` / `requirement-reviewer`; code Reviewer is `agent-code-reviewer` / `code-reviewer`; both are `read-only`.
- Never expose editable controls for role model override, orchestrator model inheritance, project worker limits, auto-push, or auto-merge while `WorkspaceCapabilities` reports them unavailable.
- Temporary files stay under `tmp/superagent-team-runtime/`.

---

### Task 1: Replace Boolean Review Switches with Dispatch Modes

**Files:**
- Modify: `code/packages/superagent/src/shared/api.ts`
- Modify: `code/packages/superagent/src/host/service.ts`
- Modify: `code/packages/superagent/tests/policyReviewService.test.ts`

**Interfaces:**
- Produces: `type ReviewDispatchMode = 'automatic' | 'manual'`.
- Produces: `ProjectPolicy.requirementReviewMode` and `ProjectPolicy.codeReviewMode`.
- Produces: legacy migration from `autoRequirementReview` and `autoCodeReview`.
- Produces: `setProjectPolicy()` rejects legacy keys in new patch requests.

- [ ] **Step 1: Write migration and save-contract tests**

```ts
it('migrates legacy review booleans to dispatch modes', async () => {
  const repo = store()
  await repo.putConfig('project-policy:demo', JSON.stringify({
    autonomy: 'confirm',
    autoRequirementReview: false,
    autoCodeReview: true,
  }))

  expect(makeService(repo).projectPolicy('demo')).toMatchObject({
    requirementReviewMode: 'manual',
    codeReviewMode: 'automatic',
  })
})

it('rejects legacy review keys on new policy saves', async () => {
  const service = makeService(store())
  await expect(service.setProjectPolicy('demo', { autoCodeReview: false } as never))
    .rejects.toThrow('未知策略字段')
})
```

- [ ] **Step 2: Run RED**

Run: `cd code && pnpm exec vitest run packages/superagent/tests/policyReviewService.test.ts --reporter=dot`
Expected: FAIL because the new policy fields do not exist and legacy keys are still accepted.

- [ ] **Step 3: Implement the contract and migration**

```ts
export type ReviewDispatchMode = 'automatic' | 'manual'

export interface ProjectPolicy {
  autonomy: Autonomy
  requirementReviewMode: ReviewDispatchMode
  codeReviewMode: ReviewDispatchMode
  autoTesting: boolean
  autoRetry: boolean
  autoCommit: boolean
  autoPush: boolean
  autoMerge: boolean
  requireRequirementConfirmation: boolean
  requireFinalAcceptance: boolean
  maxAttempts: number
  maxReviewRetries: number
  maxTestRetries: number
  timeoutMinutes: number
  revision: number
}
```

In `projectPolicy()`, parse a raw object without trusting legacy keys; migrate `true -> automatic` and `false -> manual`; then merge only current fields. In `setProjectPolicy()`, allow only current keys and validate each mode with `automatic | manual`.

- [ ] **Step 4: Run GREEN**

Run: `cd code && pnpm exec vitest run packages/superagent/tests/policyReviewService.test.ts --reporter=dot`
Expected: PASS.

### Task 2: Make Review Nodes Permanent and Expose `start-review`

**Files:**
- Modify: `code/packages/superagent/src/shared/api.ts`
- Modify: `code/packages/superagent/src/host/plan.ts`
- Modify: `code/packages/superagent/src/host/context.ts`
- Modify: `code/packages/superagent/src/host/service.ts`
- Modify: `code/packages/superagent/tests/policyReview.test.ts`
- Modify: `code/packages/superagent/tests/context.test.ts`

**Interfaces:**
- Produces: `NextActionKind` includes `start-review`.
- Produces: `NextAction.targetKind?: ReviewTargetKind`.
- Changes: `applyReviewPolicy()` always inserts one review node per applicable stage.
- Changes: `nextActionFor()` returns `start-review` when the next pending step is a manual review.

- [ ] **Step 1: Write pure-policy and next-action tests**

```ts
it('keeps the review node in manual mode', () => {
  const result = applyReviewPolicy(custom, {
    ...policy,
    codeReviewMode: 'manual',
  })
  expect(result.plan).toContainEqual(expect.objectContaining({
    role: 'review',
    agentId: 'agent-code-reviewer',
  }))
})

it('asks the user to start a manual review instead of passing a dispatch gate', () => {
  const pendingReview = ticket({
    status: 'READY',
    plan: [
      { id: 'dev', title: '开发', stage: 'development', agentId: 'agent-developer', instruction: '实现', role: 'execute', status: 'PASSED' },
      { id: 'review', title: '代码审核', stage: 'development', agentId: 'agent-code-reviewer', instruction: '审核', role: 'review', status: 'PENDING' },
    ],
  })

  expect(nextActionFor(pendingReview, complete, { reviewMode: 'manual' })).toMatchObject({
    kind: 'start-review',
    targetKind: 'code',
    label: '启动代码独立审核',
  })
})
```

- [ ] **Step 2: Run RED**

Run: `cd code && pnpm exec vitest run packages/superagent/tests/policyReview.test.ts packages/superagent/tests/context.test.ts --reporter=dot`
Expected: FAIL because manual mode still skips the review node and `start-review` is not a valid action.

- [ ] **Step 3: Implement permanent review planning and action derivation**

```ts
export type NextActionKind =
  | 'start' | 'start-review' | 'retry' | 'review' | 'approve'
  | 'provide-context' | 'continue' | 'resume' | 'wait' | 'none'

export interface NextAction {
  kind: NextActionKind
  label: string
  detail?: string
  targetKind?: ReviewTargetKind
}
```

Make `applyReviewPolicy()` ignore dispatch mode when deciding whether the node exists. For `READY` tickets, inspect `nextPendingStep(ticket)`: if `role === 'review'` and its stage mode is `manual`, return `start-review`; if the request is already queued, return `wait` with an explanatory label. Remove `reviewDispatchGate()` from public action derivation; automatic review dispatch remains allowed, manual review dispatch is performed only by `startReview()`.

- [ ] **Step 4: Run GREEN**

Run: `cd code && pnpm exec vitest run packages/superagent/tests/policyReview.test.ts packages/superagent/tests/context.test.ts --reporter=dot`
Expected: PASS.

### Task 3: Add Idempotent Manual Review Dispatch and Queue Handling

**Files:**
- Modify: `code/packages/superagent/src/host/schema.ts`
- Modify: `code/packages/superagent/src/shared/api.ts`
- Modify: `code/packages/superagent/src/host/service.ts`
- Modify: `code/packages/superagent/src/host/index.ts`
- Modify: `code/packages/superagent/src/client/store.ts`
- Modify: `code/packages/superagent/tests/policyReviewService.test.ts`

**Interfaces:**
- Produces: `TicketRecord.reviewDispatchRequestedAt?: string`.
- Produces: `TicketView.reviewDispatchRequestedAt?: string`.
- Produces: `SuperagentService.startReview(ticketId: string, targetKind: ReviewTargetKind): Promise<TicketDetailView>`.
- Produces: Remote/API method `startReview(ticketId, targetKind): Promise<RemoteResult<TicketDetailView>>`.

- [ ] **Step 1: Write dispatch, queue, and idempotency tests**

```ts
it('dispatches the fixed readonly code reviewer on manual start', async () => {
  const repo = store()
  await repo.putConfig('project-policy:demo', JSON.stringify({
    autonomy: 'confirm', codeReviewMode: 'manual',
  }))
  await repo.putTicket(readyForManualReview())
  const service = makeService(repo)

  await service.startReview('SA-POLICY', 'code')

  const assignment = repo.assignments('SA-POLICY').at(-1)!
  const session = repo.session(assignment.currentSessionId!)!
  expect(assignment).toMatchObject({ agentId: 'agent-code-reviewer', role: 'review' })
  expect(session.preset).toBe('code-reviewer')
})

it('queues a manual review when the worker slot is full', async () => {
  const repo = store({ maxConcurrentWorkers: 1 })
  await repo.putTicket(readyForManualReview())
  const service = makeService(repo, { activeWorkers: () => 1 })

  await service.startReview('SA-POLICY', 'code')

  expect(repo.ticket('SA-POLICY')).toMatchObject({
    queuedAt: expect.any(String),
    reviewDispatchRequestedAt: expect.any(String),
  })
})

it('is idempotent while a review is already active', async () => {
  const repo = store()
  await repo.putTicket(readyForManualReview())
  const service = makeService(repo)

  await service.startReview('SA-POLICY', 'code')
  await service.startReview('SA-POLICY', 'code')

  expect(repo.assignments('SA-POLICY').filter(item => item.role === 'review')).toHaveLength(1)
})
```

- [ ] **Step 2: Run RED**

Run: `cd code && pnpm exec vitest run packages/superagent/tests/policyReviewService.test.ts --reporter=dot`
Expected: FAIL because `startReview` does not exist.

- [ ] **Step 3: Implement service and API path**

`startReview()` must verify project policy mode is `manual`, ticket status is `READY`, the next pending step is a review, its stage maps to `targetKind`, and no active review Assignment exists. It stamps `reviewDispatchRequestedAt` and `queuedAt` when capacity is full. Otherwise it clears queue fields and dispatches through `Dispatcher.dispatch()`, which already selects the fixed Reviewer and applies `read-only`.

Change queue draining to branch by action:

```ts
const next = this.store.tickets()
  .filter(ticket => ticket.status === 'READY' && Boolean(ticket.queuedAt))
  .sort((left, right) => (left.queuedAt ?? '').localeCompare(right.queuedAt ?? ''))[0]
if (!next) return
if (next.reviewDispatchRequestedAt) {
  await this.startReview(next.ticketId, reviewTargetFor(next.stage))
  continue
}
await this.startTicket(next.ticketId)
```

Wire the method through `host/index.ts`, `client/store.ts`, and the client action dispatcher.

- [ ] **Step 4: Run GREEN**

Run: `cd code && pnpm exec vitest run packages/superagent/tests/policyReviewService.test.ts packages/superagent/tests/queue.test.ts --reporter=dot`
Expected: PASS.

### Task 4: Enforce Reviewer Identity, Preset, Assignment, Session, and Read-only Relaunch

**Files:**
- Modify: `code/packages/superagent/src/host/service.ts`
- Modify: `code/packages/superagent/src/host/dispatch.ts`
- Modify: `code/packages/superagent/tests/review.test.ts`
- Modify: `code/packages/superagent/tests/policyReviewService.test.ts`

**Interfaces:**
- Consumes: `REVIEWER_AGENT`, `reviewTargetFor()`, active Assignment and Session records.
- Produces: `submitReview()` rejects wrong reviewer Agent, wrong Preset, inactive Assignment, stale Session, wrong stage, and wrong target.
- Produces: `Dispatcher.relaunch()` preserves review `read-only` permission and fixed Reviewer preset.

- [ ] **Step 1: Write negative identity tests**

```ts
it('rejects a review from the execution agent', async () => {
  await expect(service.submitReview(validReview('code'), 'developer-session'))
    .rejects.toThrow('固定审核 Agent')
})

it('rejects a review from a stale reviewer session', async () => {
  await store.updateAssignment('asg-review', current => ({ ...current, currentSessionId: 'newer-session' }))
  await expect(service.submitReview(validReview('code'), 'old-review-session'))
    .rejects.toThrow('当前活动审核会话')
})
```

- [ ] **Step 2: Run RED**

Run: `cd code && pnpm exec vitest run packages/superagent/tests/review.test.ts --reporter=dot`
Expected: FAIL because current `submitReview()` accepts active-looking reviewer records without checking fixed identity and current Session.

- [ ] **Step 3: Implement verification**

```ts
const step = assignment.stepId ? ticket.plan.find(item => item.id === assignment.stepId) : undefined
if (assignment.role !== 'review' || step?.role !== 'review') throw new Error('当前 Assignment 不是审核步骤')
if (identity.agentId !== REVIEWER_AGENT[target]) throw new Error(`审核必须由固定审核 Agent ${REVIEWER_AGENT[target]} 提交`)
if (identity.preset !== (target === 'requirement' ? 'requirement-reviewer' : 'code-reviewer')) {
  throw new Error('审核 Session 使用了错误的审核 Preset')
}
if (assignment.status !== 'RUNNING' || assignment.currentSessionId !== sessionId) {
  throw new Error('只有当前活动审核会话可以提交审核')
}
if (ticket.status !== 'REVIEW' || ticket.activeAssignmentId !== assignment.assignmentId || ticket.activeStepId !== step.id) {
  throw new Error('审核 Assignment、Session 与当前阶段不一致')
}
```

In `Dispatcher.relaunch()`, derive `reviewStep` from the Assignment role, force `read-only` for review sessions, and select the fixed Reviewer rather than blindly trusting `assignment.agentId` when the original identity is invalid.

- [ ] **Step 4: Run GREEN**

Run: `cd code && pnpm exec vitest run packages/superagent/tests/review.test.ts packages/superagent/tests/policyReviewService.test.ts --reporter=dot`
Expected: PASS.

### Task 5: Align Board Actions and Team Runtime Settings UI

**Files:**
- Modify: `code/packages/superagent/src/client/BoardPanel.tsx`
- Modify: `code/packages/superagent/src/client/fleet/AgentGraph.tsx`
- Modify: `code/packages/superagent/src/client/styles.css`
- Modify: `code/packages/superagent/tests/policyView.test.ts`
- Modify: `code/packages/superagent/tests/board.test.ts`

**Interfaces:**
- Produces: review mode segmented controls labeled `自动派发` / `人工启动`.
- Produces: CTA labels `启动独立审核`, `查看/阶段验收`, `最终验收`.
- Produces: Team runtime copy that states write isolation is unavailable.

- [ ] **Step 1: Write view-model tests**

```ts
it('renders review dispatch modes without implying review can be disabled', () => {
  const markup = renderToStaticMarkup(React.createElement(PolicyDialog, {
    policy,
    loading: false,
    loadError: undefined,
    capabilities,
    maxConcurrentWorkers: 1,
    health,
    agents,
    onReload: () => undefined,
    onSave: async () => ({ ok: true }),
    onClose: () => undefined,
  }))

  expect(markup).toContain('需求独立审核')
  expect(markup).toContain('自动派发')
  expect(markup).toContain('人工启动')
  expect(markup).toContain('审核节点始终保留')
  expect(markup).not.toContain('关闭后不创建对应 Reviewer 会话')
})

it('labels manual review and acceptance actions distinctly', () => {
  expect(ctaLabelForKind('start-review')).toBe('启动独立审核')
  expect(ctaLabelForKind('review')).toBe('查看/阶段验收')
  expect(ctaLabelForKind('approve')).toBe('最终验收')
})
```

- [ ] **Step 2: Run RED**

Run: `cd code && pnpm exec vitest run packages/superagent/tests/policyView.test.ts packages/superagent/tests/board.test.ts --reporter=dot`
Expected: FAIL because the UI still uses boolean checkboxes and generic `去验收`.

- [ ] **Step 3: Implement the UI**

Add a review-mode control rendered from the two policy mode fields. Show the fixed Reviewer identity, read-only scope, and the sentence `审核节点始终保留；人工启动只决定何时派发 Reviewer，不代表审核通过或最终验收。`

Handle `start-review` in `act()` by calling `store.startReview(ticketId, task.nextAction.targetKind)`. Keep `review` for stage acceptance and `approve` for final acceptance. In `TeamRuntimeSummary`, replace `同项目写任务串行` with `同项目写入未隔离` and state that global `maxConcurrentWorkers` is the only enforced limit.

- [ ] **Step 4: Run GREEN**

Run: `cd code && pnpm exec vitest run packages/superagent/tests/policyView.test.ts packages/superagent/tests/board.test.ts --reporter=dot`
Expected: PASS.

### Task 6: Documentation, Full Verification, and Real UI Acceptance

**Files:**
- Modify: `code/docs/modules/superagent.md`
- Modify: `code/docs/implementation-progress.md`
- Modify: `workspace/reports/实施记录/2026-11/实施记录-2026-11.md`
- Modify: `code/docs/archive/README.md`

- [ ] **Step 1: Update specifications with implemented review semantics**

Replace the old boolean review paragraph in `superagent.md`; do not append beyond the 820-line module-doc budget. Record only verified behavior and commands in implementation evidence.

- [ ] **Step 2: Run static verification**

Run: `cd code && pnpm verify`
Expected: typecheck, Vitest, build, and client checks all PASS.

- [ ] **Step 3: Package and inspect**

Run: `cd code && pnpm pack:plugin && node tools/check-package.mjs`
Expected: package generated and package check exits 0.

- [ ] **Step 4: Install to the `test` profile and accept at 3094**

Verify automatic review, manual `startReview`, queued review dispatch, wrong Reviewer rejection, and layouts at 320 / 520 / 960 / 1280 widths. Do not claim online UI acceptance without observed evidence.

- [ ] **Step 5: Stop for user review**

Report changed files, RED/GREEN evidence, full verification output, package path, and any remaining unverified online behavior. Wait for explicit approval before any commit or push.

## Status Boundary (2026-11-08)

正文保留立项时的执行清单，本节记录实际收口结果，不回写历史步骤：

- Task 1–5 已实施；审核节点永久保留，`requirementReviewMode` / `codeReviewMode` 只决定自动派发或人工启动。
- `startReview()`、排队与幂等校验、固定 Reviewer、Preset / Assignment / Session 校验及 `read-only` 重派已实施。
- 项目策略旧布尔字段按 `true → automatic`、`false → manual` 迁移；新保存请求拒绝旧字段。
- 设置面板已展示真实全局 Worker、队列与能力边界；角色模型、主控继承、项目级并发、自动推送/自动合并仍标为未接入。
- `pnpm verify` 通过 86 文件 / 847 条测试，最新打包检查 0 errors；审核审计、取消终态投影与策略审核定向回归 3 文件 / 34 条通过。
- `test` Profile（3094）已安装最新包并在线验收团队运行摘要与五组设置、Reviewer 绑定、保存持久化、320 / 520 / 960 / 1280 宽度和取消任务终态文案。
- SA-001/SA-002 已验证人工启动、自动派发、Worker 槽满排队和释放槽后补派，且两个 Ticket 都未提交审核结论；超时释放和错误 Reviewer 身份拒绝仍未在线验证。
- 最新包位于 `tmp/superagent-team-runtime/artifacts/`，两个包已安装到 3094，六个构建产物 SHA256 全部匹配；最新 `review.dispatch-started` 尚未在安装后通过新建 Ticket 复验。未提交、未推送，等待用户审阅。
