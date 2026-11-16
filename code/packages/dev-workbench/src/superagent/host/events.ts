import type { SuperagentChange } from '../shared/api.ts'
import type {} from '../shared/events.ts'

/**
 * Coalesces ledger writes into one change notification per project/ticket.
 *
 * DSH forwards only its fixed allowlist (`API_REMOTE_FORWARDED_EVENTS`) over the single
 * forwarded Remote event source, and a plugin cannot register a second one, so the board
 * never receives these notifications and polls instead. The bus stays because the ledger
 * writers already emit through it and it keeps the debounce in one place.
 */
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
