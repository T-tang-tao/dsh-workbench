import { randomUUID } from 'node:crypto'
import { REVIEWER_AGENT, REVIEWER_PRESET, pickAgent, pickAgentForStep, reviewTargetFor } from './agents.ts'
import type { PolicyEngine } from './policy.ts'
import { currentStep } from './plan.ts'
import { rolePrompt } from './prompts.ts'
import type { Runtime } from './runtime.ts'
import type { ExecutionIsolationManager } from './isolation.ts'
import type { AssignmentRecord, SessionRecord, TicketRecord } from './schema.ts'
import type { Store } from './store.ts'

export type RetryMode = 'new-session' | 'reassign' | 'resume'

function deadlineFrom(now: string, timeoutMinutes: number): string {
  return new Date(Date.parse(now) + timeoutMinutes * 60_000).toISOString()
}

export interface DispatchDeps {
  store: Store
  policy: PolicyEngine
  runtime: Runtime
  isolation: ExecutionIsolationManager
  revalidate(ticket: TicketRecord): Promise<void>
  instruction(ticket: TicketRecord): string
  workerPrompt(ticket: TicketRecord, assignmentId: string, agentName: string, mode?: string, permission?: string): string
  timeoutMinutes(ticket: TicketRecord): number
  writeArtifacts(ticket: TicketRecord, assignmentId: string, prompt: string): Promise<void>
  deliver(
    ticketId: string,
    sessionId: string,
    text: string,
    meta: { ticketId: string; assignmentId?: string; form: 'assignment' | 'relay' | 'notice'; id: string },
  ): Promise<unknown>
}

/**
 * 派发域：把一个 READY/BLOCKED 的 Ticket 变成“Assignment + Session + 首条消息”。
 * 只负责启动与重试的编排；等待对象、队列位次与人工决策仍由服务层维护。
 */
export class Dispatcher {
  constructor(private readonly deps: DispatchDeps) {}

  private get store(): Store { return this.deps.store }
  private get policy(): PolicyEngine { return this.deps.policy }
  private get runtime(): Runtime { return this.deps.runtime }

  /** A Host owns one Dispatcher instance; serialize start/retry mutations per Ticket. */
  private readonly ticketTails = new Map<string, Promise<void>>()

  private async serializeTicket(ticketId: string, action: () => Promise<void>): Promise<void> {
    const previous = this.ticketTails.get(ticketId) ?? Promise.resolve()
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const tail = previous.then(() => gate)
    this.ticketTails.set(ticketId, tail)
    await previous
    try {
      await action()
    } finally {
      release()
      if (this.ticketTails.get(ticketId) === tail) this.ticketTails.delete(ticketId)
    }
  }

  async dispatch(ticket: TicketRecord): Promise<void> {
    return this.serializeTicket(ticket.ticketId, () => this.dispatchLocked(ticket))
  }

