import { describe, expect, it } from 'vitest'
import { WorkService, WorkServiceError } from '../../src/work/service.ts'
import type { WorkRepositoryPort } from '../../src/work/repository.ts'
import type { WorkCreateRequest, WorkRecord } from '../../src/work/model.ts'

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
  }
  let tick = 0
  return { records, service: new WorkService(repository, () => '2026-11-18T00:00:0' + tick++ + '.000Z') }
}

const input = (overrides: Partial<WorkCreateRequest> = {}): WorkCreateRequest => ({
  idempotencyKey: 'create-work-0001',
  title: 'Build a Work record',
  goal: 'Create and query an independent Work',
  ...overrides,
})

describe('WorkService', () => {
  it('creates a standalone Work and reads it back from the repository', async () => {
    const { service } = setup()
    const created = await service.create(input())
    expect(created.replayed).toBe(false)
    expect(created.work).toMatchObject({
      title: 'Build a Work record',
      status: 'draft',
      priority: 'normal',
      projectLinks: [],
      revision: 1,
      origin: { kind: 'manual', entry: 'global' },
    })
    expect('creationKeyHash' in created.work).toBe(false)
    expect(await service.get(created.work.workId)).toEqual(created.work)
    expect(await service.list()).toEqual([created.work])
  })

  it('replays the same idempotency key after service reconstruction', async () => {
    const { records, service } = setup()
    const first = await service.create(input())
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
    }
    const restarted = new WorkService(repository)
    const replay = await restarted.create(input())
    expect(replay.replayed).toBe(true)
    expect(replay.work.workId).toBe(first.work.workId)
    expect(records.size).toBe(1)
  })

  it('rejects reuse of an idempotency key with a different payload', async () => {
    const { service } = setup()
    await service.create(input())
    await expect(service.create(input({ title: 'A different Work' }))).rejects.toMatchObject({
      code: 'WORK_IDEMPOTENCY_CONFLICT',
    })
  })

  it('updates metadata only when expectedRevision matches and increments the revision', async () => {
    const { service } = setup()
    const created = await service.create(input())
    const updated = await service.update({
      workId: created.work.workId,
      expectedRevision: 1,
      title: 'Updated title',
      labels: ['backend', 'direction-c'],
    })
    expect(updated).toMatchObject({ title: 'Updated title', revision: 2, labels: ['backend', 'direction-c'] })
    await expect(service.update({
      workId: created.work.workId,
      expectedRevision: 1,
      title: 'Stale write',
    })).rejects.toBeInstanceOf(WorkServiceError)
    expect((await service.get(created.work.workId))?.title).toBe('Updated title')
  })

  it('serializes concurrent writes so only one write with a revision can win', async () => {
    const { service } = setup()
    const created = await service.create(input())
    const request = { workId: created.work.workId, expectedRevision: 1, title: 'winner' }
    const results = await Promise.allSettled([service.update(request), service.update({ ...request, title: 'stale' })])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1)
    expect((await service.get(created.work.workId))?.revision).toBe(2)
  })
})
