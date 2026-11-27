import { describe, expect, it } from 'vitest'
import { TestWorkbench } from '../../src/host/index.ts'
import { WorkRepository } from '../../src/work/repository.ts'
import { WorkService } from '../../src/work/service.ts'
import type { WorkRecord } from '../../src/work/model.ts'
import type { WorkspaceView } from '../../src/shared/api.ts'
import type { LegacyTicketSnapshot } from '../../src/shared/ports.ts'
import { EffectQueue } from '../../src/superagent/host/effects.ts'
import type { EffectRecord } from '../../src/superagent/host/schema.ts'
import type { Store } from '../../src/superagent/host/store.ts'

/**
 * Work × SuperAgent 生命周期故障注入集成测试。
 *
 * 与单元测试的分工：这里只走 Host Remote 入口 + 真实 WorkRepository + 可注入故障的存储，
 * 断言「最终持久化状态」和「不应发生的副作用」，不依赖时序猜测，也不断言错误文案。
 */

type FaultPlan = { failPutOnce?: number; failUpdateOnce?: number }

/** 可注入失败的内存存储域：同一个 domain 在两个「Host 实例」之间共享，用来模拟重启。 */
function faultyDomain(plan: FaultPlan = {}) {
  const tables = new Map<string, Map<string, unknown>>()
  let puts = 0
  let updates = 0
  const table = (name: string) => {
    if (!tables.has(name)) tables.set(name, new Map())
    const rows = tables.get(name)!
    return {
      get: (key: string) => rows.get(key),
      entries: () => rows.entries(),
      keys: () => rows.keys(),
      get size() { return rows.size },
      put: async (key: string, value: unknown) => {
        puts += 1
        if (plan.failPutOnce !== undefined && puts === plan.failPutOnce) throw new Error('storage put failed')
        rows.set(key, structuredClone(value))
      },
      delete: async (key: string) => rows.delete(key),
      update: async (key: string, mutate: (current: unknown) => unknown) => {
        updates += 1
        if (plan.failUpdateOnce !== undefined && updates === plan.failUpdateOnce) throw new Error('storage update failed')
        if (!rows.has(key)) throw new Error(`missing-key:${key}`)
        const next = mutate(structuredClone(rows.get(key)))
        rows.set(key, structuredClone(next))
        return next
      },
    }
  }
  return {
    domain: { name: 'dev_workbench_works', table, close: async () => undefined },
    rowsOf: (tableName: string) => tables.get(tableName) ?? new Map<string, unknown>(),
  }
}

interface HostHarness {
  host: TestWorkbench
  service: WorkService
  rows: () => Map<string, unknown>
  /** 用同一个存储域重建 Host：服务、repository 全部换新，模拟进程重启。 */
  restart: () => HostHarness
}

const PROJECT = { id: 'project-alpha', name: 'Project Alpha', path: '', projectRoot: '' }

function harnessWith(domain: { table: (name: string) => unknown }, rowsOf: (table: string) => Map<string, unknown>): HostHarness {
  const repository = new WorkRepository(domain as never)
  const tickets: LegacyTicketSnapshot[] = []
  const service = new WorkService(repository, undefined, async () => true, async () => tickets, async () => true)
  const host = Object.assign(Object.create(TestWorkbench.prototype), {
    initialization: Promise.resolve(),
    workService: service,
    workspace: async () => ({ configured: true, projects: [PROJECT] }) as unknown as WorkspaceView,
    projectContext: async ({ projectId }: { projectId: string }) => ({
      projectId, access: { decision: 'allowed', scope: 'workspace_registered_project' },
      assembledAt: '2026-12-01T10:00:00.000Z',
      project: { project: { id: projectId, name: 'Host Test Project' }, cases: [], revision: 'project-rev-1' },
      documentIndex: { projectId, roots: [], documents: [], errors: [], warnings: [] },
      documents: [],
    }),
  }) as TestWorkbench
  return {
    host, service,
    rows: () => rowsOf('works'),
    restart: () => harnessWith(domain, rowsOf),
  }
}

function setup(plan: FaultPlan = {}) {
  const { domain, rowsOf } = faultyDomain(plan)
  return { ...harnessWith(domain, rowsOf), plan }
}

const CREATE = {
  idempotencyKey: 'integration-work-create-0001',
  title: '支付链路过期订单',
  goal: '补齐过期订单的支付校验',
}

