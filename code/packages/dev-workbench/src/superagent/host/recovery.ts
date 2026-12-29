import type { AssignmentRecord, IsolationRecord, SessionRecord, TicketRecord } from './schema.ts'
import type { StopInput, StopResult } from './stop.ts'

/**
 * Store surface needed to reconcile assignments left over by a previous host process.
 * Kept structural so the recovery logic can be tested without booting the service.
 */
export interface RecoveryStore {
  tickets(): TicketRecord[]
  assignments(ticketId: string): AssignmentRecord[]
  updateAssignment(assignmentId: string, update: (current: AssignmentRecord) => AssignmentRecord): Promise<unknown>
  updateSession(sessionId: string, update: (current: SessionRecord) => SessionRecord): Promise<unknown>
}

/**
 * End every in-flight assignment from a previous host boot.
 *
 * A crashed host leaves `RUNNING`/`DISPATCHING` assignments behind, and
 * `activeWorkers()` counts them towards `maxConcurrentWorkers`. When the owning
 * ticket is already `BLOCKED` (for example because an earlier recovery blocked
 * it) the ticket never re-enters the active set, so nothing ends the assignment:
 * the worker slot stays occupied forever and every new start is queued behind a
 * worker that does not exist. Reconciling assignments must therefore ignore the
 * ticket status — it is the assignment, not the ticket, that holds a slot.
 */
/**
 * Count the Worker slots that are actually in use.
 *
 * A live session can outlive its Ticket: when a Ticket is parked in `BLOCKED`
 * (for example waiting for an approval) the runner keeps a `RUNNING` assignment
 * until its own report lands — and the report guard rejects that report because
 * the Ticket is no longer `IN_PROGRESS`. Counting such an assignment towards
 * `maxConcurrentWorkers` starves the queue forever, so only assignments whose
 * Ticket is still active are allowed to hold a slot.
 */
export function countActiveWorkers(
  tickets: { ticketId: string; status: string }[],
  assignments: { ticketId: string; status: string }[],
): number {
  const holding = new Set(
    tickets
      .filter(ticket => ticket.status === 'ASSIGNED' || ticket.status === 'IN_PROGRESS' || ticket.status === 'REVIEW')
      .map(ticket => ticket.ticketId),
  )
  return assignments.filter(item => (item.status === 'RUNNING' || item.status === 'DISPATCHING') && holding.has(item.ticketId)).length
}

export async function endStaleAssignments(store: RecoveryStore, now: string, ticketIds?: string[]): Promise<string[]> {
  const interrupted: string[] = []
  const only = ticketIds ? new Set(ticketIds) : undefined
  for (const ticket of store.tickets()) {
    // A targeted release is used when a live Ticket gets blocked (approval gate):
    // the worker must stop counting towards the slot immediately, not on next boot.
    if (only && !only.has(ticket.ticketId)) continue
    for (const assignment of store.assignments(ticket.ticketId)) {
      if (assignment.status !== 'RUNNING' && assignment.status !== 'DISPATCHING') continue
      await store
        .updateAssignment(assignment.assignmentId, current => ({ ...current, status: 'ENDED', endReason: 'INTERRUPTED', endedAt: now }))
        .catch(() => undefined)
      if (assignment.currentSessionId) {
        await store
          .updateSession(assignment.currentSessionId, current => ({ ...current, status: 'INTERRUPTED', endedAt: now }))
          .catch(() => undefined)
      }
      interrupted.push(assignment.assignmentId)
    }
  }
  return interrupted
}

/** 启动恢复只依赖这些读取与事件能力，便于用内存台账测试。 */
export interface RecoveryVerificationStore {
  tickets(): TicketRecord[]
  assignments(ticketId: string): AssignmentRecord[]
  allSessions(): SessionRecord[]
  isolations(): IsolationRecord[]
  session(sessionId: string): SessionRecord | undefined
  appendEvent(ticketId: string, type: string, message: string): Promise<void>
}

export interface RecoveryStopPort {
  stop(input: StopInput): Promise<StopResult>
  quarantineWithoutSession(input: StopInput, reason: string): Promise<StopResult>
}

export interface RecoveryVerification {
  checked: string[]
  confirmed: string[]
  quarantined: string[]
}

const RECOVERY_REASON = '宿主恢复：核验旧执行是否停止'

