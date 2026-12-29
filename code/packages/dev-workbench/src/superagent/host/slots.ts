import type { AssignmentRecord, IsolationRecord, SessionRecord, StopRecord, TicketRecord } from './schema.ts'
import type { WorkerSlotBlocker, WorkerSlotBlockingCode } from '../shared/api.ts'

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
export interface SlotEvidence {
  sessions?: readonly SessionRecord[]
  isolations?: readonly IsolationRecord[]
  pendingSessions?: readonly string[]
  hostEpoch?: string
}

function uncertain(stop?: StopRecord): boolean {
  return stop?.state === 'stop-pending' || stop?.state === 'quarantined'
}

/** One row per physical execution identity; old sessions never collapse into a new current assignment. */
export function collectSlotBlockers(tickets: TicketRecord[], assignments: AssignmentRecord[], evidence: SlotEvidence = {}): WorkerSlotBlocker[] {
  const byTicket = new Map(tickets.map(ticket => [ticket.ticketId,ticket]))
  const byAssignment = new Map(assignments.map(assignment => [assignment.assignmentId,assignment]))
  const bySession = new Map(evidence.sessions?.map(session => [session.sessionId,session]) ?? [])
  const rows = new Map<string, WorkerSlotBlocker>()
  const activeTicket = (id:string) => ['ASSIGNED','IN_PROGRESS','REVIEW'].includes(byTicket.get(id)?.status ?? '')
  const activeAssignment = (assignment:AssignmentRecord) => ['DISPATCHING','RUNNING'].includes(assignment.status) && activeTicket(assignment.ticketId)
  const add = (key: string, ticketId?: string, assignmentId?: string, sessionId?: string, active = false, stop?: StopRecord) => {
    const ticket = ticketId ? byTicket.get(ticketId) : undefined
    const assignment = assignmentId ? byAssignment.get(assignmentId) : undefined
    const session = sessionId ? bySession.get(sessionId) : undefined
    const matched = session && assignment && session.ticketId === ticketId && session.assignmentId === assignmentId
    const blockingCode: WorkerSlotBlockingCode = active ? 'ACTIVE' : !session ? 'MISSING_SESSION'
      : stop?.state === 'stop-pending' ? 'STOP_PENDING'
      : evidence.hostEpoch && session.hostEpoch && session.hostEpoch !== evidence.hostEpoch ? 'CROSS_EPOCH_RUNTIME_UNKNOWN' : 'RUNTIME_UNKNOWN'
    const canRetryStop = !!matched && !active && !['STARTING','RUNNING'].includes(session.status)
      && !(assignment.currentSessionId === sessionId && activeAssignment(assignment))
      && uncertain(stop)
    const previous = rows.get(key)
    if (previous && (active || previous.blockingCode !== 'ACTIVE' && !uncertain(stop))) return
    rows.set(key, { key, projectId:ticket?.projectId, ticketId, title:ticket?.title, ticketStatus:ticket?.status,
      assignmentId, sessionId, blockingCode, canRetryStop })
  }
  assignments.forEach((assignment,index) => {
    const active=activeAssignment(assignment), stopping=uncertain(assignment.stop)
    if (!active && !stopping) return
    const sessionId=assignment.currentSessionId
    add(sessionId ? 'session:'+sessionId : 'assignment:'+(assignment.assignmentId ?? index), assignment.ticketId,
      assignment.assignmentId,sessionId,active&&!stopping,assignment.stop)
  })
  for (const session of evidence.sessions ?? []) {
    if (uncertain(session.stop)) add('session:'+session.sessionId,session.ticketId,session.assignmentId,session.sessionId,false,session.stop)
  }
  for (const lease of evidence.isolations ?? []) {
    // Ordinary project write leases are not Worker slots. Recovery first records uncertainty.
    if (lease.status !== 'leased' || !uncertain(lease.stop)) continue
    const key='session:'+lease.sessionId
    if (!rows.has(key) || uncertain(lease.stop)) add(key,lease.ticketId,lease.assignmentId,lease.sessionId,false,lease.stop)
  }
  for (const sessionId of evidence.pendingSessions ?? []) {
    const key='session:'+sessionId
    if (rows.has(key)) continue
    const session=bySession.get(sessionId)
    add(key,session?.ticketId,session?.assignmentId,sessionId,false,session?.stop)
  }
  return [...rows.values()]
}

export function countOccupiedWorkers(tickets: TicketRecord[], assignments: AssignmentRecord[], evidence: SlotEvidence = {}): number {
  return collectSlotBlockers(tickets,assignments,evidence).length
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
