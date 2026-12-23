import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AGENT_SEEDS } from '../../src/superagent/host/agents.ts'
import { DEFAULT_CONFIG } from '../../src/superagent/host/config.ts'
import { PolicyEngine } from '../../src/superagent/host/policy.ts'
import type { Runtime } from '../../src/superagent/host/runtime.ts'
import type { SessionRecord, StageName, StageRecord, TicketRecord } from '../../src/superagent/host/schema.ts'
import { SuperagentService } from '../../src/superagent/host/service.ts'
import { Store } from '../../src/superagent/host/store.ts'
import type { WorkbenchPort } from '../../src/superagent/host/workbench.ts'

const NOW = '2026-11-17T00:00:00.000Z'
const STAGES: StageName[] = ['analysis', 'requirements', 'design', 'development', 'testing', 'delivery']
const ENOENT = "ENOENT: no such file or directory, realpath 'D:\\Code\\dsh-workbench\\workspace\\dogfood\\todo-cli'"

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

describe('启动期历史会话工作区修复只收敛一次', () => {
  let root = ''
  let store: Store
  let service: SuperagentService
  let repairs: string[]

  function ticketOf(ticketId: string): TicketRecord {
    const stages: StageRecord[] = STAGES.map(name => ({ name, status: 'PENDING' }))
    return {
      ticketId,
      projectId: 'demo',
      projectRoot: join(root, 'dogfood', 'todo-cli'),
      title: `任务 ${ticketId}`,
      goal: '验证工作区修复收敛',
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

  function sessionOf(ticketId: string, sessionId: string): SessionRecord {
    return {
      sessionId,
      assignmentId: `${sessionId}-assignment`,
      ticketId,
      agentId: 'workbench-worker',
      preset: 'workbench-worker',
      status: 'INTERRUPTED',
      startedAt: NOW,
      endedAt: NOW,
    }
  }

  async function bootstrap(repair: () => Promise<{ ok: boolean; reason: string }>) {
    repairs = []
    const runtime = {
      attachExisting: async (projectRoot: string, sessionId: string) => {
        repairs.push(sessionId)
        return repair()
      },
      ensureSession: async (options: { sessionId: string }) => ({ id: options.sessionId }),
      prompt: async () => undefined,
      cancel: async () => undefined,
    } as unknown as Runtime
    const project = { id: 'demo', name: 'Demo', projectRoot: join(root, 'dogfood') }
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
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'sa-repair-'))
    store = new Store(memoryDomain() as never)
    for (const agent of AGENT_SEEDS) await store.putAgent(agent)
  })

  afterEach(async () => {
    service.close()
    await rm(root, { recursive: true, force: true })
  })

  it('项目目录被删除时标记会话失效并停止重试', async () => {
    await store.putTicket(ticketOf('SA-R1'))
    await store.putSession(sessionOf('SA-R1', 'sa-worker-SA-R1-1-1-mwka3ho5'))
    await bootstrap(async () => ({ ok: false, reason: ENOENT }))

    await service.initialize()
    const repaired = store.session('sa-worker-SA-R1-1-1-mwka3ho5')
    expect(repaired?.workspaceRepair?.reason).toContain('ENOENT')
    expect(repaired?.workspaceRepair?.at).toBeTruthy()
    const events = store.events('SA-R1').filter(item => item.type === 'session.workspace-unavailable')
    expect(events).toHaveLength(1)
    expect(events[0]?.message).toContain('已停止重试')
    expect(repairs).toHaveLength(1)

    // 第二次启动不再尝试，也不再追加事件：噪音收敛在这里。
    await service.initialize()
    expect(repairs).toHaveLength(1)
    expect(store.events('SA-R1').filter(item => item.type === 'session.workspace-unavailable')).toHaveLength(1)
  })

  it('修复成功时不写标记，也不产事件', async () => {
    await store.putTicket(ticketOf('SA-R2'))
    await store.putSession(sessionOf('SA-R2', 'sa-worker-SA-R2-1-1-mwjc2phd'))
    await bootstrap(async () => ({ ok: true, reason: '' }))

    await service.initialize()

    expect(repairs).toHaveLength(1)
    expect(store.session('sa-worker-SA-R2-1-1-mwjc2phd')?.workspaceRepair).toBeUndefined()
    expect(store.events('SA-R2').some(item => item.type === 'session.workspace-unavailable')).toBe(false)
  })

  it('does not register a native workspace for a historical isolated execution during startup', async () => {
    await store.putTicket(ticketOf('SA-ISO'))
    const sessionId = 'sa-worker-SA-ISO-1-1-check'
    const executionRoot = join(root, 'execution-only', 'released')
    await store.putSession({ ...sessionOf('SA-ISO', sessionId), executionRoot, isolationId: 'lease-iso' })
    await bootstrap(async () => ({ ok: true, reason: '' }))

    await service.initialize()
    await service.initialize()

    expect(repairs).toEqual([])
    expect(store.session(sessionId)?.executionRoot).toBe(executionRoot)
    expect(store.session(sessionId)?.workspaceRepair).toBeUndefined()
  })

  it('没有 Ticket 的历史会话不触发修复', async () => {
    await store.putSession(sessionOf('SA-GONE', 'sa-worker-SA-GONE-1-1-mwkkt6v6'))
    await bootstrap(async () => ({ ok: false, reason: ENOENT }))

    await service.initialize()

    expect(repairs).toHaveLength(0)
  })
})