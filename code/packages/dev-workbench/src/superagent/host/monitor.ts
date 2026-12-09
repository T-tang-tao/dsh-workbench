/**
 * Watches native session events for worker sessions.
 *
 * Two jobs live here, both purely observational:
 * - decide when an idle worker turn ended without a report, and ask the service
 *   to close it (the service owns Report semantics, this class owns the timer);
 * - accumulate tool/message counters and flush them as session metrics.
 */
import { scenarioRegistry } from '../../scenarios/builtins.ts'
import { TEST_ASSET_TOOL } from './test-development.ts'
import type { ReportInput, SessionToolEvidence } from '../shared/api.ts'
import type { PolicyEngine } from './policy.ts'
import type { Store } from './store.ts'

export interface SessionMonitorDeps {
  store: Store
  policy: PolicyEngine
  /** Delegates to SuperagentService.report so the monitor never writes reports itself. */
  report(input: ReportInput, sessionId: string): Promise<unknown>
}

export interface ObservedSessionEvent {
  type?: string
  seq?: number
  data?: unknown
}

const evidenceTools = new Set([
  TEST_ASSET_TOOL, 'dsh_superagent_report', 'dsh_superagent_review',
  ...scenarioRegistry.list().flatMap(scene => scene.capabilities?.tools ?? []),
])
const MAX_RECENT_TOOL_EVIDENCE = 24
const MAX_PENDING_CALLS = 256

interface PendingMetrics {
  messages: number
  toolCalls: number
  tools: SessionToolEvidence[]
  timer: ReturnType<typeof setTimeout>
}

export class SessionMonitor {
  private readonly toolCalls = new Map<string, { tool: string; callSeq: number }>()
  private readonly idleTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly idleSamples = new Map<string, { count: number; lastAt: number }>()
  private readonly metricPending = new Map<string, PendingMetrics>()

  constructor(private readonly deps: SessionMonitorDeps) {}

  noteAgentStatus(sessionId: string, status: string): void {
    const identity = this.deps.policy.identity(sessionId)
    if (!identity || identity.role !== 'worker') return
    if (status !== 'idle') {
      const timer = this.idleTimers.get(sessionId)
      if (timer) { clearTimeout(timer); this.idleTimers.delete(sessionId) }
      this.idleSamples.delete(sessionId)
      return
    }
    const now = Date.now()
    const sample = this.idleSamples.get(sessionId)
    if (!sample) {
      this.idleSamples.set(sessionId, { count: 1, lastAt: now })
      return
    }
    // A single idle notice can be an inference pause; require two notices at
    // least five seconds apart before treating the turn as finished.
    if (now - sample.lastAt < 5000) return
    sample.count += 1
    sample.lastAt = now
    if (sample.count < 2) return
    if (this.idleTimers.has(sessionId)) return
    this.idleTimers.set(sessionId, setTimeout(() => {
      this.idleTimers.delete(sessionId)
      this.idleSamples.delete(sessionId)
      void this.finishWithoutReport(sessionId)
    }, 1500))
  }

  private async finishWithoutReport(sessionId: string): Promise<void> {
    const store = this.deps.store
    const identity = this.deps.policy.identity(sessionId)
    if (!identity?.ticketId) return
    const ticket = store.ticket(identity.ticketId)
    if (!ticket || ticket.status !== 'IN_PROGRESS') return
    const assignment = ticket.activeAssignmentId ? store.assignment(ticket.activeAssignmentId) : undefined
    if (!assignment || assignment.status !== 'RUNNING' || assignment.currentSessionId !== sessionId) return
    const session = store.session(sessionId)
    if (session && session.status !== 'RUNNING') return
    if (store.approvals(ticket.ticketId).some(item => item.status === 'pending')) return
    if (store.reports(ticket.ticketId).some(item => item.sessionId === sessionId)) return
    await this.deps.report({
      ticketId: ticket.ticketId,
      state: 'blocked',
      summary: '执行 Agent 本轮已结束，但没有调用 dsh_superagent_report；任务单保持未完成。',
      evidence: [],
      deliverables: [],
      unresolved: ['缺少结构化汇报与验收证据'],
      humanAction: '请重试并确保 Worker 调用 dsh_superagent_report 汇报结果。',
      requestId: `missing-${sessionId}-${Date.now().toString(36)}`,
    }, sessionId)
    await store.appendEvent(ticket.ticketId, 'worker.missing-report', `Session ${sessionId} 结束但未汇报`)
  }

