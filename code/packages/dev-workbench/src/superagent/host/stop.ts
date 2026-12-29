import type { PolicyEngine } from './policy.ts'
import type { ExecutionIsolationManager } from './isolation.ts'
import type { StopOutcome } from './runtime.ts'
import type {
  AssignmentRecord, IsolationRecord, QuarantineSummary, SessionRecord, StopObservation, StopRecord,
} from './schema.ts'
import type { Store } from './store.ts'

export type StopRequestedBy = StopRecord['requestedBy']

export interface StopInput {
  sessionId: string
  assignmentId?: string
  ticketId?: string
  reason: string
  requestedBy: StopRequestedBy
  /** 只允许人工/恢复显式重试已 quarantine 的停止。 */
  retry?: boolean
  /** Recovery/Retry 场景只接受可判定的停止确认；旧 Runtime 的 cancel resolve 不算确认。 */
  requireConfirmation?: boolean
}

export interface StopResult {
  state: 'confirmed' | 'quarantined'
  outcome: StopOutcome
}

/** StopCoordinator 只依赖 Runtime 的这两个能力，便于旧 Runtime 与测试替身接入。 */
export interface StopRuntime {
  stop?(sessionId: string, options: {
    timeoutMs?: number
    pollMs?: number
    reason?: string
    sessionEpoch?: string
    requireKnownEpoch?: boolean
  }): Promise<StopOutcome>
  cancel?(sessionId: string, keepInbox?: boolean): Promise<void>
}

export interface StopCoordinatorDeps {
  store: Store
  runtime: StopRuntime
  policy: Pick<PolicyEngine, 'unregister'>
  isolation: Pick<ExecutionIsolationManager, 'release'>
  now?: () => string
  timeoutMs?: number
  pollMs?: number
  /** 每次停止落定后回调；用于停止确认后重新计算槽位并补队列。 */
  onSettled?: (result: StopResult) => void
  /** Best-effort registry membership cleanup after the filesystem lease is durably released. */
  onReleasedIsolation?: (record: IsolationRecord) => Promise<void>
}

function reasonOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  return text.split('\n')[0]?.trim() || '未知原因'
}

/**
 * 统一 stop/revoke 协议：
 * 1. 同步撤销写入授权；
 * 2. 同步发出停止请求（不在首个 await 前等待任何持久化）；
 * 3. 落 stop-pending 并等待可判定的停止结果；
 * 4. 确认后释放隔离；未确认则 quarantine 并保留隔离。
 */
export class StopCoordinator {
  private readonly inFlight = new Map<string, Promise<StopResult>>()
  /** 已发出停止但尚未落定的 Session；同步登记，槽位计算在持久化前也能看到。 */
  private readonly pending = new Set<string>()

  constructor(private readonly deps: StopCoordinatorDeps) {}

  private get store(): Store { return this.deps.store }
  private now(): string { return this.deps.now?.() ?? new Date().toISOString() }

