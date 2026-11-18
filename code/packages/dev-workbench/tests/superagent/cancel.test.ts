import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AGENT_SEEDS } from '../../src/superagent/host/agents.ts'
import { DEFAULT_CONFIG } from '../../src/superagent/host/config.ts'
import { PolicyEngine } from '../../src/superagent/host/policy.ts'
import type { Runtime } from '../../src/superagent/host/runtime.ts'
import type { AssignmentRecord, SessionRecord, StageName, StageRecord, TicketRecord } from '../../src/superagent/host/schema.ts'
import { SuperagentService } from '../../src/superagent/host/service.ts'
import { Store } from '../../src/superagent/host/store.ts'
import type { WorkbenchPort } from '../../src/superagent/host/workbench.ts'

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

/** 取消必须自己先返回：会话中止挂在运行中的回合上是正常现象，不能拖住接口。 */
async function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`取消超过 ${ms}ms 没有返回，被会话中止阻塞`)), ms)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

describe('取消任务', () => {
  let root = ''
  let store: Store
  let service: SuperagentService
  let cancelCalls: string[]
  let runtimeCancel: (sessionId: string) => Promise<void>

  function ticketOf(ticketId: string, overrides: Partial<TicketRecord> = {}): TicketRecord {
    const stages: StageRecord[] = STAGES.map((name, index) => ({ name, status: index === 0 ? 'READY' : 'PENDING' }))
    return {
      ticketId,
      projectId: 'demo',
      projectRoot: root,
      title: `任务 ${ticketId}`,
      goal: '验证取消不阻塞',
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
    root = await mkdtemp(join(tmpdir(), 'sa-cancel-'))
    store = new Store(memoryDomain() as never)
    for (const agent of AGENT_SEEDS) await store.putAgent(agent)
    cancelCalls = []
    runtimeCancel = async (sessionId: string) => { cancelCalls.push(sessionId) }
    const runtime = {
      attachExisting: async () => ({ ok: true, reason: '' }),
      ensureSession: async (options: { sessionId: string }) => ({ id: options.sessionId }),
      prompt: async () => undefined,
      cancel: (sessionId: string) => runtimeCancel(sessionId),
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
      policy: new PolicyEngine(store, { ...DEFAULT_CONFIG }),
    })
  })

  afterEach(async () => { await rm(root, { recursive: true, force: true }) })

  it('会话中止挂住时仍然立即返回 CANCELLED，并结束分配', async () => {
    await store.putTicket(ticketOf('SA-C1', {
      status: 'IN_PROGRESS',
      activeAssignmentId: 'asg-c1',
      activeStepId: 'step-analysis',
      queuedAt: NOW,
      reviewDispatchRequestedAt: NOW,
      stages: STAGES.map((name, index) => ({ name, status: index === 0 ? 'RUNNING' : 'PENDING' })),
      plan: [{
        id: 'step-analysis',
        title: '分析任务',
        stage: 'analysis',
        agentId: 'agent-analyst',
        instruction: '分析',
        role: 'execute',
        status: 'RUNNING',
      }],
    }))
    await store.putAssignment(assignmentOf('SA-C1', 'asg-c1', 'sa-worker-c1'))
    await store.putSession(sessionOf('SA-C1', 'asg-c1', 'sa-worker-c1'))
    // 运行中的回合不会立刻让出控制权：模拟一个永远不 resolve 的中止调用。
    runtimeCancel = (sessionId: string) => { cancelCalls.push(sessionId); return new Promise<void>(() => undefined) }

    const view = await within(service.cancelTicket('SA-C1'), 1_000)

    expect(view.status).toBe('CANCELLED')
    expect(store.ticket('SA-C1')).toMatchObject({
      status: 'CANCELLED',
      activeAssignmentId: undefined,
      activeStepId: undefined,
      queuedAt: undefined,
      reviewDispatchRequestedAt: undefined,
    })
    expect(store.ticket('SA-C1')?.stages[0]?.status).toBe('CANCELLED')
    expect(store.ticket('SA-C1')?.plan[0]?.status).toBe('CANCELLED')
    expect(store.assignment('asg-c1')).toMatchObject({ status: 'ENDED', endReason: 'CANCELLED' })
    expect(store.events('SA-C1').some(item => item.type === 'ticket.cancelled')).toBe(true)
    expect(cancelCalls).toEqual(['sa-worker-c1'])
  })

  it('已结束的任务再取消会明确报错，不会重复写终态', async () => {
    await store.putTicket(ticketOf('SA-C2', { status: 'CANCELLED' }))
    await expect(service.cancelTicket('SA-C2')).rejects.toThrow('Ticket 已结束（CANCELLED）')
  })
})
