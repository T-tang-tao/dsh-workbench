import { describe, expect, it } from 'vitest'
import { WorkService, WorkServiceError } from '../../src/work/service.ts'
import type { WorkRepositoryPort } from '../../src/work/repository.ts'
import type { WorkRecord } from '../../src/work/model.ts'

function deferred() {
  let resolve: () => void = () => undefined
  const promise = new Promise<void>(resolvePromise => { resolve = resolvePromise })
  return { promise, resolve }
}

function setup() {
  const records = new Map<string, WorkRecord>()
  const repository: WorkRepositoryPort = {
    get: id => records.get(id),
    all: () => [...records.values()],
    findByCreationKeyHash: hash => [...records.values()].find(record => record.creationKeyHash === hash),
    put: async record => { records.set(record.workId, structuredClone(record)) },
    update: async (id, updater) => {
      const current = records.get(id)
      if (!current) throw new Error('missing row')
      const next = updater(structuredClone(current))
      records.set(id, structuredClone(next))
      return next
    },
    delete: async id => { records.delete(id) },
  }
  return { records, repository, service: new WorkService(repository) }
}

const create = (key: string) => ({ idempotencyKey: key, title: '并发写', goal: '验证按 Work 串行化' })

describe('WorkService 写入串行化', () => {
  it('does not let one slow Work block writes to another Work', async () => {
    const { records, repository, service } = setup()
    const gate = deferred()
    const a = await service.create(create('concurrency-create-a'))
    const b = await service.create(create('concurrency-create-b'))
    // 让 A 的写入卡住：其他 Work 的写操作不应被它挡住。
    const slowRepo: WorkRepositoryPort = {
      ...repository,
      update: async (id, updater) => {
        if (id === a.work.workId) await gate.promise
        return repository.update(id, updater)
      },
    }
    const slowService = new WorkService(slowRepo)

    const slowWrite = slowService.update({ workId: a.work.workId, expectedRevision: a.work.revision, title: 'A 慢写' })
    // B 的写入必须在 A 完成前就返回；旧的全局限流会把它排到 A 后面。
    const fastWrite = await slowService.update({ workId: b.work.workId, expectedRevision: b.work.revision, title: 'B 快写' })
    expect(fastWrite.title).toBe('B 快写')
    gate.resolve()
    expect((await slowWrite).title).toBe('A 慢写')
    expect(records.get(b.work.workId)?.title).toBe('B 快写')
  })

  it('still serializes concurrent writes to the same Work', async () => {
    const { service } = setup()
    const created = await service.create(create('concurrency-create-same'))
    const revision = created.work.revision

    const first = service.update({ workId: created.work.workId, expectedRevision: revision, title: '第一次' })
    const second = service.update({ workId: created.work.workId, expectedRevision: revision, title: '第二次' })
    const results = await Promise.allSettled([first, second])

    expect(results.filter(item => item.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.find(item => item.status === 'rejected') as PromiseRejectedResult
    expect((rejected.reason as WorkServiceError).code).toBe('WORK_REVISION_CONFLICT')
    const stored = await service.get(created.work.workId)
    expect(stored?.revision).toBe(revision + 1)
  })

  it('keeps idempotent creation globally unique', async () => {
    const { service } = setup()
    const results = await Promise.all([
      service.create(create('concurrency-idempotent')),
      service.create(create('concurrency-idempotent')),
    ])
    expect(results[0].work.workId).toBe(results[1].work.workId)
    expect(results.filter(item => item.replayed)).toHaveLength(1)
    expect((await service.list({})).length).toBe(1)
  })
})