describe('Work × SuperAgent 生命周期故障注入', () => {
  it('创建已落盘但响应丢失：重试返回同一 Work，不产生第二行与第二条状态历史', async () => {
    const { host, rows } = setup()
    const first = await host.createWork(CREATE)
    // 客户端没收到响应，用同一个幂等键重试。
    const retry = await host.createWork(CREATE)

    expect(retry.work.workId).toBe(first.work.workId)
    expect(retry.replayed).toBe(true)
    expect(rows().size).toBe(1)
    const stored = rows().get(first.work.workId) as WorkRecord
    expect(stored.statusHistory).toHaveLength(1)
    expect(stored.revision).toBe(1)
  })

  it('同一幂等键换了 payload：拒绝且不覆盖既有 Work', async () => {
    const { host, rows } = setup()
    const first = await host.createWork(CREATE)
    await expect(host.createWork({ ...CREATE, goal: '换了目标' })).rejects.toBeTruthy()

    expect(rows().size).toBe(1)
    const stored = rows().get(first.work.workId) as WorkRecord
    expect(stored.goal).toBe(CREATE.goal)
    expect(stored.revision).toBe(1)
  })

  it('重启后状态、审计历史与幂等键一致，重复创建仍幂等', async () => {
    const first = setup()
    const created = await first.host.createWork(CREATE)
    await first.host.transitionWork({
      workId: created.work.workId, expectedRevision: 1, to: 'ready', reason: '计划已就绪',
    })

    const restarted = first.restart()
    const view = await restarted.host.getWork(created.work.workId)
    expect(view).toMatchObject({ workId: created.work.workId, status: 'ready', revision: 2 })
    expect((view!.statusHistory ?? []).map(entry => entry.to)).toEqual(['draft', 'ready'])
    expect(await restarted.host.createWork(CREATE)).toMatchObject({
      replayed: true, work: { workId: created.work.workId },
    })
    // 重启后 revision 校验仍然生效：旧 revision 不能推进状态。
    await expect(restarted.host.transitionWork({
      workId: created.work.workId, expectedRevision: 1, to: 'in_progress', reason: '过期请求',
    })).rejects.toBeTruthy()
  })

  it('写入失败时不产生半写状态，恢复后重试只落一份', async () => {
    const failing = setup({ failPutOnce: 1 })
    await expect(failing.host.createWork(CREATE)).rejects.toBeTruthy()
    // 副作用断言：durable 行没有生成，重试不会撞上「已存在但内容不全」的行。
    expect(failing.rows().size).toBe(0)

    const recovered = failing.restart()
    const created = await recovered.host.createWork(CREATE)
    expect(recovered.rows().size).toBe(1)
    expect((recovered.rows().get(created.work.workId) as WorkRecord).statusHistory).toHaveLength(1)
  })

  it('状态更新写入失败：revision 与状态历史都保持原样，可直接重试', async () => {
    const faulting = setup({ failUpdateOnce: 1 })
    const created = await faulting.host.createWork(CREATE)
    await expect(faulting.host.transitionWork({
      workId: created.work.workId, expectedRevision: 1, to: 'ready', reason: '第一次尝试',
    })).rejects.toBeTruthy()

    const stored = faulting.rows().get(created.work.workId) as WorkRecord
    expect(stored).toMatchObject({ status: 'draft', revision: 1 })
    expect(stored.statusHistory).toHaveLength(1)

    const retried = await faulting.host.transitionWork({
      workId: created.work.workId, expectedRevision: 1, to: 'ready', reason: '重试',
    })
    expect(retried).toMatchObject({ status: 'ready', revision: 2 })
    expect((faulting.rows().get(created.work.workId) as WorkRecord).statusHistory).toHaveLength(2)
  })
})

describe('Effect 派发的故障注入与重启恢复', () => {
  function effectStore() {
    const rows = new Map<string, EffectRecord>()
    let failCompletionOnce = false
    const store = {
      effects: () => [...rows.values()],
      effect: (id: string) => rows.get(id),
      putEffect: async (record: EffectRecord) => { rows.set(record.effectId, { ...record }) },
      updateEffect: async (id: string, update: (current: EffectRecord) => EffectRecord) => {
        const current = rows.get(id)
        if (!current) throw new Error(`missing effect ${id}`)
        const next = update(current)
        // 只让「标记完成」这一步失败：派发本身成功，完成状态没落盘。
        if (failCompletionOnce && next.status === 'done') {
          failCompletionOnce = false
          throw new Error('effect completion was not persisted')
        }
        rows.set(id, next)
        return next
      },
    }
    return {
      store: store as unknown as Store,
      rows,
      failNextCompletion: () => { failCompletionOnce = true },
    }
  }

  it('handler 成功但完成状态未落盘：重启后重新派发，最终落 done', async () => {
    const { store, rows, failNextCompletion } = effectStore()
    const queue = new EffectQueue(store)
    const delivered: string[] = []
    queue.register('deliver', async payload => { delivered.push(String((payload as { text: string }).text)) })

    await queue.enqueue('deliver', 'ticket:1', { text: 'work-updated' })
    failNextCompletion()
    await queue.drain()

    // 完成状态没落盘：效果行不能当作已送达，而是回到 pending 等下一次重试。
    const afterFailure = [...rows.values()][0]!
    expect(afterFailure.status).toBe('pending')
    expect(afterFailure.attempts).toBe(1)
    expect(delivered).toEqual(['work-updated'])

    // 重启：新队列读同一份持久化行，到期即重新派发。
    const restarted = new EffectQueue(store)
    restarted.register('deliver', async payload => { delivered.push(String((payload as { text: string }).text)) })
    await store.putEffect({ ...afterFailure, dueAt: new Date(Date.now() - 1000).toISOString() })
    await restarted.drain()

    expect([...rows.values()][0]).toMatchObject({ status: 'done' })
    // at-least-once：派发次数不假设恰好一次，下游按业务幂等键去重。
    expect(delivered).toEqual(['work-updated', 'work-updated'])
  })
})

describe('Effect 队列的可观测性', () => {
  it('没有注册 handler 时明确失败，不静默丢弃', async () => {
    const rows = new Map<string, EffectRecord>()
    const store = {
      effects: () => [...rows.values()],
      effect: (id: string) => rows.get(id),
      putEffect: async (record: EffectRecord) => { rows.set(record.effectId, { ...record }) },
      updateEffect: async (id: string, update: (current: EffectRecord) => EffectRecord) => {
        const next = update(rows.get(id)!)
        rows.set(id, next)
        return next
      },
    } as unknown as Store
    const queue = new EffectQueue(store)
    await queue.enqueue('unknown-kind', 'ticket:9', {})
    await queue.drain()
    expect([...rows.values()][0]).toMatchObject({ status: 'failed' })
  })
})
