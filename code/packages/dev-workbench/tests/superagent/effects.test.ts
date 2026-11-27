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
  it('requeues interrupted running effects on Host startup and preserves retry identity', async () => {
    const { store, rows } = memoryStore()
    const queue = new EffectQueue(store)
    const payload = { sessionId: 'session-1', text: 'deliver once by message ID', meta: { id: 'stable-message-001' } }
    const interrupted: EffectRecord = {
      effectId: 'effect-interrupted-1',
      kind: 'deliver',
      key: 'session-1:stable-message-001',
      payload: JSON.stringify(payload),
      status: 'running',
      attempts: 3,
      dueAt: '2026-11-27T00:00:00.000Z',
      lastError: 'previous transient failure',
      createdAt: '2026-11-26T23:00:00.000Z',
      updatedAt: '2026-11-27T00:00:00.000Z',
    }
    await store.putEffect(interrupted)

    expect(await queue.recoverInterrupted()).toBe(1)
    expect(rows.get(interrupted.effectId)).toMatchObject({
      status: 'pending',
      attempts: 3,
      payload: JSON.stringify(payload),
      key: 'session-1:stable-message-001',
      lastError: 'previous transient failure',
    })
    expect(Date.parse(rows.get(interrupted.effectId)!.dueAt)).toBeLessThanOrEqual(Date.now())

    const handler = vi.fn(async () => undefined)
    queue.register('deliver', handler)
    await queue.drain()
    expect(handler).toHaveBeenCalledWith(payload)
    expect(rows.get(interrupted.effectId)?.status).toBe('done')
  })

  it('does not change pending or completed effects during startup recovery', async () => {
    const { store, rows } = memoryStore()
    const pending: EffectRecord = {
      effectId: 'effect-pending-1', kind: 'deliver', key: 'pending', payload: '{"text":"pending"}',
      status: 'pending', attempts: 1, dueAt: '2026-11-27T00:00:00.000Z',
      createdAt: '2026-11-26T23:00:00.000Z', updatedAt: '2026-11-27T00:00:00.000Z',
    }
    const done: EffectRecord = {
      effectId: 'effect-done-1', kind: 'deliver', key: 'done', payload: '{"text":"done"}',
      status: 'done', attempts: 2, dueAt: '2026-11-26T23:00:00.000Z',
      createdAt: '2026-11-26T22:00:00.000Z', updatedAt: '2026-11-26T23:00:00.000Z',
    }
    await store.putEffect(pending)
    await store.putEffect(done)

    expect(await new EffectQueue(store).recoverInterrupted()).toBe(0)
    expect(rows.get(pending.effectId)).toEqual(pending)
    expect(rows.get(done.effectId)).toEqual(done)
  })

  it('does not let an in-flight handler complete a newer payload for the same key', async () => {
    const { store, rows } = memoryStore()
    const queue = new EffectQueue(store)
    let signalStarted!: () => void
    let releaseFirst!: () => void
    const started = new Promise<void>(resolve => { signalStarted = resolve })
    const released = new Promise<void>(resolve => { releaseFirst = resolve })
    const seen: unknown[] = []
    queue.register('deliver', async payload => {
      seen.push(payload)
      if ((payload as { version: number }).version === 1) {
        signalStarted()
        await released
      }
    })

    await queue.enqueue('deliver', 'ticket:running', { version: 1 })
    const firstDrain = queue.drain()
    await started
    const second = await queue.enqueue('deliver', 'ticket:running', { version: 2 })
    expect(second.status).toBe('pending')
    expect(second.payloadRevision).toBe(2)
    releaseFirst()
    await firstDrain

    const waiting = [...rows.values()][0]
    expect(waiting.status).toBe('pending')
    expect(JSON.parse(waiting.payload)).toEqual({ version: 2 })
    expect(waiting.payloadRevision).toBe(2)

    await queue.drain()
    expect(seen).toEqual([{ version: 1 }, { version: 2 }])
    expect([...rows.values()][0].status).toBe('done')
  })

  it('does not apply an old handler backoff to a newer payload', async () => {
    const { store, rows } = memoryStore()
    const queue = new EffectQueue(store)
    let signalStarted!: () => void
    let rejectFirst!: () => void
    const started = new Promise<void>(resolve => { signalStarted = resolve })
    const released = new Promise<void>((_resolve, reject) => { rejectFirst = () => reject(new Error('old payload failed')) })
    const seen: unknown[] = []
    queue.register('deliver', async payload => {
      seen.push(payload)
      if ((payload as { version: number }).version === 1) {
        signalStarted()
        await released
      }
    })

    await queue.enqueue('deliver', 'ticket:retry-race', { version: 1 })
    const firstDrain = queue.drain()
    await started
    await queue.enqueue('deliver', 'ticket:retry-race', { version: 2 })
    rejectFirst()
    await firstDrain

    const waiting = [...rows.values()][0]
    expect(waiting.status).toBe('pending')
    expect(waiting.attempts).toBe(0)
    expect(JSON.parse(waiting.payload)).toEqual({ version: 2 })
    expect(Date.parse(waiting.dueAt)).toBeLessThanOrEqual(Date.now())

    await queue.drain()
    expect(seen).toEqual([{ version: 1 }, { version: 2 }])
    expect([...rows.values()][0].status).toBe('done')
  })

})
