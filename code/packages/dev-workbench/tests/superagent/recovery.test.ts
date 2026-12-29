import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { AGENT_SEEDS } from '../../src/superagent/host/agents.ts'
import { DEFAULT_CONFIG } from '../../src/superagent/host/config.ts'
import { ExecutionIsolationManager } from '../../src/superagent/host/isolation.ts'
import { PolicyEngine } from '../../src/superagent/host/policy.ts'
import { countActiveWorkers, endStaleAssignments, type RecoveryStore } from '../../src/superagent/host/recovery.ts'
import { Runtime, type StopOutcome } from '../../src/superagent/host/runtime.ts'
import type {
  AssignmentRecord, IsolationRecord, SessionRecord, StageName, StageRecord, TicketRecord,
} from '../../src/superagent/host/schema.ts'
import { SuperagentService } from '../../src/superagent/host/service.ts'
import { Store } from '../../src/superagent/host/store.ts'
import type { WorkbenchPort } from '../../src/superagent/host/workbench.ts'

const NOW = '2026-11-07T06:00:00.000Z'
const RECOVERY_NOW = '2026-12-06T00:00:00.000Z'
const STAGES: StageName[] = ['analysis', 'requirements', 'design', 'development', 'testing', 'delivery']

type FakeStores = {
  store: RecoveryStore
  assignments: AssignmentRecord[]
  sessions: SessionRecord[]
}

function fake(ticketStatus: string, assignmentStatus: string): FakeStores {
  const assignments = [{
    assignmentId: 'asg-1', ticketId: 'SA-1', agentId: 'agent-product', stepId: 'step-1',
    status: assignmentStatus, currentSessionId: 'sess-1',
  }] as unknown as AssignmentRecord[]
  const sessions = [{ sessionId: 'sess-1', ticketId: 'SA-1', status: 'RUNNING' }] as unknown as SessionRecord[]
  const tickets = [{ ticketId: 'SA-1', status: ticketStatus, plan: [], stages: [], links: [], acceptance: [], attempts: 0 }] as unknown as TicketRecord[]
  const store: RecoveryStore = {
    tickets: () => tickets,
    assignments: () => assignments,
    updateAssignment: async (id, update) => {
      const index = assignments.findIndex(item => item.assignmentId === id)
      assignments[index] = update(assignments[index])
    },
    updateSession: async (id, update) => {
      const index = sessions.findIndex(item => item.sessionId === id)
      sessions[index] = update(sessions[index])
    },
  }
  return { store, assignments, sessions }
}

describe('assignment recovery frees worker slots', () => {
  it('ends a RUNNING assignment even when its ticket is already BLOCKED', async () => {
    const { store, assignments, sessions } = fake('BLOCKED', 'RUNNING')
    const interrupted = await endStaleAssignments(store, NOW)
    expect(interrupted).toEqual(['asg-1'])
    expect(assignments[0].status).toBe('ENDED')
    expect(assignments[0].endReason).toBe('INTERRUPTED')
    expect(sessions[0].status).toBe('INTERRUPTED')
  })

  it('ends a DISPATCHING assignment of an active ticket', async () => {
    const { store, assignments } = fake('IN_PROGRESS', 'DISPATCHING')
    expect(await endStaleAssignments(store, NOW)).toEqual(['asg-1'])
    expect(assignments[0].status).toBe('ENDED')
  })

  it('leaves finished assignments alone', async () => {
    const { store, assignments } = fake('READY', 'ENDED')
    expect(await endStaleAssignments(store, NOW)).toEqual([])
    expect(assignments[0].status).toBe('ENDED')
    expect(assignments[0].endReason).toBeUndefined()
  })

  it('releases only the blocked ticket when a ticket filter is given', async () => {
    const first = fake('IN_PROGRESS', 'RUNNING')
    const second = fake('IN_PROGRESS', 'RUNNING')
    const other = second.assignments[0]
    other.assignmentId = 'asg-2'
    other.ticketId = 'SA-2'
    ;(second.assignments[0] as unknown as { ticketId: string }).ticketId = 'SA-2'
    // Both tickets share the same fake shape, so rebuild the ticket list to hold two.
    const tickets = [
      { ticketId: 'SA-1', status: 'BLOCKED' },
      { ticketId: 'SA-2', status: 'IN_PROGRESS' },
    ] as unknown as TicketRecord[]
    const assignmentsById = new Map<string, AssignmentRecord[]>([['SA-1', first.assignments], ['SA-2', second.assignments]])
    const store: RecoveryStore = {
      tickets: () => tickets,
      assignments: ticketId => assignmentsById.get(ticketId) ?? [],
      updateAssignment: async (id, update) => {
        for (const list of assignmentsById.values()) {
          const index = list.findIndex(item => item.assignmentId === id)
          if (index >= 0) list[index] = update(list[index])
        }
      },
      updateSession: async () => undefined,
    }
    expect(await endStaleAssignments(store, NOW, ['SA-1'])).toEqual(['asg-1'])
    expect(first.assignments[0].status).toBe('ENDED')
    expect(second.assignments[0].status).toBe('RUNNING')
  })
})

