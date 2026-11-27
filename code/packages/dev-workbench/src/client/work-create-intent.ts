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

export class WorkCreateIntent {
  private signature = ''
  private currentKey = ''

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

  get key(): string { return this.currentKey }

  /** 创建成功或放弃后调用；下一次创建一定使用新键。 */
  clear(): void {
    this.signature = ''
    this.currentKey = ''
  }
}