  stop(input: StopInput): Promise<StopResult> {
    const running = this.inFlight.get(input.sessionId)
    if (running) return running

    const current = this.currentStop(input.sessionId)
    if (current?.state === 'stop-confirmed') {
      const result: StopResult = {
        state: 'confirmed',
        outcome: {
          kind: 'confirmed',
          observation: current.observation ?? {
            state: 'stopped',
            source: 'agents',
            epoch: 'recorded',
            at: current.confirmedAt ?? this.now(),
          },
        },
      }
      const session = this.store.session(input.sessionId)
      // Only retry filesystem cleanup using matching durable stop evidence.
      if ((input.retry || input.requestedBy === 'recovery') && session?.hostEpoch
        && current.confirmedAt && current.observation?.state === 'stopped'
        && current.observation.epoch === session.hostEpoch) {
        const leases = this.isolationsOf(input, session).filter(lease =>
          lease.status === 'leased' && lease.stop?.state === 'stop-confirmed'
          && lease.stop.confirmedAt === current.confirmedAt
          && lease.stop.observation?.state === current.observation?.state
          && lease.stop.observation?.epoch === current.observation?.epoch
          && lease.stop.observation?.source === current.observation?.source
          && lease.stop.observation?.at === current.observation?.at)
        if (leases.length) return this.track(input.sessionId, this.retryConfirmedCleanup(input, session, leases, result))
      }
      return Promise.resolve(result)
    }
    if (current?.state === 'quarantined' && !input.retry) {
      return Promise.resolve({
        state: 'quarantined',
        outcome: {
          kind: 'timeout',
          ...(current.observation ? { observation: current.observation } : {}),
        },
      })
    }

    // 授权必须先撤销，且是同步操作：后续 report/deliverable/git 立即失效。
    this.deps.policy.unregister?.(input.sessionId)
    // 已隔离的执行重试期间仍处于隔离状态，保留首次停止请求和审计来源。
    const repeated = current?.state === 'quarantined' && Boolean(input.retry)
    const record: StopRecord = current?.state === 'quarantined' ? current : {
      state: 'stop-pending',
      requestedAt: this.now(),
      reason: input.reason,
      requestedBy: input.requestedBy,
    }
    // begin() 在首个 await 前同步调用 Runtime.stop()，因此 cancel 不会拖住调用方。
    return this.track(input.sessionId, this.begin(input, record, repeated))
  }

  private track(sessionId: string, task: Promise<StopResult>): Promise<StopResult> {
    this.inFlight.set(sessionId, task)
    this.pending.add(sessionId)
    void task.then(
      result => {
        this.pending.delete(sessionId)
        if (this.inFlight.get(sessionId) === task) this.inFlight.delete(sessionId)
        this.deps.onSettled?.(result)
      },
      () => {
        this.pending.delete(sessionId)
        if (this.inFlight.get(sessionId) === task) this.inFlight.delete(sessionId)
      },
    )
    return task
  }

  private async retryConfirmedCleanup(
    input: StopInput, session: SessionRecord, leases: IsolationRecord[], result: StopResult,
  ): Promise<StopResult> {
    const ticketId = session.ticketId
    for (const lease of leases) {
      try {
        const released = await this.deps.isolation.release(lease.isolationId, input.reason, false)
        if (released?.status !== 'released') continue
        if (this.deps.onReleasedIsolation) {
          try { await this.deps.onReleasedIsolation(released) }
          catch (error) { await this.event(ticketId, 'execution.workspace-cleanup-pending', `Workspace for ${lease.isolationId}: ${reasonOf(error)}`).catch(() => undefined) }
        }
        await this.event(ticketId, 'isolation.released', `Isolation ${lease.isolationId} released`)
      } catch (error) {
        await this.event(ticketId, 'isolation.cleanup-pending', `Isolation ${lease.isolationId}: ${reasonOf(error)}`).catch(() => undefined)
      }
    }
    return result
  }

  /** 正在停止但尚未落定的 Session；槽位计算在 stop-pending 落库前也要暂时保留。 */
  pendingSessions(): string[] {
    return [...this.pending]
  }

  /**
   * 恢复期没有对应 Session 记录：无法证明该执行从未创建过 Runtime，
   * 因此不向 Runtime 发停止观察，直接按未知进入 quarantine。
   */
  quarantineWithoutSession(input: StopInput, reason: string): Promise<StopResult> {
    const current = this.currentStop(input.sessionId)
    if (current?.state === 'stop-confirmed') {
      return Promise.resolve({
        state: 'confirmed',
        outcome: {
          kind: 'confirmed',
          observation: current.observation ?? {
            state: 'stopped',
            source: 'agents',
            epoch: 'recorded',
            at: current.confirmedAt ?? this.now(),
          },
        },
      })
    }
    const record: StopRecord = current?.state === 'quarantined' ? current : {
      state: 'quarantined',
      requestedAt: this.now(),
      reason: input.reason,
      requestedBy: input.requestedBy,
    }
    return this.quarantine(input, record, { kind: 'unsupported', reason }, current?.state === 'quarantined')
  }

