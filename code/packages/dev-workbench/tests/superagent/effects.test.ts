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

  it('keeps a payload enqueued while the same key is running and runs it after the current round', async () => {
    const { store, rows } = memoryStore()
    const queue = new EffectQueue(store)
    const seen: unknown[] = []
    let release: () => void = () => undefined
    const gate = new Promise<void>(resolve => { release = resolve })
    queue.register('deliver', async payload => {
      seen.push(payload)
      if (seen.length === 1) await gate
    })
    await queue.enqueue('deliver', 'ticket:1', { text: 'first' })
    const first = queue.drain()
    await vi.waitFor(() => expect(seen).toHaveLength(1))
    const duringRunning = await queue.enqueue('deliver', 'ticket:1', { text: 'second' })
    expect(duringRunning.status).toBe('running')
    expect(duringRunning.rerunRequested).toBe(true)

    release()
    await first
    const afterFirst = [...rows.values()][0]
    expect(afterFirst.status).toBe('pending')
    expect(afterFirst.attempts).toBe(0)
    expect(JSON.parse(afterFirst.payload)).toEqual({ text: 'second' })

    await queue.drain()
    expect(seen).toEqual([{ text: 'first' }, { text: 'second' }])
    expect([...rows.values()][0].status).toBe('done')
  })

  it('does not let a failed round drop the payload enqueued while it was running', async () => {
    const { store, rows } = memoryStore()
    const queue = new EffectQueue(store)
    let release: () => void = () => undefined
    const gate = new Promise<void>(resolve => { release = resolve })
    let calls = 0
    queue.register('deliver', async () => {
      calls += 1
      if (calls === 1) { await gate; throw new Error('old round failed') }
    })
    await queue.enqueue('deliver', 'ticket:1', { text: 'first' })
    const first = queue.drain()
    await vi.waitFor(() => expect(calls).toBe(1))
    await queue.enqueue('deliver', 'ticket:1', { text: 'second' })
    release()
    await first

    const failedRound = [...rows.values()][0]
    expect(failedRound.status).toBe('pending')
    expect(failedRound.attempts).toBe(1)
    expect(JSON.parse(failedRound.payload)).toEqual({ text: 'second' })

    // 退避到期后新 payload 仍会被执行，不会被旧轮的失败吞掉。
    await queue.drain()
    expect(calls).toBe(1)
    await store.updateEffect(failedRound.effectId, current => ({ ...current, dueAt: new Date(Date.now() - 1000).toISOString() }))
    await queue.drain()
    expect(calls).toBe(2)
    expect([...rows.values()][0].status).toBe('done')
  })

  it('recovers an effect left running by a previous host process', async () => {
    const { store, rows } = memoryStore()
    rows.set('eff-restart', {
      effectId: 'eff-restart', kind: 'deliver', key: 'ticket:1', payload: JSON.stringify({ text: 'survived' }),
      status: 'running', attempts: 2, dueAt: '2026-01-01T00:00:00.000Z',
      lastError: 'previous failure', leaseUntil: '2026-01-01T00:05:00.000Z',
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    })
    const queue = new EffectQueue(store)
    const handled: unknown[] = []
    queue.register('deliver', async payload => { handled.push(payload) })

    expect(await queue.recover()).toBe(1)
    const recovered = rows.get('eff-restart')!
    expect(recovered.status).toBe('pending')
    expect(recovered.attempts).toBe(2)
    expect(recovered.lastError).toBe('previous failure')
    expect(JSON.parse(recovered.payload)).toEqual({ text: 'survived' })

    await queue.drain()
    expect(handled).toEqual([{ text: 'survived' }])
    expect(rows.get('eff-restart')!.status).toBe('done')
  })

  it('reclaims a running effect whose lease expired without touching a live lease', async () => {
    const { store, rows } = memoryStore()
    const base = {
      kind: 'deliver', payload: JSON.stringify({ text: 'x' }), status: 'running' as const, attempts: 1,
      dueAt: '2026-01-01T00:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    }
    rows.set('eff-expired', { ...base, effectId: 'eff-expired', key: 'k-expired', leaseUntil: new Date(Date.now() - 60_000).toISOString() })
    rows.set('eff-live', { ...base, effectId: 'eff-live', key: 'k-live', leaseUntil: new Date(Date.now() + 60_000).toISOString() })
    const queue = new EffectQueue(store)
    queue.register('deliver', async () => undefined)

    await queue.drain()
    expect(rows.get('eff-expired')!.status).toBe('done')
    expect(rows.get('eff-live')!.status).toBe('running')
  })
  it('does not run a stale snapshot when the payload changed after drain started', async () => {
    const { store, rows } = memoryStore()
    const queue = new EffectQueue(store)
    const seen: { key: string; text: string }[] = []
    let release: () => void = () => undefined
    const gate = new Promise<void>(resolve => { release = resolve })
    queue.register('deliver', async payload => {
      const body = payload as { key: string; text: string }
      seen.push(body)
      if (body.key === 'a') await gate
    })
    await queue.enqueue('deliver', 'k-a', { key: 'a', text: 'first' })
    await queue.enqueue('deliver', 'k-b', { key: 'b', text: 'stale' })

    const drained = queue.drain()
    await vi.waitFor(() => expect(seen).toHaveLength(1))
    // B 还没开始执行，同 Key 写入新 payload：drain 手里的 B 快照已经过期。
    const updated = await queue.enqueue('deliver', 'k-b', { key: 'b', text: 'fresh' })
    expect(updated.status).toBe('pending')
    expect(updated.payloadVersion).toBe(2)

    release()
    await drained

    // 执行的是新投递，而不是快照里的旧 payload。
    expect(seen).toEqual([{ key: 'a', text: 'first' }, { key: 'b', text: 'fresh' }])
    const row = [...rows.values()].find(item => item.key === 'k-b')!
    expect(JSON.parse(row.payload)).toEqual({ key: 'b', text: 'fresh' })
    expect(row.status).toBe('done')
  })

  it('lets only one of two concurrent queues claim the same effect', async () => {
    const { store, rows } = memoryStore()
    const first = new EffectQueue(store)
    const second = new EffectQueue(store)
    let calls = 0
    let release: () => void = () => undefined
    const gate = new Promise<void>(resolve => { release = resolve })
    const handler = async () => { calls += 1; await gate }
    first.register('deliver', handler)
    second.register('deliver', handler)
    await first.enqueue('deliver', 'k-shared', { text: 'once' })

    const draining = first.drain()
    await vi.waitFor(() => expect(calls).toBe(1))
    // 第二个进程在同一个租约窗口内 drain：领取被拒，不得并发重跑同一 payload。
    await second.drain()
    expect(calls).toBe(1)
    release()
    await draining
    expect(rows.values().next().value!.status).toBe('done')
  })

  it('ignores a completion committed by a claim that was taken over', async () => {
    const { store, rows } = memoryStore()
    const first = new EffectQueue(store)
    const second = new EffectQueue(store)
    const seen: string[] = []
    let release: () => void = () => undefined
    const gate = new Promise<void>(resolve => { release = resolve })
    first.register('deliver', async () => { seen.push('first'); await gate })
    second.register('deliver', async () => { seen.push('second') })
    await first.enqueue('deliver', 'k-takeover', { text: 'value' })

    const draining = first.drain()
    await vi.waitFor(() => expect(seen).toHaveLength(1))
    const claimed = [...rows.values()][0]
    expect(claimed.status).toBe('running')
    expect(claimed.claimToken).toBeTruthy()

    // 租约过期后被另一个进程接管并完成。
    await store.updateEffect(claimed.effectId, current => ({
      ...current, status: 'pending', dueAt: new Date(Date.now() - 1000).toISOString(),
      leaseUntil: undefined, claimToken: undefined,
    }))
    await second.drain()
    expect(seen).toEqual(['first', 'second'])
    expect([...rows.values()][0].status).toBe('done')

    // 旧执行者此刻完成：代次不匹配，不能把记录重新标成 done/覆盖新状态。
    release()
    await draining
    const settled = [...rows.values()][0]
    expect(settled.status).toBe('done')
    expect(settled.claimToken).toBeUndefined()
  })

  it('does not pin an effect in this process when the claim write failed after commit', async () => {
    const { store, rows } = memoryStore()
    const failing = {
      ...store,
      updateEffect: async (id: string, update: (current: EffectRecord) => EffectRecord) => {
        const current = (store as unknown as { effect: (id: string) => EffectRecord }).effect(id)
        const next = update(current)
        // 模拟「已经提交但返回失败」：先落盘，再抛错。
        await (store as unknown as { putEffect: (record: EffectRecord) => Promise<void> }).putEffect(next)
        throw new Error('write failed after commit')
      },
    } as unknown as Store
    const queue = new EffectQueue(failing)
    let calls = 0
    queue.register('deliver', async () => { calls += 1 })
    await queue.enqueue('deliver', 'k-after-commit', { text: 'value' })

    await queue.drain().catch(() => undefined)
    // 领取写入失败：记录留在 running，但本进程没有把它登记为 active，
    // 租约过期后仍能被回收，不会被永久卡住。
    expect(calls).toBe(0)
    const stuck = [...rows.values()][0]
    expect(stuck.status).toBe('running')

    const healthy = new EffectQueue(store)
    healthy.register('deliver', async () => { calls += 1 })
    await store.updateEffect(stuck.effectId, current => ({ ...current, leaseUntil: new Date(Date.now() - 1000).toISOString() }))
    await healthy.drain()
    expect(calls).toBe(1)
    expect([...rows.values()][0].status).toBe('done')
  })
})
