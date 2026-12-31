import type { RequirementActivationReceiverPort } from '../../shared/ports.ts'
import { buildRequirementTrace } from './requirement-trace.ts'
import type { Context } from '@deepseek-ai/cordis'
import schema from '@deepseek-ai/schemastery'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import type {} from '@deepseek-ai/dsh-storage-domain'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-api-gateway'
import type {} from '../shared/errors.ts'
import { DecisionRejection } from './human-decision.ts'
import type {
  AgentView, ApprovalView, AssetDetailView, CapabilityView, AssignmentView, AttachContextInput, Autonomy, BoardView, CreateTicketInput, EvalView, EventView, MandateView, ScenarioReplanInput, ScenarioReplanPreview, ScenarioSourceKind, ScenarioSourceOption, ScenarioTicketPreview,
  PlanStep, ProjectPolicy, ProjectWorkflow, PromptStateView, ReportInput, ReviewTargetKind, SavePromptsInput, StageName, SuperagentTeamView, SuperagentWorkspaceView, TicketDecisionContext, TicketDecisionInputV2, TicketDecisionResponse, TicketDetailView, SessionToolAuditView, TicketView, WorkbenchContextItem, MigrationCheckView, RunCenterView, RetryStopInput, RetryStopResult, WorkKickoffInput, WorkKickoffReceipt, WorkControlView, WorkControlBindResult, WorkScenarioDraft, VersionHandoffInput,
} from '../shared/api.ts'
import { DEFAULT_CONFIG, type SuperagentConfig } from './config.ts'
import { ChangeBus } from './events.ts'
import { callerSessionId } from './call-session.ts'
import { hostRemoteDenial, PolicyEngine, toolGuard } from './policy.ts'
import { Runtime } from './runtime.ts'
import type { AgentsPort, PermissionPresetsPort, SessionControllerPort, WorkspaceRegistryPort } from './runtime.ts'
import { superagentDomain } from './schema.ts'
import { SuperagentService } from './service.ts'
import { Store } from './store.ts'
import { WorkbenchAdapter } from './workbench.ts'
import { registerTools } from './tools.ts'
import { waitingOn } from './views.ts'
import { internalRegistry } from '../../shared/registry.ts'
import type { ContextCenterPort, LegacySuperagentExecutionSnapshot, RawSuperagent, RawWorkbench, SuperagentExecutionPort, WorkControlPort } from '../../shared/ports.ts'

export interface Config extends SuperagentConfig {}
export const Config: schema<any, Config> = schema.object({
  artifactsSubdir: schema.string().default(DEFAULT_CONFIG.artifactsSubdir).description('Ticket 产物目录，相对项目根目录'),
  maxConcurrentWorkers: schema.number().default(DEFAULT_CONFIG.maxConcurrentWorkers).description('同时执行的 Worker 数量，首期固定为 1'),
  defaultTimeoutMinutes: schema.number().default(DEFAULT_CONFIG.defaultTimeoutMinutes).description('执行超时时间（分钟）'),
  maxAttempts: schema.number().default(DEFAULT_CONFIG.maxAttempts).description('同一 Ticket 内单步骤的最大执行次数'),
  permissionCeiling: schema.union(['read-only', 'workspace-write', 'danger-full-access'] as const).default(DEFAULT_CONFIG.permissionCeiling).description('宿主允许的最高权限预设'),
  allowDangerFullAccess: schema.boolean().default(DEFAULT_CONFIG.allowDangerFullAccess).description('是否允许 danger-full-access（仍需人工逐次批准）'),
  strictNativeToolScope: schema.boolean().default(DEFAULT_CONFIG.strictNativeToolScope).description('严格工具范围：限制原生读写到当前租约，禁用通用命令和递归扫描；不是操作系统读沙箱'),
  promptMaxBytes: schema.number().default(DEFAULT_CONFIG.promptMaxBytes).description('派发提示词上限'),
  stopTimeoutMs: schema.number().default(DEFAULT_CONFIG.stopTimeoutMs).description('等待 Runtime 停止确认的上限（毫秒），超时进入 quarantine'),
  stopPollMs: schema.number().default(DEFAULT_CONFIG.stopPollMs).description('停止状态观察轮询间隔（毫秒）'),
  sessionsProcessScoped: schema.boolean().default(DEFAULT_CONFIG.sessionsProcessScoped).description('Agent Session 是否与 Host 进程同生命周期；开启后旧 epoch 的 absent 可判为已停止'),
})

