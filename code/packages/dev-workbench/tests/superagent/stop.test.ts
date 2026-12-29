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
    seedIsolation(value: IsolationRecord) { isolations.set(value.isolationId, value) },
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

  it('retains first quarantine provenance when a later recovery still cannot confirm stop', async () => {
    const store=memoryStore()
    const first=coordinator(store,{result:outcome('timeout')})
    await first.value.stop({sessionId:'S1',assignmentId:'A1',ticketId:'T1',reason:'original timeout',requestedBy:'timeout'})
    const original=store.session('S1')!.stop!
    const ticket=store.ticket('T1')!
    const later='2026-12-07T00:00:00.000Z'
    const retry=new StopCoordinator({
      store:store as unknown as Store,
      runtime:{stop:async()=>({kind:'timeout',observation:{state:'unknown',source:'session-controller',epoch:'h1',at:later}})},
      policy:{unregister:()=>undefined}, isolation:{release:async()=>{throw Error('must not release')}},
      now:()=>later,
    })
    const pending=retry.stop({sessionId:'S1',assignmentId:'A1',ticketId:'T1',reason:'recovery check',requestedBy:'recovery',retry:true,requireConfirmation:true})
    expect(store.session('S1')!.stop?.state).toBe('quarantined')
    await pending
    expect(store.session('S1')!.stop).toMatchObject({state:'quarantined',requestedAt:original.requestedAt,reason:original.reason,requestedBy:original.requestedBy,observation:{at:later}})
    expect(store.ticket('T1')!.quarantine).toMatchObject({reason:ticket.quarantine!.reason,since:ticket.quarantine!.since})
    expect(store.ticket('T1')!.revision).toBe(ticket.revision)
    expect(store.events.filter(e=>e.type==='execution.quarantined')).toHaveLength(1)
  })

  it('never releases another session isolation or overwrites the new current assignment on historical stop', async () => {
    const store=memoryStore()
    store.seedIsolation({...isolationRecord(),isolationId:'I2',sessionId:'S2'})
    await store.updateAssignment('A1',row=>({...row,status:'RUNNING',currentSessionId:'S2',sessionIds:['S1','S2']}))
    const current=store.assignment('A1')
    const {value,released}=coordinator(store)
    await value.stop({sessionId:'S1',assignmentId:'A1',ticketId:'T1',reason:'old recovery',requestedBy:'recovery',retry:true,requireConfirmation:true})
    expect(released).toEqual(['I1'])
    expect(store.assignment('A1')).toEqual(current)
    expect(store.isolation('I2')).toMatchObject({status:'leased'})
    expect(store.isolation('I2')?.stop).toBeUndefined()
  })

  it('does not block the newer ticket execution when an old session retry remains unknown', async () => {
    const store=memoryStore()
    store.seedIsolation({...isolationRecord(),isolationId:'I2',sessionId:'S2'})
    await store.updateAssignment('A1',row=>({...row,status:'RUNNING',currentSessionId:'S2',sessionIds:['S1','S2']}))
    await store.updateTicket('T1',row=>({...row,activeAssignmentId:'A1'}))
    const assignment=store.assignment('A1'), ticket=store.ticket('T1')
    const {value,released}=coordinator(store,{result:outcome('timeout')})
    await value.stop({sessionId:'S1',assignmentId:'A1',ticketId:'T1',reason:'old recovery',requestedBy:'recovery',retry:true,requireConfirmation:true})
    expect(released).toEqual([])
    expect(store.session('S1')?.stop?.state).toBe('quarantined')
    expect(store.isolation('I1')?.stop?.state).toBe('quarantined')
    expect(store.assignment('A1')).toEqual(assignment)
    expect(store.ticket('T1')).toEqual(ticket)
    expect(store.isolation('I2')?.stop).toBeUndefined()
  })

  it('retries only exact confirmed cleanup after a transient release failure without re-stopping or duplicating evidence', async () => {
    const store=memoryStore(), released:string[]=[], workspace:string[]=[]
    let attempts=0, stops=0
    const value=new StopCoordinator({store:store as unknown as Store,
      runtime:{stop:async()=>{stops++;return outcome('confirmed')}},
      policy:{unregister:()=>undefined},
      isolation:{release:async id=>{attempts++;if(attempts===1)throw Error('locked worktree');released.push(id);return store.updateIsolation(id,row=>({...row,status:'released',releasedAt:NOW}))}},
      onReleasedIsolation:async record=>{workspace.push(record.isolationId)},
      now:()=>NOW,
    })
    const input={sessionId:'S1',assignmentId:'A1',ticketId:'T1',reason:'done',requestedBy:'cancel' as const}
    await value.stop(input)
    expect(store.isolation('I1')).toMatchObject({status:'leased',stop:{state:'stop-confirmed'}})
    const first=value.stop({...input,requestedBy:'recovery',retry:true,requireConfirmation:true})
    const concurrent=value.stop({...input,requestedBy:'recovery',retry:true,requireConfirmation:true})
    expect(concurrent).toBe(first)
    await Promise.all([first,concurrent])
    expect(stops).toBe(1)
    expect(attempts).toBe(2)
    expect(released).toEqual(['I1'])
    expect(workspace).toEqual(['I1'])
    expect(store.events.filter(e=>e.type==='execution.stop-confirmed')).toHaveLength(1)
    expect(store.events.filter(e=>e.type==='isolation.released')).toHaveLength(1)
    await value.stop({...input,retry:true})
    expect(attempts).toBe(2)
  })

  it('does not retry cleanup using a legacy cross-epoch stop receipt without matching dispatch evidence', async () => {
    const store=memoryStore(), released:string[]=[]
    const receipt={state:'stop-confirmed' as const,requestedAt:NOW,confirmedAt:NOW,reason:'old',requestedBy:'recovery' as const,
      observation:{state:'stopped' as const,source:'agents' as const,epoch:'different-epoch',at:NOW}}
    await store.updateSession('S1',row=>({...row,stop:receipt}))
    await store.updateIsolation('I1',row=>({...row,stop:receipt}))
    const {value}=coordinator(store,{released})
    await value.stop({sessionId:'S1',assignmentId:'A1',ticketId:'T1',reason:'retry',requestedBy:'recovery',retry:true,requireConfirmation:true})
    expect(released).toEqual([])
    expect(store.isolation('I1')).toMatchObject({status:'leased'})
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
