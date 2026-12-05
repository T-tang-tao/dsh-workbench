import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AGENT_SEEDS } from '../../src/superagent/host/agents.ts'
import { DEFAULT_CONFIG } from '../../src/superagent/host/config.ts'
import { PolicyEngine } from '../../src/superagent/host/policy.ts'
import type { Runtime, StopOutcome } from '../../src/superagent/host/runtime.ts'
import type {
  AssignmentRecord, IsolationRecord, SessionRecord, StageName, StageRecord, TicketRecord,
} from '../../src/superagent/host/schema.ts'
import { SuperagentService } from '../../src/superagent/host/service.ts'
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

function ticketOf(projectRoot: string): TicketRecord {
  const stages: StageRecord[] = STAGES.map((name, index) => ({ name, status: index === 0 ? 'READY' : 'PENDING' }))
  return {
    ticketId: 'SA-RETRY-FC',
    projectId: 'demo',
    projectRoot,
    title: '失败关闭重试',
    goal: '验证重试前确认旧执行停止',
    kind: 'requirement',
    sourceKind: 'chat',
    status: 'BLOCKED',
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
    activeAssignmentId: 'asg-old',
  }
}

function assignmentOf(): AssignmentRecord {
  return {
    assignmentId: 'asg-old',
    ticketId: 'SA-RETRY-FC',
    agentId: 'agent-developer',
    stage: 'analysis',
    role: 'execute',
    instruction: '执行',
    expectedOutput: 'report',
    status: 'ENDED',
    endReason: 'FAILED',
    endedAt: NOW,
    sessionIds: ['sa-old'],
    currentSessionId: 'sa-old',
    attempt: 1,
    createdAt: NOW,
  }
}

function sessionOf(): SessionRecord {
  return {
    sessionId: 'sa-old',
    assignmentId: 'asg-old',
    ticketId: 'SA-RETRY-FC',
    agentId: 'agent-developer',
    preset: 'development-engineer',
    status: 'FAILED',
    startedAt: NOW,
    endedAt: NOW,
    metrics: { messages: 0, toolCalls: 0 },
  }
}

function isolationOf(root: string): IsolationRecord {
  return {
    isolationId: 'iso-old',
    ticketId: 'SA-RETRY-FC',
    assignmentId: 'asg-old',
    sessionId: 'sa-old',
    projectRoot: root,
    executionRoot: join(root, 'tmp', 'old'),
    dataRoot: join(root, 'tmp', 'old', 'data'),
    reportRoot: join(root, 'tmp', 'old', 'reports'),
    env: {},
    intent: 'write',
    mode: 'directory',
    status: 'leased',
    cleanup: 'on-complete',
    createdAt: NOW,
  }
}

describe('retry fail-closed', () => {
  let root = ''
  let store: Store
  let service: SuperagentService
  let ensureCalls: string[]
  let stopOutcome: StopOutcome
  let releaseError: Error | undefined

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'sa-retry-fc-'))
    store = new Store(memoryDomain() as never)
    for (const agent of AGENT_SEEDS) await store.putAgent(agent)
    ensureCalls = []
    stopOutcome = {
      kind: 'confirmed',
      observation: { state: 'stopped', source: 'agents', epoch: 'test', at: NOW },
    }
    releaseError = undefined

    const config = { ...DEFAULT_CONFIG, maxConcurrentWorkers: 3, artifactsSubdir: '.dev-workbench/superagent' }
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
      ensureSession: async (options: { sessionId: string }) => {
        ensureCalls.push(options.sessionId)
        return { id: options.sessionId }
      },
      prompt: async () => undefined,
      cancel: async () => undefined,
      stop: async () => stopOutcome,
    } as unknown as Runtime
    const isolation = {
      acquire: async (request: { ticketId: string; assignmentId: string; sessionId: string }) => {
        const record: IsolationRecord = { ...isolationOf(root), isolationId: `iso-${request.sessionId}`, sessionId: request.sessionId, assignmentId: request.assignmentId, status: 'leased' }
        await store.putIsolation(record)
        return record
      },
      release: async (isolationId: string) => {
        if (releaseError) throw releaseError
        return store.updateIsolation(isolationId, current => ({ ...current, status: 'released', releasedAt: NOW }))
      },
      releaseForAssignment: async () => undefined,
      reconcile: async () => undefined,
    }
    service = new SuperagentService({
      store,
      config,
      runtime,
      workbench,
      policy: new PolicyEngine(store, config),
      isolation: isolation as never,
    })
  })

  afterEach(async () => {
    service.close()
    await rm(root, { recursive: true, force: true })
  })

  async function seed(): Promise<void> {
    await store.putTicket(ticketOf(root))
    await store.putAssignment(assignmentOf())
    await store.putSession(sessionOf())
    await store.putIsolation(isolationOf(root))
  }

  it('停止超时时不创建新 Session，Ticket 以 RETRY_STOP_UNCONFIRMED 阻塞', async () => {
    await seed()
    stopOutcome = { kind: 'timeout' }

    await expect(service.retryTicket('SA-RETRY-FC', 'new-session'))
      .rejects.toThrow('RETRY_STOP_UNCONFIRMED')

    expect(ensureCalls).toHaveLength(0)
    expect(store.sessions('SA-RETRY-FC')).toHaveLength(1)
    expect(store.ticket('SA-RETRY-FC')).toMatchObject({ status: 'BLOCKED' })
    expect(store.ticket('SA-RETRY-FC')?.blockedReason).toContain('RETRY_STOP_UNCONFIRMED')
    expect(store.events('SA-RETRY-FC').some(item => item.type === 'ticket.retry-blocked')).toBe(true)
    expect(store.assignment('asg-old')?.status).toBe('ENDED')
  })

  it('隔离释放抛错时同样失败关闭，保留隔离证据', async () => {
    await seed()
    releaseError = new Error('释放失败')

    await expect(service.retryTicket('SA-RETRY-FC', 'new-session'))
      .rejects.toThrow('RETRY_STOP_UNCONFIRMED')

    expect(ensureCalls).toHaveLength(0)
    expect(store.sessions('SA-RETRY-FC')).toHaveLength(1)
    expect(store.ticket('SA-RETRY-FC')?.blockedReason).toContain('RETRY_STOP_UNCONFIRMED')
    expect(store.isolation('iso-old')?.status).toBe('failed')
    expect(store.assignment('asg-old')?.status).toBe('ENDED')
  })

  it('停止确认且旧隔离释放后正常创建新 Session', async () => {
    await seed()

    await service.retryTicket('SA-RETRY-FC', 'new-session')

    expect(ensureCalls).toHaveLength(1)
    expect(store.sessions('SA-RETRY-FC')).toHaveLength(2)
    expect(store.isolation('iso-old')?.status).toBe('released')
    expect(store.assignment('asg-old')).toMatchObject({ status: 'RUNNING' })
    expect(store.assignment('asg-old')?.currentSessionId).not.toBe('sa-old')
    expect(store.ticket('SA-RETRY-FC')?.status).toBe('IN_PROGRESS')
  })

  it('并发重试只创建一条新 Session', async () => {
    await seed()

    const results = await Promise.allSettled([
      service.retryTicket('SA-RETRY-FC', 'new-session'),
      service.retryTicket('SA-RETRY-FC', 'new-session'),
    ])

    expect(results.filter(item => item.status === 'fulfilled')).toHaveLength(1)
    expect(ensureCalls).toHaveLength(1)
    expect(store.sessions('SA-RETRY-FC')).toHaveLength(2)
    expect(store.assignment('asg-old')?.status).toBe('RUNNING')
  })
})