  private async begin(input: StopInput, record: StopRecord, repeated: boolean): Promise<StopResult> {
    const stopPromise = this.requestStop(input)
    try {
      if (!repeated) await this.markPending(input, record)
    } catch (error) {
      return this.failClosed(input, { kind: 'failed', error: reasonOf(error) })
    }

    let outcome: StopOutcome
    try {
      outcome = await stopPromise
    } catch (error) {
      outcome = { kind: 'failed', error: reasonOf(error) }
    }
    if (outcome.kind === 'confirmed') {
      try {
        return await this.confirm(input, record, outcome.observation)
      } catch (error) {
        return this.failClosed(input, { kind: 'failed', error: reasonOf(error), observation: outcome.observation })
      }
    }
    return this.quarantine(input, record, outcome, repeated)
  }

  private requestStop(input: StopInput): Promise<StopOutcome> {
    const runtime = this.deps.runtime
    if (typeof runtime.stop === 'function') {
      const session = this.store.session(input.sessionId)
      return runtime.stop(input.sessionId, {
        timeoutMs: this.deps.timeoutMs,
        pollMs: this.deps.pollMs,
        reason: input.reason,
        requireKnownEpoch: true,
        ...(session?.hostEpoch ? { sessionEpoch: session.hostEpoch } : {}),
      }).catch(error => ({ kind: 'failed', error: reasonOf(error) }))
    }
    // 恢复/重试不能把旧 Runtime 的 cancel resolve 当成停止确认。
    if (input.requireConfirmation) {
      return Promise.resolve({ kind: 'unsupported', reason: 'Runtime 没有提供停止观察能力，无法确认旧执行已停止' })
    }
    // 旧 Runtime 只有 cancel：保持兼容，取消完成后沿用旧语义。
    if (typeof runtime.cancel !== 'function') {
      return Promise.resolve({ kind: 'unsupported', reason: 'Runtime 没有停止能力' })
    }
    try {
      return Promise.resolve(runtime.cancel(input.sessionId, true))
        .then((): StopOutcome => ({
          kind: 'confirmed',
          observation: { state: 'stopped', source: 'cancel-ack', epoch: 'legacy', at: this.now() },
        }))
        .catch(error => ({ kind: 'failed', error: reasonOf(error) }))
    } catch (error) {
      return Promise.resolve({ kind: 'failed', error: reasonOf(error) })
    }
  }

  private async markPending(input: StopInput, record: StopRecord): Promise<void> {
    const pending: StopRecord = { ...record, state: 'stop-pending' }
    const session = this.store.session(input.sessionId)
    if (session) {
      await this.store.updateSession(input.sessionId, current => ({ ...current, stop: pending }))
    }
    const assignment = this.assignmentOf(input, session)
    if (assignment) {
      await this.store.updateAssignment(assignment.assignmentId, current => ({ ...current, stop: pending }))
    }
    for (const isolation of this.isolationsOf(input, session)) {
      if (isolation.status !== 'leased') continue
      await this.store.updateIsolation(isolation.isolationId, current => ({ ...current, stop: pending }))
    }
    await this.event(this.ticketIdOf(input, session, assignment), 'execution.stop-requested',
      `请求停止 ${input.sessionId}（${input.requestedBy}）：${input.reason}`)
  }