  private async dispatchLocked(ticket: TicketRecord): Promise<void> {
    await this.deps.revalidate(ticket)
    const step = currentStep(ticket)
    const reviewStep = step?.role === 'review'
    const reviewTarget = reviewStep && step ? reviewTargetFor(step.stage) : undefined
    const agent = step
      ? pickAgentForStep(this.store.agents(), step)
      : pickAgent(this.store.agents(), ticket.stage)
    if (!agent && reviewTarget) {
      const label = reviewTarget === 'code' ? '代码' : '需求'
      throw new Error(`固定${label} Reviewer 未绑定：需要 ${REVIEWER_AGENT[reviewTarget]} / ${REVIEWER_PRESET[reviewTarget]}，且 enabled、assignable`)
    }
    if (!agent) throw new Error(`没有可用的 Agent 执行阶段 ${ticket.stage}${step ? ` 的 ${step.role} 步骤` : ''}`)
    const policy = this.store.policy(`policy-${ticket.ticketId}-1`) ?? this.policy.defaultTicketPolicy(ticket)
    const ceiling = reviewStep ? 'read-only' : this.policy.effectiveCeiling(policy)
    const now = new Date().toISOString()
    const timeoutMinutes = this.deps.timeoutMinutes(ticket)
    const activeAssignment = this.store.assignments(ticket.ticketId).find(item => item.status === 'DISPATCHING' || item.status === 'RUNNING')
    if (activeAssignment) throw new Error(`Ticket 已有活动 Assignment：${activeAssignment.assignmentId}`)
    const attempt = Math.max(ticket.attempt, ...this.store.assignments(ticket.ticketId).map(item => item.attempt), 0) + 1
    const assignmentId = `asg-${ticket.ticketId}-${attempt}`
    const assignment: AssignmentRecord = {
      assignmentId,
      ticketId: ticket.ticketId,
      agentId: agent.agentId,
      stage: ticket.stage,
      stepId: step?.id,
      role: step?.role ?? 'execute',
      instruction: step?.instruction || this.deps.instruction(ticket),
      expectedOutput: reviewStep
        ? '先调用 dsh_superagent_review 提交审核结论，再调用 dsh_superagent_report 汇报'
        : '调用 dsh_superagent_report 提交 ready 汇报、证据与交付物',
      status: 'DISPATCHING',
      sessionIds: [],
      attempt,
      createdAt: now,
      deadlineAt: deadlineFrom(now, timeoutMinutes),
    }
    const sessionId = `sa-worker-${ticket.ticketId}-${assignment.attempt}-${randomUUID()}`
    const session: SessionRecord = {
      sessionId,
      assignmentId,
      ticketId: ticket.ticketId,
      agentId: agent.agentId,
      preset: agent.preset,
      status: 'STARTING',
      startedAt: now,
      metrics: { messages: 0, toolCalls: 0 },
    }

    try {
      // All durable preparation writes belong to this compensation boundary.
      await this.store.putAssignment(assignment)
      await this.store.updateTicket(ticket.ticketId, current => {
        if (current.activeAssignmentId) {
          const active = this.store.assignment(current.activeAssignmentId)
          if (active?.status === 'DISPATCHING' || active?.status === 'RUNNING') {
            throw new Error(`Ticket 已有活动 Assignment：${active.assignmentId}`)
          }
        }
        const allowedStatuses = assignment.role === 'review' ? ['READY', 'BLOCKED', 'REVIEW'] : ['READY', 'BLOCKED']
        if (!allowedStatuses.includes(current.status)) {
          throw new Error(`Ticket 当前状态不允许派发：${current.status}`)
        }
        return {
          ...current,
          status: 'ASSIGNED',
          attempt: assignment.attempt,
          activeAssignmentId: assignmentId,
          activeStepId: step?.id,
          blockedReason: undefined,
          plan: step
            ? current.plan.map(item => item.id === step.id ? { ...item, status: 'RUNNING' as const, agentId: agent.agentId } : item)
            : current.plan,
          stages: current.stages.map(item => item.name === current.stage ? { ...item, status: 'RUNNING' as const, assignmentId } : item),
          revision: current.revision + 1,
          updatedAt: now,
        }
      })
      await this.store.putSession(session)
      await this.store.updateAssignment(assignmentId, current => {
        if (current.status !== 'DISPATCHING') throw new Error('Assignment 已离开派发准备状态')
        return { ...current, sessionIds: current.sessionIds.includes(sessionId) ? current.sessionIds : [...current.sessionIds, sessionId], currentSessionId: sessionId }
      })

      const isolation = await this.deps.isolation.acquire({
        ticketId: ticket.ticketId,
        assignmentId,
        sessionId,
        projectRoot: ticket.projectRoot,
        intent: reviewStep ? 'read' : ticket.stage === 'testing' ? 'test' : 'write',
      })
      await this.store.updateSession(sessionId, current => ({ ...current, isolationId: isolation.isolationId, executionRoot: isolation.executionRoot }))
      await this.store.updateAssignment(assignmentId, current => ({ ...current, isolationId: isolation.isolationId }))
      await this.runtime.ensureSession({
        sessionId,
        projectRoot: isolation.executionRoot,
        preset: agent.preset,
        permission: ceiling,
        title: `${ticket.title} · ${ticket.stage}`,
        roleText: rolePrompt(),
      })
      this.policy.register({
        sessionId,
        ticketId: ticket.ticketId,
        assignmentId,
        agentId: agent.agentId,
        role: 'worker',
        preset: agent.preset,
      })
      const prompt = this.deps.workerPrompt(ticket, assignmentId, agent.name, undefined, ceiling)
      await this.deps.writeArtifacts(ticket, assignmentId, prompt)
      await this.deps.deliver(ticket.ticketId, sessionId, prompt, {
        ticketId: ticket.ticketId,
        assignmentId,
        form: 'assignment',
        id: `sa:assignment:${assignmentId}:${sessionId}`,
      })
      await this.store.updateSession(sessionId, current => {
        if (current.status !== 'STARTING') throw new Error('Session 已离开启动状态')
        return { ...current, status: 'RUNNING' }
      })
      const runningAt = new Date().toISOString()
      await this.store.updateTicket(ticket.ticketId, current => {
        if (current.activeAssignmentId !== assignmentId || current.status !== 'ASSIGNED') {
          throw new Error('Ticket 派发所有权已变化，拒绝提交旧 Assignment')
        }
        return {
          ...current,
          status: 'IN_PROGRESS',
          queuedAt: undefined,
          revision: current.revision + 1,
          updatedAt: runningAt,
        }
      })
      await this.store.appendEvent(ticket.ticketId, 'assignment.started', `${agent.name}（${sessionId}）开始执行 ${ticket.stage}`)
      // Assignment RUNNING is the dispatch commit marker and is deliberately the last durable write.
      await this.store.updateAssignment(assignmentId, current => {
        if (current.status !== 'DISPATCHING' || current.currentSessionId !== sessionId) {
          throw new Error('Assignment 派发所有权已变化，拒绝提交 RUNNING')
        }
        return { ...current, status: 'RUNNING', startedAt: runningAt, deadlineAt: deadlineFrom(runningAt, timeoutMinutes) }
      })
    } catch (error) {
      await this.failDispatch(ticket, assignment, session, error)
      throw error
    }
  }

