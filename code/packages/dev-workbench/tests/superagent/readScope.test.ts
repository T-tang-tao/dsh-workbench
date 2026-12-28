import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_CONFIG } from '../../src/superagent/host/config.ts'
import { PolicyEngine } from '../../src/superagent/host/policy.ts'
import type { Runtime } from '../../src/superagent/host/runtime.ts'
import type { NextAction } from '../../src/superagent/shared/api.ts'
import type { AssignmentRecord, EvalRecord, ReportRecord, StageName, StageRecord, TicketRecord } from '../../src/superagent/host/schema.ts'
import { SuperagentService } from '../../src/superagent/host/service.ts'
import { Store } from '../../src/superagent/host/store.ts'
import type { WorkbenchPort } from '../../src/superagent/host/workbench.ts'

const NOW = '2026-11-28T00:00:00.000Z'
const STAGES: StageName[] = ['analysis', 'requirements', 'design', 'development', 'testing', 'delivery']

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
      delete: async (key: string) => { rows.delete(key) },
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

function ticketOf(ticketId: string, projectId: string, projectRoot = `C:/${projectId}`): TicketRecord {
  const stages: StageRecord[] = STAGES.map((name, index) => ({ name, status: index === 0 ? 'READY' : 'PENDING' }))
  return {
    ticketId, projectId, projectRoot,
    title: `任务 ${ticketId}`, goal: '验证读取范围', kind: 'requirement', sourceKind: 'chat',
    status: 'READY', stage: 'analysis', stages,
    acceptance: [{ acId: 'AC-1', text: '完成', status: 'pending' }],
    plan: [], autonomy: 'manual', priority: 'P2', mode: 'async',
    attempt: 0, maxAttempts: 3, dependsOn: [], revision: 1,
    createdBy: 'tester', createdAt: NOW, updatedAt: NOW, links: [],
  }
}

async function setup() {
  const store = new Store(memoryDomain() as never)
  const policy = new PolicyEngine(store, { ...DEFAULT_CONFIG })
  const toolAudit = vi.fn(async (sessionId: string, metricsCalls?: number) => ({sessionId,state:'complete',metricsCalls,observedCalls:0,rows:[]}))
  const runtime = {
    toolAudit,
    attachExisting: async () => ({ ok: true, reason: '' }),
    ensureSession: async (options: { sessionId: string }) => ({ id: options.sessionId }),
    prompt: async () => undefined,
    cancel: async () => undefined,
  } as unknown as Runtime
  const workbench = {
    available: () => true,
    projects: async () => [],
    project: async (id: string) => id === 'project-a' ? {id,projectRoot:'C:/project-a'} : undefined,
    assets: async () => ({}),
    run: async () => undefined,
  } as unknown as WorkbenchPort
  const service = new SuperagentService({ store, config: { ...DEFAULT_CONFIG }, runtime, workbench, policy })
  await store.putTicket(ticketOf('t-1', 'project-a'))
  await store.putTicket(ticketOf('t-2', 'project-a'))
  await store.putTicket(ticketOf('t-3', 'project-b'))
  return { store, policy, service, toolAudit, workbench }
}

