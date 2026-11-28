import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { WORK_INLINE_RUNS, WORK_INLINE_STATUS_HISTORY, workRecordSchema } from '../../src/work/model.ts'
import type { Run, WorkRecord } from '../../src/work/model.ts'
import { WorkRepository, compactWorkRecord } from '../../src/work/repository.ts'
import { WorkService } from '../../src/work/service.ts'

const NOW = '2026-12-01T00:00:00.000Z'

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
      put: async (key: string, value: unknown) => { rows.set(key, structuredClone(value)) },
      delete: async (key: string) => rows.delete(key),
      update: async (key: string, mutate: (current: unknown) => unknown) => {
        if (!rows.has(key)) throw new Error(`missing-key:${key}`)
        const next = mutate(structuredClone(rows.get(key)))
        rows.set(key, structuredClone(next))
        return next
      },
    }
  }
  return { name: 'dev_workbench_works', table, close: async () => undefined }
}

function runOf(workId: string, stepId: string, attempt: number, index: number): Run {
  return {
    runId: randomUUID(), workId, stepId, executorType: 'agent', status: 'succeeded', attempt,
    startedAt: NOW, endedAt: NOW, logRefs: [`logs/run-${index}.log`], evidenceRefs: [], metrics: {},
    archiveComplete: false, idempotencyKey: `growth-run-${index}-${randomUUID().slice(0, 8)}`,
    idempotencyPayloadHash: 'a'.repeat(64), statusHistory: [], createdAt: NOW, updatedAt: NOW, revision: 1,
  }
}

function recordOf(workId: string, options: { runs?: number; history?: number; acceptedRunId?: string } = {}): WorkRecord {
  const stepId = randomUUID()
  const planId = randomUUID()
  const runs: Run[] = []
  for (let index = 0; index < (options.runs ?? 0); index += 1) runs.push(runOf(workId, stepId, index + 1, index))
  const history = Array.from({ length: options.history ?? 1 }, (_, index) => ({
    eventId: randomUUID(), from: index === 0 ? null : ('ready' as const), to: 'ready' as const,
    reason: `第 ${index + 1} 次状态变更`, changedBy: 'user', changedAt: NOW, revision: index + 1,
  }))
  return workRecordSchema.parse({
    workId, title: '增长治理基准', goal: '验证聚合体积上限', description: '', status: 'ready', priority: 'normal',
    origin: { kind: 'native' }, projectLinks: [], projectLinkHistory: [],
    plans: [{
      planId, workId, version: 1, status: 'active', goalSnapshot: '目标', nonGoals: [],
      acceptanceCriteria: ['可验证'], createdBy: 'user', createdAt: NOW,
      acceptedAt: NOW, activatedAt: NOW, revision: 1, changeHistory: [],
    }],
    steps: [{
      stepId, planId, title: '执行步骤', objective: '完成执行', description: '', order: 1, dependsOn: [],
      capabilityRequirements: [], inputRefs: [], expectedArtifacts: [], acceptanceCriteria: ['完成'],
      status: options.acceptedRunId ? 'succeeded' : 'pending',
      retryPolicy: { maxAttempts: 5, retryOn: [] }, timeoutSeconds: 3600,
      authorizationProfile: 'default', statusHistory: [], revision: 1,
      ...(options.acceptedRunId
        ? { acceptedRunId: options.acceptedRunId, acceptedAt: NOW, acceptedBy: 'user', acceptanceReason: '验收通过' }
        : {}),
    }],
    planDecisions: [], runs, artifacts: [], artifactDecisions: [], artifactPromotions: [],
    createdBy: 'user', createdAt: NOW, updatedAt: NOW, revision: 1, statusHistory: history, labels: [],
    creationKeyHash: 'b'.repeat(64), creationPayloadHash: 'c'.repeat(64),
  })
}

function setup(): { repository: WorkRepository; service: WorkService } {
  const repository = new WorkRepository(memoryDomain() as never)
  const service = new WorkService(repository, undefined, async () => true, async () => [], async () => true)
  return { repository, service }
}