  async relaunch(ticket: TicketRecord, assignment: AssignmentRecord, mode: RetryMode): Promise<void> {
    return this.serializeTicket(ticket.ticketId, () => this.relaunchLocked(ticket, assignment, mode))
  }

  private async relaunchLocked(ticket: TicketRecord, assignment: AssignmentRecord, mode: RetryMode): Promise<void> {
    const step = assignment.stepId ? ticket.plan.find(item => item.id === assignment.stepId) : undefined
    const reviewStep = assignment.role === 'review' || step?.role === 'review'
    let agent = this.store.agent(assignment.agentId)
    if (reviewStep) {
      if (!step || step.role !== 'review') throw new Error('审核分派没有关联审核步骤')
      if (assignment.stage !== ticket.stage || step.stage !== ticket.stage) {
        throw new Error('审核分派、步骤与任务单阶段不一致')
      }
      const target = reviewTargetFor(step.stage)
      agent = this.store.agent(REVIEWER_AGENT[target])
      if (!agent || !agent.enabled || !agent.assignable) throw new Error('固定审核 Agent 不可用')
      if (agent.preset !== REVIEWER_PRESET[target]) throw new Error('固定审核 Agent 的 Preset 配置不一致')
    }
    if (!agent) throw new Error('原 Assignment 的 Agent 不存在')
    const persistedBeforeRetry = this.store.assignment(assignment.assignmentId)
    if (persistedBeforeRetry?.status === 'DISPATCHING' || persistedBeforeRetry?.status === 'RUNNING') {
      throw new Error('Assignment 已有活动 Session，拒绝重复重试')
    }
    const policy = this.store.policy(`policy-${ticket.ticketId}-1`) ?? this.policy.defaultTicketPolicy(ticket)
    const now = new Date().toISOString()
    const timeoutMinutes = this.deps.timeoutMinutes(ticket)
    const permission = reviewStep ? 'read-only' : this.policy.effectiveCeiling(policy)
    const sessionId = `sa-worker-${ticket.ticketId}-${assignment.attempt + 1}-${randomUUID()}`
    const session: SessionRecord = {
      sessionId,
      assignmentId: assignment.assignmentId,
      ticketId: ticket.ticketId,
      agentId: agent.agentId,
      preset: agent.preset,
      status: 'STARTING',
      startedAt: now,
      metrics: { messages: 0, toolCalls: 0 },
    }
    try {
      // Relauch preparation is included in the same compensation boundary as runtime startup.
      if (reviewStep && agent) {
        assignment = await this.store.updateAssignment(assignment.assignmentId, current => ({
          ...current,
          agentId: agent!.agentId,
          stage: ticket.stage,
          stepId: step!.id,
          role: 'review',
        }))
      }
      await this.store.putSession(session)
      await this.deps.isolation.releaseForAssignment(assignment.assignmentId, '重试前释放旧执行隔离').catch(() => undefined)
      await this.store.updateAssignment(assignment.assignmentId, current => {
        if (current.status === 'DISPATCHING' || current.status === 'RUNNING') {
          throw new Error('Assignment 已有活动 Session，拒绝重复重试')
        }
        return {
          ...current,
          status: 'DISPATCHING',
          sessionIds: current.sessionIds.includes(sessionId) ? current.sessionIds : [...current.sessionIds, sessionId],
          currentSessionId: sessionId,
          deadlineAt: deadlineFrom(now, timeoutMinutes),
          endedAt: undefined,
          endReason: undefined,
        }
      })
      await this.store.updateTicket(ticket.ticketId, current => {
        if (current.activeAssignmentId && current.activeAssignmentId !== assignment.assignmentId) {
          throw new Error('Ticket 已由其他 Assignment 接管，拒绝覆盖')
        }
        if (!['BLOCKED', 'ASSIGNED', 'IN_PROGRESS'].includes(current.status)) {
          throw new Error(`Ticket 当前状态不允许重试：${current.status}`)
        }
        return {
          ...current,
          status: 'IN_PROGRESS',
          attempt: current.attempt + 1,
          activeAssignmentId: assignment.assignmentId,
          activeStepId: step?.id ?? current.activeStepId,
          blockedReason: undefined,
          revision: current.revision + 1,
          updatedAt: now,
        }
      })
      const isolation = await this.deps.isolation.acquire({
        ticketId: ticket.ticketId,
        assignmentId: assignment.assignmentId,
        sessionId,
        projectRoot: ticket.projectRoot,
        intent: reviewStep ? 'read' : ticket.stage === 'testing' ? 'test' : 'write',
      })
      await this.store.updateSession(sessionId, current => ({ ...current, isolationId: isolation.isolationId, executionRoot: isolation.executionRoot }))
      await this.store.updateAssignment(assignment.assignmentId, current => ({ ...current, isolationId: isolation.isolationId }))
      await this.runtime.ensureSession({
        sessionId,
        projectRoot: isolation.executionRoot,
        preset: agent.preset,
        permission,
        title: `${ticket.title} · ${ticket.stage} · 重试 ${assignment.attempt + 1}`,
        roleText: rolePrompt(),
      })
      this.policy.register({ sessionId, ticketId: ticket.ticketId, assignmentId: assignment.assignmentId, agentId: agent.agentId, role: 'worker', preset: agent.preset })
      const prompt = `${this.deps.workerPrompt(ticket, assignment.assignmentId, agent.name, mode, permission)}\n\n这是同一 Ticket 的第 ${assignment.attempt + 1} 次执行，请继续完成未完成的工作。`
      await this.deps.writeArtifacts(ticket, assignment.assignmentId, prompt)
      await this.deps.deliver(ticket.ticketId, sessionId, prompt, {
        ticketId: ticket.ticketId,
        assignmentId: assignment.assignmentId,
        form: 'assignment',
        id: `sa:assignment:${assignment.assignmentId}:${sessionId}`,
      })
      await this.store.updateSession(sessionId, current => {
        if (current.status !== 'STARTING') throw new Error('重试 Session 已离开启动状态')
        return { ...current, status: 'RUNNING' }
      })
      const runningAt = new Date().toISOString()
      await this.store.appendEvent(ticket.ticketId, 'assignment.retried', `重试 Session ${sessionId}`)
      // Assignment RUNNING is the retry commit marker and is deliberately the last durable write.
      await this.store.updateAssignment(assignment.assignmentId, current => {
        if (current.status !== 'DISPATCHING' || current.currentSessionId !== sessionId) {
          throw new Error('Assignment 重试所有权已变化，拒绝提交 RUNNING')
        }
        return { ...current, status: 'RUNNING', startedAt: runningAt, deadlineAt: deadlineFrom(runningAt, timeoutMinutes), endedAt: undefined, endReason: undefined }
      })
    } catch (error) {
      await this.failDispatch(ticket, assignment, session, error)
      throw error
    }
  }

