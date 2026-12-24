import { describe, expect, it } from 'vitest'
import { StopCoordinator } from '../../src/superagent/host/stop.ts'
import type { AssignmentRecord, IsolationRecord, SessionRecord, TicketRecord } from '../../src/superagent/host/schema.ts'
import type { StopOutcome } from '../../src/superagent/host/runtime.ts'
import type { Store } from '../../src/superagent/host/store.ts'

const NOW = '2026-12-06T00:00:00.000Z'

function sessionRecord(): SessionRecord {
  return {
    sessionId: 'S1',
    assignmentId: 'A1',
    ticketId: 'T1',
    agentId: 'agent-developer',
    preset: 'development-engineer',
    status: 'RUNNING',
    startedAt: NOW,
    hostEpoch: 'h1',
    metrics: { messages: 0, toolCalls: 0 },
  }
}

function assignmentRecord(): AssignmentRecord {
  return {
    assignmentId: 'A1',
    ticketId: 'T1',
    agentId: 'agent-developer',
    stage: 'analysis',
    instruction: '执行',
    expectedOutput: 'report',
    status: 'ENDED',
    sessionIds: ['S1'],
    currentSessionId: 'S1',
    attempt: 1,
    createdAt: NOW,
    endedAt: NOW,
    endReason: 'CANCELLED',
  }
}

function isolationRecord(): IsolationRecord {
  return {
    isolationId: 'I1',
    ticketId: 'T1',
    assignmentId: 'A1',
    sessionId: 'S1',
    projectRoot: 'C:/demo',
    executionRoot: 'C:/demo/.iso',
    dataRoot: 'C:/demo/.iso/data',
    reportRoot: 'C:/demo/.iso/reports',
    env: {},
    intent: 'write',
    mode: 'directory',
    status: 'leased',
    cleanup: 'on-complete',
    createdAt: NOW,
  }
}

function ticketRecord(): TicketRecord {
  return {
    ticketId: 'T1',
    projectId: 'demo',
    projectRoot: 'C:/demo',
    title: '停止协议',
    goal: '验证停止',
    kind: 'requirement',
    sourceKind: 'chat',
    status: 'IN_PROGRESS',
    stage: 'analysis',
    stages: [{ name: 'analysis', status: 'RUNNING' }],
    acceptance: [{ acId: 'AC-1', text: '完成', status: 'pending' }],
    plan: [],
    autonomy: 'manual',
    priority: 'P2',
    mode: 'async',
    attempt: 1,
    maxAttempts: 3,
    dependsOn: [],
    revision: 1,
    createdBy: 'tester',
    createdAt: NOW,
    updatedAt: NOW,
    links: [],
  }
}

function memoryStore() {
  const sessions = new Map([[ 'S1', sessionRecord() ]])
  const assignments = new Map([[ 'A1', assignmentRecord() ]])
  const isolations = new Map([[ 'I1', isolationRecord() ]])
  const tickets = new Map([[ 'T1', ticketRecord() ]])
  const events: { ticketId: string; type: string }[] = []
  const order: string[] = []
  let failSessionWrite = false
  const store = {
    order,
    events,
    failSessionWrite(value: boolean) { failSessionWrite = value },
    session: (id: string) => sessions.get(id),
    assignment: (id: string) => assignments.get(id),
    isolations: () => [...isolations.values()],
    updateSession: async (id: string, update: (current: SessionRecord) => SessionRecord) => {
      order.push('persist-session')
      if (failSessionWrite) throw new Error('session write failed')
      const current = sessions.get(id)
      if (!current) throw new Error(`missing session ${id}`)
      const next = update(current)
      sessions.set(id, next)
      return next
    },
    updateAssignment: async (id: string, update: (current: AssignmentRecord) => AssignmentRecord) => {
      order.push('persist-assignment')
      const current = assignments.get(id)
      if (!current) throw new Error(`missing assignment ${id}`)
      const next = update(current)
      assignments.set(id, next)
      return next
    },
    updateIsolation: async (id: string, update: (current: IsolationRecord) => IsolationRecord) => {
      order.push('persist-isolation')
      const current = isolations.get(id)
      if (!current) throw new Error(`missing isolation ${id}`)
      const next = update(current)
      isolations.set(id, next)
      return next
    },
    updateTicket: async (id: string, update: (current: TicketRecord) => TicketRecord) => {
      order.push('persist-ticket')
      const current = tickets.get(id)
      if (!current) throw new Error(`missing ticket ${id}`)
      const next = update(current)
      tickets.set(id, next)
      return next
    },
    appendEvent: async (ticketId: string, type: string) => { events.push({ ticketId, type }) },
    ticket: (id: string) => tickets.get(id),
    isolation: (id: string) => isolations.get(id),
  }
  return store
}

