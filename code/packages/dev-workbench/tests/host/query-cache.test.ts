import { expect, it, vi } from 'vitest'
import { QueryCache } from '../../src/host/query-cache.ts'

const signal = () => new AbortController().signal
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

it('shares matching in-flight reads and serves successful snapshots until expiration', async () => {
  let now = 0
  const cache = new QueryCache(100, () => now)
  const pending = deferred<{ count: number }>()
  const load = vi.fn(() => pending.promise)
  const first = cache.read('project', 'project-a', 'one', load, signal())
  const second = cache.read('project', 'project-a', 'one', load, signal())
  pending.resolve({ count: 1 })
  expect(await first).toEqual({ value: { count: 1 }, cacheHit: false })
  expect(await second).toEqual({ value: { count: 1 }, cacheHit: true })
  expect(load).toHaveBeenCalledOnce()
  expect(await cache.read('project', 'project-a', 'one', load, signal())).toMatchObject({ cacheHit: true })
  now = 101
  expect(await cache.read('project', 'project-a', 'one', load, signal())).toMatchObject({ cacheHit: false })
  expect(load).toHaveBeenCalledTimes(2)
})

it('keeps a static snapshot indefinitely when the caller opts out of ttl', async () => {
  let now = 0
  const cache = new QueryCache(100, () => now)
  const load = vi.fn(async () => ({ count: 1 }))
  await cache.read('assets', 'project-a', 'one', load, signal(), { ttlMs: Number.POSITIVE_INFINITY })
  now = 10_000
  expect(await cache.read('assets', 'project-a', 'one', load, signal(), { ttlMs: Number.POSITIVE_INFINITY })).toMatchObject({ cacheHit: true })
  expect(load).toHaveBeenCalledOnce()
  expect(await cache.read('assets', 'project-a', 'two', load, signal(), { ttlMs: Number.POSITIVE_INFINITY })).toMatchObject({ cacheHit: false })
  expect(load).toHaveBeenCalledTimes(2)
  cache.invalidate('project-a')
  expect(await cache.read('assets', 'project-a', 'two', load, signal(), { ttlMs: Number.POSITIVE_INFINITY })).toMatchObject({ cacheHit: false })
  expect(load).toHaveBeenCalledTimes(3)
})

it('invalidates changed inputs, explicit refresh and only the requested project', async () => {
  const cache = new QueryCache(100)
  const load = vi.fn(async () => ({ count: 1 }))
  await cache.read('a', 'project-a', 'one', load, signal())
  await cache.read('b', 'project-b', 'one', load, signal())
  expect(await cache.read('a', 'project-a', 'two', load, signal())).toMatchObject({ cacheHit: false })
  cache.invalidate('project-a')
  expect(await cache.read('a', 'project-a', 'two', load, signal())).toMatchObject({ cacheHit: false })
  expect(await cache.read('b', 'project-b', 'one', load, signal())).toMatchObject({ cacheHit: true })
  expect(await cache.read('b', 'project-b', 'one', load, signal(), { refresh: true })).toMatchObject({ cacheHit: false })
  expect(load).toHaveBeenCalledTimes(5)
})

it('does not cache failures or error-bearing results', async () => {
  const cache = new QueryCache(100)
  const load = vi.fn(async () => ({ errors: ['collection failed'] }))
  const options = { cacheable: (result: { errors: string[] }) => result.errors.length === 0 }
  await cache.read('a', 'project-a', 'one', load, signal(), options)
  await cache.read('a', 'project-a', 'one', load, signal(), options)
  expect(load).toHaveBeenCalledTimes(2)
  const broken = vi.fn(async () => { throw new Error('missing dependency') })
  await expect(cache.read('b', 'project-a', 'one', broken, signal())).rejects.toThrow('missing dependency')
  await expect(cache.read('b', 'project-a', 'one', broken, signal())).rejects.toThrow('missing dependency')
  expect(broken).toHaveBeenCalledTimes(2)
})

it('cancels one subscriber without cancelling the shared subprocess', async () => {
  const cache = new QueryCache(100)
  const pending = deferred<string>()
  let shared!: AbortSignal
  const load = vi.fn((abort: AbortSignal) => { shared = abort; return pending.promise })
  const controller = new AbortController()
  const cancelled = cache.read('a', 'project-a', 'one', load, controller.signal)
  const cancelledResult = cancelled.catch(error => error)
  const retained = cache.read('a', 'project-a', 'one', load, signal())
  await vi.waitFor(() => expect(shared).toBeDefined())
  controller.abort(new Error('panel closed'))
  expect(await cancelledResult).toMatchObject({ message: 'panel closed' })
  expect(shared.aborted).toBe(false)
  pending.resolve('complete')
  expect(await retained).toEqual({ value: 'complete', cacheHit: true })
})

it('cancels abandoned shared work, and close aborts even detached refresh work', async () => {
  const cache = new QueryCache(100)
  const signals: AbortSignal[] = []
  const load = (abort: AbortSignal) => new Promise<string>((_resolve, reject) => {
    signals.push(abort)
    abort.addEventListener('abort', () => reject(abort.reason), { once: true })
  })
  const controller = new AbortController()
  const abandoned = cache.read('a', 'project-a', 'one', load, controller.signal).catch(error => error)
  await vi.waitFor(() => expect(signals).toHaveLength(1))
  controller.abort()
  await abandoned
  expect(signals[0]!.aborted).toBe(true)
  const first = cache.read('a', 'project-a', 'one', load, signal()).catch(error => error)
  await vi.waitFor(() => expect(signals).toHaveLength(2))
  cache.invalidate('project-a')
  const refreshed = cache.read('a', 'project-a', 'one', load, signal()).catch(error => error)
  await vi.waitFor(() => expect(signals).toHaveLength(3))
  cache.close()
  expect(signals.every(abort => abort.aborted)).toBe(true)
  await Promise.all([first, refreshed])
  await expect(cache.read('b', 'project-a', 'one', load, signal())).rejects.toThrow('stopping')
})

it('prevents a stale in-flight read from repopulating an invalidated snapshot', async () => {
  const cache = new QueryCache(100)
  const old = deferred<string>()
  const first = cache.read('a', 'project-a', 'one', () => old.promise, signal())
  cache.invalidate('project-a')
  const load = vi.fn(async () => 'new')
  await cache.read('a', 'project-a', 'one', load, signal())
  old.resolve('old')
  expect((await first).value).toBe('old')
  expect(await cache.read('a', 'project-a', 'one', load, signal())).toEqual({ value: 'new', cacheHit: true })
})
