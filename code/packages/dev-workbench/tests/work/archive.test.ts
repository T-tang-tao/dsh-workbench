import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import { WORK_INLINE_RUNS, workDomain, workRecordSchema } from '../../src/work/model.ts'
import type { Run, WorkRecord } from '../../src/work/model.ts'
import { WorkRepository } from '../../src/work/repository.ts'
import { WorkService } from '../../src/work/service.ts'

const NOW = '2026-12-05T00:00:00.000Z'

interface Fault { table: string; op: string; remaining: number }
interface Hook { table: string; op: string; remaining: number; run: () => void | Promise<void> }

/**
 * 可注入故障的假 domain：每个表独立，且能按「表 + 操作 + 次数」制造
 * “写在介质上成功、回读失败”“写一半断掉”“切换热行失败”这些真实存储边界。
 */
function makeDomain() {
  const tables = new Map<string, Map<string, unknown>>()
  const faults: Fault[] = []
  const hooks: Hook[] = []

  const shouldFail = (table: string, op: string): boolean => {
    const fault = faults.find(item => item.table === table && item.op === op && item.remaining > 0)
    if (!fault) return false
    fault.remaining -= 1
    return true
  }
  const runHooks = async (table: string, op: string): Promise<void> => {
    const hook = hooks.find(item => item.table === table && item.op === op && item.remaining > 0)
    if (!hook) return
    hook.remaining -= 1
    await hook.run()
  }

  const table = (name: string) => {
    if (!tables.has(name)) tables.set(name, new Map())
    const rows = tables.get(name)!
    return {
      get: (key: string) => (shouldFail(name, 'get') ? undefined : rows.get(key)),
      entries: () => rows.entries(),
      keys: () => rows.keys(),
      get size() { return rows.size },
      put: async (key: string, value: unknown) => {
        if (shouldFail(name, 'put')) throw new Error(`injected put failure: ${name}/${key}`)
        await runHooks(name, 'put')
        rows.set(key, structuredClone(value))
      },
      delete: async (key: string) => {
        if (shouldFail(name, 'delete')) throw new Error(`injected delete failure: ${name}/${key}`)
        return rows.delete(key)
      },
      update: async (key: string, mutate: (current: unknown) => unknown) => {
        await runHooks(name, 'update')
        if (shouldFail(name, 'update')) throw new Error(`injected update failure: ${name}/${key}`)
        if (!rows.has(key)) throw new Error(`missing-key:${key}`)
        const next = mutate(structuredClone(rows.get(key)))
        rows.set(key, structuredClone(next))
        return next
      },
    }
  }

  return {
    tables,
    domain: { name: 'dev_workbench_works', table, close: async () => undefined } as unknown as Domain<typeof workDomain>,
    fail: (tableName: string, op: string, times = 1) => { faults.push({ table: tableName, op, remaining: times }) },
    hook: (tableName: string, op: string, run: () => void | Promise<void>, times = 1) => {
      hooks.push({ table: tableName, op, remaining: times, run })
    },
  }
}

function runOf(workId: string, stepId: string, index: number): Run {
  const at = new Date(Date.parse(NOW) + index * 1000).toISOString()
  return {
    runId: randomUUID(), workId, stepId, executorType: 'agent', status: 'succeeded', attempt: index + 1,
    startedAt: at, endedAt: at, logRefs: [`logs/run-${index}.log`], evidenceRefs: [], metrics: {},
    archiveComplete: false, idempotencyKey: `archive-run-${index}-${randomUUID().slice(0, 8)}`,
    idempotencyPayloadHash: 'a'.repeat(64), statusHistory: [], createdAt: at, updatedAt: at, revision: 1,
  }
}