/**
 * 启动时核验旧执行是否真的停止，不能把 Session 的逻辑终态当成物理停止。
 *
 * - STARTING/RUNNING Session 与所有 leased 租约都进入核验；
 * - 只有 Runtime 给出可判定的停止结果才允许释放隔离；
 * - 没有 Session 记录的租约不向 Runtime 观察，直接 quarantine；
 * - 已 quarantine 的旧执行再次核验时不再重复告警。
 */
export async function verifyStaleExecutions(
  store: RecoveryVerificationStore,
  stops: RecoveryStopPort,
): Promise<RecoveryVerification> {
  const result: RecoveryVerification = { checked: [], confirmed: [], quarantined: [] }
  const checked = new Set<string>()

  for (const session of store.allSessions()) {
    if (session.status !== 'STARTING' && session.status !== 'RUNNING' && !needsStop(session.stop)) continue
    checked.add(session.sessionId)
    await verifySession(store, stops, session, result)
  }

  for (const isolation of store.isolations()) {
    if (isolation.status !== 'leased' || checked.has(isolation.sessionId)) continue
    const session = store.session(isolation.sessionId)
    if (session) {
      checked.add(session.sessionId)
      await verifySession(store, stops, session, result)
      continue
    }
    if (isolation.stop?.state === 'stop-confirmed') continue

    checked.add(isolation.sessionId)
    const repeated = isolation.stop?.state === 'quarantined'
    const stopResult = await stops.quarantineWithoutSession({
      sessionId: isolation.sessionId,
      assignmentId: isolation.assignmentId,
      ticketId: isolation.ticketId,
      reason: RECOVERY_REASON,
      requestedBy: 'recovery',
      requireConfirmation: true,
    }, '没有对应 Session 记录，无法证明旧执行已停止')
    result.checked.push(isolation.sessionId)
    if (stopResult.state === 'confirmed') {
      result.confirmed.push(isolation.sessionId)
      continue
    }
    result.quarantined.push(isolation.sessionId)
    if (!repeated) {
      await store.appendEvent(isolation.ticketId, 'recovery.runtime-unknown',
        `旧 Session ${isolation.sessionId} 没有台账记录，隔离 ${isolation.isolationId} 已保留并进入人工恢复队列`).catch(() => undefined)
    }
  }

  // A terminal Assignment may retain a stop record even when its lease
  // is already absent/released. Its exact current Session still needs proof.
  for (const ticket of store.tickets()) {
    for (const assignment of store.assignments(ticket.ticketId)) {
      if (!needsStop(assignment.stop)) continue
      const sessionId = assignment.currentSessionId
      if (!sessionId || checked.has(sessionId)) continue
      const session = store.session(sessionId)
      if (session && (session.assignmentId !== assignment.assignmentId || session.ticketId !== ticket.ticketId)) continue
      checked.add(sessionId)
      if (session) {
        await verifySession(store, stops, session, result)
      } else {
        const stopResult = await stops.quarantineWithoutSession({
          sessionId, assignmentId: assignment.assignmentId, ticketId: ticket.ticketId,
          reason: RECOVERY_REASON, requestedBy: 'recovery', requireConfirmation: true,
        }, '执行记录缺少对应 Session，无法确认停止')
        result.checked.push(sessionId)
        if (stopResult.state === 'confirmed') result.confirmed.push(sessionId)
        else result.quarantined.push(sessionId)
      }
    }
  }
  return result
}

function needsStop(stop: {state: string} | undefined): boolean {
  return stop?.state === 'stop-pending' || stop?.state === 'quarantined'
}

async function verifySession(
  store: RecoveryVerificationStore,
  stops: RecoveryStopPort,
  session: SessionRecord,
  result: RecoveryVerification,
): Promise<void> {
  const repeated = session.stop?.state === 'quarantined'
    || store.isolations().some(item => item.sessionId === session.sessionId && item.stop?.state === 'quarantined')
  const stopResult = await stops.stop({
    sessionId: session.sessionId,
    assignmentId: session.assignmentId,
    ticketId: session.ticketId,
    reason: RECOVERY_REASON,
    requestedBy: 'recovery',
    requireConfirmation: true,
    ...(repeated ? { retry: true } : {}),
  })
  result.checked.push(session.sessionId)
  if (stopResult.state === 'confirmed') {
    result.confirmed.push(session.sessionId)
    return
  }
  result.quarantined.push(session.sessionId)
  if (!repeated) {
    await store.appendEvent(session.ticketId, 'recovery.runtime-unknown',
      `旧 Session ${session.sessionId} 的执行状态无法确认，隔离已保留并进入人工恢复队列`).catch(() => undefined)
  }
}
