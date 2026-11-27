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
  /** 本进程正在执行的 effectId：租约过期也不能回收自己还在跑的记录，否则会并发重跑同一 payload。 */
  private readonly active = new Set<string>()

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
      // 先回收租约过期的 running：没有归还记录的执行者已经不在了，否则这些记录永远不进队列。
      await this.reclaimExpired(new Date(now))
      const due = this.store.effects()
        .filter(item => item.status === 'pending' && Date.parse(item.dueAt) <= now)
        .sort((a, b) => a.dueAt.localeCompare(b.dueAt))
      for (const effect of due) await this.run(effect)
    } finally {
      this.draining = false
    }
  }

  /**
   * 宿主重启后，上一个进程遗留的 running 记录不会自己回到队列。启动 drain 之前调用一次。
   * attempts 与 lastError 是审计事实，保留不动；只重置执行状态与租约。
   * 注意「handler 已成功、done 尚未落盘」的窗口无法从本地状态区分，因此语义是至少一次；
   * 下游投递必须用稳定幂等键（例如 notificationId）抵消重复。
   */
  async recover(): Promise<number> {
    const now = new Date().toISOString()
    let recovered = 0
    for (const item of this.store.effects()) {
      if (item.status !== 'running') continue
      const next = await this.store.updateEffect(item.effectId, current => current.status !== 'running' ? current : ({
        ...current,
        status: 'pending',
        dueAt: now,
        leaseUntil: undefined,
        updatedAt: now,
      }))
      if (next.status === 'pending') recovered += 1
    }
    return recovered
  }

  /** running 记录的租约到期且未续期，说明执行者已中断；回收为可执行状态。 */
  private async reclaimExpired(now: Date): Promise<void> {
    const nowIso = now.toISOString()
    for (const item of this.store.effects()) {
      if (item.status !== 'running' || this.active.has(item.effectId)) continue
      const lease = item.leaseUntil ? Date.parse(item.leaseUntil) : Date.parse(item.updatedAt) + LEASE_MS
      if (Number.isFinite(lease) && lease > now.getTime()) continue
      await this.store.updateEffect(item.effectId, current => current.status !== 'running' ? current : ({
        ...current,
        status: 'pending',
        dueAt: nowIso,
        leaseUntil: undefined,
        updatedAt: nowIso,
      }))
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
    this.active.add(effect.effectId)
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
    } finally {
      this.active.delete(effect.effectId)
    }
  }
}
