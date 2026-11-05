import { pickAgent, pickAgentForStep } from './agents.ts'
import type { PolicyEngine } from './policy.ts'
import { currentStep } from './plan.ts'
import { rolePrompt } from './prompts.ts'
import type { Runtime } from './runtime.ts'
import type { AssignmentRecord, SessionRecord, TicketRecord } from './schema.ts'
import type { Store } from './store.ts'

export type RetryMode = 'new-session' | 'reassign' | 'resume'

export interface DispatchDeps {
  store: Store
  policy: PolicyEngine
  runtime: Runtime
  revalidate(ticket: TicketRecord): Promise<void>
  instruction(ticket: TicketRecord): string
  workerPrompt(ticket: TicketRecord, assignmentId: string, agentName: string, mode?: string): string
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
    const agent = step
      ? pickAgentForStep(this.store.agents(), step)
      : pickAgent(this.store.agents(), ticket.stage)
    if (!agent) throw new Error(`没有可用的 Agent 执行阶段 ${ticket.stage}${step ? ` 的 ${step.role} 步骤` : ''}`)
    const reviewStep = step?.role === 'review'
    const policy = this.store.policy(`policy-${ticket.ticketId}-1`) ?? this.policy.defaultTicketPolicy(ticket)
    const ceiling = reviewStep ? 'read-only' : this.policy.effectiveCeiling(policy)
    const now = new Date().toISOString()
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
    }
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
    await this.store.putSession(session)
    await this.store.updateAssignment(assignmentId, current => ({ ...current, sessionIds: [...current.sessionIds, sessionId], currentSessionId: sessionId }))

    try {
      await this.runtime.ensureSession({
        sessionId,
        projectRoot: ticket.projectRoot,
        preset: agent.preset,
        permission: ceiling,
        title: `${ticket.title} · ${ticket.stage}`,
        roleText: rolePrompt(ticket, ceiling),
      })
      this.policy.register({
        sessionId,
        ticketId: ticket.ticketId,
        assignmentId,
        agentId: agent.agentId,
        role: 'worker',
        preset: agent.preset,
      })
      const prompt = this.deps.workerPrompt(ticket, assignmentId, agent.name)
      await this.deps.writeArtifacts(ticket, assignmentId, prompt)
      await this.deps.deliver(ticket.ticketId, sessionId, prompt, {
        ticketId: ticket.ticketId,
        assignmentId,
        form: 'assignment',
        id: `sa:assignment:${assignmentId}:${sessionId}`,
      })
      await this.store.updateSession(sessionId, current => ({ ...current, status: 'RUNNING' }))
      await this.store.updateAssignment(assignmentId, current => ({ ...current, status: 'RUNNING', startedAt: now }))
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
    const agent = this.store.agent(assignment.agentId)
    if (!agent) throw new Error('原 Assignment 的 Agent 不存在')
    const policy = this.store.policy(`policy-${ticket.ticketId}-1`) ?? this.policy.defaultTicketPolicy(ticket)
    const now = new Date().toISOString()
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
    await this.store.putSession(session)
    await this.store.updateAssignment(assignment.assignmentId, current => ({ ...current, status: 'DISPATCHING', sessionIds: [...current.sessionIds, sessionId], currentSessionId: sessionId, endedAt: undefined, endReason: undefined }))
    await this.store.updateTicket(ticket.ticketId, current => ({ ...current, status: 'IN_PROGRESS', attempt: current.attempt + 1, activeAssignmentId: assignment.assignmentId, blockedReason: undefined, revision: current.revision + 1, updatedAt: now }))
    try {
      await this.runtime.ensureSession({
        sessionId,
        projectRoot: ticket.projectRoot,
        preset: agent.preset,
        permission: this.policy.effectiveCeiling(policy),
        title: `${ticket.title} · ${ticket.stage} · 重试 ${assignment.attempt + 1}`,
        roleText: rolePrompt(ticket, this.policy.effectiveCeiling(policy)),
      })
      this.policy.register({ sessionId, ticketId: ticket.ticketId, assignmentId: assignment.assignmentId, agentId: agent.agentId, role: 'worker', preset: agent.preset })
      const prompt = `${this.deps.workerPrompt(ticket, assignment.assignmentId, agent.name, mode)}\n\n这是同一 Ticket 的第 ${assignment.attempt + 1} 次执行，请继续完成未完成的工作。`
      await this.deps.writeArtifacts(ticket, assignment.assignmentId, prompt)
      await this.deps.deliver(ticket.ticketId, sessionId, prompt, {
        ticketId: ticket.ticketId,
        assignmentId: assignment.assignmentId,
        form: 'assignment',
        id: `sa:assignment:${assignment.assignmentId}:${sessionId}`,
      })
      await this.store.updateSession(sessionId, current => ({ ...current, status: 'RUNNING' }))
      await this.store.updateAssignment(assignment.assignmentId, current => ({ ...current, status: 'RUNNING', startedAt: now }))
      await this.store.appendEvent(ticket.ticketId, 'assignment.retried', `重试 Session ${sessionId}`)
    } catch (error) {
      await this.store.updateSession(sessionId, current => ({ ...current, status: 'FAILED', endedAt: now, error: String(error) })).catch(() => undefined)
      await this.store.updateAssignment(assignment.assignmentId, current => ({ ...current, status: 'ENDED', endReason: 'FAILED', endedAt: now })).catch(() => undefined)
      await this.store.updateTicket(ticket.ticketId, current => ({ ...current, status: 'BLOCKED', blockedReason: `重试启动失败：${String(error)}`, revision: current.revision + 1, updatedAt: now })).catch(() => undefined)
      throw error
    }
  }

  private async failDispatch(ticket: TicketRecord, assignment: AssignmentRecord, session: SessionRecord, error: unknown): Promise<void> {
    const now = new Date().toISOString()
    const message = error instanceof Error ? error.message : String(error)
    await this.store.updateSession(session.sessionId, current => ({ ...current, status: 'FAILED', endedAt: now, error: message })).catch(() => undefined)
    await this.store.updateAssignment(assignment.assignmentId, current => ({ ...current, status: 'ENDED', endReason: 'FAILED', endedAt: now })).catch(() => undefined)
    await this.store.updateTicket(ticket.ticketId, current => ({ ...current, status: 'BLOCKED', blockedReason: `启动失败：${message}`, revision: current.revision + 1, updatedAt: now })).catch(() => undefined)
    await this.store.appendEvent(ticket.ticketId, 'assignment.failed', message)
  }
}