describe('SuperAgent Ticket 读取范围', () => {
  it('reads only an ended Worker session bound to the exact registered ticket/assignment', async () => {
    const { store, service, toolAudit } = await setup()
    const session = {sessionId:'s1',ticketId:'t-1',assignmentId:'a1',agentId:'agent-product',status:'SUCCEEDED',metrics:{toolCalls:0}}
    await store.putSession(session as never)
    await store.putAssignment({assignmentId:'a1',ticketId:'t-1',agentId:'agent-product',sessionIds:['s1']} as never)
    await expect(service.ticketToolAudit('t-2','s1')).rejects.toThrow()
    await expect(service.ticketToolAudit('t-1','random-native-session')).rejects.toThrow()
    await store.putSession({...session,status:'RUNNING'} as never)
    await expect(service.ticketToolAudit('t-1','s1')).rejects.toThrow()
    expect(toolAudit).not.toHaveBeenCalled()
    await store.putSession(session as never)
    await expect(service.ticketToolAudit('t-1','s1')).resolves.toMatchObject({sessionId:'s1',state:'complete'})
    expect(toolAudit).toHaveBeenCalledExactlyOnceWith('s1',0)
  })

  it('lets a worker read only its own ticket', async () => {
    const { policy, service } = await setup()
    policy.register({ sessionId: 'sa-worker-1', ticketId: 't-1', assignmentId: 'a-1', agentId: 'worker', role: 'worker', preset: 'worker' })

    expect(service.tickets(undefined, 'sa-worker-1').map(item => item.ticketId)).toEqual(['t-1'])
    expect(service.ticket('t-1', 'sa-worker-1').ticket.ticketId).toBe('t-1')
    expect(() => service.ticket('t-2', 'sa-worker-1')).toThrow(/只能读取所属任务单/)
    expect(() => service.tickets('project-a', 'sa-worker-1')).not.toThrow()
    expect(() => service.tickets('project-b', 'sa-worker-1')).toThrow(/超出当前任务单/)
  })

  it('scopes a project orchestrator to its authorized projects and never lists everything', async () => {
    const { policy, service } = await setup()
    policy.register({ sessionId: 'sa-orch-a', ticketId: '', assignmentId: '', agentId: 'orch', role: 'orchestrator', preset: 'workbench-orchestrator', projectIds: ['project-a'] })

    expect(service.tickets(undefined, 'sa-orch-a').map(item => item.ticketId).sort()).toEqual(['t-1', 't-2'])
    expect(() => service.tickets('project-b', 'sa-orch-a')).toThrow(/不在授权范围内/)
    expect(() => service.ticket('t-3', 'sa-orch-a')).toThrow(/不属于授权 Project/)
    expect(service.ticket('t-1', 'sa-orch-a').ticket.ticketId).toBe('t-1')
  })

  it('refuses to infer a scope for an orchestrator without authorized projects', async () => {
    const { policy, service } = await setup()
    policy.register({ sessionId: 'sa-orch-none', ticketId: '', assignmentId: '', agentId: 'orch', role: 'orchestrator', preset: 'workbench-orchestrator' })

    expect(() => service.tickets(undefined, 'sa-orch-none')).toThrow(/缺少授权 Project 范围/)
    expect(() => service.ticket('t-1', 'sa-orch-none')).toThrow(/缺少授权 Project 范围/)
  })

  it('rejects a session that is not registered instead of falling back to the global list', async () => {
    const { service } = await setup()
    expect(() => service.tickets(undefined, 'sa-unknown')).toThrow(/未注册/)
    expect(() => service.ticket('t-1', 'sa-unknown')).toThrow(/未注册/)
  })

  it('keeps the human/Remote read path unchanged', async () => {
    const { service } = await setup()
    expect(service.tickets()).toHaveLength(3)
    expect(service.tickets('project-a').map(item => item.ticketId).sort()).toEqual(['t-1', 't-2'])
    expect(service.ticket('t-3').ticket.ticketId).toBe('t-3')
  })

  it('scopes board (normal and summary) and workflow list to exact project id and canonical root', async () => {
    const { store, service } = await setup()
    await store.putTicket(ticketOf('t-wrong-root', 'project-a', 'C:/old/project-a'))
    await store.putTicket(ticketOf('t-norm-root', 'project-a', 'C:/project-a/'))

    const expectedIds = ['t-1', 't-2', 't-norm-root']

    const fullBoard = await service.board('project-a')
    expect(fullBoard.tickets.map(item => item.ticket.ticketId).sort()).toEqual(expectedIds)
    expect(fullBoard.tasks?.map(item => item.ticket.ticketId).sort()).toEqual(expectedIds)
    expect(fullBoard.stats.total).toBe(3)

    const summaryBoard = await service.board('project-a', true)
    expect(summaryBoard.tickets.map(item => item.ticket.ticketId).sort()).toEqual(expectedIds)
    expect(summaryBoard.tasks).toBeUndefined()
    expect(summaryBoard.stats.total).toBe(3)

    const listedWorkflow = await service.workflow('project-a')
    expect(listedWorkflow.tasks.map(item => item.ticket.ticketId).sort()).toEqual(expectedIds)
  })

  it('enforces project id and canonical root on explicit workflow ticket reads before projection', async () => {
    const { store, service } = await setup()
    await store.putTicket(ticketOf('t-wrong-root', 'project-a', 'C:/old/project-a'))
    await store.putTicket(ticketOf('t-norm-root', 'project-a', 'C:/project-a/'))

    const valid = await service.workflow('project-a', 't-1')
    expect(valid.tasks.map(item => item.ticket.ticketId)).toEqual(['t-1'])

    const normalized = await service.workflow('project-a', 't-norm-root')
    expect(normalized.tasks.map(item => item.ticket.ticketId)).toEqual(['t-norm-root'])

    const eventsSpy = vi.spyOn(store, 'events')
    const foreignError = await service.workflow('project-a', 't-3').catch((error: unknown) => error)
    expect(foreignError).toBeInstanceOf(Error)
    expect((foreignError as Error).message).toMatch(/不属于当前项目/)
    expect((foreignError as Error).message).not.toMatch(/t-3|project-b|C:\/project-b/)

    const wrongRootError = await service.workflow('project-a', 't-wrong-root').catch((error: unknown) => error)
    expect(wrongRootError).toBeInstanceOf(Error)
    expect((wrongRootError as Error).message).toMatch(/不属于当前项目/)
    expect((wrongRootError as Error).message).not.toMatch(/t-wrong-root|old\/project-a/)

    expect(eventsSpy).not.toHaveBeenCalled()
  })
})

