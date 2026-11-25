interface Snapshot { scope: string; fingerprint: string; expiresAt: number; value: unknown }
interface Pending { scope: string; fingerprint: string; controller: AbortController; promise: Promise<unknown>; subscribers: Set<symbol>; settled: boolean }
export interface CacheOptions<T> {
  refresh?: boolean
  cacheable?: (value: T) => boolean
  /** 覆盖默认 TTL；`Infinity` 表示 fingerprint 不变就一直复用，只有显式 invalidate/refresh 才失效。 */
  ttlMs?: number
}

/** Subscribers share work, but own their cancellation and receive isolated values. */
export class QueryCache {
  private readonly snapshots = new Map<string, Snapshot>()
  private readonly pending = new Map<string, Pending>()
  private readonly loads = new Set<Pending>()
  private stopping = false
  constructor(private readonly ttlMs = 15_000, private readonly now: () => number = Date.now) {}

  async read<T>(key: string, scope: string, fingerprint: string, load: (signal: AbortSignal) => Promise<T>, signal: AbortSignal, options: CacheOptions<T> = {}): Promise<{ value: T; cacheHit: boolean }> {
    if (this.stopping) throw new Error('Workbench is stopping')
    signal.throwIfAborted()
    if (options.refresh) { this.snapshots.delete(key); this.pending.delete(key) }
    const ttlMs = options.ttlMs ?? this.ttlMs
    const snapshot = this.snapshots.get(key)
    if (snapshot && snapshot.fingerprint === fingerprint && snapshot.expiresAt > this.now()) {
      return { value: structuredClone(snapshot.value) as T, cacheHit: true }
    }
    let entry = this.pending.get(key)
    const cacheHit = !!entry && entry.fingerprint === fingerprint && !entry.controller.signal.aborted
    if (!cacheHit) {
      const controller = new AbortController()
      const created: Pending = { scope, fingerprint, controller, subscribers: new Set(), settled: false, promise: Promise.resolve() }
      entry = created
      this.pending.set(key, created)
      this.loads.add(created)
      created.promise = Promise.resolve().then(() => { controller.signal.throwIfAborted(); return load(controller.signal) }).then(value => {
        if (!this.stopping && !controller.signal.aborted && this.pending.get(key) === created && (options.cacheable?.(value) ?? true)) {
          this.snapshots.set(key, { scope, fingerprint, expiresAt: this.now() + ttlMs, value: structuredClone(value) })
          while (this.snapshots.size > 128) this.snapshots.delete(this.snapshots.keys().next().value!)
        }
        return value
      }).finally(() => {
        created.settled = true
        if (this.pending.get(key) === created) this.pending.delete(key)
        this.loads.delete(created)
      })
      // A cancelled last subscriber can leave cleanup in progress with nobody awaiting it.
      void created.promise.catch(() => {})
    }
    const active = entry!
    const subscriber = Symbol()
    active.subscribers.add(subscriber)
    return new Promise<{ value: T; cacheHit: boolean }>((resolve, reject) => {
      let finished = false
      const detach = () => {
        signal.removeEventListener('abort', abort)
        active.subscribers.delete(subscriber)
        if (!active.settled && active.subscribers.size === 0) {
          if (this.pending.get(key) === active) this.pending.delete(key)
          active.controller.abort(new Error('All query subscribers cancelled'))
        }
      }
      const abort = () => {
        if (finished) return
        finished = true
        detach()
        reject(signal.reason ?? new Error('Query cancelled'))
      }
      signal.addEventListener('abort', abort, { once: true })
      if (signal.aborted) { abort(); return }
      void active.promise.then(value => {
        if (finished) return
        finished = true; detach(); resolve({ value: structuredClone(value) as T, cacheHit })
      }, error => {
        if (finished) return
        finished = true; detach(); reject(error)
      })
    })
  }

  invalidate(scope?: string): void {
    for (const [key, entry] of this.snapshots) if (!scope || entry.scope === scope) this.snapshots.delete(key)
    // Existing readers may finish; detached work cannot publish an obsolete snapshot.
    for (const [key, entry] of this.pending) if (!scope || entry.scope === scope) this.pending.delete(key)
  }

  close(): void {
    this.stopping = true
    this.invalidate()
    for (const entry of this.loads) entry.controller.abort(new Error('Workbench is stopping'))
  }
}