  private async confirm(
    input: StopInput,
    record: StopRecord,
    observation: StopObservation,
  ): Promise<StopResult> {
    const at = this.now()
    const confirmed: StopRecord = { ...record, state: 'stop-confirmed', confirmedAt: at, observation }
    const session = this.store.session(input.sessionId)
    if (session) {
      await this.store.updateSession(input.sessionId, current => ({ ...current, stop: confirmed }))
    }
    const assignment = this.assignmentOf(input, session)
    if (assignment) {
      await this.store.updateAssignment(assignment.assignmentId, current => ({ ...current, stop: confirmed }))
    }

    const isolations = this.isolationsOf(input, session)
    const released: string[] = []
    for (const isolation of isolations) {
      if (isolation.status !== 'leased') continue
      // 先落 stop-confirmed，release 的 guard 才允许释放。
      await this.store.updateIsolation(isolation.isolationId, current => ({ ...current, stop: confirmed }))
      try {
        await this.deps.isolation.release(isolation.isolationId, input.reason, false)
        released.push(isolation.isolationId)
      } catch (error) {
        // 集成恢复未确认时保持 leased，防止重启清理误删现场或允许同项目写入。
        await this.store.updateIsolation(isolation.isolationId, current => ({
          ...current,
          status: 'leased',
          stop: confirmed,
          releasedAt: undefined,
          releaseReason: `停止已确认但释放失败：${reasonOf(error)}`.slice(0, 500),
        })).catch(() => undefined)
        await this.event(this.ticketIdOf(input, session, assignment), 'isolation.cleanup-pending', `Isolation ${isolation.isolationId}: ${reasonOf(error)}`).catch(() => undefined)
      }
    }

    const ticketId = this.ticketIdOf(input, session, assignment)
    if (ticketId) {
      await this.store.updateTicket(ticketId, current => {
        if (!current.quarantine || current.quarantine.sessionId !== input.sessionId) return current
        return { ...current, quarantine: undefined, revision: current.revision + 1, updatedAt: at }
      }).catch(() => undefined)
    }
    await this.event(ticketId, 'execution.stop-confirmed',
      `停止已确认 ${input.sessionId}（${observation.source}/${observation.state}）`)
    for (const isolationId of released) {
      const record = this.store.isolation(isolationId)
      if(record?.status==='released'&&this.deps.onReleasedIsolation) {
        try { await this.deps.onReleasedIsolation(record) }
        catch(error) { await this.event(ticketId,'execution.workspace-cleanup-pending',`Workspace for ${isolationId}: ${reasonOf(error)}`).catch(()=>undefined) }
      }
      await this.event(ticketId, 'isolation.released', `隔离 ${isolationId} 已释放`)
    }
    return { state: 'confirmed', outcome: { kind: 'confirmed', observation } }
  }

