/**
 * 创建工作的请求身份。
 *
 * 服务端可能已经落库但响应在网络上丢失，此时用户看到「创建失败」再点一次，
 * 如果换新的幂等键就会产生第二条 Work。规则：
 * - 同一次创建意图（payload 未变）的失败重试复用同一个键；
 * - 用户修改标题 / 目标 / 说明 / 优先级后视为新意图，换新键；
 * - 创建成功或用户主动放弃后才清理，避免下一次新建复用上一次的键。
 */
export interface WorkCreatePayload {
  title: string
  goal: string
  description?: string
  priority: string
}

function defaultKey(): string {
  const random = globalThis.crypto?.randomUUID?.()
  return `work-center:${random || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`
}

/** 规范化 payload：首尾空白不影响语义，不应触发新幂等键。 */
export function workCreateSignature(payload: WorkCreatePayload): string {
  return JSON.stringify([
    payload.title.trim(),
    payload.goal.trim(),
    (payload.description ?? '').trim(),
    payload.priority,
  ])
}

function sessionIntentStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | undefined {
  try { return globalThis.sessionStorage } catch { return undefined }
}

export class WorkCreateIntent {
  private signature = ''
  private currentKey = ''
  private reloadScope = ''

  constructor(private readonly generate: () => string = defaultKey) {}

  /** 取得本次意图的幂等键；payload 变化时自动换新键。 */
  keyFor(payload: WorkCreatePayload): string {
    const next = workCreateSignature(payload)
    if (!this.currentKey || next !== this.signature) {
      this.signature = next
      this.currentKey = this.generate()
    }
    return this.currentKey
  }

  /**
   * Preserve an unconfirmed request identity through a page reload in the same
   * browser session. Storage contains only the SHA-256 of scope + normalized
   * payload and the random Host idempotency key, never the goal or description.
   * The Host remains the authority for exact payload equality and permissions.
   */
  async prepareReloadable(payload: WorkCreatePayload, scope: string,
    storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | undefined = sessionIntentStorage(),
  ): Promise<{ key: string; confirm: () => void }> {
    if (scope !== this.reloadScope) {
      this.clear()
      this.reloadScope = scope
    }
    let key = this.keyFor(payload)
    let storageKey = ''
    try {
      if (scope && storage && globalThis.crypto?.subtle) {
        const bytes = new TextEncoder().encode(JSON.stringify([scope, workCreateSignature(payload)]))
        const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
        const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
        storageKey = 'dsh.workbench.pending-create.v1:' + fingerprint
        const saved = storage.getItem(storageKey)
        if (saved && saved.length >= 8 && saved.length <= 200 && saved.trim() === saved) {
          key = saved
          this.currentKey = saved
        } else {
          storage.setItem(storageKey, key)
        }
      }
    } catch { /* optional browser storage: current mounted intent still retries safely */ }
    return { key, confirm: () => {
      try {
        if (storageKey && storage?.getItem(storageKey) === key) storage.removeItem(storageKey)
      } catch { /* session storage may no longer be available */ }
      if (this.currentKey === key) this.clear()
    } }
  }

  get key(): string { return this.currentKey }

  /** 创建成功或放弃后调用；下一次创建一定使用新键。 */
  clear(): void {
    this.signature = ''
    this.currentKey = ''
  }
}
