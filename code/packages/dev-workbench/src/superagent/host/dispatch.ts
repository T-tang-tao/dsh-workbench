import { randomUUID } from 'node:crypto'
import { versionSeedCommit } from './git.ts'
import { strictStepAgent } from './composition-preview.ts'
import { REVIEWER_AGENT, REVIEWER_PRESET, TEST_DEVELOPMENT_AGENT, pickAgent, pickAgentForStep, stepReviewTarget } from './agents.ts'
import type { PolicyEngine } from './policy.ts'
import { currentStep } from './plan.ts'
import type { AssignmentRequirementScope, PlanStep } from '../shared/api.ts'
import { rolePrompt, type WorkerPromptResult } from './prompts.ts'
import { withComposedHash } from './promptPack.ts'
import type { Runtime } from './runtime.ts'
import { versionWriteScope, type ExecutionIsolationManager } from './isolation.ts'
import type { StopCoordinator } from './stop.ts'
import type { AssignmentRecord, SessionRecord, TicketRecord } from './schema.ts'
import type { Store } from './store.ts'
import type { WorkbenchToolScope } from '../../shared/ports.ts'
import { assertTicketDependenciesCompleted } from './ticket-dependencies.ts'
import { TECHNICAL_AUDIT } from './technical-audit.ts'
import { isTestDevelopmentStep } from './test-development.ts'

export type RetryMode = 'new-session' | 'reassign' | 'resume'

/** 重试前的旧执行停止/隔离释放未确认：失败关闭，不创建新 Session。 */
export class RetryStopUnconfirmedError extends Error {
  readonly code = 'RETRY_STOP_UNCONFIRMED'

  constructor(message: string) {
    super(message)
    this.name = 'RetryStopUnconfirmedError'
  }
}

function deadlineFrom(now: string, timeoutMinutes: number): string {
  return new Date(Date.parse(now) + timeoutMinutes * 60_000).toISOString()
}

function scenarioAgent(ticket: TicketRecord, agents: ReturnType<Store['agents']>, step?: PlanStep) {
  if (!step) return undefined
  const agent = strictStepAgent(agents, step)
  const saved = ticket.scenarioComposition?.steps.find(item => item.stepId === step.id)
  // Only current Host review policy may add an independent review after confirmation.
  return saved ? agent?.agentId === saved.agentId && agent.preset === saved.preset ? agent : undefined
    : step.role === 'review' ? agent : undefined
}

type DispatchPrompt = WorkerPromptResult & Pick<SessionRecord, 'integrationDirectory'>

export interface DispatchDeps {
  store: Store
  policy: PolicyEngine
  runtime: Runtime
  isolation: ExecutionIsolationManager
  /** 统一停止协议；缺失时退回旧的 cancel 补偿（兼容旧 Runtime 与测试替身）。 */
  stops?: StopCoordinator
  revalidate(ticket: TicketRecord): Promise<void>
  captureWorkbenchScope?(ticket: TicketRecord): Promise<WorkbenchToolScope | undefined>
  versionSourceRoot?(ticket: TicketRecord): Promise<string>
  captureRequirements?(ticket:TicketRecord):Promise<AssignmentRequirementScope|undefined>
  assertRequirements?(ticket:TicketRecord,assignment:AssignmentRecord):Promise<void>
  instruction(ticket: TicketRecord): string
  workerPrompt(ticket: TicketRecord, assignmentId: string, agentName: string, mode: string | undefined, permission: string, executionRoot: string): DispatchPrompt | Promise<DispatchPrompt>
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