function outcome(kind: 'confirmed' | 'timeout'): StopOutcome {
  const observation = { state: kind === 'confirmed' ? 'stopped' as const : 'unknown' as const, source: 'session-controller' as const, epoch: 'h1', at: NOW }
  return kind === 'confirmed' ? { kind, observation } : { kind, observation }
}

function coordinator(store: ReturnType<typeof memoryStore>, options: {
  result?: StopOutcome
  runtime?: { stop?: (sessionId: string) => Promise<StopOutcome>; cancel?: (sessionId: string, keepInbox?: boolean) => Promise<void> }
  released?: string[]
  releaseError?: Error
} = {}) {
  const released = options.released ?? []
  const calls: string[] = []
  const runtime = options.runtime ?? {
    stop: async () => { calls.push('cancel'); return options.result ?? outcome('confirmed') },
  }
  const value = new StopCoordinator({
    store: store as unknown as Store,
    runtime,
    policy: { unregister: (sessionId: string) => { calls.push('revoke'); store.order.push(`revoke:${sessionId}`) } },
    isolation: { release: async (isolationId: string) => { if (options.releaseError) throw options.releaseError; released.push(isolationId) } },
    now: () => NOW,
  })
  return { value, calls, released }
}

describe('StopCoordinator', () => {
  it('cleans native membership only after confirmed stop and durable lease release', async()=>{
    const store=memoryStore(), calls:string[]=[]
    const value=new StopCoordinator({store:store as unknown as Store,runtime:{stop:async()=>{calls.push('stop');return outcome('confirmed')}},policy:{unregister:()=>undefined},
      isolation:{release:async id=>{calls.push('release');return store.updateIsolation(id, row=>({...row,status:'released'}))}},
      onReleasedIsolation:async record=>{expect(record.status).toBe('released');expect(record.stop?.state).toBe('stop-confirmed');calls.push('workspace')}
    })
    expect((await value.stop({sessionId:'S1',assignmentId:'A1',ticketId:'T1',reason:'done',requestedBy:'cancel'})).state).toBe('confirmed')
    expect(calls).toEqual(['stop','release','workspace'])
  })

  it('does not clean native workspace membership when stop or lease release fails',async()=>{
    for(const mode of ['stop','release']){
      const store=memoryStore(), calls:string[]=[]
      const value=new StopCoordinator({store:store as unknown as Store,runtime:{stop:async()=>outcome(mode==='stop'?'timeout':'confirmed')},policy:{unregister:()=>undefined},
        isolation:{release:async()=>{throw Error('lease release failed')}},onReleasedIsolation:async()=>{calls.push('workspace')}
      })
      await value.stop({sessionId:'S1',assignmentId:'A1',ticketId:'T1',reason:'done',requestedBy:'cancel'})
      expect(calls).toEqual([])
    }
  })

  it('先撤销授权并同步发出停止，确认后才释放隔离', async () => {
    const store = memoryStore()
    const { value, released, calls } = coordinator(store)

    const result = await value.stop({ sessionId: 'S1', assignmentId: 'A1', ticketId: 'T1', reason: '取消', requestedBy: 'cancel' })

    expect(result.state).toBe('confirmed')
    expect(calls.indexOf('revoke')).toBeLessThan(calls.indexOf('cancel'))
    const revoke = store.order.indexOf('revoke:S1')
    const persist = store.order.indexOf('persist-session')
    expect(revoke).toBeGreaterThanOrEqual(0)
    expect(persist).toBeGreaterThan(revoke)
    expect(released).toEqual(['I1'])
    expect(store.session('S1')?.stop?.state).toBe('stop-confirmed')
    expect(store.isolation('I1')?.stop?.state).toBe('stop-confirmed')
    expect(store.ticket('T1')?.quarantine).toBeUndefined()
    expect(store.events.map(item => item.type)).toContain('execution.stop-confirmed')
  })

  it('未确认停止时 quarantine，保留隔离并阻塞活动 Ticket', async () => {
    const store = memoryStore()
    const { value, released } = coordinator(store, { result: outcome('timeout') })

    const result = await value.stop({ sessionId: 'S1', assignmentId: 'A1', ticketId: 'T1', reason: '超时', requestedBy: 'timeout' })

    expect(result.state).toBe('quarantined')
    expect(released).toEqual([])
    expect(store.isolation('I1')?.status).toBe('leased')
    expect(store.isolation('I1')?.stop?.state).toBe('quarantined')
    expect(store.ticket('T1')).toMatchObject({
      status: 'BLOCKED',
      quarantine: { state: 'quarantined', assignmentId: 'A1', sessionId: 'S1', isolationId: 'I1' },
    })
    expect(store.events.map(item => item.type)).toContain('execution.quarantined')
  })

  it('preserves the lease when stop succeeds but cleanup fails', async () => {
    const store = memoryStore()
    const { value } = coordinator(store, { releaseError: new Error('locked worktree') })
    await expect(value.stop({ sessionId: 'S1', assignmentId: 'A1', ticketId: 'T1', reason: 'fixture', requestedBy: 'cancel' })).resolves.toMatchObject({ state: 'confirmed' })
    expect(store.isolation('I1')).toMatchObject({ status: 'leased', stop: { state: 'stop-confirmed' }, releaseReason: expect.stringContaining('locked worktree') })
    expect(store.isolation('I1')?.releasedAt).toBeUndefined()
    expect(store.events.map(item => item.type)).toContain('isolation.cleanup-pending')
    expect(store.events.map(item => item.type)).not.toContain('isolation.released')
  })

  it('重复停止复用同一结果并只释放一次', async () => {
    const store = memoryStore()
    const { value, released } = coordinator(store)

    const first = value.stop({ sessionId: 'S1', assignmentId: 'A1', ticketId: 'T1', reason: '取消', requestedBy: 'cancel' })
    const second = value.stop({ sessionId: 'S1', assignmentId: 'A1', ticketId: 'T1', reason: '取消', requestedBy: 'cancel' })
    expect(second).toBe(first)
    await Promise.all([first, second])
    await value.stop({ sessionId: 'S1', assignmentId: 'A1', ticketId: 'T1', reason: '取消', requestedBy: 'cancel' })

    expect(released).toEqual(['I1'])
  })

  it('持久化失败时 fail-closed，不继续释放隔离', async () => {
    const store = memoryStore()
    store.failSessionWrite(true)
    const { value, released } = coordinator(store)

    const result = await value.stop({ sessionId: 'S1', assignmentId: 'A1', ticketId: 'T1', reason: '取消', requestedBy: 'cancel' })

    expect(result.state).toBe('quarantined')
    expect(released).toEqual([])
    expect(store.events.map(item => item.type)).toContain('execution.stop-failed')
  })

  it('兼容只有 cancel 的旧 Runtime，但保留停止字段', async () => {
    const store = memoryStore()
    const { value, released } = coordinator(store, {
      runtime: { cancel: async () => undefined },
    })

    const result = await value.stop({ sessionId: 'S1', assignmentId: 'A1', ticketId: 'T1', reason: '取消', requestedBy: 'cancel' })

    expect(result.state).toBe('confirmed')
    expect(released).toEqual(['I1'])
    expect(store.session('S1')?.stop?.state).toBe('stop-confirmed')
  })

  it('恢复场景要求可判定的停止确认，旧 Runtime 的 cancel resolve 不算确认', async () => {
    const store = memoryStore()
    const { value, released } = coordinator(store, {
      runtime: { cancel: async () => undefined },
    })

    const result = await value.stop({
      sessionId: 'S1', assignmentId: 'A1', ticketId: 'T1', reason: '恢复核验', requestedBy: 'recovery', requireConfirmation: true,
    })

    expect(result.state).toBe('quarantined')
    expect(released).toEqual([])
    expect(store.isolation('I1')).toMatchObject({ status: 'leased', stop: { state: 'quarantined' } })
  })
})