function workWithRuns(workId: string, count: number): WorkRecord {
  const stepId = randomUUID()
  const planId = randomUUID()
  return workRecordSchema.parse({
    workId, title: '归档协议', goal: '验证不丢不重', description: '', status: 'ready', priority: 'normal',
    origin: { kind: 'native' }, projectLinks: [], projectLinkHistory: [],
    plans: [{
      planId, workId, version: 1, status: 'active', goalSnapshot: '目标', nonGoals: [],
      acceptanceCriteria: ['可验证'], createdBy: 'user', createdAt: NOW,
      acceptedAt: NOW, activatedAt: NOW, revision: 1, changeHistory: [],
    }],
    steps: [{
      stepId, planId, title: '执行步骤', objective: '完成执行', description: '', order: 1, dependsOn: [],
      capabilityRequirements: [], inputRefs: [], expectedArtifacts: [], acceptanceCriteria: ['完成'],
      status: 'pending', retryPolicy: { maxAttempts: 5, retryOn: [] }, timeoutSeconds: 3600,
      authorizationProfile: 'default', statusHistory: [], revision: 1,
    }],
    planDecisions: [], runs: Array.from({ length: count }, (_, index) => runOf(workId, stepId, index)),
    artifacts: [], artifactDecisions: [], artifactPromotions: [],
    createdBy: 'user', createdAt: NOW, updatedAt: NOW, revision: 1,
    statusHistory: [{
      eventId: randomUUID(), from: null, to: 'ready', reason: '创建', changedBy: 'user', changedAt: NOW, revision: 1,
    }],
    labels: [], creationKeyHash: 'b'.repeat(64), creationPayloadHash: 'c'.repeat(64),
  })
}

function setup() {
  const fake = makeDomain()
  return { ...fake, repository: new WorkRepository(fake.domain) }
}

describe('Work 归档写入协议', () => {
  it('先写归档再落热行：热行写入失败时归档已就位，重放不产生重复', async () => {
    const { repository, fail } = setup()
    const workId = randomUUID()
    const record = workWithRuns(workId, 80)
    fail('works', 'put')

    await expect(repository.put(record)).rejects.toThrow(/injected put failure/)
    // 热行没落地，冷数据已经在归档表里；此时读不到 Work，也不会暴露半行。
    expect(repository.get(workId)).toBeUndefined()
    expect(repository.archivedRuns(workId)).toHaveLength(80 - WORK_INLINE_RUNS)

    // 重放同一个写入：键是 workId/runId，覆盖式写入，不产生第二条。
    await repository.put(record)
    expect(repository.get(workId)!.runs).toHaveLength(WORK_INLINE_RUNS)
    expect(repository.archivedRuns(workId)).toHaveLength(80 - WORK_INLINE_RUNS)
    expect(repository.getWithArchive(workId)!.runs).toHaveLength(80)
  })

  it('归档写不进去时热行原样保留，一个 Run 都不丢', async () => {
    const { repository, fail } = setup()
    const workId = randomUUID()
    await repository.put(workWithRuns(workId, 80))
    const before = structuredClone(repository.get(workId))

    fail('work_runs', 'put')
    await expect(repository.update(workId, current => ({
      ...current, revision: current.revision + 1, title: '改名',
    }))).rejects.toThrow(/injected put failure/)

    // 归档失败发生在切换热行之前：热行还是旧版本，标题没改，Run 一条没少。
    expect(repository.get(workId)).toEqual(before)
    expect(repository.getWithArchive(workId)!.runs).toHaveLength(80)
  })

  it('归档回读不到时拒绝切换热行', async () => {
    const { repository, fail } = setup()
    const workId = randomUUID()
    await repository.put(workWithRuns(workId, 80))
    const before = structuredClone(repository.get(workId))

    // 模拟「写返回成功但读不回来」的介质：本协议把这一步当作失败。
    fail('work_runs', 'get')
    await expect(repository.update(workId, current => ({
      ...current, revision: current.revision + 1, title: '改名',
    }))).rejects.toThrow(/回读失败/)

    expect(repository.get(workId)).toEqual(before)
  })

  it('崩溃在「归档写完、热行未切」之间：合并读取去重，启动核对消掉重复', async () => {
    const { repository, tables } = setup()
    const workId = randomUUID()
    const record = workWithRuns(workId, 80)
    await repository.put(record)

    // 制造崩溃窗口：归档已经写好，热行还是压缩前的完整版本。
    tables.get('works')!.set(workId, structuredClone(record))
    expect(repository.get(workId)!.runs).toHaveLength(80)

    // 读路径不重：归档与热行重叠的条目按 runId 去重。
    const hydrated = repository.getWithArchive(workId)!
    expect(hydrated.runs).toHaveLength(80)
    expect(new Set(hydrated.runs.map(run => run.runId)).size).toBe(80)

    const check = repository.check(workId)
    expect(check.clean).toBe(false)
    expect(check.duplicatedRuns).toHaveLength(80 - WORK_INLINE_RUNS)

    const healed = await repository.reconcile(workId)
    expect(healed.clean).toBe(true)
    expect(repository.get(workId)!.runs).toHaveLength(WORK_INLINE_RUNS)
    // 修复只压热行，不删历史。
    expect(repository.getWithArchive(workId)!.runs).toHaveLength(80)
  })

  it('删除先摘热行再清归档：清理中断只留可回收的孤儿，重跑即收敛', async () => {
    const { repository, fail } = setup()
    const workId = randomUUID()
    await repository.put(workWithRuns(workId, 80))

    fail('work_runs', 'delete')
    await expect(repository.delete(workId)).rejects.toThrow(/injected delete failure/)

    // 不会出现「Work 还在、历史已经没了」：热行先摘掉，留下的只是孤儿归档。
    expect(repository.get(workId)).toBeUndefined()
    const check = repository.check(workId)
    expect(check.orphaned).toBe(true)

    await repository.reconcile(workId)
    expect(repository.archivedRuns(workId)).toEqual([])
    expect(repository.check(workId).clean).toBe(true)
    // 重入删除不再报错。
    expect(await repository.delete(workId)).toBe(false)
  })

  it('更新期间热行被别人改过时按新版本重放，不覆盖对方改动', async () => {
    const { repository, tables, hook } = setup()
    const workId = randomUUID()
    await repository.put(workWithRuns(workId, 80))

    // 第一次切换热行之前插入一次并发写入（模拟另一个进程抢先提交）。
    hook('works', 'update', () => {
      const row = tables.get('works')!.get(workId) as WorkRecord
      tables.get('works')!.set(workId, { ...row, revision: row.revision + 1, title: '别人的改动' })
    })

    const next = await repository.update(workId, current => ({
      ...current, revision: current.revision + 1, goal: '我的改动',
    }))

    expect(next.title).toBe('别人的改动')
    expect(repository.get(workId)!.title).toBe('别人的改动')
    expect(repository.get(workId)!.goal).toBe('我的改动')
    expect(repository.getWithArchive(workId)!.runs).toHaveLength(80)
  })

  it('热行不存在时更新直接报错，不会凭空建行', async () => {
    const { repository } = setup()
    await expect(repository.update(randomUUID(), current => current)).rejects.toThrow(/不存在/)
  })
})