describe('Work 聚合增长治理', () => {
  it('把超过内嵌窗口的 Run 迁到归档表，热行体积有上限', async () => {
    const { repository } = setup()
    const workId = randomUUID()
    const record = recordOf(workId, { runs: 240 })
    await repository.put(record)

    const hot = repository.get(workId)!
    expect(hot.runs).toHaveLength(WORK_INLINE_RUNS)
    expect(repository.archivedRuns(workId)).toHaveLength(240 - WORK_INLINE_RUNS)

    const fullBytes = Buffer.byteLength(JSON.stringify(record), 'utf8')
    const hotBytes = Buffer.byteLength(JSON.stringify(hot), 'utf8')
    // 基准：热行不再随 Run 数量线性增长；240 次尝试后仍只承载 50 条。
    expect(hotBytes).toBeLessThan(fullBytes / 3)
  })

  it('归档不丢执行证据：完整视图与归档按原顺序合并', async () => {
    const { repository, service } = setup()
    const workId = randomUUID()
    const record = recordOf(workId, { runs: 120 })
    await repository.put(record)

    const hydrated = repository.getWithArchive(workId)!
    expect(hydrated.runs.map(run => run.runId)).toEqual(record.runs.map(run => run.runId))
    const runs = await service.listRuns(workId)
    expect(runs).toHaveLength(120)
    // 归档里的最早一条仍然可以按 runId 读到。
    expect(await service.getRun(workId, record.runs[0]!.runId)).toMatchObject({ attempt: 1 })
  })

  it('Run 历史按游标分页，翻完不重不漏', async () => {
    const { repository, service } = setup()
    const workId = randomUUID()
    const record = recordOf(workId, { runs: 90 })
    await repository.put(record)

    const seen: string[] = []
    let cursor: string | undefined
    let pages = 0
    do {
      const page = await service.listRunsPage({ workId, limit: 20, ...(cursor ? { cursor } : {}) })
      expect(page.total).toBe(90)
      expect(page.archived).toBe(true)
      seen.push(...page.items.map(run => run.runId))
      cursor = page.nextCursor
      pages += 1
    } while (cursor && pages < 10)

    expect(pages).toBe(5)
    expect(new Set(seen).size).toBe(90)
    await expect(service.listRunsPage({ workId, cursor: 'not-a-cursor' }))
      .rejects.toThrow('Run history cursor is invalid')
  })

  it('保留 Step 验收引用的 Run，避免 acceptedRunId 指向读不到的记录', async () => {
    const { repository } = setup()
    const workId = randomUUID()
    const base = recordOf(workId, { runs: 80 })
    const acceptedRunId = base.runs[0]!.runId
    const record = workRecordSchema.parse({ ...base, steps: base.steps.map(step => ({ ...step, acceptedRunId })) })
    await repository.put(record)

    const hot = repository.get(workId)!
    expect(hot.runs.some(run => run.runId === acceptedRunId)).toBe(true)
    expect(hot.runs.length).toBe(WORK_INLINE_RUNS + 1)
    // 重复写入不会重复归档。
    await repository.put(record)
    expect(repository.archivedRuns(workId)).toHaveLength(80 - (WORK_INLINE_RUNS + 1))
  })

  it('状态历史同样只保留近期窗口，完整历史仍可读', async () => {
    const { repository } = setup()
    const workId = randomUUID()
    const record = recordOf(workId, { runs: 1, history: 600 })
    await repository.put(record)

    expect(repository.get(workId)!.statusHistory).toHaveLength(WORK_INLINE_STATUS_HISTORY)
    expect(repository.getWithArchive(workId)!.statusHistory).toHaveLength(600)
    expect(repository.archivedStatusHistory(workId)).toHaveLength(600 - WORK_INLINE_STATUS_HISTORY)
  })

  it('压缩只动冷数据：窗口内记录不产生归档', () => {
    const workId = randomUUID()
    const small = recordOf(workId, { runs: 10, history: 5 })
    const compaction = compactWorkRecord(small)
    expect(compaction.archivedRuns).toHaveLength(0)
    expect(compaction.archivedHistory).toHaveLength(0)
    expect(compaction.row).toBe(small)
  })

  it('删除 Work 时清理归档行，不留孤儿记录', async () => {
    const { repository } = setup()
    const workId = randomUUID()
    await repository.put(recordOf(workId, { runs: 80, history: 300 }))
    expect(repository.archivedRuns(workId).length).toBeGreaterThan(0)
    expect(repository.archivedStatusHistory(workId).length).toBeGreaterThan(0)

    await repository.delete(workId)
    expect(repository.get(workId)).toBeUndefined()
    expect(repository.archivedRuns(workId)).toHaveLength(0)
    expect(repository.archivedStatusHistory(workId)).toHaveLength(0)
  })
})
