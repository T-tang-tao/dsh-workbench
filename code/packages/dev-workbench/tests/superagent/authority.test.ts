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

function buildService(store: Store, policy: PolicyEngine): SuperagentService {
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
  return new SuperagentService({ store, config: { ...DEFAULT_CONFIG }, runtime, workbench, policy })
}

async function setup() {
  const store = new Store(memoryDomain() as never)
  const policy = new PolicyEngine(store, { ...DEFAULT_CONFIG })
  const service = buildService(store, policy)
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

/**
 * 旧会话重放：每一条 Agent 写入口都必须过同一道实时授权门，
 * 否则“换个入口重放”就是绕过复核的现成路径。
 */
describe('旧会话重放到各写入口', () => {
  const report = (): Parameters<SuperagentService['report']>[0] => ({
    ticketId: 't-1', state: 'progress', summary: '还在做', requestId: 'req-1',
  })

  it('rejects a report from a session that has already ended, and writes nothing', async () => {
    const { store, service } = await setup()
    await store.updateSession('sa-worker-1', current => ({ ...current, status: 'INTERRUPTED', endedAt: NOW }))

    await expect(service.report(report(), 'sa-worker-1')).rejects.toThrow(/已结束（INTERRUPTED），拒绝执行/)
    expect(store.reports('t-1')).toEqual([])
    expect(store.events('t-1').some(item => item.type === 'report.progress')).toBe(false)
  })

  it('rejects a deliverable from a session taken over by another session', async () => {
    const { store, service } = await setup()
    await store.updateAssignment('a-1', current => ({ ...current, currentSessionId: 'sa-worker-2' }))

    await expect(service.addDeliverable('t-1', '设计稿.md', 'document', 'docs/design.md', 'sa-worker-1'))
      .rejects.toThrow(/已被 sa-worker-2 接管/)
    expect(store.deliverables('t-1')).toEqual([])
  })

  it('rejects a review from a session that has already ended, and writes nothing', async () => {
    const { store, service } = await setup()
    await store.updateSession('sa-worker-1', current => ({ ...current, status: 'INTERRUPTED', endedAt: NOW }))

    await expect(service.submitReview({ ticketId: 't-1', targetKind: 'code', result: 'PASS', summary: '通过' }, 'sa-worker-1'))
      .rejects.toThrow(/已结束（INTERRUPTED），拒绝执行/)
    expect(store.reviewsForAssignment('a-1')).toEqual([])
  })

  it('rejects git operations from a session that has already ended', async () => {
    const { store, service } = await setup()
    await store.updateSession('sa-worker-1', current => ({ ...current, status: 'INTERRUPTED', endedAt: NOW }))

    await expect(service.git('t-1', 'status', {}, 'sa-worker-1')).rejects.toThrow(/已结束（INTERRUPTED），拒绝执行/)
  })

  it('rejects control operations from a session taken over by another session', async () => {
    const { store, service } = await setup()
    await store.updateAssignment('a-1', current => ({ ...current, currentSessionId: 'sa-worker-2' }))

    await expect(service.controlTicket('t-1', 'pause', { reason: '旧会话' }, 'sa-worker-1'))
      .rejects.toThrow(/已被 sa-worker-2 接管/)
  })

  it('fails closed when the session record is missing entirely', async () => {
    const { store, policy } = await setup()
    // 记录被清理/尚未落盘时，“查不到”不能当成“没限制”。
    const ghost = new Proxy(store, {
      get: (target, property, receiver) => (property === 'session' ? () => undefined : Reflect.get(target, property, receiver)),
    })
    const service = buildService(ghost as Store, policy)

    await expect(service.addDeliverable('t-1', '设计稿.md', 'document', 'docs/design.md', 'sa-worker-1'))
      .rejects.toThrow(/记录不存在，拒绝执行/)
    expect(store.deliverables('t-1')).toEqual([])
  })

  it('still accepts writes from a live session', async () => {
    const { store, service } = await setup()

    await expect(service.addDeliverable('t-1', '设计稿.md', 'document', 'docs/design.md', 'sa-worker-1'))
      .resolves.toMatchObject({ name: '设计稿.md', version: 1 })
    expect(store.deliverables('t-1')).toHaveLength(1)
  })
})
