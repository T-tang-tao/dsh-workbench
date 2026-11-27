import { describe, expect, it, vi } from 'vitest'
import { AGENT_SEEDS } from '../../src/superagent/host/agents.ts'
import { DEFAULT_CONFIG } from '../../src/superagent/host/config.ts'
import { Dispatcher, type DispatchDeps } from '../../src/superagent/host/dispatch.ts'
import type { ExecutionIsolationManager } from '../../src/superagent/host/isolation.ts'
import type { Runtime } from '../../src/superagent/host/runtime.ts'
import type { AssignmentRecord, IsolationRecord, SessionRecord, TicketRecord } from '../../src/superagent/host/schema.ts'
import { Store } from '../../src/superagent/host/store.ts'
import { PolicyEngine as PolicyEngineImpl } from '../../src/superagent/host/policy.ts'

const NOW = '2026-11-27T10:00:00.000Z'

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

function ticketOf(ticketId = 'SA-DISPATCH'): TicketRecord {
  return {
    ticketId,
    projectId: 'demo',
    projectRoot: 'C:/workspace/demo',
    title: '派发准备补偿',
    goal: '模拟 Dispatcher 在准备阶段的持久化失败',
    kind: 'requirement',
    sourceKind: 'chat',
    status: 'READY',
    stage: 'analysis',
    stages: [
      { name: 'analysis', status: 'READY' },
      { name: 'requirements', status: 'PENDING' },
      { name: 'design', status: 'PENDING' },
      { name: 'development', status: 'PENDING' },
      { name: 'testing', status: 'PENDING' },
      { name: 'delivery', status: 'PENDING' },
    ],
    acceptance: [{ acId: 'AC-1', text: '派发失败时状态应收敛', status: 'pending' }],
    plan: [],
    autonomy: 'manual',
    priority: 'P2',
    mode: 'async',
    attempt: 0,
    maxAttempts: 3,
    dependsOn: [],
    revision: 1,
    createdBy: 'tester',
    createdAt: NOW,
    updatedAt: NOW,
    links: [],
  }
}

function endedAssignment(ticketId: string): AssignmentRecord {
  return {
    assignmentId: `asg-${ticketId}-1`,
    ticketId,
    agentId: 'agent-product',
    stage: 'analysis',
    instruction: '执行',
    expectedOutput: 'Report',
    status: 'ENDED',
    sessionIds: ['sa-old-session'],
    currentSessionId: 'sa-old-session',
    attempt: 1,
    createdAt: NOW,
    endedAt: NOW,
    endReason: 'FAILED',
  }
}

function endedSession(ticketId: string, assignmentId: string): SessionRecord {
  return {
    sessionId: 'sa-old-session',
    assignmentId,
    ticketId,
    agentId: 'agent-product',
    preset: 'requirement-engineer',
    status: 'FAILED',
    startedAt: NOW,
    endedAt: NOW,
    error: 'previous attempt failed',
    metrics: { messages: 0, toolCalls: 0 },
  }
}

async function fixture(options: {
  deliver?: DispatchDeps['deliver']
  ensureSession?: Runtime['ensureSession']
} = {}) {
  const store = new Store(memoryDomain() as never)
  for (const agent of AGENT_SEEDS) await store.putAgent(agent)
  const policy = new PolicyEngineImpl(store, { ...DEFAULT_CONFIG })
  const runtime = {
    ensureSession: options.ensureSession ?? vi.fn(async ({ sessionId }: { sessionId: string }) => ({ id: sessionId })),
    cancel: vi.fn(async () => undefined),
  } as unknown as Runtime
  const isolation = {
    acquire: vi.fn(async (request: { ticketId: string; assignmentId: string; sessionId: string; projectRoot: string; intent: 'read' | 'write' | 'test' }) => {
      const record: IsolationRecord = {
        isolationId: `iso-${request.assignmentId}-${request.sessionId}`,
        ticketId: request.ticketId,
        assignmentId: request.assignmentId,
        sessionId: request.sessionId,
        projectRoot: request.projectRoot,
        executionRoot: request.projectRoot,
        dataRoot: `/tmp/${request.assignmentId}/data`,
        reportRoot: `/tmp/${request.assignmentId}/reports`,
        env: {},
        intent: request.intent,
        mode: 'directory',
        status: 'leased',
        cleanup: 'retain-on-failure',
        createdAt: NOW,
      }
      await store.putIsolation(record)
      return record
    }),
    release: vi.fn(async (id: string, reason: string) => {
      if (store.isolation(id)) await store.updateIsolation(id, current => ({ ...current, status: 'released', releasedAt: NOW, releaseReason: reason }))
    }),
    releaseForAssignment: vi.fn(async () => undefined),
  } as unknown as ExecutionIsolationManager
  const deps: DispatchDeps = {
    store,
    policy,
    runtime,
    isolation,
    revalidate: async () => undefined,
    instruction: () => '执行任务',
    workerPrompt: () => '请开始执行',
    timeoutMinutes: () => 30,
    writeArtifacts: async () => undefined,
    deliver: options.deliver ?? (async () => undefined),
  }
  const dispatcher = new Dispatcher(deps)
  return { store, policy, runtime, isolation, dispatcher }
}