  /** Accumulates native session events into per-session metrics; flushed at most twice a second. */
  noteSessionEvent(sessionId: string, event: ObservedSessionEvent | undefined): void {
    const identity = this.deps.policy.identity(sessionId)
    if (!identity || identity.role !== 'worker') return
    const type = typeof event?.type === 'string' ? event.type : ''
    if (!type) return
    let pending = this.metricPending.get(sessionId)
    if (!pending) {
      pending = {
        messages: 0,
        toolCalls: 0,
        tools: [],
        timer: setTimeout(() => { void this.flushSessionMetrics(sessionId) }, 500),
      }
      pending.timer.unref?.()
      this.metricPending.set(sessionId, pending)
    }
    if (type === 'tool/call') pending.toolCalls += 1
    else if (/message/.test(type)) pending.messages += 1
    const observation = event && this.observeToolPair(sessionId, event)
    if (observation) {
      pending.tools.push(observation)
      if (pending.tools.length > MAX_RECENT_TOOL_EVIDENCE) pending.tools.shift()
    }
  }

  private observeToolPair(sessionId: string, event: ObservedSessionEvent): SessionToolEvidence | undefined {
    if (event.seq === undefined || !Number.isSafeInteger(event.seq) || event.seq < 0
      || !event.data || typeof event.data !== 'object') return
    const data = event.data as { callId?: unknown; name?: unknown; message?: { toolCallId?: unknown; isError?: unknown } }
    if (event.type === 'tool/call') {
      if (typeof data.callId !== 'string' || data.callId.length > 256 || typeof data.name !== 'string' || !evidenceTools.has(data.name)) return
      const key = JSON.stringify([sessionId, data.callId])
      this.toolCalls.delete(key)
      this.toolCalls.set(key, { tool: data.name, callSeq: event.seq })
      if (this.toolCalls.size > MAX_PENDING_CALLS) {
        const first = this.toolCalls.keys().next().value
        if (first !== undefined) this.toolCalls.delete(first)
      }
      return
    }
    if (event.type !== 'tool/result' || typeof data.message?.toolCallId !== 'string' || data.message.toolCallId.length > 256) return
    const key = JSON.stringify([sessionId, data.message.toolCallId])
    const call = this.toolCalls.get(key)
    if (!call || call.callSeq >= event.seq) return
    this.toolCalls.delete(key)
    return { ...call, resultSeq: event.seq, outcome: data.message.isError === true ? 'error' : 'returned' }
  }

  private async flushSessionMetrics(sessionId: string): Promise<void> {
    const pending = this.metricPending.get(sessionId)
    if (!pending) return
    this.metricPending.delete(sessionId)
    const session = this.deps.store.session(sessionId)
    if (!session) return
    await this.deps.store.updateSession(sessionId, current => ({
      ...current,
      ...(pending.tools.length ? { toolEvidence: [...new Map(
        [...(current.toolEvidence ?? []), ...pending.tools].map(item => [item.resultSeq, item]),
      ).values()].sort((a, b) => a.resultSeq - b.resultSeq).slice(-MAX_RECENT_TOOL_EVIDENCE) } : {}),
      metrics: {
        messages: (current.metrics?.messages ?? 0) + pending.messages,
        toolCalls: (current.metrics?.toolCalls ?? 0) + pending.toolCalls,
        lastActivityAt: new Date().toISOString(),
      },
    })).catch(() => undefined)
  }

  close(): void {
    for (const timer of this.idleTimers.values()) clearTimeout(timer)
    this.idleTimers.clear()
    this.idleSamples.clear()
    for (const pending of this.metricPending.values()) clearTimeout(pending.timer)
    this.metricPending.clear()
    this.toolCalls.clear()
  }
}
