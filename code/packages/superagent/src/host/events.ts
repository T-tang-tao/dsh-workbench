import { homedir } from 'node:os'
import type { Context } from '@deepseek-ai/cordis'
import type { TypertRemoteEventDispatch, TypertRemoteEventSource } from '@deepseek-ai/dsh-api-gateway'
import type { SuperagentChange } from '../shared/api.ts'
import type {} from '../shared/events.ts'

/** Coalesces ledger writes into one change notification per project/ticket. */
export class ChangeBus {
  private readonly pending = new Map<string, SuperagentChange>()
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly emit: (change: SuperagentChange) => void) {}

  push(change: SuperagentChange): void {
    if (!change.projectId) return
    this.pending.set(`${change.projectId}:${change.ticketId ?? ''}`, change)
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      const changes = [...this.pending.values()]
      this.pending.clear()
      for (const item of changes) {
        try { this.emit(item) } catch { /* forwarding is best-effort */ }
      }
    }, 120)
    this.timer.unref?.()
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
    this.pending.clear()
  }
}

class EventQueue {
  private readonly items: TypertRemoteEventDispatch[] = []
  private wake: (() => void) | undefined

  push(item: TypertRemoteEventDispatch): void {
    this.items.push(item)
    this.wake?.()
    this.wake = undefined
  }

  async *drain(signal: AbortSignal): AsyncGenerator<TypertRemoteEventDispatch> {
    while (!signal.aborted) {
      if (this.items.length === 0) {
        await new Promise<void>(resolve => {
          this.wake = resolve
          signal.addEventListener('abort', () => resolve(), { once: true })
        })
      }
      while (this.items.length > 0) {
        const next = this.items.shift()
        if (next) yield next
      }
    }
  }
}

/**
 * Bridges the host change event to the native Remote Event channel. It is registered as the
 * sole forwarded-event source; when another plugin already owns that channel the caller keeps
 * polling, so this function never takes over or fails the plugin.
 */
export function remoteEventSource(ctx: Context): TypertRemoteEventSource {
  return signal => {
    const queue = new EventQueue()
    const off = ctx.on('superagent/changed', change => {
      queue.push({ event: 'superagent/changed', args: [change] })
    })
    const stream = queue.drain(signal)
    return {
      async *[Symbol.asyncIterator]() {
        try {
          yield* stream
        } finally {
          off()
        }
      },
    }
  }
}

export function hostHome(): string {
  return homedir()
}