describe('worker slot accounting', () => {
  it('does not count an assignment whose ticket is already blocked', () => {
    const tickets = [{ ticketId: 'SA-1', status: 'BLOCKED' }]
    const assignments = [{ ticketId: 'SA-1', status: 'RUNNING' }]
    expect(countActiveWorkers(tickets, assignments)).toBe(0)
  })

  it('counts a live worker of an in-progress ticket', () => {
    expect(countActiveWorkers(
      [{ ticketId: 'SA-1', status: 'IN_PROGRESS' }],
      [{ ticketId: 'SA-1', status: 'RUNNING' }],
    )).toBe(1)
  })

  it('counts dispatching and review work but never finished assignments', () => {
    const tickets = [
      { ticketId: 'SA-1', status: 'REVIEW' },
      { ticketId: 'SA-2', status: 'COMPLETED' },
    ]
    const assignments = [
      { ticketId: 'SA-1', status: 'DISPATCHING' },
      { ticketId: 'SA-2', status: 'RUNNING' },
      { ticketId: 'SA-2', status: 'ENDED' },
    ]
    expect(countActiveWorkers(tickets, assignments)).toBe(1)
  })
})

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

function stopped(): StopOutcome {
  return {
    kind: 'confirmed',
    observation: { state: 'stopped', source: 'session-controller', epoch: 'epoch-now', at: RECOVERY_NOW },
  }
}

function unknown(): StopOutcome {
  return {
    kind: 'timeout',
    observation: { state: 'unknown', source: 'session-controller', epoch: 'epoch-now', at: RECOVERY_NOW },
  }
}

