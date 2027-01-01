import { prRequirementVersionProofs } from './requirement-run-proof.ts'
import { captureRequirementScope, sameRequirementScope, requirementScopeStatus } from './requirement-bindings.ts'
import { confirmedMergeActor } from './gh.ts'
import type { RequirementActivationEvent, WorkbenchProject, WorkbenchToolScope } from '../../shared/ports.ts'
import { sameWorkbenchPath } from '../../shared/workbench-tool-project-scope.ts'
import { redactEvidenceText } from '../../shared/evidence-redaction.ts'
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises'
import { buildAgentExtensions } from './extensions.ts'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { sameSourceRevision, sourceRevision, type RunSourceLocation } from '../../shared/source-revision.ts'
import type {
  AcceptanceItem, AgentView, ApprovalView, CapabilityView, AssetDetailView, AssignmentView, AttachContextInput, Autonomy, BoardTicketView, BoardView, MigrationCheckView, GlobalWorkerSlots, RetryStopInput, RetryStopResult,
  CreateTicketInput, DeliverableView, EvalGate, EvalView, EventView, ImportedStage, MandateView, NextAction, OriginKind, PlanRole, PlanStep,
  ProjectPolicy, ProjectWorkflow, ReportArtifactInput, ReportInput, ReportView, ReviewCoverageItem, ReviewInput, ReviewView, SessionView, SessionToolAuditView,
  PromptStateView, ReviewTargetKind, ScenarioReplanInput, ScenarioReplanPreview, ScenarioSourceKind, SavePromptsInput, StageName, StageState, SuperagentTeamView, SuperagentWorkspaceView,
  TaskContextView, TaskOrigin, TaskWorkflow, TicketDecisionContext, TicketDecisionInputV2, TicketDecisionResponse, TicketDetailView, VersionHandoffInput, VersionHandoffReceipt, TicketLink, TicketStatus, TicketView, WaitingOn, WorkbenchContextItem, WorkspaceCapabilities, WorkKickoffInput, WorkKickoffReceipt, WorkControlView, WorkScenarioDraft,
} from '../shared/api.ts'
import { effectiveTimeoutMinutes, type SuperagentConfig } from './config.ts'
import { AGENT_SEEDS, TEST_DEVELOPMENT_AGENT, REVIEWER_AGENT, REVIEWER_PRESET, pickAgent, pickAgentForStep, stepReviewTarget, STAGE_AGENT } from './agents.ts'
import { capabilityCatalogOf } from './capabilities.ts'
import { evaluate, formalRunStatus, type ReviewTarget } from './eval.ts'
import { collectDevSideTestEvidence } from './devEvidence.ts'
import { formalTestingBlocker, formalTestingEvaluation, formalTestingEvaluationForReport, requiredFormalTestingStep, testingStepPurpose } from './testing-step.ts'
import { IntegrationFailure, assertExactGitRoot, acceptVersionTaskHandoff, verifyReceivedVersionCheckpoint, assertLinkedGitWorktree, exactBranchCommit, versionSeedCommit, effectivePushUrls, commitTask, diffTask, ensureTaskBranch, fetchRepo, headCommit, logRepo, mergeTask, pullTask, pushTask, rebaseTask, remoteUrl, repoStatus, reviewTask, branchPushed, syncBaseAfterMerge, taskBranch, type GitInput } from './git.ts'
import { versionDelivery, resolveVersionTarget, verifyVersionTarget, versionGitInput } from './version-target.ts'
import { RepositoryIntegrationGate } from './repository-integration-gate.ts'
import { releasedVersionRunSource } from './version-formal-source.ts'
import { buildPrBody, GhClient, parseGitHubRemote, prBlockers, sameIntegrationTarget, type GitHubRemote, type GhPort } from './gh.ts'
import { autoAction, decideNext, findingsFingerprint, type DecisionKind } from './autonomy.ts'
import { promotionBlockers } from './promotion.ts'
import { boardStats, stageProgress } from './board.ts'
import { attachNeedsRefresh, contextOf, importedStagesFor, mergeImportedStages, originSummary, shortHash, stageAfterImported, stageLabel, STAGE_LABELS, STAGE_ROLES } from './context.ts'
import { buildTaskWorkflow } from './workflow.ts'
import { assertUpgradedWorkflow, FULL_STAGES, resolveWorkflowRoute } from './workflow-route.ts'
import { adaptDefaultCompositionPlan, COMPOSITION_RESOLVER_VERSION, resolveCompositionPreview, resolveCompositionRoute } from './composition-preview.ts'
export { stagesFor } from './workflow-route.ts'
import { EffectQueue } from './effects.ts'
import { buildWorkControlPrompt, buildWorkerPromptWithTrace, formatPriorBlock, ORCHESTRATOR_PROMPT, type WorkerPromptResult } from './prompts.ts'
import { countActiveWorkers, endStaleAssignments, verifyStaleExecutions } from './recovery.ts'
import {
  activeReviewTarget, applyReviewPolicy, assertPlanDependencies, currentStep, nextPendingStep, normalizePlan, reviewDispatchGate, reviewFindingsBrief, reviewOutcome, reviewRetries, repeatedFindings, REVIEW_INSTRUCTION, stageSteps,
  stepAttemptCount,
} from './plan.ts'
import { projectExecutionState, ticketDetail, ticketView } from './views.ts'
import { ApprovalDesk } from './approvals.ts'
import { PromptBook } from './promptBook.ts'
import { composeReviewerDispatch } from './reviewPrompts.ts'
import { hasLegacyProfessionalReviewPlan, isProfessionalReviewGitRead } from './scenario-review.ts'
import { isDeepDevelopmentStep, isDeepEngineeringDispatch } from './engineering-mode.ts'
import { resolveEngineeringFiles } from './engineering-evidence.ts'
import { deepEngineeringReportSchema } from './schema.ts'
import { normalizeAuditScope, readAuditSource, TECHNICAL_AUDIT } from './technical-audit.ts'
import { isTestDevelopmentStep, testAssetReviewFiles, testAssetReviewManifest, testAssetReviewScope, TEST_ASSET_TOOL, type TestAssetToolRequest } from './test-development.ts'
import { Dispatcher } from './dispatch.ts'
import { strictDevelopmentBlocker } from './strict-native-scope.ts'
import { SessionMonitor, type ObservedSessionEvent } from './monitor.ts'
import { PolicyEngine, type SessionIdentity } from './policy.ts'
import { Runtime } from './runtime.ts'
import { StopCoordinator } from './stop.ts'
import { callerSessionId } from './call-session.ts'
import type { FunctionalCaseDraftRequest, ProductDocDraftRequest, RequirementIndexDraftRequest, WorkControlContext, WorkControlPort } from '../../shared/ports.ts'
import { buildRunCenter } from './run-center.ts'
import { buildMigrationCheck, captureMigrationSnapshot, migrationEntitiesForProject } from './migration.ts'
import { ExecutionIsolationManager, findProjectWriteLease, versionWriteScope } from './isolation.ts'
import { assertTicketDependenciesCompleted, normalizeTicketDependencies } from './ticket-dependencies.ts'
import { collectSlotBlockers, WorkerSlotManager, type WorkerEntrypoint } from './slots.ts'
import { DecisionRejection, buildTicketDecisionContext, decisionIntentHash, publicDecisionReceipt, sameRiskDecisions, validateTicketDecisionInput } from './human-decision.ts'
import {
  collectPendingResidualRisks,
  isFinalStageAcceptance,
  parseResidualRisks,
  synthesizeRiskDecisionNote,
  validateAndBuildRiskDecisions,
} from './residual-risks.ts'
import { modelsAreDistinct, normalizeModelId, resolveExecutionModelId } from './model-distinct.ts'
import type {
  ApprovalRecord, AssignmentRecord, DeliverableRecord, EvalRecord, HumanDecisionReceiptRecord, IsolationRecord, MandateRecord, ReportRecord, ReviewRecord,
  SessionRecord, TicketRecord,
} from './schema.ts'
import type { Store } from './store.ts'
import type { ChangeBus } from './events.ts'
import type { WorkbenchAsset, WorkbenchPort } from './workbench.ts'

const DEFAULT_STAGES: readonly StageName[] = FULL_STAGES
const ACTIVE_STATUSES: TicketStatus[] = ['ASSIGNED', 'IN_PROGRESS']
const MAX_EVIDENCE_NOTE = 400
const PROJECT_WRITE_BUSY = 'PROJECT_WRITE_BUSY'
const SCENARIO_STALE = '场景组合已变化，请重新预览并确认任务计划'
const REVIEW_TARGET_LABEL: Record<ReviewTargetKind, string> = { requirement: '需求', code: '代码', integration: '汇总' }

/** 稳定错误码供调用方判断；消息保持可读中文。 */
function codedError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code })
}
/** Assignment 角色 → 中文，与客户端 PLAN_ROLE_LABEL 同义；host 侧不复用客户端词表。 */
const PLAN_ROLE_LABEL: Record<PlanRole, string> = { execute: '执行', review: '审核', test: '测试', deliver: '交付' }
const NO_NEXT_ACTION: NextAction = { kind: 'none', label: '暂不需要人工动作' }

export const DEFAULT_PROJECT_POLICY: Omit<ProjectPolicy, 'autonomy' | 'maxAttempts' | 'revision'> = {
  requirementReviewMode: 'automatic',
  codeReviewMode: 'automatic',
  autoTesting: true,
  autoRetry: true,
  autoCommit: true,
  autoPush: false,
  autoMerge: false,
  requireRequirementConfirmation: true,
  requireFinalAcceptance: true,
  reviewerDistinctModel: false,
  maxReviewRetries: 2,
  maxTestRetries: 2,
  timeoutMinutes: 120,
}

/** 默认计划：每个阶段一个执行步骤（测试/交付用对应角色），需求、开发与交付阶段追加独立审核步骤。 */
export function defaultPlan(stages: StageName[], _policy: ProjectPolicy): PlanStep[] {
  const plan: PlanStep[] = []
  for (const stage of stages) {
    plan.push({
      id: `step-${stage}`,
      title: `${stageLabel(stage)}执行`,
      stage,
      agentId: STAGE_AGENT[stage] ?? 'agent-developer',
      instruction: '',
      role: stage === 'testing' ? 'test' : stage === 'delivery' ? 'deliver' : 'execute',
      status: 'PENDING',
    })
    if (stage === 'requirements') {
      plan.push({
        id: 'step-requirements-review',
        title: '需求审核',
        stage,
        agentId: 'agent-requirement-reviewer',
        instruction: REVIEW_INSTRUCTION.requirement,
        role: 'review',
        status: 'PENDING',
        dependsOn: [`step-${stage}`],
      })
    }
    if (stage === 'development') {
      plan.push({
        id: 'step-development-review',
        title: '代码审核',
        stage,
        agentId: 'agent-code-reviewer',
        instruction: REVIEW_INSTRUCTION.code,
        role: 'review',
        status: 'PENDING',
        dependsOn: [`step-${stage}`],
      })
    }
    if (stage === 'delivery') {
      plan.push({
        id: 'step-delivery-review',
        title: '交付汇总审核',
        stage,
        agentId: 'agent-code-reviewer',
        instruction: REVIEW_INSTRUCTION.integration,
        role: 'review',
        reviewTarget: 'integration',
        status: 'PENDING',
        dependsOn: [`step-${stage}`],
      })
    }
  }
  return plan
}

export interface ServiceDeps {
  /** Production rechecks the active Typert invocation at the mutation boundary. */
  assertDecisionOwner?: () => void
  store: Store
  config: SuperagentConfig
  runtime: Runtime
  workbench: WorkbenchPort
  policy: PolicyEngine
  /** Optional Work binding port; absent means Work-scoped main control is unavailable. */
  workControl?: WorkControlPort
  /** 测试注入点；生产默认用 gh CLI。 */
  gh?: GhPort
  isolation?: ExecutionIsolationManager
}

/** Agent 侧可控的 Ticket 状态操作；验收通过与人工决策不在此列。 */
export type TicketControlOp = 'start' | 'pause' | 'resume' | 'retry' | 'cancel' | 'fail'

export interface TicketControlInput {
  reason?: string
  mode?: 'new-session' | 'reassign' | 'resume'
}

export class SuperagentService {
  private readonly workScenarioPreviews = new Map<string, object>()
  private readonly workScenarioDrafts = new Map<string, {
    draft: WorkScenarioDraft
    input: CreateTicketInput
    revision: number
    confirmation?: string
    expiresAt: number
    pending?: boolean
    ticket?: TicketView
  }>()
  private readonly monitor: SessionMonitor
  private readonly approvalDesk: ApprovalDesk
  private readonly dispatcher: Dispatcher
  private readonly isolation: ExecutionIsolationManager
  private readonly stops: StopCoordinator
  private readonly slots: WorkerSlotManager
  private draining: Promise<void> | undefined
  /** 超时收口写失败时，停止落定也不能补队列，避免状态未收口就派发。 */
  private suppressWorkerDrain = false
  private readonly promptBook: PromptBook
  private readonly github: GhPort
  private readonly integrationGate = new RepositoryIntegrationGate()

  constructor(private readonly deps: ServiceDeps) {
    // Constructed in the body: parameter properties are assigned after field
    // initializers, so `this.store` is not readable in a field initializer.
    this.github = this.deps.gh ?? new GhClient()
    this.monitor = new SessionMonitor({
      store: this.deps.store,
      policy: this.deps.policy,
      report: (input, sessionId) => this.report(input, sessionId),
    })
    this.approvalDesk = new ApprovalDesk({
      assertOwner: () => this.verifyDecisionOwner(),
      store: this.deps.store,
      policy: this.deps.policy,
      mustTicket: ticketId => this.mustTicket(ticketId),
      detail: ticket => this.detail(ticket),
      deliver: (ticketId, sessionId, text, meta) => this.deliver(ticketId, sessionId, text, meta),
      resume: ticketId => this.startTicket(ticketId),
    })
    this.promptBook = new PromptBook(this.deps.store)
    this.isolation = this.deps.isolation ?? new ExecutionIsolationManager(this.deps.store)
    this.stops = new StopCoordinator({
      store: this.deps.store,
      runtime: this.deps.runtime,
      policy: this.deps.policy,
      isolation: this.isolation,
      timeoutMs: this.config.stopTimeoutMs,
      pollMs: this.config.stopPollMs,
      onReleasedIsolation: record => this.reconcileReleasedWorkspace(record),
      onSettled: () => {
        if (!this.suppressWorkerDrain) void this.drainWorkerQueue().catch(() => undefined)
      },
    })
    this.slots = new WorkerSlotManager({
      limit: this.config.maxConcurrentWorkers,
      occupied: () => this.occupiedWorkers(),
    })
    this.dispatcher = new Dispatcher({
      store: this.deps.store,
      policy: this.deps.policy,
      runtime: this.deps.runtime,
      isolation: this.isolation,
      stops: this.stops,
      revalidate: async ticket => {
        await this.assertFreshScenarioComposition(ticket)
        await this.assertTicketVersionTarget(ticket)
        await this.assertFreshVersionHandoff(ticket)
        await this.approvalDesk.revalidate(ticket)
      },
      versionSourceRoot: ticket=>this.versionSourceRoot(ticket),
      captureWorkbenchScope: ticket => this.captureTicketWorkbenchScope(ticket),
      captureRequirements: ticket=>this.captureAssignmentRequirements(ticket),
      assertRequirements: async (ticket,assignment)=>{
        if(assignment.requirementScope&&!sameRequirementScope(assignment.requirementScope,await this.captureAssignmentRequirements(ticket)))throw new Error('需求生效版本已变化，保留原执行证据；请新建执行计划，不得复用旧分派')
      },
      instruction: ticket => this.instruction(ticket),
      timeoutMinutes: ticket => {
        const maximum = effectiveTimeoutMinutes(this.projectPolicy(ticket.projectId).timeoutMinutes, this.config.defaultTimeoutMinutes)
        return ticket.technicalAudit ? Math.min(ticket.technicalAudit.timeboxMinutes, maximum) : maximum
      },
      workerPrompt: (ticket, assignmentId, agentName, mode, permission, executionRoot) => this.workerPrompt(ticket, assignmentId, agentName, mode, permission, executionRoot),
      writeArtifacts: (ticket, assignmentId, prompt) => this.writeArtifacts(ticket, assignmentId, prompt),
      deliver: (ticketId, sessionId, text, meta) => this.deliver(ticketId, sessionId, text, meta),
    })
  }

  private get store(): Store { return this.deps.store }
  private get config(): SuperagentConfig { return this.deps.config }
  private get runtime(): Runtime { return this.deps.runtime }
  private get executionIsolation(): ExecutionIsolationManager { return this.isolation }
  private get workbench(): WorkbenchPort { return this.deps.workbench }
  private get policy(): PolicyEngine { return this.deps.policy }

  private effectsQueue?: EffectQueue
  private queueTimer?: ReturnType<typeof setInterval>
  private changeBus?: ChangeBus
  private expiringAssignments: Promise<void> = Promise.resolve()

  private get effects(): EffectQueue {
    this.effectsQueue ??= new EffectQueue(this.store)
    return this.effectsQueue
  }

  setChangeBus(bus: ChangeBus): void { this.changeBus = bus }

  /** Called by the store after every durable write; forwards a coalesced UI hint. */
  noteChange(ticketId?: string): void {
    if (!ticketId) return
    const ticket = this.store.ticket(ticketId)
    if (!ticket) return
    this.changeBus?.push({ projectId: ticket.projectId, ticketId, kind: 'ledger', at: new Date().toISOString() })
  }

  noteAgentStatus(sessionId: string, status: string): void {
    this.monitor.noteAgentStatus(sessionId, status)
  }

  /** Accumulates native session events into per-session metrics; flushed at most twice a second. */
  noteSessionEvent(sessionId: string, event: ObservedSessionEvent | undefined): void {
    this.monitor.noteSessionEvent(sessionId, event)
  }

  /** Record only evidence read at the current authorized Worker tool call;
   * do not silently substitute an earlier request or a configured model. */
  private async observeSessionModel(sessionId: string): Promise<string | undefined> {
    const observed = typeof this.runtime.resolveSessionModelId === 'function'
      ? await this.runtime.resolveSessionModelId(sessionId).catch(() => undefined)
      : undefined
    const modelId = normalizeModelId(observed)
    const session = typeof this.store.session === 'function' ? this.store.session(sessionId) : undefined
    if (session && session.modelId !== modelId) {
      await this.store.updateSession(sessionId, current => current.modelId === modelId ? current : { ...current, modelId })
    }
    return modelId
  }

  private activationRecoveryTail: Promise<void> = Promise.resolve()
  private lastActivationRecoveryAt = 0
  private activationRecoveryRunning = false

  private queueActivationRecovery(): void {
    if (!this.workbench.recoverActivationDeliveries || !this.workbench.acknowledgeActivationDelivery
      || this.activationRecoveryRunning || Date.now() - this.lastActivationRecoveryAt < 60_000) return
    this.lastActivationRecoveryAt = Date.now()
    this.activationRecoveryRunning = true
    void this.workbench.projects().then(async projects => {
      for (const project of projects) await this.deliverRequirementActivations(project.id).catch(() => undefined)
    }).catch(() => undefined).finally(() => { this.activationRecoveryRunning = false })
  }

  async deliverRequirementActivations(projectId: string, requestedEventId?: string): Promise<string | undefined> {
    const previous = this.activationRecoveryTail
    let release!: () => void
    this.activationRecoveryTail = new Promise<void>(resolve => { release = resolve })
    await previous
    try {
      if (!this.workbench.recoverActivationDeliveries || !this.workbench.acknowledgeActivationDelivery) return undefined
      const project = await this.requireProject(projectId)
      let requestedReceipt: string | undefined
      for (const event of await this.workbench.recoverActivationDeliveries(projectId)) {
        if (requestedEventId && event.eventId !== requestedEventId) continue
        try {
          const receiptId = await this.recordActivationDelivery(projectId, project.projectRoot, event)
          if (await this.workbench.acknowledgeActivationDelivery(projectId, event, receiptId)) {
            if (event.eventId === requestedEventId) requestedReceipt = receiptId
          }
        } catch { /* unacknowledged event remains pending and retryable */ }
      }
      return requestedReceipt
    } finally { release() }
  }

  private async recordActivationDelivery(projectId: string, projectRoot: string, event: RequirementActivationEvent): Promise<string> {
    // Project scope is part of the key: RVE-00000001 is only unique within one project ledger.
    const key = 'requirement-activation:' + createHash('sha256').update(JSON.stringify([projectId, projectRoot, event.eventId])).digest('hex')
    const receiptId = createHash('sha256').update(JSON.stringify([key, event.payloadHash])).digest('hex')
    type Receipt = { receiptId: string; event: RequirementActivationEvent; ticketIds: string[]; complete: boolean }
    const stored = this.store.config(key)
    const receipt: Receipt = stored ? JSON.parse(stored) as Receipt : {
      receiptId, event, complete: false,
      ticketIds: this.store.tickets().filter(ticket => ticket.projectId === projectId
        && relative(ticket.projectRoot, projectRoot) === ''
        && (ticket.links.some(link => link.kind === 'requirement' && link.id === event.requirementId)
          || ticket.origin?.kind === 'requirement' && ticket.origin.id === event.requirementId
          || ticket.scenarioComposition?.source?.assetType === 'requirement' && ticket.scenarioComposition.source.assetId === event.requirementId))
        .map(ticket => ticket.ticketId).sort(),
    }
    if (receipt.receiptId !== receiptId || JSON.stringify(receipt.event) !== JSON.stringify(event)) throw new Error('Requirement activation receipt conflict')
    if (receipt.complete) return receiptId
    if (!stored) await this.store.putConfig(key, JSON.stringify(receipt))
    for (const ticketId of receipt.ticketIds) {
      const ticket = this.store.ticket(ticketId)
      if (!ticket || ticket.projectId !== projectId || relative(ticket.projectRoot, projectRoot) !== '') throw new Error('Requirement activation ticket scope changed')
      await this.store.putActivationEventOnce(ticketId, receiptId, event.occurredAt,
        `需求 ${event.requirementId} 版本 ${event.requirementVersionId} 已启用；原任务证据保持不变，后续执行须复核需求版本。`)
    }
    await this.store.putConfig(key, JSON.stringify({ ...receipt, complete: true }))
    return receiptId
  }

  async initialize(): Promise<void> {
    for (const agent of [...AGENT_SEEDS, ...(this.deps.workControl?.testAsset ? [TEST_DEVELOPMENT_AGENT] : [])]) {
      if (!this.store.agent(agent.agentId)) await this.store.putAgent(agent)
    }
    this.effects.register('deliver', async payload => {
      const item = payload as {
        sessionId: string
        text: string
        meta: { ticketId: string; assignmentId?: string; form: 'notice' | 'assignment' | 'relay'; id: string }
        notificationId?: string
      }
      await this.runtime.prompt(item.sessionId, item.text, item.meta)
      if (item.notificationId) {
        await this.store.updateNotification(item.notificationId, current => ({ ...current, deliveredAt: new Date().toISOString() }))
      }
    })
    // Recover incomplete ledger writes before any scheduler can dispatch them.
    for (const ticket of this.store.tickets().filter(item => item.creationReceipt && !item.creationReceipt.complete)) {
      try { await this.finishTicketCreation(ticket) } catch { /* remains pending and replayable; never dispatch */ }
    }
    await this.recoverReportReceipts()
    this.effects.start(2000)
    this.queueTimer = setInterval(() => {
      // expireAssignments 成功路径内部已 drain；清理失败时它会跳过 drain，
      // 这里不能再无条件补一次，否则会把状态未收口的 Ticket 当成可派发项。
      this.queueActivationRecovery()
      void this.recoverReportReceipts().then(() => this.expireAssignments()).catch(() => undefined)
    }, 15000)
    this.queueTimer.unref?.()
    await this.recover()
    // 上一次宿主进程留下的 running 记录不会自己回到队列，必须在本次 drain 前回收。
    await this.effects.recover()
    await this.executionIsolation.reconcile(new Set(this.store.allSessions().filter(item => ['STARTING', 'RUNNING'].includes(item.status)).map(item => item.sessionId)))
    for(const record of this.store.isolations()) await this.reconcileReleasedWorkspace(record).catch(() => undefined)
    await this.reconcileWorkspaces()
    await this.effects.drain().catch(() => undefined)
    this.queueActivationRecovery()
  }

  close(): void {
    this.effects.stop()
    if (this.queueTimer) { clearInterval(this.queueTimer); this.queueTimer = undefined }
    this.monitor.close()
  }

  private async reconcileReleasedWorkspace(record: IsolationRecord): Promise<void> {
    if(record.status!=='released'||record.stop?.state!=='stop-confirmed'||typeof this.runtime.releaseExecutionWorkspace!=='function')return
    const session=this.store.session(record.sessionId)
    if(!session||session.ticketId!==record.ticketId||session.assignmentId!==record.assignmentId||session.stop?.state!=='stop-confirmed')return
    const result=await this.runtime.releaseExecutionWorkspace(record)
    if(result.state==='removed')await this.store.appendEvent(record.ticketId,'execution.workspace-released',`Native execution workspace removed: ${record.isolationId}; session history retained`)
    if(result.state==='pending'||result.state==='unsupported') {
      const message=`Native execution workspace cleanup pending: ${record.isolationId}; ${result.reason??'Host capability unsupported'}`
      if(!this.store.events(record.ticketId).some(event=>event.type==='execution.workspace-cleanup-pending'&&event.message===message))await this.store.appendEvent(record.ticketId,'execution.workspace-cleanup-pending',message)
    }
  }

  /** Historical Worker sessions created before the host passed a workspace id need a one-time repair.
   *  结论落回 sessions 表：失败一次就标记「工作区不可用」，之后启动直接跳过，
   *  项目目录被删也不会每次启动刷同一批失败日志。 */
  private async reconcileWorkspaces(): Promise<void> {
    for (const session of this.store.allSessions()) {
      // An execution lease is not a user-facing workspace; never register it during startup repair.
      if (session.workspaceRepair || session.isolationId || session.executionRoot) continue
      const ticket = this.store.ticket(session.ticketId)
      if (!ticket) continue
      const outcome = await this.runtime.attachExisting(ticket.projectRoot, session.sessionId)
        .catch(error => ({ ok: false, reason: error instanceof Error ? error.message : String(error) }))
      if (outcome.ok) continue
      await this.markWorkspaceUnavailable(session.sessionId, session.ticketId, outcome.reason || '工作区修复失败')
    }
  }

  private async markWorkspaceUnavailable(sessionId: string, ticketId: string, reason: string): Promise<void> {
    const at = new Date().toISOString()
    try {
      await this.store.updateSession(sessionId, current => ({ ...current, workspaceRepair: { at, reason } }))
      await this.store.appendEvent(ticketId, 'session.workspace-unavailable', `会话 ${sessionId} 的工作区不可用，已停止重试：${reason}`)
    } catch { return }
    console.warn('superagent: workspace unavailable, repair stopped', { sessionId, ticketId, reason })
  }

  async workspace(): Promise<SuperagentWorkspaceView> {
    // 一次 workbench.workspace 同时拿项目目录与工作区根，避免串行读两遍。
    const summary = this.workbench.summary ? await this.workbench.summary() : undefined
    const projects = summary ? summary.projects : await this.workbench.projects()
    const state = summary
      ? { workspaceRoot: summary.workspaceRoot, defaultProjectId: summary.defaultProjectId }
      : (await this.workbench.state?.()) ?? {}
    const active = this.store.tickets().find(ticket => ACTIVE_STATUSES.includes(ticket.status) || ticket.status === 'REVIEW')
    return {
      workbenchAvailable: this.workbench.available(),
      ...(state.workspaceRoot ? { workspaceRoot: state.workspaceRoot } : {}),
      projects,
      ...(state.defaultProjectId ? { selectedProjectId: state.defaultProjectId } : {}),
      maxConcurrentWorkers: this.config.maxConcurrentWorkers,
      activeTicketId: active?.ticketId,
      capabilities: this.capabilities(),
      agents: this.agents(),
    }
  }

  /** 轻量团队快照：不触碰工作台项目目录与资产，Agent 团队页首屏只等这一份数据。 */
  team(): SuperagentTeamView {
    const agents = this.agents()
    return {
      agents,
      capabilities: this.capabilities(),
      maxConcurrentWorkers: this.config.maxConcurrentWorkers,
      extensions: buildAgentExtensions(agents),
    }
  }

  private capabilities(): WorkspaceCapabilities {
    return {
      roleModelOverride: false,
      orchestratorModelInheritance: false,
      autoPush: false,
      autoMerge: false,
      projectWorkerLimit: false,
    }
  }

  projectPolicy(projectId: string): ProjectPolicy {
    const raw = this.store.config(`project-policy:${projectId}`)
    let parsed: Record<string, unknown> = {}
    if (raw) {
      try {
        const value = JSON.parse(raw) as unknown
        if (value && typeof value === 'object' && !Array.isArray(value)) parsed = value as Record<string, unknown>
      } catch { parsed = {} }
    }
    const legacy = this.store.config(`project:${projectId}:autonomy`)
    const legacyAutonomy = legacy === 'manual' || legacy === 'auto' || legacy === 'confirm' ? legacy : undefined
    const autonomy: Autonomy = parsed.autonomy === 'manual' || parsed.autonomy === 'auto' || parsed.autonomy === 'confirm'
      ? parsed.autonomy
      : legacyAutonomy ?? 'confirm'
    const mode = (key: 'requirementReviewMode' | 'codeReviewMode', legacyKey: 'autoRequirementReview' | 'autoCodeReview'): ProjectPolicy['requirementReviewMode'] => {
      const value = parsed[key]
      if (value === 'automatic' || value === 'manual') return value
      const legacyValue = parsed[legacyKey]
      if (typeof legacyValue === 'boolean') return legacyValue ? 'automatic' : 'manual'
      return DEFAULT_PROJECT_POLICY[key]
    }
    const bool = (key: keyof typeof DEFAULT_PROJECT_POLICY): boolean => (
      typeof parsed[key] === 'boolean' ? parsed[key] as boolean : DEFAULT_PROJECT_POLICY[key] as boolean
    )
    const integer = (key: keyof ProjectPolicy, fallback: number): number => (
      Number.isInteger(parsed[key]) ? parsed[key] as number : fallback
    )
    const revision = Number.isInteger(parsed.revision) && (parsed.revision as number) >= 0
      ? parsed.revision as number
      : 0
    return {
      autonomy,
      requirementReviewMode: mode('requirementReviewMode', 'autoRequirementReview'),
      codeReviewMode: mode('codeReviewMode', 'autoCodeReview'),
      autoTesting: bool('autoTesting'),
      autoRetry: bool('autoRetry'),
      autoCommit: bool('autoCommit'),
      autoPush: bool('autoPush'),
      autoMerge: bool('autoMerge'),
      requireRequirementConfirmation: bool('requireRequirementConfirmation'),
      requireFinalAcceptance: bool('requireFinalAcceptance'),
      reviewerDistinctModel: bool('reviewerDistinctModel'),
      maxAttempts: integer('maxAttempts', this.config.maxAttempts),
      maxReviewRetries: integer('maxReviewRetries', DEFAULT_PROJECT_POLICY.maxReviewRetries),
      maxTestRetries: integer('maxTestRetries', DEFAULT_PROJECT_POLICY.maxTestRetries),
      timeoutMinutes: integer('timeoutMinutes', DEFAULT_PROJECT_POLICY.timeoutMinutes),
      revision,
    }
  }

  projectAutonomy(projectId: string): Autonomy {
    return this.projectPolicy(projectId).autonomy
  }

  private ticketInProjectScope(ticket: TicketRecord, project: WorkbenchProject): boolean {
    return ticket.projectId === project.id && sameWorkbenchPath(ticket.projectRoot, project.projectRoot)
  }

  /**
   * 项目看板。`summary=true` 时省略 `tasks`（总览只需要统计/当前项，不传每个 Ticket 的节点/边/attempts）。
   * 完整模式与摘要模式共用同一份 Ticket 快照，口径不因读取方式不同而改变。
   */
  async board(projectId: string, summary = false): Promise<BoardView> {
    const project = await this.requireProject(projectId)
    const raw = this.store.tickets().filter(ticket => this.ticketInProjectScope(ticket, project))
    const queue = raw
      .filter(ticket => (ticket.status === 'READY' || ticket.status === 'REVIEW' || ticket.status === 'BLOCKED' && ticket.queuedRetry) && ticket.queuedAt)
      .sort((left, right) => (left.queuedAt ?? '').localeCompare(right.queuedAt ?? ''))
    const queuePosition = new Map(queue.map((ticket, index) => [ticket.ticketId, index + 1]))
    const views = raw.map(ticket => this.view(ticket))
    const tickets: BoardTicketView[] = raw.map((ticket, index) => {
      const view = views[index]
      const progress = stageProgress(view)
      const assignment = ticket.activeAssignmentId ? this.store.assignment(ticket.activeAssignmentId) : undefined
      const agent = assignment ? this.store.agent(assignment.agentId) : undefined
      const sessionId = assignment?.currentSessionId
      const session = sessionId ? this.store.session(sessionId) : undefined
      const last = this.store.events(ticket.ticketId).at(-1)
      return {
        ticket: view,
        progress,
        activeAgent: assignment?.status === 'RUNNING' && sessionId && session && agent
          ? { agentId: agent.agentId, name: agent.name, sessionId, startedAt: session.startedAt }
          : undefined,
        pendingApprovals: this.store.approvals(ticket.ticketId).filter(item => item.status === 'pending').length,
        queuePosition: queuePosition.get(ticket.ticketId),
        lastEvent: last ? { at: last.at, type: last.type, message: last.message } : undefined,
      }
    }).sort((left, right) => right.ticket.updatedAt.localeCompare(left.ticket.updatedAt))
    const stats = boardStats(views)
    const updatedAt = raw.reduce((latest, ticket) => ticket.updatedAt > latest ? ticket.updatedAt : latest, '')
    return {
      project: { id: project.id, name: project.name, projectRoot: project.projectRoot },
      autonomy: this.projectAutonomy(project.id),
      tickets,
      stats,
      health: {
        workers: this.activeWorkers(),
        occupiedWorkers: this.occupiedWorkers(),
        maxWorkers: this.config.maxConcurrentWorkers,
        queue: queue.length,
        effectsPending: this.effects.pending(),
        effectsFailed: this.effects.failed(),
      },
      orchestratorSessionId: Runtime.orchestratorSessionId(project.id, project.projectRoot),
      revision: raw.reduce((max, ticket) => Math.max(max, ticket.revision), 0),
      updatedAt,
      ...(summary ? {} : { tasks: raw.map(ticket => ({ ...this.taskWorkflow(ticket), queuePosition: queuePosition.get(ticket.ticketId) })) }),
    }
  }

