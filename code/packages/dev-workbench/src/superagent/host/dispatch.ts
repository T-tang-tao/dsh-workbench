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

  async dispatch(ticket: TicketRecord): Promise<void> {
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
    const assignmentId = `asg-${ticket.ticketId}-${ticket.attempt + 1}`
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
      attempt: ticket.attempt + 1,
      createdAt: now,
      deadlineAt: deadlineFrom(now, timeoutMinutes),
    }
    const sessionId = `sa-worker-${ticket.ticketId}-${assignment.attempt}-${Date.now().toString(36)}`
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
    // 准备阶段（Assignment → Ticket → Session → Session 关联）与执行阶段同属一个补偿范围：
    // 任意一次持久化失败都必须收口，不能把 Ticket 留在「有活动 Assignment、没有可用 Session」的中间态。
    try {
      await this.store.putAssignment(assignment)
      await this.store.updateTicket(ticket.ticketId, current => ({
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
      }))
      await this.store.putSession(session)
      await this.store.updateAssignment(assignmentId, current => ({ ...current, sessionIds: [...current.sessionIds, sessionId], currentSessionId: sessionId }))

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
      await this.store.updateSession(sessionId, current => ({ ...current, status: 'RUNNING' }))
      const runningAt = new Date().toISOString()
      await this.store.updateAssignment(assignmentId, current => ({
        ...current,
        status: 'RUNNING',
        startedAt: runningAt,
        deadlineAt: deadlineFrom(runningAt, timeoutMinutes),
      }))
      await this.store.updateTicket(ticket.ticketId, current => ({
        ...current,
        status: 'IN_PROGRESS',
        queuedAt: undefined,
        revision: current.revision + 1,
        updatedAt: new Date().toISOString(),
      }))
      await this.store.appendEvent(ticket.ticketId, 'assignment.started', `${agent.name}（${sessionId}）开始执行 ${ticket.stage}`)
    } catch (error) {
      await this.failDispatch(ticket, assignment, session, error)
      throw error
    }
  }

  async relaunch(ticket: TicketRecord, assignment: AssignmentRecord, mode: RetryMode): Promise<void> {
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
      assignment = await this.store.updateAssignment(assignment.assignmentId, current => ({
        ...current,
        agentId: agent!.agentId,
        stage: ticket.stage,
        stepId: step.id,
        role: 'review',
      }))
    }
    if (!agent) throw new Error('原 Assignment 的 Agent 不存在')
    const policy = this.store.policy(`policy-${ticket.ticketId}-1`) ?? this.policy.defaultTicketPolicy(ticket)
    const now = new Date().toISOString()
    const timeoutMinutes = this.deps.timeoutMinutes(ticket)
    const permission = reviewStep ? 'read-only' : this.policy.effectiveCeiling(policy)
    const sessionId = `sa-worker-${ticket.ticketId}-${assignment.attempt + 1}-${Date.now().toString(36)}`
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
    // 重试的准备阶段同样整体进补偿范围：Session、隔离释放、Assignment 与 Ticket 的写入
    // 任意一步失败，都要回到 BLOCKED 并留下审计事件，而不是停在「IN_PROGRESS 无可用会话」。
    try {
      await this.store.putSession(session)
      await this.deps.isolation.releaseForAssignment(assignment.assignmentId, '重试前释放旧执行隔离').catch(() => undefined)
      await this.store.updateAssignment(assignment.assignmentId, current => ({
        ...current,
        status: 'DISPATCHING',
        sessionIds: [...current.sessionIds, sessionId],
        currentSessionId: sessionId,
        deadlineAt: deadlineFrom(now, timeoutMinutes),
        endedAt: undefined,
        endReason: undefined,
      }))
      await this.store.updateTicket(ticket.ticketId, current => ({ ...current, status: 'IN_PROGRESS', attempt: current.attempt + 1, activeAssignmentId: assignment.assignmentId, activeStepId: step?.id ?? current.activeStepId, blockedReason: undefined, revision: current.revision + 1, updatedAt: now }))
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
      await this.store.updateSession(sessionId, current => ({ ...current, status: 'RUNNING' }))
      const runningAt = new Date().toISOString()
      await this.store.updateAssignment(assignment.assignmentId, current => ({
        ...current,
        status: 'RUNNING',
        startedAt: runningAt,
        deadlineAt: deadlineFrom(runningAt, timeoutMinutes),
        endedAt: undefined,
        endReason: undefined,
      }))
      await this.store.appendEvent(ticket.ticketId, 'assignment.retried', `重试 Session ${sessionId}`)
    } catch (error) {
      // 失败原因展示给用户：只留 message，不把 Error: 前缀写进票据与会话。
      const message = error instanceof Error ? error.message : String(error)
      await this.store.updateSession(sessionId, current =>
        ['STARTING', 'RUNNING'].includes(current.status)
          ? { ...current, status: 'FAILED', endedAt: now, error: message }
          : current).catch(() => undefined)
      await this.store.updateAssignment(assignment.assignmentId, current =>
        ['DISPATCHING', 'RUNNING'].includes(current.status)
          ? { ...current, status: 'ENDED', endReason: 'FAILED', endedAt: now }
          : current).catch(() => undefined)
      await this.store.updateTicket(ticket.ticketId, current =>
        ['ASSIGNED', 'IN_PROGRESS'].includes(current.status)
          ? { ...current, status: 'BLOCKED', blockedReason: `重试启动失败：${message}`, revision: current.revision + 1, updatedAt: now }
          : current).catch(() => undefined)
      await this.store.appendEvent(ticket.ticketId, 'assignment.failed', message).catch(() => undefined)
      throw error
    }
  }

  private async failDispatch(ticket: TicketRecord, assignment: AssignmentRecord, session: SessionRecord, error: unknown): Promise<void> {
    const now = new Date().toISOString()
    const message = error instanceof Error ? error.message : String(error)
    // 幂等收口：只处理仍在派发中的记录，已进入 RUNNING/ENDED 的合法状态不覆盖。
    await this.store.updateSession(session.sessionId, current =>
      ['STARTING', 'RUNNING'].includes(current.status)
        ? { ...current, status: 'FAILED', endedAt: now, error: message }
        : current).catch(() => undefined)
    await this.store.updateAssignment(assignment.assignmentId, current =>
      ['DISPATCHING', 'RUNNING'].includes(current.status)
        ? { ...current, status: 'ENDED', endReason: 'FAILED', endedAt: now }
        : current).catch(() => undefined)
    await this.store.updateTicket(ticket.ticketId, current =>
      ['ASSIGNED', 'IN_PROGRESS'].includes(current.status)
        ? { ...current, status: 'BLOCKED', blockedReason: `启动失败：${message}`, revision: current.revision + 1, updatedAt: now }
        : current).catch(() => undefined)
    const isolationId = this.store.session(session.sessionId)?.isolationId
    if (isolationId) await this.deps.isolation.release(isolationId, `启动失败：${message}`, true).catch(() => undefined)
    await this.store.appendEvent(ticket.ticketId, 'assignment.failed', message)
  }
}