function devReviewTicket(ticketId: string, overrides: Partial<TicketRecord> = {}): TicketRecord {
  const base = ticketOf(ticketId, 'project-a')
  return {
    ...base,
    status: 'REVIEW',
    stage: 'development',
    stages: STAGES.map(name => ({
      name,
      status: ['analysis', 'requirements', 'design'].includes(name)
        ? 'PASSED'
        : name === 'development' ? 'REVIEW' : 'PENDING',
    })),
    plan: [
      { id: 'step-development', title: '开发执行', stage: 'development', agentId: 'agent-developer', instruction: '实现', role: 'execute', status: 'PASSED' },
      { id: 'step-development-review', title: '代码审核', stage: 'development', agentId: 'agent-code-reviewer', instruction: '审核', role: 'review', status: 'PENDING' },
    ],
    latestEvalId: `eval-${ticketId}`,
    revision: 2,
    ...overrides,
  }
}

async function assertAuthoritativeNextAction(
  service: SuperagentService,
  projectId: string,
  ticketId: string,
  expected: NextAction,
) {
  const detail = service.ticket(ticketId)
  const board = await service.board(projectId)
  const workflow = await service.workflow(projectId, ticketId)
  const boardTicket = board.tickets.find(item => item.ticket.ticketId === ticketId)
  const boardTask = board.tasks?.find(item => item.ticket.ticketId === ticketId)
  const workflowTask = workflow.tasks.find(item => item.ticket.ticketId === ticketId)

  expect(detail.ticket.nextAction).toEqual(expected)
  expect(boardTicket?.ticket.nextAction).toEqual(expected)
  expect(boardTask?.ticket.nextAction).toEqual(expected)
  expect(boardTask?.nextAction).toEqual(expected)
  expect(workflowTask?.ticket.nextAction).toEqual(expected)
  expect(workflowTask?.nextAction).toEqual(expected)
}

