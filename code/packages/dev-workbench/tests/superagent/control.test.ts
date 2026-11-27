import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AGENT_SEEDS } from '../../src/superagent/host/agents.ts'
import { DEFAULT_CONFIG } from '../../src/superagent/host/config.ts'
import { PolicyEngine } from '../../src/superagent/host/policy.ts'
import type { Runtime } from '../../src/superagent/host/runtime.ts'
import type { StageName, StageRecord, TicketRecord } from '../../src/superagent/host/schema.ts'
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

describe('Agent 控制 Ticket 状态', () => {
  let root = ''
  let store: Store
  let service: SuperagentService
  let cancelCalls: string[]

  function ticketOf(ticketId: string, overrides: Partial<TicketRecord> = {}): TicketRecord {
    const stages: StageRecord[] = STAGES.map((name, index) => ({ name, status: index === 0 ? 'READY' : 'PENDING' }))
    return {
      ticketId,
      projectId: 'demo',
      projectRoot: root,
      title: `任务 ${ticketId}`,
      goal: '验证 Agent 状态工具',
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

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'sa-control-'))
    store = new Store(memoryDomain() as never)
    for (const agent of AGENT_SEEDS) await store.putAgent(agent)
    cancelCalls = []
    const runtime = {
      attachExisting: async () => ({ ok: true, reason: '' }),
      ensureSession: async (options: { sessionId: string }) => ({ id: options.sessionId }),
      prompt: async () => undefined,
      cancel: async (sessionId: string) => { cancelCalls.push(sessionId) },
    } as unknown as Runtime
    const project = { id: 'demo', name: 'Demo', projectRoot: root }
    const policy = new PolicyEngine(store, { ...DEFAULT_CONFIG })
    // 控制入口会实时复核授权：这里注册一个 demo 项目级主控会话，测试用的 agent 会话才有资格操作。
    policy.register({ sessionId: 'session-orch-1', ticketId: '', assignmentId: '', agentId: 'orch', role: 'orchestrator', preset: 'workbench-orchestrator', projectIds: ['demo'] })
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

  it('取消必须带理由，理由写进取消事件与审计事件', async () => {
    await store.putTicket(ticketOf('SA-T1', { status: 'IN_PROGRESS' }))

    const view = await service.controlTicket('SA-T1', 'cancel', { reason: '主题修复已由人工验证' }, 'session-orch-1')

    expect(view.status).toBe('CANCELLED')
    const events = store.events('SA-T1')
    expect(events.find(item => item.type === 'ticket.cancelled')?.message).toBe('任务被取消：主题修复已由人工验证')
    const control = events.find(item => item.type === 'ticket.control')
    expect(control?.message).toBe('cancel：主题修复已由人工验证（会话 session-orch-1）')
  })

  it('取消缺少理由时拒绝，不写任何终态', async () => {
    await store.putTicket(ticketOf('SA-T2', { status: 'IN_PROGRESS' }))

    await expect(service.controlTicket('SA-T2', 'cancel', {}, 'session-orch-1')).rejects.toThrow('取消任务必须在 reason 里说明理由')
    expect(store.ticket('SA-T2')).toMatchObject({ status: 'IN_PROGRESS' })
    expect(store.events('SA-T2').some(item => item.type === 'ticket.cancelled')).toBe(false)
  })

  it('标记失败同样要求理由，并落 FAILED 与阻塞原因', async () => {
    await store.putTicket(ticketOf('SA-T3', { status: 'IN_PROGRESS' }))

    await expect(service.controlTicket('SA-T3', 'fail', { reason: '  ' }, 'session-orch-1')).rejects.toThrow('标记失败必须在 reason 里说明理由')

    const view = await service.controlTicket('SA-T3', 'fail', { reason: '无法访问测试环境' }, 'session-orch-1')
    expect(view.status).toBe('FAILED')
    expect(store.ticket('SA-T3')).toMatchObject({ status: 'FAILED', blockedReason: '无法访问测试环境' })
    expect(store.events('SA-T3').find(item => item.type === 'ticket.control')?.message).toBe('fail：无法访问测试环境（会话 session-orch-1）')
  })

  it('暂停与恢复成对使用，恢复后回到 READY 等待启动', async () => {
    await store.putTicket(ticketOf('SA-T4', { status: 'IN_PROGRESS' }))

    const paused = await service.controlTicket('SA-T4', 'pause', { reason: '等需求确认' }, 'session-orch-1')
    expect(paused.status).toBe('PAUSED')
    expect(store.events('SA-T4').find(item => item.type === 'ticket.paused')?.message).toBe('任务被暂停：等需求确认')

    const resumed = await service.controlTicket('SA-T4', 'resume', {}, 'session-orch-1')
    expect(resumed.status).toBe('READY')
    expect(store.events('SA-T4').filter(item => item.type === 'ticket.control').at(-1)?.message).toBe('resume（会话 session-orch-1）')
  })

  it('非 BLOCKED/REVIEW 不能重试，终态不能再次操作', async () => {
    await store.putTicket(ticketOf('SA-T5', { status: 'IN_PROGRESS' }))
    await expect(service.controlTicket('SA-T5', 'retry', { mode: 'reassign' }, 'session-orch-1')).rejects.toThrow('只有 BLOCKED/REVIEW 可以重试')

    await store.putTicket(ticketOf('SA-T6', { status: 'CANCELLED' }))
    await expect(service.controlTicket('SA-T6', 'cancel', { reason: '重复取消' }, 'session-orch-1')).rejects.toThrow('任务单已结束（CANCELLED）')
    await expect(service.controlTicket('SA-T6', 'resume', {}, 'session-orch-1')).rejects.toThrow('Ticket 当前状态 CANCELLED，不能恢复')
  })

  it('未知操作明确报错，不会静默成功', async () => {
    await store.putTicket(ticketOf('SA-T7', { status: 'IN_PROGRESS' }))
    await expect(service.controlTicket('SA-T7', 'bogus' as never, {}, 'session-orch-1')).rejects.toThrow('未知的 Ticket 操作 bogus')
  })
})