export const name = 'superagent'
export const inject = ['storageDomain', 'tools', 'sessionController', 'workspaceRegistry', 'permissionPresets', 'agents']

declare module '@deepseek-ai/cordis' {
  interface Context { superagent: Superagent }
}

function errorOf(error: unknown): RemoteError<'superagent/runtime'> {
  const message = error instanceof Error ? error.message : String(error)
  const details = error instanceof DecisionRejection ? { message, decisionRejection: error.code } : { message }
  return new RemoteError('superagent/runtime', message, details, { cause: error })
}

/**
 * SuperAgent orchestration plugin. It owns the Ticket/Assignment/Session ledger and
 * delegates every execution to a native DSH Session; the workbench stays the authority
 * for projects and assets and is reached through an optional, read-only port.
 */
export class Superagent extends TypertRemoteService {
  static inject = ['storageDomain', 'tools', 'sessionController', 'workspaceRegistry', 'permissionPresets', 'agents']
  private initialization?: Promise<void>
  private domain?: Domain<typeof superagentDomain>
  private store?: Store
  private runtime?: Runtime
  private policy?: PolicyEngine
  private service?: SuperagentService
  private guardDispose?: () => void
  private readonly changeBus = new ChangeBus(change => {
    try { this.ctx.emit('superagent/changed', change) } catch { /* the UI falls back to polling */ }
  })
  private closing = false
  private readonly config: SuperagentConfig

  constructor(ctx: Context, config: Config) {
    super(ctx, 'superagent', { namespace: 'superagent' })
    this.config = { ...DEFAULT_CONFIG, ...config }
    internalRegistry.set<SuperagentExecutionPort>('superagent-execution', {
      ready: () => this.ready(),
      ticketDetail: ticketId => this.ticketExecutionSnapshot(ticketId),
      startTicket: async ticketId => {
        await this.ready()
        await this.service!.startTicket(ticketId)
        const snapshot = this.ticketExecutionSnapshot(ticketId)
        if (!snapshot) throw new Error('启动后找不到任务单：' + ticketId)
        return snapshot
      },
      retryTicket: async (ticketId, mode) => {
        await this.ready()
        await this.service!.retryTicket(ticketId, mode)
        const snapshot = this.ticketExecutionSnapshot(ticketId)
        if (!snapshot) throw new Error('重试后找不到任务单：' + ticketId)
        return snapshot
      },
      cancelTicket: async (ticketId, reason) => {
        await this.ready()
        await this.service!.cancelTicket(ticketId, reason)
        const snapshot = this.ticketExecutionSnapshot(ticketId)
        if (!snapshot) throw new Error('取消后找不到任务单：' + ticketId)
        return snapshot
      },
    })
    internalRegistry.set<RequirementActivationReceiverPort>('requirement-activation-receiver', {
      deliver: async (projectId,eventId) => { await this.ready(); if(this.closing)return undefined;return this.service?.deliverRequirementActivations(projectId,eventId) },
    })
    void this.ready().catch(() => {})
    ctx.effect(() => () => this.close())
    ctx.effect(() => () => this.changeBus.dispose())
    ctx.effect(async () => {
      await this.ready()
      return registerTools(ctx, this.service!)
    })
    ctx.effect(() => ctx.on('agent/status', ({ agent, status }) => {
      this.service?.noteAgentStatus(String(agent.id), status)
    }))
    ctx.effect(() => ctx.on('session/event', (session, event) => {
      this.service?.noteSessionEvent(String(session.id), event)
    }))
    ctx.effect(() => (ctx as unknown as { on(event: string, listener: (payload: { agent?: { id?: unknown }; config?: { provider?: string; model?: string; reasoningEffort?: string } }) => void): () => void }).on('agent/request-finish', payload => {
      if (payload?.agent?.id && payload.config) {
        void this.service?.noteAgentModel(String(payload.agent.id), payload.config)
      }
    }))
  }

  private ready(): Promise<void> {
    if (this.initialization) return this.initialization
    const attempt = this.initialize()
    this.initialization = attempt
    attempt.catch(() => { if (this.initialization === attempt) this.initialization = undefined })
    return attempt
  }

