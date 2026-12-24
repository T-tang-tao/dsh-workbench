import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_CONFIG } from '../../src/superagent/host/config.ts'
import { PolicyEngine } from '../../src/superagent/host/policy.ts'
import type { Runtime } from '../../src/superagent/host/runtime.ts'
import type { StageName, StageRecord, TicketRecord } from '../../src/superagent/host/schema.ts'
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

function ticketOf(ticketId: string, projectId: string): TicketRecord {
  const stages: StageRecord[] = STAGES.map((name, index) => ({ name, status: index === 0 ? 'READY' : 'PENDING' }))
  return {
    ticketId, projectId, projectRoot: `C:/${projectId}`,
    title: `任务 ${ticketId}`, goal: '验证读取范围', kind: 'requirement', sourceKind: 'chat',
    status: 'READY', stage: 'analysis', stages,
    acceptance: [{ acId: 'AC-1', text: '完成', status: 'pending' }],
    plan: [], autonomy: 'manual', priority: 'P2', mode: 'async',
    attempt: 0, maxAttempts: 3, dependsOn: [], revision: 1,
    createdBy: 'tester', createdAt: NOW, updatedAt: NOW, links: [],
  }
}

async function setup() {
  const store = new Store(memoryDomain() as never)
  const policy = new PolicyEngine(store, { ...DEFAULT_CONFIG })
  const toolAudit = vi.fn(async (sessionId: string, metricsCalls?: number) => ({sessionId,state:'complete',metricsCalls,observedCalls:0,rows:[]}))
  const runtime = {
    toolAudit,
    attachExisting: async () => ({ ok: true, reason: '' }),
    ensureSession: async (options: { sessionId: string }) => ({ id: options.sessionId }),
    prompt: async () => undefined,
    cancel: async () => undefined,
  } as unknown as Runtime
  const workbench = {
    available: () => true,
    projects: async () => [],
    project: async (id: string) => id === 'project-a' ? {id,projectRoot:'C:/project-a'} : undefined,
    assets: async () => ({}),
    run: async () => undefined,
  } as unknown as WorkbenchPort
  const service = new SuperagentService({ store, config: { ...DEFAULT_CONFIG }, runtime, workbench, policy })
  await store.putTicket(ticketOf('t-1', 'project-a'))
  await store.putTicket(ticketOf('t-2', 'project-a'))
  await store.putTicket(ticketOf('t-3', 'project-b'))
  return { store, policy, service, toolAudit }
}

describe('SuperAgent Ticket 读取范围', () => {
  it('reads only an ended Worker session bound to the exact registered ticket/assignment', async () => {
    const { store, service, toolAudit } = await setup()
    const session = {sessionId:'s1',ticketId:'t-1',assignmentId:'a1',agentId:'agent-product',status:'SUCCEEDED',metrics:{toolCalls:0}}
    await store.putSession(session as never)
    await store.putAssignment({assignmentId:'a1',ticketId:'t-1',agentId:'agent-product',sessionIds:['s1']} as never)
    await expect(service.ticketToolAudit('t-2','s1')).rejects.toThrow()
    await expect(service.ticketToolAudit('t-1','random-native-session')).rejects.toThrow()
    await store.putSession({...session,status:'RUNNING'} as never)
    await expect(service.ticketToolAudit('t-1','s1')).rejects.toThrow()
    expect(toolAudit).not.toHaveBeenCalled()
    await store.putSession(session as never)
    await expect(service.ticketToolAudit('t-1','s1')).resolves.toMatchObject({sessionId:'s1',state:'complete'})
    expect(toolAudit).toHaveBeenCalledExactlyOnceWith('s1',0)
  })

  it('lets a worker read only its own ticket', async () => {
    const { policy, service } = await setup()
    policy.register({ sessionId: 'sa-worker-1', ticketId: 't-1', assignmentId: 'a-1', agentId: 'worker', role: 'worker', preset: 'worker' })

    expect(service.tickets(undefined, 'sa-worker-1').map(item => item.ticketId)).toEqual(['t-1'])
    expect(service.ticket('t-1', 'sa-worker-1').ticket.ticketId).toBe('t-1')
    expect(() => service.ticket('t-2', 'sa-worker-1')).toThrow(/只能读取所属任务单/)
    expect(() => service.tickets('project-a', 'sa-worker-1')).not.toThrow()
    expect(() => service.tickets('project-b', 'sa-worker-1')).toThrow(/超出当前任务单/)
  })

  it('scopes a project orchestrator to its authorized projects and never lists everything', async () => {
    const { policy, service } = await setup()
    policy.register({ sessionId: 'sa-orch-a', ticketId: '', assignmentId: '', agentId: 'orch', role: 'orchestrator', preset: 'workbench-orchestrator', projectIds: ['project-a'] })

    expect(service.tickets(undefined, 'sa-orch-a').map(item => item.ticketId).sort()).toEqual(['t-1', 't-2'])
    expect(() => service.tickets('project-b', 'sa-orch-a')).toThrow(/不在授权范围内/)
    expect(() => service.ticket('t-3', 'sa-orch-a')).toThrow(/不属于授权 Project/)
    expect(service.ticket('t-1', 'sa-orch-a').ticket.ticketId).toBe('t-1')
  })

  it('refuses to infer a scope for an orchestrator without authorized projects', async () => {
    const { policy, service } = await setup()
    policy.register({ sessionId: 'sa-orch-none', ticketId: '', assignmentId: '', agentId: 'orch', role: 'orchestrator', preset: 'workbench-orchestrator' })

    expect(() => service.tickets(undefined, 'sa-orch-none')).toThrow(/缺少授权 Project 范围/)
    expect(() => service.ticket('t-1', 'sa-orch-none')).toThrow(/缺少授权 Project 范围/)
  })

  it('rejects a session that is not registered instead of falling back to the global list', async () => {
    const { service } = await setup()
    expect(() => service.tickets(undefined, 'sa-unknown')).toThrow(/未注册/)
    expect(() => service.ticket('t-1', 'sa-unknown')).toThrow(/未注册/)
  })

  it('keeps the human/Remote read path unchanged', async () => {
    const { service } = await setup()
    expect(service.tickets()).toHaveLength(3)
    expect(service.tickets('project-a').map(item => item.ticketId).sort()).toEqual(['t-1', 't-2'])
    expect(service.ticket('t-3').ticket.ticketId).toBe('t-3')
  })
})