describe('SuperAgent authoritative nextAction projection and relay', () => {
  it('keeps board, ticket, and workflow nextAction identical for automatic vs manual reviewMode', async () => {
    const { store, service } = await setup()
    const ticket = devReviewTicket('t-review')
    await store.putTicket(ticket)
    await store.putEval({
      evalId: 'eval-t-review',
      ticketId: 't-review',
      assignmentId: 'a-dev-1',
      gate: 'PASS',
      checks: [],
      summary: '开发阶段自检通过',
      stage: 'development',
      createdAt: NOW,
    })

    await store.putConfig('project-policy:project-a', JSON.stringify({ codeReviewMode: 'automatic' }))
    await assertAuthoritativeNextAction(service, 'project-a', 't-review', {
      kind: 'wait',
      label: '等待代码独立审核',
      detail: '开发交付的复核不等于独立审核；审核尚未完成，不能验收阶段',
      targetKind: 'code',
    })

    await store.putConfig('project-policy:project-a', JSON.stringify({ codeReviewMode: 'manual' }))
    await assertAuthoritativeNextAction(service, 'project-a', 't-review', {
      kind: 'start-review',
      label: '启动代码独立审核',
      detail: '先派发 Reviewer；审核通过之后才能验收阶段',
      targetKind: 'code',
    })
  })

  it('keeps board, ticket, and workflow nextAction identical during incomplete terminal report recovery', async () => {
    const { store, service } = await setup()
    const ticket = devReviewTicket('t-report-pending')
    const evalRecord: EvalRecord = {
      evalId: 'eval-t-report-pending',
      ticketId: 't-report-pending',
      assignmentId: 'a-dev-2',
      gate: 'PASS',
      checks: [],
      summary: '开发阶段自检通过',
      stage: 'development',
      createdAt: NOW,
    }
    await store.putTicket(ticket)
    await store.putEval(evalRecord)
    await store.putConfig('project-policy:project-a', JSON.stringify({ codeReviewMode: 'manual' }))
    await store.putReport({
      reportId: 'report-pending-1',
      ticketId: 't-report-pending',
      assignmentId: 'a-dev-2',
      sessionId: 's-dev-2',
      state: 'ready',
      summary: '等待收口',
      evidence: [],
      deliverables: [],
      unresolved: [],
      receipt: {
        intentHash: 'c'.repeat(64),
        baseRevision: 1,
        artifacts: [],
        artifactLinks: [],
        terminal: { evalRecord, plan: ticket.plan, attributedTitles: [] },
        complete: false,
      },
      createdAt: NOW,
    })

    await assertAuthoritativeNextAction(service, 'project-a', 't-report-pending', {
      kind: 'wait',
      label: '等待汇报恢复',
      detail: '汇报已登记，正在恢复成果与判定写入。',
    })
  })

  it('keeps board, ticket, and workflow nextAction identical for pending and confirmed version handoff', async () => {
    const { store, service } = await setup()
    const handoffBase = {
      repository: 'org/repo',
      branch: 'superagent/t-handoff',
      checkpoint: 'a'.repeat(40),
      initialBaseCommit: 'b'.repeat(40),
      previousWriter: 'host-a',
      receivingHost: 'host-b',
      hostEpoch: 'epoch-1',
      previousWriterStoppedByHuman: true as const,
      requestedAt: NOW,
    }
    const pendingTicket = devReviewTicket('t-handoff', {
      status: 'BLOCKED',
      blockedReason: '版本交接检查点待核验，禁止派发',
      versionHandoff: { ...handoffBase, state: 'pending' },
    })
    await store.putTicket(pendingTicket)
    await assertAuthoritativeNextAction(service, 'project-a', 't-handoff', {
      kind: 'provide-context',
      label: '确认远端交接检查点',
      detail: '交接未确认，禁止派发。',
    })

    await store.putTicket({
      ...pendingTicket,
      blockedReason: '远端检查点已核实，等待接手人明确启动',
      versionHandoff: { ...handoffBase, state: 'confirmed', confirmedAt: NOW },
      revision: 3,
    })
    await assertAuthoritativeNextAction(service, 'project-a', 't-handoff', {
      kind: 'retry',
      label: '开始接手',
      detail: '远端检查点已核实，等待接手人明确启动。',
    })
  })

  it('relays authoritative persisted ticket facts and nextAction without claiming human action on wait/none', async () => {
    const { store, policy, service } = await setup()
    const orchSessionId = service.orchestratorSession('project-a', 'C:/project-a')
    policy.register({
      sessionId: orchSessionId,
      ticketId: '',
      assignmentId: '',
      agentId: 'orch',
      role: 'orchestrator',
      preset: 'workbench-orchestrator',
      projectIds: ['project-a'],
    })
    const deliverSpy = vi.spyOn(
      service as unknown as { deliver: (ticketId: string, sessionId: string, text: string, meta: unknown) => Promise<boolean> },
      'deliver',
    ).mockResolvedValue(true)
    const relay = (
      service as unknown as {
        relay: (ticket: TicketRecord, report: ReportRecord, evalRecord: EvalRecord, assignment: AssignmentRecord) => Promise<void>
      }
    ).relay.bind(service)

    const ticket = devReviewTicket('t-relay')
    const evalRecord: EvalRecord = {
      evalId: 'eval-t-relay',
      ticketId: 't-relay',
      assignmentId: 'a-relay-1',
      gate: 'PASS',
      checks: [],
      summary: '开发阶段自检通过',
      stage: 'development',
      createdAt: NOW,
    }
    const report: ReportRecord = {
      reportId: 'report-relay-1',
      ticketId: 't-relay',
      assignmentId: 'a-relay-1',
      sessionId: 's-relay-1',
      state: 'ready',
      summary: '已完成核心改动',
      evidence: [],
      deliverables: ['src/app.ts'],
      unresolved: [],
      createdAt: NOW,
    }
    const assignment: AssignmentRecord = {
      assignmentId: 'a-relay-1',
      ticketId: 't-relay',
      agentId: 'agent-developer',
      stage: 'development',
      instruction: '实现',
      expectedOutput: '代码',
      status: 'ENDED',
      stepId: 'step-development',
      role: 'execute',
      sessionIds: ['s-relay-1'],
      attempt: 1,
      createdAt: NOW,
    }
    await store.putTicket(ticket)
    await store.putEval(evalRecord)

    // Automatic reviewMode: authoritative nextAction is wait -> must not claim human action or retry.
    await store.putConfig('project-policy:project-a', JSON.stringify({ codeReviewMode: 'automatic' }))
    await relay(ticket, report, evalRecord, assignment)
    expect(deliverSpy).toHaveBeenCalledTimes(1)
    expect(deliverSpy.mock.calls[0][1]).toBe(orchSessionId)
    expect(deliverSpy.mock.calls[0][2]).toContain('需要你处理：暂不需要人工动作')
    expect(deliverSpy.mock.calls[0][2]).not.toContain('重试开发')

    // Manual reviewMode: authoritative nextAction is start-review -> relays exact human action label.
    await store.putConfig('project-policy:project-a', JSON.stringify({ codeReviewMode: 'manual' }))
    await relay(ticket, report, evalRecord, assignment)
    expect(deliverSpy).toHaveBeenCalledTimes(2)
    expect(deliverSpy.mock.calls[1][2]).toContain('需要你处理：启动代码独立审核')

    // Incomplete terminal report overrides manual reviewMode to wait -> must not claim human action.
    await store.putReport({
      ...report,
      reportId: 'report-relay-pending',
      receipt: {
        intentHash: 'd'.repeat(64),
        baseRevision: 1,
        artifacts: [],
        artifactLinks: [],
        terminal: { evalRecord, plan: ticket.plan, attributedTitles: [] },
        complete: false,
      },
    })
    await relay(ticket, report, evalRecord, assignment)
    expect(deliverSpy).toHaveBeenCalledTimes(3)
    expect(deliverSpy.mock.calls[2][2]).toContain('需要你处理：暂不需要人工动作')

    // Stale ticket argument: relay must read persisted latest ticket state/revision/nextAction from store.
    await store.completeReport('report-relay-pending')
    const completedAt = '2026-11-28T01:00:00.000Z'
    await store.putTicket({ ...ticket, status: 'COMPLETED', revision: 5, updatedAt: completedAt, completedAt })
    await relay(ticket, report, evalRecord, assignment)
    expect(deliverSpy).toHaveBeenCalledTimes(4)
    expect(deliverSpy.mock.calls[3][2]).toContain('任务状态：COMPLETED · revision 5')
    expect(deliverSpy.mock.calls[3][2]).toContain(`状态版本：revision 5 · ${completedAt}`)
    expect(deliverSpy.mock.calls[3][2]).toContain('需要你处理：暂不需要人工动作')
  })

  it('uses historical report stage in heading and separates current next-stage state and nextAction', async () => {
    const { store, policy, service } = await setup()
    const orchSessionId = service.orchestratorSession('project-a', 'C:/project-a')
    policy.register({
      sessionId: orchSessionId,
      ticketId: '',
      assignmentId: '',
      agentId: 'orch',
      role: 'orchestrator',
      preset: 'workbench-orchestrator',
      projectIds: ['project-a'],
    })
    const deliverSpy = vi.spyOn(
      service as unknown as { deliver: (ticketId: string, sessionId: string, text: string, meta: unknown) => Promise<boolean> },
      'deliver',
    ).mockResolvedValue(true)
    const relay = (
      service as unknown as {
        relay: (ticket: TicketRecord, report: ReportRecord, evalRecord: EvalRecord, assignment: AssignmentRecord) => Promise<void>
      }
    ).relay.bind(service)

    const staleDevTicket = devReviewTicket('t-relay-hist')
    const advancedAt = '2026-11-28T02:00:00.000Z'
    const currentTestingTicket: TicketRecord = {
      ...staleDevTicket,
      status: 'READY',
      stage: 'testing',
      stages: STAGES.map(name => ({
        name,
        status: ['analysis', 'requirements', 'design', 'development'].includes(name)
          ? 'PASSED'
          : name === 'testing' ? 'READY' : 'PENDING',
      })),
      plan: [
        { id: 'step-development', title: '开发执行', stage: 'development', agentId: 'agent-developer', instruction: '实现', role: 'execute', status: 'PASSED' },
        { id: 'step-development-review', title: '代码审核', stage: 'development', agentId: 'agent-code-reviewer', instruction: '审核', role: 'review', status: 'PASSED' },
        { id: 'step-testing', title: '测试执行', stage: 'testing', agentId: 'agent-tester', instruction: '测试', role: 'test', status: 'PENDING' },
      ],
      revision: 4,
      updatedAt: advancedAt,
    }
    const devEval: EvalRecord = {
      evalId: 'eval-t-relay-hist',
      ticketId: 't-relay-hist',
      assignmentId: 'a-dev-hist',
      gate: 'PASS',
      checks: [],
      summary: '开发阶段自检通过',
      stage: 'development',
      createdAt: NOW,
    }
    const devReport: ReportRecord = {
      reportId: 'report-t-relay-hist',
      ticketId: 't-relay-hist',
      assignmentId: 'a-dev-hist',
      sessionId: 's-dev-hist',
      state: 'ready',
      summary: '历史开发阶段汇报',
      evidence: [],
      deliverables: ['src/feature.ts'],
      unresolved: [],
      createdAt: NOW,
    }
    const devAssignment: AssignmentRecord = {
      assignmentId: 'a-dev-hist',
      ticketId: 't-relay-hist',
      agentId: 'agent-developer',
      stage: 'development',
      instruction: '实现',
      expectedOutput: '代码',
      status: 'ENDED',
      stepId: 'step-development',
      role: 'execute',
      sessionIds: ['s-dev-hist'],
      attempt: 1,
      createdAt: NOW,
    }
    await store.putTicket(currentTestingTicket)
    await store.putEval(devEval)

    await relay(staleDevTicket, devReport, devEval, devAssignment)
    expect(deliverSpy).toHaveBeenCalledTimes(1)
    expect(deliverSpy.mock.calls[0][1]).toBe(orchSessionId)

    const text = deliverSpy.mock.calls[0][2]
    const currentAction = service.ticket('t-relay-hist').ticket.nextAction
    expect(currentAction).toBeDefined()
    const expectedNextStep = currentAction!.kind === 'none' || currentAction!.kind === 'wait'
      ? '暂不需要人工动作'
      : currentAction!.label

    expect(text).toContain('[Ticket t-relay-hist] 开发阶段执行汇报')
    expect(text).not.toContain('测试阶段执行汇报')
    expect(text).toContain('汇报阶段：开发（development）')
    expect(text).toContain('--- 当前任务状态（以最新持久化状态为准） ---')
    expect(text).toContain('当前阶段：测试（testing）')
    expect(text).toContain('任务状态：READY · revision 4')
    expect(text).toContain(`状态版本：revision 4 · ${advancedAt}`)
    expect(text).toContain(`需要你处理：${expectedNextStep}`)
    expect(text.indexOf('汇报摘要：历史开发阶段汇报')).toBeLessThan(text.indexOf('--- 当前任务状态（以最新持久化状态为准） ---'))
    expect(text.indexOf('--- 当前任务状态（以最新持久化状态为准） ---')).toBeLessThan(text.indexOf('当前阶段：测试（testing）'))
  })

  it('blocks relay on missing current ticket, moved project root, cross-scope, or mismatched provenance while keeping valid relay working', async () => {
    const { store, policy, service, workbench } = await setup()
    const orchSessionId = service.orchestratorSession('project-a', 'C:/project-a')
    const movedOrchSessionId = service.orchestratorSession('project-a', 'C:/moved/project-a')
    policy.register({
      sessionId: orchSessionId,
      ticketId: '',
      assignmentId: '',
      agentId: 'orch',
      role: 'orchestrator',
      preset: 'workbench-orchestrator',
      projectIds: ['project-a'],
    })
    policy.register({
      sessionId: movedOrchSessionId,
      ticketId: '',
      assignmentId: '',
      agentId: 'orch-moved',
      role: 'orchestrator',
      preset: 'workbench-orchestrator',
      projectIds: ['project-a'],
    })
    const deliverSpy = vi.spyOn(
      service as unknown as { deliver: (ticketId: string, sessionId: string, text: string, meta: unknown) => Promise<boolean> },
      'deliver',
    ).mockResolvedValue(true)
    const relay = (
      service as unknown as {
        relay: (ticket: TicketRecord, report: ReportRecord, evalRecord: EvalRecord, assignment: AssignmentRecord) => Promise<void>
      }
    ).relay.bind(service)

    const ticket = devReviewTicket('t-relay-guard')
    const evalRecord: EvalRecord = {
      evalId: 'eval-t-relay-guard',
      ticketId: 't-relay-guard',
      assignmentId: 'a-guard-1',
      gate: 'PASS',
      checks: [],
      summary: '开发阶段自检通过',
      stage: 'development',
      createdAt: NOW,
    }
    const report: ReportRecord = {
      reportId: 'report-t-relay-guard',
      ticketId: 't-relay-guard',
      assignmentId: 'a-guard-1',
      sessionId: 's-guard-1',
      state: 'ready',
      summary: '已完成核心改动',
      evidence: [],
      deliverables: ['src/app.ts'],
      unresolved: [],
      createdAt: NOW,
    }
    const assignment: AssignmentRecord = {
      assignmentId: 'a-guard-1',
      ticketId: 't-relay-guard',
      agentId: 'agent-developer',
      stage: 'development',
      instruction: '实现',
      expectedOutput: '代码',
      status: 'ENDED',
      stepId: 'step-development',
      role: 'execute',
      sessionIds: ['s-guard-1'],
      attempt: 1,
      createdAt: NOW,
    }

    // 1. Missing current ticket in store: must not fall back to stale ticket argument or send.
    await relay(ticket, report, evalRecord, assignment)
    expect(deliverSpy).not.toHaveBeenCalled()

    // Persist ticket and eval for remaining checks.
    await store.putTicket(ticket)
    await store.putEval(evalRecord)

    // 2. Mismatched report/eval/assignment provenance: must not send.
    await relay(ticket, { ...report, ticketId: 't-1' }, evalRecord, assignment)
    await relay(ticket, report, { ...evalRecord, assignmentId: 'a-other' }, assignment)
    await relay(ticket, report, evalRecord, { ...assignment, ticketId: 't-1' })
    expect(deliverSpy).not.toHaveBeenCalled()

    // 3. Moved authoritative project root: must not send to old or new orchestrator session.
    const projectSpy = vi.spyOn(workbench, 'project').mockResolvedValue({
      id: 'project-a',
      projectRoot: 'C:/moved/project-a',
    } as never)
    await relay(ticket, report, evalRecord, assignment)
    expect(deliverSpy).not.toHaveBeenCalled()
    projectSpy.mockRestore()

    // 4. Original ticket scope differs from current authoritative project root: must not send.
    await relay({ ...ticket, projectRoot: 'C:/old/project-a' }, report, evalRecord, assignment)
    expect(deliverSpy).not.toHaveBeenCalled()

    // 5. Valid path still works and delivers to authoritative orchestrator session.
    await store.putConfig('project-policy:project-a', JSON.stringify({ codeReviewMode: 'manual' }))
    await relay(ticket, report, evalRecord, assignment)
    expect(deliverSpy).toHaveBeenCalledTimes(1)
    expect(deliverSpy.mock.calls[0][1]).toBe(orchSessionId)
    expect(deliverSpy.mock.calls[0][2]).toContain('[Ticket t-relay-guard] 开发阶段执行汇报')
    expect(deliverSpy.mock.calls[0][2]).toContain('需要你处理：启动代码独立审核')
  })

  it('rereads fresh persisted ticket after deferred requireProject and aborts if moved or missing', async () => {
    const { store, policy, service, workbench } = await setup()
    const orchSessionId = service.orchestratorSession('project-a', 'C:/project-a')
    policy.register({
      sessionId: orchSessionId,
      ticketId: '',
      assignmentId: '',
      agentId: 'orch',
      role: 'orchestrator',
      preset: 'workbench-orchestrator',
      projectIds: ['project-a'],
    })
    const deliverSpy = vi.spyOn(
      service as unknown as { deliver: (ticketId: string, sessionId: string, text: string, meta: unknown) => Promise<boolean> },
      'deliver',
    ).mockResolvedValue(true)
    const relay = (
      service as unknown as {
        relay: (ticket: TicketRecord, report: ReportRecord, evalRecord: EvalRecord, assignment: AssignmentRecord) => Promise<void>
      }
    ).relay.bind(service)

    const deferred = <T>() => {
      let resolve!: (value: T) => void
      const promise = new Promise<T>(res => { resolve = res })
      return { promise, resolve }
    }

    const priorTicket = devReviewTicket('t-relay-deferred')
    const updatedAt = '2026-11-28T03:00:00.000Z'
    const updatedTicket: TicketRecord = {
      ...priorTicket,
      status: 'READY',
      stage: 'testing',
      stages: STAGES.map(name => ({
        name,
        status: ['analysis', 'requirements', 'design', 'development'].includes(name)
          ? 'PASSED'
          : name === 'testing' ? 'READY' : 'PENDING',
      })),
      plan: [
        { id: 'step-development', title: '开发执行', stage: 'development', agentId: 'agent-developer', instruction: '实现', role: 'execute', status: 'PASSED' },
        { id: 'step-development-review', title: '代码审核', stage: 'development', agentId: 'agent-code-reviewer', instruction: '审核', role: 'review', status: 'PASSED' },
        { id: 'step-testing', title: '测试执行', stage: 'testing', agentId: 'agent-tester', instruction: '测试', role: 'test', status: 'PENDING' },
      ],
      revision: 4,
      updatedAt,
    }
    const devEval: EvalRecord = {
      evalId: 'eval-t-relay-deferred',
      ticketId: 't-relay-deferred',
      assignmentId: 'a-dev-deferred',
      gate: 'PASS',
      checks: [],
      summary: '开发阶段自检通过',
      stage: 'development',
      createdAt: NOW,
    }
    const devReport: ReportRecord = {
      reportId: 'report-t-relay-deferred',
      ticketId: 't-relay-deferred',
      assignmentId: 'a-dev-deferred',
      sessionId: 's-dev-deferred',
      state: 'ready',
      summary: '历史开发阶段汇报',
      evidence: [],
      deliverables: ['src/feature.ts'],
      unresolved: [],
      createdAt: NOW,
    }
    const devAssignment: AssignmentRecord = {
      assignmentId: 'a-dev-deferred',
      ticketId: 't-relay-deferred',
      agentId: 'agent-developer',
      stage: 'development',
      instruction: '实现',
      expectedOutput: '代码',
      status: 'ENDED',
      stepId: 'step-development',
      role: 'execute',
      sessionIds: ['s-dev-deferred'],
      attempt: 1,
      createdAt: NOW,
    }
    await store.putTicket(priorTicket)
    await store.putEval(devEval)

    // 1. Update persisted ticket (same root) while requireProject is pending: must deliver latest revision/stage and keep historical assignment.stage.
    const pendingSameRoot = deferred<{ id: string; projectRoot: string }>()
    const projectSpy = vi.spyOn(workbench, 'project').mockImplementationOnce(() => pendingSameRoot.promise as never)
    const relaySameRoot = relay(priorTicket, devReport, devEval, devAssignment)
    await store.putTicket(updatedTicket)
    pendingSameRoot.resolve({ id: 'project-a', projectRoot: 'C:/project-a' })
    await relaySameRoot

    expect(deliverSpy).toHaveBeenCalledTimes(1)
    expect(deliverSpy.mock.calls[0][1]).toBe(orchSessionId)
    const text = deliverSpy.mock.calls[0][2]
    expect(text).toContain('[Ticket t-relay-deferred] 开发阶段执行汇报')
    expect(text).toContain('汇报阶段：开发（development）')
    expect(text).toContain('当前阶段：测试（testing）')
    expect(text).toContain('任务状态：READY · revision 4')
    expect(text).toContain(`状态版本：revision 4 · ${updatedAt}`)

    // 2. Move persisted ticket root while requireProject is pending: must not deliver.
    const pendingMovedRoot = deferred<{ id: string; projectRoot: string }>()
    projectSpy.mockImplementationOnce(() => pendingMovedRoot.promise as never)
    const relayMovedRoot = relay(priorTicket, devReport, devEval, devAssignment)
    await store.putTicket({ ...updatedTicket, projectRoot: 'C:/moved/project-a', revision: 5 })
    pendingMovedRoot.resolve({ id: 'project-a', projectRoot: 'C:/project-a' })
    await relayMovedRoot
    expect(deliverSpy).toHaveBeenCalledTimes(1)

    // 3. Remove persisted ticket while requireProject is pending: must not deliver.
    await store.putTicket(updatedTicket)
    const pendingMissing = deferred<{ id: string; projectRoot: string }>()
    projectSpy.mockImplementationOnce(() => pendingMissing.promise as never)
    const relayMissing = relay(priorTicket, devReport, devEval, devAssignment)
    const ticketSpy = vi.spyOn(store, 'ticket').mockReturnValue(undefined)
    pendingMissing.resolve({ id: 'project-a', projectRoot: 'C:/project-a' })
    await relayMissing
    ticketSpy.mockRestore()
    projectSpy.mockRestore()
    expect(deliverSpy).toHaveBeenCalledTimes(1)
  })
})