describe('startup recovery verifies running executions', () => {
  let root = ''
  let isolationRoot = ''
  let store: Store
  let service: SuperagentService | undefined
  let stopCalls: { sessionId: string; sessionEpoch?: string }[]

  function ticketOf(ticketId: string): TicketRecord {
    const stages: StageRecord[] = STAGES.map(name => ({ name, status: 'PENDING' }))
    return {
      ticketId,
      projectId: 'demo',
      projectRoot: root,
      title: `任务 ${ticketId}`,
      goal: '验证恢复核验',
      kind: 'requirement',
      sourceKind: 'chat',
      status: 'IN_PROGRESS',
      stage: 'analysis',
      stages,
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

  function assignmentOf(ticketId: string, assignmentId: string, sessionId: string): AssignmentRecord {
    return {
      assignmentId,
      ticketId,
      agentId: 'agent-developer',
      stage: 'analysis',
      role: 'execute',
      instruction: '执行',
      expectedOutput: 'report',
      status: 'ENDED',
      sessionIds: [sessionId],
      currentSessionId: sessionId,
      attempt: 1,
      createdAt: NOW,
      endedAt: NOW,
      endReason: 'INTERRUPTED',
    }
  }

  function sessionOf(ticketId: string, assignmentId: string, sessionId: string, hostEpoch?: string): SessionRecord {
    return {
      sessionId,
      assignmentId,
      ticketId,
      agentId: 'agent-developer',
      preset: 'development-engineer',
      status: 'INTERRUPTED',
      startedAt: NOW,
      endedAt: NOW,
      ...(hostEpoch ? { hostEpoch } : {}),
    }
  }

  function isolationOf(ticketId: string, assignmentId: string, sessionId: string): IsolationRecord {
    const isolationId = `iso-${ticketId}-${sessionId}`
    const bucket = createHash('sha256').update(resolve(root).toLowerCase()).digest('hex').slice(0, 16)
    const leaseRoot = join(isolationRoot, bucket, 'leases', isolationId)
    return {
      isolationId,
      ticketId,
      assignmentId,
      sessionId,
      projectRoot: root,
      executionRoot: join(leaseRoot, 'worktree'),
      dataRoot: join(leaseRoot, 'test-data'),
      reportRoot: join(leaseRoot, 'reports'),
      env: {},
      intent: 'write',
      mode: 'directory',
      status: 'leased',
      cleanup: 'on-complete',
      createdAt: NOW,
    }
  }

  function buildService(runtime: Runtime): SuperagentService {
    const project = { id: 'demo', name: 'Demo', projectRoot: root }
    const workbench = {
      available: () => true,
      projects: async () => [project],
      project: async () => project,
      assets: async () => ({}),
      run: async () => undefined,
    } as unknown as WorkbenchPort
    const config = { ...DEFAULT_CONFIG, stopTimeoutMs: 20, stopPollMs: 2 }
    return new SuperagentService({
      store,
      config,
      runtime,
      workbench,
      policy: new PolicyEngine(store, config),
      isolation: new ExecutionIsolationManager(store, { root: isolationRoot }),
    })
  }

  function fakeRuntime(result: () => StopOutcome): Runtime {
    return {
      attachExisting: async () => ({ ok: true, reason: '' }),
      stop: async (sessionId: string, options: { sessionEpoch?: string }) => {
        stopCalls.push({ sessionId, sessionEpoch: options.sessionEpoch })
        return result()
      },
      cancel: async () => undefined,
    } as unknown as Runtime
  }

  function realRuntime(sessionsProcessScoped: boolean): Runtime {
    return new Runtime({} as Context, {
      sessionController: {
        create: async request => ({ sessionId: String(request.sessionId) }),
        resolveAgent: async () => ({ error: { code: 'session/not-found' } }),
        rename: async () => undefined,
        cancel: async () => undefined,
        inspect: async () => ({ state: 'absent' }),
      },
      agents: { get: () => undefined },
      workspaceRegistry: { create: async () => ({ id: 'ws-1', attachSession: async () => undefined }) },
    }, {
      hostEpoch: 'epoch-now',
      stopTimeoutMs: 20,
      stopPollMs: 2,
      sessionsProcessScoped,
    })
  }

  async function seed(ticketId: string, sessionId: string, hostEpoch?: string, withSession = true): Promise<void> {
    await store.putTicket(ticketOf(ticketId))
    await store.putAssignment(assignmentOf(ticketId, `asg-${ticketId}`, sessionId))
    if (withSession) await store.putSession(sessionOf(ticketId, `asg-${ticketId}`, sessionId, hostEpoch))
    await store.putIsolation(isolationOf(ticketId, `asg-${ticketId}`, sessionId))
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'sa-recovery-'))
    isolationRoot = await mkdtemp(join(tmpdir(), 'sa-recovery-iso-'))
    store = new Store(memoryDomain() as never)
    for (const agent of AGENT_SEEDS) await store.putAgent(agent)
    stopCalls = []
    service = undefined
  })

  afterEach(async () => {
    service?.close()
    await rm(root, { recursive: true, force: true })
    await rm(isolationRoot, { recursive: true, force: true })
  })

  it('reconciles previously released native workspace membership on startup without changing Session history', async()=>{
    await seed('SA-R20','sess-r20','epoch-old')
    const stop={state:'stop-confirmed' as const,requestedAt:NOW,confirmedAt:NOW,reason:'done',requestedBy:'report' as const}
    await store.updateSession('sess-r20',row=>({...row,status:'INTERRUPTED',stop}))
    await store.updateIsolation('iso-SA-R20-sess-r20',row=>({...row,status:'released',stop,releasedAt:NOW}))
    const calls:string[]=[]
    const runtime=Object.assign(fakeRuntime(stopped),{releaseExecutionWorkspace:async(record:IsolationRecord)=>{calls.push(record.isolationId);return {state:'removed' as const}}})
    service=buildService(runtime)
    await service.initialize()
    expect(calls).toEqual(['iso-SA-R20-sess-r20'])
    expect(store.session('sess-r20')?.status).toBe('INTERRUPTED')
    expect(store.isolation('iso-SA-R20-sess-r20')?.status).toBe('released')
    expect(store.events('SA-R20').some(row=>row.type==='execution.workspace-released')).toBe(true)
  })

  it('rechecks pending and quarantined terminal sessions even without a leased isolation', async () => {
    await seed('SA-R21', 'sess-r21', 'epoch-old')
    await seed('SA-R22', 'sess-r22', 'epoch-old')
    const stop={state:'quarantined' as const,requestedAt:NOW,reason:'previous unknown',requestedBy:'recovery' as const}
    await store.updateSession('sess-r21',row=>({...row,stop}))
    await store.updateAssignment('asg-SA-R21',row=>({...row,stop}))
    await store.updateIsolation('iso-SA-R21-sess-r21',row=>({...row,status:'released',releasedAt:NOW}))
    await store.updateAssignment('asg-SA-R22',row=>({...row,stop:{...stop,state:'stop-pending'}}))
    await store.updateIsolation('iso-SA-R22-sess-r22',row=>({...row,status:'released',releasedAt:NOW}))
    service=buildService(fakeRuntime(unknown))
    await service.initialize()
    expect(stopCalls.map(call=>call.sessionId).sort()).toEqual(['sess-r21','sess-r22'])
    expect(store.session('sess-r21')?.stop?.state).toBe('quarantined')
    expect(store.assignment('asg-SA-R22')?.stop?.state).toBe('quarantined')
    expect(store.isolation('iso-SA-R21-sess-r21')?.status).toBe('released')
  })

  it('exposes exact recovery blockers and allows only a scoped stop retry with independent proof', async () => {
    await seed('SA-R23', 'sess-r23', 'epoch-old')
    let stoppedNow=false
    const runtime=Object.assign(fakeRuntime(()=>stoppedNow?stopped():unknown()),{hostEpoch:'epoch-now'})
    service=buildService(runtime)
    await service.initialize()
    const current=(await service.runCenter('demo')).globalSlots
    expect(current).toMatchObject({occupied:1,active:0,blockers:[{projectId:'demo',ticketId:'SA-R23',assignmentId:'asg-SA-R23',sessionId:'sess-r23',blockingCode:'CROSS_EPOCH_RUNTIME_UNKNOWN',canRetryStop:true}]})
    const input={projectId:'demo',ticketId:'SA-R23',assignmentId:'asg-SA-R23',sessionId:'sess-r23'}
    const owner=()=>undefined
    await expect(service.retryStop(input,()=>{throw Error('owner required')})).rejects.toThrow('owner required')
    let guardChecks=0
    await expect(service.retryStop(input,()=>{if(++guardChecks===2)throw Error('owner changed')})).rejects.toThrow('owner changed')
    await expect(service.retryStop({...input,ticketId:'SA-other'},owner)).rejects.toThrow()
    expect(stopCalls).toHaveLength(1)
    const first=await service.retryStop(input,owner)
    expect(first).toMatchObject({state:'quarantined',slotReleased:false,blockingCode:'CROSS_EPOCH_RUNTIME_UNKNOWN'})
    expect(store.isolation('iso-SA-R23-sess-r23')?.status).toBe('leased')
    stoppedNow=true
    const [a,c]=await Promise.all([service.retryStop(input,owner),service.retryStop(input,owner)])
    expect(a).toMatchObject({state:'confirmed',slotReleased:true})
    expect(c).toMatchObject({state:'confirmed',slotReleased:true})
    expect(stopCalls).toHaveLength(3)
    expect(store.isolation('iso-SA-R23-sess-r23')?.status).toBe('released')
    expect((await service.runCenter('demo')).globalSlots?.occupied).toBe(0)
  })

  it('keeps the lease and quarantines when a terminal Session is still running', async () => {
    await seed('SA-R10', 'sess-r10', 'epoch-old')
    service = buildService(fakeRuntime(unknown))

    await service.initialize()

    const isolation = store.isolation('iso-SA-R10-sess-r10')
    expect(isolation).toMatchObject({ status: 'leased', stop: { state: 'quarantined' } })
    expect(store.ticket('SA-R10')).toMatchObject({
      status: 'BLOCKED',
      quarantine: { state: 'quarantined', sessionId: 'sess-r10' },
    })
    expect(stopCalls).toEqual([{ sessionId: 'sess-r10', sessionEpoch: 'epoch-old' }])
    expect(store.events('SA-R10').filter(item => item.type === 'recovery.runtime-unknown')).toHaveLength(1)
    expect(store.events('SA-R10').filter(item => item.type === 'execution.quarantined')).toHaveLength(1)

    // 再次启动：仍然未知，保留隔离，但不重复追加同一条告警。
    await service.initialize()
    expect(store.isolation('iso-SA-R10-sess-r10')?.status).toBe('leased')
    expect(store.events('SA-R10').filter(item => item.type === 'recovery.runtime-unknown')).toHaveLength(1)
    expect(store.events('SA-R10').filter(item => item.type === 'execution.quarantined')).toHaveLength(1)
  })

  it('quarantines when the Runtime exposes no stop observation', async () => {
    await seed('SA-R11', 'sess-r11')
    service = buildService(fakeRuntime(() => ({ kind: 'unsupported', reason: '没有 inspect' })))

    await service.initialize()

    expect(stopCalls).toHaveLength(1)
    expect(store.isolation('iso-SA-R11-sess-r11')).toMatchObject({ status: 'leased', stop: { state: 'quarantined' } })
    expect(store.events('SA-R11').some(item => item.type === 'recovery.runtime-unknown')).toBe(true)
  })

  it('treats an old-epoch absent Session as unknown until the platform declares process-scoped sessions', async () => {
    await seed('SA-R12', 'sess-r12', 'epoch-old')
    service = buildService(realRuntime(false))
    await service.initialize()

    expect(store.isolation('iso-SA-R12-sess-r12')).toMatchObject({ status: 'leased', stop: { state: 'quarantined' } })
    expect(store.events('SA-R12').some(item => item.type === 'recovery.runtime-unknown')).toBe(true)

    await service.initialize()
    expect(store.isolation('iso-SA-R12-sess-r12')?.status).toBe('leased')
  })

  it('releases an old-epoch Session only when sessionsProcessScoped is enabled', async () => {
    await seed('SA-R13', 'sess-r13', 'epoch-old')
    service = buildService(realRuntime(true))

    await service.initialize()

    expect(store.isolation('iso-SA-R13-sess-r13')?.status).toBe('released')
    expect(store.events('SA-R13').some(item => item.type === 'recovery.runtime-unknown')).toBe(false)
  })

  it('releases after an explicit stop confirmation', async () => {
    await seed('SA-R14', 'sess-r14')
    service = buildService(fakeRuntime(stopped))

    await service.initialize()

    expect(store.isolation('iso-SA-R14-sess-r14')).toMatchObject({ status: 'released', stop: { state: 'stop-confirmed' } })
    expect(store.events('SA-R14').some(item => item.type === 'execution.stop-confirmed')).toBe(true)
  })

  it('does not release a confirmed legacy lease with noncanonical output locations', async () => {
    await seed('SA-R16', 'sess-r16', 'epoch-old')
    const legacyReport = join(isolationRoot, 'legacy', 'reports')
    await mkdir(legacyReport, { recursive: true })
    await writeFile(join(legacyReport, 'report.txt'), 'unhanded legacy output')
    await store.updateIsolation('iso-SA-R16-sess-r16', row => ({ ...row, reportRoot: legacyReport }))
    service = buildService(fakeRuntime(stopped))
    await service.initialize()
    expect(store.isolation('iso-SA-R16-sess-r16')).toMatchObject({ status: 'leased', stop: { state: 'stop-confirmed' } })
    expect(await readFile(join(legacyReport, 'report.txt'), 'utf8')).toBe('unhanded legacy output')
  })

  it('quarantines a lease with no Session record without asking the Runtime', async () => {
    await seed('SA-R15', 'sess-r15', undefined, false)
    service = buildService(fakeRuntime(stopped))

    await service.initialize()

    expect(stopCalls).toHaveLength(0)
    expect(store.isolation('iso-SA-R15-sess-r15')).toMatchObject({ status: 'leased', stop: { state: 'quarantined' } })
    expect(store.events('SA-R15').filter(item => item.type === 'recovery.runtime-unknown')).toHaveLength(1)

    await service.initialize()
    expect(store.events('SA-R15').filter(item => item.type === 'recovery.runtime-unknown')).toHaveLength(1)
  })
})
