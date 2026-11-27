import type { EffectRecord } from './schema.ts'
import type { Store } from './store.ts'

export type EffectHandler = (payload: unknown) => Promise<void>

const MAX_ATTEMPTS = 6
const BACKOFF_MS = [2000, 5000, 15000, 30000, 60000]

/**
 * Durable side-effect queue. Work that must survive a host restart (message
 * delivery, launch, relay) is enqueued next to the write that decided it and
 * retried with backoff until it succeeds or is marked failed.
 */
export class EffectQueue {
  private readonly handlers = new Map<string, EffectHandler>()
  private timer?: ReturnType<typeof setInterval>
  private draining = false

  constructor(private readonly store: Store) {}

  register(kind: string, handler: EffectHandler): void { this.handlers.set(kind, handler) }

  start(intervalMs = 2000): void {
    if (this.timer) return
    this.timer = setInterval(() => { void this.drain() }, intervalMs)
    this.timer.unref?.()
  }

  stop(): void {
    if (this.timer) { clearInterval(this.timer); this.timer = undefined }
  }

  async enqueue(kind: string, key: string, payload: unknown): Promise<EffectRecord> {
    const now = new Date().toISOString()
    const existing = this.store.effects()
      .find(item => item.kind === kind && item.key === key && item.status !== 'done')
    if (existing) {
      return this.store.updateEffect(existing.effectId, current => ({
        ...current,
        payload: JSON.stringify(payload),
        status: 'pending',
        dueAt: now,
        updatedAt: now,
      }))
    }
    const effectId = `eff-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
    const record: EffectRecord = {
      effectId, kind, key, payload: JSON.stringify(payload),
      status: 'pending', attempts: 0, dueAt: now, createdAt: now, updatedAt: now,
    }
    await this.store.putEffect(record)
    return record
  }

  /**
   * Requeue effects left in "running" by the previous Host process.
   * Delivery is at-least-once: handlers must keep their downstream idempotency key.
   * Call once during startup, after handlers are registered and before timers/drain.
   */
  async recoverInterrupted(): Promise<number> {
    const now = new Date().toISOString()
    let recovered = 0
    for (const effect of this.store.effects().filter(item => item.status === 'running')) {
      let didRecover = false
      await this.store.updateEffect(effect.effectId, current => {
        if (current.status !== 'running') return current
        didRecover = true
        return {
          ...current,
          status: 'pending',
          dueAt: now,
          lastError: current.lastError ?? 'Host restarted while this effect was running; requeued with its original idempotency key',
          updatedAt: now,
        }
      })
      if (didRecover) recovered += 1
    }
    return recovered
  }

  async drain(): Promise<void> {
    if (this.draining) return
    this.draining = true
    try {
      const now = Date.now()
      const due = this.store.effects()
        .filter(item => item.status === 'pending' && Date.parse(item.dueAt) <= now)
        .sort((a, b) => a.dueAt.localeCompare(b.dueAt))
      for (const effect of due) await this.run(effect)
    } finally {
      this.draining = false
    }
  }

  pending(): number {
    return this.store.effects().filter(item => item.status === 'pending' || item.status === 'running').length
  }

  failed(): number { return this.store.effects().filter(item => item.status === 'failed').length }

  private async run(effect: EffectRecord): Promise<void> {
    const handler = this.handlers.get(effect.kind)
    if (!handler) {
      await this.store.updateEffect(effect.effectId, current => ({
        ...current, status: 'failed', lastError: `没有注册处理器：${effect.kind}`, updatedAt: new Date().toISOString(),
      }))
      return
    }
    await this.store.updateEffect(effect.effectId, current => ({ ...current, status: 'running', updatedAt: new Date().toISOString() }))
    try {
      await handler(JSON.parse(effect.payload) as unknown)
      await this.store.updateEffect(effect.effectId, current => ({
        ...current, status: 'done', lastError: undefined, updatedAt: new Date().toISOString(),
      }))
    } catch (error) {
      const attempts = effect.attempts + 1
      const delay = BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)]
      const now = new Date()
      await this.store.updateEffect(effect.effectId, current => ({
        ...current,
        status: attempts >= MAX_ATTEMPTS ? 'failed' : 'pending',
        attempts,
        dueAt: new Date(now.getTime() + delay).toISOString(),
        lastError: error instanceof Error ? error.message : String(error),
        updatedAt: now.toISOString(),
      }))
    }
  }
}