  async dispatch(ticket: TicketRecord, queuedAt = ticket.queuedAt): Promise<void> {
    const preparedAt = new Date().toISOString()
    assertTicketDependenciesCompleted(ticket, id => this.store.ticket(id))
    await this.deps.revalidate(ticket)
    const workbenchScope = await this.deps.captureWorkbenchScope?.(ticket)
    const requirementScope=await this.deps.captureRequirements?.(ticket)
    const step = currentStep(ticket)
    const reviewStep = step?.role === 'review'
    const audit = ticket.kind === TECHNICAL_AUDIT
    if (audit && (!ticket.technicalAudit || ticket.stage !== 'analysis' || step?.role !== 'execute')) throw new Error('技术审计缺少有效的只读分析计划')
    const reviewTarget = reviewStep && step ? stepReviewTarget(step) : undefined
    const agents = this.store.agents()
    const agent = ticket.scenarioComposition
      ? scenarioAgent(ticket, agents, step)
      : step ? pickAgentForStep(agents, step) : pickAgent(agents, ticket.stage)
    if (!agent && reviewTarget) {
      const label = reviewTarget !== 'requirement' ? '代码' : '需求'
      throw new Error(`固定${label} Reviewer 未绑定：需要 ${REVIEWER_AGENT[reviewTarget]} / ${REVIEWER_PRESET[reviewTarget === 'requirement' ? 'requirement' : 'code']}，且 enabled、assignable`)
    }
    if (!agent) throw new Error(`没有可用的 Agent 执行阶段 ${ticket.stage}${step ? ` 的 ${step.role} 步骤` : ''}`)
    const testDevelopment = isTestDevelopmentStep(ticket, step)
    if (agent.agentId === TEST_DEVELOPMENT_AGENT.agentId && !testDevelopment) throw new Error('缺少已确认的测试开发步骤范围')
    const policy = this.store.policy(`policy-${ticket.ticketId}-1`) ?? this.policy.defaultTicketPolicy(ticket)
    const ceiling = reviewStep || audit || testDevelopment ? 'read-only' : this.policy.effectiveCeiling(policy)
    const now = new Date().toISOString()
    const timeoutMinutes = this.deps.timeoutMinutes(ticket)
    const attempt = Math.max(ticket.attempt, ...this.store.assignments(ticket.ticketId).map(item => item.attempt), 0) + 1
    const assignmentId = `asg-${ticket.ticketId}-${attempt}`
    const composition = ticket.scenarioComposition
    const scope = step && composition?.steps.find(item => item.stepId === step.id)
    const reviewScopes = step?.role === 'review' ? composition?.steps
      .filter(item => step.dependsOn?.includes(item.stepId)).flatMap(item => item.scenarioIds) ?? [] : []
    const scenarioExecution = composition?.planFingerprint && step ? {
      planFingerprint: composition.planFingerprint, stepId: step.id, agentId: agent.agentId, preset: agent.preset,
      scenarioIds: scope?.scenarioIds ?? (reviewScopes.length ? [...new Set(reviewScopes)] : composition.primaryScenarioIds),
    } : undefined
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
      ...(scenarioExecution ? { scenarioExecution } : {}),
      ...(requirementScope ? {requirementScope}:{}),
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
      hostEpoch: this.runtime.hostEpoch,
      ...(scenarioExecution ? { scenarioExecution } : {}),
    }
    // 准备阶段（Assignment → Ticket → Session → Session 关联）与执行阶段同属一个补偿范围：
    // 任意一次持久化失败都必须收口，不能把 Ticket 留在「有活动 Assignment、没有可用 Session」的中间态。
    try {
      await this.store.putAssignment(assignment)
      await this.store.updateTicket(ticket.ticketId, current => {
        if (current.activeAssignmentId) {
          const active = this.store.assignment(current.activeAssignmentId)
          if (active?.status === 'DISPATCHING' || active?.status === 'RUNNING') {
            throw new Error(`Ticket 已有活动 Assignment：${active.assignmentId}`)
          }
        }
        const allowedStatuses = assignment.role === 'review' ? ['READY', 'BLOCKED', 'REVIEW'] : ['READY', 'BLOCKED']
        if (!allowedStatuses.includes(current.status)) throw new Error(`Ticket 当前状态不允许派发：${current.status}`)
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
        return {
          ...current,
          sessionIds: current.sessionIds.includes(sessionId) ? current.sessionIds : [...current.sessionIds, sessionId],
          currentSessionId: sessionId,
        }
      })

      const sourceCheckoutPath = ticket.versionTarget ? await this.deps.versionSourceRoot?.(ticket) : undefined
      if (ticket.versionTarget && !sourceCheckoutPath) throw new Error('版本任务没有已核实的源码仓库')
      const isolation = await this.deps.isolation.acquire({
        ticketId: ticket.ticketId,
        assignmentId,
        sessionId,
        projectRoot: ticket.projectRoot,
        ...(ticket.versionTarget && sourceCheckoutPath ? { sourceCheckoutPath, versionRepository: ticket.versionTarget.repository, seedCommit: await versionSeedCommit(sourceCheckoutPath, ticket.ticketId, ticket.versionTarget.integrationBranch, ticket.versionTarget.initialBaseCommit) } : {}),
        ...(ticket.versionTarget && !reviewStep && !audit && !testDevelopment && ticket.stage !== 'testing' ? { gitScope: versionWriteScope(ticket.ticketId, ticket.versionTarget.repository) } : {}),
        intent: reviewStep || audit || testDevelopment ? 'read' : ticket.stage === 'testing' ? 'test' : 'write',
      })
      const executionRoot = audit ? isolation.dataRoot : isolation.executionRoot
      await this.store.updateSession(sessionId, current => ({ ...current, isolationId: isolation.isolationId, executionRoot }))
      await this.store.updateAssignment(assignmentId, current => ({ ...current, isolationId: isolation.isolationId }))
      await this.deps.assertRequirements?.(ticket,assignment)
      await this.runtime.ensureSession({
        sessionId,
        projectRoot: executionRoot,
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
        workbenchScope,
      })
      const composed = await this.deps.workerPrompt(ticket, assignmentId, agent.name, undefined, ceiling, executionRoot)
      const prompt = composed.text
      await this.store.updateSession(sessionId, current => ({
        ...current,
        integrationDirectory: composed.integrationDirectory,
        promptTrace: withComposedHash(composed.trace, prompt),
      }))
      await this.deps.writeArtifacts(ticket, assignmentId, prompt)
      await this.deps.assertRequirements?.(ticket,assignment)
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
      // Assignment RUNNING 是派发提交标记，必须最后落盘：之前的任何写入失败都走补偿，不会留下「运行中但未提交」的分派。
      await this.store.updateAssignment(assignmentId, current => {
        if (current.status !== 'DISPATCHING' || current.currentSessionId !== sessionId) {
          throw new Error('Assignment 派发所有权已变化，拒绝提交 RUNNING')
        }
        return {
          ...current,
          status: 'RUNNING',
          startedAt: runningAt,
          dispatchTimings: [...(current.dispatchTimings ?? []), { queuedAt, preparedAt, confirmedAt: runningAt }],
          deadlineAt: deadlineFrom(runningAt, timeoutMinutes),
        }
      })
    } catch (error) {
      await this.failDispatch(ticket, assignment, session, error)
      throw error
    }
  }

  async relaunch(ticket: TicketRecord, assignment: AssignmentRecord, mode: RetryMode): Promise<void> {
    // 并发重试与排队重试可能在拿到旧快照后才进入这里：先按当前台账重新校验所有权，
    // 避免第二次重试停掉第一次刚创建的新 Session。
    const liveAssignment = this.store.assignment(assignment.assignmentId)
    if (!liveAssignment) throw new Error('原 Assignment 不存在')
    if (liveAssignment.status === 'DISPATCHING' || liveAssignment.status === 'RUNNING') {
      throw new Error('Assignment 已有活动 Session，拒绝重复重试')
    }
    const liveTicket = this.store.ticket(ticket.ticketId) ?? ticket
    if (liveTicket.activeAssignmentId === assignment.assignmentId
      && (liveTicket.status === 'ASSIGNED' || liveTicket.status === 'IN_PROGRESS')) {
      throw new Error('Ticket 已在执行，拒绝重复重试')
    }
    assignment = liveAssignment
    ticket = liveTicket
    const queuedAt = ticket.queuedAt
    const preparedAt = new Date().toISOString()
    assertTicketDependenciesCompleted(ticket, id => this.store.ticket(id))
    if (ticket.versionTarget) await this.deps.revalidate(ticket)
    const workbenchScope = await this.deps.captureWorkbenchScope?.(ticket)
    await this.deps.assertRequirements?.(ticket,assignment)
    await this.stopPreviousExecution(ticket, assignment)
    const step = assignment.stepId ? ticket.plan.find(item => item.id === assignment.stepId) : undefined
    const reviewStep = assignment.role === 'review' || step?.role === 'review'
    const audit = ticket.kind === TECHNICAL_AUDIT
    if (audit && (!ticket.technicalAudit || ticket.stage !== 'analysis' || !step || step.role !== 'execute' || reviewStep)) throw new Error('技术审计缺少有效的只读分析计划')
    let agent = this.store.agent(assignment.agentId)
    if (ticket.scenarioComposition) {
      const exact = scenarioAgent(ticket, this.store.agents(), step)
      if (!step || !exact || exact.agentId !== assignment.agentId || step.stage !== ticket.stage) {
        throw new Error('原场景步骤的 Agent 或执行阶段已失效')
      }
    }
    if (reviewStep) {
      if (!step || step.role !== 'review') throw new Error('审核分派没有关联审核步骤')
      if (assignment.stage !== ticket.stage || step.stage !== ticket.stage) {
        throw new Error('审核分派、步骤与任务单阶段不一致')
      }
      const target = stepReviewTarget(step)
      agent = this.store.agent(REVIEWER_AGENT[target])
      if (!agent || !agent.enabled || !agent.assignable) throw new Error('固定审核 Agent 不可用')
      if (agent.preset !== REVIEWER_PRESET[target === 'requirement' ? 'requirement' : 'code']) throw new Error('固定审核 Agent 的 Preset 配置不一致')
      assignment = await this.store.updateAssignment(assignment.assignmentId, current => ({
        ...current,
        agentId: agent!.agentId,
        stage: ticket.stage,
        stepId: step.id,
        role: 'review',
      }))
    }
    if (!agent) throw new Error('原 Assignment 的 Agent 不存在')
    const testDevelopment = isTestDevelopmentStep(ticket, step)
    if (agent.agentId === TEST_DEVELOPMENT_AGENT.agentId && !testDevelopment) throw new Error('缺少已确认的测试开发步骤范围')
    const policy = this.store.policy(`policy-${ticket.ticketId}-1`) ?? this.policy.defaultTicketPolicy(ticket)
    const now = new Date().toISOString()
    const timeoutMinutes = this.deps.timeoutMinutes(ticket)
    const permission = reviewStep || audit || testDevelopment ? 'read-only' : this.policy.effectiveCeiling(policy)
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
      hostEpoch: this.runtime.hostEpoch,
      ...(assignment.scenarioExecution ? { scenarioExecution: assignment.scenarioExecution } : {}),
    }
    // 重试的准备阶段同样整体进补偿范围：Session、隔离释放、Assignment 与 Ticket 的写入
    // 任意一步失败，都要回到 BLOCKED 并留下审计事件，而不是停在「IN_PROGRESS 无可用会话」。
    try {
      await this.store.putSession(session)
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
        if (!['BLOCKED', 'REVIEW', 'ASSIGNED', 'IN_PROGRESS'].includes(current.status)) {
          throw new Error(`Ticket 当前状态不允许重试：${current.status}`)
        }
        return {
          ...current,
          status: 'IN_PROGRESS',
          attempt: current.attempt + 1,
          activeAssignmentId: assignment.assignmentId,
          activeStepId: step?.id ?? current.activeStepId,
          plan: step ? current.plan.map(item => item.id === step.id ? { ...item, status: 'RUNNING' as const, agentId: assignment.agentId } : item) : current.plan,
          stages: current.stages.map(item => item.name === current.stage ? { ...item, status: 'RUNNING' as const, assignmentId: assignment.assignmentId } : item),
          queuedAt: undefined,
          queuedRetry: undefined,
          blockedReason: undefined,
          revision: current.revision + 1,
          updatedAt: now,
        }
      })
      const sourceCheckoutPath = ticket.versionTarget ? await this.deps.versionSourceRoot?.(ticket) : undefined
      if (ticket.versionTarget && !sourceCheckoutPath) throw new Error('版本任务没有已核实的源码仓库')
      const isolation = await this.deps.isolation.acquire({
        ticketId: ticket.ticketId,
        assignmentId: assignment.assignmentId,
        sessionId,
        projectRoot: ticket.projectRoot,
        ...(ticket.versionTarget && sourceCheckoutPath ? { sourceCheckoutPath, versionRepository: ticket.versionTarget.repository, seedCommit: await versionSeedCommit(sourceCheckoutPath, ticket.ticketId, ticket.versionTarget.integrationBranch, ticket.versionTarget.initialBaseCommit) } : {}),
        ...(ticket.versionTarget && !reviewStep && !audit && !testDevelopment && ticket.stage !== 'testing' ? { gitScope: versionWriteScope(ticket.ticketId, ticket.versionTarget.repository) } : {}),
        intent: reviewStep || audit || testDevelopment ? 'read' : ticket.stage === 'testing' ? 'test' : 'write',
      })
      const executionRoot = audit ? isolation.dataRoot : isolation.executionRoot
      await this.store.updateSession(sessionId, current => ({ ...current, isolationId: isolation.isolationId, executionRoot }))
      await this.store.updateAssignment(assignment.assignmentId, current => ({ ...current, isolationId: isolation.isolationId }))
      await this.runtime.ensureSession({
        sessionId,
        projectRoot: executionRoot,
        preset: agent.preset,
        permission,
        title: `${ticket.title} · ${ticket.stage} · 重试 ${assignment.attempt + 1}`,
        roleText: rolePrompt(),
      })
      this.policy.register({ sessionId, ticketId: ticket.ticketId, assignmentId: assignment.assignmentId, agentId: agent.agentId, role: 'worker', preset: agent.preset, workbenchScope })
      const composed = await this.deps.workerPrompt(ticket, assignment.assignmentId, agent.name, mode, permission, executionRoot)
      const prompt = `${composed.text}\n\n这是同一 Ticket 的第 ${assignment.attempt + 1} 次执行，请继续完成未完成的工作。`
      await this.store.updateSession(sessionId, current => ({
        ...current,
        integrationDirectory: composed.integrationDirectory,
        promptTrace: withComposedHash(composed.trace, prompt),
      }))
      await this.deps.writeArtifacts(ticket, assignment.assignmentId, prompt)
      await this.deps.assertRequirements?.(ticket,assignment)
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
      // Assignment RUNNING 同样是重试提交标记，最后落盘；失败由补偿统一收口。
      await this.store.updateAssignment(assignment.assignmentId, current => {
        if (current.status !== 'DISPATCHING' || current.currentSessionId !== sessionId) {
          throw new Error('Assignment 重试所有权已变化，拒绝提交 RUNNING')
        }
        return {
          ...current,
          status: 'RUNNING',
          startedAt: runningAt,
          dispatchTimings: [...(current.dispatchTimings ?? []), { queuedAt, preparedAt, confirmedAt: runningAt }],
          deadlineAt: deadlineFrom(runningAt, timeoutMinutes),
          endedAt: undefined,
          endReason: undefined,
        }
      })
    } catch (error) {
      await this.failDispatch(ticket, assignment, session, error, '重试启动失败')
      throw error
    }
  }

  /**
   * 重试的失败关闭前置条件：旧执行必须确认停止，旧隔离必须确认释放。
   * 任一条件不满足都写 Ticket BLOCKED + `RETRY_STOP_UNCONFIRMED`，不创建新 Session。
   */
  async stopPreviousExecution(ticket: TicketRecord, assignment: AssignmentRecord): Promise<void> {
    const sessionId = assignment.currentSessionId ?? assignment.sessionIds.at(-1)
    const fail = async (detail: string): Promise<never> => {
      const message = `RETRY_STOP_UNCONFIRMED：${detail}`
      const at = new Date().toISOString()
      await this.store.updateTicket(ticket.ticketId, current => {
        if (current.activeAssignmentId && current.activeAssignmentId !== assignment.assignmentId) return current
        return {
          ...current,
          status: 'BLOCKED',
          queuedAt: undefined,
          blockedReason: message.slice(0, 500),
          revision: current.revision + 1,
          updatedAt: at,
        }
      }).catch(() => undefined)
      await this.store.appendEvent(ticket.ticketId, 'ticket.retry-blocked', message).catch(() => undefined)
      throw new RetryStopUnconfirmedError(message)
    }

    if (sessionId) {
      if (!this.deps.stops) return fail('Runtime 缺少统一停止协议，无法确认旧执行已停止')
      let result
      try {
        result = await this.deps.stops.stop({
          sessionId,
          assignmentId: assignment.assignmentId,
          ticketId: ticket.ticketId,
          reason: '重试前确认旧执行停止',
          requestedBy: 'retry',
          retry: true,
          requireConfirmation: true,
        })
      } catch (error) {
        return fail(`旧执行停止请求失败：${error instanceof Error ? error.message : String(error)}`)
      }
      if (result.state !== 'confirmed') {
        return fail(`旧执行停止未确认（${result.outcome.kind}）`)
      }
    } else {
      try {
        await this.deps.isolation.releaseForAssignment(assignment.assignmentId, '重试前释放无 Session 的旧隔离')
      } catch (error) {
        return fail(`旧隔离释放失败：${error instanceof Error ? error.message : String(error)}`)
      }
    }

    const unresolved = this.store.isolations(ticket.ticketId).filter(item =>
      (item.assignmentId === assignment.assignmentId || (sessionId !== undefined && item.sessionId === sessionId))
      && (item.status === 'leased' || item.status === 'failed'))
    if (unresolved.length > 0) {
      return fail(`旧隔离未确认释放：${unresolved.map(item => item.isolationId).join('、')}`)
    }
  }

  /**
   * 只补偿仍然拥有本次 Ticket/Session 的派发尝试。
   * 所有写入保持幂等：已结束的记录不覆盖，被后续 Assignment 接管的 Ticket 不回退。
   */
  private async failDispatch(
    ticket: TicketRecord,
    assignment: AssignmentRecord,
    session: SessionRecord,
    error: unknown,
    blockedPrefix = '启动失败',
  ): Promise<void> {
    const now = new Date().toISOString()
    const message = error instanceof Error ? error.message : String(error)
    const reason = `${blockedPrefix}：${message}`
    const persistedSession = this.store.session(session.sessionId)

    if (persistedSession && ['STARTING', 'RUNNING'].includes(persistedSession.status)) {
      await this.store.updateSession(session.sessionId, current =>
        ['STARTING', 'RUNNING'].includes(current.status)
          ? { ...current, status: 'FAILED', endedAt: now, error: message }
          : current).catch(() => undefined)
      const stopping = this.deps.stops?.stop({
        sessionId: session.sessionId,
        assignmentId: assignment.assignmentId,
        ticketId: ticket.ticketId,
        reason: `${blockedPrefix}：${message}`,
        requestedBy: 'dispatch-failure',
      })
      if (stopping) await stopping
      else await this.runtime.cancel(session.sessionId).catch(() => undefined)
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
      await this.store.updateAssignment(assignment.assignmentId, current =>
        current.status === 'DISPATCHING'
          || (current.status === 'RUNNING' && current.currentSessionId === session.sessionId)
          ? { ...current, status: 'ENDED', endReason: 'FAILED', endedAt: now }
          : current).catch(() => undefined)
    }

    // 只回退到 BLOCKED 当 Ticket 仍由这次尝试持有；已被接管或已结束的票据不覆盖。
    const currentTicket = this.store.ticket(ticket.ticketId)
    if (ownsAttempt && currentTicket?.activeAssignmentId === assignment.assignmentId
      && ['ASSIGNED', 'IN_PROGRESS'].includes(currentTicket.status)) {
      await this.store.updateTicket(ticket.ticketId, current =>
        current.activeAssignmentId === assignment.assignmentId
          && ['ASSIGNED', 'IN_PROGRESS'].includes(current.status)
          ? { ...current, status: 'BLOCKED', blockedReason: reason, revision: current.revision + 1, updatedAt: now,
            plan: current.plan.map(item => item.id === assignment.stepId && item.status === 'RUNNING' ? { ...item, status: 'FAILED' as const } : item),
            stages: current.stages.map(item => item.name === assignment.stage && item.assignmentId === assignment.assignmentId && item.status === 'RUNNING' ? { ...item, status: 'FAILED' as const } : item),
          }
          : current).catch(() => undefined)
    }

    // 隔离可能已创建但 isolationId 尚未落到 Session，按 Assignment + Session 精确认领后释放。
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

    await this.store.appendEvent(ticket.ticketId, 'assignment.failed', message).catch(() => undefined)
  }
}
