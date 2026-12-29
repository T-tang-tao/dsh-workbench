import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AGENT_SEEDS } from '../../src/superagent/host/agents.ts'
import { DEFAULT_CONFIG } from '../../src/superagent/host/config.ts'
import type { IsolationRecord } from '../../src/superagent/host/schema.ts'
import { PolicyEngine } from '../../src/superagent/host/policy.ts'
import type { Runtime } from '../../src/superagent/host/runtime.ts'
import type { AssignmentRecord, SessionRecord, StageName, StageRecord, TicketRecord } from '../../src/superagent/host/schema.ts'
import { SuperagentService } from '../../src/superagent/host/service.ts'
import { collectSlotBlockers, countOccupiedWorkers, WorkerSlotManager } from '../../src/superagent/host/slots.ts'
import { Store } from '../../src/superagent/host/store.ts'
import type { WorkbenchPort } from '../../src/superagent/host/workbench.ts'

const NOW = '2026-12-06T00:00:00.000Z'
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

function ticketOf(ticketId: string, projectRoot: string): TicketRecord {
  const stages: StageRecord[] = STAGES.map((name, index) => ({ name, status: index === 0 ? 'READY' : 'PENDING' }))
  return {
    ticketId,
    projectId: 'demo',
    projectRoot,
    title: `任务 ${ticketId}`,
    goal: '验证槽位预留',
    kind: 'requirement',
    sourceKind: 'chat',
    status: 'READY',
    stage: 'analysis',
    stages,
    acceptance: [{ acId: 'AC-1', text: '完成', status: 'pending' }],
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

function isolationOf(ticketId: string, assignmentId: string, sessionId: string, projectRoot: string): IsolationRecord {
  return {
    isolationId: `iso-${ticketId}`,
    ticketId,
    assignmentId,
    sessionId,
    projectRoot,
    executionRoot: join(projectRoot, 'tmp', ticketId),
    dataRoot: join(projectRoot, 'tmp', ticketId, 'data'),
    reportRoot: join(projectRoot, 'tmp', ticketId, 'reports'),
    env: {},
    intent: 'write',
    mode: 'directory',
    status: 'leased',
    cleanup: 'on-complete',
    createdAt: NOW,
  }
}

describe('worker slot reservation', () => {
  it('counts stop-pending and quarantined assignments as occupied', () => {
    const ticket = { ticketId: 'T1', status: 'IN_PROGRESS' as const }
    const ended = { ticketId: 'T1', status: 'ENDED' as const }
    expect(countOccupiedWorkers([ticket], [{ ...ended, stop: { state: 'stop-pending', requestedAt: NOW, reason: '取消', requestedBy: 'cancel' } }] as unknown as AssignmentRecord[])).toBe(1)
    expect(countOccupiedWorkers([ticket], [{ ...ended, stop: { state: 'quarantined', requestedAt: NOW, reason: '取消', requestedBy: 'cancel' } }] as unknown as AssignmentRecord[])).toBe(1)
    expect(countOccupiedWorkers([ticket], [{ ...ended, stop: { state: 'stop-confirmed', requestedAt: NOW, confirmedAt: NOW, reason: '取消', requestedBy: 'cancel' } }] as unknown as AssignmentRecord[])).toBe(0)
  })

  it('deduplicates exact session blockers but counts historical or orphan stops independently across projects', () => {
    const tickets=[{...ticketOf('T1','root'),projectId:'A',status:'CANCELLED' as const},{...ticketOf('T2','root'),projectId:'B',status:'IN_PROGRESS' as const}]
    const stop={state:'quarantined' as const,requestedAt:NOW,reason:'unknown stop',requestedBy:'recovery' as const}
    const assignments=[{assignmentId:'A1',ticketId:'T1',status:'ENDED',currentSessionId:'S1',stop},{assignmentId:'A2',ticketId:'T2',status:'RUNNING',currentSessionId:'S2'}] as AssignmentRecord[]
    const sessions=[{sessionId:'S1',assignmentId:'A1',ticketId:'T1',status:'INTERRUPTED',hostEpoch:'old',stop},{sessionId:'S0',assignmentId:'A1',ticketId:'T1',status:'INTERRUPTED',hostEpoch:'old',stop}] as SessionRecord[]
    const leases=[{...isolationOf('T1','A1','S1','root'),stop},{...isolationOf('T1','missing','S3','root'),isolationId:'orphan',stop}]
    const inputs={sessions,isolations:leases,pendingSessions:['S1'],hostEpoch:'new'}
    const blockers=collectSlotBlockers(tickets,assignments,inputs)
    expect(blockers.map(x=>x.sessionId).sort()).toEqual(['S0','S1','S2','S3'])
    expect(blockers.find(x=>x.sessionId==='S1')).toMatchObject({projectId:'A',ticketId:'T1',blockingCode:'CROSS_EPOCH_RUNTIME_UNKNOWN'})
    expect(blockers.find(x=>x.sessionId==='S3')).toMatchObject({projectId:'A',blockingCode:'MISSING_SESSION'})
    expect(blockers.find(x=>x.sessionId==='S2')).toMatchObject({projectId:'B',blockingCode:'ACTIVE'})
    expect(countOccupiedWorkers(tickets,assignments,inputs)).toBe(blockers.length)
  })

  it('serializes reservations and rejects once the limit is reached', async () => {
    let occupied = 0
    const slots = new WorkerSlotManager({ limit: 1, occupied: () => occupied })
    const outcomes = await Promise.allSettled([
      slots.reserve('T1', 'start', async () => { occupied += 1; return 'first' }),
      slots.reserve('T2', 'start', async () => { occupied += 1; return 'second' }),
    ])
    expect(outcomes.filter(item => item.status === 'fulfilled')).toHaveLength(1)
    const rejected = outcomes.find(item => item.status === 'rejected')
    expect(rejected && 'reason' in rejected && slots.isCapacityError(rejected.reason)).toBe(true)
  })

  it('does not exceed maxConcurrentWorkers when starts are concurrent', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sa-slots-'))
    try {
      const store = new Store(memoryDomain() as never)
      for (const agent of AGENT_SEEDS) await store.putAgent(agent)
      for (const ticketId of ['SA-C1', 'SA-C2', 'SA-C3']) await store.putTicket(ticketOf(ticketId, root))
      const config = { ...DEFAULT_CONFIG, maxConcurrentWorkers: 2, artifactsSubdir: '.dev-workbench/superagent' }
      const project = { id: 'demo', name: 'Demo', projectRoot: root }
      const workbench = {
        available: () => true,
        projects: async () => [project],
        project: async () => project,
        assets: async () => ({}),
        run: async () => undefined,
      } as unknown as WorkbenchPort
      const runtime = {
        attachExisting: async () => ({ ok: true, reason: '' }),
        ensureSession: async (options: { sessionId: string }) => ({ id: options.sessionId }),
        prompt: async () => undefined,
        cancel: async () => undefined,
      } as unknown as Runtime
      const isolation = {
        acquire: async (request: { ticketId: string; assignmentId: string; sessionId: string }) =>
          isolationOf(request.ticketId, request.assignmentId, request.sessionId, root),
        release: async () => undefined,
        reconcile: async () => undefined,
      }
      const service = new SuperagentService({
        store,
        config,
        runtime,
        workbench,
        policy: new PolicyEngine(store, config),
        isolation: isolation as never,
      })

      await Promise.all(['SA-C1', 'SA-C2', 'SA-C3'].map(ticketId => service.startTicket(ticketId)))

      const started = ['SA-C1', 'SA-C2', 'SA-C3'].filter(ticketId => ['ASSIGNED', 'IN_PROGRESS'].includes(store.ticket(ticketId)?.status ?? ''))
      const queued = ['SA-C1', 'SA-C2', 'SA-C3'].filter(ticketId => Boolean(store.ticket(ticketId)?.queuedAt))
      expect(started).toHaveLength(2)
      expect(queued).toHaveLength(1)
      expect(store.tickets().flatMap(ticket => store.assignments(ticket.ticketId))).toHaveLength(2)
      service.close()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
