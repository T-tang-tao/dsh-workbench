import type { EffectRecord } from './schema.ts'
import type { Store } from './store.ts'

export type EffectHandler = (payload: unknown) => Promise<void>

const MAX_ATTEMPTS = 6
const BACKOFF_MS = [2000, 5000, 15000, 30000, 60000]
/** 执行租约：超过该时长仍未完成，说明执行它的进程已经不在了，可以安全回收（下游按幂等键去重）。 */
const LEASE_MS = 5 * 60_000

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
      // 执行中的记录不能直接改成 pending：旧 handler 手里是旧快照，它成功后会按 effectId
      // 把记录标成 done，新 payload 就永远不会执行。这里只登记重跑意图，完成权归当前 handler。
      if (existing.status === 'running') {
        return this.store.updateEffect(existing.effectId, current => ({
          ...current,
          payload: JSON.stringify(payload),
          rerunRequested: true,
          updatedAt: now,
        }))
      }
      return this.store.updateEffect(existing.effectId, current => ({
        ...current,
        payload: JSON.stringify(payload),
        status: 'pending',
        rerunRequested: false,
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
    const leaseUntil = new Date(Date.now() + LEASE_MS).toISOString()
    await this.store.updateEffect(effect.effectId, current => ({
      ...current, status: 'running', leaseUntil, updatedAt: new Date().toISOString(),
    }))
    try {
      await handler(JSON.parse(effect.payload) as unknown)
      const finishedAt = new Date().toISOString()
      await this.store.updateEffect(effect.effectId, current => {
        // 执行期间入队的新 payload 必须保留：本轮只完成自己处理过的那一版。
        const rerun = current.rerunRequested === true
        return {
          ...current,
          status: rerun ? 'pending' : 'done',
          rerunRequested: false,
          attempts: rerun ? 0 : current.attempts,
          dueAt: rerun ? finishedAt : current.dueAt,
          leaseUntil: undefined,
          lastError: undefined,
          updatedAt: finishedAt,
        }
      })
    } catch (error) {
      const now = new Date()
      await this.store.updateEffect(effect.effectId, current => {
        // 有新 payload 排队时，失败的是旧 payload；新 payload 重新获得完整重试预算。
        const rerun = current.rerunRequested === true
        const attempts = rerun ? 1 : current.attempts + 1
        const delay = BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)]
        return {
          ...current,
          status: attempts >= MAX_ATTEMPTS ? 'failed' : 'pending',
          attempts,
          rerunRequested: false,
          dueAt: new Date(now.getTime() + delay).toISOString(),
          leaseUntil: undefined,
          lastError: error instanceof Error ? error.message : String(error),
          updatedAt: now.toISOString(),
        }
      })
    }
  }
}