  private ticketExecutionSnapshot(ticketId: string): LegacySuperagentExecutionSnapshot | undefined {
    if (!this.service || !this.store?.ticket(ticketId)) return undefined
    const detail = this.service.ticket(ticketId)
    return {
      ticket: {
        ticketId: detail.ticket.ticketId,
        status: detail.ticket.status,
        revision: detail.ticket.revision,
        ...(detail.ticket.activeAssignmentId ? { activeAssignmentId: detail.ticket.activeAssignmentId } : {}),
        ...(detail.ticket.activeStepId ? { activeStepId: detail.ticket.activeStepId } : {}),
      },
      assignments: detail.assignments.map(item => ({
        assignmentId: item.assignmentId,
        ...(item.scenarioExecution ? { scenarioExecution: item.scenarioExecution } : {}),
        status: item.status,
        ...(item.endReason ? { endReason: item.endReason } : {}),
        ...(item.currentSessionId ? { currentSessionId: item.currentSessionId } : {}),
        ...(item.startedAt ? { startedAt: item.startedAt } : {}),
        ...(item.endedAt ? { endedAt: item.endedAt } : {}),
      })),
      sessions: detail.sessions.map(item => ({
        sessionId: item.sessionId,
        ...(item.scenarioExecution ? { scenarioExecution: item.scenarioExecution } : {}),
        assignmentId: item.assignmentId,
        status: item.status,
        startedAt: item.startedAt,
        ...(item.endedAt ? { endedAt: item.endedAt } : {}),
        ...(item.error ? { error: item.error } : {}),
      })),
      reports: detail.reports.map(item => ({
        reportId: item.reportId,
        assignmentId: item.assignmentId,
        sessionId: item.sessionId,
        state: item.state,
        createdAt: item.createdAt,
      })),
      ...(detail.eval ? { eval: { evalId: detail.eval.evalId, assignmentId: detail.eval.assignmentId, createdAt: detail.eval.createdAt } } : {}),
      reviews: detail.reviews.map(item => ({
        reviewId: item.reviewId,
        assignmentId: item.assignmentId,
        sessionId: item.sessionId,
        result: item.result,
        createdAt: item.createdAt,
      })),
    }
  }

  private async initialize(): Promise<void> {
    if (this.closing) throw new Error('SuperAgent is stopping')
    this.domain = await this.ctx.storageDomain.open(superagentDomain)
    this.store = new Store(this.domain, ticketId => this.service?.noteChange(ticketId))
    internalRegistry.set<RawSuperagent>('superagent-read', {
      workbenchProjectScope: sessionId => this.service?.workbenchProjectScope(sessionId) ?? Promise.resolve(undefined),
      formalRunSourceLocation:(sessionId,projectId,projectRoot)=>this.service?.formalRunSourceLocation(sessionId,projectId,projectRoot)??Promise.resolve(undefined),
      formalRunRequirementScope:(sessionId,projectId,projectRoot)=>this.service?.formalRunRequirementScope(sessionId,projectId,projectRoot)??Promise.resolve(undefined),
      requirementTrace: (projectId,projectRoot,requirementId,cursor,limit) => {
        if (!this.store) throw new Error('SuperAgent trace storage unavailable')
        return buildRequirementTrace({projectId,projectRoot,requirementId,cursor,limit,tickets:this.store.tickets(),evalsFor:id=>this.store!.evals(id),deliverablesFor:id=>this.store!.deliverables(id),assignmentsFor:id=>this.store!.assignments(id)})
      },
      tickets: () => (this.store?.tickets() ?? []).map(ticket => ({
        ticketId: ticket.ticketId,
        projectId: ticket.projectId,
        title: ticket.title,
        status: ticket.status,
        stage: ticket.stage,
        revision: ticket.revision,
        createdAt: ticket.createdAt,
        updatedAt: ticket.updatedAt,
        ...(ticket.origin ? { origin: { kind: ticket.origin.kind, id: ticket.origin.id, revision: ticket.origin.revision } } : {}),
        links: ticket.links.map(link => ({ kind: link.kind, id: link.id, title: link.title })),
        waitingOn: waitingOn(ticket, (this.store?.approvals(ticket.ticketId) ?? []).filter(item => item.status === 'pending').length > 0),
        open: !['COMPLETED', 'CANCELLED'].includes(ticket.status),
        plan: ticket.plan.map(step => ({
          id: step.id,
          title: step.title,
          stage: step.stage,
          agentId: step.agentId,
          instruction: step.instruction,
          ...(step.role ? { role: step.role } : {}),
          ...(step.reviewTarget ? { reviewTarget: step.reviewTarget } : {}),
          ...(step.status ? { status: step.status } : {}),
          ...(step.dependsOn ? { dependsOn: [...step.dependsOn] } : {}),
        })),
        stages: ticket.stages.map(stage => ({ ...stage })),
        acceptance: ticket.acceptance.map(item => ({ ...item })),
        ...(ticket.activeStepId ? { activeStepId: ticket.activeStepId } : {}),
        ...(ticket.activeAssignmentId ? { activeAssignmentId: ticket.activeAssignmentId } : {}),
      })),
    })
    const sessionController = this.ctx.get('sessionController') as unknown as SessionControllerPort | undefined
    const agents = this.ctx.get('agents') as unknown as AgentsPort | undefined
    const workspaceRegistry = this.ctx.get('workspaceRegistry') as unknown as WorkspaceRegistryPort | undefined
    const permissionPresets = this.ctx.get('permissionPresets') as unknown as PermissionPresetsPort | undefined
    this.runtime = new Runtime(this.ctx, { sessionController, agents, workspaceRegistry, permissionPresets }, {
      stopTimeoutMs: this.config.stopTimeoutMs,
      stopPollMs: this.config.stopPollMs,
      sessionsProcessScoped: this.config.sessionsProcessScoped,
    })
    this.policy = new PolicyEngine(this.store, this.config)
    const workbench = new WorkbenchAdapter(internalRegistry.require<RawWorkbench>('workbench'), internalRegistry.require<ContextCenterPort>('context-center'))
    const workControl = internalRegistry.has('work-control') ? internalRegistry.require<WorkControlPort>('work-control') : undefined
    this.service = new SuperagentService({ store: this.store, config: this.config, runtime: this.runtime, workbench, policy: this.policy, workControl,
      assertDecisionOwner: () => this.assertOwnerRemote('humanDecision'),
    })
    this.service.setChangeBus(this.changeBus)
    await this.service.initialize()
    this.guardDispose = this.ctx.tools.guard(toolGuard(this.policy))
    // 不注册 forwarded Remote event source：DSH 只允许一个，且白名单由宿主固定（API_REMOTE_FORWARDED_EVENTS），
    // 插件注册必然抛「already registered」。看板改为页面可见时轮询，见 code/docs/modules/superagent.md 11.1。
  }

