import { describe, expect, it, vi } from 'vitest'
import { EffectQueue } from '../../src/superagent/host/effects.ts'
import type { EffectRecord } from '../../src/superagent/host/schema.ts'
import type { Store } from '../../src/superagent/host/store.ts'

/** 内存版 effects 表：只实现 EffectQueue 用到的方法，避免拉起整个 domain。 */
function memoryStore(): { store: Store; rows: Map<string, EffectRecord> } {
  const rows = new Map<string, EffectRecord>()
  const store = {
    effects: () => [...rows.values()],
    effect: (id: string) => rows.get(id),
    putEffect: async (record: EffectRecord) => { rows.set(record.effectId, { ...record }) },
    updateEffect: async (id: string, update: (current: EffectRecord) => EffectRecord) => {
      const current = rows.get(id)
      if (!current) throw new Error(`missing effect ${id}`)
      const next = update(current)
      rows.set(id, next)
      return next
    },
  }
  return { store: store as unknown as Store, rows }
}

describe('effect queue', () => {
  it('replaces the payload of the same pending kind and key instead of duplicating', async () => {
    const { store, rows } = memoryStore()
    const queue = new EffectQueue(store)
    await queue.enqueue('deliver', 'ticket:1', { text: 'first' })
    await queue.enqueue('deliver', 'ticket:1', { text: 'second' })
    expect(rows.size).toBe(1)
    expect(JSON.parse([...rows.values()][0].payload)).toEqual({ text: 'second' })
    expect([...rows.values()][0].status).toBe('pending')
  })

  it('runs the handler and marks the effect done', async () => {
    const { store, rows } = memoryStore()
    const queue = new EffectQueue(store)
    const handler = vi.fn(async () => undefined)
    queue.register('deliver', handler)
    await queue.enqueue('deliver', 'ticket:1', { text: 'hello' })
    await queue.drain()
    expect(handler).toHaveBeenCalledWith({ text: 'hello' })
    expect([...rows.values()][0].status).toBe('done')
  })

  it('keeps the effect pending with a backoff when the handler fails', async () => {
    const { store, rows } = memoryStore()
    const queue = new EffectQueue(store)
    queue.register('deliver', async () => { throw new Error('session missing') })
    await queue.enqueue('deliver', 'ticket:1', { text: 'hello' })
    const before = Date.now()
    await queue.drain()
    const effect = [...rows.values()][0]
    expect(effect.status).toBe('pending')
    expect(effect.attempts).toBe(1)
    expect(effect.lastError).toBe('session missing')
    expect(Date.parse(effect.dueAt)).toBeGreaterThanOrEqual(before + 2000)
    expect(queue.pending()).toBe(1)
  })

  it('fails an effect that has no registered handler', async () => {
    const { store, rows } = memoryStore()
    const queue = new EffectQueue(store)
    await queue.enqueue('relay', 'ticket:1', { text: 'hello' })
    await queue.drain()
    expect([...rows.values()][0].status).toBe('failed')
    expect(queue.failed()).toBe(1)
  })
})
