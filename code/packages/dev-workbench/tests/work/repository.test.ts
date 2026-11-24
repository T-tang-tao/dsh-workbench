import { describe, expect, it } from 'vitest'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import { WorkRepository } from '../../src/work/repository.ts'
import { workDomain } from '../../src/work/model.ts'
import type { WorkRecord } from '../../src/work/model.ts'

function setup() {
  const records = new Map<string, WorkRecord>()
  const table = {
    get: (key: string) => records.get(key),
    entries: () => records.entries(),
    put: async (key: string, value: WorkRecord) => { records.set(key, structuredClone(value)) },
    update: async (key: string, updater: (current: WorkRecord) => WorkRecord) => {
      const current = records.get(key)
      if (!current) throw new Error('missing row')
      const next = updater(structuredClone(current))
      records.set(key, structuredClone(next))
      return next
    },
    delete: async (key: string) => records.delete(key),
  }
  const domain = { table: () => table } as unknown as Domain<typeof workDomain>
  return { records, repository: new WorkRepository(domain) }
}

const record = (workId: string, creationKeyHash: string): WorkRecord => ({
  workId,
  title: 'Title',
  goal: 'Goal',
  description: '',
  status: 'draft',
  priority: 'normal',
  origin: { kind: 'manual', entry: 'global' },
  projectLinks: [],
  createdBy: 'user',
  createdAt: '2026-11-18T00:00:00.000Z',
  updatedAt: '2026-11-18T00:00:00.000Z',
  revision: 1,
  labels: [],
  creationKeyHash,
  creationPayloadHash: 'a'.repeat(64),
  plans: [],
  steps: [],
  planDecisions: [],
  runs: [],
  artifacts: [],
  statusHistory: [],
})

describe('WorkRepository', () => {
  it('persists and reads the same Work record without involving the Ticket domain', async () => {
    const { repository } = setup()
    const value = record('b9e6f652-52be-4cec-9f9d-b8c14801d2a4', 'b'.repeat(64))
    await repository.put(value)
    expect(repository.get(value.workId)).toEqual(value)
    expect(repository.all()).toEqual([value])
    expect(repository.findByCreationKeyHash('b'.repeat(64))).toEqual(value)
  })

  it('delegates atomic row updates to KvTable.update', async () => {
    const { repository } = setup()
    const value = record('b9e6f652-52be-4cec-9f9d-b8c14801d2a4', 'b'.repeat(64))
    await repository.put(value)
    const updated = await repository.update(value.workId, current => ({ ...current, revision: 2 }))
    expect(updated.revision).toBe(2)
    expect(repository.get(value.workId)?.revision).toBe(2)
  })

  it('deletes the whole Work row through KvTable.delete', async () => {
    const { repository } = setup()
    const value = record('b9e6f652-52be-4cec-9f9d-b8c14801d2a4', 'b'.repeat(64))
    await repository.put(value)
    expect(await repository.delete(value.workId)).toBe(true)
    expect(repository.get(value.workId)).toBeUndefined()
    expect(await repository.delete(value.workId)).toBe(false)
  })
})