  private assertHumanRemote(operation: string): void {
    const principal = this.ctx?.invocation?.peer?.principal as { kind?: string; sessionId?: string } | undefined
    const sessionId = principal?.kind === 'agent'
      ? (typeof principal.sessionId === 'string' && principal.sessionId ? principal.sessionId : 'unknown-agent')
      : callerSessionId()
    const denial = hostRemoteDenial(sessionId, sessionId ? this.policy?.identity(sessionId) : undefined, operation)
    if (denial) throw new Error(denial.reason)
  }

  private async run<T>(action: () => Promise<T>, operation = 'remote'): Promise<T> {
    try {
      await this.ready()
      this.assertHumanRemote(operation)
      return await action()
    } catch (error) {
      throw errorOf(error)
    }
  }

  private assertOwnerRemote(operation: string): void {
    try {
      this.assertHumanRemote(operation)
    } catch (error) {
      throw new DecisionRejection('DECISION_FORBIDDEN', error instanceof Error ? error.message : '权限失效')
    }
    const principal = this.ctx?.invocation?.peer?.principal as { kind?: string; sessionId?: string } | undefined
    if (principal?.kind !== 'owner') {
      const kind = typeof principal?.kind === 'string' && principal.kind ? principal.kind : 'absent'
      throw new DecisionRejection('DECISION_FORBIDDEN', `Host Remote ${operation} requires owner principal (received: ${kind})`)
    }
  }

  private async runOwner<T>(action: () => Promise<T>, operation: string): Promise<T> {
    try {
      await this.ready()
      this.assertOwnerRemote(operation)
      return await action()
    } catch (error) {
      throw errorOf(error)
    }
  }

  @Remote('workspace')
  async workspace(): Promise<SuperagentWorkspaceView> {
    return this.run(async () => this.service!.workspace())
  }

  @Remote('team')
  async team(): Promise<SuperagentTeamView> {
    return this.run(async () => this.service!.team())
  }

  @Remote('board')
  async board(projectId: string, summary?: boolean): Promise<BoardView> {
    return this.run(async () => this.service!.board(projectId, summary))
  }