  async setProjectPolicy(projectId: string, patch: unknown, expectedRevision?: number): Promise<BoardView> {
    const project = await this.requireProject(projectId)
    const previous = this.projectPolicy(project.id)
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('项目策略必须是对象')
    if (expectedRevision !== undefined && expectedRevision !== previous.revision) {
      throw new Error(`策略版本冲突：当前 revision ${previous.revision}，提交 revision ${expectedRevision}`)
    }
    const allowed = new Set([
      'autonomy', 'requirementReviewMode', 'codeReviewMode', 'autoTesting', 'autoRetry', 'autoCommit', 'autoPush', 'autoMerge',
      'requireRequirementConfirmation', 'requireFinalAcceptance', 'reviewerDistinctModel', 'maxAttempts', 'maxReviewRetries', 'maxTestRetries', 'timeoutMinutes',
    ])
    for (const key of Object.keys(patch)) if (!allowed.has(key)) throw new Error(`未知策略字段：${key}`)
    const next: ProjectPolicy = { ...previous, ...(patch as Partial<ProjectPolicy>), revision: previous.revision + 1 }
    if (!['manual', 'confirm', 'auto'].includes(next.autonomy)) throw new Error('无效的自主级别')
    for (const key of ['requirementReviewMode', 'codeReviewMode'] as const) {
      if (!['automatic', 'manual'].includes(next[key])) throw new Error(`${key} 必须是 automatic 或 manual`)
    }
    for (const key of [
      'autoTesting', 'autoRetry', 'autoCommit', 'autoPush', 'autoMerge',
      'requireRequirementConfirmation', 'requireFinalAcceptance', 'reviewerDistinctModel',
    ] as const) {
      if (typeof next[key] !== 'boolean') throw new Error(`${key} 必须是布尔值`)
    }
    if (next.autoPush) throw new Error('自动推送尚未接入，不能启用')
    if (next.autoMerge) throw new Error('自动合并尚未接入，不能启用')
    for (const [key, max] of [['maxAttempts', 20], ['maxReviewRetries', 20], ['maxTestRetries', 20], ['timeoutMinutes', 1440]] as const) {
      const value = next[key]
      if (!Number.isInteger(value) || value < 1 || value > max) throw new Error(`${key} 必须是 1-${max} 的整数`)
    }
    if (this.store.tickets().some(ticket => ticket.projectId === project.id && ticket.creationReceipt && !ticket.creationReceipt.complete)) {
      throw new Error('项目存在待恢复建单，请先恢复后再修改策略')
    }
    await this.store.putConfig(`project-policy:${project.id}`, JSON.stringify(next))
    await this.store.putConfig(`project:${project.id}:autonomy`, next.autonomy)
    const permissionChanged = (['autoCommit', 'autoPush', 'autoMerge', 'requireRequirementConfirmation', 'requireFinalAcceptance', 'reviewerDistinctModel'] as const)
      .some(key => previous[key] !== next[key])
    if (permissionChanged) {
      for (const ticket of this.store.tickets()) {
        if (ticket.projectId !== project.id || ['COMPLETED', 'FAILED', 'CANCELLED'].includes(ticket.status)) continue
        await this.policy.bumpPolicy(ticket, '项目策略变化')
      }
    }
    for (const ticket of this.store.tickets().filter(item => item.projectId === project.id)) {
      if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(ticket.status)) continue
      const reviewPlan = applyReviewPolicy(ticket.plan, next, true)
      await this.store.updateTicket(ticket.ticketId, current => ({
        ...current,
        autonomy: next.autonomy,
        maxAttempts: next.maxAttempts,
        plan: reviewPlan.plan,
        revision: current.revision + 1,
        updatedAt: new Date().toISOString(),
      }))
      if (reviewPlan.changed) {
        await this.store.appendEvent(ticket.ticketId, 'ticket.policy-plan-updated', '项目策略启用审核，已为未启动阶段补齐独立审核步骤')
      }
    }
    const automaticReviewChanged = (['requirementReviewMode', 'codeReviewMode'] as const)
      .some(key => previous[key] !== next[key])
    if (next.autonomy === 'auto' || automaticReviewChanged) {
      for (const ticket of this.store.tickets().filter(item => item.projectId === project.id && item.status === 'REVIEW')) {
        await this.maybeAutoAdvance(ticket.ticketId).catch(async error => {
          await this.store.appendEvent(ticket.ticketId, 'review.auto-dispatch-failed', String(error))
        })
      }
      await this.drainWorkerQueue().catch(() => undefined)
    }
    return this.board(project.id)
  }

  // 快捷自主级别开关与策略弹窗共用同一份 revision/CAS：不传 expectedRevision 会静默覆盖
  // 其他会话刚保存的审核模式、超时或重试上限，故从调用方透传当前 revision。
  async setProjectAutonomy(projectId: string, autonomy: Autonomy, expectedRevision?: number): Promise<BoardView> {
    return this.setProjectPolicy(projectId, { autonomy }, expectedRevision)
  }

  async setTicketAutonomy(ticketId: string, autonomy: Autonomy): Promise<TicketView> {
    if (!['manual', 'confirm', 'auto'].includes(autonomy)) throw new Error('无效的自主级别')
    const ticket = await this.store.updateTicket(ticketId, current => ({ ...current, autonomy, revision: current.revision + 1, updatedAt: new Date().toISOString() }))
    await this.store.appendEvent(ticketId, 'ticket.autonomy', `自主级别切换为 ${autonomy}`)
    if (autonomy === 'auto') await this.maybeAutoAdvance(ticketId).catch(() => undefined)
    return this.view(ticket)
  }

  async workflow(projectId: string, ticketId?: string): Promise<ProjectWorkflow> {
    const project = await this.requireProject(projectId)
    let tickets: TicketRecord[]
    if (ticketId) {
      const ticket = this.store.ticket(ticketId)
      if (!ticket || (ticket.creationReceipt && !ticket.creationReceipt.complete) || !this.ticketInProjectScope(ticket, project)) {
        throw new Error('任务单不存在或不属于当前项目，拒绝读取')
      }
      tickets = [ticket]
    } else {
      tickets = this.store.tickets().filter(ticket => this.ticketInProjectScope(ticket, project))
    }
    const tasks = tickets
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
      .map(ticket => this.taskWorkflow(ticket))
    return {
      project: { id: project.id, name: project.name, projectRoot: project.projectRoot },
      tasks,
      autonomy: this.projectAutonomy(project.id),
      orchestratorSessionId: Runtime.orchestratorSessionId(project.id, project.projectRoot),
      revision: tickets.reduce((max, ticket) => Math.max(max, ticket.revision), 0),
      updatedAt: tickets.reduce((latest, ticket) => ticket.updatedAt > latest ? ticket.updatedAt : latest, ''),
    }
  }

  private taskWorkflow(ticket: TicketRecord): TaskWorkflow {
    const view = this.view(ticket)
    const projected = projectExecutionState(ticket)
    const context = contextOf(projected)
    const pending = this.store.approvals(projected.ticketId).filter(item => item.status === 'pending').length
    const gate = this.latestGate(projected)
    const nextAction = view.nextAction ?? NO_NEXT_ACTION
    return buildTaskWorkflow({
      ticket: projected,
      view,
      context,
      nextAction,
      pendingApprovals: pending,
      gate,
      assignments: this.store.assignments(ticket.ticketId),
      sessions: this.store.sessions(ticket.ticketId),
      reports: this.store.settledReports(ticket.ticketId),
      deliverables: this.store.deliverables(ticket.ticketId),
      events: this.store.events(ticket.ticketId),
      agents: this.store.agents(),
    })
  }

  async workbenchContext(projectId: string): Promise<WorkbenchContextItem[]> {
    const project = await this.requireProject(projectId)
    const [assets, context] = await Promise.all([
      this.workbench.assets(project.id),
      this.workbench.context?.({ projectId: project.id, includeProject: false, includeAssets: false }),
    ])
    if (!assets && !context) return []
    const items: WorkbenchContextItem[] = []
    for (const row of assets?.requirements ?? []) {
      items.push({
        kind: 'requirement', id: row.requirementId, title: row.title, moduleId: row.moduleId,
        revision: row.updatedAt, updatedAt: row.updatedAt,
        summary: originSummary('requirement', row.title, row.description ?? ''),
      })
    }
    for (const row of assets?.proposals ?? []) {
      items.push({
        kind: 'proposal', id: row.proposalId, title: row.title, moduleId: row.moduleId,
        revision: row.updatedAt, updatedAt: row.updatedAt,
        summary: originSummary('proposal', row.title, row.description ?? row.plan ?? ''),
      })
    }
    for (const document of context?.documentIndex.documents ?? []) {
      const updatedAt = document.mtime ? new Date(document.mtime * 1000).toISOString() : undefined
      items.push({
        kind: 'document',
        id: document.path,
        title: document.title,
        moduleId: document.module,
        revision: `${document.mtime}:${document.bytes}`,
        ...(updatedAt ? { updatedAt } : {}),
        summary: `项目文档 · ${document.module} · ${document.bytes} bytes`,
      })
    }
    return items
  }

  async scenarioSources(projectId: string, kind: ScenarioSourceKind) {
    if (callerSessionId()) throw new Error('场景来源选择仅供用户使用')
    const project = await this.requireProject(projectId)
    return await this.deps.workControl?.scenarioSources?.(project.id, kind) ?? []
  }

  async assetDetail(projectId: string, kind: OriginKind, id: string): Promise<AssetDetailView> {
    const project = await this.requireProject(projectId)
    const resolved = await this.resolveAsset(project.id, kind, id)
    return resolved.detail
  }

  async attachContext(input: AttachContextInput): Promise<TicketDetailView> {
    const ticket = this.mustTicket(input.ticketId)
    if (['COMPLETED', 'CANCELLED', 'FAILED'].includes(ticket.status)) throw new Error(`任务单已结束（${ticket.status}），不能补充上下文`)
    const project = await this.requireProject(ticket.projectId)
    const assets = await this.workbench.assets(project.id)
    const resolved = await this.resolveAsset(project.id, input.source.kind, input.source.id, input.text)
    const now = new Date().toISOString()
    const origin: TaskOrigin = {
      ...input.source,
      title: input.source.title || resolved.title,
      moduleId: input.source.moduleId ?? resolved.moduleId,
      updatedAt: input.source.updatedAt ?? resolved.updatedAt,
      revision: input.source.revision ?? resolved.revision,
      summary: input.summary?.trim() || originSummary(input.source.kind, input.source.title || resolved.title, resolved.body),
    }
    const snapshotHash = shortHash(`${origin.kind}:${origin.id}:${origin.revision ?? ''}:${resolved.body}`)
    const incoming = importedStagesFor(origin, now, input.stage).map(item => ({
      ...item,
      snapshotHash,
      summary: item.summary,
    }))
    const importedStages = mergeImportedStages(ticket.importedStages, incoming)
    for (const item of importedStages) {
      if (input.source.kind === item.source.kind && input.source.id === item.source.id) {
        item.snapshotHash = snapshotHash
      }
    }
    const next = { ...ticket, origin: ticket.origin ?? origin, importedStages }
    const context = contextOf(next, assets)
    await this.writeContextArtifact(ticket, origin, resolved.body, snapshotHash)
    const status: TicketStatus = ticket.status === 'BLOCKED' && context.canContinue ? 'READY' : ticket.status
    await this.store.updateTicket(ticket.ticketId, current => ({
      ...current,
      origin: current.origin ?? origin,
      importedStages,
      status,
      blockedReason: context.canContinue ? undefined : current.blockedReason,
      contextStatus: context.status,
      contextMissing: context.missing,
      revision: current.revision + 1,
      updatedAt: now,
    }))
    await this.store.appendEvent(ticket.ticketId, 'context.attached', `补充上下文：${origin.kind} ${origin.title}`)
    if (context.canContinue && ticket.status === 'BLOCKED') {
      await this.store.appendEvent(ticket.ticketId, 'context.repaired', '上下文已补齐，可以继续')
    }
    // 缺失已补齐但来源快照过期时，挂载动作顺带刷新来源，避免「事件已记录、Ticket 仍 BLOCKED」。
    if (attachNeedsRefresh(context)) {
      return this.refreshContext(ticket.ticketId)
    }
    if (status === 'READY' && (ticket.autonomy === 'auto' || this.projectAutonomy(ticket.projectId) === 'auto')) {
      await this.drainWorkerQueue().catch(() => undefined)
    }
    return this.detail(this.mustTicket(ticket.ticketId))
  }

  async refreshContext(ticketId: string): Promise<TicketDetailView> {
    const ticket = this.mustTicket(ticketId)
    if (['COMPLETED', 'CANCELLED', 'FAILED'].includes(ticket.status)) throw new Error(`任务单已结束（${ticket.status}），不能刷新上下文`)
    const project = await this.requireProject(ticket.projectId)
    const assets = await this.workbench.assets(project.id)
    const importedStages: ImportedStage[] = []
    for (const item of ticket.importedStages ?? []) {
      if (item.source.kind !== 'requirement' && item.source.kind !== 'proposal' && item.source.kind !== 'document') {
        importedStages.push(item)
        continue
      }
      try {
        const resolved = await this.resolveAsset(project.id, item.source.kind, item.source.id)
        const hash = shortHash(`${item.source.kind}:${item.source.id}:${resolved.updatedAt ?? ''}:${resolved.body}`)
        importedStages.push({
          ...item,
          source: { ...item.source, title: resolved.title, moduleId: resolved.moduleId ?? item.source.moduleId, updatedAt: resolved.updatedAt, revision: resolved.revision ?? item.source.revision ?? hash },
          snapshotAt: new Date().toISOString(),
          snapshotHash: hash,
        })
      } catch {
        importedStages.push(item)
      }
    }
    const origin = ticket.origin ? { ...ticket.origin } : undefined
    if (origin) {
      try {
        const resolved = await this.resolveAsset(project.id, origin.kind, origin.id)
        origin.title = resolved.title
        origin.moduleId = resolved.moduleId ?? origin.moduleId
        origin.updatedAt = resolved.updatedAt
        origin.revision = resolved.revision ?? shortHash(`${resolved.updatedAt ?? ''}:${resolved.body}`)
      } catch {
        // Keep the last snapshot; contextOf marks a missing source as stale.
      }
    }
    const next = { ...ticket, origin, importedStages }
    const context = contextOf(next, assets)
    const status: TicketStatus = ticket.status === 'BLOCKED' && context.canContinue ? 'READY' : ticket.status
    await this.store.updateTicket(ticketId, current => ({
      ...current,
      origin,
      importedStages,
      status,
      blockedReason: context.canContinue ? undefined : current.blockedReason,
      contextStatus: context.status,
      contextMissing: context.missing,
      revision: current.revision + 1,
      updatedAt: new Date().toISOString(),
    }))
    await this.store.appendEvent(ticketId, 'context.refreshed', `上下文状态：${context.status}`)
    if (status === 'READY' && ticket.status === 'BLOCKED') {
      await this.store.appendEvent(ticketId, 'context.repaired', '上下文已刷新，可以继续')
    }
    return this.detail(this.mustTicket(ticketId))
  }

  private async resolveAsset(
    projectId: string,
    kind: OriginKind,
    id: string,
    text?: string,
  ): Promise<{ title: string; body: string; updatedAt?: string; moduleId?: string; revision?: string; detail: AssetDetailView }> {
    if (kind === 'text') {
      const body = (text ?? '').trim()
      if (!body) throw new Error('补充文本不能为空')
      const title = body.split('\n')[0]?.slice(0, 40) || '补充上下文'
      return { title, body, revision: shortHash(body), detail: { kind, id, title, body, fields: [] } }
    }
    if (kind === 'document') {
      const context = await this.workbench.context?.({ projectId, includeProject: false, includeAssets: false, documentPaths: [id] })
      const document = context?.documents.find(item => item.path === id)
      if (!document) throw new Error(`项目文档 ${id} 不存在或当前不可读取`)
      const updatedAt = document.mtime ? new Date(document.mtime * 1000).toISOString() : undefined
      const revision = `${document.mtime}:${document.bytes}`
      const fields = [
        { label: '路径', value: document.path },
        { label: '大小', value: `${document.bytes} bytes` },
        { label: '内容截断', value: document.truncated ? '是' : '否' },
      ]
      return {
        title: document.title, body: document.content, updatedAt, revision,
        detail: { kind, id, title: document.title, updatedAt, body: document.content, fields },
      }
    }
    const assets = await this.workbench.assets(projectId)
    if (kind === 'requirement') {
      const row = assets?.requirements?.find(item => item.requirementId === id)
      if (!row) throw new Error(`需求 ${id} 不存在，无法导入`)
      const criteria = (row.acceptanceCriteria ?? []).map(item => `- [${item.id}] ${item.text}`).join('\n')
      const body = [row.description ?? '', criteria].filter(Boolean).join('\n\n')
      const fields = [
        { label: '模块', value: row.moduleId ?? '' },
        { label: '状态', value: row.status ?? '' },
        { label: '验收标准', value: String(row.acceptanceCriteria?.length ?? 0) },
      ]
      return {
        title: row.title, body, updatedAt: row.updatedAt, moduleId: row.moduleId,
        revision: row.updatedAt, detail: { kind, id, title: row.title, moduleId: row.moduleId, status: row.status, updatedAt: row.updatedAt, body, fields },
      }
    }
    if (kind === 'proposal') {
      const row = assets?.proposals?.find(item => item.proposalId === id)
      if (!row) throw new Error(`方案 ${id} 不存在，无法导入`)
      const body = [row.description ?? '', row.plan ?? '', row.impact ? `影响：${row.impact}` : ''].filter(Boolean).join('\n\n')
      return {
        title: row.title, body, updatedAt: row.updatedAt, moduleId: row.moduleId,
        revision: row.updatedAt,
        detail: {
          kind, id, title: row.title, moduleId: row.moduleId, status: row.status, updatedAt: row.updatedAt, body,
          fields: [{ label: '模块', value: row.moduleId ?? '' }, { label: '状态', value: row.status ?? '' }],
        },
      }
    }
    const body = (text ?? '').trim()
    if (!body) throw new Error('该来源需要提供正文或摘要')
    const title = body.split('\n')[0]?.slice(0, 40) || '补充上下文'
    return { title, body, revision: shortHash(body), detail: { kind, id, title, body, fields: [] } }
  }

  private async writeContextArtifact(ticket: TicketRecord, origin: TaskOrigin, body: string, hash: string): Promise<void> {
    try {
      const dir = join(this.artifactDir(ticket), 'context')
      await mkdir(dir, { recursive: true })
      const name = `${origin.kind}-${origin.id.replace(/[^a-zA-Z0-9._-]/g, '_')}-${hash}.md`
      await writeFile(join(dir, name), `# ${origin.title}\n\n- 来源：${origin.kind} ${origin.id}\n- 快照：${hash}\n\n${body}\n`, 'utf8')
    } catch (error) {
      console.warn('[superagent] write context artifact failed', error)
    }
  }

  /** Capture the Host workspace before the new session is registered. A legacy ticket
   * may use the verified registration at dispatch, never a root learned from a tool call. */
  private async captureTicketWorkbenchScope(ticket: TicketRecord): Promise<WorkbenchToolScope | undefined> {
    const summary = await this.workbench.summary?.()
    const workspaceRoot = summary?.workspaceRoot ?? (await this.workbench.state?.())?.workspaceRoot
    const listed = summary?.projects.find(project => project.id === ticket.projectId)
    const registered = !summary || listed ? await this.workbench.project(ticket.projectId) : undefined
    const savedRoot = ticket.scenarioComposition?.workspaceIdentity
    if (registered && !sameWorkbenchPath(registered.projectRoot, ticket.projectRoot)) throw new Error('任务项目根已变化，拒绝派发会话')
    if (workspaceRoot && savedRoot && !sameWorkbenchPath(workspaceRoot, savedRoot)) throw new Error('任务所属工作区已变化，拒绝派发会话')
    if (!workspaceRoot || !registered?.projectRoot) return undefined
    return { workspaceRoot, projects: [{ id: ticket.projectId, projectRoot: ticket.projectRoot, projectPath: registered.projectPath }] }
  }

  /** Resolve at actual tool execution; never infer an old session's grant from current IDs. */
  async workbenchProjectScope(sessionId: string): Promise<WorkbenchToolScope | undefined> {
    const identity = this.policy.identity(sessionId)
    if (!identity) return undefined
    const denied: WorkbenchToolScope = { workspaceRoot: '', projects: [] }
    const bound = identity.workbenchScope
    if (identity.role === 'worker') {
      const ticket = this.store.ticket(identity.ticketId)
      if (!ticket?.projectRoot) return denied
      const saved = ticket.scenarioComposition?.workspaceIdentity
      if (bound) {
        if (saved && !sameWorkbenchPath(bound.workspaceRoot, saved)) return denied
        const project = bound.projects.find(project => project.id === ticket.projectId && sameWorkbenchPath(project.projectRoot, ticket.projectRoot))
        if (!project) return denied
        return { workspaceRoot: bound.workspaceRoot, projects: [project] }
      }
      return denied
    }
    if (!bound?.workspaceRoot) return denied
    const projects = bound.projects.filter(project => identity.projectIds?.includes(project.id))
    if (!identity.workId) return { workspaceRoot: bound.workspaceRoot, projects }
    const current = await this.deps.workControl?.context(identity.workId)
    if (!current || current.archived || !sameWorkbenchPath(current.workbenchWorkspaceRoot, bound.workspaceRoot)) return denied
    return { workspaceRoot: bound.workspaceRoot, projects: projects.filter(project =>
      current.projects.some(candidate => candidate.id === project.id && sameWorkbenchPath(candidate.projectRoot, project.projectRoot)
        && (!project.projectPath || sameWorkbenchPath(candidate.projectPath, project.projectPath)))) }
  }

  private latestGate(ticket: TicketRecord): EvalGate | undefined {
    const evaluation = ticket.latestEvalId ? this.store.eval(ticket.latestEvalId) : undefined
    return evaluation && evaluation.ticketId === ticket.ticketId && (!evaluation.stage || evaluation.stage === ticket.stage) ? evaluation.gate : undefined
  }

  /**
   * 读取范围由可信身份决定，不能只信工具参数：
   * - Worker / 绑定 Ticket 的主控：只读自己的 Ticket；
   * - 项目级主控：只读显式授权的 Project，且不允许省略范围列出全部 Ticket；
   * - 不带调用方（Host Remote、内部投影）：人类边界，保持原行为。
   */
  private readScope(callerSessionId?: string): { ticketId?: string; projectIds?: string[] } | undefined {
    if (!callerSessionId) return undefined
    const identity = this.policy.identity(callerSessionId)
    if (!identity) throw new Error(`会话 ${callerSessionId} 未注册，拒绝读取 Ticket`)
    if (identity.ticketId) return { ticketId: identity.ticketId }
    const projectIds = identity.projectIds ?? []
    if (projectIds.length === 0) throw new Error('主控会话缺少授权 Project 范围，拒绝读取 Ticket')
    return { projectIds }
  }

  tickets(projectId?: string, callerSessionId?: string): TicketView[] {
    const scope = this.readScope(callerSessionId)
    let rows = this.store.tickets()
    if (scope?.ticketId) {
      const own = rows.find(ticket => ticket.ticketId === scope.ticketId)
      if (!own) throw new Error('任务单不存在，拒绝读取')
      if (projectId && projectId !== own.projectId) throw new Error('读取范围超出当前任务单所属项目')
      rows = [own]
    } else if (scope?.projectIds) {
      if (projectId && !scope.projectIds.includes(projectId)) throw new Error('Project 不在授权范围内，拒绝读取')
      rows = rows.filter(ticket => scope.projectIds!.includes(ticket.projectId))
      if (projectId) rows = rows.filter(ticket => ticket.projectId === projectId)
    } else if (projectId) {
      rows = rows.filter(ticket => ticket.projectId === projectId)
    }
    return rows.map(ticket => this.view(ticket))
  }

  ticket(ticketId: string, callerSessionId?: string): TicketDetailView {
    const ticket = this.mustTicket(ticketId)
    const scope = this.readScope(callerSessionId)
    if (scope?.ticketId && scope.ticketId !== ticket.ticketId) throw new Error('Worker 只能读取所属任务单')
    if (scope?.projectIds && !scope.projectIds.includes(ticket.projectId)) throw new Error('Ticket 不属于授权 Project 范围，拒绝读取')
    return this.detail(ticket)
  }

  async ticketWithDelivery(ticketId: string): Promise<TicketDetailView> {
    const detail = this.ticket(ticketId)
    if (detail.decisionContext) {
      try {
        const current = await this.scopedHumanDecisionTicket(ticketId)
        await this.assertAdvanceGates(current, true)
      } catch (error) {
        detail.passBlocker = redactEvidenceText(error instanceof Error ? error.message : '无法核对验收条件')
      }
      const fresh = this.ticket(ticketId)
      if (fresh.decisionContext?.contextHash !== detail.decisionContext.contextHash) {
        return { ...fresh, decisionContext: undefined, passBlocker: '验收依据已更新，请刷新后核对。' }
      }
    }
    if (!detail.ticket.versionTarget || detail.ticket.pullRequest?.state !== 'MERGED' || !this.workbench.releaseTargetSnapshot) return detail
    try {
      const root = await this.versionSourceRoot(this.mustTicket(ticketId))
      const view = await this.workbench.releaseTargetSnapshot(detail.ticket.projectId)
      detail.versionDelivery = await versionDelivery(detail.ticket, view, root)
    } catch {
      // An inaccessible checkout or ledger must not hide the historical ticket.
    }
    return detail
  }

  async ticketToolAudit(ticketId: string, sessionId: string): Promise<SessionToolAuditView> {
    const ticket = this.mustTicket(ticketId)
    const session = this.store.session(sessionId)
    const assignment = session && this.store.assignment(session.assignmentId)
    if (!session || session.ticketId !== ticket.ticketId || !assignment || assignment.ticketId !== ticket.ticketId
      || assignment.agentId !== session.agentId || !assignment.sessionIds.includes(sessionId)) {
      throw new Error('Session 不属于该任务单，拒绝读取执行证据')
    }
    if (!['FAILED', 'INTERRUPTED', 'SUCCEEDED'].includes(session.status)) throw new Error('仅支持读取已结束的 Worker 会话')
    const project = await this.requireProject(ticket.projectId)
    if (resolve(project.projectRoot) !== resolve(ticket.projectRoot)) throw new Error('项目根目录已变更，拒绝读取旧会话')
    return this.deps.runtime.toolAudit(sessionId, session.metrics?.toolCalls)
  }

  agents(): AgentView[] {
    return this.store.agents().map(agent => ({ ...agent }))
  }

  async getCapabilityCatalog(): Promise<CapabilityView[]> {
    const workbench = this.deps.workbench.capabilityCatalog ? await this.deps.workbench.capabilityCatalog() : []
    const agents = capabilityCatalogOf({ agents: this.agents() })
    return [...agents, ...workbench].sort((left, right) => left.capabilityId.localeCompare(right.capabilityId))
  }

  async orchestratorId(projectId: string): Promise<{ sessionId: string }> {
    const project = await this.requireProject(projectId)
    return { sessionId: Runtime.orchestratorSessionId(project.id, project.projectRoot) }
  }

  async ensureOrchestrator(projectId: string, requestedSessionId: string): Promise<{ sessionId: string; created: boolean }> {
    const project = await this.requireProject(projectId)
    const sessionId = requestedSessionId || Runtime.orchestratorSessionId(project.id, project.projectRoot)
    const workspaceRoot = (await this.workbench.summary?.())?.workspaceRoot ?? (await this.workbench.state?.())?.workspaceRoot ?? ''
    const existing = this.policy.identity(sessionId)
    if (existing) {
      if (existing.workbenchScope && (!sameWorkbenchPath(existing.workbenchScope.workspaceRoot, workspaceRoot)
        || !existing.workbenchScope.projects.some(item => item.id === project.id && sameWorkbenchPath(item.projectRoot, project.projectRoot)
          && (!item.projectPath || sameWorkbenchPath(item.projectPath, project.projectPath))))) {
        throw new Error('主控会话所属工作区或项目根已变化，请重新建立主控会话')
      }
      await this.ensureControlMembership(project.projectRoot, sessionId)
      return { sessionId, created: false }
    }
    const agent = await this.runtime.ensureSession({
      sessionId,
      projectRoot: project.projectRoot,
      preset: 'workbench-orchestrator',
      permission: 'read-only',
      title: '开发工作台主控 Agent',
      roleText: ORCHESTRATOR_PROMPT,
    })
    await this.ensureControlMembership(project.projectRoot, sessionId)
    this.policy.register({
      sessionId,
      ticketId: '',
      assignmentId: '',
      agentId: agent.id,
      role: 'orchestrator',
      preset: 'workbench-orchestrator',
      projectIds: [project.id],
      ...(workspaceRoot ? { workbenchScope: { workspaceRoot, projects: [{ id: project.id, projectRoot: project.projectRoot, projectPath: project.projectPath }] } } : {}),
    })
    return { sessionId, created: true }
  }

  orchestratorSession(projectId: string, projectRoot: string): string {
    return Runtime.orchestratorSessionId(projectId, projectRoot)
  }

  private kickoffTail: Promise<void> = Promise.resolve()

  recordWorkKickoff(input: WorkKickoffInput): Promise<WorkKickoffReceipt> {
    const result = this.kickoffTail.then(() => this.updateWorkKickoff(input))
    this.kickoffTail = result.then(() => {}, () => {})
    return result
  }

  private async updateWorkKickoff(input: WorkKickoffInput): Promise<WorkKickoffReceipt> {
    const { workId, sessionId, requestId, status } = input
    if (!workId || typeof requestId !== 'string' || !requestId.trim() || requestId.length > 256
      || !['unknown', 'accepted', 'refused'].includes(status) || sessionId !== Runtime.workSessionId(workId)) {
      throw new Error('启动请求与主控会话不匹配')
    }
    const context = await this.deps.workControl?.context(workId)
    const identity = this.policy.identity(sessionId)
    const scope = identity?.workbenchScope
    if (!context || context.archived || context.workId !== workId || context.missingProjectIds.length
      || identity?.role !== 'orchestrator' || identity.workId !== workId || !scope
      || !sameWorkbenchPath(scope.workspaceRoot, context.workbenchWorkspaceRoot ?? context.workspaceRoot)
      || scope.projects.length !== context.projects.length || context.projectIds.length !== context.projects.length
      || context.projects.some(p => !context.projectIds.includes(p.id) || !scope.projects.some(q =>
        q.id === p.id && sameWorkbenchPath(q.projectRoot, p.projectRoot) && q.projectPath === p.projectPath))) {
      throw new Error('工作区、项目或主控绑定已变化，无法启动')
    }
    const key = 'work-kickoff:' + createHash('sha256').update(workId).digest('hex')
    const binding = createHash('sha256').update(JSON.stringify([scope.workspaceRoot, context.workspaceRoot,
      context.primaryProjectId, context.projects.map(p => [p.id, p.projectRoot, p.projectPath]).sort()])).digest('hex')
    const raw = this.store.idempotency(key)
    const prior = raw === undefined ? undefined : JSON.parse(raw)
    if (raw !== undefined && (!prior || prior.binding !== binding || prior.workId !== workId || prior.sessionId !== sessionId
      || !prior.requestId || !['unknown', 'accepted', 'refused'].includes(prior.status))) throw new Error('无法核对原工作启动记录')
    if (status === 'unknown') {
      if (prior && (prior.status !== 'refused' || prior.requestId === requestId)) {
        return { workId, sessionId, requestId: prior.requestId, status: prior.status, send: false }
      }
    } else if (!prior || prior.requestId !== requestId || (prior.status !== 'unknown' && prior.status !== status)) {
      throw new Error('启动回执与原请求不一致')
    }
    const record = { workId, sessionId, requestId, status }
    this.verifyDecisionOwner()
    await this.store.putIdempotency(key, JSON.stringify({ ...record, binding, actor: 'owner' }))
    return { ...record, send: status === 'unknown' }
  }

  /** Read-only Work context for opening the Work-scoped main control. */
  async workControlContext(workId: string): Promise<WorkControlView> {
    const context = await this.deps.workControl?.context(workId)
    if (!context) throw new Error('工作任务不存在或不可访问：' + workId)
    if (context.archived) throw new Error('工作任务已归档：' + workId)
    return {
      sessionId: Runtime.workSessionId(context.workId),
      workId: context.workId,
      title: context.title,
      workspaceRoot: context.workspaceRoot,
      projectIds: context.projectIds,
      missingProjectIds: context.missingProjectIds,
      ...(context.primaryProjectId ? { primaryProjectId: context.primaryProjectId } : {}),
    }
  }

  /** Ensure a Work-scoped orchestrator session and persist its Work binding. */
  async ensureWorkControl(workId: string, requestedSessionId: string, boundBy: string): Promise<{ sessionId: string; workspaceId: string; title: string }> {
    const context = await this.deps.workControl?.context(workId)
    if (!context) throw new Error('工作任务不存在或不可访问：' + workId)
    if (context.archived) throw new Error('工作任务已归档：' + workId)
    const sessionId = Runtime.workSessionId(context.workId)
    if (requestedSessionId && requestedSessionId !== sessionId) throw new Error('主控会话与工作任务不匹配：' + requestedSessionId)
    const identity = this.policy.identity(sessionId)
    const workspaceRoot = context.workbenchWorkspaceRoot ?? (await this.workbench.state?.())?.workspaceRoot ?? ''
    const workbenchScope: WorkbenchToolScope | undefined = workspaceRoot
      ? { workspaceRoot, projects: context.projects.map(project => ({ id: project.id, projectRoot: project.projectRoot, projectPath: project.projectPath })) } : undefined
    if (identity?.workbenchScope && (!workbenchScope || !sameWorkbenchPath(identity.workbenchScope.workspaceRoot, workspaceRoot)
      || identity.workbenchScope.projects.some(project => workbenchScope.projects.some(candidate =>
        candidate.id === project.id && (!sameWorkbenchPath(candidate.projectRoot, project.projectRoot)
          || Boolean(project.projectPath && !sameWorkbenchPath(candidate.projectPath, project.projectPath))))))) {
      throw new Error('主控会话所属工作区或项目根已变化，请重新建立主控会话')
    }
    let agent = this.runtime.agent(sessionId)
    if (!identity || !agent) {
      agent = await this.runtime.ensureSession({
        sessionId,
        projectRoot: context.workspaceRoot,
        preset: 'workbench-orchestrator',
        permission: 'read-only',
        title: `工作任务主控 · ${context.title.slice(0, 60)}`,
        roleText: ORCHESTRATOR_PROMPT,
      })
      this.policy.register({ sessionId, ticketId: '', assignmentId: '', agentId: agent.id, role: 'orchestrator', preset: 'workbench-orchestrator', workId: context.workId, projectIds: context.projectIds, workbenchScope })
    } else if (identity.workId !== context.workId) {
      throw new Error('主控会话已被其他工作任务占用：' + sessionId)
    }
    await this.ensureControlMembership(context.workspaceRoot, sessionId)
    this.runtime.section(agent, buildWorkControlPrompt(context), 'dsh-workbench-work-control')
    await this.bindWorkControl(context, sessionId, boundBy)
    const boundIdentity = this.policy.identity(sessionId)
    if (boundIdentity?.workId === context.workId) {
      this.policy.register({ ...boundIdentity, projectIds: [...context.projectIds], workbenchScope })
    }
    const workspaceId = await this.runtime.workspaceId(context.workspaceRoot)
    return { sessionId, workspaceId, title: context.title }
  }

  private async ensureControlMembership(root: string, sessionId: string): Promise<void> {
    const outcome = await this.runtime.attachExisting(root, sessionId)
    if (!outcome.ok) throw new Error('主控会话无法归入项目：' + outcome.reason)
  }

  private async bindWorkControl(context: WorkControlContext, sessionId: string, boundBy: string): Promise<void> {
    const port = this.deps.workControl
    if (!port) throw new Error('工作任务主控端口未加载')
    const binding = {
      sessionId,
      workspaceRoot: context.workspaceRoot,
      boundBy,
      ...(context.primaryProjectId ? { projectId: context.primaryProjectId } : {}),
    }
    let revision = context.revision
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await port.bind(context.workId, binding, revision)
        return
      } catch (error) {
        if (attempt === 1) throw error
        const latest = await port.context(context.workId)
        if (!latest) throw error
        revision = latest.revision
      }
    }
  }

  private async prepareTicket(input: CreateTicketInput, confirmedWork?: WorkControlContext) {
    const title = input.title.trim()
    const goal = input.goal.trim()
    if (!title) throw new Error('任务标题不能为空')
    if (!goal) throw new Error('任务目标不能为空')
    const project = await this.requireProject(input.projectId)
    const dependsOn = normalizeTicketDependencies(input.dependsOn, project.id, id => this.store.ticket(id))
    const callSession = callerSessionId()
    const callerWorkId = callSession ? Runtime.workIdFromSession(callSession) : undefined
    let workContext = confirmedWork
    if (callerWorkId) {
      if (!this.deps.workControl) throw new Error('工作任务主控端口未加载')
      workContext = await this.deps.workControl.context(callerWorkId)
      if (!workContext) throw new Error('工作任务不存在或不可访问：' + callerWorkId)
      if (workContext.archived) throw new Error('工作任务已归档，不能建单：' + callerWorkId)
      if (workContext.projectIds.length > 0 && !workContext.projectIds.includes(project.id)) {
        throw new Error(`任务单项目必须属于该工作任务的关联项目：${project.id}`)
      }
    }
    if (callSession && input.scenarioEntry && input.scenarioEntry !== workContext?.scenarioId) {
      throw new Error('Agent 必须沿用工作任务已保存的场景入口')
    }
    const entry = workContext?.scenarioId ?? input.scenarioEntry
    if (input.scenarioStepIds && (!entry || callSession)) throw new Error('跨场景步骤必须由用户明确确认')
    if (entry && workContext && !workContext.projectIds.includes(project.id)) {
      throw new Error('场景工作任务必须明确关联本次执行项目')
    }
    if (input.scenarioSource && (!entry || callSession)) throw new Error('直接场景来源必须由用户选择')
    const selected = input.scenarioSource
    if (selected && (!['requirement', 'proposal', 'defect', 'test_report'].includes(selected.assetType)
      || typeof selected.assetId !== 'string' || !selected.assetId.trim() || selected.assetId.length > 256)) {
      throw new Error('场景来源类型或编号无效')
    }
    const source = workContext?.scenarioSource ?? (selected ? {
      projectId: project.id, assetType: selected.assetType, assetId: selected.assetId.trim(), revision: selected.revision,
    } : undefined)
    const routeInput = { entry, kind: input.kind, stages: input.stages, risk: input.workflowRisk, sourceType: source?.assetType }
    const sceneRoute = entry ? resolveCompositionRoute(routeInput) : undefined
    const kind = sceneRoute?.kind ?? (input.kind?.trim() || 'requirement')
    const technicalAudit = kind === TECHNICAL_AUDIT ? normalizeAuditScope(input.technicalAudit) : undefined
    if (input.technicalAudit !== undefined && !technicalAudit) throw new Error('仅 technical-audit 类型可以提交审计范围')
    if (technicalAudit && (callSession || input.stages?.length || input.plan?.length || input.origin || input.importedStages?.length)) {
      throw new Error('技术审计须由用户直接确认范围并建单，不接受 Agent 提交、自定义阶段或导入任务')
    }
    const workflowRisk = input.workflowRisk
    if (workflowRisk !== undefined && !['low', 'medium', 'high'].includes(workflowRisk)) throw new Error('流程风险必须是 low、medium 或 high')
    const route = sceneRoute?.route ?? resolveWorkflowRoute(kind, input.stages, workflowRisk)
    if (route.needsPlanConfirmation) throw new Error('已确认高风险，缩短阶段不可执行；请先确认完整计划')
    const stages: StageState[] = route.stages.map(name => ({ name, status: 'PENDING' }))
    const origin = input.origin
    const requirementIds = [...new Set([
      ...((input.links ?? []).filter(link => link.kind === 'requirement').map(link => link.id)),
      ...(origin?.kind === 'requirement' ? [origin.id] : []),
      ...(source?.assetType === 'requirement' ? [source.assetId] : []),
    ])]
    const versionTarget = requirementIds.length && this.workbench.releaseTargetSnapshot
      ? await resolveVersionTarget(await this.workbench.releaseTargetSnapshot(project.id), project.id, project.projectRoot, requirementIds, project.sourceCheckoutPath) : undefined
    const imported = input.importedStages?.length
      ? input.importedStages
      : origin && !(workContext && origin.kind === 'text') ? importedStagesFor(origin) : []
    const importedNames = new Set(imported.map(item => item.stage))
    for (const item of stages) {
      if (importedNames.has(item.name)) item.status = 'PASSED' as never
    }
    // An exact-version requirement follow-up may explicitly schedule new work in an imported stage.
    // Imported context is not a receipt for that newly requested execution.
    if (!entry && kind === 'requirement' && origin?.kind === 'requirement' && origin.revision?.startsWith('RV-')
      && input.stages?.includes('requirements') && input.plan?.some(step => step.stage === 'requirements' && step.role !== 'review')
      && stages.every(item => item.status === 'PASSED')) {
      const selected = stages.find(item => item.name === 'requirements')
      if (selected) selected.status = 'PENDING'
    }
    const stage = stages.find(item => item.status !== 'PASSED')?.name ?? stages[0].name
    const auditAcceptance = technicalAudit?.paths.map((path, index) => ({
      acId: `AC-AUDIT-${index + 1}`,
      text: `核验 ${path}，记录已覆盖维度及未覆盖项`,
    }))
    const acceptance: AcceptanceItem[] = (auditAcceptance ?? input.acceptance ?? []).map((item, index) => ({
      acId: item.acId ?? `AC-${String(index + 1).padStart(2, '0')}`,
      text: item.text,
      status: 'pending' as const,
    })).filter(item => item.text.trim())
    const projectPolicy = this.projectPolicy(project.id)
    const rawPlan: PlanStep[] = technicalAudit
      ? [{
        id: 'step-technical-audit',
        title: '只读技术审计',
        stage: 'analysis',
        agentId: 'agent-developer',
        role: 'execute',
        status: 'PENDING',
        instruction: [
          '只能调用 dsh_superagent_audit_read 读取以下明确范围，不运行命令、不进行测试、不修改项目。',
          `审计文件：${technicalAudit.paths.join('、')}`,
          `审计维度：${technicalAudit.dimensions.join('、')}`,
          `时间盒：最多 ${technicalAudit.timeboxMinutes} 分钟（也受项目超时限制）。`,
          '通过 dsh_superagent_report 提交：范围与未覆盖项、文件 × 维度覆盖、分级发现、影响、已核验引用、修复建议。evidence 使用 kind=audit-file 和读取工具原样返回的 locator。',
          '不要创建产物或附件，不把未读取或未运行的检查写成已通过。发现项由人复核，修复另建任务。',
        ].join('\n'),
      }]
      : input.plan?.length
      ? input.plan
      : defaultPlan(stages.filter(item => item.status !== 'PASSED').map(item => item.name), projectPolicy)
    const needsWorkAnalysis = Boolean(workContext && stages.some(item => item.name === 'analysis' && item.status !== 'PASSED')
      && !rawPlan.some(step => step.stage === 'analysis'))
    const normalizedInput = needsWorkAnalysis ? [
      { ...defaultPlan(['analysis'], projectPolicy)[0], id: 'work-analysis', title: '产品分析',
        instruction: '核对本次工作目标、范围、约束和验收条件，记录重要假设与未决问题。对话背景只作参考，不算已完成。' },
      ...rawPlan,
    ] : rawPlan
    const normalized = normalizePlan(entry && !input.plan?.length && !technicalAudit
      ? adaptDefaultCompositionPlan(kind, normalizedInput, input.scenarioStepIds, entry) : normalizedInput, goal, input.agentId)
    const plan = applyReviewPolicy(route.riskUpgrade ? normalized.map(step => ({ ...step, status: 'PENDING' as const })) : normalized, projectPolicy).plan
    if (route.riskUpgrade) assertUpgradedWorkflow(plan, stages)
    assertPlanDependencies(plan, stages.map(item => item.name))
    const composition = entry ? await this.readScenarioComposition(project.id) : undefined
    const sourceFingerprint = composition && source ? await this.readScenarioSourceFingerprint(source, composition.workspaceRoot) : undefined
    const preview = composition ? resolveCompositionPreview({
      ...routeInput, composition, target: { workspaceRoot: composition.workspaceRoot, projectId: project.id },
      plan, completedStages: stages.filter(item => item.status === 'PASSED').map(item => item.name),
      agents: this.store.agents(), stepScenarioIds: input.scenarioStepIds,
    }) : undefined
    const confirmation = preview && preview.resolution !== 'blocked'
      ? createHash('sha256').update(JSON.stringify({
        projectId: project.id, title, goal, source, sourceFingerprint, acceptance, dependsOn, origin, versionTarget,
        work: workContext && { id: workContext.workId, revision: workContext.revision },
        imported: imported.map(({ snapshotAt: _snapshotAt, ...item }) => item), preview,
        autonomy: input.autonomy ?? projectPolicy.autonomy, priority: input.priority ?? 'P1',
      })).digest('hex') : undefined
    return { title, goal, project, dependsOn, workContext, source, sourceFingerprint, entry, kind, technicalAudit, workflowRisk, route, stages, stage, origin, imported, acceptance, projectPolicy, plan, versionTarget, preview: preview && { ...preview, confirmation } }
  }

  private scenarioSnapshot(entry: string, preview: ReturnType<typeof resolveCompositionPreview>,
    source?: WorkControlContext['scenarioSource'], workId?: string, sourceFingerprint?: string, planFingerprint?: string): NonNullable<TicketRecord['scenarioComposition']> {
    return {
      entry, resolverVersion: preview.resolverVersion, workspaceIdentity: preview.config.workspaceRoot,
      workspaceRevision: preview.config.workspaceRevision, projectRevision: preview.config.projectRevision,
      scenarioVersions: preview.config.scenarioVersions, primaryScenarioIds: preview.primaryScenarioIds,
      requiredScenarioIds: preview.requiredScenarioIds,
      steps: preview.steps.map(item => {
        if (!item.agentId || !item.preset) throw new Error('场景计划缺少可派发角色')
        return { stepId: item.step.id, scenarioIds: item.scenarioIds, agentId: item.agentId, preset: item.preset }
      }),
      ...(source ? { source } : {}),
      ...(workId ? { workId } : {}),
      ...(sourceFingerprint ? { sourceFingerprint } : {}),
      ...(planFingerprint ? { planFingerprint } : {}),
    }
  }

  private async readScenarioSourceFingerprint(
    source: NonNullable<WorkControlContext['scenarioSource']>, workspace: string,
  ): Promise<string> {
    const current = await this.deps.workControl?.sourceVersion?.(workspace, source)
    if (!current?.fingerprint) throw new Error('原始来源无法核对，请刷新工作台并检查资产是否仍存在')
    if (source.revision !== undefined && source.revision !== current.revision) {
      throw new Error('原始来源版本已变化，请从最新资产重新发起')
    }
    return current.fingerprint
  }

  private async checkScenarioSource(saved: NonNullable<TicketRecord['scenarioComposition']>): Promise<string | undefined> {
    if (!saved.source) return undefined
    const fingerprint = await this.readScenarioSourceFingerprint(saved.source, saved.workspaceIdentity)
    if (saved.sourceFingerprint && saved.sourceFingerprint !== fingerprint) {
      throw new Error('原始来源内容已变化，请从最新资产重新发起')
    }
    return fingerprint
  }

  private async checkScenarioWork(ticket: TicketRecord): Promise<void> {
    const saved = ticket.scenarioComposition
    if (!saved?.workId) return
    const work = await this.deps.workControl?.context(saved.workId)
    const source = work?.scenarioSource
    if (!work || work.workId !== saved.workId || work.archived || !work.projectIds.includes(ticket.projectId) || work.scenarioId !== saved.entry
      || source?.projectId !== saved.source?.projectId || source?.assetType !== saved.source?.assetType
      || source?.assetId !== saved.source?.assetId || source?.revision !== saved.source?.revision) {
      throw new Error('关联工作或来源已变化，请复核来源后重新建单')
    }
  }

  private async readScenarioComposition(projectId: string) {
    const composition = await this.deps.workControl?.composition?.(projectId)
    if (!composition || composition.projectId !== projectId) throw new Error('无法读取当前项目的场景组合')
    return composition
  }

  private async assertFreshScenarioComposition(ticket: TicketRecord): Promise<void> {
    const saved = ticket.scenarioComposition
    if (!saved || this.store.assignments(ticket.ticketId).length > 0) return
    await this.checkScenarioWork(ticket)
    const current = await this.readScenarioComposition(ticket.projectId)
    if (hasLegacyProfessionalReviewPlan(ticket) || saved.resolverVersion !== COMPOSITION_RESOLVER_VERSION || current.workspaceRoot !== saved.workspaceIdentity
      || current.workspaceRevision !== saved.workspaceRevision || current.projectRevision !== saved.projectRevision
      || JSON.stringify(current.scenarioVersions) !== JSON.stringify(saved.scenarioVersions)) {
      throw new Error(SCENARIO_STALE)
    }
    const fingerprint = await this.checkScenarioSource(saved)
    if (fingerprint !== saved.sourceFingerprint) throw new Error(SCENARIO_STALE)
  }

  async previewTicketComposition(input: CreateTicketInput) {
    const { preview } = await this.prepareTicket(input)
    return preview
  }

  async previewWorkTicketComposition(input: CreateTicketInput, sessionId: string) {
    const workId = Runtime.workIdFromSession(sessionId)
    if (!workId) return undefined
    const identity = this.assertLiveAuthority(sessionId)
    if (identity.role !== 'orchestrator' || identity.workId !== workId || callerSessionId() !== sessionId) {
      throw new Error('当前会话不能预览该工作任务')
    }
    const safeInput = { ...input, autonomy: 'confirm' as const, requestId: undefined, scenarioConfirmation: undefined }
    const marker = {}
    this.workScenarioPreviews.set(workId, marker)
    let latest = false
    let prepared: Awaited<ReturnType<SuperagentService['prepareTicket']>>
    try {
      prepared = await this.prepareTicket(safeInput)
    } finally {
      latest = this.workScenarioPreviews.get(workId) === marker
      if (latest) this.workScenarioPreviews.delete(workId)
    }
    const { preview, workContext, acceptance, plan, route, kind } = prepared
    if (!workContext || !workContext.projectIds.includes(input.projectId)) return undefined
    const steps = preview?.steps.map(({ step, requestedAgentId, scenarioIds }) => ({
      stepId: step.id, title: step.title, stage: step.stage, agentId: requestedAgentId, scenarioIds,
    })) ?? plan.map(step => ({ stepId: step.id, title: step.title, stage: step.stage, agentId: step.agentId, scenarioIds: [] as string[] }))
    const present = { kind: preview?.kind ?? kind, stages: route.stages,
      primaryScenarioIds: preview?.primaryScenarioIds ?? [], requiredScenarioIds: preview?.requiredScenarioIds ?? [],
      diagnostics: preview?.diagnostics ?? [], resolution: preview?.resolution ?? 'resolved' as const, steps }
    if (latest && !this.workScenarioDrafts.get(workId)?.pending) {
      if (Buffer.byteLength(JSON.stringify(safeInput)) > 64 * 1024) throw new Error('待确认草稿超过 64 KiB，请缩小任务范围')
      const draftId = randomUUID()
      const oldest = [...this.workScenarioDrafts].find(([id, item]) => id !== workId && !item.pending)
      if (!this.workScenarioDrafts.has(workId) && this.workScenarioDrafts.size >= 128) {
        if (!oldest) throw new Error('待确认草稿过多，请稍后重试')
        this.workScenarioDrafts.delete(oldest[0])
      }
      this.workScenarioDrafts.delete(workId)
      this.workScenarioDrafts.set(workId, {
        revision: workContext.revision, expiresAt: Date.now() + 30 * 60_000, confirmation: preview?.confirmation,
        input: { ...safeInput, requestId: 'work-scenario:' + draftId },
        draft: {
          draftId, projectId: input.projectId, title: input.title, goal: input.goal,
          acceptance: acceptance.map(item => item.text),
          instructions: (preview?.steps.map(item => item.step) ?? plan).map(step => ({ stepId: step.id, text: step.instruction, dependsOn: step.dependsOn })),
          preview: present,
        },
      })
    }
    return {
      route,
      ...present,
      ...(present.resolution !== 'blocked' ? { nextAction: '请用户打开关联 Work，读取待确认场景草稿并人工建单。' } : {}),
      steps,
    }
  }

  async workScenarioDraft(workId: string): Promise<WorkScenarioDraft | null> {
    if (callerSessionId()) throw new Error('仅用户可以读取待确认草稿')
    const item = this.workScenarioDrafts.get(workId)
    if (!item || item.ticket || item.expiresAt <= Date.now()) return null
    const context = await this.deps.workControl?.context(workId)
    if (this.workScenarioDrafts.get(workId) !== item || !context || context.workId !== workId || context.archived || context.revision !== item.revision || !context.projectIds.includes(item.draft.projectId)) return null
    return item.draft
  }

  async confirmWorkScenarioDraft(workId: string, draftId: string): Promise<TicketView> {
    if (callerSessionId()) throw new Error('仅用户可以确认场景草稿')
    const item = this.workScenarioDrafts.get(workId)
    if (!item || item.draft.draftId !== draftId || item.expiresAt <= Date.now()) throw new Error('草稿已变化或过期，请重新读取')
    if (item.pending) throw new Error('草稿正在确认，请稍后重试')
    item.pending = true
    try {
      const context = await this.deps.workControl?.context(workId)
      if (!context || context.workId !== workId || context.archived || !context.projectIds.includes(item.draft.projectId)) {
        throw new Error('工作任务或执行项目不可用')
      }
      if (item.ticket) return item.ticket
      if (context.revision !== item.revision) throw new Error('工作任务已变化，请通过主控重新预览')
      if (item.draft.preview.resolution === 'blocked') throw new Error('草稿有阻塞项，请先修改方案')
      const ticket = await this.persistTicket({ ...item.input, scenarioConfirmation: item.confirmation }, 'ui', context)
      item.ticket = ticket
      return ticket
    } finally {
      item.pending = false
    }
  }

  async createTicket(input: CreateTicketInput, createdBy: string): Promise<TicketView> {
    if (input.requestId?.startsWith('work-scenario:')) throw new Error('请求标识由场景草稿确认保留')
    const caller = callerSessionId()
    const workId = caller ? Runtime.workIdFromSession(caller) : undefined
    const draft = workId ? this.workScenarioDrafts.get(workId) : undefined
    if (draft && !draft.ticket && draft.expiresAt > Date.now()) throw new Error('请在 SuperAgent 看板确认草稿并建单')
    return this.persistTicket(input, createdBy)
  }

  private ticketCreationTail: Promise<void> = Promise.resolve()

  private async persistTicket(input: CreateTicketInput, createdBy: string, confirmedWork?: WorkControlContext): Promise<TicketView> {
    // Ticket IDs and create keys share one durable namespace. Serialize the local writer
    // until the creation receipt is committed so simultaneous requests cannot reuse IDs.
    const previous = this.ticketCreationTail
    let release!: () => void
    this.ticketCreationTail = new Promise<void>(resolve => { release = resolve })
    await previous
    try { return await this.persistTicketLocked(input, createdBy, confirmedWork) }
    finally { release() }
  }

  private async persistTicketLocked(input: CreateTicketInput, createdBy: string, confirmedWork?: WorkControlContext): Promise<TicketView> {
    const createKey = input.requestId ? 'create:project:v2:' + createHash('sha256').update(JSON.stringify([input.projectId, input.requestId])).digest('hex') : undefined
    const stable = (value: unknown): unknown => Array.isArray(value) ? value.map(stable)
      : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, item]) => [key, stable(item)])) : value
    const intentHash = createKey ? createHash('sha256').update(JSON.stringify(stable({ input, workId: confirmedWork?.workId }))).digest('hex') : undefined
    if (createKey) {
      const scoped = this.store.idempotency(createKey)
      const legacyId = this.store.idempotency(`create:${input.requestId}`)
      const stored = scoped ? JSON.parse(scoped) as { ticketId: string; intentHash: string } : undefined
      const pending = this.store.tickets().find(ticket => ticket.creationReceipt?.key === createKey)
      const receipt = stored ?? (pending ? { ticketId: pending.ticketId, intentHash: pending.creationReceipt!.intentHash } : undefined)
      const existing = receipt ? this.store.ticket(receipt.ticketId) : legacyId ? this.store.ticket(legacyId) : undefined
      if (pending && stored && pending.ticketId !== stored.ticketId) throw new Error('Ticket creation receipt mismatch')
      if (receipt && (!existing || existing.projectId !== input.projectId || receipt.intentHash !== intentHash)) throw new Error('同一项目请求标识与已保存任务或请求内容不一致')
      if (existing?.projectId === input.projectId) {
        const project = await this.requireProject(input.projectId)
        const caller = callerSessionId()
        const workId = confirmedWork?.workId ?? (caller ? Runtime.workIdFromSession(caller) : undefined)
        if (relative(project.projectRoot, existing.projectRoot) !== '' || (workId && !existing.links.some(link => link.kind === 'work' && link.id === workId))) throw new Error('已保存任务不属于当前项目或工作上下文')
        const completed = await this.finishTicketCreation(existing)
        if (existing.creationReceipt && !existing.creationReceipt.complete && completed.status === 'READY' && completed.autonomy === 'auto') {
          await this.drainWorkerQueue().catch(() => undefined)
        }
        return this.view(this.mustTicket(completed.ticketId))
      }
    }
    const {
      title, goal, project, dependsOn, workContext, source, sourceFingerprint, entry, kind, technicalAudit, workflowRisk,
      route, stages, stage, origin, imported, acceptance, projectPolicy, plan, preview, versionTarget,
    } = await this.prepareTicket(input, confirmedWork)
    if (confirmedWork) {
      const current = await this.deps.workControl?.context(confirmedWork.workId)
      if (!current || current.workId !== confirmedWork.workId || current.archived || current.revision !== confirmedWork.revision
        || !current.projectIds.includes(project.id)) throw new Error('工作任务已变化，请通过主控重新预览')
    }
    const needsConfirmation = preview?.resolution === 'needs-confirmation' || Boolean(entry && !workContext)
    if (preview?.resolution === 'blocked' || (preview && needsConfirmation
      && (callerSessionId() || createdBy !== 'ui' || input.scenarioConfirmation !== preview.confirmation))) {
      const reason = preview.diagnostics.filter(item => item.severity !== 'info').map(item => item.message).join('；')
      throw new Error(preview.resolution === 'blocked' ? reason : '请重新预览并确认场景任务：' + reason)
    }
    if (input.scenarioConfirmation && input.scenarioConfirmation !== preview?.confirmation) throw new Error('场景计划已变化，请重新预览并确认')
    const scenarioComposition = preview && entry
      ? this.scenarioSnapshot(entry, preview, source, workContext?.workId, sourceFingerprint, preview.confirmation) : undefined
    const sourceKind = input.sourceKind ?? (workContext ? 'work' : createdBy.startsWith('sa-orchestrator') ? 'chat' : 'workbench')
    const ticketId = this.nextTicketId()
    const now = new Date().toISOString()
    let links = (input.links ?? []).filter(link => link.kind !== 'text')
    if (workContext) {
      if (links.some(link => link.kind === 'work' && link.id !== workContext.workId)) {
        throw new Error('任务单不能关联到另一个工作任务')
      }
      if (!links.some(link => link.kind === 'work' && link.id === workContext.workId)) {
        links = [...links, { kind: 'work', id: workContext.workId, title: workContext.title }]
      }
    }
    const context = contextOf({
      ticketId,
      projectId: project.id,
      projectRoot: project.projectRoot,
      title,
      goal,
      kind,
      ...(workflowRisk ? { workflowRisk } : {}),
      ...(technicalAudit ? { technicalAudit } : {}),
      sourceKind,
      status: 'CREATED',
      stage,
      stages,
      acceptance,
      plan,
      autonomy: technicalAudit ? 'manual' : input.autonomy ?? projectPolicy.autonomy,
      priority: input.priority ?? 'P1',
      mode: 'async',
      attempt: 0,
      maxAttempts: projectPolicy.maxAttempts,
      dependsOn,
      revision: 0,
      createdBy,
      createdAt: now,
      updatedAt: now,
      links: links as TicketRecord['links'],
      origin,
      importedStages: imported,
    })
    const ready = plan.length > 0 && acceptance.length > 0
    const status: TicketStatus = !context.canContinue ? 'BLOCKED' : ready ? 'READY' : 'CREATED'
    const ticket: TicketRecord = {
      ticketId,
      projectId: project.id,
      projectRoot: project.projectRoot,
      ...(versionTarget ? { versionTarget } : {}),
      title,
      goal,
      kind,
      ...(workflowRisk ? { workflowRisk } : {}),
      ...(technicalAudit ? { technicalAudit } : {}),
      sourceKind,
      ...(scenarioComposition ? { scenarioComposition } : {}),
      status,
      stage,
      stages: stages.map(item => item.name === stage && item.status !== 'PASSED'
        ? { ...item, enteredAt: now, ...(status === 'READY' ? { status: 'READY' as const } : {}) }
        : item),
      acceptance,
      plan,
      autonomy: technicalAudit ? 'manual' : input.autonomy ?? projectPolicy.autonomy,
      priority: input.priority ?? 'P1',
      mode: 'async',
      attempt: 0,
      maxAttempts: projectPolicy.maxAttempts,
      dependsOn,
      revision: 0,
      createdBy,
      createdAt: now,
      updatedAt: now,
      blockedReason: context.canContinue ? undefined : `缺少上下文：${[...context.missing, ...context.stale].join('；')}`,
      links: links as TicketRecord['links'],
      origin,
      importedStages: imported,
      contextStatus: context.status,
      contextMissing: context.missing,
    }
    const events: { type: string; message: string }[] = []
    const addEvent = (type: string, message: string) => events.push({ type, message })
    if (versionTarget) addEvent('version.target-bound', JSON.stringify(versionTarget))
    addEvent('ticket.created', `创建任务单：${title}`)
    if (route.riskUpgrade) addEvent('workflow.risk-upgrade', route.reason)
    const skippedStages = input.stages?.length ? [] : FULL_STAGES.filter(name => !stages.some(item => item.name === name))
    if (skippedStages.length > 0) {
      addEvent('stages.trimmed', `任务类型 ${kind} 按模板跳过阶段：${skippedStages.join('、')}；跳过原因由任务类型决定，不占用人工跳过额度`)
    }
    if (origin && workContext && origin.kind === 'text' && imported.length === 0) {
      addEvent('context.attached', '已带入本次 Work 的需求背景，不计入阶段完成')
    } else if (origin) addEvent('context.imported', `继承 ${origin.kind} ${origin.id}：${origin.title}`)
    if (!context.canContinue) addEvent('context.missing', `缺少上下文：${[...context.missing, ...context.stale].join('；')}`)
    const policy = this.policy.defaultTicketPolicy(ticket)
    await this.store.putPolicy(policy)
    const pending: TicketRecord = {
      ...ticket, status: 'CREATED', blockedReason: '建单写入尚未完成，等待恢复',
      creationReceipt: { key: createKey, intentHash, intendedStatus: status, blockedReason: ticket.blockedReason, events, complete: false },
    }
    await this.store.putTicket(pending)
    await this.finishTicketCreation(pending)
    if (ticket.status === 'READY' && ticket.autonomy === 'auto') {
      await this.drainWorkerQueue().catch(() => undefined)
    }
    return this.view(this.mustTicket(ticketId))
  }

  private async finishTicketCreation(ticket: TicketRecord): Promise<TicketRecord> {
    const receipt = ticket.creationReceipt
    if (!receipt || receipt.complete) return ticket
    const { ticketId, createdAt } = ticket
    const project = await this.requireProject(ticket.projectId)
    if (relative(project.projectRoot, ticket.projectRoot) !== '') throw new Error('Ticket creation project root changed')
    if (!this.store.policy(`policy-${ticketId}-1`)) throw new Error('Ticket creation policy missing')
    if (Boolean(receipt.key) !== Boolean(receipt.intentHash)) throw new Error('Ticket creation receipt invalid')
    await this.store.putSource({ sourceId: `source-${ticketId}`, ticketId, kind: ticket.sourceKind, createdAt })
    await this.store.putTrigger({ triggerId: `trigger-${ticketId}`, ticketId, kind: 'manual', createdAt })
    for (const [index, event] of receipt.events.entries()) {
      await this.store.putCreationEventOnce(ticketId, index, createdAt, event.type, event.message)
    }
    if (receipt.key) {
      const mapping = JSON.stringify({ ticketId, intentHash: receipt.intentHash })
      const existing = this.store.idempotency(receipt.key)
      if (existing && existing !== mapping) throw new Error('Ticket creation receipt mismatch')
      if (!existing) await this.store.putIdempotency(receipt.key, mapping)
    }
    return this.store.completeTicketCreation(ticketId)
  }

  private assertScenarioReplanAllowed(ticket: TicketRecord, revision: number): void {
    if (ticket.revision !== revision) throw new Error('任务版本已变化，请刷新后重新确认')
    if (!ticket.scenarioComposition || !['CREATED', 'READY', 'BLOCKED'].includes(ticket.status)
      || ticket.activeAssignmentId || this.store.assignments(ticket.ticketId).length > 0) {
      throw new Error('仅尚未派发的场景任务可以重新确认计划')
    }
  }

  private async prepareScenarioReplan(input: ScenarioReplanInput) {
    if (callerSessionId()) throw new Error('场景计划必须由用户重新确认')
    const ticket = this.mustTicket(input.ticketId)
    this.assertScenarioReplanAllowed(ticket, input.expectedRevision)
    const saved = ticket.scenarioComposition!
    await this.checkScenarioWork(ticket)
    const composition = await this.readScenarioComposition(ticket.projectId)
    if (composition.workspaceRoot !== saved.workspaceIdentity) throw new Error('任务所属工作区已变化')
    const sourceFingerprint = await this.checkScenarioSource(saved)
    const complete = ticket.stages.filter(stage => stage.status === 'PASSED').map(stage => stage.name)
    const legacyPlan = !input.plan && hasLegacyProfessionalReviewPlan(ticket)
      ? adaptDefaultCompositionPlan(ticket.kind, ticket.plan, undefined, saved.entry)
      : ticket.plan
    const normalized = normalizePlan(input.plan ?? legacyPlan, ticket.goal)
    const plan = applyReviewPolicy(normalized.filter(step => !complete.includes(step.stage))
      .map(step => ({ ...step, status: 'PENDING' as const })), this.projectPolicy(ticket.projectId)).plan
    const acceptance = input.acceptance ? input.acceptance.filter(item => item.text.trim()).map((item, index) => ({
      acId: item.acId ?? `AC-${String(index + 1).padStart(2, '0')}`, text: item.text.trim(), status: 'pending' as const,
    })) : ticket.acceptance
    const retainedScopes = Object.fromEntries(saved.steps
      .filter(step => plan.some(next => next.id === step.stepId) && step.scenarioIds.length === 1
        && !saved.primaryScenarioIds.includes(step.scenarioIds[0]))
      .map(step => [step.stepId, step.scenarioIds[0]]))
    const result = resolveCompositionPreview({
      entry: saved.entry, kind: ticket.kind, stages: ticket.stages.map(stage => stage.name), risk: ticket.workflowRisk,
      sourceType: saved.source?.assetType, target: { workspaceRoot: saved.workspaceIdentity, projectId: ticket.projectId },
      composition, plan, completedStages: complete, agents: this.store.agents(),
      stepScenarioIds: { ...retainedScopes, ...input.stepScenarioIds },
    })
    const confirmation = result.resolution !== 'blocked' ? createHash('sha256').update(JSON.stringify({
      ticketId: ticket.ticketId, revision: ticket.revision, acceptance, sourceFingerprint, result,
    })).digest('hex') : undefined
    const preview: ScenarioReplanPreview = {
      ticketId: ticket.ticketId, revision: ticket.revision, kind: result.kind, stages: result.route.stages,
      workspaceRevision: result.config.workspaceRevision, projectRevision: result.config.projectRevision,
      primaryScenarioIds: result.primaryScenarioIds, requiredScenarioIds: result.requiredScenarioIds,
      diagnostics: result.diagnostics, resolution: result.resolution, confirmation,
      acceptance: acceptance.map(({ acId, text }) => ({ acId, text })),
      steps: result.steps.map(({ step, requestedAgentId, scenarioIds }) => ({
        stepId: step.id, title: step.title, stage: step.stage, agentId: requestedAgentId, scenarioIds,
      })),
    }
    return { plan, acceptance, saved, result, preview, sourceFingerprint }
  }

  async previewScenarioReplan(input: ScenarioReplanInput): Promise<ScenarioReplanPreview> {
    return (await this.prepareScenarioReplan(input)).preview
  }

  async confirmScenarioReplan(input: ScenarioReplanInput & { confirmation: string }): Promise<TicketView> {
    return this.slots.exclusive(async () => {
      const { plan, acceptance, saved, result, preview, sourceFingerprint } = await this.prepareScenarioReplan(input)
      if (!preview.confirmation || preview.confirmation !== input.confirmation) {
        throw new Error('场景计划已变化或存在阻塞，请重新预览并确认')
      }
      const composition = this.scenarioSnapshot(saved.entry, result, saved.source, saved.workId, sourceFingerprint, preview.confirmation)
      const updated = await this.store.updateTicket(input.ticketId, current => {
        this.assertScenarioReplanAllowed(current, input.expectedRevision)
        const stale = current.blockedReason === SCENARIO_STALE
        return {
          ...current, plan, acceptance, scenarioComposition: composition, queuedAt: undefined, queuedRetry: undefined,
          reviewDispatchRequestedAt: undefined,
          blockedReason: stale ? undefined : current.blockedReason,
          status: current.status === 'BLOCKED' && !stale ? 'BLOCKED' : plan.length && acceptance.length ? 'READY' : 'CREATED',
          revision: current.revision + 1, updatedAt: new Date().toISOString(),
        }
      })
      await this.store.appendEvent(updated.ticketId, 'scenario.plan-confirmed', '用户重新确认场景计划和配置版本')
      return this.view(updated)
    })
  }

  async planTicket(ticketId: string, plan: PlanStep[], acceptance?: { acId?: string; text: string }[]): Promise<TicketView> {
    return this.store.updateTicket(ticketId, current => {
      if (current.kind === TECHNICAL_AUDIT) throw new Error('技术审计范围与计划固定，变更范围请重新确认并建单')
      if (current.scenarioComposition) throw new Error('场景任务计划需重新预览并确认，不能通过旧入口替换')
      if (['COMPLETED', 'CANCELLED', 'FAILED'].includes(current.status)) throw new Error(`任务单已结束（${current.status}），不能修改计划`)
      const nextAcceptance = acceptance?.length
        ? acceptance.map((item, index) => ({ acId: item.acId ?? `AC-${String(index + 1).padStart(2, '0')}`, text: item.text, status: 'pending' as const }))
        : current.acceptance
      const normalized = normalizePlan(plan, current.goal)
      const riskUpgrade = resolveWorkflowRoute(current.kind, undefined, current.workflowRisk).riskUpgrade
      if (riskUpgrade && this.store.assignments(ticketId).length > 0) {
        throw new Error('高风险任务首次派发后不得改写执行或审核计划；范围变化需新建确认')
      }
      const bounded = riskUpgrade ? normalized.map(step => ({ ...step, status: 'PENDING' as const })) : normalized
      const nextPlan = applyReviewPolicy(bounded, this.projectPolicy(current.projectId)).plan
      if (riskUpgrade) assertUpgradedWorkflow(nextPlan, current.stages)
      assertPlanDependencies(nextPlan, current.stages.map(item => item.name))
      return {
        ...current,
        plan: nextPlan,
        acceptance: nextAcceptance,
        status: current.status === 'CREATED' && nextPlan.length > 0 && nextAcceptance.length > 0 ? 'READY' : current.status,
        revision: current.revision + 1,
        updatedAt: new Date().toISOString(),
      }
    }).then(ticket => this.view(ticket))
  }

  /** Bind a new exact-version follow-up to its actual source before dispatch. Older unstarted
   * tickets may have incorrectly marked every explicitly scheduled stage as imported. */
  private async bindRequirementFollowupBeforeStart(ticket: TicketRecord): Promise<TicketRecord> {
    const origin = ticket.origin
    const caseDesign=ticket.kind==='test-design' && ticket.stage==='testing'
    const requiredStage=caseDesign?'testing':'requirements'
    const pending = ticket.plan.find(step => step.stage === requiredStage && (step.role ?? 'execute') === 'execute'
      && step.agentId === (caseDesign?'agent-tester':'agent-product') && step.status === 'PENDING')
    if (ticket.scenarioComposition || (!caseDesign && ticket.kind !== 'requirement') || origin?.kind !== 'requirement' || !origin.moduleId
      || !origin.revision?.startsWith('RV-') || !pending || this.store.assignments(ticket.ticketId).length) return ticket
    const importedOnly = !caseDesign && ticket.stages.every(stage => stage.status === 'PASSED') && ticket.stages.some(stage => stage.name === 'requirements')
    if (!importedOnly && ticket.stage !== requiredStage) return ticket
    const [version, assets] = await Promise.all([
      this.workbench.registeredRequirement?.(ticket.projectId, origin.id), this.workbench.assets(ticket.projectId),
    ])
    const row = assets?.requirements?.find(item => item.requirementId === origin.id)
    if (version !== origin.revision || row?.moduleId !== origin.moduleId) throw new Error('续接需求版本或模块不匹配，请重新核对原始来源')
    const hasLink = ticket.links.some(link => link.kind === 'requirement' && link.id === origin.id)
    if (!importedOnly && hasLink) return ticket
    const now = new Date().toISOString()
    const updated = await this.store.updateTicket(ticket.ticketId, current => {
      if (current.revision !== ticket.revision || current.status !== 'READY' || this.store.assignments(ticket.ticketId).length) throw new Error('任务已变化，请重新确认启动')
      return { ...current,
        ...(importedOnly ? { stage: 'requirements' as const, activeStepId: undefined, stages: current.stages.map(item => item.name === 'requirements' ? { ...item, status: 'READY' as const, enteredAt: now, acceptedAt: undefined } : item) } : {}),
        links: hasLink ? current.links : [...current.links, { kind: 'requirement' as const, id: origin.id, title: row.title }],
        revision: current.revision + 1, updatedAt: now,
      }
    })
    await this.store.appendEvent(ticket.ticketId, 'requirement.followup-bound', `已核实续接需求 ${origin.id} / ${origin.revision}；保留导入上下文，执行显式计划步骤`)
    return updated
  }

  private async assertStrictDevelopmentCapability(ticket: TicketRecord, step = currentStep(ticket)): Promise<void> {
    const blocker = strictDevelopmentBlocker(this.config.strictNativeToolScope, ticket, step)
    if (!blocker) return
    await this.store.appendEvent(ticket.ticketId, 'ticket.auto-gated', blocker)
    throw codedError('STRICT_EXECUTOR_REQUIRED', blocker)
  }

  async startTicket(ticketId: string): Promise<TicketView> {
    this.assertReportSettled(ticketId)
    let ticket = this.mustTicket(ticketId)
    if (ticket.versionHandoff?.state === 'pending') throw new Error('版本交接待确认，禁止派发或写入')
    await this.assertFreshVersionHandoff(ticket)
    if (ticket.status === 'CREATED') throw new Error('Ticket 还没有计划或验收标准，不能启动')
    if (ticket.status !== 'READY') throw new Error(`Ticket 当前状态 ${ticket.status}，不能启动`)
    await this.assertFreshScenarioComposition(ticket)
    assertTicketDependenciesCompleted(ticket, id => this.store.ticket(id))
    await this.assertStrictDevelopmentCapability(ticket, nextPendingStep(ticket) ?? currentStep(ticket))
    ticket = await this.bindRequirementFollowupBeforeStart(ticket)
    const policy = this.projectPolicy(ticket.projectId)
    const reviewed = applyReviewPolicy(ticket.plan, policy, true)
    if (reviewed.changed) {
      ticket = await this.store.updateTicket(ticketId, current => {
        if (current.revision !== ticket.revision) throw new Error('任务版本已变化，请刷新后启动')
        return { ...current, plan: reviewed.plan, revision: current.revision + 1, updatedAt: new Date().toISOString() }
      })
      await this.store.appendEvent(ticketId, 'ticket.policy-plan-updated', '启动前按项目策略补齐独立审核步骤')
    }
    const gate = reviewDispatchGate(nextPendingStep(ticket), policy)
    if (gate) {
      await this.store.appendEvent(ticketId, 'ticket.auto-gated', gate)
      throw new Error(gate)
    }
    const context = contextOf(ticket)
    if (!context.canContinue) {
      const reason = [...context.missing, ...context.stale].join('；')
      await this.store.updateTicket(ticketId, current => {
        if (current.status !== 'READY' || current.revision !== ticket.revision) throw new Error('任务启动期间状态已变化，请刷新')
        return {
          ...current,
          status: 'BLOCKED',
          blockedReason: `缺少上下文：${reason}`,
          contextStatus: context.status,
          contextMissing: context.missing,
          revision: current.revision + 1,
          updatedAt: new Date().toISOString(),
        }
      })
      await this.store.appendEvent(ticketId, 'context.missing', `缺少上下文：${reason}`)
      throw new Error(`缺少上下文，不能启动：${reason}。请先补充上下文`)
    }
    const pending = nextPendingStep(ticket)
    if (pending?.role === 'review') {
      await this.dispatchReview(ticketId, stepReviewTarget(pending), 'automatic')
      return this.view(this.mustTicket(ticketId))
    }
    if (ticket.activeAssignmentId && this.store.assignment(ticket.activeAssignmentId)?.status === 'RUNNING') throw new Error('Ticket 已有正在执行的 Assignment')
    try {
      await this.slots.reserve(ticketId, 'start', async () => {
        const latest = this.mustTicket(ticketId)
        if (latest.status !== 'READY') throw new Error('任务不再待启动，请刷新后处理')
        if (ticket.scenarioComposition && latest.revision !== ticket.revision) {
          throw new Error('场景计划已变化，请刷新后重新启动')
        }
        if (latest.activeAssignmentId && this.store.assignment(latest.activeAssignmentId)?.status === 'RUNNING') {
          throw new Error('Ticket 已有正在执行的 Assignment')
        }
        await this.assertStrictDevelopmentCapability(latest)
        if (this.waitsForProjectWriteLease(latest)) {
          throw codedError(PROJECT_WRITE_BUSY, '项目写入租约未释放')
        }
        return this.dispatcher.dispatch(latest)
      })
    } catch (error) {
      const projectBusy = (error as { code?: string } | null)?.code === PROJECT_WRITE_BUSY
      if (!projectBusy && !this.slots.isCapacityError(error)) throw error
      await this.queueTicketForSlot(ticketId, 'start', projectBusy
        ? '项目写入租约未释放，Ticket 排队等待，不占用 Worker 槽'
        : 'Worker 槽已满，Ticket 排队等待', ticket.scenarioComposition ? ticket.revision : undefined)
      return this.view(this.mustTicket(ticketId))
    }
    return this.view(this.mustTicket(ticketId))
  }

  /**
   * 人工启动独立审核。审核节点始终由计划保留，本方法只决定何时把固定
   * Reviewer 派发出去；它不会提交审核结论，更不会代替最终验收。
   */
  async startReview(ticketId: string, targetKind: ReviewTargetKind): Promise<TicketDetailView> {
    this.assertReportSettled(ticketId)
    const ticket = this.mustTicket(ticketId)
    const evalRecord = ticket.latestEvalId && this.store.eval(ticket.latestEvalId)
    const resumeAutomatic = !callerSessionId() && targetKind === 'code' && ticket.status === 'REVIEW'
      && this.projectPolicy(ticket.projectId).codeReviewMode === 'automatic'
      && evalRecord && evalRecord.evalId.startsWith('eval-recheck-') && evalRecord.gate === 'PASS'
      && evalRecord.ticketId === ticketId && evalRecord.stage === 'development'
    return this.dispatchReview(ticketId, targetKind, resumeAutomatic ? 'automatic' : 'manual')
  }

  private directoryReviewProducer(ticket: TicketRecord) {
    return this.store.assignments(ticket.ticketId)
      .filter(item => item.stage === 'development' && item.role !== 'review').at(-1)
  }

  private async bindDirectoryCodeReview(ticket: TicketRecord, step: PlanStep) {
    if (step.stage !== 'development' || stepReviewTarget(step) !== 'code' || testAssetReviewScope(ticket, step)) return undefined
    const producer = this.directoryReviewProducer(ticket)
    const isolation = producer?.isolationId ? this.store.isolation(producer.isolationId) : undefined
    if (isolation?.mode !== 'directory') return undefined
    if (!producer || producer.status !== 'ENDED' || producer.endReason !== 'COMPLETED'
      || isolation.status !== 'released' || isolation.intent === 'read' || isolation.ticketId !== ticket.ticketId
      || isolation.assignmentId !== producer.assignmentId || relative(isolation.projectRoot, ticket.projectRoot) !== ''
      || !this.store.evals(ticket.ticketId).some(item => item.assignmentId === producer.assignmentId && item.stage === 'development' && item.gate === 'PASS')) {
      throw new Error('目录开发交付没有可审核的、已复核通过的快照')
    }
    const project = await this.workbench.project(ticket.projectId)
    if (!project || project.id !== ticket.projectId || !project.projectRoot || relative(project.projectRoot, ticket.projectRoot) !== ''
      || await headCommit(project.sourceCheckoutPath || ticket.projectRoot)) {
      throw new Error('项目不再是同一无 Git 目录，不能使用目录快照审核')
    }
    const files = await this.executionIsolation.directoryCheckpointPaths(isolation)
    if (!files.some(path => path.startsWith('code/'))) throw new Error('开发快照没有可审核的代码文件')
    const revision = await this.executionIsolation.directoryCheckpointRevision(isolation)
    return { stepId: step.id, producerAssignmentId: producer.assignmentId, revision, files }
  }

  private async verifyDirectoryCodeReview(ticket: TicketRecord, step: PlanStep, consumer?: IsolationRecord) {
    const binding = ticket.directoryCodeReview
    if (!binding || binding.stepId !== step.id) return undefined
    const producer = this.directoryReviewProducer(ticket)
    const isolation = producer?.isolationId ? this.store.isolation(producer.isolationId) : undefined
    if (producer?.assignmentId !== binding.producerAssignmentId || !isolation || isolation.mode !== 'directory'
      || isolation.status !== 'released' || isolation.ticketId !== ticket.ticketId
      || isolation.assignmentId !== binding.producerAssignmentId) {
      throw new Error('开发交付已替换，请重新派发代码审核')
    }
    const revision = await this.executionIsolation.directoryCheckpointRevision(isolation, consumer)
    if (revision !== binding.revision) throw new Error('目录快照已变化，请重新派发代码审核')
    return revision
  }

  /**
   * 审核派发的唯一入口。策略只决定触发方式，不改变审核门禁本身：
   * - manual：由用户点击启动；
   * - automatic：执行汇报后自动派发，但仍停在 REVIEW，等待审核与验收；
   * - queue：Worker 槽释放后补派，不再重复校验人工策略。
   */
  private async dispatchReview(
    ticketId: string,
    targetKind: ReviewTargetKind,
    source: 'manual' | 'automatic' | 'queue',
  ): Promise<TicketDetailView> {
    const ticket = this.mustTicket(ticketId)
    if (ticket.versionHandoff?.state === 'pending') throw new Error('版本交接待确认，禁止派发或写入')
    await this.assertFreshVersionHandoff(ticket)
    if (ticket.queuedRetry) throw new Error('原 Assignment 重试正在排队，不能启动新的审核')
    const active = ticket.activeAssignmentId ? this.store.assignment(ticket.activeAssignmentId) : undefined
    const activeStep = ticket.activeStepId
      ? ticket.plan.find(step => step.id === ticket.activeStepId)
      : undefined

    // 重复点击、事件重放或自动检查重入时，沿用当前运行中的审核 Assignment。
    if (ticket.status === 'IN_PROGRESS'
      && active?.role === 'review'
      && active.status === 'RUNNING') {
      if (!activeStep || activeStep.role !== 'review') throw new Error('当前活动 Assignment 没有关联审核步骤')
      const actual = stepReviewTarget(activeStep)
      if (actual !== targetKind) {
        const actualLabel = REVIEW_TARGET_LABEL[actual]
        const requestedLabel = REVIEW_TARGET_LABEL[targetKind]
        const reason = `${actualLabel}步骤只能启动${actualLabel}独立审核，收到${requestedLabel}审核请求`
        await this.store.appendEvent(ticketId, 'review.dispatch-rejected', reason)
        throw new Error(reason)
      }
      return this.detail(ticket)
    }
    if (active?.status === 'RUNNING') throw new Error('Ticket 已有正在执行的 Assignment')
    if (!['READY', 'REVIEW'].includes(ticket.status)) {
      throw new Error(`Ticket 当前状态 ${ticket.status}，不能启动独立审核`)
    }

    assertTicketDependenciesCompleted(ticket, id => this.store.ticket(id))
    const step = nextPendingStep(ticket)
    if (!step || step.role !== 'review') throw new Error('Ticket 当前没有待启动的独立审核')
    if (step.stage !== ticket.stage) {
      const reason = '审核步骤与 Ticket 当前阶段不一致'
      await this.store.appendEvent(ticketId, 'review.dispatch-rejected', reason)
      throw new Error(reason)
    }
    const expected = stepReviewTarget(step)
    if (targetKind !== expected) {
      const actualLabel = REVIEW_TARGET_LABEL[expected]
      const requestedLabel = REVIEW_TARGET_LABEL[targetKind]
      const reason = `${actualLabel}步骤只能启动${actualLabel}独立审核，收到${requestedLabel}审核请求`
      await this.store.appendEvent(ticketId, 'review.dispatch-rejected', reason)
      throw new Error(reason)
    }

    const policy = this.projectPolicy(ticket.projectId)
    const mode = expected === 'requirement' ? policy.requirementReviewMode : policy.codeReviewMode
    if (source === 'manual' && mode !== 'manual') {
      await this.store.appendEvent(ticketId, 'review.dispatch-rejected', '当前审核策略不是人工启动')
      throw new Error('当前审核策略不是人工启动')
    }
    if (source === 'automatic' && mode !== 'automatic') {
      await this.store.appendEvent(ticketId, 'review.dispatch-skipped', '当前审核策略已不是自动派发')
      return this.detail(ticket)
    }

    const context = contextOf(ticket)
    if (!context.canContinue) {
      const detail = [...context.missing, ...context.stale].join('；')
      const reason = `缺少上下文，不能启动独立审核：${detail}。请先补充上下文`
      await this.store.appendEvent(ticketId, 'review.dispatch-rejected', reason)
      throw new Error(reason)
    }

    const label = expected === 'code' ? '代码' : '需求'
    const trigger = source === 'automatic' ? '自动派发' : source === 'queue' ? '队列补派' : '人工启动'
    const now = new Date().toISOString()
    try {
      await this.slots.reserve(ticketId, 'review', async () => {
        const currentTicket = this.mustTicket(ticketId)
        const queuedAt = currentTicket.queuedAt
        const directoryCodeReview = await this.bindDirectoryCodeReview(currentTicket, step)
        await this.store.updateTicket(ticketId, current => {
          if (current.revision !== currentTicket.revision || nextPendingStep(current)?.id !== step.id
            || !['READY', 'REVIEW'].includes(current.status)) throw new Error('审核派发期间任务已变化，请刷新')
          return {
            ...current,
            directoryCodeReview,
            activeAssignmentId: undefined,
            activeStepId: step.id,
            queuedAt: undefined,
            reviewDispatchRequestedAt: undefined,
            revision: current.revision + 1,
            updatedAt: now,
          }
        })
        await this.dispatcher.dispatch(this.mustTicket(ticketId), queuedAt)
      })
    } catch (error) {
      if (this.slots.isCapacityError(error)) {
        await this.queueTicketForSlot(ticketId, 'review', `${trigger}：Worker 槽已满，${label}独立审核排队等待`)
        return this.detail(this.mustTicket(ticketId))
      }
      const message = error instanceof Error ? error.message : String(error)
      await this.store.appendEvent(ticketId, 'review.dispatch-failed', `${trigger}${label}独立审核失败：${String(error)}`)
      if (source !== 'manual') {
        const failedAt = new Date().toISOString()
        await this.store.updateTicket(ticketId, current => ({
          ...current,
          status: 'BLOCKED',
          blockedReason: `${trigger}${label}独立审核派发失败：${message}`,
          activeAssignmentId: undefined,
          activeStepId: undefined,
          queuedAt: undefined,
          reviewDispatchRequestedAt: undefined,
          revision: current.revision + 1,
          updatedAt: failedAt,
        }))
      }
      throw error
    }
    const reviewerName = expected === 'code' ? '代码审核 Agent' : '需求审核 Agent'
    await this.store.appendEvent(ticketId, 'review.dispatch-started', `${label}独立审核已通过${trigger}派发给${reviewerName}`)
    return this.detail(this.mustTicket(ticketId))
  }
  async continueTicket(ticketId: string): Promise<TicketView> {
    this.assertReportSettled(ticketId)
    let ticket = this.mustTicket(ticketId)
    if (ticket.versionHandoff?.state === 'pending') throw new Error('版本交接待确认，禁止派发或写入')
    await this.assertFreshVersionHandoff(ticket)
    if (ticket.queuedRetry) throw new Error('原 Assignment 重试正在排队，不能启动其他步骤')
    const canContinueStep = (item: TicketRecord): boolean =>
      isDeepDevelopmentStep(nextPendingStep(item))
      || (nextPendingStep(item)?.stage === 'testing' && testingStepPurpose(item, item.activeStepId) === 'prepare')
    if (ticket.status === 'REVIEW' && canContinueStep(ticket)) {
      const prior = ticket.latestEvalId ? this.store.eval(ticket.latestEvalId) : undefined
      if (prior?.gate !== 'PASS' || prior.ticketId !== ticketId || (prior.stage && prior.stage !== ticket.stage) || this.store.approvals(ticketId).some(item => item.status === 'pending')) {
        throw new Error('前一步验收未通过或存在待审批事项，不能继续阶段内步骤')
      }
      ticket = await this.store.updateTicket(ticketId, current => {
        if (current.status !== 'REVIEW' || current.revision !== ticket.revision || current.latestEvalId !== prior.evalId || !canContinueStep(current) || this.store.approvals(ticketId).some(item => item.status === 'pending')) {
          throw new Error('阶段状态已变化，请刷新后继续')
        }
        return {
          ...current, status: 'READY', activeAssignmentId: undefined, activeStepId: undefined,
          stages: current.stages.map(stage => stage.name === current.stage ? { ...stage, status: 'READY' as const } : stage),
          revision: current.revision + 1, updatedAt: new Date().toISOString(),
        }
      })
    }
    if (ticket.status !== 'READY') throw new Error(`Ticket 当前状态 ${ticket.status}，不能继续`)
    const stage = ticket.stages.find(item => item.name === ticket.stage)
    if (stage && stage.status === 'REVIEW') throw new Error('当前阶段还在等待验收')
    await this.startTicket(ticketId).catch(async error => {
      await this.store.appendEvent(ticketId, 'ticket.continue-failed', String(error))
      throw error
    })
    return this.view(this.mustTicket(ticketId))
  }

  private readonly reportRechecks = new Set<string>()

  /** Re-evaluate a finished directory development or test preparation worker without retrying it or approving the stage. */
  async recheckDirectoryStepReport(ticketId: string, expectedEvalId: string): Promise<TicketView> {
    this.assertReportSettled(ticketId)
    if (callerSessionId()) throw new Error('仅用户可以复核已完成的交付报告')
    if (this.reportRechecks.has(ticketId)) throw new Error('正在复核，请稍后刷新')
    this.reportRechecks.add(ticketId)
    try {
      const ticket = this.mustTicket(ticketId)
      const prior = this.store.eval(expectedEvalId)
      const assignment = this.store.assignments(ticketId).at(-1)
      const step = ticket.plan.find(item => item.id === assignment?.stepId)
      const failures = prior?.checks.filter(check => !check.ok)
      const development = ticket.stage === 'development'
      const preparation = testingStepPurpose(ticket, assignment?.stepId) === 'prepare'
      if (ticket.status !== 'BLOCKED' || (!development && !preparation) || ticket.latestEvalId !== expectedEvalId
        || ticket.queuedRetry || ticket.queuedAt || ticket.reviewDispatchRequestedAt
        || !prior || prior.ticketId !== ticketId || prior.stage !== ticket.stage || prior.gate !== 'INCOMPLETE'
        || failures?.length !== 1 || failures[0].name !== 'formal-test'
        || !assignment || assignment.assignmentId !== prior.assignmentId || assignment.stage !== ticket.stage
        || assignment.role === 'review' || assignment.status !== 'ENDED' || assignment.endReason !== 'COMPLETED'
        || (ticket.activeAssignmentId && ticket.activeAssignmentId !== assignment.assignmentId)
        || (assignment.stepId && (!step || step.stage !== ticket.stage || step.role === 'review' || step.status !== 'FAILED'))
        || isDeepDevelopmentStep(step)) throw new Error('当前阻塞不是可复核的目录交付报告，请保留原记录')
      const report = this.store.settledReports(ticketId).filter(item => item.assignmentId === assignment.assignmentId).at(-1)
      if (!report || report.state !== 'ready' || report.engineeringReport || report.sessionId !== assignment.currentSessionId
        || report.evidence.some(item => item.locator.startsWith('run:'))
        || (development && !report.evidence.some(item => item.kind === 'test'))) throw new Error('原报告缺失或包含正式运行声明，不能复核')
      const session = this.store.session(report.sessionId)
      const isolation = assignment.isolationId ? this.store.isolation(assignment.isolationId) : undefined
      if (!session || session.ticketId !== ticketId || session.assignmentId !== assignment.assignmentId || session.status !== 'SUCCEEDED'
        || !isolation || isolation.mode !== 'directory' || isolation.intent === 'read'
        || isolation.ticketId !== ticketId || isolation.assignmentId !== assignment.assignmentId
        || isolation.sessionId !== session.sessionId || relative(isolation.projectRoot, ticket.projectRoot) !== '') {
        throw new Error('原会话没有正常结束，或没有已释放的同任务隔离目录')
      }
      if (this.store.approvals(ticketId).some(item => item.status === 'pending')) throw new Error('存在待审批事项，不能复核')
      if (isolation.status !== 'released') {
        // A stopped directory worker may outlive the Windows filesystem handle that blocked cleanup.
        // Only re-use the separately staged checkpoint; never read a leftover execution directory.
        if (!preparation || isolation.status !== 'failed' || isolation.stop?.state !== 'stop-confirmed'
          || !isolation.stop.confirmedAt || !isolation.releasedAt || isolation.port !== undefined || isolation.integrationHold
          || !await lstat(isolation.executionRoot).then(() => false, (error: NodeJS.ErrnoException) => error.code === 'ENOENT')) {
          throw new Error('原隔离目录尚未确认清理，不能复核测试准备报告')
        }
      }
      const visibleProject = await this.requireProject(ticket.projectId)
      const project = await this.workbench.project(ticket.projectId)
      if (!project || project.id !== visibleProject.id || !project.projectRoot || relative(project.projectRoot, ticket.projectRoot) !== ''
        || await headCommit(project.sourceCheckoutPath || ticket.projectRoot)) throw new Error('项目根目录已变化，或不是无 Git 的目录任务')
      assertTicketDependenciesCompleted(ticket, id => this.store.ticket(id))
      const policyVersion = this.policy.policyVersion(ticket)
      const directoryDefinitions = await this.executionIsolation.directoryCheckpointPaths(isolation)
      if (preparation && !report.deliverables.some(path => directoryDefinitions.includes(path))) {
        throw new Error('未找到测试准备步骤声明并保留的交付文件')
      }
      const replay = evaluate({
        ticket, assignment, report, session, policyVersion, expectedPolicyVersion: policyVersion,
        pendingApproval: false, runs: [], reviews: this.store.reviews(ticketId), directoryDefinitions,
        deliverableAssets: this.store.deliverables(ticketId)
          .filter(item => item.assignmentId === assignment.assignmentId && item.deliverableId.startsWith('del-' + report.reportId + '-'))
          .map(item => ({ assetKind: item.assetKind, assetId: item.assetId, assetVersionId: item.assetVersionId })),
      })
      if (replay.gate !== 'PASS' || replay.formalQuality.status !== 'not-run') throw new Error('已有报告仍未通过复核：' + replay.summary)
      const now = new Date().toISOString()
      const evalId = 'eval-recheck-' + randomUUID()
      await this.store.putEval({ ...replay, evalId, ticketId, assignmentId: assignment.assignmentId, stage: ticket.stage, createdAt: now })
      const next = await this.store.updateTicket(ticketId, current => {
        if (current.revision !== ticket.revision || current.status !== 'BLOCKED' || current.latestEvalId !== expectedEvalId
          || this.store.assignments(ticketId).at(-1)?.assignmentId !== assignment.assignmentId
          || this.store.approvals(ticketId).some(item => item.status === 'pending')
          || this.policy.policyVersion(current) !== policyVersion) throw new Error('任务或规则已变化，请刷新后重新复核')
        return {
          ...current, status: 'REVIEW', latestEvalId: evalId, blockedReason: undefined,
          stages: current.stages.map(item => item.name === current.stage ? { ...item, status: 'REVIEW' as const } : item),
          plan: current.plan.map(item => item.id === step?.id ? { ...item, status: 'PASSED' as const } : item),
          revision: current.revision + 1, updatedAt: now,
        }
      })
      await this.store.appendEvent(ticketId, 'eval.rechecked', '复核已有交付报告 ' + report.reportId + '（保留原判定 ' + expectedEvalId + '）；独立审核和正式测试未执行')
      return this.view(next)
    } finally {
      this.reportRechecks.delete(ticketId)
    }
  }

  async retryTicket(ticketId: string, mode: 'new-session' | 'reassign' | 'resume'): Promise<TicketView> {
    this.assertReportSettled(ticketId)
    const ticket = this.mustTicket(ticketId)
    if (ticket.versionHandoff?.state === 'pending') throw new Error('版本交接待确认，禁止派发或写入')
    await this.assertFreshVersionHandoff(ticket)
    if (!['BLOCKED', 'REVIEW'].includes(ticket.status)) throw new Error(`只有 BLOCKED/REVIEW 可以重试，当前 ${ticket.status}`)
    if (ticket.queuedRetry) return this.view(ticket)
    if (stepAttemptCount(ticket, this.store.assignments(ticketId)) >= ticket.maxAttempts) throw new Error(`当前步骤已达最大执行次数 ${ticket.maxAttempts}，请检查失败原因后拆分新 Ticket`)
    await this.assertFreshScenarioComposition(ticket)
    assertTicketDependenciesCompleted(ticket, id => this.store.ticket(id))
    const latest = this.store.assignments(ticketId).at(-1)
    if (mode === 'reassign' || !latest || latest.role !== 'review') {
      const originalStep = mode !== 'reassign' && latest?.stepId ? ticket.plan.find(step => step.id === latest.stepId) : currentStep(ticket)
      await this.assertStrictDevelopmentCapability(ticket, originalStep)
    }
    const receipt=ticket.versionHandoff
    // An explicitly received task may contain historical terminal assignments from
    // the old Host. Do not try to control that remote Session. Only allow a new
    // local assignment when all local execution records are demonstrably terminal.
    const historicalHandoff=Boolean(latest && receipt?.state==='confirmed' && receipt.confirmedAt && latest.createdAt<=receipt.confirmedAt &&
      this.store.assignments(ticketId).every(a=>a.status==='ENDED' && a.stop?.state!=='quarantined' && a.stop?.state!=='stop-pending') &&
      this.store.sessions(ticketId).every(s=>s.status!=='STARTING'&&s.status!=='RUNNING') &&
      this.store.isolations(ticketId).every(row=>row.status!=='leased'&&row.status!=='failed'))
    if (historicalHandoff && mode==='resume') throw new Error('跨设备接手需新建接收端会话，不能恢复旧设备会话')
    if (mode === 'reassign' || !latest || historicalHandoff) {
      if (latest && !historicalHandoff) await this.dispatcher.stopPreviousExecution(ticket, latest)
      await this.store.updateTicket(ticketId, current => {
        if (historicalHandoff && current.revision!==ticket.revision) throw new Error('交接任务状态已变化，请重新确认')
        return { ...current, status: 'READY', attempt: current.attempt + 1, activeAssignmentId: undefined, blockedReason: undefined, revision: current.revision + 1, updatedAt: new Date().toISOString() }
      })
      return this.startTicket(ticketId)
    }
    const gate = reviewDispatchGate(nextPendingStep(ticket), this.projectPolicy(ticket.projectId))
    if (gate) {
      await this.store.appendEvent(ticketId, 'ticket.auto-gated', gate)
      throw new Error(gate)
    }
    const retry: NonNullable<TicketRecord['queuedRetry']> = { assignmentId: latest.assignmentId, mode }
    try {
      await this.dispatchOriginalRetry(ticketId, retry)
    } catch (error) {
      if (!this.slots.isCapacityError(error)) throw error
      await this.store.updateTicket(ticketId, current => {
        if (!['BLOCKED', 'REVIEW'].includes(current.status) || current.queuedRetry
          || (current.activeAssignmentId && current.activeAssignmentId !== retry.assignmentId)) return current
        const now = new Date().toISOString()
        return { ...current, queuedAt: current.queuedAt ?? now, queuedRetry: retry, revision: current.revision + 1, updatedAt: now }
      })
      await this.store.appendEvent(ticketId, 'ticket.queued', `Worker 槽已满，${retry.mode} 重试等候原 Assignment ${retry.assignmentId}`)
    }
    return this.view(this.mustTicket(ticketId))
  }

  private async dispatchOriginalRetry(ticketId: string, retry: NonNullable<TicketRecord['queuedRetry']>, fromQueue = false): Promise<void> {
    await this.slots.reserve(ticketId, 'retry', async () => {
      const current = this.mustTicket(ticketId)
      if (!['BLOCKED', 'REVIEW'].includes(current.status) || stepAttemptCount(current, this.store.assignments(ticketId)) >= current.maxAttempts) {
        throw new Error('Ticket 已改变状态或用尽重试次数')
      }
      if (fromQueue ? current.queuedRetry?.assignmentId !== retry.assignmentId || current.queuedRetry?.mode !== retry.mode : !!current.queuedRetry) {
        throw new Error('重试请求已替换，请刷新后继续')
      }
      if (this.store.approvals(ticketId).some(item => item.status === 'pending')) throw new Error('存在待审批事项，不能重试')
      const original = this.store.assignment(retry.assignmentId)
      if (!original || original.ticketId !== ticketId || original.stage !== current.stage
        || this.store.assignments(ticketId).at(-1)?.assignmentId !== retry.assignmentId) {
        throw new Error('原 Assignment 不再是当前阶段的最近尝试，拒绝恢复')
      }
      const originalStep = original.stepId ? current.plan.find(item => item.id === original.stepId) : undefined
      if (original.stepId && (!originalStep || originalStep.stage !== original.stage
        || (originalStep.role ?? 'execute') !== (original.role ?? 'execute'))) {
        throw new Error('原 Assignment 的步骤已被改变，拒绝恢复')
      }
      if (original.role !== 'review') await this.assertStrictDevelopmentCapability(current, originalStep)
      const gate = reviewDispatchGate(nextPendingStep(current), this.projectPolicy(current.projectId))
      if (gate) throw new Error(gate)
      await this.dispatcher.relaunch(current, original, retry.mode)
    })
  }

  async pauseTicket(ticketId: string, reason?: string): Promise<TicketView> {
    const ticket = this.mustTicket(ticketId)
    if (ticket.status === 'READY') {
      // Idle READY can be paused without touching past execution receipts or acquiring a Worker slot.
      return this.slots.exclusive(async () => {
        this.assertReportSettled(ticketId)
        const updated = await this.store.updateTicket(ticketId, current => {
          if (current.status !== 'READY' || current.revision !== ticket.revision || current.queuedAt || current.queuedRetry || current.reviewDispatchRequestedAt
            || this.store.assignments(ticketId).some(row => row.status !== 'ENDED' || row.stop?.state === 'stop-pending' || row.stop?.state === 'quarantined')
            || this.store.sessions(ticketId).some(row => row.status === 'STARTING' || row.status === 'RUNNING')
            || this.store.isolations(ticketId).some(row => row.status !== 'released')) {
            throw new Error('任务不再处于安全待启动状态，请刷新后处理')
          }
          return { ...current, status: 'PAUSED', revision: current.revision + 1, updatedAt: new Date().toISOString() }
        })
        await this.store.appendEvent(ticketId, 'ticket.paused', reason ? `待启动任务被暂停：${reason}` : '待启动任务被暂停（未派发）')
        return this.view(updated)
      })
    }
    if (!ACTIVE_STATUSES.includes(ticket.status)) throw new Error(`Ticket 当前状态 ${ticket.status}，不能暂停`)
    const assignment = ticket.activeAssignmentId ? this.store.assignment(ticket.activeAssignmentId) : undefined
    if (assignment) {
      await this.store.updateAssignment(assignment.assignmentId, current => ({ ...current, status: 'ENDED', endReason: 'INTERRUPTED', endedAt: new Date().toISOString() }))
      if (assignment.currentSessionId) await this.store.updateSession(assignment.currentSessionId, current => ({ ...current, status: 'INTERRUPTED', endedAt: new Date().toISOString() })).catch(() => undefined)
    }
    const updated = await this.store.updateTicket(ticketId, current => ({ ...current, status: 'PAUSED', revision: current.revision + 1, updatedAt: new Date().toISOString() }))
    await this.store.appendEvent(ticketId, 'ticket.paused', reason ? `任务被暂停：${reason}` : '任务被暂停')
    const sessionId = assignment?.currentSessionId
    if (sessionId) {
      void this.stops.stop({
        sessionId,
        assignmentId: assignment?.assignmentId,
        ticketId,
        reason: reason?.trim() || 'Ticket 暂停',
        requestedBy: 'pause',
      })
    }
    await this.drainWorkerQueue().catch(() => undefined)
    return this.view(updated)
  }

  async resumeTicket(ticketId: string): Promise<TicketView> {
    this.assertReportSettled(ticketId)
    const updated = await this.store.updateTicket(ticketId, current => {
      if (current.versionHandoff?.state === 'pending') throw new Error('版本交接待确认，禁止派发或写入')
      if (current.status !== 'PAUSED') throw new Error(`Ticket 当前状态 ${current.status}，不能恢复`)
      return { ...current, status: 'READY', blockedReason: undefined, revision: current.revision + 1, updatedAt: new Date().toISOString() }
    })
    await this.store.appendEvent(ticketId, 'ticket.resumed', '任务恢复为 READY，等待重新启动')
    return this.view(updated)
  }

  async cancelTicket(ticketId: string, reason?: string): Promise<TicketView> {
    const ticket = this.mustTicket(ticketId)
    if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(ticket.status)) throw new Error(`任务单已结束（${ticket.status}）`)
    const assignment = ticket.activeAssignmentId ? this.store.assignment(ticket.activeAssignmentId) : undefined
    const now = new Date().toISOString()
    // 先落终态，再中止会话：sessionController.cancel 要等模型回合和工具让出控制权，
    // 放在前面 await 会让「取消」在界面上长时间没有反应（用户反馈的“取消会卡住”）。
    if (assignment) {
      await this.store.updateAssignment(assignment.assignmentId, current => ({ ...current, status: 'ENDED', endReason: 'CANCELLED', endedAt: now }))
      if (assignment.currentSessionId) {
        await this.store.updateSession(assignment.currentSessionId, current => ({ ...current, status: 'INTERRUPTED', endedAt: now })).catch(() => undefined)
      }
    }
    const updated = await this.store.updateTicket(ticketId, current => ({
      ...current,
      status: 'CANCELLED',
      activeAssignmentId: undefined,
      activeStepId: undefined,
      queuedAt: undefined,
      queuedRetry: undefined,
      reviewDispatchRequestedAt: undefined,
      stages: current.stages.map(item => item.name === current.stage
        && !['PASSED', 'SKIPPED', 'CANCELLED'].includes(item.status)
        ? { ...item, status: 'CANCELLED' as const }
        : item),
      plan: current.plan.map(item => item.stage === current.stage
        && !['PASSED', 'SKIPPED', 'CANCELLED'].includes(item.status ?? 'PENDING')
        ? { ...item, status: 'CANCELLED' as const }
        : item),
      revision: current.revision + 1,
      updatedAt: now,
    }))
    await this.store.appendEvent(ticketId, 'ticket.cancelled', reason ? `任务被取消：${reason}` : '任务被取消')
    // 会话中止与队列补位都不阻塞取消结果：取消的语义是“别再继续了”，
    // 但隔离与停止确认由 StopCoordinator 延后处理，未确认时保持 leased 并进入 quarantine。
    const sessionId = assignment?.currentSessionId
    if (sessionId) {
      void this.stops.stop({
        sessionId,
        assignmentId: assignment?.assignmentId,
        ticketId,
        reason: reason?.trim() || 'Ticket 取消',
        requestedBy: 'cancel',
      })
    }
    void this.drainWorkerQueue().catch(() => undefined)
    return this.view(updated)
  }

  async failTicket(ticketId: string, reason: string): Promise<TicketView> {
    const updated = await this.store.updateTicket(ticketId, current => {
      if (['COMPLETED', 'CANCELLED', 'FAILED'].includes(current.status)) throw new Error(`任务单已结束（${current.status}）`)
      return { ...current, status: 'FAILED', blockedReason: reason, revision: current.revision + 1, updatedAt: new Date().toISOString() }
    })
    await this.store.appendEvent(ticketId, 'ticket.failed', reason)
    return this.view(updated)
  }

  /**
   * Agent 侧唯一的状态推进入口：复用既有转移方法，再补一条 ticket.control 审计事件。
   * 验收通过（decideTicket 的 PASS）不对外，终态仍由人工在页面确认。
   */

  /**
   * 每次 Agent 执行前重新核对当前授权，而不是只看注册时的快照：
   * 会话结束、Assignment 被替换、Ticket 终态之后，旧会话不得再产生副作用。
   */
  private assertLiveAuthority(sessionId: string, ticketId?: string, allowReportReplay = false): SessionIdentity {
    const identity = this.policy.identity(sessionId)
    if (!identity) {
      // 授权已撤销但仍保留同一条会话记录：迟到写入必须用稳定错误码拒绝。
      const session = this.store.session(sessionId)
      if (session?.sessionId === sessionId && (session.stop || !['STARTING', 'RUNNING'].includes(session.status))) {
        throw codedError('SESSION_AUTHORITY_REVOKED', `会话 ${sessionId} 的写入授权已撤销，拒绝执行`)
      }
      throw new Error(`会话 ${sessionId} 未被注册，拒绝执行`)
    }
    if (identity.ticketId) {
      // 执行会话（Worker / Reviewer）一定有 Session 与 Assignment 记录：查不到就是记录已被清理，
      // 不能当作“没有限制”放行（fail-closed），否则删掉登记记录即可绕过复核。
      const session = this.store.session(sessionId)
      if (!session) throw new Error(`会话 ${sessionId} 的记录不存在，拒绝执行`)
      if (!['STARTING', 'RUNNING'].includes(session.status)) {
        throw new Error(`会话 ${sessionId} 已结束（${session.status}），拒绝执行`)
      }
      if (ticketId && ticketId !== identity.ticketId) throw new Error('只能操作本会话所属 Ticket')
      const assignment = this.store.assignment(identity.assignmentId)
      if (!assignment) throw new Error('Assignment 不存在，拒绝执行')
      // 只有仍在派发或运行中的分派可以产生副作用：ENDED / CANCELLED 都代表这一轮已经交回。
      if (!['DISPATCHING', 'RUNNING'].includes(assignment.status)) {
        throw new Error(`Assignment 已结束（${assignment.status}），拒绝执行`)
      }
      // 分派已被别的会话接管时，旧会话手里的凭据立即失效，避免两个会话并行写同一 Ticket。
      if (assignment.currentSessionId && assignment.currentSessionId !== sessionId) {
        throw new Error(`会话 ${sessionId} 已被 ${assignment.currentSessionId} 接管，拒绝执行`)
      }
      const ticket = this.store.ticket(identity.ticketId)
      if (!ticket) throw new Error('Ticket 不存在，拒绝执行')
      if (!allowReportReplay && this.store.pendingReports().some(report => report.ticketId === ticket.ticketId && report.receipt?.terminal)) {
        throw new Error('Terminal report receipt pending recovery')
      }
      if (['COMPLETED', 'CANCELLED', 'FAILED'].includes(ticket.status)) throw new Error(`Ticket 已${ticket.status}，拒绝执行`)
      if (ticket.activeAssignmentId && ticket.activeAssignmentId !== assignment.assignmentId) throw new Error('分派已被替换，拒绝执行')
      return identity
    }
    // 主控会话（项目级 / Work 级）按设计不落 Session 记录，存活由 Runtime 与注册表负责；
    // 一旦存在记录，仍然要按状态复核，避免重启后拿旧记录继续操作。
    const session = this.store.session(sessionId)
    if (session && !['STARTING', 'RUNNING'].includes(session.status)) {
      throw new Error(`会话 ${sessionId} 已结束（${session.status}），拒绝执行`)
    }
    // 项目级主控：只能操作显式授权的 Project。
    const ticket = ticketId ? this.store.ticket(ticketId) : undefined
    if (ticket && !(identity.projectIds ?? []).includes(ticket.projectId)) throw new Error('Ticket 不属于授权 Project，拒绝执行')
    return identity
  }

  async controlTicket(ticketId: string, op: TicketControlOp, input: TicketControlInput, actorSessionId: string): Promise<TicketView> {
    this.assertLiveAuthority(actorSessionId, ticketId)
    this.mustTicket(ticketId)
    const reason = input.reason?.trim() || undefined
    if ((op === 'cancel' || op === 'fail') && !reason) throw new Error(op === 'cancel' ? '取消任务必须在 reason 里说明理由' : '标记失败必须在 reason 里说明理由')
    const view = await this.applyControl(ticketId, op, reason, input.mode)
    await this.store.appendEvent(ticketId, 'ticket.control', `${op}${reason ? `：${reason}` : ''}（会话 ${actorSessionId}）`)
    return view
  }

  private async applyControl(ticketId: string, op: TicketControlOp, reason: string | undefined, mode: TicketControlInput['mode']): Promise<TicketView> {
    switch (op) {
      case 'start': return this.startTicket(ticketId)
      case 'pause': return this.pauseTicket(ticketId, reason)
      case 'resume': return this.resumeTicket(ticketId)
      case 'retry': return this.retryTicket(ticketId, mode ?? 'new-session')
      case 'cancel': return this.cancelTicket(ticketId, reason)
      case 'fail': return this.failTicket(ticketId, reason ?? '')
      default: throw new Error(`未知的 Ticket 操作 ${String(op)}`)
    }
  }

  private verifyDecisionOwner(): void {
    try {
      this.deps.assertDecisionOwner?.()
    } catch {
      throw new DecisionRejection('DECISION_FORBIDDEN', '当前验收权限已失效，请重新打开任务。')
    }
  }

  private async scopedHumanDecisionTicket(ticketId: string): Promise<TicketRecord> {
    const initial = this.mustTicket(ticketId)
    const project = await this.requireProject(initial.projectId)
    const fresh = this.mustTicket(ticketId)
    if (!this.ticketInProjectScope(initial, project) || !this.ticketInProjectScope(fresh, project)) {
      throw new Error('Ticket 所属项目或根目录已变化，拒绝人工验收')
    }
    return fresh
  }

  async ticketDecisionContext(ticketId: string): Promise<TicketDecisionContext> {
    const current = await this.scopedHumanDecisionTicket(ticketId)
    this.assertReportSettled(current.ticketId)
    if (!['REVIEW', 'BLOCKED'].includes(current.status)) {
      throw new Error(`Ticket 当前状态 ${current.status}，不能验收`)
    }
    return buildTicketDecisionContext(current, this.projectPolicy(current.projectId), this.store)
  }

  private assertHumanDecisionMatches(current: TicketRecord, input: TicketDecisionInputV2): void {
    this.verifyDecisionOwner()
    if (current.revision !== input.expectedRevision || !['REVIEW', 'BLOCKED'].includes(current.status)) {
      throw new DecisionRejection('DECISION_CONTEXT_STALE', `你查看的是 v${input.expectedRevision}，当前是 v${current.revision}。请刷新并重新核对。`)
    }
    try {
      this.assertReportSettled(current.ticketId)
    } catch {
      throw new DecisionRejection('DECISION_GATE', '汇报尚未完成，请稍后刷新。')
    }
    const context = buildTicketDecisionContext(current, this.projectPolicy(current.projectId), this.store)
    if (context.contextHash !== input.contextHash) {
      throw new DecisionRejection('DECISION_CONTEXT_STALE', `验收依据已变化，你查看的是 v${input.expectedRevision}，当前是 v${current.revision}。请刷新并重新核对。`)
    }
  }

  private matchingHumanDecisionReceipt(current: TicketRecord, input: TicketDecisionInputV2): HumanDecisionReceiptRecord | undefined {
    const existing = current.humanDecisionReceipts?.find(receipt => receipt.requestId === input.requestId)
    if (!existing) return undefined
    const intentHash = decisionIntentHash(input)
    if (
      existing.intentHash !== intentHash
      || existing.ticketId !== current.ticketId
      || existing.projectId !== current.projectId
      || !sameWorkbenchPath(existing.projectRoot, current.projectRoot)
    ) {
      throw new DecisionRejection('DECISION_REQUEST_CONFLICT', '验收请求 ID 与已有决策不一致，拒绝重复提交')
    }
    return existing
  }

  private makeHumanDecisionReceipt(
    current: TicketRecord,
    input: TicketDecisionInputV2,
    resultStage: StageName,
    resultStatus: TicketStatus,
    at: string,
    eventMessage: string,
    riskDecisions?: HumanDecisionReceiptRecord['riskDecisions'],
  ): HumanDecisionReceiptRecord {
    return {
      decidedBy: 'owner',
      requestId: input.requestId,
      ticketId: current.ticketId,
      projectId: current.projectId,
      projectRoot: current.projectRoot,
      contextHash: input.contextHash,
      decision: input.decision,
      stageBefore: current.stage,
      revisionBefore: current.revision,
      resultStage,
      resultRevision: current.revision + 1,
      resultStatus,
      decidedAt: at,
      intentHash: decisionIntentHash(input),
      eventMessage,
      ...(riskDecisions?.length ? { riskDecisions } : {}),
    }
  }

  private persistedHumanDecisionReceipt(
    ticket: TicketRecord,
    receipt: HumanDecisionReceiptRecord,
  ): HumanDecisionReceiptRecord {
    const persisted = ticket.humanDecisionReceipts?.find(item => item.requestId === receipt.requestId)
    if (
      receipt.ticketId !== ticket.ticketId
      || receipt.projectId !== ticket.projectId
      || !sameWorkbenchPath(receipt.projectRoot, ticket.projectRoot)
      || !persisted
      || persisted.decidedBy !== receipt.decidedBy
      || persisted.intentHash !== receipt.intentHash
      || persisted.ticketId !== receipt.ticketId
      || persisted.projectId !== receipt.projectId
      || !sameWorkbenchPath(persisted.projectRoot, receipt.projectRoot)
      || persisted.contextHash !== receipt.contextHash
      || persisted.decision !== receipt.decision
      || persisted.stageBefore !== receipt.stageBefore
      || persisted.revisionBefore !== receipt.revisionBefore
      || persisted.resultStage !== receipt.resultStage
      || persisted.resultRevision !== receipt.resultRevision
      || persisted.resultStatus !== receipt.resultStatus
      || persisted.decidedAt !== receipt.decidedAt
      || persisted.eventMessage !== receipt.eventMessage
      || !sameRiskDecisions(persisted.riskDecisions, receipt.riskDecisions)
    ) {
      throw new Error('人工验收回执与当前任务状态不一致，拒绝返回结果')
    }
    return persisted
  }

  private async humanDecisionResponse(ticketId: string, receipt: HumanDecisionReceiptRecord): Promise<TicketDecisionResponse> {
    const before = await this.scopedHumanDecisionTicket(ticketId)
    const persisted = this.persistedHumanDecisionReceipt(before, receipt)
    await this.store.putHumanDecisionEventOnce(persisted)
    const fresh = await this.scopedHumanDecisionTicket(ticketId)
    const latestReceipt = this.persistedHumanDecisionReceipt(fresh, persisted)
    // Do not label a post-commit read failure as a pre-commit refusal.
    this.deps.assertDecisionOwner?.()
    return {
      receipt: publicDecisionReceipt(latestReceipt),
      ticket: this.view(fresh),
    }
  }

  private resolveRiskDecisionsForTicket(
    ticket: TicketRecord,
    input: TicketDecisionInputV2 | undefined,
    requireAllAcceptedForFinalPass: boolean,
  ): HumanDecisionReceiptRecord['riskDecisions'] {
    const pending = collectPendingResidualRisks(
      ticket,
      typeof this.store.reports === 'function' ? this.store.reports(ticket.ticketId) : [],
      typeof this.store.assignments === 'function' ? this.store.assignments(ticket.ticketId) : [],
    )
    const finalStage = isFinalStageAcceptance(ticket)
    if (requireAllAcceptedForFinalPass && finalStage && pending.length > 0 && !input) {
      throw new Error('存在未确认的残余风险，必须由人工在终验时逐条表态后再完成')
    }
    let records: NonNullable<HumanDecisionReceiptRecord['riskDecisions']> = []
    if (input?.riskDecisions?.length) {
      try {
        records = validateAndBuildRiskDecisions(pending, input.riskDecisions)
      } catch (error) {
        throw new DecisionRejection('DECISION_INVALID', error instanceof Error ? error.message : '残余风险表态无效')
      }
    }
    if (requireAllAcceptedForFinalPass) {
      if (finalStage && pending.length > 0) {
        const byKey = new Map(records.map(item => [item.riskKey, item]))
        const missing = pending.filter(item => !byKey.has(item.riskKey))
        if (missing.length > 0) {
          throw new DecisionRejection('DECISION_GATE', `存在 ${missing.length} 条未表态的残余风险，请逐条确认后再通过。`)
        }
        const unaccepted = records.filter(item => item.action !== 'accept')
        if (unaccepted.length > 0) {
          throw new DecisionRejection('DECISION_GATE', '存在拒绝或转阻塞的残余风险，不能直接验收通过；请提交退回返工。')
        }
      } else if (records.some(item => item.action !== 'accept')) {
        throw new DecisionRejection('DECISION_GATE', '存在拒绝或转阻塞的残余风险，不能直接验收通过；请提交退回返工。')
      }
    }
    return records.length ? records : undefined
  }

  async decideTicketV2(input: TicketDecisionInputV2): Promise<TicketDecisionResponse> {
    try {
      validateTicketDecisionInput(input)
    } catch (error) {
      throw new DecisionRejection('DECISION_INVALID', error instanceof Error ? error.message : '验收参数无效')
    }
    const initial = await this.scopedHumanDecisionTicket(input.ticketId)
    const existing = this.matchingHumanDecisionReceipt(initial, input)
    if (existing) return this.humanDecisionResponse(input.ticketId, existing)
    this.assertHumanDecisionMatches(initial, input)
    const initialRiskRecords = this.resolveRiskDecisionsForTicket(initial, input, false)
    const synthesizedRiskNote = initialRiskRecords?.length ? synthesizeRiskDecisionNote(initialRiskRecords) : ''
    const rawNote = input.note?.trim() ?? ''
    const effectiveNote = rawNote && synthesizedRiskNote && !rawNote.includes(synthesizedRiskNote)
      ? `${rawNote}；${synthesizedRiskNote}`
      : (rawNote || synthesizedRiskNote)
    if ((input.decision === 'FAIL' || input.decision === 'INCOMPLETE') && !effectiveNote) {
      throw new DecisionRejection('DECISION_INVALID', '请填写退回或不通过的理由。')
    }

    let mutationFailed = false
    let mutationError: unknown
    try {
      if (input.decision === 'PASS') {
        await this.advanceTicket(input.ticketId, 'human', input.note, input)
      } else {
        const now = new Date().toISOString()
        const status: TicketStatus = input.decision === 'NEEDS_REVIEW' ? 'REVIEW' : 'BLOCKED'
        const eventMessage = `验收结论 ${input.decision}${effectiveNote ? `：${effectiveNote}` : ''}`
        await this.store.updateTicket(input.ticketId, current => {
          if (this.matchingHumanDecisionReceipt(current, input)) {
            throw codedError('DECISION_ALREADY_COMMITTED', '验收请求已提交')
          }
          this.assertHumanDecisionMatches(current, input)
          const riskRecords = this.resolveRiskDecisionsForTicket(current, input, false)
          const receipt = this.makeHumanDecisionReceipt(current, input, current.stage, status, now, eventMessage, riskRecords)
          return {
            ...current,
            latestDecision: input.decision,
            status,
            blockedReason: input.decision === 'NEEDS_REVIEW' ? current.blockedReason : eventMessage,
            humanDecisionReceipts: [...(current.humanDecisionReceipts ?? []), receipt],
            revision: current.revision + 1,
            updatedAt: now,
          }
        })
      }
    } catch (error) {
      mutationFailed = true
      mutationError = error
    }

    if (mutationError instanceof DecisionRejection && mutationError.code === 'DECISION_FORBIDDEN') throw mutationError
    const latest = await this.scopedHumanDecisionTicket(input.ticketId)
    const persisted = this.matchingHumanDecisionReceipt(latest, input)
    if (persisted) return this.humanDecisionResponse(input.ticketId, persisted)
    if (mutationFailed) throw mutationError
    throw new Error('人工验收回执未落盘，拒绝返回结果')
  }

  async decideTicket(ticketId: string, decision: 'PASS' | 'FAIL' | 'NEEDS_REVIEW' | 'INCOMPLETE', note?: string): Promise<TicketView> {
    this.assertReportSettled(ticketId)
    const ticket = this.mustTicket(ticketId)
    if (!['REVIEW', 'BLOCKED'].includes(ticket.status)) throw new Error(`Ticket 当前状态 ${ticket.status}，不能验收`)
    const now = new Date().toISOString()
    if (decision === 'PASS') return this.advanceTicket(ticketId, 'human', note)
    const status: TicketStatus = decision === 'NEEDS_REVIEW' ? 'REVIEW' : 'BLOCKED'
    const updated = await this.store.updateTicket(ticketId, current => ({
      ...current,
      latestDecision: decision,
      status,
      blockedReason: decision === 'NEEDS_REVIEW' ? current.blockedReason : `验收结论 ${decision}${note ? `：${note}` : ''}`,
      revision: current.revision + 1,
      updatedAt: now,
    }))
    await this.store.appendEvent(ticketId, 'ticket.decided', `验收结论 ${decision}${note ? `：${note}` : ''}`)
    return this.view(updated)
  }

  private assertCurrentReviewModels(ticket: TicketRecord): void {
    const { ticketId } = ticket
    // A previously passing evaluation is not permission to bypass a newly
    // enabled model-independence policy. Recheck each current-stage review;
    // completed historical stages are not retroactively re-evaluated.
    if (this.projectPolicy(ticket.projectId).reviewerDistinctModel) {
      const assignments = this.store.assignments(ticketId)
      const evaluations = this.store.evals(ticketId)
      for (const step of stageSteps(ticket).filter(item => item.role === 'review' && item.status !== 'SKIPPED')) {
        const latest = assignments.filter(item => item.role === 'review' && item.stepId === step.id && item.stage === ticket.stage)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.attempt - a.attempt)[0]
        const reviewEval = latest ? evaluations.filter(item => item.assignmentId === latest.assignmentId).at(-1) : undefined
        if (reviewEval?.gate !== 'PASS' || modelsAreDistinct(reviewEval.executorModelId, reviewEval.reviewerModelId).status !== 'distinct') {
          throw new Error('审核模型独立性未核验（reviewer-distinct），请按当前项目策略重新审核。')
        }
      }
    }
  }

  private async assertAdvanceGates(ticket: TicketRecord, verifyAssignment: boolean): Promise<void> {
    const { ticketId } = ticket
    if (!['REVIEW', 'BLOCKED'].includes(ticket.status)) throw new Error(`Ticket 当前状态 ${ticket.status}，不能验收`)
    if (ticket.queuedRetry) throw new Error('原 Assignment 重试正在排队，不能提前验收')
    const evalRecord = ticket.latestEvalId ? this.store.eval(ticket.latestEvalId) : undefined
    if (evalRecord?.gate !== 'PASS') throw new Error('最近一次 Eval 未通过，不能直接验收通过')
    if (evalRecord.ticketId !== ticketId || (evalRecord.stage && evalRecord.stage !== ticket.stage)) throw new Error('最近一次 Eval 不属于当前任务阶段')
    if (verifyAssignment) {
      const assignment = this.store.assignment(evalRecord.assignmentId)
      if (!assignment || assignment.ticketId !== ticketId || assignment.stage !== ticket.stage
        || ticket.activeAssignmentId !== evalRecord.assignmentId) throw new Error('评估不属于当前分派，请核对本阶段汇报。')
    }
    this.assertCurrentReviewModels(ticket)
    await this.assertEvaluationRequirementScope(ticket,evalRecord)
    if (this.store.approvals(ticketId).some(item => item.status === 'pending')) throw new Error('存在待审批事项，不能验收')
    if (evalRecord.integrationDirectory) {
      const pinned = evalRecord.integrationDirectory
      const review = this.store.reviews(ticketId).find(item => item.targetKind === 'integration'
        && item.assignmentId === evalRecord.assignmentId && evalRecord.reviewIds?.includes(item.reviewId)
        && item.artifactRevision === pinned.digest && item.result === 'PASS' && !item.commit)
      if (!review || !sameSourceRevision(pinned, this.store.session(review.sessionId)?.integrationDirectory)
        || !sameSourceRevision(pinned, await this.integrationDirectory(ticket))) {
        throw new Error('汇总审核目录快照已变化或不可核验，请重新审核')
      }
    }
    const formalBlocker = ticket.stage === 'testing' ? formalTestingBlocker(ticket, this.store.assignments(ticketId), this.store.evals(ticketId)) : undefined
    if (formalBlocker) throw new Error(formalBlocker)
    if (requiredFormalTestingStep(ticket)) {
      const formalEvaluation = formalTestingEvaluation(ticket, this.store.assignments(ticketId), this.store.evals(ticketId))
      const evidence = formalEvaluation?.formalQuality
      const project = await this.workbench.project(ticket.projectId).catch(() => undefined)
      const formalSource = ticket.versionTarget ? await this.verifiedVersionFormalSource(ticket,formalEvaluation) : project?.sourceCheckoutPath && project.id === ticket.projectId
        && project.projectRoot && relative(project.projectRoot, ticket.projectRoot) === ''
        ? await sourceRevision({ checkoutPath: project.sourceCheckoutPath, projectRoot: project.projectRoot })
        : undefined
      const runs = await this.runsFor(ticket).catch(() => [])
      if (!evidence || !formalSource || (evidence.sourceRevision ? !sameSourceRevision(evidence.sourceRevision, formalSource) : formalSource.kind === 'directory' || evidence.sourceCommit !== formalSource.commit)
        || evidence.records.some(item => formalRunStatus(item.locator, { ticket, runs, formalSource }, item.acIds) !== 'passed')) {
        throw new Error('正式测试记录已失效或当前源码已变化，请重新核对正式运行')
      }
    }
    const open = stageSteps(ticket)
      .filter(step => (step.status ?? 'PENDING') !== 'PASSED' && (isDeepDevelopmentStep(step) || step.status !== 'SKIPPED'))
      // 执行步骤的成果已由本次 Eval 校验（证据/交付物/测试），未单独派发是计划粒度问题，
      // 不该再挡住人工验收；真正需要跑完的是审核步骤与已经判失败的步骤（F19）。
      .filter(step => step.role === 'review' || step.status === 'FAILED' || isDeepDevelopmentStep(step))
    if (open.length > 0) throw new Error(`本阶段还有未完成的计划步骤：${open.map(step => step.title).join('、')}`)
    const requirementProof = ticket.stage === 'requirements'
      ? this.store.evals(ticketId).filter(item => item.stage === 'requirements' && item.gate === 'PASS' && item.verifiedRequirements?.length).at(-1)?.verifiedRequirements
      : undefined
    if (ticket.stage === 'requirements' && !requirementProof?.length) {
      throw new Error('缺少工作空间需求入库证据，不能验收通过；请先登记并审核同一需求版本')
    }
    for (const proof of requirementProof ?? []) {
      const current = await this.workbench.registeredRequirement?.(ticket.projectId, proof.requirementId)
      if (current !== proof.versionId) throw new Error(`需求版本已变更或不可读取：${proof.requirementId}，请复核后再验收`)
      if (stageSteps(ticket).some(step => step.role === 'review' && step.status !== 'SKIPPED')) {
        const review = this.store.reviews(ticketId).filter(item => item.targetKind === 'requirement'
          && item.stage === 'requirements' && item.artifactId === proof.requirementId).at(-1)
        if (review?.result !== 'PASS' || review.artifactRevision !== proof.versionId) {
          throw new Error(`需求版本 ${proof.versionId} 尚无对应的通过审核，不能放行`)
        }
      }
    }
  }

  private async advanceTicket(ticketId: string, actor: 'human' | 'agent', note?: string, humanInput?: TicketDecisionInputV2): Promise<TicketView> {
    this.assertReportSettled(ticketId)
    const ticket = this.mustTicket(ticketId)
    if (humanInput) {
      if (this.matchingHumanDecisionReceipt(ticket, humanInput)) {
        throw codedError('DECISION_ALREADY_COMMITTED', '验收请求已提交')
      }
      this.assertHumanDecisionMatches(ticket, humanInput)
    }
    try {
      await this.assertAdvanceGates(ticket, !!humanInput)
    } catch (error) {
      if (!humanInput) throw error
      throw new DecisionRejection('DECISION_GATE', redactEvidenceText(error instanceof Error ? error.message : '无法核实验收条件'))
    }
    this.resolveRiskDecisionsForTicket(ticket, humanInput, true)
    const now = new Date().toISOString()
    const eventMessage = actor === 'agent'
      ? `Agent 自动验收通过${note ? `：${note}` : ''}`
      : (note ? `验收通过：${note}` : '验收通过')
    const updated = await this.store.updateTicket(ticketId, current => {
      if (humanInput) {
        if (this.matchingHumanDecisionReceipt(current, humanInput)) {
          throw codedError('DECISION_ALREADY_COMMITTED', '验收请求已提交')
        }
        this.assertHumanDecisionMatches(current, humanInput)
      }
      if (current.revision !== ticket.revision
        || current.latestEvalId !== ticket.latestEvalId
        || current.status !== ticket.status
        || current.stage !== ticket.stage
        || current.queuedRetry !== ticket.queuedRetry
        || this.store.approvals(ticketId).some(item => item.status === 'pending')) {
        throw new Error('任务状态已变化，请刷新后重新验收')
      }
      this.assertCurrentReviewModels(current)
      const riskRecords = this.resolveRiskDecisionsForTicket(current, humanInput, true)
      const stages = current.stages.map(item => item.name === current.stage ? { ...item, status: 'PASSED' as const, acceptedAt: now } : item)
      const next = stages.find(item => item.status !== 'PASSED')
      const resultStage = next?.name ?? current.stage
      const resultStatus: TicketStatus = next ? 'READY' : 'COMPLETED'
      const receipt = humanInput
        ? this.makeHumanDecisionReceipt(current, humanInput, resultStage, resultStatus, now, eventMessage, riskRecords)
        : undefined
      return {
        ...current,
        stages: stages.map(item => item.name === next?.name ? { ...item, status: 'READY' as const, enteredAt: now, acceptedAt: undefined } : item),
        latestDecision: 'PASS',
        status: resultStatus,
        stage: resultStage,
        attempt: 0,
        activeAssignmentId: undefined,
        activeStepId: undefined,
        blockedReason: undefined,
        completedAt: next ? undefined : now,
        ...(receipt ? { humanDecisionReceipts: [...(current.humanDecisionReceipts ?? []), receipt] } : {}),
        revision: current.revision + 1,
        updatedAt: now,
      }
    })
    if (!humanInput) {
      await this.store.appendEvent(ticketId, 'ticket.decided', eventMessage)
    }
    return this.view(updated)
  }

  /**
   * 自主决策：decideNext 只回答「下一步做什么」，这里把决策映射成实际动作。
   * 审批、授权、硬失败永远停下来等人；返工与复审受项目策略的次数上限约束。
   */
  /**
   * 项目策略的最后一道闸：自动化开关关闭时，决策照常算出但动作停在人工这里，
   * 不改变 Ticket 状态，只留事件说明为什么没继续。
   */
  private policyGate(ticket: TicketRecord, policy: ProjectPolicy, kind: DecisionKind): string | undefined {
    const index = ticket.stages.findIndex(item => item.name === ticket.stage)
    const next = ticket.stages.slice(index + 1).find(item => item.status !== 'PASSED')
    if (kind === 'CONTINUE') {
      if (!next) {
        if (policy.requireFinalAcceptance) return '交付需人工验收：所有阶段已通过，等待人工确认后完成'
        const pendingRisks = collectPendingResidualRisks(
          ticket,
          typeof this.store.reports === 'function' ? this.store.reports(ticket.ticketId) : [],
          typeof this.store.assignments === 'function' ? this.store.assignments(ticket.ticketId) : [],
        )
        if (pendingRisks.length > 0) return '存在未确认的残余风险，终验前须人工逐条表态'
        return undefined
      }
      if (ticket.stage === 'requirements' && policy.requireRequirementConfirmation) {
        return '需求需人工确认：需求审核已通过，等待确认后进入下一阶段'
      }
      if (next.name === 'testing' && !policy.autoTesting) {
        return '自动测试已关闭：等待人工启动测试阶段'
      }
      return undefined
    }
    if (kind === 'DISPATCH' || kind === 'RE_REVIEW') {
      return reviewDispatchGate(nextPendingStep(ticket), policy)
    }
    return undefined
  }

  private async maybeAutoAdvance(ticketId: string): Promise<void> {
    this.assertReportSettled(ticketId)
    const ticket = this.store.ticket(ticketId)
    if (!ticket || ticket.queuedRetry) return
    const evalRecord = ticket.latestEvalId ? this.store.eval(ticket.latestEvalId) : undefined
    const policy = this.projectPolicy(ticket.projectId)
    const step = currentStep(ticket)
    const nextStep = nextPendingStep(ticket)
    const target = nextStep?.role === 'review' ? stepReviewTarget(nextStep) : activeReviewTarget(ticket)
    if (ticket.status === 'REVIEW' && nextStep?.role === 'review') {
      const mode = target === 'requirement' ? policy.requirementReviewMode : policy.codeReviewMode
      if (mode === 'automatic') {
        await this.dispatchReview(ticketId, target, 'automatic')
        return
      }
    }
    const reviewStep = step?.role === 'review' ? step : stageSteps(ticket).find(item => item.role === 'review')
    const testAssetReview = await this.resolveTestAssetReview(ticket, reviewStep)
    const head = testAssetReview?.requiresCommit === false ? undefined : await this.versionTaskHead(ticket)
    const decision = decideNext({
      autonomy: ticket.autonomy,
      status: ticket.status,
      gate: this.latestGate(ticket),
      pendingApprovals: this.store.approvals(ticketId).filter(item => item.status === 'pending').length,
      attempt: stepAttemptCount(ticket, this.store.assignments(ticketId)),
      maxAttempts: ticket.maxAttempts,
      blockedReason: ticket.blockedReason,
      nextStep: nextStep ? { id: nextStep.id, role: nextStep.role ?? 'execute' } : undefined,
      lastRole: step?.role,
      reviewOutcome: reviewOutcome(this.store.reviews(ticket.ticketId), ticket, head, testAssetReview),
      reviewRetries: this.reviewRetries(ticket, target),
      repeatFindings: this.repeatedFindings(ticket, target),
      maxReviewRetries: policy.maxReviewRetries,
      testRetries: this.store.evals(ticketId).filter(item => item.stage === ticket.stage && item.gate !== 'PASS').length,
      maxTestRetries: policy.maxTestRetries,
      autoRetry: policy.autoRetry,
    })
    await this.store.appendEvent(ticketId, 'ticket.auto-decision', `${decision.kind}：${decision.reason}`)
    const gated = this.policyGate(ticket, policy, decision.kind)
    if (gated) {
      await this.store.appendEvent(ticketId, 'ticket.auto-gated', gated)
      return
    }
    if (decision.kind === 'NONE' || decision.kind === 'COMPLETE') return
    if (decision.kind === 'WAIT_APPROVAL' || decision.kind === 'WAIT_USER' || decision.kind === 'BLOCK') {
      if (decision.kind === 'BLOCK') {
        await this.store.updateTicket(ticketId, current => ({
          ...current,
          status: 'BLOCKED',
          blockedReason: decision.reason,
          revision: current.revision + 1,
          updatedAt: new Date().toISOString(),
        }))
      }
      return
    }
    if (decision.kind === 'CONTINUE') {
      await this.advanceTicket(ticketId, 'agent', 'Eval 与审核通过，自主模式自动验收')
      const next = this.mustTicket(ticketId)
      if (next.status === 'READY') {
        await this.startTicket(ticketId).catch(async error => {
          await this.store.appendEvent(ticketId, 'ticket.auto-start-failed', String(error))
        })
      }
      return
    }
    if (decision.kind === 'RETRY') {
      await this.retryTicket(ticketId, 'new-session').catch(async error => {
        await this.store.appendEvent(ticketId, 'ticket.auto-retry-failed', String(error))
      })
      return
    }
    // DISPATCH / RE_REVIEW / REPAIR：把本阶段重新置为可执行，再派发第一个待执行步骤。
    const brief = decision.kind === 'REPAIR' ? this.reviewFindingsBrief(ticket) : ''
    const rewind: StageName | undefined = decision.kind === 'REPAIR' && ticket.stage === 'testing'
      && ticket.stages.some(item => item.name === 'development') ? 'development' : undefined
    const now = new Date().toISOString()
    await this.store.updateTicket(ticketId, current => ({
      ...current,
      status: 'READY',
      stage: rewind ?? current.stage,
      attempt: decision.kind === 'REPAIR' ? 0 : current.attempt,
      activeAssignmentId: undefined,
      activeStepId: undefined,
      blockedReason: brief ? `${decision.reason}。待修复问题：${brief}` : undefined,
      stages: current.stages.map(item => {
        if (rewind) {
          if (item.name === rewind) return { ...item, status: 'READY' as const, enteredAt: now, acceptedAt: undefined }
          if (item.name === current.stage) return { ...item, status: 'PENDING' as const, enteredAt: undefined, acceptedAt: undefined }
          return item
        }
        return item.name === current.stage && item.status !== 'PASSED' ? { ...item, status: 'READY' as const } : item
      }),
      plan: current.plan.map(item => {
        if (rewind) {
          if (item.stage === rewind || item.stage === current.stage) return { ...item, status: 'PENDING' as const }
          return item
        }
        if (item.stage !== current.stage) return item
        if (decision.kind === 'REPAIR') return { ...item, status: 'PENDING' as const }
        return item.status === 'PASSED' ? item : { ...item, status: 'PENDING' as const }
      }),
      revision: current.revision + 1,
      updatedAt: new Date().toISOString(),
    }))
    await this.startTicket(ticketId).catch(async error => {
      await this.store.appendEvent(ticketId, 'ticket.auto-dispatch-failed', String(error))
    })
  }

  /** 所有“槽位已满”路径共用的排队落库与事件。 */
  private async queueTicketForSlot(ticketId: string, entrypoint: 'start' | 'review', message: string, expectedRevision?: number): Promise<void> {
    const now = new Date().toISOString()
    await this.store.updateTicket(ticketId, current => {
      if (expectedRevision !== undefined && current.revision !== expectedRevision) throw new Error('场景计划已变化，请刷新后重新启动')
      if (current.status !== 'READY' && !(entrypoint === 'review' && current.status === 'REVIEW')) throw new Error('任务不再允许排队，请刷新后处理')
      return {
        ...current,
        queuedAt: current.queuedAt ?? now,
        ...(entrypoint === 'review' ? { reviewDispatchRequestedAt: current.reviewDispatchRequestedAt ?? now } : {}),
        revision: current.revision + 1,
        updatedAt: now,
      }
    })
    await this.store.appendEvent(ticketId, entrypoint === 'review' ? 'review.dispatch-queued' : 'ticket.queued', message)
  }

  /** Starts queued tickets, including ones whose autonomy is not auto, in queue order. */
  private drainWorkerQueue(): Promise<void> {
    if (this.draining) return this.draining
    const task = this.drainWorkerQueueLocked().finally(() => {
      if (this.draining === task) this.draining = undefined
    })
    this.draining = task
    return task
  }

  private waitsForProjectWriteLease(ticket: TicketRecord): boolean {
    if (ticket.kind === TECHNICAL_AUDIT || ticket.reviewDispatchRequestedAt || currentStep(ticket)?.role === 'review') return false
    const scope = ticket.versionTarget && ticket.stage !== 'testing' ? versionWriteScope(ticket.ticketId, ticket.versionTarget.repository) : undefined
    const write = findProjectWriteLease(this.store.isolations(), ticket.projectRoot, scope, ticket.versionTarget?.repository)
    if (!write) return false
    // A resume still confirms and releases its own previous lease; a different writer must wait.
    return write.assignmentId !== ticket.queuedRetry?.assignmentId
  }

  private async drainWorkerQueueLocked(): Promise<void> {
    while (!this.slots.full()) {
      const next = this.store.tickets()
        .filter(ticket => Boolean(ticket.queuedAt) && (ticket.status === 'READY' || ticket.status === 'REVIEW'
          || ticket.status === 'BLOCKED' && Boolean(ticket.queuedRetry)))
        .filter(ticket => !ticket.queuedRetry || !this.store.approvals(ticket.ticketId).some(item => item.status === 'pending'))
        .filter(ticket => !this.waitsForProjectWriteLease(ticket))
        .sort((left, right) => (left.queuedAt ?? '').localeCompare(right.queuedAt ?? ''))[0]
      if (!next) return
      if (next.queuedRetry) {
        const retry = next.queuedRetry
        try {
          await this.dispatchOriginalRetry(next.ticketId, retry, true)
        } catch (error) {
          if (this.slots.isCapacityError(error)) return
          const message = error instanceof Error ? error.message : String(error)
          await this.store.appendEvent(next.ticketId, 'ticket.queue-failed', message)
          await this.store.updateTicket(next.ticketId, current =>
            current.queuedRetry?.assignmentId === retry.assignmentId && current.queuedRetry.mode === retry.mode
              ? { ...current, queuedAt: undefined, queuedRetry: undefined, blockedReason: message, revision: current.revision + 1, updatedAt: new Date().toISOString() }
              : current).catch(() => undefined)
          if (this.store.ticket(next.ticketId)?.queuedRetry) return
        }
        continue
      }
      const reviewRequested = Boolean(next.reviewDispatchRequestedAt)
      try {
        if (reviewRequested) {
          const step = nextPendingStep(next)
          if (!step || step.role !== 'review') throw new Error('排队项已不再是独立审核')
          await this.dispatchReview(next.ticketId, stepReviewTarget(step), 'queue')
        } else {
          await this.startTicket(next.ticketId)
        }
      } catch (error) {
        if (this.slots.isCapacityError(error)) {
          await this.queueTicketForSlot(next.ticketId, reviewRequested ? 'review' : 'start', 'Worker 槽已满，Ticket 继续排队')
          return
        }
        const message = error instanceof Error ? error.message : String(error)
        await this.store.appendEvent(next.ticketId, 'ticket.queue-failed', message)
        await this.store.updateTicket(next.ticketId, current => current.scenarioComposition && current.queuedAt !== next.queuedAt ? current : ({
          ...current,
          status: 'BLOCKED',
          queuedAt: undefined,
          reviewDispatchRequestedAt: undefined,
          blockedReason: message,
          revision: current.revision + 1,
          updatedAt: new Date().toISOString(),
        })).catch(() => undefined)
      }
      // 槽位在派发过程中被其他入口占满时，startTicket/dispatchReview 会重新排队；
      // 停止本轮 drain，等待槽位释放后的下一次触发。
      if (this.store.ticket(next.ticketId)?.queuedAt) return
    }
  }

  async scopedFunctionalCaseDraft(input:FunctionalCaseDraftRequest & {projectId:string},sessionId:string) {
    const identity=this.assertLiveAuthority(sessionId)
    const ticket=this.mustTicket(identity.ticketId)
    const denied=this.policy.check(sessionId,'dsh_dev_functional_case_draft',input)
    if(denied)throw new Error(denied.reason)
    const port=this.deps.workControl
    if(!port?.functionalCaseDraft||!ticket.projectRoot)throw new Error('Functional case draft scope unavailable')
    const {projectId,...request}=input
    this.assertLiveAuthority(sessionId,ticket.ticketId)
    const result=await port.functionalCaseDraft(projectId,ticket.projectRoot,request)
    if(request.action==='write')await this.store.appendEvent(ticket.ticketId,'functional-case.draft-created',`Functional case draft: ${result.docPath} · ${result.revision}`)
    return result
  }

  async scopedRequirementIndexDraft(input: RequirementIndexDraftRequest & { projectId: string }, sessionId: string) {
    const identity = this.assertLiveAuthority(sessionId)
    const ticket = this.mustTicket(identity.ticketId)
    const denied = this.policy.check(sessionId, 'dsh_dev_create_requirement_index_draft', input)
    if (denied) throw new Error(denied.reason)
    const port = this.deps.workControl
    if (!port?.requirementIndexDraft || !ticket.projectRoot) throw new Error('Requirement index scope unavailable')
    const { projectId, ...request } = input
    this.assertLiveAuthority(sessionId, ticket.ticketId)
    const result = await port.requirementIndexDraft(projectId, ticket.projectRoot, request)
    await this.store.appendEvent(ticket.ticketId, 'requirement-index.draft-created', `Draft requirement index: ${result.docPath} · ${result.revision}`)
    return result
  }

  async scopedProductDocDraft(input: ProductDocDraftRequest & { projectId: string }, sessionId: string) {
    const identity = this.assertLiveAuthority(sessionId)
    const ticket = this.mustTicket(identity.ticketId)
    const denied = this.policy.check(sessionId, 'dsh_dev_create_product_doc_draft', input)
    if (denied) throw new Error(denied.reason)
    const port = this.deps.workControl
    if (!port?.productDocDraft || !ticket.projectRoot) throw new Error('Product document scope unavailable')
    const { projectId, ...request } = input
    this.assertLiveAuthority(sessionId, ticket.ticketId)
    const result = await port.productDocDraft(projectId, ticket.projectRoot, request)
    await this.store.appendEvent(ticket.ticketId, 'product-doc.draft-created', `Draft product document: ${result.docPath} · ${result.revision}`)
    return result
  }

  async scopedTestAsset(request: TestAssetToolRequest, sessionId: string) {
    const identity = this.assertLiveAuthority(sessionId)
    const ticket = this.mustTicket(identity.ticketId)
    const assignment = this.store.assignment(identity.assignmentId)
    const step = assignment?.stepId ? ticket.plan.find(item => item.id === assignment.stepId) : undefined
    if (identity.role !== 'worker' || !assignment || assignment.agentId !== identity.agentId
      || ticket.activeAssignmentId !== assignment.assignmentId || assignment.currentSessionId !== sessionId) {
      throw new Error('测试资产操作必须来自当前活动分派')
    }
    const denied = this.policy.check(sessionId, TEST_ASSET_TOOL, request)
    if (denied) throw new Error(denied.reason)
    const port = this.deps.workControl
    if (!port?.testAsset) throw new Error('测试资产服务未加载')
    const scope = testAssetReviewScope(ticket, step)
    if (scope && step && identity.agentId === REVIEWER_AGENT.code && identity.preset === REVIEWER_PRESET.code) {
      if (request.action === 'review') {
        const manifest = await testAssetReviewManifest(this.store, ticket, step.id, scope, port)
        this.assertLiveAuthority(sessionId, ticket.ticketId)
        return manifest
      }
      if (request.action !== 'read') throw new Error('独立审核只能读取测试资产')
      const file = testAssetReviewFiles(this.store, ticket, scope).find(asset => asset.kind === request.kind && asset.path === request.path)
      if (!file) throw new Error('文件不属于当前审核范围')
      const result = await port.testAsset(ticket.projectId, ticket.scenarioComposition!.workspaceIdentity, request)
      this.assertLiveAuthority(sessionId, ticket.ticketId)
      if (result.revision !== file.revision) throw new Error('测试资产修订已经变化，请重新读取审核范围')
      return result
    }
    if (identity.agentId !== TEST_DEVELOPMENT_AGENT.agentId || !isTestDevelopmentStep(ticket, step)
      || (request.action !== 'read' && request.action !== 'write')
      || !['script', 'data'].includes(request.kind) || typeof request.path !== 'string') {
      throw new Error('仅当前测试开发步骤可读写有效测试资产')
    }
    const path = request.path.replaceAll('\\', '/')
    const workspace = ticket.scenarioComposition!.workspaceIdentity
    if (request.action === 'read') return port.testAsset(ticket.projectId, workspace, { ...request, path })

    if (typeof request.text !== 'string') throw new Error('测试资产写入需要文本内容')
    const prior = await port.testAsset(ticket.projectId, workspace, { action: 'read', kind: request.kind, path })
    if (prior.revision !== request.expectedRevision) throw new Error('测试资产修订已经变化，请重新读取后保存')
    this.assertLiveAuthority(sessionId, ticket.ticketId)
    const writeId = randomUUID()
    // Reserve the input before filesystem mutation. Review fails closed if the Host stops before recording the resulting revision.
    await this.store.updateSession(sessionId, session => ({
      ...session,
      testAssetReviewFiles: [
        ...(session.testAssetReviewFiles ?? []).filter(item => item.kind !== request.kind || item.path !== path),
        { kind: request.kind, path, writeId },
      ],
    }))
    const result = await port.testAsset(ticket.projectId, workspace, { ...request, path })
    if (!/^[a-f0-9]{64}$/.test(result.revision)) throw new Error('测试资产服务返回了无效的写入修订')
    await this.store.updateSession(sessionId, session => ({
      ...session,
      testAssetReviewFiles: session.testAssetReviewFiles?.map(item =>
        item.writeId === writeId ? { kind: item.kind, path: item.path, revision: result.revision } : item),
      testAssetWrites: [
        ...(session.testAssetWrites ?? []).filter(item => item.kind !== request.kind || item.revision !== result.revision),
        { kind: request.kind, revision: result.revision },
      ].slice(-12),
    }))
    await this.store.appendEvent(ticket.ticketId, 'test-asset.saved', `测试资产 ${request.kind} · ${result.revision}`)
    return result
  }

  async readTechnicalAuditFile(path: string, sessionId: string) {
    const identity = this.assertLiveAuthority(sessionId)
    const ticket = this.mustTicket(identity.ticketId)
    if (identity.role !== 'worker' || ticket.kind !== TECHNICAL_AUDIT || !ticket.technicalAudit) {
      throw new Error('只有本人的技术审计会话可以读取审计源文件')
    }
    const assignment = this.store.assignment(identity.assignmentId)
    const deadline = assignment?.deadlineAt ? Date.parse(assignment.deadlineAt) : NaN
    if (!Number.isFinite(deadline) || Date.now() >= deadline) throw new Error('技术审计时间盒已结束或不可确认')
    const result = await readAuditSource(ticket.projectRoot, ticket.technicalAudit, path)
    this.assertLiveAuthority(sessionId, ticket.ticketId)
    if (Date.now() >= deadline) throw new Error('技术审计时间盒已结束')
    await this.store.updateSession(sessionId, current => ({
      ...current,
      auditReads: [...(current.auditReads ?? []).filter(item => item.path !== path), { path, locator: result.locator }],
    }))
    return result
  }

  private readonly reportTails = new Map<string, Promise<void>>()

  private async withReportLock<T>(ticketId: string, run: () => Promise<T>): Promise<T> {
    const previous = this.reportTails.get(ticketId) ?? Promise.resolve()
    let release!: () => void
    const tail = new Promise<void>(resolve => { release = resolve })
    this.reportTails.set(ticketId, tail)
    await previous
    try { return await run() }
    finally {
      release()
      if (this.reportTails.get(ticketId) === tail) this.reportTails.delete(ticketId)
    }
  }

  async report(input: ReportInput, sessionId: string): Promise<TicketDetailView> {
    return this.withReportLock(input.ticketId, () => this.reportLocked(input, sessionId))
  }

  private async reportLocked(input: ReportInput, sessionId: string): Promise<TicketDetailView> {
    // 先过实时授权门：Session/Assignment 缺失或已被接管一律拒绝，再谈角色。
    const identity = this.assertLiveAuthority(sessionId, input.ticketId, true)
    if (identity.role !== 'worker') throw new Error('只有已注册的 Worker Session 可以汇报')
    const assignment = this.store.assignment(identity.assignmentId)
    if (!assignment) throw new Error('Assignment 不存在')
    const currentTicket = this.mustTicket(input.ticketId)
    const currentSession = this.store.session(sessionId)
    const stable = (value: unknown): unknown => Array.isArray(value) ? value.map(stable)
      : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, item]) => [key, stable(item)])) : value
    const intentHash = createHash('sha256').update(JSON.stringify(stable(input))).digest('hex')
    if (input.requestId) {
      const existing = this.store.reportByRequest(input.ticketId, input.requestId)
      if (existing) {
        if (existing.sessionId !== sessionId || existing.assignmentId !== assignment.assignmentId
          || existing.receipt && existing.receipt.intentHash !== intentHash) throw new Error('Report request identity or intent mismatch')
        if (existing.receipt?.conflict) throw new Error(existing.receipt.conflict)
        if (existing.receipt && !existing.receipt.complete) await this.finishLiveReport(existing, assignment)
        return this.detail(this.mustTicket(existing.ticketId))
      }
    }
    if (this.store.pendingReports().some(report => report.ticketId === input.ticketId)) throw new Error('Report receipt pending recovery')
    if (currentTicket.status !== 'IN_PROGRESS'
      || assignment.status !== 'RUNNING'
      || currentSession?.status !== 'RUNNING') {
      const reason = `汇报被拒绝：Ticket ${currentTicket.status}、Assignment ${assignment.status}、Session ${currentSession?.status ?? 'missing'} 已不再接收该会话的汇报`
      await this.store.appendEvent(input.ticketId, 'report.rejected', reason)
      throw new Error(reason)
    }
    if (currentTicket.kind === TECHNICAL_AUDIT) {
      const deadline = assignment.deadlineAt ? Date.parse(assignment.deadlineAt) : NaN
      if (input.state === 'ready' && (!Number.isFinite(deadline) || Date.now() >= deadline)) {
        throw new Error('技术审计时间盒已结束或不可确认，不能提交完成')
      }
      const recorded = new Map(currentSession.auditReads?.map(item => [item.locator, item.path] as const))
      const evidence = input.evidence ?? []
      if (input.artifacts?.length || input.deliverables?.length) throw new Error('技术审计只能汇报，不允许提交项目产物')
      const paths = currentTicket.technicalAudit?.paths ?? []
      const matchesFile = (item: typeof evidence[number]): boolean => {
        const index = paths.findIndex((_, offset) => item.acId === `AC-AUDIT-${offset + 1}`)
        return item.kind === 'audit-file' && index >= 0 && recorded.get(item.locator) === paths[index]
      }
      if ((input.state === 'ready' && !evidence.length) || evidence.some(item => !matchesFile(item))) {
        throw new Error('审计证据必须来自本次会话的已核验读取；缺失或自述定位均不可提交为通过')
      }
    }
    const assignedStep = currentTicket.plan.find(item => item.id === assignment.stepId)
    const deep = currentTicket.stage === 'development' && assignment.role !== 'review' && isDeepDevelopmentStep(assignedStep)
    if (input.engineeringReport !== undefined && !deep) throw new Error('仅显式深度开发执行步骤可提交工程审视报告')
    const engineeringReport = input.engineeringReport === undefined ? undefined : deepEngineeringReportSchema.parse(input.engineeringReport)
    const residualRisks = input.residualRisks === undefined ? undefined : parseResidualRisks(input.residualRisks)
    const residualRiskDeclared = input.residualRisks === undefined ? undefined : true
    const now = new Date().toISOString()
    const report: ReportRecord = {
      reportId: `report-${input.ticketId}-${input.requestId || randomUUID()}`,
      ticketId: input.ticketId,
      assignmentId: assignment.assignmentId,
      sessionId,
      state: input.state,
      summary: input.summary,
      evidence: (input.evidence ?? []).map(evidence => ({ acId: evidence.acId, kind: evidence.kind, locator: evidence.locator, note: (evidence.note ?? '').slice(0, MAX_EVIDENCE_NOTE) })),
      ...(engineeringReport ? { engineeringReport } : {}),
      deliverables: input.deliverables ?? [],
      unresolved: input.unresolved ?? [],
      ...(residualRisks !== undefined ? { residualRisks, residualRiskDeclared } : {}),
      humanAction: input.humanAction,
      createdAt: now,
    }
    const lease = assignment.isolationId ? this.store.isolation(assignment.isolationId) : undefined
    const executionRoot = lease?.status === 'leased' && lease.sessionId === sessionId
      && lease.assignmentId === assignment.assignmentId && lease.ticketId === input.ticketId ? lease.executionRoot : undefined
    const engineeringEvidence = deep && input.state === 'ready' && executionRoot ? {
      files: await resolveEngineeringFiles(executionRoot, report),
      worktreeHead: await headCommit(executionRoot),
    } : undefined
    if (engineeringEvidence) this.assertLiveAuthority(sessionId, input.ticketId)
    let directoryDefinitions: string[] | undefined
    let handoffCount = 0
    if (input.state === 'ready' && lease && executionRoot && lease.mode === 'directory' && lease.intent !== 'read') {
      const paths = [...report.deliverables, ...(input.artifacts ?? []).map(item => item.path).filter((path): path is string => Boolean(path))]
      const count = await this.executionIsolation.stageDirectoryDeliverables(lease, paths)
      if (count && assignment.stage === 'development' && assignment.role !== 'review') {
        directoryDefinitions = await this.executionIsolation.directoryCheckpointPaths(lease)
      }
      handoffCount = count
    }
    const artifacts: ReportArtifactInput[] = input.artifacts ?? []
    const reportDeliverables: DeliverableRecord[] = []
    const artifactLinks: TicketRecord['links'] = []
    for (const [index, artifact] of artifacts.entries()) {
      if (!artifact.id || !artifact.title) continue
      const deliverable: DeliverableRecord = {
        deliverableId: `del-${report.reportId}-${index}`,
        ticketId: input.ticketId,
        assignmentId: assignment.assignmentId,
        name: artifact.title,
        kind: artifact.kind,
        path: artifact.path,
        version: 1,
        createdAt: now,
        assetKind: artifact.kind === 'text' ? undefined : artifact.kind,
        assetId: artifact.kind === 'text' ? undefined : artifact.id,
        assetModule: artifact.moduleId,
        assetVersionId: artifact.kind === 'requirement' && artifact.requirementVersionId && artifact.requirementVersionId.length <= 160 ? artifact.requirementVersionId : undefined,
        assetTitle: artifact.title,
      }
      reportDeliverables.push(deliverable)
      if (artifact.kind !== 'text') artifactLinks.push({ kind: artifact.kind, id: artifact.id, title: artifact.title })
    }

    const succeeded = input.state === 'ready'
    const ticketBefore = this.mustTicket(input.ticketId)
    if (ticketBefore.revision !== currentTicket.revision) throw new Error('Ticket changed while preparing report')
    if (input.state === 'progress') {
      this.assertLiveAuthority(sessionId, input.ticketId)
      report.receipt = { intentHash, baseRevision: ticketBefore.revision, artifacts: reportDeliverables, artifactLinks, complete: false }
      await this.store.putReport(report)
      await this.finishReport(report)
      return this.detail(this.mustTicket(input.ticketId))
    }

    // Prepare the evaluation before changing any terminal state. The report record is
    // the write-ahead receipt for its deterministic ledger mutations.
    {
      await this.observeSessionModel(sessionId)
      const step = currentStep(ticketBefore)
      const testAssetReview = await this.resolveTestAssetReview(ticketBefore, step)
      const head = testAssetReview?.requiresCommit === false ? undefined : await this.versionTaskHead(ticketBefore)
      const reviews = this.store.reviews(input.ticketId)
      const requiredReviews: ReviewTarget[] = step?.role === 'review' ? [activeReviewTarget(ticketBefore)] : []
      const reviewerDistinctModel = Boolean(this.projectPolicy(ticketBefore.projectId).reviewerDistinctModel)
      const executorModelId = requiredReviews.length > 0
        ? resolveExecutionModelId(
          ticketBefore,
          this.store.assignments(ticketBefore.ticketId),
          this.store.sessions(ticketBefore.ticketId),
          requiredReviews[0],
        )
        : undefined
      const runLocators = report.evidence.filter(item=>item.locator.startsWith('run:')).map(item=>item.locator)
      const candidates = runLocators.length>0
      const project = candidates ? await this.workbench.project(ticketBefore.projectId).catch(() => undefined) : undefined
      const devStage=['development','testing'].includes(ticketBefore.stage)
      const versionLocation=ticketBefore.versionTarget&&assignment.role!=='review'&&(devStage||candidates)?await this.formalRunSourceLocation(sessionId,ticketBefore.projectId,ticketBefore.projectRoot).catch(()=>undefined):undefined
      const priorFormal=ticketBefore.versionTarget&&candidates&&(ticketBefore.stage==='delivery'||assignment.role==='review')?formalTestingEvaluationForReport(ticketBefore,this.store.assignments(ticketBefore.ticketId),this.store.evals(ticketBefore.ticketId),runLocators):undefined
      const formalSource = currentSession?.integrationDirectory
        ? await this.integrationDirectory(ticketBefore, currentSession.executionRoot)
        : candidates && ticketBefore.versionTarget
        ? priorFormal ? await this.verifiedVersionFormalSource(ticketBefore,priorFormal) : await sourceRevision(versionLocation)
        : project?.sourceCheckoutPath && project.id === ticketBefore.projectId
        && project.projectRoot && relative(project.projectRoot, ticketBefore.projectRoot) === ''
        ? await sourceRevision({ checkoutPath: project.sourceCheckoutPath, projectRoot: project.projectRoot })
        : undefined
      const priorAssignment=priorFormal&&formalSource?this.store.assignment(priorFormal.assignmentId):undefined
      const runs = candidates ? await this.runsFor(ticketBefore, artifactLinks) : []
      // Developer-side output stays distinct and must come from the current verified lease, not another checkout.
      const devRoot=ticketBefore.versionTarget?versionLocation?.checkoutPath:ticketBefore.projectRoot
      const devTestEvidence=devStage&&devRoot?await collectDevSideTestEvidence(join(devRoot,'workspace'),report.evidence).catch(()=>undefined):undefined
      // Only the host-loaded project ledger can confirm registration; a Worker-supplied ID is a claim.
      const registeredRequirementVersions = ticketBefore.stage === 'requirements' && assignment.role !== 'review'
        ? await this.confirmRegisteredRequirements(ticketBefore.projectId, reportDeliverables)
        : undefined

      const evalResult = evaluate({
        ticket: ticketBefore,
        assignment,
        report,
        session: currentSession && { ...currentSession, status: succeeded ? 'SUCCEEDED' : 'FAILED' },
        pendingApproval: this.store.approvals(input.ticketId).some(item => item.status === 'pending'),
        policyVersion: this.policy.policyVersion(ticketBefore),
        expectedPolicyVersion: this.policy.policyVersion(ticketBefore),
        runs,
        reviews,
        requiredReviews,
        directoryDefinitions,
        headCommit: head,
        testAssetReview,
        registeredRequirementVersions,
        deliverableAssets: reportDeliverables.map(item => ({ assetKind: item.assetKind, assetId: item.assetId, assetVersionId: item.assetVersionId })),
        ...(devTestEvidence ? { devTestEvidence } : {}),
        ...(priorFormal&&priorAssignment?{priorFormalEvidence:{evaluation:priorFormal,assignment:priorAssignment}}:{}),
        ...(engineeringEvidence ? { engineeringEvidence } : {}),
        ...(formalSource ? { formalSource } : {}),
        reviewerDistinctModel,
        ...(executorModelId ? { executorModelId } : {}),
      })
      const scopeStatus=assignment.requirementScope?requirementScopeStatus(assignment.requirementScope,await this.captureAssignmentRequirements(ticketBefore).catch(()=>undefined)):undefined
      const scopeBlocked=scopeStatus==='changed'||scopeStatus==='unavailable'
      const scopeDetail=scopeStatus==='changed'?'需求生效版本已变化；原运行保留为历史证据':scopeStatus==='unavailable'?'当前需求版本无法核验；原运行不视为当前交付':'需求执行范围未变更'
      const evalId = `eval-${report.reportId}`
      const evalRecord: EvalRecord = {
        evalId,
        ticketId: input.ticketId,
        assignmentId: assignment.assignmentId,
        gate: input.state === 'failed' || input.state === 'dropped' || scopeBlocked ? 'FAIL' : evalResult.gate,
        checks: scopeStatus?[...evalResult.checks,{name:'requirement-version-scope',ok:!scopeBlocked,detail:scopeDetail}]:evalResult.checks,
        ...(assignment.requirementScope?{requirementScope:assignment.requirementScope,requirementScopeStatus:scopeStatus}:{}),
        formalQuality: evalResult.formalQuality,
        ...(evalResult.gate === 'PASS' && registeredRequirementVersions?.size ? {
          verifiedRequirements: [...registeredRequirementVersions].map(([requirementId, versionId]) => ({ requirementId, versionId })),
        } : {}),
        summary: scopeBlocked?`${evalResult.summary}；${scopeDetail}`:evalResult.summary,
        stage: ticketBefore.stage,
        commit: head,
        reviewIds: reviews.filter(item => item.stage === ticketBefore.stage).map(item => item.reviewId),
        ...(evalResult.executorModelId ? { executorModelId: evalResult.executorModelId } : {}),
        ...(evalResult.reviewerModelId ? { reviewerModelId: evalResult.reviewerModelId } : {}),
        integrationDirectory: currentSession?.integrationDirectory,
        createdAt: now,
      }
      const plan = ticketBefore.plan.map(item => item.id === step?.id
        ? { ...item, status: succeeded && evalRecord.gate === 'PASS' ? 'PASSED' as const : 'FAILED' as const } : item)
      const attributed = succeeded && evalRecord.gate === 'PASS' && assignment.role !== 'review' && !testingStepPurpose(ticketBefore, assignment.stepId)
        ? this.attributableStageSteps(plan, ticketBefore.stage, step?.id) : []
      const finalPlan = plan.map(item => attributed.some(done => done.id === item.id) ? { ...item, status: 'PASSED' as const } : item)
      this.assertLiveAuthority(sessionId, input.ticketId)
      if (this.mustTicket(input.ticketId).revision !== ticketBefore.revision) throw new Error('Ticket changed while preparing report')
      report.receipt = {
        intentHash, baseRevision: ticketBefore.revision, artifacts: reportDeliverables, artifactLinks,
        terminal: { evalRecord, plan: finalPlan, attributedTitles: attributed.map(item => item.title), handoffCount }, complete: false,
      }
      await this.store.putReport(report)
      await this.finishLiveReport(report, assignment)
      return this.detail(this.mustTicket(input.ticketId))
    }
  }

  private assertReportSettled(ticketId: string): void {
    if (this.store.pendingReports().some(report => report.ticketId === ticketId && report.receipt?.terminal)) {
      throw new Error('汇报正在恢复写入，完成后才能推进任务')
    }
  }

  private async finishLiveReport(report: ReportRecord, assignment: AssignmentRecord): Promise<void> {
    const ticket = await this.finishReport(report)
    const evalRecord = report.receipt?.terminal?.evalRecord
    if (!evalRecord) return
    await this.relay(ticket, report, evalRecord, assignment)
    await this.maybeAutoAdvance(report.ticketId).catch(async error => {
      await this.store.appendEvent(report.ticketId, 'ticket.auto-advance-failed', String(error))
    })
    await this.drainWorkerQueue().catch(() => undefined)
  }

  private async rejectReportReceipt(report: ReportRecord, reason: string): Promise<never> {
    await this.store.markReportConflict(report.reportId, reason)
    throw new Error(reason)
  }

  private async finishReport(report: ReportRecord): Promise<TicketRecord> {
    const receipt = report.receipt
    let ticket = this.mustTicket(report.ticketId)
    if (!receipt || receipt.complete) return ticket
    if (receipt.conflict) throw new Error(receipt.conflict)
    const project = await this.requireProject(ticket.projectId)
    if (relative(project.projectRoot, ticket.projectRoot) !== '') return this.rejectReportReceipt(report, '汇报所属项目路径已变化，请核对原会话证据')
    const assignment = this.store.assignment(report.assignmentId)
    const session = this.store.session(report.sessionId)
    if (!assignment || !session || assignment.ticketId !== report.ticketId || session.ticketId !== report.ticketId
      || session.assignmentId !== report.assignmentId || assignment.currentSessionId !== report.sessionId) {
      return this.rejectReportReceipt(report, '汇报所属执行会话已变化，请核对原会话证据')
    }
    const terminal = receipt.terminal
    // An existing terminal receipt may be completed after its own ticket CAS.
    if (terminal && ticket.latestEvalId !== terminal.evalRecord.evalId
      && (ticket.status !== 'IN_PROGRESS' || ticket.revision !== receipt.baseRevision || ticket.activeAssignmentId !== assignment.assignmentId)) {
      return this.rejectReportReceipt(report, '任务版本已经变化，汇报无法自动落账，请复核原会话证据')
    }
    for (const artifact of receipt.artifacts) await this.store.putDeliverable(artifact)
    if (!terminal) {
      await this.store.putReportEventOnce(report, 0, 'report.progress', report.summary)
      await this.store.completeReport(report.reportId)
      return ticket
    }
    const { evalRecord, plan, attributedTitles } = terminal
    const succeeded = report.state === 'ready'
    const sessionStatus = succeeded ? 'SUCCEEDED' : 'FAILED'
    const endReason = succeeded ? 'COMPLETED' : report.state === 'blocked' ? 'INTERRUPTED' : 'FAILED'
    if (session.status !== sessionStatus || session.endedAt !== report.createdAt) {
      if (session.status !== 'RUNNING') return this.rejectReportReceipt(report, '原会话状态已变化，请核对原会话证据')
      await this.store.updateSession(report.sessionId, current => {
        if (current.status !== 'RUNNING') throw new Error('Report receipt session already changed')
        return { ...current, status: sessionStatus, endedAt: report.createdAt, error: succeeded ? current.error : report.summary }
      })
    }
    if (assignment.status !== 'ENDED' || assignment.endedAt !== report.createdAt || assignment.endReason !== endReason) {
      if (assignment.status !== 'RUNNING') return this.rejectReportReceipt(report, '原派发状态已变化，请核对原会话证据')
      await this.store.updateAssignment(report.assignmentId, current => {
        if (current.status !== 'RUNNING' || current.currentSessionId !== report.sessionId) throw new Error('Report receipt assignment already changed')
        return { ...current, status: 'ENDED', endReason, endedAt: report.createdAt }
      })
    }
    await this.store.putEval(evalRecord)
    if (ticket.latestEvalId !== evalRecord.evalId) {
      ticket = await this.store.updateTicket(report.ticketId, current => {
        if (current.status !== 'IN_PROGRESS' || current.revision !== receipt.baseRevision || current.activeAssignmentId !== report.assignmentId) {
          throw new Error('Report receipt ticket revision changed')
        }
        return {
          ...current,
          status: evalRecord.gate === 'PASS' ? 'REVIEW' : 'BLOCKED',
          latestEvalId: evalRecord.evalId,
          stages: current.stages.map(item => item.name === current.stage ? { ...item, status: evalRecord.gate === 'PASS' ? 'REVIEW' as const : 'FAILED' as const } : item),
          links: [...current.links.filter(link => !receipt.artifactLinks.some(item => item.kind === link.kind && item.id === link.id)), ...receipt.artifactLinks],
          plan,
          blockedReason: evalRecord.gate === 'PASS' ? undefined : `质量未通过：${evalRecord.summary}`,
          revision: current.revision + 1, updatedAt: report.createdAt,
        }
      })
    }
    await this.store.putReportEventOnce(report, 0, 'eval.recorded', `${evalRecord.gate}：${evalRecord.summary}`)
    if (terminal.handoffCount) await this.store.putReportEventOnce(report, 2, 'directory.handoff', '已为同一任务的下一阶段保留 ' + terminal.handoffCount + ' 个文件')
    if (attributedTitles.length) await this.store.putReportEventOnce(report, 1, 'ticket.steps-attributed', `本次汇报已通过 Eval，同阶段执行步骤一并记为完成：${attributedTitles.join('、')}`)
    // Ended ledger sessions cannot write; stop the native session after returning
    // the durable receipt to the reporting tool.
    setTimeout(() => {
      void this.stops.stop({ sessionId: report.sessionId, assignmentId: report.assignmentId, ticketId: report.ticketId,
        reason: `汇报结束：${report.state}`, requestedBy: 'report' }).then(async result=>{
          const current=this.store.ticket(report.ticketId)
          if(result.state==='confirmed'&&current?.versionTarget&&current.status==='REVIEW'&&requiredFormalTestingStep(current)){
            await this.maybeAutoAdvance(current.ticketId).catch(async error=>this.store.appendEvent(current.ticketId,'ticket.auto-advance-after-stop-failed',String(error)))
          }
        }).catch(()=>undefined)
    }, 750).unref()
    await this.store.completeReport(report.reportId)
    return ticket
  }

  private async recoverReportReceipts(): Promise<void> {
    for (const report of this.store.pendingReports()) {
      if (this.reportTails.has(report.ticketId)) continue
      try {
        await this.withReportLock(report.ticketId, async () => {
          const current = this.store.report(report.reportId)
          if (current?.receipt && !current.receipt.complete) await this.finishReport(current)
        })
      } catch { /* leave incomplete receipts visible and retryable; never promote on a failed CAS */ }
    }
  }

  /**
   * 审核 Agent 的唯一写入路径：只落审核记录。
   * Ticket 状态、Eval 结论、代码改动都不由审核 Agent 决定。
   */
  async submitReview(input: ReviewInput, sessionId: string): Promise<ReviewView> {
    const identity = this.assertLiveAuthority(sessionId, input.ticketId)
    if (identity.role !== 'worker') throw new Error('只有已注册的 Worker Session 可以提交审核')
    const ticket = this.mustTicket(input.ticketId)
    const assignment = this.store.assignment(identity.assignmentId)
    if (!assignment) throw new Error('Assignment 不存在')
    const step = assignment.stepId ? ticket.plan.find(item => item.id === assignment.stepId) : undefined
    if (assignment.role !== 'review' || step?.role !== 'review') throw new Error('当前 Assignment 不是审核步骤，不能提交审核')
    if (ticket.activeAssignmentId !== assignment.assignmentId) throw new Error('审核分派不是当前活动分派')
    if (ticket.activeStepId !== step.id) throw new Error('审核分派不是当前活动步骤')
    if (ticket.status !== 'IN_PROGRESS' || assignment.status !== 'RUNNING') {
      throw new Error('只有运行中的审核分派可以提交审核')
    }
    if (step.status !== 'RUNNING') throw new Error('审核步骤不在运行中，不能提交审核')
    if (assignment.stage !== step.stage || assignment.stage !== ticket.stage) {
      throw new Error('审核分派、步骤与任务单阶段不一致')
    }
    const target = stepReviewTarget(step)
    const session = this.store.session(sessionId)
    if (!session
      || session.status !== 'RUNNING'
      || session.ticketId !== ticket.ticketId
      || session.assignmentId !== assignment.assignmentId
      || assignment.currentSessionId !== sessionId) {
      throw new Error('审核 Session 已过期或不是当前活动会话')
    }
    if (identity.agentId !== REVIEWER_AGENT[target]) throw new Error('审核 Session 使用了错误的 Reviewer Agent')
    const preset = REVIEWER_PRESET[target === 'requirement' ? 'requirement' : 'code']
    if (identity.preset !== preset) throw new Error('审核 Session 使用了错误的审核 Preset')
    if (input.targetKind !== target) throw new Error(`步骤 ${step.id} 只能提交 ${target} 审核`)
    const summary = (input.summary ?? '').trim()
    if (!summary) throw new Error('审核结论必须有摘要')
    const findings = (input.findings ?? []).map(item => ({
      id: item.id ?? '',
      severity: item.severity,
      category: item.category,
      file: item.file,
      line: item.line,
      problem: item.problem,
      impact: item.impact,
      suggestion: item.suggestion,
    }))
    const blocking = findings.filter(item => ['BLOCKER', 'CRITICAL', 'MAJOR'].includes(item.severity))
    if (input.result === 'PASS' && blocking.length > 0) throw new Error('存在阻断级问题，不能给出 PASS 结论')
    const assetScope = target === 'code' ? testAssetReviewScope(ticket, step) : undefined
    const assetReview = assetScope
      ? await testAssetReviewManifest(this.store, ticket, step.id, assetScope, this.deps.workControl)
      : undefined
    if (assetReview && input.artifactRevision !== assetReview.artifactRevision) {
      throw new Error('审核必须绑定当前测试资产修订，请重新读取审核范围')
    }
    const directoryBinding = target === 'code' && ticket.directoryCodeReview?.stepId === step.id ? ticket.directoryCodeReview : undefined
    let directoryRevision: string | undefined
    if (directoryBinding) {
      const reviewerLease = assignment.isolationId ? this.store.isolation(assignment.isolationId) : undefined
      if (!reviewerLease || reviewerLease.sessionId !== sessionId || reviewerLease.assignmentId !== assignment.assignmentId
        || input.commit || input.artifactRevision !== directoryBinding.revision) {
        throw new Error('目录审核必须绑定本次只读租约及 Host 交付快照摘要，不接受 Commit')
      }
      directoryRevision = await this.verifyDirectoryCodeReview(ticket, step, reviewerLease)
      if (!directoryRevision) throw new Error('目录审核快照已丢失')
    }
    const head = directoryRevision || assetScope?.requiresCommit === false ? undefined : target === 'code' ? await this.versionReviewHead(ticket,assignment,session) : await this.versionTaskHead(ticket)
    if (target === 'code' && !directoryRevision && assetScope?.requiresCommit !== false) {
      if (!input.commit) throw new Error('代码审核必须绑定被审 Commit')
      if (!head) throw new Error('无法读取仓库当前 Commit')
      if (input.commit !== head) throw new Error(`审核 Commit ${input.commit.slice(0, 8)} 不是当前 HEAD ${head.slice(0, 8)}，请审核最新提交`)
    }
    if (target === 'requirement') {
      if (!input.artifactId) throw new Error('需求审核必须绑定被审需求资产')
      if (input.artifactKind && input.artifactKind !== 'requirement') throw new Error('需求审核只能绑定 requirement 类资产')
      const delivered = this.store.deliverables(ticket.ticketId)
        .filter(item => item.assetKind === 'requirement' && item.assetId === input.artifactId)
        .at(-1)
      if (!delivered) throw new Error(`需求 ${input.artifactId} 不是本任务单交付的资产，不能作为审核对象`)
      if (delivered.assetVersionId) {
        if (input.artifactRevision !== delivered.assetVersionId) {
          throw new Error('需求审核必须绑定本次交付的需求版本')
        }
        const current = await this.workbench.registeredRequirement?.(ticket.projectId, input.artifactId)
        if (current !== delivered.assetVersionId) throw new Error('当前需求版本已变更或不可读取，不能沿用旧审核')
        this.assertLiveAuthority(sessionId, ticket.ticketId)
      }
    }
    let coverage: ReviewCoverageItem[] | undefined
    if (target === 'integration') {
      if (session.integrationDirectory) {
        const lease = assignment.isolationId && this.store.isolation(assignment.isolationId)
        if (!lease || lease.intent !== 'read' || lease.status !== 'leased' || lease.ticketId !== ticket.ticketId
          || lease.assignmentId !== assignment.assignmentId || lease.sessionId !== sessionId
          || lease.isolationId !== session.isolationId || lease.executionRoot !== session.executionRoot
          || relative(lease.projectRoot, ticket.projectRoot) !== '' || head || input.commit !== undefined
          || input.artifactRevision !== session.integrationDirectory.digest
          || !sameSourceRevision(session.integrationDirectory, await this.integrationDirectory(ticket, lease.executionRoot))) {
          throw new Error('交付汇总审核必须绑定本次只读会话的当前目录摘要，不接受 Commit')
        }
        this.assertLiveAuthority(sessionId, ticket.ticketId)
      } else {
        if (!input.commit) throw new Error('交付汇总审核必须绑定被审 Commit')
        if (!head) throw new Error('无法读取仓库当前 Commit')
        if (input.commit !== head) throw new Error(`审核 Commit ${input.commit.slice(0, 8)} 不是当前 HEAD ${head.slice(0, 8)}，请审核最新提交`)
      }
      const items = input.coverage ?? []
      if (items.length === 0) throw new Error('交付汇总审核必须提供 AC 覆盖矩阵（coverage）')
      const known = new Set(items.map(item => item.acId))
      const missing = ticket.acceptance.filter(item => !known.has(item.acId)).map(item => item.acId)
      if (missing.length > 0) throw new Error(`AC 覆盖矩阵缺少以下验收标准：${missing.join(', ')}`)
      const covered = new Set(items.filter(item => item.status === 'covered').map(item => item.acId))
      const uncovered = ticket.acceptance.filter(item => !covered.has(item.acId)).map(item => item.acId)
      if (input.result === 'PASS' && uncovered.length > 0) {
        throw new Error(`以下验收标准未在覆盖矩阵中标记为 covered，不能给出 PASS 结论：${uncovered.join(', ')}`)
      }
      coverage = items
    }
    const reviewerModelId = await this.observeSessionModel(sessionId)
    this.assertLiveAuthority(sessionId, ticket.ticketId)
    const round = this.store.reviews(ticket.ticketId).filter(item => item.targetKind === target).length + 1
    const review: ReviewRecord = {
      reviewId: `review-${ticket.ticketId}-${target}-${Date.now().toString(36)}`,
      ticketId: ticket.ticketId,
      assignmentId: assignment.assignmentId,
      sessionId,
      stage: step.stage,
      reviewerAgentId: identity.agentId,
      ...(reviewerModelId ? { modelId: reviewerModelId } : {}),
      targetKind: target,
      result: input.result,
      summary: summary.slice(0, MAX_EVIDENCE_NOTE * 4),
      findings: findings.map((item, index) => ({ ...item, id: item.id || `R${round}-${index + 1}` })),
      checks: input.checks,
      coverage,
      commit: (target === 'code' && !directoryRevision && assetScope?.requiresCommit !== false) || target === 'integration' ? input.commit : undefined,
      base: input.base,
      artifactKind: input.artifactKind,
      artifactId: input.artifactId,
      artifactRevision: directoryRevision ?? assetReview?.artifactRevision ?? input.artifactRevision,
      round,
      createdAt: new Date().toISOString(),
    }
    await this.store.putReview(review)
    await this.store.appendEvent(ticket.ticketId, 'review.recorded', `${target} 审核 ${review.result}（第 ${round} 轮）：${review.summary}`)
    return { ...review }
  }

  approvals(ticketId?: string): ApprovalView[] {
    return this.store.approvals(ticketId).map(item => ({ ...item }))
  }

  private async assertEvaluationRequirementScope(ticket:TicketRecord,evaluation:EvalRecord|undefined):Promise<void>{
    if(!evaluation?.requirementScope)return
    const status=requirementScopeStatus(evaluation.requirementScope,await this.captureAssignmentRequirements(ticket).catch(()=>undefined))
    if(status==='changed'||status==='unavailable')throw new Error('需求生效版本已变化或不可核验；保留原证据，请重新确认执行范围')
  }

  /** Host-only source location. Known version sessions never fall back to the original checkout. */
  async formalRunSourceLocation(sessionId:string,projectId:string,projectRoot:string):Promise<RunSourceLocation|undefined>{
    const session=this.store.session(sessionId)
    if(!session)return undefined // standalone Workbench/manual Agent, not a version worker
    const ticket=this.mustTicket(session.ticketId)
    if(!ticket.versionTarget)return undefined
    const identity=this.policy.identity(sessionId)
    if(!identity||identity.role!=='worker'||identity.ticketId!==ticket.ticketId)throw new Error('版本正式运行需要当前可信 Worker')
    this.assertLiveAuthority(sessionId,ticket.ticketId)
    const assignment=this.store.assignment(identity.assignmentId)
    const lease=assignment?.isolationId&&session.isolationId===assignment.isolationId?this.store.isolation(assignment.isolationId):undefined
    if(ticket.projectId!==projectId||relative(ticket.projectRoot,projectRoot)!==''||!assignment||assignment.role==='review'||assignment.ticketId!==ticket.ticketId||assignment.currentSessionId!==sessionId||session.assignmentId!==assignment.assignmentId||
      !lease||lease.status!=='leased'||lease.stop||lease.ticketId!==ticket.ticketId||lease.assignmentId!==assignment.assignmentId||lease.sessionId!==sessionId||relative(lease.projectRoot,ticket.projectRoot)!==''||
      lease.mode!=='worktree'||!lease.seedCommit||lease.gitRepository!==ticket.versionTarget.repository||!lease.repoRoot||!lease.worktreePath||relative(lease.worktreePath,lease.executionRoot)!==''||!session.executionRoot||relative(session.executionRoot,lease.executionRoot)!=='')throw new Error('正式运行的项目或隔离源码租约未核实')
    await this.assertTicketVersionTarget(ticket)
    const sourceRoot=await this.versionSourceRoot(ticket)
    if(relative(sourceRoot,lease.repoRoot)!=='')throw new Error('正式运行的源码仓库已变化')
    await assertLinkedGitWorktree(sourceRoot,lease.executionRoot)
    return {checkoutPath:lease.executionRoot,projectRoot:ticket.projectRoot,verify:async()=>{
      const current=await this.formalRunSourceLocation(sessionId,projectId,projectRoot)
      return !!current&&relative(current.checkoutPath,lease.executionRoot)===''&&relative(current.projectRoot,ticket.projectRoot)===''
    }}
  }

  /** Internal Host-only binding for a formal test launched by the current trusted Worker session. */
  async formalRunRequirementScope(sessionId:string,projectId:string,projectRoot:string){
    const identity=this.policy.identity(sessionId)
    if(!identity||identity.role!=='worker')return undefined
    this.assertLiveAuthority(sessionId,identity.ticketId)
    const ticket=this.mustTicket(identity.ticketId),assignment=this.store.assignment(identity.assignmentId)
    if(ticket.projectId!==projectId||relative(ticket.projectRoot,projectRoot)!==''||!assignment||assignment.ticketId!==ticket.ticketId||assignment.currentSessionId!==sessionId)throw new Error('正式运行的任务/项目/分派范围不一致')
    if(!assignment.requirementScope)return undefined
    if(!sameRequirementScope(assignment.requirementScope,await this.captureAssignmentRequirements(ticket)))throw new Error('当前需求版本已变化；不得使用旧分派启动正式运行')
    return {ticketId:ticket.ticketId,assignmentId:assignment.assignmentId,scope:structuredClone(assignment.requirementScope),verified:false}
  }

  private async captureAssignmentRequirements(ticket:TicketRecord){
    if(!this.workbench.activeRequirementBinding)return undefined
    let projectPromise:ReturnType<WorkbenchPort['project']>|undefined
    return captureRequirementScope(ticket,async requirementId=>{
      const project=await (projectPromise??=this.workbench.project(ticket.projectId))
      if(!project||project.id!==ticket.projectId||relative(project.projectRoot,ticket.projectRoot)!=='')throw new Error('需求版本的项目范围不一致')
      return this.workbench.activeRequirementBinding!(ticket.projectId,requirementId)
    })
  }

  /** Use the same registered source as formal runs. An isolated copy must contain
   * exactly the same tree, including any files overlaid from previous steps. */
  private async integrationDirectory(ticket: TicketRecord, executionRoot?: string) {
    if (ticket.versionTarget || await headCommit(ticket.projectRoot)) return undefined
    const project = await this.workbench.project(ticket.projectId)
    if (!project?.sourceCheckoutPath || project.id !== ticket.projectId || !project.projectRoot
      || relative(project.projectRoot, ticket.projectRoot) !== '') return undefined
    const source = await sourceRevision({ checkoutPath: project.sourceCheckoutPath, projectRoot: project.projectRoot })
    if (source?.kind !== 'directory') return undefined
    const subpath = relative(project.projectRoot, source.root)
    if (isAbsolute(subpath) || subpath === '..' || subpath.startsWith('..' + sep)) return undefined
    if (executionRoot && relative(project.projectRoot, executionRoot) !== '') {
      const copy = await sourceRevision({ checkoutPath: resolve(executionRoot, subpath), projectRoot: executionRoot })
      if (copy?.kind !== 'directory' || copy.digest !== source.digest) return undefined
    }
    return source
  }

  private async versionTaskHead(ticket:TicketRecord):Promise<string|undefined>{
    if(!ticket.versionTarget)return headCommit(ticket.projectRoot)
    try{
      await this.assertTicketVersionTarget(ticket)
      return await versionSeedCommit(await this.versionSourceRoot(ticket),ticket.ticketId,ticket.versionTarget.integrationBranch,ticket.versionTarget.initialBaseCommit)
    }catch{return undefined}
  }

  private async verifiedVersionFormalSource(ticket:TicketRecord,evaluation:EvalRecord|undefined){
    if(!ticket.versionTarget||!evaluation)return undefined
    const assignment=this.store.assignment(evaluation.assignmentId),session=assignment?.currentSessionId?this.store.session(assignment.currentSessionId):undefined
    const lease=assignment?.isolationId?this.store.isolation(assignment.isolationId):undefined
    try{
      await this.assertEvaluationRequirementScope(ticket,evaluation)
      return releasedVersionRunSource(ticket,evaluation,assignment,session,lease,await this.versionSourceRoot(ticket),await this.versionTaskHead(ticket))
    }
    catch{return undefined}
  }

  private async versionReviewHead(ticket:TicketRecord,assignment:AssignmentRecord,session:SessionRecord):Promise<string|undefined>{
    const current=await this.versionTaskHead(ticket)
    if(!ticket.versionTarget)return current
    const lease=assignment.isolationId&&session.isolationId===assignment.isolationId?this.store.isolation(assignment.isolationId):undefined
    if(!current||!lease||lease.status!=='leased'||lease.stop||lease.mode!=='worktree'||lease.intent!=='read'||lease.seedCommit!==current||lease.gitRepository!==ticket.versionTarget.repository||lease.ticketId!==ticket.ticketId||lease.assignmentId!==assignment.assignmentId||lease.sessionId!==session.sessionId||relative(lease.projectRoot,ticket.projectRoot)!==''||!session.executionRoot||relative(session.executionRoot,lease.executionRoot)!==''||!lease.repoRoot||!lease.worktreePath||relative(lease.worktreePath,lease.executionRoot)!=='')return undefined
    const root=await this.versionSourceRoot(ticket)
    if(relative(root,lease.repoRoot)!=='')return undefined
    await assertLinkedGitWorktree(root,lease.executionRoot)
    const revision=await sourceRevision({checkoutPath:lease.executionRoot,projectRoot:ticket.projectRoot})
    return revision&&revision.kind!=='directory'&&revision.commit===current&&await this.versionTaskHead(ticket)===current?current:undefined
  }

  private async versionSourceRoot(ticket: TicketRecord): Promise<string> {
    if (!ticket.versionTarget) return ticket.projectRoot
    const project = await this.requireProject(ticket.projectId)
    if (project.id !== ticket.projectId || relative(project.projectRoot, ticket.projectRoot) !== '' || !project.sourceCheckoutPath) throw new Error('版本任务登记源码路径或项目范围已变化')
    const root = await assertExactGitRoot(project.sourceCheckoutPath)
    const url = await remoteUrl(root, 'origin')
    const remote = url && parseGitHubRemote(url)
    if (!remote || `${remote.owner}/${remote.repo}`.toLowerCase() !== ticket.versionTarget.repository) throw new Error('版本任务登记源码仓库不一致')
    return root
  }

  private async assertTicketVersionTarget(ticket: TicketRecord, requireBinding = true, allowPendingHandoff = false): Promise<void> {
    if (ticket.versionHandoff?.state === 'pending' && !allowPendingHandoff) throw new Error('版本交接待确认，禁止派发或写入')
    if (ticket.versionHandoff && (!ticket.versionTarget || ticket.versionHandoff.repository !== ticket.versionTarget.repository ||
      ticket.versionHandoff.branch !== taskBranch(ticket.ticketId) || ticket.versionHandoff.initialBaseCommit !== ticket.versionTarget.initialBaseCommit)) {
      throw new Error('版本交接回执与当前任务版本目标不一致')
    }
    const requirements = [...new Set([
      ...ticket.links.filter(link => link.kind === 'requirement').map(link => link.id),
      ...(ticket.origin?.kind === 'requirement' ? [ticket.origin.id] : []),
      ...(ticket.scenarioComposition?.source?.assetType === 'requirement' ? [ticket.scenarioComposition.source.assetId] : []),
    ])]
    if (ticket.versionTarget) {
      if (!this.workbench.releaseTargetSnapshot) throw new Error('版本目标台账不可用')
      await verifyVersionTarget(ticket.versionTarget, await this.workbench.releaseTargetSnapshot(ticket.projectId), ticket.projectId, ticket.projectRoot, requirements, await this.versionSourceRoot(ticket))
    } else if (requireBinding && requirements.length && this.workbench.releaseTargetSnapshot) {
      const planned = await resolveVersionTarget(await this.workbench.releaseTargetSnapshot(ticket.projectId), ticket.projectId, ticket.projectRoot, requirements, (await this.requireProject(ticket.projectId)).sourceCheckoutPath)
      if (planned) throw new Error('旧 Ticket 未绑定当前版本目标，须重新确认任务而不是默认 Git 分支')
    }
  }

  private async assertFreshVersionHandoff(ticket: TicketRecord): Promise<void> {
    const receipt=ticket.versionHandoff
    if (!receipt) return
    if (receipt.state !== 'confirmed' || !receipt.confirmedAt) throw new Error('版本交接待确认，禁止派发或写入')
    const received=this.store.isolations(ticket.ticketId).some(lease=>lease.createdAt >= receipt.confirmedAt! &&
      lease.gitScope?.repository===receipt.repository && lease.gitScope.branch===receipt.branch && lease.seedCommit)
    await verifyReceivedVersionCheckpoint(await this.versionSourceRoot(ticket),ticket.ticketId,receipt.checkpoint,!received)
  }

  /** Human-only entrypoint; the Remote checks principal before calling. A pending
   * write-ahead receipt blocks every dispatcher and Git operation until the
   * checkpoint is verified and the confirmation is durably persisted.
   */
  async confirmVersionHandoff(input: VersionHandoffInput): Promise<TicketView> {
    if (callerSessionId()) throw new Error('仅用户可以确认跨设备交接')
    const previousWriter = typeof input.previousWriter === 'string' ? input.previousWriter.trim() : '', receivingHost = typeof input.receivingHost === 'string' ? input.receivingHost.trim() : ''
    if (input.previousWriterStopped !== true || !previousWriter || !receivingHost || previousWriter === receivingHost ||
      previousWriter.length > 256 || receivingHost.length > 256) throw new Error('请确认旧写入者已停止，并明确不同的接手身份')
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(input.checkpoint)) throw new Error('必须填写完整远端检查点 SHA')
    const initial = this.mustTicket(input.ticketId)
    if (!initial.versionTarget) throw new Error('该任务未绑定版本')
    const hostEpoch = this.runtime.hostEpoch
    if (!hostEpoch) throw new Error('接收 Host 身份不可核验')
    const key = 'github:' + initial.versionTarget.repository.toLowerCase()
    return this.integrationGate.run(key, async () => {
      const pending = await this.slots.exclusive(async () => {
        const ticket = this.mustTicket(input.ticketId)
        const target = ticket.versionTarget
        if (ticket.revision !== input.expectedRevision) throw new Error('任务版本已变化，请刷新后重试交接')
        if (!target || target.repository !== initial.versionTarget!.repository) throw new Error('版本仓库已变化')
        if (!['READY','BLOCKED','PAUSED'].includes(ticket.status) ||
          this.store.assignments(ticket.ticketId).some(a => a.status !== 'ENDED' || a.stop?.state === 'quarantined' || a.stop?.state === 'stop-pending') ||
          this.store.sessions(ticket.ticketId).some(s => s.status === 'STARTING' || s.status === 'RUNNING') ||
          this.store.isolations(ticket.ticketId).some(row => row.status === 'leased' || row.status === 'failed')) {
          throw new Error('当前任务或旧执行租约尚未确认停止，不能交接')
        }
        await this.assertTicketVersionTarget(ticket, true, true)
        const existing = ticket.versionHandoff
        if (existing?.state === 'pending' && input.replacePending !== true && (existing.checkpoint !== input.checkpoint ||
          existing.previousWriter !== previousWriter || existing.receivingHost !== receivingHost)) {
          throw new Error('存在未完成的交接回执，不能静默更换检查点或接手身份')
        }
        const receipt: VersionHandoffReceipt = {
          state:'pending', repository:target.repository, branch:taskBranch(ticket.ticketId), checkpoint:input.checkpoint,
          initialBaseCommit:target.initialBaseCommit, previousWriter, receivingHost, hostEpoch, previousWriterStoppedByHuman:true,
          requestedAt:existing?.state === 'pending' && input.replacePending !== true ? existing.requestedAt : new Date().toISOString(),
        }
        return this.store.updateTicket(ticket.ticketId, current => {
          if (current.revision !== ticket.revision) throw new Error('任务版本已变化，请刷新后重试交接')
          return {...current,versionHandoff:receipt,status:'BLOCKED',queuedAt:undefined,queuedRetry:undefined,
            blockedReason:'版本交接检查点待核验，禁止派发',revision:current.revision+1,updatedAt:new Date().toISOString()}
        })
      })
      try {
        const receipt = pending.versionHandoff!
        await this.store.appendEvent(pending.ticketId,'version.handoff-requested',JSON.stringify(receipt))
        const verified = await acceptVersionTaskHandoff(await this.versionSourceRoot(pending),pending.ticketId,{
          checkpoint:receipt.checkpoint,initialBaseCommit:receipt.initialBaseCommit,
          previousWriter,receivingHost,previousWriterStopped:true,
        })
        await this.assertTicketVersionTarget(pending,true,true)
        const done=await this.store.updateTicket(pending.ticketId,current=>{
          if (current.revision !== pending.revision || current.versionHandoff?.state !== 'pending') throw new Error('交接期间任务变化，禁止启动')
          return {...current,versionHandoff:{...receipt,state:'confirmed',confirmedAt:verified.confirmedAt},
            blockedReason:'远端检查点已核实，等待接手人明确启动',revision:current.revision+1,updatedAt:new Date().toISOString()}
        })
        await this.store.appendEvent(done.ticketId,'version.handoff-confirmed',JSON.stringify(done.versionHandoff))
        return this.view(done)
      } catch (error) {
        const current=this.store.ticket(pending.ticketId)
        if(current?.revision===pending.revision && current.versionHandoff?.state==='pending'){
          await this.store.updateTicket(pending.ticketId, item=>({...item,blockedReason:'交接未确认：'+(error instanceof Error?error.message:String(error)),revision:item.revision+1,updatedAt:new Date().toISOString()}))
          await this.store.appendEvent(pending.ticketId,'version.handoff-blocked','检查点或接手状态未核实，保留交接回执并禁止派发')
        }
        throw error
      }
    })
  }

  /**
   * The only Git write path for a worker. Branch/commit/review are local;
   * push and merge require a pending Approval plus a Mandate, so the human
   * keeps control of everything that leaves the machine or lands on a base branch.
   */
  async git(ticketId: string, op: string, input: GitInput, sessionId: string): Promise<Record<string, unknown>> {
    if (op !== 'pr-merge' && op !== 'merge') return this.gitOperation(ticketId, op, input, sessionId)
    const identity = this.assertLiveAuthority(sessionId, ticketId)
    if (identity.role !== 'worker') throw new Error('只有本 Ticket 的 Worker Session 可以执行 Git 操作')
    const ticket = this.mustTicket(ticketId)
    const url = ticket.versionTarget ? undefined : await remoteUrl(ticket.projectRoot, 'origin')
    const remote = url && parseGitHubRemote(url)
    const repository = ticket.versionTarget?.repository ?? (remote ? remote.owner + '/' + remote.repo : undefined)
    const key = repository ? 'github:' + repository.toLowerCase() : 'local:' + resolve(ticket.projectRoot).toLowerCase()
    // The whole operation (authority, version, persisted review, PR head/base and
    // fresh mandate) is repeated after the preceding integration releases the gate.
    return this.integrationGate.run(key, () => this.gitOperation(ticketId, op, input, sessionId))
  }

  private async gitOperation(ticketId: string, op: string, input: GitInput, sessionId: string): Promise<Record<string, unknown>> {
    const identity = this.assertLiveAuthority(sessionId, ticketId)
    if (identity.role !== 'worker') throw new Error('只有本 Ticket 的 Worker Session 可以执行 Git 操作')
    const ticket = this.mustTicket(ticketId)
    const assignment = identity.assignmentId ? this.store.assignment(identity.assignmentId) : undefined
    const step = ticket.plan.find(item => item.id === assignment?.stepId)
    const professionalReviewRead = assignment?.role === 'review' && ticket.activeAssignmentId === assignment.assignmentId
      && assignment.currentSessionId === sessionId && identity.agentId === REVIEWER_AGENT.code && identity.preset === REVIEWER_PRESET.code
      && isProfessionalReviewGitRead(ticket, step, op)
    if (ticket.stage !== 'development' && ticket.stage !== 'delivery' && !professionalReviewRead) {
      throw new Error('当前阶段只允许已确认审核的只读 Git 操作')
    }
    if (ticket.status === 'COMPLETED' || ticket.status === 'CANCELLED') throw new Error(`Ticket 已${ticket.status === 'COMPLETED' ? '完成' : '取消'}，不能继续执行 Git 操作`)
    const readOnly = ['status', 'log', 'diff', 'pr-status'].includes(op)
    await this.assertTicketVersionTarget(ticket, !readOnly)
    if (ticket.versionTarget) input = versionGitInput(ticket.versionTarget, input)
    if (assignment?.role === 'review' && !readOnly) {
      throw new Error(`审核 Agent 只能只读查看 Git（status/log/diff/pr-status），不能执行 ${op}`)
    }
    const session = this.store.session(sessionId)
    const lease = assignment?.isolationId && session?.isolationId === assignment.isolationId
      ? this.store.isolation(assignment.isolationId) : undefined
    const validLease = lease?.status === 'leased' && !lease.stop && lease.ticketId === ticketId && lease.sessionId === sessionId
      && lease.assignmentId === assignment?.assignmentId && relative(lease.projectRoot, ticket.projectRoot) === ''
      && session?.executionRoot && relative(session.executionRoot, lease.executionRoot) === ''
    const sourceRoot = await this.versionSourceRoot(ticket)
    const executionRoot = validLease ? lease.executionRoot : sourceRoot
    if (ticket.versionTarget && (!validLease || !lease.seedCommit)) throw new Error('Version Git access requires a current matching isolation lease and source commit')
    if (!readOnly || ticket.versionTarget) {
      if (!validLease || lease.mode !== 'worktree' || (!readOnly && lease.intent === 'read') || !lease.worktreePath
        || relative(lease.worktreePath, executionRoot) !== '' || !lease.repoRoot || relative(lease.repoRoot, sourceRoot) !== '') {
        throw new Error('Git write requires a current matching isolation lease')
      }
      await assertLinkedGitWorktree(sourceRoot, executionRoot)
      if (lease.gitScope && (!ticket.versionTarget || lease.gitRepository !== ticket.versionTarget.repository ||
        lease.gitScope.repository !== ticket.versionTarget.repository || lease.gitScope.branch !== taskBranch(ticketId))) {
        throw new Error('Git write scope no longer matches the assigned version task branch')
      }
      if (ticket.versionTarget && lease.intent === 'read' && await headCommit(executionRoot) !== lease.seedCommit) throw new Error('版本只读工作区提交已变化，拒绝使用过期证据')
    }
    if (op === 'commit' && !this.projectPolicy(ticket.projectId).autoCommit) {
      await this.policy.block(ticketId, '自动提交已关闭：等待人工提交或开启项目策略的自动提交')
      throw new Error('项目策略已关闭自动提交，等待人工提交')
    }

    switch (op) {
      case 'status': {
        const status = await repoStatus(executionRoot, input.base)
        return { ...status, taskBranch: taskBranch(ticketId), ...(professionalReviewRead ? { reviewCommit: await headCommit(executionRoot) } : {}) }
      }
      case 'log': {
        return { ...(await logRepo(executionRoot, input)) }
      }
      case 'diff': {
        return { ...(await diffTask(executionRoot, input)) }
      }
      case 'fetch': {
        const result = await fetchRepo(executionRoot, input)
        await this.store.appendEvent(ticketId, 'git.fetched', `${result.remote} ${result.output}`.trim())
        return result
      }
      case 'pull': {
        const result = await pullTask(executionRoot, ticketId, input)
        await this.store.appendEvent(ticketId, 'git.pulled', `${result.remote}/${result.base} → ${result.branch} ${result.head}`)
        return { ...result }
      }
      case 'rebase': {
        const result = await this.recordIntegrationFailure(ticketId, sessionId, () => rebaseTask(executionRoot, ticketId, input))
        await this.store.appendEvent(ticketId, 'git.rebased', `${result.branch} rebase 到 ${result.base} ${result.head}`)
        return { ...result }
      }
      case 'branch': {
        const status = await ensureTaskBranch(executionRoot, ticketId, input)
        await this.store.appendEvent(ticketId, 'git.branch', `任务分支 ${status.branch}（基线 ${status.base}）`)
        return { ...status, taskBranch: taskBranch(ticketId) }
      }
      case 'commit': {
        const result = await commitTask(executionRoot, ticketId, input)
        await this.store.appendEvent(ticketId, 'git.commit', `${result.short} ${input.message ?? ''}`.trim())
        return result
      }
      case 'review': {
        const review = await reviewTask(executionRoot, ticketId, this.config.artifactsSubdir, input, lease!.reportRoot)
        await this.addDeliverable(ticketId, `code-review-${review.head}`, 'review', review.reviewPath, sessionId)
        await this.store.appendEvent(ticketId, 'git.reviewed', JSON.stringify({
          branch: review.branch,
          base: review.base,
          baseCommit: review.baseCommit,
          sourceCommit: review.sourceCommit,
          head: review.head,
          files: review.files.length,
          truncated: review.truncated,
        }))
        return {
          branch: review.branch,
          base: review.base,
          head: review.head,
          files: review.files,
          stat: review.stat,
          patch: review.patch,
          truncated: review.truncated,
          reviewPath: review.reviewPath,
        }
      }
      case 'push': {
        const status = await repoStatus(executionRoot, input.base)
        const branch = taskBranch(ticketId)
        const review = this.requireReviewed(ticketId, branch, status.head)
        if (ticket.versionTarget && (review.base !== ticket.versionTarget.integrationBranch || review.baseCommit !== await exactBranchCommit(executionRoot, ticket.versionTarget.integrationBranch, true))) throw new Error('审核目标或版本基线提交已变化，请重新审核')
        await this.requirePromotable(ticketId, status.head, '推送')
        const remote = input.remote ?? 'origin'
        if (remote !== 'origin') throw new Error('当前只允许推送到 origin')
        if (ticket.versionTarget) {
          const urls = await effectivePushUrls(executionRoot, remote)
          if (urls.length !== 1 || !urls.every(url => { const repo = parseGitHubRemote(url); return repo && `${repo.owner}/${repo.repo}`.toLowerCase() === ticket.versionTarget!.repository })) {
            throw new Error('Git 实际推送地址与 Ticket 版本仓库不一致')
          }
        }
        const authorization = await this.authorizeGit(ticket, identity, `git:push:${branch}`, `推送任务分支 ${branch} 到 origin`)
        if ('approval' in authorization) return this.approvalReply(authorization.approval, `推送 ${branch}`)
        const result = await pushTask(executionRoot, ticketId, { remote })
        await this.consumeGitMandate(authorization.mandate)
        await this.store.appendEvent(ticketId, 'git.pushed', `${remote}/${branch} ${result.output}`.trim())
        return { ...result, status: 'pushed' }
      }
      case 'pr': {
        const status = await repoStatus(executionRoot, input.base)
        const branch = taskBranch(ticketId)
        if (status.branch !== branch) throw new Error(`请先切到任务分支 ${branch} 再创建 PR，当前是 ${status.branch}`)
        const remote = input.remote ?? 'origin'
        if (remote !== 'origin') throw new Error('当前只允许为 origin 创建 PR')
        const review = this.requireReviewed(ticketId, branch, status.head)
        if (ticket.versionTarget && (review.base !== ticket.versionTarget.integrationBranch || review.baseCommit !== await exactBranchCommit(executionRoot, ticket.versionTarget.integrationBranch, true))) throw new Error('审核目标或版本基线提交已变化，请重新审核')
        await this.requirePromotable(ticketId, status.head, '创建 PR')
        const github = await this.githubRemote(ticket, remote)
        const pushedHead = await headCommit(executionRoot)
        if (!pushedHead || !await branchPushed(executionRoot, branch, remote, pushedHead)) {
          throw new Error(`任务分支 ${branch} 还没有推送到 ${remote}；请先执行 op="push"`)
        }
        const existing = ticket.pullRequest?.state === 'OPEN' && ticket.pullRequest.branch === branch
          ? ticket.pullRequest
          : undefined
        if (existing) {
          if (ticket.versionTarget && existing.base !== ticket.versionTarget.integrationBranch) throw new Error('现有 PR 目标与 Ticket 版本分支不一致')
          return { ...existing, status: 'pr-exists', repository: `${github.owner}/${github.repo}` }
        }
        const authorization = await this.authorizeGit(ticket, identity, `git:pr:${branch}`, `为 ${branch} 创建 PR（${github.owner}/${github.repo} → ${review.base}）`)
        if ('approval' in authorization) return this.approvalReply(authorization.approval, `创建 ${branch} 的 PR`)
        const diff = await diffTask(executionRoot, { base: review.base })
        const codeReview = this.latestCodeReview(ticketId)
        const evalRecord = ticket.latestEvalId ? this.store.eval(ticket.latestEvalId) : undefined
        const head = await headCommit(executionRoot)
        if (!head || head !== review.sourceCommit || !head.startsWith(diff.head)) {
          throw new Error('提交已变化或审核缺少完整版本，请重新核对 PR 证据')
        }
        const formalEvidence = [...this.store.evals(ticketId)].reverse()
          .find(row => row.formalQuality?.source === 'workbench-run' && row.formalQuality.sourceCommit === head)?.formalQuality
        const versionProofs=prRequirementVersionProofs(this.store.evals(ticketId),head,await this.captureAssignmentRequirements(ticket).catch(()=>undefined))
        const body = buildPrBody({ ticket, review: codeReview, evalRecord, formalEvidence, head, base: review.base, files: diff.files })
        const created = await this.github.createPr(executionRoot, {
          title: `${ticket.ticketId} ${ticket.title}`,
          body,
          base: review.base,
          head: branch,
          repository: github,
        })
        await this.consumeGitMandate(authorization.mandate)
        await this.store.updateTicket(ticketId, current => ({
          ...current,
          pullRequest: {
            number: created.number,
            url: created.url,
            base: review.base,
            branch,
            state: 'OPEN',
            createdSourceCommit: head,
            ...(versionProofs.length?{createdRequirementVersions:versionProofs}:{}),
            ...(review.baseCommit ? {createdBaseCommit:review.baseCommit}:{}),
            ...(codeReview?.result==='PASS'&&codeReview.commit===head ? {createdReviewId:codeReview.reviewId,createdReviewAssignmentId:codeReview.assignmentId}:{}),
            createdAt: new Date().toISOString(),
          },
          revision: current.revision + 1,
          updatedAt: new Date().toISOString(),
        }))
        await this.store.appendEvent(ticketId, 'git.pr-created', `PR #${created.number} ${created.url}（${branch} → ${review.base}）`)
        return { status: 'created', number: created.number, url: created.url, base: review.base, branch, repository: `${github.owner}/${github.repo}` }
      }
      case 'pr-status': {
        const branch = taskBranch(ticketId)
        const github = await this.githubRemote(ticket, input.remote ?? 'origin')
        const number = input.number ?? ticket.pullRequest?.number
        const pr = number !== undefined
          ? await this.github.viewPr(executionRoot, number, github)
          : await this.github.findPr(executionRoot, branch, github)
        if (!pr) throw new Error(`本 Ticket 还没有 PR；请先执行 op="pr"（任务分支 ${branch}）`)
        const blockers = prBlockers(pr)
        return { ...pr, taskBranch: branch, repository: `${github.owner}/${github.repo}`, blockers, ready: blockers.length === 0 }
      }
      case 'pr-merge': {
        const status = await repoStatus(executionRoot, input.base)
        const branch = taskBranch(ticketId)
        const base = input.base ?? status.base
        const review = this.requireReviewed(ticketId, branch, status.head)
        if (review.base !== base) throw new Error(`最近一次 review 的基线是 ${review.base}，与本次 PR 合并基线 ${base} 不一致`)
        await this.requirePromotable(ticketId, status.head, '合并 PR')
        const github = await this.githubRemote(ticket, input.remote ?? 'origin')
        const number = input.number ?? ticket.pullRequest?.number
        if (ticket.pullRequest?.number && number !== ticket.pullRequest.number) throw new Error('不能合并非本 Ticket 绑定的 PR')
        const currentHead = await headCommit(executionRoot)
        if (!currentHead || currentHead !== review.sourceCommit || !review.baseCommit || status.branch !== branch || status.dirty) {
          throw new Error('当前工作区或源码提交未与完整审核记录绑定，请重新核对')
        }
        const pr = number !== undefined
          ? await this.github.viewPr(executionRoot, number, github)
          : await this.github.findPr(executionRoot, branch, github)
        if (!pr) throw new Error(`本 Ticket 还没有 PR；请先执行 op="pr"（任务分支 ${branch}）`)
        const blockers = prBlockers(pr)
        if (!sameIntegrationTarget(pr, github, { number, branch, head: currentHead, base, baseCommit: review.baseCommit })) {
          blockers.push('PR 仓库、分支或完整源/基线提交与审核快照不一致')
        }
        if (blockers.length > 0) {
          await this.store.appendEvent(ticketId, 'git.pr-denied', `PR #${pr.number} 拒绝合并：${blockers.join('；')}`)
          throw new Error(`PR #${pr.number} 不能合并：${blockers.join('；')}`)
        }
        const authorization = await this.authorizeGit(ticket, identity, `git:pr-merge:${github.owner}/${github.repo}:${pr.number}:${base}:${currentHead}:${review.baseCommit}`,
          `合并 ${github.owner}/${github.repo}#${pr.number}（${branch}@${currentHead.slice(0, 12)} → ${base}@${review.baseCommit.slice(0, 12)}）`)
        if ('approval' in authorization) return this.approvalReply(authorization.approval, `合并 PR #${pr.number}`)
        const mergeCommit = await this.github.mergePr(executionRoot, pr.number, github, currentHead).catch(async error => {
          await this.store.appendEvent(ticketId, 'git.pr-merge-not-confirmed', `PR #${pr.number} 未获 GitHub 合并确认（源 ${currentHead} / 基线 ${review.baseCommit}）`)
          throw error
        })
        await this.consumeGitMandate(authorization.mandate)
        // Merge is already confirmed by REST. A failed readback cannot undo it or prove an actor.
        const mergedState=await this.github.viewPr(executionRoot,pr.number,github).catch(()=>undefined)
        const mergedBy=mergedState?confirmedMergeActor(mergedState,github,{number:pr.number,branch,head:currentHead,base,mergeCommit}):undefined
        const mergedReview=this.latestCodeReview(ticketId)
        const mergedVersionProofs=prRequirementVersionProofs(this.store.evals(ticketId),currentHead,await this.captureAssignmentRequirements(ticket).catch(()=>undefined))
        let syncWarning: string | undefined
        try {
          await syncBaseAfterMerge(executionRoot, base, input.remote ?? 'origin')
        } catch (error) {
          syncWarning = error instanceof Error ? error.message : String(error)
        }
        await this.store.updateTicket(ticketId, current => ({
          ...current,
          pullRequest: {
            ...(current.pullRequest ?? { number: pr.number, url: pr.url, base, branch, createdAt: new Date().toISOString() }),
            number: pr.number,
            url: pr.url,
            base,
            branch,
            state: 'MERGED',
            mergedSourceCommit: currentHead,
            mergedRequirementVersions:mergedVersionProofs.length?mergedVersionProofs:undefined,
            mergedBaseCommit: review.baseCommit,
            ...(mergedReview?.result==='PASS'&&mergedReview.commit===currentHead ? {mergedReviewId:mergedReview.reviewId,mergedReviewAssignmentId:mergedReview.assignmentId}:{}),
            mergedBy,
            mergedAt: new Date().toISOString(),
            ...(mergeCommit ? { mergeCommit } : {}),
          },
          revision: current.revision + 1,
          updatedAt: new Date().toISOString(),
        }))
        await this.store.appendEvent(ticketId, 'git.pr-merged', `PR #${pr.number} ${pr.url}（${branch} → ${base}）${mergeCommit ? `合并提交 ${mergeCommit}` : ''}`)
        return {
          status: 'pr-merged',
          number: pr.number,
          url: pr.url,
          base,
          branch,
          repository: `${github.owner}/${github.repo}`,
          ...(mergeCommit ? { head: mergeCommit } : {}),
          ...(syncWarning ? { syncWarning: `PR 已合并，但本地 ${base} 未同步：${syncWarning}` } : {}),
        }
      }
      case 'merge': {
        if (await this.isGitHubRepo(ticket, 'origin')) {
          throw new Error('GitHub 仓库的合并必须走 PR：请依次执行 op="push"、op="pr"，检查通过后再执行 op="pr-merge"')
        }
        const status = await repoStatus(executionRoot, input.base)
        const branch = taskBranch(ticketId)
        const base = input.base ?? status.base
        const review = this.requireReviewed(ticketId, branch, status.head)
        if (review.base !== base) throw new Error(`最近一次 review 的基线是 ${review.base}，与本次合并基线 ${base} 不一致`)
        await this.requirePromotable(ticketId, status.head, '合并')
        const { sourceCommit, baseCommit } = review
        if (!sourceCommit || !baseCommit) throw new Error('缺少源和基线完整审核提交，请重新生成审核材料')
        const authorization = await this.authorizeGit(ticket, identity, `git:merge:${branch}:${base}:${sourceCommit}:${baseCommit}`,
          `合并 ${branch}@${sourceCommit.slice(0, 12)} 到 ${base}@${baseCommit.slice(0, 12)}`)
        if ('approval' in authorization) return this.approvalReply(authorization.approval, `合并 ${branch} 到 ${base}`)
        const result = await this.recordIntegrationFailure(ticketId, sessionId, () => mergeTask(executionRoot, ticketId, { base }, { sourceCommit, baseCommit }))
        await this.consumeGitMandate(authorization.mandate)
        await this.store.appendEvent(ticketId, 'git.merged', `${branch}@${sourceCommit} → ${base}@${baseCommit} · ${result.head}${result.alreadyMerged ? '（已合并）' : ''}`)
        return { ...result, status: result.alreadyMerged ? 'already-merged' : 'merged' }
      }
      default:
        throw new Error(`不支持的 Git 操作：${op}`)
    }
  }

  private async recordIntegrationFailure<T>(ticketId: string, sessionId: string, action: () => Promise<T>): Promise<T> {
    try {
      return await action()
    } catch (error) {
      if (error instanceof IntegrationFailure) {
        if (!error.cleanupConfirmed) {
          for (const lease of this.store.isolations(ticketId).filter(item => item.status === 'leased' && item.sessionId === sessionId)) {
            await this.store.updateIsolation(lease.isolationId, current => ({
              ...current, integrationHold: { branch: error.branch, sourceCommit: error.sourceCommit },
            }))
          }
        }
        await this.store.appendEvent(ticketId, 'git.integration-blocked', JSON.stringify({
          operation: error.operation, branch: error.branch, base: error.base,
          sourceCommit: error.sourceCommit, baseCommit: error.baseCommit,
          conflictPaths: error.conflictPaths, cleanupConfirmed: error.cleanupConfirmed,
        })).catch(() => undefined)
      }
      throw error
    }
  }

  private approvalReply(approval: ApprovalRecord, action: string): Record<string, unknown> {
    return {
      status: 'approval_required',
      approvalId: approval.approvalId,
      operation: approval.operation,
      message: `${action}需要人工审批。已创建审批 ${approval.approvalId}；请调用 dsh_superagent_report，state="blocked"，并提示用户审批后重试。`,
    }
  }

  private reviewEvent(ticketId: string, branch: string, head: string | undefined): { branch: string; base: string; head: string; sourceCommit?: string; baseCommit?: string } | undefined {
    if (!head) return undefined
    for (const event of [...this.store.events(ticketId)].reverse()) {
      if (event.type !== 'git.reviewed') continue
      try {
        const parsed = JSON.parse(event.message) as { branch?: string; base?: string; head?: string; sourceCommit?: string; baseCommit?: string }
        if (parsed.branch === branch && parsed.head === head && parsed.base) return { branch, base: parsed.base, head, sourceCommit: parsed.sourceCommit, baseCommit: parsed.baseCommit }
      } catch { /* ignore a malformed historical event */ }
    }
    return undefined
  }

  private requireReviewed(ticketId: string, branch: string, head: string | undefined): { branch: string; base: string; head: string; sourceCommit?: string; baseCommit?: string } {
    const review = this.reviewEvent(ticketId, branch, head)
    if (!review) throw new Error('当前提交还没有 review 记录；请先调用 dsh_superagent_git op="review"')
    return review
  }

  /** 推送/合并前必须满足：当前 Commit 验收通过，且代码审核绑定同一 Commit。 */
  private async requirePromotable(ticketId: string, head: string | undefined, action: string): Promise<void> {
    const ticket = this.mustTicket(ticketId)
    const evalRecord = ticket.latestEvalId ? this.store.eval(ticket.latestEvalId) : undefined
    await this.assertEvaluationRequirementScope(ticket,evalRecord)
    const blockers = promotionBlockers({
      ticket,
      eval: evalRecord,
      reviews: this.store.reviews(ticketId),
      head,
      action,
    })
    if (blockers.length === 0) return
    void this.store.appendEvent(ticketId, 'git.denied', `${action}被拒：${blockers.join('；')}`)
    throw new Error(blockers.join('；'))
  }

  private authorizeGit(
    ticket: TicketRecord,
    identity: SessionIdentity,
    operation: string,
    reason: string,
  ): Promise<{ mandate: MandateRecord } | { approval: ApprovalRecord }> {
    return this.approvalDesk.authorizeGit(ticket, identity, operation, reason)
  }

  private consumeGitMandate(mandate: MandateRecord): Promise<void> {
    return this.approvalDesk.consumeGitMandate(mandate)
  }

  /** GitHub 远端解析；非 GitHub 远端直接拒绝，不猜也不降级成本地合并。 */
  private async githubRemote(ticket: TicketRecord, remote: string): Promise<GitHubRemote> {
    const url = await remoteUrl(await this.versionSourceRoot(ticket), remote)
    if (!url) throw new Error(`仓库没有 ${remote} 远端；PR 环节需要 GitHub 远端`)
    const parsed = parseGitHubRemote(url)
    if (!parsed) throw new Error(`${remote} 远端不是 github.com；本期 PR 环节只支持 GitHub`)
    return parsed
  }

  private async isGitHubRepo(ticket: TicketRecord, remote: string): Promise<boolean> {
    const url = await remoteUrl(await this.versionSourceRoot(ticket), remote)
    return url ? parseGitHubRemote(url) !== undefined : false
  }

  /** 最新一条代码审核记录；PR 正文用它展示评审结论与遗留问题。 */
  private latestCodeReview(ticketId: string): ReviewRecord | undefined {
    return [...this.store.reviews(ticketId)].reverse().find(item => item.targetKind === 'code')
  }

  private readonly approvalWrites = new Set<string>()

  async decideApprovalV2(ticketId: string, approvalId: string, approve: boolean, scope: 'once' | 'session' | 'ticket', requestId: string): Promise<TicketDetailView> {
    const ticket = await this.scopedHumanDecisionTicket(ticketId)
    const approval = this.store.approval(approvalId)
    if (!approval || approval.ticketId !== ticketId || approval.projectId !== ticket.projectId) {
      throw new Error('申请与当前项目或任务不匹配')
    }
    this.verifyDecisionOwner()
    if (approval.resource && !sameWorkbenchPath(approval.resource, ticket.projectRoot)) throw new Error('申请所属项目已变化')
    if (approval.assignmentId || approval.sessionId) {
      const assignment = approval.assignmentId && this.store.assignment(approval.assignmentId)
      const session = approval.sessionId && this.store.session(approval.sessionId)
      if (!assignment || !session || assignment.ticketId !== ticketId || session.ticketId !== ticketId
        || session.assignmentId !== assignment.assignmentId || assignment.agentId !== approval.agentId
        || session.agentId !== approval.agentId || !assignment.sessionIds.includes(session.sessionId)
        || (assignment.currentSessionId && assignment.currentSessionId !== session.sessionId)
        || (ticket.activeAssignmentId && ticket.activeAssignmentId !== assignment.assignmentId)) {
        throw new Error('审批分派或会话与当前任务不匹配')
      }
    }
    if (!requestId?.trim() || requestId.length > 128) throw new Error('审批请求编号无效')
    if (this.approvalWrites.has(approvalId)) throw new Error('该审批正在提交，请刷新后核对')
    this.approvalWrites.add(approvalId)
    try {
      return await this.approvalDesk.decideApproval(approvalId, approve, scope, 'owner', requestId)
    } finally {
      this.approvalWrites.delete(approvalId)
    }
  }

  promptVersions(): PromptStateView {
    return {
      current: this.promptBook.current(),
      history: this.promptBook.history(),
      defaultChanged: this.promptBook.defaultChanged(),
    }
  }

  async savePrompts(input: SavePromptsInput): Promise<PromptStateView> {
    await this.promptBook.save(input)
    return this.promptVersions()
  }

  mandates(ticketId?: string): MandateView[] {
    return this.approvalDesk.mandates(ticketId)
  }

  grantMandate(ticketId: string, operation: string, scope: 'once' | 'session' | 'ticket', issuedBy: string): Promise<MandateView> {
    return this.approvalDesk.grantMandate(ticketId, operation, scope, issuedBy)
  }

  revokeMandate(mandateId: string): Promise<MandateView> {
    return this.approvalDesk.revokeMandate(mandateId)
  }

  async addDeliverable(ticketId: string, name: string, kind: string, path: string | undefined, sessionId: string): Promise<DeliverableView> {
    const identity = this.assertLiveAuthority(sessionId, ticketId)
    if (identity.role !== 'worker') throw new Error('只有本 Ticket 的 Worker Session 可以登记交付物')
    const existing = this.store.deliverables(ticketId).filter(item => item.name === name)
    const deliverable = {
      deliverableId: `del-${ticketId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      ticketId,
      assignmentId: identity.assignmentId,
      name,
      kind,
      path,
      version: existing.length + 1,
      createdAt: new Date().toISOString(),
    }
    await this.store.putDeliverable(deliverable)
    await this.store.appendEvent(ticketId, 'deliverable.added', `${name}（v${deliverable.version}）`)
    return deliverable
  }

  advise(ticketId: string): { ticket: TicketView; eval?: EvalView; suggestion: string } {
    const detail = this.ticket(ticketId)
    const suggestion = detail.eval?.gate === 'PASS'
      ? '最近一次 Eval 通过，可以建议人工验收 PASS。'
      : detail.eval?.gate === 'FAIL'
        ? '最近一次 Eval 失败，建议人工选择 FAIL 或重试。'
        : '缺少证据或仍有阻塞，建议人工选择 INCOMPLETE 并补充执行。'
    return { ticket: detail.ticket, eval: detail.eval, suggestion }
  }

  async artifact(ticketId: string, name: string): Promise<string> {
    const ticket = this.mustTicket(ticketId)
    const allowed = new Set(['task.md', 'context.json', 'report.json'])
    if (!allowed.has(name)) throw new Error('只支持读取 task.md / context.json / report.json')
    const path = resolve(this.artifactDir(ticket), name)
    const root = resolve(this.artifactDir(ticket))
    if (!path.startsWith(root)) throw new Error('非法产物路径')
    const text = await readFile(path, 'utf8')
    return text.slice(0, 64 * 1024)
  }

  async runCenter(projectId: string) {
    const project = await this.requireProject(projectId)
    const tickets = this.store.tickets().filter(ticket => ticket.projectId === projectId)
    return { ...buildRunCenter(project, {
      tickets,
      evals: tickets.flatMap(ticket => this.store.evals(ticket.ticketId)),
      reviews: tickets.flatMap(ticket => this.store.reviews(ticket.ticketId)),
      assignments: tickets.flatMap(ticket => this.store.assignments(ticket.ticketId)),
      sessions: tickets.flatMap(ticket => this.store.sessions(ticket.ticketId)),
      isolations: tickets.flatMap(ticket => this.store.isolations(ticket.ticketId)),
      reports: tickets.flatMap(ticket => this.store.settledReports(ticket.ticketId)),
      events: tickets.flatMap(ticket => this.store.events(ticket.ticketId)),
    }), globalSlots: this.globalWorkerSlots() }
  }

  /** Read-only migration rehearsal; no target-domain write or persistent migration cursor is created. */
  async migrationCheck(projectId: string): Promise<MigrationCheckView> {
    await this.requireProject(projectId)
    const tickets = this.store.tickets().filter(ticket => ticket.projectId === projectId)
    const entities = migrationEntitiesForProject({
      tickets,
      assignments: tickets.flatMap(ticket => this.store.assignments(ticket.ticketId)),
      sessions: tickets.flatMap(ticket => this.store.sessions(ticket.ticketId)),
      isolations: tickets.flatMap(ticket => this.store.isolations(ticket.ticketId)),
      reports: tickets.flatMap(ticket => this.store.settledReports(ticket.ticketId)),
      events: tickets.flatMap(ticket => this.store.events(ticket.ticketId)),
    })
    const capturedAt = new Date().toISOString()
    const source = captureMigrationSnapshot({ schemaVersion: 1, entities, capturedAt })
    const target = captureMigrationSnapshot({ schemaVersion: 2, entities, capturedAt })
    const rows = (snapshot: typeof source) => Object.entries(snapshot.entities).flatMap(([kind, values]) => values.map(value => ({ kind, ...value })))
    return buildMigrationCheck({ source, target, shadowSource: rows(source), shadowTarget: rows(target) })
  }

  events(ticketId: string): EventView[] {
    return this.store.events(ticketId).map(item => ({ ...item }))
  }

  /**
   * Delivers one message to a session. Success marks the notification delivered;
   * failure keeps the record and enqueues a durable retry instead of dropping it.
   */
  private async deliver(
    ticketId: string,
    sessionId: string,
    text: string,
    meta: { ticketId: string; assignmentId?: string; form: 'notice' | 'assignment' | 'relay'; id: string },
  ): Promise<boolean> {
    const now = new Date().toISOString()
    await this.store.putMessage({ messageId: meta.id, ticketId, assignmentId: meta.assignmentId, form: meta.form, summary: text.slice(0, 500), createdAt: now })
    const notificationId = `ntf-${meta.id}`
    await this.store.putNotification({ notificationId, ticketId, kind: meta.form, message: text.slice(0, 1000), createdAt: now })
    try {
      await this.runtime.prompt(sessionId, text, meta)
      await this.store.updateNotification(notificationId, current => ({ ...current, deliveredAt: new Date().toISOString() }))
      return true
    } catch (error) {
      await this.effects.enqueue('deliver', `${sessionId}:${meta.id}`, { sessionId, text, meta, notificationId })
      await this.store.appendEvent(ticketId, 'message.deferred', `投递失败，已进入重试队列：${error instanceof Error ? error.message : String(error)}`)
      return false
    }
  }

  /**
   * 把一次执行汇报连同判定事实一起转给主控：只发 Ticket 标识 + Report 摘要时，
   * 主控看不到 Eval 结论、门禁原因和「需要人做什么」，容易把「已汇报」当成「已通过」。
   * 正文带状态版本，便于主控区分这条汇报对应的状态，而不是拿旧汇报描述当前。
   */
  private async relay(ticket: TicketRecord, report: ReportRecord, evalRecord: EvalRecord, assignment: AssignmentRecord): Promise<void> {
    const before = this.store.ticket(ticket.ticketId)
    if (!before || (before.creationReceipt && !before.creationReceipt.complete)) return
    if (
      report.ticketId !== before.ticketId
      || evalRecord.ticketId !== before.ticketId
      || assignment.ticketId !== before.ticketId
      || report.assignmentId !== assignment.assignmentId
      || evalRecord.assignmentId !== assignment.assignmentId
      || (evalRecord.stage && assignment.stage && evalRecord.stage !== assignment.stage)
    ) return
    const project = await this.requireProject(before.projectId).catch(() => undefined)
    const current = this.store.ticket(ticket.ticketId)
    if (
      !project
      || !current
      || (current.creationReceipt && !current.creationReceipt.complete)
      || !this.ticketInProjectScope(current, project)
      || !this.ticketInProjectScope(ticket, project)
    ) return
    const sessionId = Runtime.orchestratorSessionId(project.id, project.projectRoot)
    const identity = this.policy.identity(sessionId)
    if (!identity || (identity.projectIds && !identity.projectIds.includes(project.id))) return
    const reportStage = assignment.stage ?? evalRecord.stage
    const view = this.view(current)
    const action = view.nextAction ?? NO_NEXT_ACTION
    const nextStep = action.kind === 'none' || action.kind === 'wait' ? '暂不需要人工动作' : action.label
    const lines = [
      `[Ticket ${view.ticketId}] ${stageLabel(reportStage)}阶段执行汇报`,
      `汇报阶段：${stageLabel(reportStage)}（${reportStage}）`,
      `Assignment：${assignment.assignmentId}（${PLAN_ROLE_LABEL[assignment.role ?? 'execute']} · 第 ${assignment.attempt} 次）`,
      `Eval：${evalRecord.gate} · ${evalRecord.summary}`,
      `汇报摘要：${report.summary}`,
      report.deliverables.length > 0 ? `产物：${report.deliverables.join('、')}` : undefined,
      report.unresolved.length > 0 ? `未解决：${report.unresolved.join('；')}` : undefined,
      '--- 当前任务状态（以最新持久化状态为准） ---',
      `当前阶段：${stageLabel(view.stage)}（${view.stage}）`,
      `任务状态：${view.status} · revision ${view.revision}`,
      view.blockedReason ? `阻塞原因：${view.blockedReason}` : undefined,
      `需要你处理：${nextStep}`,
      `状态版本：revision ${view.revision} · ${view.updatedAt}`,
    ].filter((line): line is string => Boolean(line))
    await this.deliver(view.ticketId, sessionId, lines.join('\n'), {
      ticketId: view.ticketId,
      assignmentId: assignment.assignmentId,
      form: 'relay',
      id: `sa:report:${view.ticketId}:${Date.now().toString(36)}`,
    })
  }

  private async recover(): Promise<void> {
    const now = new Date()
    const nowIso = now.toISOString()
    // Timeout is terminal and must win over generic restart recovery.
    await this.expireAssignments(now, false)
    // 不能把 Session 的 STARTING/RUNNING/INTERRUPTED 台账当成 Agent 已停止：
    // 先向 Runtime 核验旧执行，未知一律 quarantine，之后才允许收口 Assignment。
    await verifyStaleExecutions(this.store, this.stops)
    // Slots are held by assignments, not tickets: reconcile them before touching
    // ticket status, otherwise a ticket that is already BLOCKED keeps its worker.
    const interruptedAssignments = await endStaleAssignments(this.store, nowIso)
    for (const ticket of this.store.tickets()) {
      if (ACTIVE_STATUSES.includes(ticket.status)) {
        let reason = '执行中断（宿主重启）'
        if (interruptedAssignments.length > 0) {
          reason = `执行中断（宿主重启，Assignment ${interruptedAssignments[0]}）`
        }
        await this.store.updateTicket(ticket.ticketId, current => ({ ...current, status: 'BLOCKED', blockedReason: reason, revision: current.revision + 1, updatedAt: nowIso })).catch(() => undefined)
        await this.store.appendEvent(ticket.ticketId, 'ticket.interrupted', reason)
      }
      for (const approval of this.store.approvals(ticket.ticketId)) {
        if (approval.status === 'pending') await this.store.updateApproval(approval.approvalId, current => ({ ...current, status: 'expired' })).catch(() => undefined)
      }
      for (const mandate of this.store.mandates(ticket.ticketId)) {
        if (!mandate.revokedAt) await this.store.updateMandate(mandate.mandateId, current => ({ ...current, revokedAt: nowIso })).catch(() => undefined)
      }
    }
  }

  /** Ends overdue assignments before the scheduler computes free slots. Serialized for idempotency. */
  private expireAssignments(now = new Date(), drain = true): Promise<void> {
    const run = this.expiringAssignments.then(() => this.expireAssignmentsNow(now, drain))
    this.expiringAssignments = run.catch(() => undefined)
    return run
  }

  private async expireAssignmentsNow(now: Date, drain: boolean): Promise<void> {
    const nowIso = now.toISOString()
    // 任一台账状态没写成功就不补队列：否则 activeWorkers 已因 Assignment ENDED 下降，
    // 而 Ticket 仍是 IN_PROGRESS / plan 仍 RUNNING，会给同项目排队项派发并发 Worker。
    let cleanupFailed = false
    const stopTasks: Promise<unknown>[] = []
    const recordFailure = async (ticketId: string, type: string, error: unknown): Promise<void> => {
      const message = error instanceof Error ? error.message : String(error)
      await this.store.appendEvent(ticketId, type, message).catch(() => undefined)
    }
    for (const ticket of this.store.tickets()) {
      for (const assignment of this.store.assignments(ticket.ticketId)) {
        if (assignment.status !== 'DISPATCHING' && assignment.status !== 'RUNNING') continue
        const deadline = Date.parse(assignment.deadlineAt ?? '')
        if (!Number.isFinite(deadline) || deadline > now.getTime()) continue

        let timedOut = false
        await this.store.updateAssignment(assignment.assignmentId, current => {
          const currentDeadline = Date.parse(current.deadlineAt ?? '')
          if ((current.status !== 'DISPATCHING' && current.status !== 'RUNNING')
            || !Number.isFinite(currentDeadline) || currentDeadline > now.getTime()) return current
          timedOut = true
          return { ...current, status: 'ENDED', endReason: 'TIMEOUT', endedAt: nowIso }
        })
        if (!timedOut) continue

        if (assignment.currentSessionId) {
          try {
            await this.store.updateSession(assignment.currentSessionId, current => (
              current.status === 'STARTING' || current.status === 'RUNNING'
                ? { ...current, status: 'TIMED_OUT', endedAt: nowIso }
                : current
            ))
          } catch (error) {
            cleanupFailed = true
            await recordFailure(ticket.ticketId, 'ticket.timeout-cleanup-failed', error)
          }
        }
        // 隔离不在超时路径直接释放：先进入 stop-pending，确认停止后由 StopCoordinator 释放。

        try {
          await this.store.updateTicket(ticket.ticketId, current => {
            if (current.activeAssignmentId !== assignment.assignmentId || !ACTIVE_STATUSES.includes(current.status)) return current
            return {
              ...current,
              status: 'BLOCKED',
              blockedReason: '执行超时，已结束当前 Assignment；请检查现场后重试或拆分任务',
              activeStepId: undefined,
              plan: current.plan.map(item => item.status === 'RUNNING' ? { ...item, status: 'FAILED' as const } : item),
              stages: current.stages.map(item => item.status === 'RUNNING' ? { ...item, status: 'FAILED' as const } : item),
              revision: current.revision + 1,
              updatedAt: nowIso,
            }
          })
        } catch (error) {
          cleanupFailed = true
          await recordFailure(ticket.ticketId, 'ticket.timeout-cleanup-failed', error)
        }

        // 时长按该 Assignment 实际 deadlineAt/startedAt 推算，不用「当前策略」（策略可能已被改）。
        const startedAt = Date.parse(assignment.startedAt ?? assignment.createdAt ?? '')
        const elapsedMinutes = Number.isFinite(startedAt)
          ? Math.max(1, Math.round((deadline - startedAt) / 60_000))
          : this.projectPolicy(ticket.projectId).timeoutMinutes
        await this.store.appendEvent(ticket.ticketId, 'assignment.timed-out', `Assignment ${assignment.assignmentId} 超过 ${elapsedMinutes} 分钟执行上限`)

        if (assignment.currentSessionId) {
          // 同步发出停止请求；未确认由 StopCoordinator 异步转入 quarantine，不阻塞超时收口。
          stopTasks.push(this.stops.stop({
            sessionId: assignment.currentSessionId,
            assignmentId: assignment.assignmentId,
            ticketId: ticket.ticketId,
            reason: 'Assignment 超时',
            requestedBy: 'timeout',
          }))
        }
      }
    }
    // 槽位与隔离只有在停止落定后才真正释放；先等待旧执行落定，再补队列。
    if (cleanupFailed) this.suppressWorkerDrain = true
    if (stopTasks.length > 0) await Promise.all(stopTasks)
    if (drain && !cleanupFailed) await this.drainWorkerQueue()
    if (cleanupFailed) this.suppressWorkerDrain = false
  }
  private activeWorkers(): number {
    const tickets = this.store.tickets()
    return countActiveWorkers(tickets, tickets.flatMap(ticket => this.store.assignments(ticket.ticketId)))
  }

  private globalWorkerSlots(): GlobalWorkerSlots {
    const tickets = this.store.tickets()
    const assignments = tickets.flatMap(ticket => this.store.assignments(ticket.ticketId))
    const blockers = collectSlotBlockers(tickets, assignments, {
      sessions: this.store.allSessions(), isolations: this.store.isolations(),
      pendingSessions: this.stops.pendingSessions(), hostEpoch: this.runtime.hostEpoch,
    })
    return { occupied: blockers.length, active: countActiveWorkers(tickets, assignments), limit: this.config.maxConcurrentWorkers, blockers }
  }

  private occupiedWorkers(): number { return this.globalWorkerSlots().occupied }

  /** Owner-only recovery: recheck the exact historical execution, never release by assertion. */
  async retryStop(input: RetryStopInput, assertInvocationOwner: () => void): Promise<RetryStopResult> {
    // The guard must be captured from the currently rebound Remote invocation.
    // The service's construction-time context does not carry the Typert peer.
    assertInvocationOwner()
    const ticket = this.store.ticket(input.ticketId)
    const assignment = this.store.assignment(input.assignmentId)
    const session = this.store.session(input.sessionId)
    if (!ticket || ticket.projectId !== input.projectId || assignment?.ticketId !== ticket.ticketId
      || session?.ticketId !== ticket.ticketId || session.assignmentId !== assignment.assignmentId) {
      throw new Error('停止核验目标与项目、执行单或会话不匹配')
    }
    const blocker = this.globalWorkerSlots().blockers.find(row => row.sessionId === session.sessionId && row.assignmentId === assignment.assignmentId)
    const cleanup = session.stop?.state === 'stop-confirmed' && session.stop.observation?.state === 'stopped'
      && !!session.hostEpoch && session.stop.observation.epoch === session.hostEpoch
      && this.store.isolations().some(lease => lease.sessionId === session.sessionId && lease.status === 'leased'
        && lease.stop?.state === 'stop-confirmed' && lease.stop.confirmedAt === session.stop?.confirmedAt
        && lease.stop.observation?.epoch === session.hostEpoch)
    if ((!blocker?.canRetryStop && !cleanup) || ['STARTING','RUNNING'].includes(session.status)
      || (assignment.currentSessionId === session.sessionId && ['RUNNING','DISPATCHING'].includes(assignment.status))) {
      throw new Error('当前执行没有可安全重试的历史停止记录')
    }
    // No asynchronous gap before rechecking principal and revoking old write authority.
    assertInvocationOwner()
    this.deps.policy.unregister(session.sessionId)
    const result = await this.stops.stop({ ...input, reason: '人工重试停止核验', requestedBy: 'manual', retry: true, requireConfirmation: true })
    const remaining=this.globalWorkerSlots().blockers.find(row => row.sessionId === session.sessionId)
    return { state: result.state, slotReleased: result.state === 'confirmed' && !remaining,
      ...(remaining ? { blockingCode: remaining.blockingCode } : {}),
      cleanupPending: this.store.isolations().some(lease => lease.sessionId === session.sessionId && lease.status === 'leased' && lease.stop?.state === 'stop-confirmed'),
    }
  }

  private async confirmRegisteredRequirements(projectId: string, deliverables: DeliverableRecord[]): Promise<ReadonlyMap<string, string>> {
    const lookup = this.workbench.registeredRequirement
    if (!lookup) return new Map()
    const ids = [...new Set(deliverables.flatMap(item => item.assetKind === 'requirement' && item.assetId ? [item.assetId] : []))]
    const checked = new Map<string, string>()
    for (const id of ids) {
      const version = await lookup.call(this.workbench, projectId, id)
      if (version) checked.set(id, version)
    }
    return checked
  }

  private async runsFor(ticket: TicketRecord, submittedLinks: readonly { kind: string; id: string }[] = []) {
    const runIds = [...new Set([...ticket.links, ...submittedLinks].filter(link => link.kind === 'run').map(link => link.id))]
    if (!this.workbench.available() || runIds.length === 0) return []
    const runs = await Promise.all(runIds.map(id => this.workbench.run(id)))
    return runs.filter((run): run is NonNullable<typeof run> => Boolean(run))
  }

  /**
   * 本次汇报已通过 Eval 时，把同阶段仍停在 PENDING 的执行步骤归到这次汇报上。
   * 只归 PENDING：RUNNING/FAILED/SKIPPED/CANCELLED 保持原状，审核步骤不参与归集，
   * 这样「一次 Assignment 覆盖整阶段」不会让验收被永远不会派发的步骤卡住。
   */
  private attributableStageSteps(plan: PlanStep[], stage: StageName, stepId?: string): PlanStep[] {
    const nextDeep = plan.findIndex(item => item.stage === stage
      && isDeepDevelopmentStep(item) && item.status !== 'PASSED')
    return plan.filter((item, index) => item.stage === stage
      && (nextDeep < 0 || index < nextDeep)
      && item.id !== stepId
      && item.role !== 'review'
      && (item.status ?? 'PENDING') === 'PENDING')
  }

  private reviewRetries(ticket: TicketRecord, target: ReviewTarget): number {
    return reviewRetries(this.store.reviews(ticket.ticketId), ticket, target)
  }

  private repeatedFindings(ticket: TicketRecord, target: ReviewTarget): boolean {
    return repeatedFindings(this.store.reviews(ticket.ticketId), ticket, target)
  }

  private async resolveTestAssetReview(ticket: TicketRecord, step?: PlanStep) {
    if (step && ticket.directoryCodeReview?.stepId === step.id) {
      const revision = await this.verifyDirectoryCodeReview(ticket, step).catch(() => undefined)
      return { requiresCommit: false, revision }
    }
    const scope = testAssetReviewScope(ticket, step)
    if (!scope || !step) return undefined
    const manifest = await testAssetReviewManifest(this.store, ticket, step.id, scope, this.deps.workControl).catch(() => undefined)
    return { requiresCommit: scope.requiresCommit, revision: manifest?.artifactRevision }
  }

  private reviewFindingsBrief(ticket: TicketRecord): string {
    return reviewFindingsBrief(this.store.reviews(ticket.ticketId), ticket)
  }

  private instruction(ticket: TicketRecord): string {
    const step = currentStep(ticket)
    return step?.instruction || ticket.goal
  }

  private async workerPrompt(ticket: TicketRecord, assignmentId: string, agentName: string, mode: string | undefined, permission: string, executionRoot: string): Promise<WorkerPromptResult & Pick<SessionRecord, 'integrationDirectory'>> {
    const stagePlan = stageSteps(ticket)
      .map(item => `- [${item.status ?? 'PENDING'}] ${item.title}（${item.role ?? 'execute'}，${item.agentId}）`)
      .join('\n') || '- 无'
    const reviewBrief = this.reviewFindingsBrief(ticket)
    const target = activeReviewTarget(ticket)
    const step = currentStep(ticket)
    const testAssets = testAssetReviewScope(ticket, step)
    const originalInstruction = this.instruction(ticket)
    const directoryReview = step?.role === 'review' && ticket.directoryCodeReview?.stepId === step.id ? ticket.directoryCodeReview : undefined
    const testingPurpose = testingStepPurpose(ticket, step?.id)
    const integrationDirectory = step?.role === 'review' && target === 'integration'
      ? await this.integrationDirectory(ticket, executionRoot) : undefined
    const instruction = integrationDirectory
      ? '只读汇总审核当前目录源码及全部验收证据。提交时使用 Host 给出的 artifactRevision，不传 commit。'
      : directoryReview
      ? '独立审核 Host 固定的目录交付快照，不调用 Git，不修改原项目。'
      : testingPurpose === 'prepare'
        ? originalInstruction + '\n当前仅为测试准备步骤；本步提交实际产物与方案证据，不启动或申报正式 run，不代表测试通过。后续归档必须有正式运行记录。'
        : testAssets?.requiresCommit === false && originalInstruction === REVIEW_INSTRUCTION.code
          ? '独立审核本阶段已保存的测试脚本和数据，按测试资产修订提交审核。'
          : originalInstruction
    const review = step?.role === 'review'
      ? composeReviewerDispatch(target, ticket.ticketId, instruction, testAssets, Boolean(directoryReview || integrationDirectory))
      : undefined
    const repairBlock = reviewBrief
      ? ['', '【上一轮审核未通过，必须修复】', reviewBrief, '修复后重新提交证据；如果本阶段还有审核步骤，会由审核 Agent 复审。'].join('\n')
      : ''
    const imported = (ticket.importedStages ?? []).length > 0
      ? (ticket.importedStages ?? []).map(item => `- ${stageLabel(item.stage)}：${item.source.kind} ${item.source.id}（${item.source.title}）${item.summary ? `｜${item.summary}` : ''}`).join('\n')
      : '- 无（从当前任务开始）'
    const requirementVersions = new Map<string, string>()
    for (const row of this.store.deliverables(ticket.ticketId)) {
      if (row.assetKind === 'requirement' && row.assetId && row.assetVersionId) requirementVersions.set(row.assetId, row.assetVersionId)
    }
    const assignmentScope=this.store.assignment(assignmentId)?.requirementScope
    const requirementBlock = assignmentScope
      ? ['本次分派固定的 Host 生效需求版本（读取精确版本，不自动替换为最新草稿）',
        ...assignmentScope.bindings.map(binding=>`- ${binding.requirementId} · requirementVersionId=${binding.versionId} · contentHash=${binding.contentHash} · AC=${binding.acIds.join(',')}`),
        ...assignmentScope.unboundRequirementIds.map(id=>`- ${id} · 历史版本未绑定；不得声称已核验版本`),
        '如生效版本变化，停止推进并报告，不得把旧执行证据当作新版本交付。',
      ].join('\n')
      : requirementVersions.size
      ? ['需求库版本（按当前项目读取精确版本，勿以隔离 YAML 替代）：',
        ...Array.from(requirementVersions, ([id, version]) => `- ${id} ｜ requirementVersionId=${version}`),
        ...(step?.role === 'review' && target === 'requirement'
          ? ['用 dsh_dev_requirement_version_get 读取内容；提交审核时 artifactId 填需求 ID，artifactRevision 填确切的 requirementVersionId。']
          : []),
      ].join('\n')
      : ''
    const prior = [formatPriorBlock(this.store.settledReports(ticket.ticketId), ticket.acceptance), requirementBlock].filter(Boolean).join('\n\n')
    const origin = ticket.origin
      ? `来源：${ticket.origin.kind} ${ticket.origin.id}｜${ticket.origin.title}\n来源摘要：${ticket.origin.summary ?? '无'}`
      : '来源：用户对话'
    const teamRules = this.promptBook.teamRulesSnapshot()
    const composed = buildWorkerPromptWithTrace({
      ticket,
      agentName,
      permission,
      executionRoot,
      instruction: (ticket.stage === 'requirements' && step?.role !== 'review' ? instruction + '\n需求编写仅用 dsh_dev_create_requirement_draft 在当前 projectId 登记完整 Draft（expectedRevision/idempotencyKey；新建 expectedRevision=0，不传 releaseId），回报 requirementId、requirementVersionId 与内容证据。不得写 requirements.yaml、批准、启用或自动加入版本计划。' : instruction) + (this.config.strictNativeToolScope ? '\n当前宿主启用了严格工具范围。仅允许当前租约内显式普通文件的绝对路径读取；开发/设计写租约允许限定文件写入。使用项目级工作台工具、已登记 Skill 和当前任务报告。不能使用通用 shell、递归扫描、任意代码运行、Git 命令、跨项目或工作区覆盖；缺少能力或环境门禁时立即报告 blocked，不要反复探测或绕过。' : ''),
      stagePlan,
      origin,
      imported,
      prior,
      reviewBlock: [review?.text, integrationDirectory && ('Host 目录摘要 artifactRevision=' + integrationDirectory.digest), directoryReview && ('Host 快照 artifactRevision=' + directoryReview.revision + '\n审核文件：\n' + directoryReview.files.join('\n'))].filter(Boolean).join('\n\n'),
      testAssetReview: directoryReview ? { requiresCommit: false } : testAssets,
      reviewFragments: review?.fragments,
      deepEngineeringReview: isDeepEngineeringDispatch(ticket, currentStep(ticket)),
      repairBlock,
      mode,
      teamRules: teamRules.text,
      teamRulesRevision: teamRules.revision,
    })
    return { ...composed, integrationDirectory }
  }
  private async writeArtifacts(ticket: TicketRecord, assignmentId: string, prompt: string): Promise<void> {
    const dir = this.artifactDir(ticket)
    await mkdir(join(dir, assignmentId), { recursive: true })
    await writeFile(join(dir, 'task.md'), `# ${ticket.title}\n\n## 目标\n\n${ticket.goal}\n\n## 验收标准\n\n${ticket.acceptance.map(item => `- [ ] ${item.acId} ${item.text}`).join('\n')}\n`, 'utf8')
    await writeFile(join(dir, 'context.json'), JSON.stringify({ ticket: this.view(ticket), assignmentId, requirementScope:this.store.assignment(assignmentId)?.requirementScope }, null, 2), 'utf8')
    await writeFile(join(dir, assignmentId, 'prompt.md'), prompt, 'utf8')
  }

  private artifactDir(ticket: TicketRecord): string {
    return join(ticket.projectRoot, this.config.artifactsSubdir, ticket.ticketId)
  }

  private async requireProject(projectId: string): Promise<WorkbenchProject> {
    if (!projectId) throw new Error('必须显式选择项目')
    if (!this.workbench.available()) throw new Error('工作台插件不可用，无法解析项目')
    const project = await this.workbench.project(projectId)
    if (!project) throw new Error(`项目 ${projectId} 不存在或未登记`)
    return project
  }

  private mustTicket(ticketId: string): TicketRecord {
    const ticket = this.store.ticket(ticketId)
    if (!ticket) throw new Error(`Ticket ${ticketId} 不存在`)
    if (ticket.creationReceipt && !ticket.creationReceipt.complete) throw new Error('Ticket creation receipt pending')
    return ticket
  }

  private nextTicketId(): string {
    const day = new Date().toISOString().slice(0, 10).replace(/-/g, '')
    const prefix = `SA-${day}-`
    const max = this.store.tickets()
      .filter(ticket => ticket.ticketId.startsWith(prefix))
      .map(ticket => Number.parseInt(ticket.ticketId.slice(prefix.length), 10))
      .filter(value => Number.isFinite(value))
      .reduce((left, right) => Math.max(left, right), 0)
    return `${prefix}${String(max + 1).padStart(3, '0')}`
  }

  private view(ticket: TicketRecord): TicketView {
    return ticketView(this.store, ticket, this.latestGate(ticket), this.projectPolicy(ticket.projectId))
  }

  private detail(ticket: TicketRecord): TicketDetailView {
    const detail = ticketDetail(this.store, ticket, this.view(ticket))
    if (!['REVIEW', 'BLOCKED'].includes(ticket.status)) return detail
    try {
      this.assertReportSettled(ticket.ticketId)
      return {
        ...detail,
        decisionContext: buildTicketDecisionContext(ticket, this.projectPolicy(ticket.projectId), this.store),
      }
    } catch {
      return detail
    }
  }
}