describe('Dispatcher preparation compensation', () => {
  it('compensates a Session write that committed before the storage call reported failure', async () => {
    const { store, runtime, dispatcher } = await fixture()
    const ticket = ticketOf()
    await store.putTicket(ticket)
    const putSession = store.putSession.bind(store)
    vi.spyOn(store, 'putSession').mockImplementationOnce(async session => {
      await putSession(session)
      throw new Error('session write acknowledgement lost')
    })

    await expect(dispatcher.dispatch(ticket)).rejects.toThrow('session write acknowledgement lost')

    const assignment = store.assignments(ticket.ticketId)[0]!
    const session = store.sessions(ticket.ticketId)[0]!
    expect(assignment).toMatchObject({ status: 'ENDED', endReason: 'FAILED' })
    expect(session).toMatchObject({ status: 'FAILED', error: 'session write acknowledgement lost' })
    expect(store.ticket(ticket.ticketId)).toMatchObject({
      status: 'BLOCKED',
      activeAssignmentId: assignment.assignmentId,
      blockedReason: expect.stringContaining('session write acknowledgement lost'),
    })
    expect(runtime.cancel).toHaveBeenCalledWith(session.sessionId)
    expect(store.events(ticket.ticketId).filter(event => event.type === 'assignment.failed')).toHaveLength(1)
  })

  it('does not leave a Ticket prepared when the Assignment insert itself fails', async () => {
    const { store, dispatcher } = await fixture()
    const ticket = ticketOf()
    await store.putTicket(ticket)
    vi.spyOn(store, 'putAssignment').mockRejectedValueOnce(new Error('assignment insert failed'))

    await expect(dispatcher.dispatch(ticket)).rejects.toThrow('assignment insert failed')

    expect(store.assignments(ticket.ticketId)).toHaveLength(0)
    expect(store.sessions(ticket.ticketId)).toHaveLength(0)
    expect(store.ticket(ticket.ticketId)).toMatchObject({ status: 'READY', attempt: 0 })
    expect(store.ticket(ticket.ticketId)).not.toHaveProperty('activeAssignmentId')
    expect(store.events(ticket.ticketId)).toHaveLength(0)
  })

  it('compensates an Assignment-session link write that committed before reporting failure', async () => {
    const { store, runtime, dispatcher } = await fixture()
    const ticket = ticketOf()
    await store.putTicket(ticket)
    const updateAssignment = store.updateAssignment.bind(store)
    vi.spyOn(store, 'updateAssignment').mockImplementationOnce(async (id, update) => {
      await updateAssignment(id, update)
      throw new Error('assignment session link acknowledgement lost')
    })

    await expect(dispatcher.dispatch(ticket)).rejects.toThrow('assignment session link acknowledgement lost')

    const assignment = store.assignments(ticket.ticketId)[0]
    const session = store.sessions(ticket.ticketId)[0]
    expect(assignment).toMatchObject({ status: 'ENDED', endReason: 'FAILED', currentSessionId: session.sessionId })
    expect(session).toMatchObject({ status: 'FAILED', error: 'assignment session link acknowledgement lost' })
    expect(store.ticket(ticket.ticketId)).toMatchObject({ status: 'BLOCKED', activeAssignmentId: assignment.assignmentId })
    expect(runtime.cancel).toHaveBeenCalledWith(session.sessionId)
  })

  it('blocks the Ticket when its ASSIGNED write committed but the storage acknowledgement failed', async () => {
    const { store, dispatcher } = await fixture()
    const ticket = ticketOf()
    await store.putTicket(ticket)
    const updateTicket = store.updateTicket.bind(store)
    vi.spyOn(store, 'updateTicket').mockImplementationOnce(async (id, update) => {
      await updateTicket(id, update)
      throw new Error('ticket write acknowledgement lost')
    })

    await expect(dispatcher.dispatch(ticket)).rejects.toThrow('ticket write acknowledgement lost')

    const assignment = store.assignments(ticket.ticketId)[0]!
    expect(assignment.status).toBe('ENDED')
    expect(store.ticket(ticket.ticketId)).toMatchObject({
      status: 'BLOCKED',
      activeAssignmentId: assignment.assignmentId,
      blockedReason: expect.stringContaining('ticket write acknowledgement lost'),
    })
    expect(store.sessions(ticket.ticketId)).toHaveLength(0)
  })

  it('leaves the Ticket unchanged when the first Ticket write fails and allocates a new attempt on retry', async () => {
    const { store, dispatcher } = await fixture()
    const ticket = ticketOf()
    await store.putTicket(ticket)
    vi.spyOn(store, 'updateTicket').mockRejectedValueOnce(new Error('ticket preparation write failed'))

    await expect(dispatcher.dispatch(ticket)).rejects.toThrow('ticket preparation write failed')
    expect(store.ticket(ticket.ticketId)).toMatchObject({ status: 'READY', attempt: 0 })
    expect(store.ticket(ticket.ticketId)).not.toHaveProperty('activeAssignmentId')
    expect(store.assignments(ticket.ticketId)).toMatchObject([{ assignmentId: 'asg-SA-DISPATCH-1', status: 'ENDED', endReason: 'FAILED' }])
    expect(store.sessions(ticket.ticketId)).toHaveLength(0)

    await dispatcher.dispatch(ticket)
    expect(store.assignments(ticket.ticketId).map(item => item.assignmentId)).toEqual(['asg-SA-DISPATCH-1', 'asg-SA-DISPATCH-2'])
    expect(store.assignments(ticket.ticketId).filter(item => item.status === 'RUNNING')).toHaveLength(1)
    expect(store.sessions(ticket.ticketId).filter(item => item.status === 'RUNNING')).toHaveLength(1)
  })

  it('does not block a Ticket after a newer Assignment has taken ownership', async () => {
    let state: Awaited<ReturnType<typeof fixture>> | undefined
    const deliver: DispatchDeps['deliver'] = async (ticketId) => {
      const { store } = state!
      const newer: AssignmentRecord = {
        assignmentId: `asg-${ticketId}-later`,
        ticketId,
        agentId: 'agent-product',
        stage: 'analysis',
        instruction: '接管执行',
        expectedOutput: 'Report',
        status: 'DISPATCHING',
        sessionIds: [],
        attempt: 2,
        createdAt: NOW,
      }
      await store.putAssignment(newer)
      await store.updateTicket(ticketId, current => ({
        ...current,
        status: 'ASSIGNED',
        activeAssignmentId: newer.assignmentId,
        attempt: 2,
        revision: current.revision + 1,
        updatedAt: NOW,
      }))
      throw new Error('old delivery failed after ownership changed')
    }
    state = await fixture({ deliver })
    const ticket = ticketOf()
    await state.store.putTicket(ticket)

    await expect(state.dispatcher.dispatch(ticket)).rejects.toThrow('old delivery failed after ownership changed')

    const current = state.store.ticket(ticket.ticketId)!
    expect(current).toMatchObject({ status: 'ASSIGNED', activeAssignmentId: `asg-${ticket.ticketId}-later`, attempt: 2 })
    expect(state.store.assignment(`asg-${ticket.ticketId}-1`)?.status).toBe('ENDED')
    expect(state.store.assignment(`asg-${ticket.ticketId}-later`)?.status).toBe('DISPATCHING')
  })

  it('serializes simultaneous dispatch requests for one Ticket into a single active Assignment', async () => {
    let started!: () => void
    let release!: () => void
    const atDelivery = new Promise<void>(resolve => { started = resolve })
    const releaseDelivery = new Promise<void>(resolve => { release = resolve })
    const deliver: DispatchDeps['deliver'] = async () => {
      started()
      await releaseDelivery
    }
    const { store, dispatcher } = await fixture({ deliver })
    const ticket = ticketOf()
    await store.putTicket(ticket)

    const first = dispatcher.dispatch(ticket)
    await atDelivery
    const second = dispatcher.dispatch(ticket)
    release()
    await expect(first).resolves.toBeUndefined()
    await expect(second).rejects.toThrow('Ticket 已有活动 Assignment')
    expect(store.assignments(ticket.ticketId)).toHaveLength(1)
    expect(store.assignments(ticket.ticketId).filter(item => item.status === 'RUNNING')).toHaveLength(1)
    expect(store.sessions(ticket.ticketId).filter(item => item.status === 'RUNNING')).toHaveLength(1)
  })

  it('compensates a persisted relaunch Session when the relaunch Ticket write fails', async () => {
    const { store, runtime, dispatcher } = await fixture()
    const ticket = ticketOf()
    const prior = endedAssignment(ticket.ticketId)
    ticket.status = 'BLOCKED'
    ticket.attempt = 1
    ticket.activeAssignmentId = prior.assignmentId
    await store.putTicket(ticket)
    await store.putAssignment(prior)
    await store.putSession(endedSession(ticket.ticketId, prior.assignmentId))
    vi.spyOn(store, 'updateTicket').mockRejectedValueOnce(new Error('relaunch ticket write failed'))

    await expect(dispatcher.relaunch(ticket, prior, 'resume')).rejects.toThrow('relaunch ticket write failed')

    expect(store.assignment(prior.assignmentId)?.status).toBe('ENDED')
    const sessions = store.sessions(ticket.ticketId)
    expect(sessions).toHaveLength(2)
    expect(sessions.find(item => item.sessionId !== 'sa-old-session')).toMatchObject({
      status: 'FAILED',
      error: 'relaunch ticket write failed',
    })
    expect(store.ticket(ticket.ticketId)).toMatchObject({ status: 'BLOCKED', activeAssignmentId: prior.assignmentId })
    expect(runtime.cancel).toHaveBeenCalledTimes(1)
  })
})