  @Remote('projectAutonomy')
  async projectAutonomy(projectId: string): Promise<{ autonomy: Autonomy }> {
    await this.ready()
    this.assertHumanRemote('projectAutonomy')
    return { autonomy: this.service!.projectAutonomy(projectId) }
  }

  @Remote('projectPolicy')
  async projectPolicy(projectId: string): Promise<ProjectPolicy> {
    await this.ready()
    this.assertHumanRemote('projectPolicy')
    return this.service!.projectPolicy(projectId)
  }

  @Remote('setProjectPolicy')
  async setProjectPolicy(projectId: string, patch: Partial<ProjectPolicy>, expectedRevision?: number): Promise<BoardView> {
    return this.run(async () => this.service!.setProjectPolicy(projectId, patch, expectedRevision))
  }

  @Remote('setProjectAutonomy')
  async setProjectAutonomy(projectId: string, autonomy: Autonomy, expectedRevision?: number): Promise<BoardView> {
    return this.run(async () => this.service!.setProjectAutonomy(projectId, autonomy, expectedRevision))
  }

  @Remote('setTicketAutonomy')
  async setTicketAutonomy(ticketId: string, autonomy: Autonomy): Promise<TicketView> {
    return this.run(async () => this.service!.setTicketAutonomy(ticketId, autonomy))
  }

  @Remote('workflow')
  async workflow(projectId: string, ticketId?: string): Promise<ProjectWorkflow> {
    return this.run(async () => this.service!.workflow(projectId, ticketId || undefined))
  }

  @Remote('workbenchContext')
  async workbenchContext(projectId: string): Promise<WorkbenchContextItem[]> {
    return this.run(async () => this.service!.workbenchContext(projectId))
  }

  @Remote('assetDetail')
  async assetDetail(projectId: string, kind: 'requirement' | 'proposal' | 'feedback' | 'defect' | 'document' | 'ticket' | 'text', id: string): Promise<AssetDetailView> {
    return this.run(async () => this.service!.assetDetail(projectId, kind, id))
  }

  @Remote('attachContext')
  async attachContext(input: AttachContextInput): Promise<TicketDetailView> {
    return this.run(async () => this.service!.attachContext(input))
  }

  @Remote('refreshContext')
  async refreshContext(ticketId: string): Promise<TicketDetailView> {
    return this.run(async () => this.service!.refreshContext(ticketId))
  }

  @Remote('tickets')
  async tickets(projectId: string): Promise<TicketView[]> {
    return this.run(async () => this.service!.tickets(projectId || undefined))
  }

  @Remote('ticket')
  async ticket(ticketId: string): Promise<TicketDetailView> {
    return this.run(async () => this.service!.ticketWithDelivery(ticketId))
  }

  @Remote('ticketToolAudit')
  async ticketToolAudit(ticketId: string, sessionId: string): Promise<SessionToolAuditView> {
    return this.run(async () => this.service!.ticketToolAudit(ticketId, sessionId), 'ticketToolAudit')
  }

  @Remote('agents')
  async agents(): Promise<AgentView[]> {
    return this.run(async () => this.service!.agents())
  }

  @Remote('getCapabilityCatalog')
  async getCapabilityCatalog(): Promise<CapabilityView[]> {
    return this.run(async () => this.service!.getCapabilityCatalog())
  }

  @Remote('orchestratorId')
  async orchestratorId(projectId: string): Promise<{ sessionId: string }> {
    return this.run(async () => this.service!.orchestratorId(projectId))
  }

  @Remote('ensureOrchestrator')
  async ensureOrchestrator(projectId: string, sessionId: string): Promise<{ sessionId: string; created: boolean }> {
    return this.run(async () => this.service!.ensureOrchestrator(projectId, sessionId))
  }

  @Remote('recordWorkKickoff')
  async recordWorkKickoff(input: WorkKickoffInput): Promise<WorkKickoffReceipt> {
    return this.runOwner(() => this.service!.recordWorkKickoff(input), 'recordWorkKickoff')
  }

  @Remote('workControlContext')
  async workControlContext(workId: string): Promise<WorkControlView> {
    return this.run(async () => this.service!.workControlContext(workId))
  }

  @Remote('bindWorkControl')
  async bindWorkControl(workId: string, sessionId: string): Promise<WorkControlBindResult> {
    return this.run(async () => this.service!.ensureWorkControl(workId, sessionId, callerSessionId() ?? 'user'))
  }

