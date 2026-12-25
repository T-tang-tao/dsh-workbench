import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ScenarioCompositionService } from '../../src/scenarios/composition.ts'
import { scenarioRegistry } from '../../src/scenarios/builtins.ts'
import { AGENT_SEEDS } from '../../src/superagent/host/agents.ts'
import { DEFAULT_CONFIG } from '../../src/superagent/host/config.ts'
import { PolicyEngine } from '../../src/superagent/host/policy.ts'
import type { Runtime } from '../../src/superagent/host/runtime.ts'
import type { AssignmentRecord, PolicyRecord, SessionRecord, TicketRecord } from '../../src/superagent/host/schema.ts'
import { SuperagentService } from '../../src/superagent/host/service.ts'
import { Store } from '../../src/superagent/host/store.ts'
import type { ReleasesView } from '../../src/shared/api.ts'
import type { WorkbenchPort } from '../../src/superagent/host/workbench.ts'

vi.setConfig({ testTimeout: 30_000 })

const NOW = '2026-11-05T00:00:00.000Z'

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

/** 内存版 domain：让真实 Store 与真实 Service 跑同一套读写路径，避免用假 Store 掩盖字段遗漏。 */
function memoryDomain() {
  const tables = new Map<string, Map<string, unknown>>()
  const table = (name: string) => {
    if (!tables.has(name)) tables.set(name, new Map())
    const rows = tables.get(name)!
    return {
      get: (key: string) => rows.get(key),
      entries: () => rows.entries(),
      keys: () => rows.keys(),
      get size() { return rows.size },
      put: async (key: string, value: unknown) => { rows.set(key, value) },
      delete: async (key: string) => rows.delete(key),
      update: async (key: string, mutate: (current: unknown) => unknown) => {
        if (!rows.has(key)) throw new Error(`missing-key:${key}`)
        const next = mutate(rows.get(key))
        rows.set(key, next)
        return next
      },
    }
  }
  return { name: 'dev_workbench_superagent', table, close: async () => undefined }
}

function ticketFor(root: string): TicketRecord {
  return {
    ticketId: 'SA-LOOP',
    projectId: 'demo',
    projectRoot: root,
    title: '审核门禁闭环',
    goal: '验证审核步骤、审核记录与自动派发串成一条闭环',
    kind: 'requirement',
    sourceKind: 'chat',
    status: 'IN_PROGRESS',
    stage: 'development',
    origin: { kind: 'proposal', id: 'P-1', title: '审核闭环方案' },
    stages: [
      { name: 'analysis', status: 'PASSED' },
      { name: 'requirements', status: 'PASSED' },
      { name: 'design', status: 'PASSED' },
      { name: 'development', status: 'RUNNING', assignmentId: 'asg-legacy' },
      { name: 'testing', status: 'PENDING' },
      { name: 'delivery', status: 'PENDING' },
    ],
    acceptance: [{ acId: 'AC-1', text: '审核通过后自动进入测试', status: 'pending' }],
    plan: [
      { id: 'step-dev', title: '实现', stage: 'development', agentId: 'agent-developer', instruction: '写代码', role: 'execute', status: 'PASSED' },
      { id: 'step-dev-review', title: '代码审核', stage: 'development', agentId: 'agent-code-reviewer', instruction: '审代码', role: 'review', status: 'RUNNING', dependsOn: ['step-dev'] },
    ],
    autonomy: 'auto',
    priority: 'P2',
    mode: 'async',
    attempt: 1,
    maxAttempts: 3,
    dependsOn: [],
    activeAssignmentId: 'asg-legacy',
    activeStepId: 'step-dev-review',
    revision: 1,
    createdBy: 'tester',
    createdAt: NOW,
    updatedAt: NOW,
    links: [],
  }
}

function assignmentFor(ticket: TicketRecord, sessionId: string): AssignmentRecord {
  return {
    assignmentId: 'asg-legacy',
    ticketId: ticket.ticketId,
    agentId: 'agent-code-reviewer',
    stage: 'development',
    stepId: 'step-dev-review',
    role: 'review',
    instruction: '审代码',
    expectedOutput: 'review',
    status: 'RUNNING',
    sessionIds: [sessionId],
    currentSessionId: sessionId,
    attempt: 1,
    createdAt: NOW,
  }
}

