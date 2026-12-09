import type { AssignmentRecord, TicketRecord } from './schema.ts'

export const WORKER_CAPACITY_EXHAUSTED = 'WORKER_CAPACITY_EXHAUSTED'

export class WorkerSlotCapacityError extends Error {
  readonly code = WORKER_CAPACITY_EXHAUSTED

  constructor(readonly occupied: number, readonly limit: number) {
    super(`Worker 槽已满（${occupied}/${limit}）`)
    this.name = 'WorkerSlotCapacityError'
  }
}

/**
 * 槽位占用 = 仍在活动的 Assignment + 停止未确认的 Assignment。
 * stop-pending/quarantined 表示旧执行可能还在写，必须继续占位。
 */
export function countOccupiedWorkers(tickets: TicketRecord[], assignments: AssignmentRecord[]): number {
  const active = new Set(tickets
    .filter(ticket => ticket.status === 'ASSIGNED' || ticket.status === 'IN_PROGRESS' || ticket.status === 'REVIEW')
    .map(ticket => ticket.ticketId))
  let count = 0
  for (const assignment of assignments) {
    const working = (assignment.status === 'DISPATCHING' || assignment.status === 'RUNNING') && active.has(assignment.ticketId)
    const stopping = assignment.stop?.state === 'stop-pending' || assignment.stop?.state === 'quarantined'
    if (working || stopping) count += 1
  }
  return count
}

export type WorkerEntrypoint = 'start' | 'review' | 'retry' | 'drain'

export interface WorkerSlotOptions {
  limit: number
  occupied: () => number
  onReserve?: (info: { ticketId: string; entrypoint: WorkerEntrypoint; occupied: number; limit: number }) => void
}

/**
 * 所有派发入口共享的全局槽位预留。
 *
 * reserve() 的临界区覆盖「容量检查 → action 返回」，action 必须包含
 * Assignment DISPATCHING/RUNNING 落库。这样并发派发不会同时看到同一份剩余容量，
 * 也不会在槽位尚未持久化时释放互斥。drain 的单飞由调用方保证。
 */
export class WorkerSlotManager {
  private tail: Promise<void> = Promise.resolve()

  constructor(private readonly options: WorkerSlotOptions) {}

  occupied(): number {
    return this.options.occupied()
  }

  full(): boolean {
    return this.occupied() >= this.options.limit
  }

  isCapacityError(error: unknown): error is WorkerSlotCapacityError {
    return error instanceof WorkerSlotCapacityError
      || (typeof error === 'object' && error !== null && (error as { code?: string }).code === WORKER_CAPACITY_EXHAUSTED)
  }

  async reserve<T>(ticketId: string, entrypoint: WorkerEntrypoint, action: () => Promise<T>): Promise<T> {
    return this.exclusive(async () => {
      const occupied = this.occupied()
      if (occupied >= this.options.limit) throw new WorkerSlotCapacityError(occupied, this.options.limit)
      this.options.onReserve?.({ ticketId, entrypoint, occupied, limit: this.options.limit })
      return action()
    })
  }

  /** Serialize changes to an unstarted plan against the first dispatch. */
  async exclusive<T>(action: () => Promise<T>): Promise<T> {
    const previous = this.tail
    let unlock: () => void = () => undefined
    const gate = new Promise<void>(resolveGate => { unlock = resolveGate })
    const tail = previous.then(() => gate)
    this.tail = tail
    await previous
    try {
      return await action()
    } finally {
      unlock()
      if (this.tail === tail) this.tail = Promise.resolve()
    }
  }
}