  @Remote('workScenarioDraft')
  async workScenarioDraft(workId: string): Promise<WorkScenarioDraft | null> {
    return this.run(async () => this.service!.workScenarioDraft(workId))
  }

  @Remote('confirmWorkScenarioDraft')
  async confirmWorkScenarioDraft(workId: string, draftId: string): Promise<TicketView> {
    return this.run(async () => this.service!.confirmWorkScenarioDraft(workId, draftId))
  }

  @Remote('createTicket')
  async createTicket(input: CreateTicketInput): Promise<TicketView> {
    return this.run(async () => this.service!.createTicket(input, callerSessionId() ?? 'ui'))
  }

  @Remote('previewTicketComposition')
  async previewTicketComposition(input: CreateTicketInput): Promise<ScenarioTicketPreview | null> {
    return this.run(async () => {
      const preview = await this.service!.previewTicketComposition(input)
      if (!preview) return null
      const { kind, primaryScenarioIds, requiredScenarioIds, diagnostics, resolution, confirmation } = preview
      const steps = preview.steps.map(({ step, scenarioIds, requestedAgentId, preset, reason }) => ({
        stepId: step.id, title: step.title, stage: step.stage, agentId: requestedAgentId, scenarioIds, preset, reason, dependsOn: step.dependsOn,
      }))
      return { kind, stages: preview.route.stages, primaryScenarioIds, requiredScenarioIds, diagnostics, resolution, confirmation, steps, config: preview.config, expected: preview.expected }
    })
  }

  @Remote('scenarioSources')
  async scenarioSources(projectId: string, kind: ScenarioSourceKind): Promise<ScenarioSourceOption[]> {
    return this.run(async () => this.service!.scenarioSources(projectId, kind))
  }

  @Remote('planTicket')
  async planTicket(ticketId: string, plan: PlanStep[], acceptance: { acId?: string; text: string }[]): Promise<TicketView> {
    return this.run(async () => this.service!.planTicket(ticketId, plan, acceptance))
  }

  @Remote('previewScenarioReplan')
  async previewScenarioReplan(input: ScenarioReplanInput): Promise<ScenarioReplanPreview> {
    return this.run(async () => this.service!.previewScenarioReplan(input))
  }

  @Remote('confirmScenarioReplan')
  async confirmScenarioReplan(input: ScenarioReplanInput & { confirmation: string }): Promise<TicketView> {
    return this.run(async () => this.service!.confirmScenarioReplan(input))
  }

  @Remote('startTicket')
  async startTicket(ticketId: string): Promise<TicketView> {
    return this.run(async () => this.service!.startTicket(ticketId))
  }

  @Remote('continueTicket')
  async continueTicket(ticketId: string): Promise<TicketView> {
    return this.run(async () => this.service!.continueTicket(ticketId))
  }

  @Remote('recheckDirectoryStepReport')
  async recheckDirectoryStepReport(ticketId: string, expectedEvalId: string): Promise<TicketView> {
    return this.run(async () => this.service!.recheckDirectoryStepReport(ticketId, expectedEvalId))
  }

  @Remote('retryTicket')
  async retryTicket(ticketId: string, mode: 'new-session' | 'reassign' | 'resume'): Promise<TicketView> {
    return this.run(async () => this.service!.retryTicket(ticketId, mode))
  }

  @Remote('confirmVersionHandoff')
  async confirmVersionHandoff(input: VersionHandoffInput): Promise<TicketView> {
    return this.run(async () => this.service!.confirmVersionHandoff(input), 'confirmVersionHandoff')
  }

  @Remote('startReview')
  async startReview(ticketId: string, targetKind: ReviewTargetKind): Promise<TicketDetailView> {
    return this.run(async () => this.service!.startReview(ticketId, targetKind))
  }

  @Remote('pauseTicket')
  async pauseTicket(ticketId: string): Promise<TicketView> {
    return this.run(async () => this.service!.pauseTicket(ticketId))
  }

  @Remote('resumeTicket')
  async resumeTicket(ticketId: string): Promise<TicketView> {
    return this.run(async () => this.service!.resumeTicket(ticketId))
  }

  @Remote('cancelTicket')
  async cancelTicket(ticketId: string): Promise<TicketView> {
    return this.run(async () => this.service!.cancelTicket(ticketId))
  }