describe('Work 归档启动恢复', () => {
  const serviceOf = (repository: WorkRepository) =>
    new WorkService(repository, undefined, async () => true, async () => [], async () => true)

  it('只核对有归档的 Work，并把修复与失败按 Work 粒度报出来', async () => {
    const fake = makeDomain()
    const repository = new WorkRepository(fake.domain)
    const service = serviceOf(repository)
    const broken = randomUUID()
    const healthy = randomUUID()
    const brokenRecord = workWithRuns(broken, 80)
    await repository.put(brokenRecord)
    await repository.put(workWithRuns(healthy, 80))
    // 只让 broken 停留在崩溃窗口里。
    fake.tables.get('works')!.set(broken, structuredClone(brokenRecord))

    // 另一个 Work 的修复失败不能影响其它 Work。
    fake.hook('works', 'put', () => { throw new Error('injected repair failure') })

    const result = await service.reconcileArchives()

    expect(result.inspected).toBe(2)
    expect(result.failed).toHaveLength(1)
    expect(result.repaired.length + result.failed.length).toBe(1)
    expect(repository.check(healthy).clean).toBe(true)
    expect(repository.getWithArchive(healthy)!.runs).toHaveLength(80)
  })

  it('干净的行不会被重写', async () => {
    const fake = makeDomain()
    const repository = new WorkRepository(fake.domain)
    const service = serviceOf(repository)
    const workId = randomUUID()
    await repository.put(workWithRuns(workId, 80))
    const before = structuredClone(repository.get(workId))
    fake.hook('works', 'put', () => { throw new Error('不应写入') })

    const result = await service.reconcileArchives()

    expect(result).toMatchObject({ inspected: 1, repaired: [], failed: [] })
    expect(repository.get(workId)).toEqual(before)
  })
})
