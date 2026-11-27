import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG } from '../../src/superagent/host/config.ts'
import { PolicyEngine } from '../../src/superagent/host/policy.ts'
import type { Runtime } from '../../src/superagent/host/runtime.ts'
import type { AssignmentRecord, SessionRecord, StageName, StageRecord, TicketRecord } from '../../src/superagent/host/schema.ts'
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

function ticketOf(ticketId: string, projectId = 'project-a'): TicketRecord {
  const stages: StageRecord[] = STAGES.map((name, index) => ({ name, status: index === 0 ? 'READY' : 'PENDING' }))
  return {
    ticketId, projectId, projectRoot: `C:/${projectId}`,
    title: `任务 ${ticketId}`, goal: '验证授权实时复核', kind: 'requirement', sourceKind: 'chat',
    status: 'IN_PROGRESS', stage: 'development', stages,
    acceptance: [{ acId: 'AC-1', text: '完成', status: 'pending' }],
    plan: [], autonomy: 'manual', priority: 'P2', mode: 'async', attempt: 1, maxAttempts: 3,
    dependsOn: [], revision: 1, activeAssignmentId: 'a-1', createdBy: 'tester',
    createdAt: NOW, updatedAt: NOW, links: [],
  }
}

function assignmentOf(status: AssignmentRecord['status'], sessionId = 'sa-worker-1'): AssignmentRecord {
  return {
    assignmentId: 'a-1', ticketId: 't-1', agentId: 'worker', stage: 'development',
    instruction: '执行', expectedOutput: '汇报', status, sessionIds: [sessionId], currentSessionId: sessionId,
    attempt: 1, createdAt: NOW,
  }
}

function sessionOf(status: SessionRecord['status']): SessionRecord {
  return {
    sessionId: 'sa-worker-1', assignmentId: 'a-1', ticketId: 't-1', agentId: 'worker',
    preset: 'worker', status, startedAt: NOW,
  }
}

async function setup() {
  const store = new Store(memoryDomain() as never)
  const policy = new PolicyEngine(store, { ...DEFAULT_CONFIG })
  const runtime = {
    attachExisting: async () => ({ ok: true, reason: '' }),
    ensureSession: async (options: { sessionId: string }) => ({ id: options.sessionId }),
    prompt: async () => undefined,
    cancel: async () => undefined,
  } as unknown as Runtime
  const workbench = {
    available: () => true, projects: async () => [], project: async () => undefined,
    assets: async () => ({}), run: async () => undefined,
  } as unknown as WorkbenchPort
  const service = new SuperagentService({ store, config: { ...DEFAULT_CONFIG }, runtime, workbench, policy })
  await store.putTicket(ticketOf('t-1'))
  await store.putTicket(ticketOf('t-2'))
  await store.putAssignment(assignmentOf('RUNNING'))
  await store.putSession(sessionOf('RUNNING'))
  policy.register({ sessionId: 'sa-worker-1', ticketId: 't-1', assignmentId: 'a-1', agentId: 'worker', role: 'worker', preset: 'worker' })
  return { store, policy, service }
}

describe('Agent 执行授权实时复核', () => {
  it('rejects control operations from a session that has already ended', async () => {
    const { store, service } = await setup()
    await store.updateSession('sa-worker-1', current => ({ ...current, status: 'INTERRUPTED', endedAt: NOW }))

    await expect(service.controlTicket('t-1', 'pause', { reason: '旧会话' }, 'sa-worker-1'))
      .rejects.toThrow(/已结束/)
  })

  it('rejects control operations once the assignment has been replaced', async () => {
    const { store, service } = await setup()
    await store.updateAssignment('a-1', current => ({ ...current, status: 'ENDED', endReason: 'INTERRUPTED' }))

    await expect(service.controlTicket('t-1', 'pause', { reason: '旧分派' }, 'sa-worker-1'))
      .rejects.toThrow(/Assignment 已结束/)
  })

  it('rejects a worker operating on another ticket', async () => {
    const { service } = await setup()
    await expect(service.controlTicket('t-2', 'pause', { reason: '越权' }, 'sa-worker-1'))
      .rejects.toThrow(/只能操作本会话所属 Ticket/)
  })

  it('rejects a project orchestrator operating outside its authorized projects', async () => {
    const { store, policy, service } = await setup()
    policy.register({ sessionId: 'sa-orch-a', ticketId: '', assignmentId: '', agentId: 'orch', role: 'orchestrator', preset: 'workbench-orchestrator', projectIds: ['project-a'] })
    await store.putTicket(ticketOf('t-9', 'project-b'))

    await expect(service.controlTicket('t-9', 'pause', { reason: '越权' }, 'sa-orch-a'))
      .rejects.toThrow(/不属于授权 Project/)
    // 授权 Project 内的操作仍然可用。
    await expect(service.controlTicket('t-1', 'pause', { reason: '项目内' }, 'sa-orch-a')).resolves.toBeTruthy()
  })

  it('rejects git operations from a worker whose assignment is no longer running', async () => {
    const { store, service } = await setup()
    await store.updateAssignment('a-1', current => ({ ...current, status: 'ENDED', endReason: 'COMPLETED' }))
    await expect(service.git('t-1', 'status', {}, 'sa-worker-1')).rejects.toThrow(/Assignment 已结束/)
  })
})