function sessionFor(ticket: TicketRecord, sessionId: string): SessionRecord {
  return {
    sessionId,
    assignmentId: 'asg-legacy',
    ticketId: ticket.ticketId,
    agentId: 'agent-code-reviewer',
    preset: 'code-reviewer',
    status: 'RUNNING',
    startedAt: NOW,
    metrics: { messages: 0, toolCalls: 0 },
  }
}

describe('审核闭环（真实 Store + Service，假 Runtime）', () => {
  let root = ''
  let store: Store
  let service: SuperagentService
  let identities: Map<string, { sessionId: string; ticketId: string; assignmentId: string; agentId: string; role: 'worker'; preset: string }>
  let prompts: { sessionId: string; text: string }[]
  let blocks: string[]
  let versionLedger: ReleasesView | undefined

  const ticket = () => store.ticket('SA-LOOP')!
  const activeAssignment = () => store.assignment(ticket().activeAssignmentId ?? '')!
  const events = () => store.events('SA-LOOP')

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'sa-loop-'))
    git(root, ['init', '-b', 'main'])
    git(root, ['config', 'user.name', 'SuperAgent Test'])
    git(root, ['config', 'user.email', 'sa-test@example.com'])
    git(root, ['config', 'commit.gpgsign', 'false'])
    await writeFile(join(root, 'README.md'), '# demo\n', 'utf8')
    git(root, ['add', '-A'])
    git(root, ['commit', '-m', 'initial'])

    store = new Store(memoryDomain() as never)
    identities = new Map()
    prompts = []
    blocks = []
    versionLedger = undefined
    for (const agent of AGENT_SEEDS) await store.putAgent(agent)

    const runtime = {
      attachExisting: async () => ({ ok: true, reason: '' }),
      ensureSession: async (options: { sessionId: string }) => ({ id: options.sessionId }),
      prompt: async (sessionId: string, text: string) => { prompts.push({ sessionId, text }) },
      cancel: async () => undefined,
    } as unknown as Runtime

    const workbench = {
      available: () => true,
      projects: async () => [],
      project: async (id: string) => id === 'demo' ? { id, name: 'Demo', projectRoot: root, sourceCheckoutPath: root } : undefined,
      assets: async () => ({}),
      releaseTargetSnapshot: async () => versionLedger ?? ({ projectId: 'demo', errors: [], releases: [] } as unknown as ReleasesView),
      run: async () => undefined,
    } as unknown as WorkbenchPort

    const policy = {
      identity: (sessionId: string) => identities.get(sessionId),
      register: (identity: { sessionId: string; ticketId: string; assignmentId: string; agentId: string; role: 'worker'; preset: string }) => {
        identities.set(identity.sessionId, identity)
      },
      block: async (ticketId: string, reason: string) => { blocks.push(`${ticketId}:${reason}`) },
      policyVersion: () => 1,
      effectiveCeiling: () => 'workspace-write',
      defaultTicketPolicy: (value: TicketRecord): PolicyRecord => ({
        policyId: `policy-${value.ticketId}-1`,
        ticketId: value.ticketId,
        projectId: value.projectId,
        permissionCeiling: 'workspace-write',
        allowedTools: [],
        deniedTools: [],
        allowedCommands: [],
        deniedCommands: [],
        writes: [value.projectRoot],
        network: false,
        version: 1,
        createdAt: NOW,
      }),
    } as unknown as PolicyEngine

    const composition = new ScenarioCompositionService(scenarioRegistry, { get: () => undefined, put: async () => undefined })
    service = new SuperagentService({
      store,
      config: { ...DEFAULT_CONFIG, artifactsSubdir: '.dev-workbench/superagent' },
      runtime,
      workbench,
      policy,
      workControl: {
        composition: async id => composition.read('workspace', id),
        context: async () => undefined,
        bind: async () => undefined,
      },
    })

    const base = ticketFor(root)
    await store.putTicket(base)
    const assignment = assignmentFor(base, 'sa-worker-legacy')
    await store.putAssignment(assignment)
    await store.putSession(sessionFor(base, 'sa-worker-legacy'))
    identities.set('sa-worker-legacy', {
      sessionId: 'sa-worker-legacy',
      ticketId: base.ticketId,
      assignmentId: assignment.assignmentId,
      agentId: 'agent-code-reviewer',
      role: 'worker',
      preset: 'code-reviewer',
    })
    // 主控会话必须已注册，否则 relay 会按设计跳过；这里让通知路径真实跑通。
    const orchestratorId = `sa-orchestrator-${createHash('sha1').update(`demo\n${root}`).digest('hex').slice(0, 10)}`
    identities.set(orchestratorId, {
      sessionId: orchestratorId,
      ticketId: base.ticketId,
      assignmentId: 'asg-orchestrator',
      agentId: 'agent-orchestrator',
      role: 'worker',
      preset: 'orchestrator',
    })
  })

  afterEach(async () => { await rm(root, { recursive: true, force: true }) })

  it('persists a unique ledger-bound version target in the real Ticket store and read view', async () => {
    git(root,['branch','release/example']); git(root,['update-ref','refs/remotes/origin/release/example','refs/heads/release/example'])
    git(root,['remote','add','origin','https://github.com/acme/demo.git'])
    versionLedger = { projectId: 'demo', revision: 4, errors: [], git: { available: true, repos: [{ root }] }, releases: [{
      releaseId: 'V1', status: 'active', repository: 'acme/demo', repositoryStatus: 'confirmed', owner: 'owner', targetBranch: 'release/example', baselineBranch: 'main', requirements: [{ requirementId: 'REQ-1', targetBranch: 'release/example' }],
    }] } as unknown as ReleasesView
    const input = { projectId: 'demo', title: 'version work', goal: 'version work', autonomy: 'manual' as const,
      links: [{ kind: 'requirement' as const, id: 'REQ-1', title: 'one' }], acceptance: [{ text: 'done' }], requestId: 'version-create' }
    const view = await service.createTicket(input, 'ui')
    expect(view.versionTarget).toMatchObject({ releaseId: 'V1', ledgerRevision: 4, integrationBranch: 'release/example', finalTarget: 'main', repository: 'acme/demo' })
    expect(store.ticket(view.ticketId)?.versionTarget).toEqual(view.versionTarget)
    expect(store.events(view.ticketId).filter(row => row.type === 'version.target-bound')).toHaveLength(1)
    versionLedger.releases[0].owner = 'changed'
    expect((await service.createTicket(input, 'ui')).versionTarget).toEqual(view.versionTarget)
    expect(store.events(view.ticketId).filter(row => row.type === 'version.target-bound')).toHaveLength(1)
  })

  it('repairs an interrupted progress report and rejects conflicting duplicate requests', async () => {
    const input = { ticketId: 'SA-LOOP', state: 'progress' as const, summary: 'partial artifact', requestId: 'progress-retry',
      artifacts: [{ kind: 'text' as const, id: 'artifact-1', title: 'Progress artifact' }] }
    vi.spyOn(store, 'putDeliverable').mockRejectedValueOnce(new Error('synthetic report interruption'))
    await expect(service.report(input, 'sa-worker-legacy')).rejects.toThrow('synthetic report interruption')
    expect(store.reports('SA-LOOP')).toHaveLength(1)
    await expect(service.report({ ...input, summary: 'changed intent' }, 'sa-worker-legacy')).rejects.toThrow()
    await Promise.all([service.report(input, 'sa-worker-legacy'), service.report(input, 'sa-worker-legacy')])
    expect(store.reports('SA-LOOP')).toHaveLength(1)
    expect(store.deliverables('SA-LOOP')).toHaveLength(1)
    expect(events().filter(event => event.type === 'report.progress')).toHaveLength(1)
    expect(ticket().status).toBe('IN_PROGRESS')
  })

  it.each(['putReport', 'putSession', 'putAssignment', 'putEval', 'updateTicket', 'putReportEventOnce', 'completeReport'] as const)(
    'repairs a terminal report after a durable %s write loses its response', async method => {
      const input = { ticketId: 'SA-LOOP', state: 'ready' as const, summary: 'missing review', requestId: 'terminal-retry' }
      const writeMethod = method === 'putSession' ? 'updateSession' : method === 'putAssignment' ? 'updateAssignment' : method
      const put = store[writeMethod].bind(store) as (...args: any[]) => Promise<any>
      vi.spyOn(store, writeMethod).mockImplementationOnce(async (...args: any[]) => {
        await put(...args)
        throw new Error('synthetic report response lost')
      })
      await expect(service.report(input, 'sa-worker-legacy')).rejects.toThrow('synthetic report response lost')
      expect(store.reports('SA-LOOP')).toHaveLength(1)
      if (method !== 'completeReport') {
        expect(store.evals('SA-LOOP')).toHaveLength(0)
        expect(service.ticket('SA-LOOP').evalHistory).toEqual([])
        expect(service.ticket('SA-LOOP').reports[0].receiptState).toBe('pending')
        expect(service.ticket('SA-LOOP').reports[0]).not.toHaveProperty('receipt')
        await expect(service.decideTicket('SA-LOOP', 'PASS')).rejects.toThrow(/汇报正在恢复/)
      }
      try {
        await service.initialize()
        expect(store.evals('SA-LOOP')).toHaveLength(1)
        expect(ticket().latestEvalId).toBe(store.evals('SA-LOOP')[0].evalId)
        expect(store.assignment('asg-legacy')?.status).toBe('ENDED')
        expect(events().filter(event => event.type === 'eval.recorded')).toHaveLength(1)
        expect(ticket().status).toBe('BLOCKED')
        expect(service.ticket('SA-LOOP').reports[0].receiptState).toBe('applied')
      } finally { service.close() }
    },
  )

  it('does not apply a pending report after its ticket revision changed', async () => {
    const input = { ticketId: 'SA-LOOP', state: 'ready' as const, summary: 'missing review', requestId: 'stale-retry' }
    vi.spyOn(store, 'updateSession').mockRejectedValueOnce(new Error('synthetic interruption'))
    await expect(service.report(input, 'sa-worker-legacy')).rejects.toThrow('synthetic interruption')
    await store.updateTicket('SA-LOOP', current => ({ ...current, revision: current.revision + 1 }))
    try {
      await service.initialize()
      expect(store.evals('SA-LOOP')).toHaveLength(0)
      expect(service.ticket('SA-LOOP').reports[0].receiptState).toBe('conflict')
      expect(service.ticket('SA-LOOP').reports[0].receiptError).toContain('任务版本')
      expect(ticket().latestEvalId).toBeUndefined()
    } finally { service.close() }
  })

  it('runs a standalone scenario review against the current commit without authorizing Git writes', async () => {
    await store.updateAssignment('asg-legacy', item => ({ ...item, status: 'ENDED' }))
    await store.updateTicket('SA-LOOP', item => ({ ...item, status: 'CANCELLED', activeAssignmentId: undefined }))
    await store.putConfig('project-policy:demo', JSON.stringify({ codeReviewMode: 'automatic', requireFinalAcceptance: false }))
    const baseline = git(root, ['rev-parse', 'HEAD'])
    await writeFile(join(root, 'README.md'), '# reviewed change\n', 'utf8')
    git(root, ['add', 'README.md'])
    git(root, ['commit', '-m', 'review subject'])
    const head = git(root, ['rev-parse', 'HEAD'])
    const input = {
      projectId: 'demo', scenarioEntry: 'review', title: '专业代码审核', goal: '审核已提交的变更',
      acceptance: [{ text: '独立审核当前提交' }], autonomy: 'auto' as const,
    }
    const preview = await service.previewTicketComposition(input)
    expect(preview?.steps.map(item => [item.step.stage, item.step.role, item.agentId]))
      .toEqual([['analysis', 'review', 'agent-code-reviewer']])
    const created = await service.createTicket({ ...input, scenarioConfirmation: preview!.confirmation }, 'ui')
    expect(store.assignments(created.ticketId)).toHaveLength(0)
    const legacy = await store.updateTicket(created.ticketId, current => {
      const saved = current.scenarioComposition!
      return {
        ...current,
        plan: [{
          id: 'step-analysis', title: '分析执行', stage: 'analysis', role: 'execute', status: 'PENDING',
          instruction: current.goal, agentId: 'agent-product',
        }],
        scenarioComposition: {
          ...saved,
          scenarioVersions: saved.scenarioVersions.map(scene => scene.id === 'review' ? { ...scene, version: 1 } : scene),
          steps: [{ stepId: 'step-analysis', scenarioIds: ['review'], agentId: 'agent-product', preset: 'requirement-engineer' }],
        },
      }
    })
    await expect(service.startTicket(legacy.ticketId)).rejects.toThrow(/重新预览/)
    const replanInput = { ticketId: legacy.ticketId, expectedRevision: store.ticket(legacy.ticketId)!.revision }
    const pending = await service.previewScenarioReplan(replanInput)
    expect(pending.steps).toEqual([{ stepId: 'step-analysis', title: '独立代码审核', stage: 'analysis', agentId: 'agent-code-reviewer', scenarioIds: ['review'] }])
    expect(store.ticket(legacy.ticketId)?.plan[0].agentId).toBe('agent-product')
    const confirmed = await service.confirmScenarioReplan({ ...replanInput, confirmation: pending.confirmation! })
    expect(confirmed.ticketId).toBe(legacy.ticketId)
    expect(store.assignments(legacy.ticketId)).toHaveLength(0)
    await service.startTicket(created.ticketId)
    const reviewAssignment = store.assignment(store.ticket(created.ticketId)!.activeAssignmentId!)!
    const session = reviewAssignment.currentSessionId!
    expect(reviewAssignment.role).toBe('review')
    expect(store.session(session)?.preset).toBe('code-reviewer')
    const policy = new PolicyEngine(store, DEFAULT_CONFIG)
    policy.register(identities.get(session)!)
    expect(policy.check(session, 'dsh_superagent_git', { op: 'diff' })).toBeUndefined()
    expect(policy.check(session, 'dsh_superagent_git', { op: 'fetch' })?.hard).toBe(true)
    policy.register({ ...identities.get(session)!, preset: 'development-engineer' })
    expect(policy.check(session, 'dsh_superagent_git', { op: 'diff' })?.hard).toBe(true)
    expect(await service.git(created.ticketId, 'status', { base: baseline }, session))
      .toMatchObject({ reviewCommit: head })
    expect(await service.git(created.ticketId, 'diff', { base: baseline }, session)).toMatchObject({ files: ['README.md'] })
    await expect(service.git(created.ticketId, 'commit', { message: 'denied' }, session)).rejects.toThrow(/只读/)
    const review = { ticketId: created.ticketId, targetKind: 'code' as const, result: 'PASS' as const, summary: '审核通过' }
    await expect(service.submitReview({ ...review, commit: baseline }, session)).rejects.toThrow(/不是当前 HEAD/)
    await expect(service.submitReview({ ...review, commit: head }, session)).resolves.toMatchObject({ commit: head })
    const outcome = await service.report({
      ticketId: created.ticketId, state: 'ready', summary: '完成审核', evidence: [], deliverables: [], unresolved: [],
    }, session)
    expect(outcome.eval?.checks.find(item => item.name === 'code-review-commit')?.ok).toBe(true)
    expect(outcome.ticket.status).toBe('COMPLETED')
    expect(git(root, ['rev-parse', 'HEAD'])).toBe(head)
  })

  it('审核步骤缺审核记录时打回重审，补交审核记录后才自动进入下一阶段', async () => {
    const first = await service.report({
      ticketId: 'SA-LOOP', state: 'ready', summary: '只汇报，没提交审核记录', requestId: 'report-1',
    }, 'sa-worker-legacy')

    expect(first.eval?.gate).toBe('INCOMPLETE')
    expect(first.eval?.checks.find(item => item.name === 'code-review')?.ok).toBe(false)
    expect(events().some(item => item.message.startsWith('RE_REVIEW'))).toBe(true)

    // 决策引擎重新派发同阶段的审核步骤：Ticket 回到执行中，新 Assignment 仍是 review。
    const reloaded = ticket()
    expect(reloaded.status).toBe('IN_PROGRESS')
    expect(reloaded.stage).toBe('development')
    const retryAssignment = activeAssignment()
    expect(retryAssignment.role).toBe('review')
    expect(retryAssignment.assignmentId).not.toBe('asg-legacy')
    expect(reloaded.plan.find(item => item.id === 'step-dev-review')?.status).toBe('RUNNING')

    const retrySession = retryAssignment.currentSessionId!
    const head = git(root, ['rev-parse', 'HEAD'])
    const review = await service.submitReview({
      ticketId: 'SA-LOOP', targetKind: 'code', result: 'PASS', summary: '实现与测试符合方案',
      commit: head, findings: [],
    }, retrySession)
    expect(review.result).toBe('PASS')
    expect(review.commit).toBe(head)
    expect(review.round).toBe(1)

    const second = await service.report({
      ticketId: 'SA-LOOP', state: 'ready', summary: '审核通过并已提交审核记录', requestId: 'report-2',
    }, retrySession)

    expect(second.eval?.gate).toBe('PASS')
    expect(events().some(item => /CONTINUE/.test(item.message))).toBe(true)
    const advanced = ticket()
    expect(advanced.stages.find(item => item.name === 'development')?.status).toBe('PASSED')
    expect(advanced.plan.find(item => item.id === 'step-dev-review')?.status).toBe('PASSED')
    expect(advanced.stage).toBe('testing')
    expect(prompts.length).toBeGreaterThan(0)
  })

  it('审核判 NEEDS_FIX 时退回开发步骤返工，而不是放行或卡死', async () => {
    const head = git(root, ['rev-parse', 'HEAD'])
    await service.submitReview({
      ticketId: 'SA-LOOP', targetKind: 'code', result: 'NEEDS_FIX', summary: '缺错误处理',
      commit: head,
      findings: [{ severity: 'MAJOR', category: 'QUALITY', file: 'src/main.ts', line: 12, problem: '未处理异常分支' }],
    }, 'sa-worker-legacy')

    const reported = await service.report({
      ticketId: 'SA-LOOP', state: 'ready', summary: '审核发现主要问题', requestId: 'report-3',
    }, 'sa-worker-legacy')

    expect(reported.eval?.gate).not.toBe('PASS')
    expect(events().some(item => item.message.startsWith('REPAIR'))).toBe(true)
    const reloaded = ticket()
    expect(reloaded.status).toBe('IN_PROGRESS')
    expect(reloaded.plan.find(item => item.id === 'step-dev')?.status).toBe('RUNNING')
    expect(reloaded.plan.find(item => item.id === 'step-dev-review')?.status).toBe('PENDING')
    expect(activeAssignment().role).toBe('execute')
  })

  it('过期 Commit 的审核记录不能通过门禁', async () => {
    const head = git(root, ['rev-parse', 'HEAD'])
    await writeFile(join(root, 'README.md'), '# demo v2\n', 'utf8')
    git(root, ['add', '-A'])
    git(root, ['commit', '-m', 'second'])

    await expect(service.submitReview({
      ticketId: 'SA-LOOP', targetKind: 'code', result: 'PASS', summary: '审过旧版本',
      commit: head, findings: [],
    }, 'sa-worker-legacy')).rejects.toThrow(/不是当前 HEAD/)

    const accepted = await service.submitReview({
      ticketId: 'SA-LOOP', targetKind: 'code', result: 'PASS', summary: '审过新版本',
      commit: git(root, ['rev-parse', 'HEAD']), findings: [],
    }, 'sa-worker-legacy')
    expect(accepted.commit).toBe(git(root, ['rev-parse', 'HEAD']))
  })

  it('汇报转给主控时带判定事实、人工下一步与状态版本', async () => {
    await service.report({
      ticketId: 'SA-LOOP', state: 'ready', summary: '只汇报，没提交审核记录', requestId: 'report-relay',
    }, 'sa-worker-legacy')

    const relay = prompts.map(item => item.text).find(text => text.includes('阶段执行汇报'))
    expect(relay).toBeTruthy()
    // 主控要能区分「已汇报」与「已通过」：Eval 结论、门禁原因、下一步缺一不可。
    expect(relay).toContain('[Ticket SA-LOOP]')
    expect(relay).toContain('Eval：INCOMPLETE')
    expect(relay).toContain('Assignment：asg-legacy（审核 · 第 1 次）')
    expect(relay).toContain('需要你处理：')
    expect(relay).toContain('状态版本：revision')
    expect(relay).toContain('汇报摘要：只汇报，没提交审核记录')
  })
})