  @Remote('failTicket')
  async failTicket(ticketId: string, reason: string): Promise<TicketView> {
    return this.run(async () => this.service!.failTicket(ticketId, reason))
  }

  @Remote('ticketDecisionContext')
  async ticketDecisionContext(ticketId: string): Promise<TicketDecisionContext> {
    return this.runOwner(async () => this.service!.ticketDecisionContext(ticketId), 'ticketDecisionContext')
  }

  @Remote('decideTicketV2')
  async decideTicketV2(input: TicketDecisionInputV2): Promise<TicketDecisionResponse> {
    return this.runOwner(async () => this.service!.decideTicketV2(input), 'decideTicketV2')
  }

  @Remote('decideTicket')
  async decideTicket(ticketId: string, decision: 'PASS' | 'FAIL' | 'NEEDS_REVIEW' | 'INCOMPLETE', note: string): Promise<TicketView> {
    void ticketId
    void decision
    void note
    try {
      this.assertHumanRemote('decideTicket')
    } catch (error) {
      throw errorOf(new Error('旧版 decideTicket 已停用，请升级。' + (error instanceof Error ? error.message : '无权限')))
    }
    throw errorOf(new Error('旧版 decideTicket 远程接口已停用，请刷新页面或升级客户端后使用 decideTicketV2'))
  }

  @Remote('approvals')
  async approvals(ticketId: string): Promise<ApprovalView[]> {
    return this.run(async () => this.service!.approvals(ticketId || undefined))
  }

  @Remote('decideApproval')
  async decideApproval(approvalId: string, approve: boolean, scope: 'once' | 'session' | 'ticket', decidedBy: string): Promise<TicketDetailView> {
    this.assertHumanRemote('decideApproval')
    throw errorOf(new Error('审批接口已更新，请刷新工作台后重新核对申请。'))
  }

  @Remote('decideApprovalV2')
  async decideApprovalV2(ticketId: string, approvalId: string, approve: boolean, scope: 'once' | 'session' | 'ticket', requestId: string): Promise<TicketDetailView> {
    return this.runOwner(() => this.service!.decideApprovalV2(ticketId, approvalId, approve, scope, requestId), 'decideApprovalV2')
  }

  @Remote('mandates')
  async mandates(ticketId: string): Promise<MandateView[]> {
    return this.run(async () => this.service!.mandates(ticketId || undefined))
  }

  @Remote('grantMandate')
  async grantMandate(ticketId: string, operation: string, scope: 'once' | 'session' | 'ticket', issuedBy: string): Promise<MandateView> {
    return this.runOwner(async () => this.service!.grantMandate(ticketId, operation, scope, 'owner'), 'grantMandate')
  }

  @Remote('revokeMandate')
  async revokeMandate(mandateId: string): Promise<MandateView> {
    return this.runOwner(async () => this.service!.revokeMandate(mandateId), 'revokeMandate')
  }

  @Remote('promptVersions')
  async promptVersions(): Promise<PromptStateView> {
    await this.ready()
    this.assertHumanRemote('promptVersions')
    return this.service!.promptVersions()
  }

  @Remote('savePrompts')
  async savePrompts(input: SavePromptsInput): Promise<PromptStateView> {
    return this.run(async () => this.service!.savePrompts(input))
  }

  @Remote('artifact')
  async artifact(ticketId: string, name: string): Promise<string> {
    return this.run(async () => this.service!.artifact(ticketId, name))
  }

  @Remote('runCenter')
  async runCenter(projectId: string): Promise<RunCenterView> {
    return this.run(async () => this.service!.runCenter(projectId))
  }

  @Remote('retryStop')
  async retryStop(input: RetryStopInput): Promise<RetryStopResult> {
    return this.runOwner(() => this.service!.retryStop(input, () => this.assertOwnerRemote('retryStop')), 'retryStop')
  }

  @Remote('migrationCheck')
  async migrationCheck(projectId: string): Promise<MigrationCheckView> {
    return this.run(async () => this.service!.migrationCheck(projectId))
  }

  @Remote('events')
  async events(ticketId: string): Promise<EventView[]> {
    return this.run(async () => this.service!.events(ticketId))
  }

  private async close(): Promise<void> {
    this.closing = true
    this.service?.close()
    this.guardDispose?.()
    await this.domain?.close()
  }
}

export function apply(ctx: Context, config: Config): void {
  ctx.plugin(Superagent, config)
}