  private async quarantine(
    input: StopInput,
    record: StopRecord,
    outcome: Exclude<StopOutcome, { kind: 'confirmed' }>,
    repeated = false,
  ): Promise<StopResult> {
    const at = this.now()
    const observation = outcome.kind === 'unsupported' ? undefined : outcome.observation
    const quarantined: StopRecord = {
      ...record,
      state: 'quarantined',
      ...(observation ? { observation } : {}),
    }
    const session = this.store.session(input.sessionId)
    const assignment = this.assignmentOf(input, session)
    const isolations = this.isolationsOf(input, session)
    try {
      if (session) {
        await this.store.updateSession(input.sessionId, current => ({ ...current, stop: quarantined }))
      }
      if (assignment) {
        await this.store.updateAssignment(assignment.assignmentId, current => ({ ...current, stop: quarantined }))
      }
      for (const isolation of isolations) {
        if (isolation.status !== 'leased') continue
        await this.store.updateIsolation(isolation.isolationId, current => ({ ...current, stop: quarantined }))
      }

      const ticketId = this.ticketIdOf(input, session, assignment)
      const summary: QuarantineSummary = {
        state: 'quarantined',
        assignmentId: session?.assignmentId ?? assignment?.assignmentId ?? input.assignmentId ?? '',
        sessionId: input.sessionId,
        ...(isolations[0] ? { isolationId: isolations[0].isolationId } : {}),
        reason: record.reason,
        since: record.requestedAt,
        ...(quarantined.observation ? { lastObservation: quarantined.observation } : {}),
      }
      if (ticketId) {
        await this.store.updateTicket(ticketId, current => {
          // 历史 Session 的重试不能阻塞同一 Assignment 已经切换到的后续执行。
          const linked = session?.assignmentId ? this.store.assignment(session.assignmentId) : undefined
          if (linked?.currentSessionId && linked.currentSessionId !== input.sessionId) return current
          if (current.activeAssignmentId && current.activeAssignmentId !== summary.assignmentId) return current
          const previous = current.quarantine?.lastObservation
          const latest = summary.lastObservation
          const sameObservation = previous?.state === latest?.state && previous?.source === latest?.source
            && previous?.epoch === latest?.epoch && previous?.status === latest?.status
          const same = current.quarantine?.state === 'quarantined'
            && current.quarantine.sessionId === input.sessionId
            && current.quarantine.reason === record.reason
            && current.quarantine.since === record.requestedAt
            && sameObservation
          const blocked = current.status === 'ASSIGNED' || current.status === 'IN_PROGRESS'
          if (same && !blocked) return current
          return {
            ...current,
            ...(blocked ? { status: 'BLOCKED' as const, blockedReason: `执行停止未确认：${record.reason}` } : {}),
            quarantine: summary,
            revision: current.revision + 1,
            updatedAt: at,
          }
        })
      }
      if (!repeated) {
        await this.event(ticketId, 'execution.quarantined',
          `停止未确认 ${input.sessionId}：${outcome.kind === 'failed' ? outcome.error : outcome.kind === 'timeout' ? '超时' : outcome.reason}`)
      }
    } catch (error) {
      return this.failClosed(input, { kind: 'failed', error: reasonOf(error), ...(observation ? { observation } : {}) })
    }
    return { state: 'quarantined', outcome }
  }

  private async failClosed(input: StopInput, outcome: StopOutcome): Promise<StopResult> {
    const session = this.store.session(input.sessionId)
    const assignment = this.assignmentOf(input, session)
    await this.event(this.ticketIdOf(input, session, assignment), 'execution.stop-failed',
      `停止控制面写入失败 ${input.sessionId}：${outcome.kind === 'failed' ? outcome.error : outcome.kind}`).catch(() => undefined)
    return { state: 'quarantined', outcome }
  }

  private currentStop(sessionId: string): StopRecord | undefined {
    const session = this.store.session(sessionId)
    // Session 存在时以它为准：同一 Assignment 重试会新建 Session，旧 Session 的停止状态不能短路新执行。
    if (session) return session.stop
    return this.store.isolations().find(item => item.sessionId === sessionId)?.stop
  }

  private assignmentOf(input: StopInput, session: SessionRecord | undefined): AssignmentRecord | undefined {
    const assignmentId = session?.assignmentId ?? input.assignmentId
    const assignment = assignmentId ? this.store.assignment(assignmentId) : undefined
    return assignment?.currentSessionId && assignment.currentSessionId !== input.sessionId ? undefined : assignment
  }

  private ticketIdOf(
    input: StopInput,
    session: SessionRecord | undefined,
    assignment: AssignmentRecord | undefined,
  ): string | undefined {
    return session?.ticketId ?? assignment?.ticketId ?? input.ticketId
  }

  private isolationsOf(
    input: StopInput,
    session: SessionRecord | undefined,
  ): IsolationRecord[] {
    const sessionId = session?.sessionId ?? input.sessionId
    // 同一 Assignment 可依次绑定多个 Session；宽匹配可能释放正在运行的新隔离。
    return this.store.isolations().filter(item => item.sessionId === sessionId)
  }

  private async event(ticketId: string | undefined, type: string, message: string): Promise<void> {
    if (!ticketId) return
    await this.store.appendEvent(ticketId, type, message)
  }
}