  /**
   * Compensate only the dispatch attempt that still owns the Ticket.
   * Best-effort writes retain audit rows and leave any later Assignment untouched.
   */
  private async failDispatch(ticket: TicketRecord, assignment: AssignmentRecord, session: SessionRecord, error: unknown): Promise<void> {
    const now = new Date().toISOString()
    const message = error instanceof Error ? error.message : String(error)
    const reason = `启动失败：${message}`
    const persistedSession = this.store.session(session.sessionId)

    if (persistedSession && (persistedSession.status === 'STARTING' || persistedSession.status === 'RUNNING')) {
      await this.store.updateSession(session.sessionId, current => (
        current.status === 'STARTING' || current.status === 'RUNNING'
          ? { ...current, status: 'FAILED', endedAt: now, error: message }
          : current
      )).catch(() => undefined)
      await this.runtime.cancel(session.sessionId).catch(() => undefined)
    }
    if (typeof this.policy.unregister === 'function') this.policy.unregister(session.sessionId)

    const persistedAssignment = this.store.assignment(assignment.assignmentId)
    const ownsAttempt = Boolean(persistedAssignment && (
      persistedAssignment.currentSessionId === session.sessionId
      || (!persistedAssignment.currentSessionId && persistedAssignment.attempt === assignment.attempt)
    ))
    if (persistedAssignment && ownsAttempt
      && (persistedAssignment.status === 'DISPATCHING'
        || (persistedAssignment.status === 'RUNNING' && persistedAssignment.currentSessionId === session.sessionId))) {
      await this.store.updateAssignment(assignment.assignmentId, current => (
        current.status === 'DISPATCHING'
          || (current.status === 'RUNNING' && current.currentSessionId === session.sessionId)
          ? { ...current, status: 'ENDED', endReason: 'FAILED', endedAt: now }
          : current
      )).catch(() => undefined)
    }

    // Never block a Ticket that has been handed to another Assignment or overwrite a terminal state.
    const currentTicket = this.store.ticket(ticket.ticketId)
    if (ownsAttempt && currentTicket?.activeAssignmentId === assignment.assignmentId
      && (currentTicket.status === 'ASSIGNED' || currentTicket.status === 'IN_PROGRESS')) {
      await this.store.updateTicket(ticket.ticketId, current => (
        current.activeAssignmentId === assignment.assignmentId
          && (current.status === 'ASSIGNED' || current.status === 'IN_PROGRESS')
          ? { ...current, status: 'BLOCKED', blockedReason: reason, revision: current.revision + 1, updatedAt: now }
          : current
      )).catch(() => undefined)
    }

    // A lease may exist even when its isolationId could not be persisted on Session.
    const isolationIds = new Set<string>()
    if (persistedSession?.isolationId) isolationIds.add(persistedSession.isolationId)
    for (const lease of this.store.isolations(ticket.ticketId)) {
      if (lease.assignmentId === assignment.assignmentId && lease.sessionId === session.sessionId && lease.status === 'leased') {
        isolationIds.add(lease.isolationId)
      }
    }
    for (const isolationId of isolationIds) {
      await this.deps.isolation.release(isolationId, reason, true).catch(() => undefined)
    }

    if (persistedAssignment || persistedSession) {
      const eventMessage = `${assignment.assignmentId}: ${message}`
      const alreadyRecorded = this.store.events(ticket.ticketId).some(event =>
        event.type === 'assignment.failed' && event.message === eventMessage)
      if (!alreadyRecorded) await this.store.appendEvent(ticket.ticketId, 'assignment.failed', eventMessage).catch(() => undefined)
    }
  }
}
