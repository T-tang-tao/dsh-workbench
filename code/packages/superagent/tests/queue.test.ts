import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AGENT_SEEDS } from '../src/host/agents.ts'
import { DEFAULT_CONFIG } from '../src/host/config.ts'
import { PolicyEngine } from '../src/host/policy.ts'
import type { Runtime } from '../src/host/runtime.ts'
import type { AssignmentRecord, SessionRecord, StageName, StageRecord, TicketRecord } from '../src/host/schema.ts'
import { SuperagentService } from '../src/host/service.ts'
import { Store } from '../src/host/store.ts'
import type { WorkbenchPort } from '../src/host/workbench.ts'

vi.setConfig({ testTimeout: 30_000 })

const NOW = '2026-11-05T00:00:00.000Z'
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

describe('等待对象、排队与策略版本（真实 Store/PolicyEngine + 假 Runtime）', () => {
  let root = ''
  let store: Store
  let policy: PolicyEngine
  let service: SuperagentService
  let prompts: { sessionId: string; text: string }[]
  let identities: Map<string, { sessionId: string; ticketId: string; assignmentId: string; agentId: string; role: 'worker'; preset: string }>

  function ticketOf(ticketId: string, overrides: Partial<TicketRecord> = {}): TicketRecord {
    const stages: StageRecord[] = STAGES.map((name, index) => ({
      name,
      status: index === 0 ? 'READY' : 'PENDING',
    }))
    return {
      ticketId,
      projectId: 'demo',
      projectRoot: root,
      title: `任务 ${ticketId}`,
      goal: '验证排队与等待对象',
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
      ...overrides,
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
      status: 'RUNNING',
      sessionIds: [sessionId],
      currentSessionId: sessionId,
      attempt: 1,
      createdAt: NOW,
    }
  }

  function sessionOf(ticketId: string, assignmentId: string, sessionId: string): SessionRecord {
    return {
      sessionId,
      assignmentId,
      ticketId,
      agentId: 'agent-developer',
      preset: 'development-engineer',
      status: 'RUNNING',
      startedAt: NOW,
      metrics: { messages: 0, toolCalls: 0 },
    }
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'sa-queue-'))
    store = new Store(memoryDomain() as never)
    identities = new Map()
    prompts = []
    for (const agent of AGENT_SEEDS) await store.putAgent(agent)
    policy = new PolicyEngine(store, { ...DEFAULT_CONFIG })

    const runtime = {
      attachExisting: async () => false,
      ensureSession: async (options: { sessionId: string }) => ({ id: options.sessionId }),
      prompt: async (sessionId: string, text: string) => { prompts.push({ sessionId, text }) },
      cancel: async () => undefined,
    } as unknown as Runtime

    const project = { id: 'demo', name: 'Demo', projectRoot: root }
    const workbench = {
      available: () => true,
      projects: async () => [project],
      project: async () => project,
      assets: async () => ({}),
      run: async () => undefined,
    } as unknown as WorkbenchPort

    service = new SuperagentService({
      store,
      config: { ...DEFAULT_CONFIG, artifactsSubdir: '.dev-workbench/superagent' },
      runtime,
      workbench,
      policy,
    })
  })

  afterEach(async () => { await rm(root, { recursive: true, force: true }) })

  it('READY 未排队时等启动，排队后等槽位', async () => {
    await store.putTicket(ticketOf('SA-WAIT'))
    expect(service.ticket('SA-WAIT').ticket.waitingOn).toBe('start')

    await store.updateTicket('SA-WAIT', current => ({ ...current, queuedAt: NOW }))
    expect(service.ticket('SA-WAIT').ticket.waitingOn).toBe('queue')

    await store.updateTicket('SA-WAIT', current => ({ ...current, queuedAt: undefined, status: 'BLOCKED' }))
    expect(service.ticket('SA-WAIT').ticket.waitingOn).toBe('human')
  })

  it('槽位满时排队，出队后自动派发并清除 queuedAt', async () => {
    await store.putTicket(ticketOf('SA-OCC', { status: 'IN_PROGRESS' }))
    await store.putAssignment(assignmentOf('SA-OCC', 'asg-occ', 'sa-worker-occ'))
    await store.putSession(sessionOf('SA-OCC', 'asg-occ', 'sa-worker-occ'))

    await store.putTicket(ticketOf('SA-Q1'))
    await store.putTicket(ticketOf('SA-Q2'))

    const first = await service.startTicket('SA-Q1')
    expect(first.queuedAt).toBeTruthy()
    expect(first.waitingOn).toBe('queue')
    const second = await service.startTicket('SA-Q2')
    expect(second.queuedAt).toBeTruthy()

    const board = await service.board('demo')
    const positions = board.tickets
      .filter(item => ['SA-Q1', 'SA-Q2'].includes(item.ticket.ticketId))
      .map(item => item.queuePosition)
      .sort()
    expect(positions).toEqual([1, 2])

    await store.updateAssignment('asg-occ', current => ({ ...current, status: 'ENDED', endReason: 'COMPLETED', endedAt: NOW }))
    await store.updateSession('sa-worker-occ', current => ({ ...current, status: 'SUCCEEDED', endedAt: NOW }))

    await (service as unknown as { drainWorkerQueue(): Promise<void> }).drainWorkerQueue()

    const started = store.ticket('SA-Q1')!
    expect(started.queuedAt).toBeUndefined()
    expect(['ASSIGNED', 'IN_PROGRESS']).toContain(started.status)
    expect(prompts.some(item => item.sessionId.startsWith('sa-worker-SA-Q1'))).toBe(true)
    expect(store.events('SA-Q1').some(item => item.type === 'assignment.started')).toBe(true)
  })

  it('重复 requestId 只产生一条 Report；状态失效后拒绝并留事件', async () => {
    await store.putTicket(ticketOf('SA-REP', { status: 'IN_PROGRESS' }))
    await store.putAssignment(assignmentOf('SA-REP', 'asg-rep', 'sa-worker-rep'))
    await store.putSession(sessionOf('SA-REP', 'asg-rep', 'sa-worker-rep'))
    identities.set('sa-worker-rep', {
      sessionId: 'sa-worker-rep',
      ticketId: 'SA-REP',
      assignmentId: 'asg-rep',
      agentId: 'agent-developer',
      role: 'worker',
      preset: 'development-engineer',
    })
    const originalIdentity = policy.identity.bind(policy)
    policy.identity = ((sessionId: string) => identities.get(sessionId) ?? originalIdentity(sessionId)) as never

    await service.report({ ticketId: 'SA-REP', state: 'progress', summary: '第一次', requestId: 'req-1' }, 'sa-worker-rep')
    await service.report({ ticketId: 'SA-REP', state: 'progress', summary: '第二次', requestId: 'req-1' }, 'sa-worker-rep')
    expect(store.reports('SA-REP')).toHaveLength(1)

    await store.updateTicket('SA-REP', current => ({ ...current, status: 'BLOCKED' }))
    await expect(service.report({ ticketId: 'SA-REP', state: 'progress', summary: '迟到', requestId: 'req-2' }, 'sa-worker-rep'))
      .rejects.toThrow(/汇报被拒绝/)
    expect(store.events('SA-REP').some(item => item.type === 'report.rejected')).toBe(true)
  })

  it('策略变化递增版本并留事件，旧版本授权不再是当前依据', async () => {
    await store.putTicket(ticketOf('SA-POL'))
    const before = policy.policyVersion(store.ticket('SA-POL')!)
    expect(before).toBe(1)

    const after = await policy.bumpPolicy(store.ticket('SA-POL')!, '测试版本变更')
    expect(after).toBe(2)
    expect(policy.policyVersion(store.ticket('SA-POL')!)).toBe(2)
    expect(store.events('SA-POL').some(item => item.type === 'policy.updated')).toBe(true)

    await service.setProjectPolicy('demo', { autoCommit: false })
    expect(policy.policyVersion(store.ticket('SA-POL')!)).toBe(3)
  })
})
