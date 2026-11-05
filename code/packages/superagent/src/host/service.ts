import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type {
  AcceptanceItem, AgentView, ApprovalView, AssetDetailView, AssignmentView, AttachContextInput, Autonomy, BoardTicketView, BoardView,
  CreateTicketInput, DeliverableView, EvalGate, EvalView, EventView, ImportedStage, MandateView, NextAction, OriginKind, PlanRole, PlanStep,
  ProjectOption, ProjectPolicy, ProjectWorkflow, ReportArtifactInput, ReportInput, ReportView, ReviewInput, ReviewView, SessionView,
  StageName, StageState, SuperagentWorkspaceView,
  TaskContextView, TaskOrigin, TaskWorkflow, TicketDetailView, TicketLink, TicketStatus, TicketView, WorkbenchContextItem,
} from '../shared/api.ts'
import type { SuperagentConfig } from './config.ts'
import { AGENT_SEEDS, pickAgent, pickAgentForStep, reviewTargetFor, STAGE_AGENT } from './agents.ts'
import { evaluate, type ReviewTarget } from './eval.ts'
import { commitTask, diffTask, ensureTaskBranch, fetchRepo, headCommit, logRepo, mergeTask, pullTask, pushTask, rebaseTask, repoStatus, reviewTask, taskBranch, type GitInput } from './git.ts'
import { autoAction, decideNext, findingsFingerprint, type DecisionKind } from './autonomy.ts'
import { promotionBlockers } from './promotion.ts'
import { boardStats, stageProgress } from './board.ts'
import { contextOf, importedStagesFor, mergeImportedStages, nextActionFor, originSummary, shortHash, stageAfterImported, stageLabel, STAGE_LABELS, STAGE_ROLES } from './context.ts'
import { buildTaskWorkflow } from './workflow.ts'
import { PolicyEngine, type SessionIdentity } from './policy.ts'
import { Runtime } from './runtime.ts'
import type {
  ApprovalRecord, AssignmentRecord, DeliverableRecord, EvalRecord, MandateRecord, ReportRecord, ReviewRecord,
  SessionRecord, TicketRecord,
} from './schema.ts'
import type { Store } from './store.ts'
import type { ChangeBus } from './events.ts'
import type { WorkbenchAsset, WorkbenchPort } from './workbench.ts'

const FULL_STAGES: StageName[] = ['analysis', 'requirements', 'design', 'development', 'testing', 'delivery']
const DEFAULT_STAGES: StageName[] = FULL_STAGES
const ACTIVE_STATUSES: TicketStatus[] = ['ASSIGNED', 'IN_PROGRESS']
const MAX_EVIDENCE_NOTE = 400

export function stagesFor(kind: string): StageName[] {
  if (kind === 'analysis' || kind === 'change') return ['analysis']
  if (kind === 'bug' || kind === 'defect') return ['analysis', 'development', 'testing', 'delivery']
  if (kind === 'research') return ['analysis']
  if (kind === 'document') return ['analysis', 'requirements', 'delivery']
  if (kind === 'refactor') return ['design', 'development', 'testing', 'delivery']
  if (kind === 'config') return ['analysis', 'development', 'testing', 'delivery']
  // 工作入口声明的轻量类型：只走这类工作真正需要的阶段，不套全流程。
  if (kind === 'test-design' || kind === 'test-run') return ['analysis', 'testing']
  if (kind === 'automation') return ['analysis', 'development', 'testing']
  return FULL_STAGES
}

export const DEFAULT_PROJECT_POLICY: Omit<ProjectPolicy, 'autonomy' | 'maxAttempts'> = {
  autoRequirementReview: true,
  autoCodeReview: true,
  autoTesting: true,
  autoRetry: true,
  autoCommit: true,
  autoPush: false,
  autoMerge: false,
  requireRequirementConfirmation: true,
  requireFinalAcceptance: true,
  maxReviewRetries: 2,
  maxTestRetries: 2,
  timeoutMinutes: 120,
}

const REVIEW_INSTRUCTION: Record<'requirement' | 'code', string> = {
  requirement: '独立审核本阶段交付的需求：检查目标、范围、验收标准是否可执行、是否存在歧义或与既有需求冲突。用 dsh_superagent_review 提交结论（targetKind="requirement"，artifactId 填本次交付的需求 ID）；发现问题时给出 severity/category/problem 与修复建议。',
  code: '独立审核本阶段代码：先用 dsh_superagent_git op="status" 与 op="diff" 读取仓库和改动，按功能、架构、质量、安全、测试质量逐项检查。用 dsh_superagent_review 提交结论（targetKind="code"，commit 填当前 HEAD）。存在 BLOCKER/CRITICAL/MAJOR 问题时必须判 NEEDS_FIX，不得判 PASS。',
}

/** 默认计划：每个阶段一个执行步骤（测试/交付用对应角色），需求与开发阶段追加独立审核步骤。 */
export function defaultPlan(stages: StageName[], policy: ProjectPolicy): PlanStep[] {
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
    if (stage === 'requirements' && policy.autoRequirementReview) {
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
    if (stage === 'development' && policy.autoCodeReview) {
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
  }
  return plan
}

export interface ServiceDeps {
  store: Store
  config: SuperagentConfig
  runtime: Runtime
  workbench: WorkbenchPort
  policy: PolicyEngine
}

export class SuperagentService {
  constructor(private readonly deps: ServiceDeps) {}

  private get store(): Store { return this.deps.store }
  private get config(): SuperagentConfig { return this.deps.config }
  private get runtime(): Runtime { return this.deps.runtime }
  private get workbench(): WorkbenchPort { return this.deps.workbench }
  private get policy(): PolicyEngine { return this.deps.policy }

  private readonly idleTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly metricPending = new Map<string, { messages: number; toolCalls: number; timer: ReturnType<typeof setTimeout> }>()
  private changeBus?: ChangeBus

  setChangeBus(bus: ChangeBus): void { this.changeBus = bus }

  /** Called by the store after every durable write; forwards a coalesced UI hint. */
  noteChange(ticketId?: string): void {
    if (!ticketId) return
    const ticket = this.store.ticket(ticketId)
    if (!ticket) return
    this.changeBus?.push({ projectId: ticket.projectId, ticketId, kind: 'ledger', at: new Date().toISOString() })
  }

  noteAgentStatus(sessionId: string, status: string): void {
    const identity = this.policy.identity(sessionId)
    if (!identity || identity.role !== 'worker') return
    const timer = this.idleTimers.get(sessionId)
    if (status !== 'idle') {
      if (timer) { clearTimeout(timer); this.idleTimers.delete(sessionId) }
      return
    }
    if (timer) return
    this.idleTimers.set(sessionId, setTimeout(() => {
      this.idleTimers.delete(sessionId)
      void this.finishWithoutReport(sessionId)
    }, 8000))
  }

  private async finishWithoutReport(sessionId: string): Promise<void> {
    const identity = this.policy.identity(sessionId)
    if (!identity?.ticketId) return
    const ticket = this.store.ticket(identity.ticketId)
    if (!ticket || ticket.status !== 'IN_PROGRESS') return
    const assignment = ticket.activeAssignmentId ? this.store.assignment(ticket.activeAssignmentId) : undefined
    if (!assignment || assignment.status !== 'RUNNING' || assignment.currentSessionId !== sessionId) return
    if (this.store.reports(ticket.ticketId).some(item => item.sessionId === sessionId)) return
    await this.report({
      ticketId: ticket.ticketId,
      state: 'blocked',
      summary: 'Worker 本轮已结束，但没有调用 dsh_superagent_report；Ticket 保持未完成。',
      evidence: [],
      deliverables: [],
      unresolved: ['缺少结构化汇报与验收证据'],
      humanAction: '请重试并确保 Worker 调用 dsh_superagent_report 汇报结果。',
      requestId: `missing-${sessionId}-${Date.now().toString(36)}`,
    }, sessionId)
    await this.store.appendEvent(ticket.ticketId, 'worker.missing-report', `Session ${sessionId} 结束但未汇报`)
  }

  /** Accumulates native session events into per-session metrics; flushed at most twice a second. */
  noteSessionEvent(sessionId: string, event: { type?: string } | undefined): void {
    const identity = this.policy.identity(sessionId)
    if (!identity || identity.role !== 'worker') return
    const type = typeof event?.type === 'string' ? event.type : ''
    if (!type) return
    let pending = this.metricPending.get(sessionId)
    if (!pending) {
      pending = {
        messages: 0,
        toolCalls: 0,
        timer: setTimeout(() => { void this.flushSessionMetrics(sessionId) }, 500),
      }
      pending.timer.unref?.()
      this.metricPending.set(sessionId, pending)
    }
    if (type === 'tool/call') pending.toolCalls += 1
    else if (/message/.test(type)) pending.messages += 1
  }

  private async flushSessionMetrics(sessionId: string): Promise<void> {
    const pending = this.metricPending.get(sessionId)
    if (!pending) return
    this.metricPending.delete(sessionId)
    const session = this.store.session(sessionId)
    if (!session) return
    await this.store.updateSession(sessionId, current => ({
      ...current,
      metrics: {
        messages: (current.metrics?.messages ?? 0) + pending.messages,
        toolCalls: (current.metrics?.toolCalls ?? 0) + pending.toolCalls,
        lastActivityAt: new Date().toISOString(),
      },
    })).catch(() => undefined)
  }

  async initialize(): Promise<void> {
    for (const agent of AGENT_SEEDS) {
      if (!this.store.agent(agent.agentId)) await this.store.putAgent(agent)
    }
    await this.recover()
    await this.reconcileWorkspaces()
  }

  /** Historical Worker sessions created before the host passed a workspace id need a one-time repair. */
  private async reconcileWorkspaces(): Promise<void> {
    for (const session of this.store.allSessions()) {
      const ticket = this.store.ticket(session.ticketId)
      if (!ticket) continue
      await this.runtime.attachExisting(ticket.projectRoot, session.sessionId).catch(() => false)
    }
  }

  async workspace(): Promise<SuperagentWorkspaceView> {
    const projects = await this.workbench.projects()
    const active = this.store.tickets().find(ticket => ACTIVE_STATUSES.includes(ticket.status) || ticket.status === 'REVIEW')
    return {
      workbenchAvailable: this.workbench.available(),
      projects,
      maxConcurrentWorkers: this.config.maxConcurrentWorkers,
      activeTicketId: active?.ticketId,
    }
  }

  projectPolicy(projectId: string): ProjectPolicy {
    const raw = this.store.config(`project-policy:${projectId}`)
    let parsed: Partial<ProjectPolicy> = {}
    if (raw) {
      try { parsed = JSON.parse(raw) as Partial<ProjectPolicy> } catch { parsed = {} }
    }
    const legacy = this.store.config(`project:${projectId}:autonomy`)
    const legacyAutonomy = legacy === 'manual' || legacy === 'auto' || legacy === 'confirm' ? legacy : undefined
    const autonomy: Autonomy = parsed.autonomy ?? legacyAutonomy ?? 'confirm'
    return {
      ...DEFAULT_PROJECT_POLICY,
      autonomy,
      maxAttempts: this.config.maxAttempts,
      ...parsed,
    }
  }

  projectAutonomy(projectId: string): Autonomy {
    return this.projectPolicy(projectId).autonomy
  }

  async board(projectId: string): Promise<BoardView> {
    const project = await this.requireProject(projectId)
    const raw = this.store.tickets().filter(ticket => ticket.projectId === projectId)
    const tickets: BoardTicketView[] = raw.map(ticket => {
      const view = this.view(ticket)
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
        lastEvent: last ? { at: last.at, type: last.type, message: last.message } : undefined,
      }
    }).sort((left, right) => right.ticket.updatedAt.localeCompare(left.ticket.updatedAt))
    const stats = boardStats(raw.map(ticket => this.view(ticket)))
    const updatedAt = raw.reduce((latest, ticket) => ticket.updatedAt > latest ? ticket.updatedAt : latest, '')
    return {
      project: { id: project.id, name: project.name, projectRoot: project.projectRoot },
      autonomy: this.projectAutonomy(projectId),
      tickets,
      stats,
      orchestratorSessionId: Runtime.orchestratorSessionId(project.id, project.projectRoot),
      revision: raw.reduce((max, ticket) => Math.max(max, ticket.revision), 0),
      updatedAt,
      tasks: raw.map(ticket => this.taskWorkflow(ticket)),
    }
  }

  async setProjectPolicy(projectId: string, patch: Partial<ProjectPolicy>): Promise<BoardView> {
    const project = await this.requireProject(projectId)
    const next: ProjectPolicy = { ...this.projectPolicy(project.id), ...patch }
    if (!['manual', 'confirm', 'auto'].includes(next.autonomy)) throw new Error('无效的自主级别')
    for (const key of ['maxAttempts', 'maxReviewRetries', 'maxTestRetries', 'timeoutMinutes'] as const) {
      const value = next[key]
      if (!Number.isInteger(value) || value < 1 || value > 20) throw new Error(`${key} 必须是 1-20 的整数`)
    }
    await this.store.putConfig(`project-policy:${project.id}`, JSON.stringify(next))
    await this.store.putConfig(`project:${project.id}:autonomy`, next.autonomy)
    for (const ticket of this.store.tickets().filter(item => item.projectId === project.id)) {
      if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(ticket.status)) continue
      await this.store.updateTicket(ticket.ticketId, current => ({
        ...current,
        autonomy: next.autonomy,
        maxAttempts: next.maxAttempts,
        revision: current.revision + 1,
        updatedAt: new Date().toISOString(),
      }))
    }
    if (next.autonomy === 'auto') {
      for (const ticket of this.store.tickets().filter(item => item.projectId === project.id && item.status === 'REVIEW')) {
        await this.maybeAutoAdvance(ticket.ticketId).catch(() => undefined)
      }
      await this.drainWorkerQueue().catch(() => undefined)
    }
    return this.board(project.id)
  }

  async setProjectAutonomy(projectId: string, autonomy: Autonomy): Promise<BoardView> {
    return this.setProjectPolicy(projectId, { autonomy })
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
    const tickets = ticketId
      ? [this.mustTicket(ticketId)]
      : this.store.tickets().filter(ticket => ticket.projectId === projectId)
    const tasks = tickets
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
      .map(ticket => this.taskWorkflow(ticket))
    return {
      project: { id: project.id, name: project.name, projectRoot: project.projectRoot },
      tasks,
      autonomy: this.projectAutonomy(projectId),
      orchestratorSessionId: Runtime.orchestratorSessionId(project.id, project.projectRoot),
      revision: tickets.reduce((max, ticket) => Math.max(max, ticket.revision), 0),
      updatedAt: tickets.reduce((latest, ticket) => ticket.updatedAt > latest ? ticket.updatedAt : latest, ''),
    }
  }

  private taskWorkflow(ticket: TicketRecord): TaskWorkflow {
    const context = contextOf(ticket)
    const pending = this.store.approvals(ticket.ticketId).filter(item => item.status === 'pending').length
    const gate = this.latestGate(ticket)
    const nextAction = nextActionFor(ticket, context, { pendingApprovals: pending, gate })
    return buildTaskWorkflow({
      ticket,
      view: this.view(ticket),
      context,
      nextAction,
      pendingApprovals: pending,
      gate,
      assignments: this.store.assignments(ticket.ticketId),
      sessions: this.store.sessions(ticket.ticketId),
      reports: this.store.reports(ticket.ticketId),
      deliverables: this.store.deliverables(ticket.ticketId),
      events: this.store.events(ticket.ticketId),
      agents: this.store.agents(),
    })
  }

  async workbenchContext(projectId: string): Promise<WorkbenchContextItem[]> {
    const project = await this.requireProject(projectId)
    const assets = await this.workbench.assets(project.id)
    if (!assets) return []
    const items: WorkbenchContextItem[] = []
    for (const row of assets.requirements ?? []) {
      items.push({
        kind: 'requirement', id: row.requirementId, title: row.title, moduleId: row.moduleId,
        revision: row.updatedAt, updatedAt: row.updatedAt,
        summary: originSummary('requirement', row.title, row.description ?? ''),
      })
    }
    for (const row of assets.proposals ?? []) {
      items.push({
        kind: 'proposal', id: row.proposalId, title: row.title, moduleId: row.moduleId,
        revision: row.updatedAt, updatedAt: row.updatedAt,
        summary: originSummary('proposal', row.title, row.description ?? row.plan ?? ''),
      })
    }
    for (const run of assets.runs ?? []) {
      items.push({
        kind: 'document', id: run.taskId, title: `正式运行 ${run.taskId}`,
        summary: `archiveComplete=${run.archiveComplete} effectivePass=${run.effectivePass}`,
      })
    }
    return items
  }

  async assetDetail(projectId: string, kind: OriginKind, id: string): Promise<AssetDetailView> {
    const project = await this.requireProject(projectId)
    const resolved = await this.resolveAsset(project.id, kind, id)
    return resolved.detail
  }

  async attachContext(input: AttachContextInput): Promise<TicketDetailView> {
    const ticket = this.mustTicket(input.ticketId)
    if (['COMPLETED', 'CANCELLED', 'FAILED'].includes(ticket.status)) throw new Error(`Ticket 已结束（${ticket.status}），不能补充上下文`)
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
    const incoming = importedStagesFor(origin, now).map(item => ({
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
    if (status === 'READY' && (ticket.autonomy === 'auto' || this.projectAutonomy(ticket.projectId) === 'auto')) {
      await this.drainWorkerQueue().catch(() => undefined)
    }
    return this.detail(this.mustTicket(ticket.ticketId))
  }

  async refreshContext(ticketId: string): Promise<TicketDetailView> {
    const ticket = this.mustTicket(ticketId)
    if (['COMPLETED', 'CANCELLED', 'FAILED'].includes(ticket.status)) throw new Error(`Ticket 已结束（${ticket.status}），不能刷新上下文`)
    const project = await this.requireProject(ticket.projectId)
    const assets = await this.workbench.assets(project.id)
    const importedStages: ImportedStage[] = []
    for (const item of ticket.importedStages ?? []) {
      if (item.source.kind !== 'requirement' && item.source.kind !== 'proposal') {
        importedStages.push(item)
        continue
      }
      try {
        const resolved = await this.resolveAsset(project.id, item.source.kind, item.source.id)
        const hash = shortHash(`${item.source.kind}:${item.source.id}:${resolved.updatedAt ?? ''}:${resolved.body}`)
        importedStages.push({
          ...item,
          source: { ...item.source, title: resolved.title, moduleId: resolved.moduleId ?? item.source.moduleId, updatedAt: resolved.updatedAt, revision: item.source.revision ?? hash },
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
        origin.revision = origin.revision ?? shortHash(`${resolved.updatedAt ?? ''}:${resolved.body}`)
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
    const assets = await this.workbench.assets(projectId)
    const blank = (title: string): AssetDetailView => ({ kind, id, title, body: text ?? '', fields: [] })
    if (kind === 'text') {
      const body = (text ?? '').trim()
      if (!body) throw new Error('补充文本不能为空')
      const title = body.split('\n')[0]?.slice(0, 40) || '补充上下文'
      return { title, body, revision: shortHash(body), detail: { kind, id, title, body, fields: [] } }
    }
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

  private latestGate(ticket: TicketRecord): EvalGate | undefined {
    return ticket.latestEvalId ? this.store.eval(ticket.latestEvalId)?.gate : undefined
  }

  tickets(projectId?: string): TicketView[] {
    return this.store.tickets()
      .filter(ticket => !projectId || ticket.projectId === projectId)
      .map(ticket => this.view(ticket))
  }

  ticket(ticketId: string): TicketDetailView {
    const ticket = this.mustTicket(ticketId)
    return this.detail(ticket)
  }

  agents(): AgentView[] {
    return this.store.agents().map(agent => ({ ...agent }))
  }

  async orchestratorId(projectId: string): Promise<{ sessionId: string }> {
    const project = await this.requireProject(projectId)
    return { sessionId: Runtime.orchestratorSessionId(project.id, project.projectRoot) }
  }

  async ensureOrchestrator(projectId: string, requestedSessionId: string): Promise<{ sessionId: string; created: boolean }> {
    const project = await this.requireProject(projectId)
    const sessionId = requestedSessionId || Runtime.orchestratorSessionId(project.id, project.projectRoot)
    if (this.policy.identity(sessionId)) return { sessionId, created: false }
    const agent = await this.runtime.ensureSession({
      sessionId,
      projectRoot: project.projectRoot,
      preset: 'workbench-orchestrator',
      permission: 'read-only',
      title: '开发工作台主控 Agent',
      roleText: ORCHESTRATOR_PROMPT,
    })
    this.policy.register({
      sessionId,
      ticketId: '',
      assignmentId: '',
      agentId: agent.id,
      role: 'orchestrator',
      preset: 'workbench-orchestrator',
    })
    return { sessionId, created: true }
  }

  orchestratorSession(projectId: string, projectRoot: string): string {
    return Runtime.orchestratorSessionId(projectId, projectRoot)
  }

  async createTicket(input: CreateTicketInput, createdBy: string): Promise<TicketView> {
    const title = input.title.trim()
    const goal = input.goal.trim()
    if (!title) throw new Error('任务标题不能为空')
    if (!goal) throw new Error('任务目标不能为空')
    if (input.requestId) {
      const existing = this.store.idempotency(`create:${input.requestId}`)
      if (existing) return this.view(this.mustTicket(existing))
    }
    const project = await this.requireProject(input.projectId)
    const kind = input.kind?.trim() || 'requirement'
    const stages: StageState[] = (input.stages?.length ? input.stages : stagesFor(kind)).map(name => ({ name, status: 'PENDING' as const }))
    if (!stages.some(stage => stage.name === 'analysis')) stages.unshift({ name: 'analysis', status: 'PENDING' })
    const origin = input.origin
    const imported = input.importedStages?.length
      ? input.importedStages
      : origin ? importedStagesFor(origin) : []
    const importedNames = new Set(imported.map(item => item.stage))
    for (const item of stages) {
      if (importedNames.has(item.name)) item.status = 'PASSED' as never
    }
    const stage = stages.find(item => item.status !== 'PASSED')?.name ?? stages[0].name
    const acceptance: AcceptanceItem[] = (input.acceptance ?? []).map((item, index) => ({
      acId: item.acId ?? `AC-${String(index + 1).padStart(2, '0')}`,
      text: item.text,
      status: 'pending' as const,
    })).filter(item => item.text.trim())
    const projectPolicy = this.projectPolicy(project.id)
    const rawPlan = input.plan?.length
      ? input.plan
      : defaultPlan(stages.filter(item => item.status !== 'PASSED').map(item => item.name), projectPolicy)
    const plan = this.normalizePlan(rawPlan, goal, input.agentId)
    const ticketId = this.nextTicketId()
    const now = new Date().toISOString()
    const links = (input.links ?? []).filter(link => link.kind !== 'text')
    const context = contextOf({
      ticketId,
      projectId: project.id,
      projectRoot: project.projectRoot,
      title,
      goal,
      kind,
      sourceKind: input.sourceKind ?? (createdBy.startsWith('sa-orchestrator') ? 'chat' : 'workbench'),
      status: 'CREATED',
      stage,
      stages,
      acceptance,
      plan,
      autonomy: input.autonomy ?? projectPolicy.autonomy,
      priority: input.priority ?? 'P1',
      mode: 'async',
      attempt: 0,
      maxAttempts: projectPolicy.maxAttempts,
      dependsOn: [],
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
      title,
      goal,
      kind,
      sourceKind: input.sourceKind ?? (createdBy.startsWith('sa-orchestrator') ? 'chat' : 'workbench'),
      status,
      stage,
      stages: stages.map(item => item.name === stage && status === 'READY' ? { ...item, status: 'READY' as const } : item),
      acceptance,
      plan,
      autonomy: input.autonomy ?? projectPolicy.autonomy,
      priority: input.priority ?? 'P1',
      mode: 'async',
      attempt: 0,
      maxAttempts: projectPolicy.maxAttempts,
      dependsOn: [],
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
    const policy = this.policy.defaultTicketPolicy(ticket)
    await this.store.putPolicy(policy)
    await this.store.putTicket(ticket)
    await this.store.putSource({ sourceId: `source-${ticketId}`, ticketId, kind: ticket.sourceKind, createdAt: now })
    await this.store.putTrigger({ triggerId: `trigger-${ticketId}`, ticketId, kind: 'manual', createdAt: now })
    await this.store.appendEvent(ticketId, 'ticket.created', `创建 Ticket：${title}`)
    const skippedStages = input.stages?.length ? [] : FULL_STAGES.filter(name => !stages.some(item => item.name === name))
    if (skippedStages.length > 0) {
      await this.store.appendEvent(ticketId, 'stages.trimmed', `任务类型 ${kind} 按模板跳过阶段：${skippedStages.join('、')}；跳过原因由任务类型决定，不占用人工跳过额度`)
    }
    if (origin) await this.store.appendEvent(ticketId, 'context.imported', `继承 ${origin.kind} ${origin.id}：${origin.title}`)
    if (!context.canContinue) await this.store.appendEvent(ticketId, 'context.missing', `缺少上下文：${[...context.missing, ...context.stale].join('；')}`)
    if (input.requestId) await this.store.putIdempotency(`create:${input.requestId}`, ticketId)
    if (ticket.status === 'READY' && ticket.autonomy === 'auto') {
      await this.drainWorkerQueue().catch(() => undefined)
    }
    return this.view(this.mustTicket(ticketId))
  }

  async planTicket(ticketId: string, plan: PlanStep[], acceptance?: { acId?: string; text: string }[]): Promise<TicketView> {
    return this.store.updateTicket(ticketId, current => {
      if (['COMPLETED', 'CANCELLED', 'FAILED'].includes(current.status)) throw new Error(`Ticket 已结束（${current.status}），不能修改计划`)
      const nextAcceptance = acceptance?.length
        ? acceptance.map((item, index) => ({ acId: item.acId ?? `AC-${String(index + 1).padStart(2, '0')}`, text: item.text, status: 'pending' as const }))
        : current.acceptance
      const nextPlan = this.normalizePlan(plan, current.goal)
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

  async startTicket(ticketId: string): Promise<TicketView> {
    const ticket = this.mustTicket(ticketId)
    if (ticket.status === 'CREATED') throw new Error('Ticket 还没有计划或验收标准，不能启动')
    if (ticket.status !== 'READY') throw new Error(`Ticket 当前状态 ${ticket.status}，不能启动`)
    const context = contextOf(ticket)
    if (!context.canContinue) {
      const reason = [...context.missing, ...context.stale].join('；')
      await this.store.updateTicket(ticketId, current => ({
        ...current,
        status: 'BLOCKED',
        blockedReason: `缺少上下文：${reason}`,
        contextStatus: context.status,
        contextMissing: context.missing,
        revision: current.revision + 1,
        updatedAt: new Date().toISOString(),
      }))
      await this.store.appendEvent(ticketId, 'context.missing', `缺少上下文：${reason}`)
      throw new Error(`缺少上下文，不能启动：${reason}。请先补充上下文`)
    }
    if (ticket.activeAssignmentId && this.store.assignment(ticket.activeAssignmentId)?.status === 'RUNNING') throw new Error('Ticket 已有正在执行的 Assignment')
    if (this.activeWorkers() >= this.config.maxConcurrentWorkers) {
      await this.store.appendEvent(ticketId, 'ticket.queued', 'Worker 槽已满，Ticket 排队等待')
      return this.view(this.mustTicket(ticketId))
    }
    await this.dispatch(ticket)
    return this.view(this.mustTicket(ticketId))
  }

  async continueTicket(ticketId: string): Promise<TicketView> {
    const ticket = this.mustTicket(ticketId)
    if (ticket.status !== 'READY') throw new Error(`Ticket 当前状态 ${ticket.status}，不能继续`)
    const stage = ticket.stages.find(item => item.name === ticket.stage)
    if (stage && stage.status === 'REVIEW') throw new Error('当前阶段还在等待验收')
    await this.startTicket(ticketId).catch(async error => {
      await this.store.appendEvent(ticketId, 'ticket.continue-failed', String(error))
      throw error
    })
    return this.view(this.mustTicket(ticketId))
  }

  async retryTicket(ticketId: string, mode: 'new-session' | 'reassign' | 'resume'): Promise<TicketView> {
    const ticket = this.mustTicket(ticketId)
    if (!['BLOCKED', 'REVIEW'].includes(ticket.status)) throw new Error(`只有 BLOCKED/REVIEW 可以重试，当前 ${ticket.status}`)
    if (ticket.attempt >= ticket.maxAttempts) throw new Error(`已达最大重试次数 ${ticket.maxAttempts}，请拆分新 Ticket`)
    const latest = this.store.assignments(ticketId).at(-1)
    if (mode === 'reassign' || !latest) {
      await this.store.updateTicket(ticketId, current => ({ ...current, status: 'READY', attempt: current.attempt + 1, activeAssignmentId: undefined, blockedReason: undefined, revision: current.revision + 1, updatedAt: new Date().toISOString() }))
      return this.startTicket(ticketId)
    }
    if (this.activeWorkers() >= this.config.maxConcurrentWorkers) {
      await this.store.appendEvent(ticketId, 'ticket.queued', 'Worker 槽已满，重试排队')
      return this.view(this.mustTicket(ticketId))
    }
    await this.relaunch(ticket, latest, mode)
    return this.view(this.mustTicket(ticketId))
  }

  async pauseTicket(ticketId: string): Promise<TicketView> {
    const ticket = this.mustTicket(ticketId)
    if (!ACTIVE_STATUSES.includes(ticket.status)) throw new Error(`Ticket 当前状态 ${ticket.status}，不能暂停`)
    const assignment = ticket.activeAssignmentId ? this.store.assignment(ticket.activeAssignmentId) : undefined
    if (assignment) {
      if (assignment.currentSessionId) await this.runtime.cancel(assignment.currentSessionId, true)
      await this.store.updateAssignment(assignment.assignmentId, current => ({ ...current, status: 'ENDED', endReason: 'INTERRUPTED', endedAt: new Date().toISOString() }))
      if (assignment.currentSessionId) await this.store.updateSession(assignment.currentSessionId, current => ({ ...current, status: 'INTERRUPTED', endedAt: new Date().toISOString() })).catch(() => undefined)
    }
    const updated = await this.store.updateTicket(ticketId, current => ({ ...current, status: 'PAUSED', revision: current.revision + 1, updatedAt: new Date().toISOString() }))
    await this.store.appendEvent(ticketId, 'ticket.paused', '任务被暂停')
    return this.view(updated)
  }

  async resumeTicket(ticketId: string): Promise<TicketView> {
    const updated = await this.store.updateTicket(ticketId, current => {
      if (current.status !== 'PAUSED') throw new Error(`Ticket 当前状态 ${current.status}，不能恢复`)
      return { ...current, status: 'READY', blockedReason: undefined, revision: current.revision + 1, updatedAt: new Date().toISOString() }
    })
    await this.store.appendEvent(ticketId, 'ticket.resumed', '任务恢复为 READY，等待重新启动')
    return this.view(updated)
  }

  async cancelTicket(ticketId: string): Promise<TicketView> {
    const ticket = this.mustTicket(ticketId)
    if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(ticket.status)) throw new Error(`Ticket 已结束（${ticket.status}）`)
    const assignment = ticket.activeAssignmentId ? this.store.assignment(ticket.activeAssignmentId) : undefined
    if (assignment?.currentSessionId) await this.runtime.cancel(assignment.currentSessionId, true)
    if (assignment) await this.store.updateAssignment(assignment.assignmentId, current => ({ ...current, status: 'ENDED', endReason: 'CANCELLED', endedAt: new Date().toISOString() }))
    const updated = await this.store.updateTicket(ticketId, current => ({ ...current, status: 'CANCELLED', revision: current.revision + 1, updatedAt: new Date().toISOString() }))
    await this.store.appendEvent(ticketId, 'ticket.cancelled', '任务被取消')
    return this.view(updated)
  }

  async failTicket(ticketId: string, reason: string): Promise<TicketView> {
    const updated = await this.store.updateTicket(ticketId, current => {
      if (['COMPLETED', 'CANCELLED', 'FAILED'].includes(current.status)) throw new Error(`Ticket 已结束（${current.status}）`)
      return { ...current, status: 'FAILED', blockedReason: reason, revision: current.revision + 1, updatedAt: new Date().toISOString() }
    })
    await this.store.appendEvent(ticketId, 'ticket.failed', reason)
    return this.view(updated)
  }

  async decideTicket(ticketId: string, decision: 'PASS' | 'FAIL' | 'NEEDS_REVIEW' | 'INCOMPLETE', note?: string): Promise<TicketView> {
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

  private async advanceTicket(ticketId: string, actor: 'human' | 'agent', note?: string): Promise<TicketView> {
    const ticket = this.mustTicket(ticketId)
    if (!['REVIEW', 'BLOCKED'].includes(ticket.status)) throw new Error(`Ticket 当前状态 ${ticket.status}，不能验收`)
    const evalRecord = ticket.latestEvalId ? this.store.eval(ticket.latestEvalId) : undefined
    if (evalRecord?.gate !== 'PASS') throw new Error('最近一次 Eval 未通过，不能直接验收通过')
    const open = this.stageSteps(ticket)
      .filter(step => step.status !== undefined && step.status !== 'PASSED' && step.status !== 'SKIPPED')
    if (open.length > 0) throw new Error(`本阶段还有未完成的计划步骤：${open.map(step => step.title).join('、')}`)
    const now = new Date().toISOString()
    const stages = ticket.stages.map(item => item.name === ticket.stage ? { ...item, status: 'PASSED' as const } : item)
    const next = stages.find(item => item.status !== 'PASSED')
    const updated = await this.store.updateTicket(ticketId, current => ({
      ...current,
      stages,
      latestDecision: 'PASS',
      status: next ? 'READY' : 'COMPLETED',
      stage: next?.name ?? current.stage,
      attempt: 0,
      activeAssignmentId: undefined,
      activeStepId: undefined,
      blockedReason: undefined,
      completedAt: next ? undefined : now,
      revision: current.revision + 1,
      updatedAt: now,
    }))
    await this.store.appendEvent(ticketId, 'ticket.decided', actor === 'agent'
      ? `Agent 自动验收通过${note ? `：${note}` : ''}`
      : (note ? `验收通过：${note}` : '验收通过'))
    if (next) {
      await this.store.updateTicket(ticketId, current => ({
        ...current,
        stages: current.stages.map(item => item.name === next.name ? { ...item, status: 'READY' as const } : item),
        revision: current.revision + 1,
        updatedAt: new Date().toISOString(),
      }))
    }
    return this.view(this.mustTicket(ticketId))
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
        return policy.requireFinalAcceptance ? '交付需人工验收：所有阶段已通过，等待人工确认后完成' : undefined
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
      if (this.currentStep(ticket)?.role !== 'review') return undefined
      if (ticket.stage === 'requirements') {
        return policy.autoRequirementReview ? undefined : '需求自动审核已关闭：等待人工审核'
      }
      return policy.autoCodeReview ? undefined : '代码自动审核已关闭：等待人工审核'
    }
    return undefined
  }

  private async maybeAutoAdvance(ticketId: string): Promise<void> {
    const ticket = this.store.ticket(ticketId)
    if (!ticket) return
    const evalRecord = ticket.latestEvalId ? this.store.eval(ticket.latestEvalId) : undefined
    const policy = this.projectPolicy(ticket.projectId)
    const step = this.currentStep(ticket)
    const nextStep = this.nextPendingStep(ticket)
    const head = await headCommit(ticket.projectRoot)
    const target = reviewTargetFor(ticket.stage)
    const decision = decideNext({
      autonomy: ticket.autonomy,
      status: ticket.status,
      gate: evalRecord?.gate,
      pendingApprovals: this.store.approvals(ticketId).filter(item => item.status === 'pending').length,
      attempt: ticket.attempt,
      maxAttempts: ticket.maxAttempts,
      blockedReason: ticket.blockedReason,
      nextStep: nextStep ? { id: nextStep.id, role: nextStep.role ?? 'execute' } : undefined,
      lastRole: step?.role,
      reviewOutcome: this.reviewOutcome(ticket, head),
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
          if (item.name === rewind) return { ...item, status: 'READY' as const }
          if (item.name === current.stage) return { ...item, status: 'PENDING' as const }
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

  /** Starts queued autonomous tickets when a worker slot frees up. */
  private async drainWorkerQueue(): Promise<void> {
    while (this.activeWorkers() < this.config.maxConcurrentWorkers) {
      const next = this.store.tickets()
        .filter(ticket => ticket.status === 'READY' && ticket.autonomy === 'auto')
        .sort((left, right) => left.createdAt.localeCompare(right.createdAt))[0]
      if (!next) return
      try {
        await this.startTicket(next.ticketId)
      } catch (error) {
        await this.store.appendEvent(next.ticketId, 'ticket.queue-failed', String(error))
        return
      }
    }
  }

  async report(input: ReportInput, sessionId: string): Promise<TicketDetailView> {
    const identity = this.policy.identity(sessionId)
    if (!identity || identity.role !== 'worker') throw new Error('只有已注册的 Worker Session 可以汇报')
    if (identity.ticketId !== input.ticketId) throw new Error('汇报的 Ticket 与会话不一致')
    const assignment = this.store.assignment(identity.assignmentId)
    if (!assignment) throw new Error('Assignment 不存在')
    const currentTicket = this.mustTicket(input.ticketId)
    const currentSession = this.store.session(sessionId)
    if (currentTicket.status !== 'IN_PROGRESS'
      || assignment.status !== 'RUNNING'
      || (currentSession && currentSession.status !== 'RUNNING')) {
      return this.detail(currentTicket)
    }
    if (input.requestId) {
      const existing = this.store.reportByRequest(input.requestId)
      if (existing) return this.detail(this.mustTicket(existing.ticketId))
    }
    const now = new Date().toISOString()
    const report: ReportRecord = {
      reportId: `report-${input.ticketId}-${input.requestId || Date.now().toString(36)}`,
      ticketId: input.ticketId,
      assignmentId: assignment.assignmentId,
      sessionId,
      state: input.state,
      summary: input.summary,
      evidence: (input.evidence ?? []).map(evidence => ({ acId: evidence.acId, kind: evidence.kind, locator: evidence.locator, note: (evidence.note ?? '').slice(0, MAX_EVIDENCE_NOTE) })),
      deliverables: input.deliverables ?? [],
      unresolved: input.unresolved ?? [],
      humanAction: input.humanAction,
      createdAt: now,
    }
    await this.store.putReport(report)
    const artifacts: ReportArtifactInput[] = input.artifacts ?? []
    const reportDeliverables: DeliverableRecord[] = []
    const artifactLinks: TicketLink[] = []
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
        assetTitle: artifact.title,
      }
      await this.store.putDeliverable(deliverable)
      reportDeliverables.push(deliverable)
      if (artifact.kind !== 'text') artifactLinks.push({ kind: artifact.kind, id: artifact.id, title: artifact.title })
    }

    if (input.state === 'progress') {
      await this.store.appendEvent(input.ticketId, 'report.progress', report.summary)
      return this.detail(this.mustTicket(input.ticketId))
    }

    const session = this.store.session(sessionId)
    const succeeded = input.state === 'ready'
    if (session) {
      await this.store.updateSession(sessionId, current => ({
        ...current,
        status: succeeded ? 'SUCCEEDED' : 'FAILED',
        endedAt: now,
        error: succeeded ? current.error : report.summary,
      }))
    }
    await this.store.updateAssignment(assignment.assignmentId, current => ({
      ...current,
      status: 'ENDED',
      endReason: succeeded ? 'COMPLETED' : input.state === 'blocked' ? 'INTERRUPTED' : 'FAILED',
      endedAt: now,
    }))

    const ticketBefore = this.mustTicket(input.ticketId)
    const head = await headCommit(ticketBefore.projectRoot)
    const step = this.currentStep(ticketBefore)
    const reviews = this.store.reviews(input.ticketId)
    const requiredReviews: ReviewTarget[] = step?.role === 'review' ? [reviewTargetFor(ticketBefore.stage)] : []
    const runs = await this.runsFor(ticketBefore)
    const evalResult = evaluate({
      ticket: ticketBefore,
      assignment,
      report,
      session: this.store.session(sessionId),
      pendingApproval: this.store.approvals(input.ticketId).some(item => item.status === 'pending'),
      policyVersion: 1,
      expectedPolicyVersion: 1,
      runs,
      reviews,
      requiredReviews,
      headCommit: head,
      deliverableAssets: reportDeliverables.map(item => ({ assetKind: item.assetKind, assetId: item.assetId })),
    })
    const evalId = `eval-${input.ticketId}-${Date.now().toString(36)}`
    const evalRecord: EvalRecord = {
      evalId,
      ticketId: input.ticketId,
      assignmentId: assignment.assignmentId,
      gate: input.state === 'failed' || input.state === 'dropped' ? 'FAIL' : evalResult.gate,
      checks: evalResult.checks,
      summary: evalResult.summary,
      stage: ticketBefore.stage,
      commit: head,
      reviewIds: reviews.filter(item => item.stage === ticketBefore.stage).map(item => item.reviewId),
      createdAt: now,
    }
    await this.store.putEval(evalRecord)

    const status: TicketStatus = evalRecord.gate === 'PASS' ? 'REVIEW' : 'BLOCKED'
    const ticket = await this.store.updateTicket(input.ticketId, current => ({
      ...current,
      status,
      latestEvalId: evalId,
      stages: current.stages.map(item => item.name === current.stage ? { ...item, status: evalRecord.gate === 'PASS' ? 'REVIEW' as const : 'FAILED' as const } : item),
      links: [
        ...current.links.filter(link => !artifactLinks.some(item => item.kind === link.kind && item.id === link.id)),
        ...artifactLinks,
      ] as TicketRecord['links'],
      blockedReason: evalRecord.gate === 'PASS' ? undefined : `验收未通过：${evalRecord.summary}`,
      revision: current.revision + 1,
      updatedAt: now,
    }))
    await this.store.appendEvent(input.ticketId, 'eval.recorded', `${evalRecord.gate}：${evalRecord.summary}`)
    if (step) {
      await this.markStep(input.ticketId, step.id, succeeded && evalRecord.gate === 'PASS' ? 'PASSED' : 'FAILED')
    }
    await this.relay(ticket, report.summary)
    await this.maybeAutoAdvance(input.ticketId).catch(async error => {
      await this.store.appendEvent(input.ticketId, 'ticket.auto-advance-failed', String(error))
    })
    await this.drainWorkerQueue().catch(() => undefined)
    return this.detail(this.mustTicket(input.ticketId))
  }

  /**
   * 审核 Agent 的唯一写入路径：只落审核记录。
   * Ticket 状态、Eval 结论、代码改动都不由审核 Agent 决定。
   */
  async submitReview(input: ReviewInput, sessionId: string): Promise<ReviewView> {
    const identity = this.policy.identity(sessionId)
    if (!identity || identity.role !== 'worker') throw new Error('只有已注册的 Worker Session 可以提交审核')
    if (identity.ticketId !== input.ticketId) throw new Error('审核的 Ticket 与会话不一致')
    const ticket = this.mustTicket(input.ticketId)
    const assignment = this.store.assignment(identity.assignmentId)
    if (!assignment) throw new Error('Assignment 不存在')
    const step = ticket.plan.find(item => item.id === assignment.stepId)
    if (assignment.role !== 'review' && step?.role !== 'review') throw new Error('当前 Assignment 不是审核步骤，不能提交审核')
    const target = reviewTargetFor(ticket.stage)
    if (input.targetKind !== target) throw new Error(`阶段 ${ticket.stage} 只能提交 ${target} 审核`)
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
    const head = await headCommit(ticket.projectRoot)
    if (target === 'code') {
      if (!input.commit) throw new Error('代码审核必须绑定被审 Commit')
      if (!head) throw new Error('无法读取仓库当前 Commit')
      if (input.commit !== head) throw new Error(`审核 Commit ${input.commit.slice(0, 8)} 不是当前 HEAD ${head.slice(0, 8)}，请审核最新提交`)
    }
    if (target === 'requirement') {
      if (!input.artifactId) throw new Error('需求审核必须绑定被审需求资产')
      if (input.artifactKind && input.artifactKind !== 'requirement') throw new Error('需求审核只能绑定 requirement 类资产')
      const delivered = this.store.deliverables(ticket.ticketId)
        .some(item => item.assetKind === 'requirement' && item.assetId === input.artifactId)
      if (!delivered) throw new Error(`需求 ${input.artifactId} 不是本 Ticket 交付的资产，不能作为审核对象`)
    }
    const round = this.store.reviews(ticket.ticketId).filter(item => item.targetKind === target).length + 1
    const review: ReviewRecord = {
      reviewId: `review-${ticket.ticketId}-${target}-${Date.now().toString(36)}`,
      ticketId: ticket.ticketId,
      assignmentId: assignment.assignmentId,
      sessionId,
      stage: ticket.stage,
      reviewerAgentId: identity.agentId,
      targetKind: target,
      result: input.result,
      summary: summary.slice(0, MAX_EVIDENCE_NOTE * 4),
      findings: findings.map((item, index) => ({ ...item, id: item.id || `R${round}-${index + 1}` })),
      checks: input.checks,
      commit: target === 'code' ? input.commit : undefined,
      base: input.base,
      artifactKind: input.artifactKind,
      artifactId: input.artifactId,
      artifactRevision: input.artifactRevision,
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

  /**
   * The only Git write path for a worker. Branch/commit/review are local;
   * push and merge require a pending Approval plus a Mandate, so the human
   * keeps control of everything that leaves the machine or lands on a base branch.
   */
  async git(ticketId: string, op: string, input: GitInput, sessionId: string): Promise<Record<string, unknown>> {
    const ticket = this.mustTicket(ticketId)
    const identity = this.policy.identity(sessionId)
    if (!identity || identity.role !== 'worker' || identity.ticketId !== ticketId) {
      throw new Error('只有本 Ticket 的 Worker Session 可以执行 Git 操作')
    }
    if (ticket.stage !== 'development' && ticket.stage !== 'delivery') {
      throw new Error('Git 操作只在开发或交付阶段可用')
    }
    if (ticket.status === 'COMPLETED' || ticket.status === 'CANCELLED') throw new Error(`Ticket 已${ticket.status === 'COMPLETED' ? '完成' : '取消'}，不能继续执行 Git 操作`)
    const assignment = identity.assignmentId ? this.store.assignment(identity.assignmentId) : undefined
    if (assignment?.role === 'review' && !['status', 'log', 'diff', 'fetch'].includes(op)) {
      throw new Error(`审核 Agent 只能只读查看 Git（status/log/diff/fetch），不能执行 ${op}`)
    }
    if (op === 'commit' && !this.projectPolicy(ticket.projectId).autoCommit) {
      await this.policy.block(ticketId, '自动提交已关闭：等待人工提交或开启项目策略的自动提交')
      throw new Error('项目策略已关闭自动提交，等待人工提交')
    }

    switch (op) {
      case 'status': {
        const status = await repoStatus(ticket.projectRoot, input.base)
        return { ...status, taskBranch: taskBranch(ticketId) }
      }
      case 'log': {
        return { ...(await logRepo(ticket.projectRoot, input)) }
      }
      case 'diff': {
        return { ...(await diffTask(ticket.projectRoot, input)) }
      }
      case 'fetch': {
        const result = await fetchRepo(ticket.projectRoot, input)
        await this.store.appendEvent(ticketId, 'git.fetched', `${result.remote} ${result.output}`.trim())
        return result
      }
      case 'pull': {
        const result = await pullTask(ticket.projectRoot, ticketId, input)
        await this.store.appendEvent(ticketId, 'git.pulled', `${result.remote}/${result.base} → ${result.branch} ${result.head}`)
        return { ...result }
      }
      case 'rebase': {
        const result = await rebaseTask(ticket.projectRoot, ticketId, input)
        await this.store.appendEvent(ticketId, 'git.rebased', `${result.branch} rebase 到 ${result.base} ${result.head}`)
        return { ...result }
      }
      case 'branch': {
        const status = await ensureTaskBranch(ticket.projectRoot, ticketId, input)
        await this.store.appendEvent(ticketId, 'git.branch', `任务分支 ${status.branch}（基线 ${status.base}）`)
        return { ...status, taskBranch: taskBranch(ticketId) }
      }
      case 'commit': {
        const result = await commitTask(ticket.projectRoot, ticketId, input)
        await this.store.appendEvent(ticketId, 'git.commit', `${result.short} ${input.message ?? ''}`.trim())
        return result
      }
      case 'review': {
        const review = await reviewTask(ticket.projectRoot, ticketId, this.config.artifactsSubdir, input)
        await this.addDeliverable(ticketId, `code-review-${review.head}`, 'review', review.reviewPath, sessionId)
        await this.store.appendEvent(ticketId, 'git.reviewed', JSON.stringify({
          branch: review.branch,
          base: review.base,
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
        const status = await repoStatus(ticket.projectRoot, input.base)
        const branch = taskBranch(ticketId)
        this.requireReviewed(ticketId, branch, status.head)
        this.requirePromotable(ticketId, status.head, '推送')
        const remote = input.remote ?? 'origin'
        if (remote !== 'origin') throw new Error('当前只允许推送到 origin')
        const authorization = await this.authorizeGit(ticket, identity, `git:push:${branch}`, `推送任务分支 ${branch} 到 origin`)
        if ('approval' in authorization) return this.approvalReply(authorization.approval, `推送 ${branch}`)
        const result = await pushTask(ticket.projectRoot, ticketId, { remote })
        await this.consumeGitMandate(authorization.mandate)
        await this.store.appendEvent(ticketId, 'git.pushed', `${remote}/${branch} ${result.output}`.trim())
        return { ...result, status: 'pushed' }
      }
      case 'merge': {
        const status = await repoStatus(ticket.projectRoot, input.base)
        const branch = taskBranch(ticketId)
        const base = input.base ?? status.base
        const review = this.requireReviewed(ticketId, branch, status.head)
        if (review.base !== base) throw new Error(`最近一次 review 的基线是 ${review.base}，与本次合并基线 ${base} 不一致`)
        this.requirePromotable(ticketId, status.head, '合并')
        const authorization = await this.authorizeGit(ticket, identity, `git:merge:${branch}:${base}`, `合并任务分支 ${branch} 到 ${base}`)
        if ('approval' in authorization) return this.approvalReply(authorization.approval, `合并 ${branch} 到 ${base}`)
        const result = await mergeTask(ticket.projectRoot, ticketId, { base })
        await this.consumeGitMandate(authorization.mandate)
        await this.store.appendEvent(ticketId, 'git.merged', `${branch} → ${base}${result.alreadyMerged ? '（已合并）' : ''}`)
        return { ...result, status: result.alreadyMerged ? 'already-merged' : 'merged' }
      }
      default:
        throw new Error(`不支持的 Git 操作：${op}`)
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

  private reviewEvent(ticketId: string, branch: string, head: string | undefined): { branch: string; base: string; head: string } | undefined {
    if (!head) return undefined
    for (const event of [...this.store.events(ticketId)].reverse()) {
      if (event.type !== 'git.reviewed') continue
      try {
        const parsed = JSON.parse(event.message) as { branch?: string; base?: string; head?: string }
        if (parsed.branch === branch && parsed.head === head && parsed.base) return { branch, base: parsed.base, head }
      } catch { /* ignore a malformed historical event */ }
    }
    return undefined
  }

  private requireReviewed(ticketId: string, branch: string, head: string | undefined): { branch: string; base: string; head: string } {
    const review = this.reviewEvent(ticketId, branch, head)
    if (!review) throw new Error('当前提交还没有 review 记录；请先调用 dsh_superagent_git op="review"')
    return review
  }

  /** 推送/合并前必须满足：当前 Commit 验收通过，且代码审核绑定同一 Commit。 */
  private requirePromotable(ticketId: string, head: string | undefined, action: string): void {
    const ticket = this.mustTicket(ticketId)
    const evalRecord = ticket.latestEvalId ? this.store.eval(ticket.latestEvalId) : undefined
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

  private async authorizeGit(
    ticket: TicketRecord,
    identity: SessionIdentity,
    operation: string,
    reason: string,
  ): Promise<{ mandate: MandateRecord } | { approval: ApprovalRecord }> {
    const now = Date.now()
    const mandate = this.store.mandates(ticket.ticketId).find(item =>
      !item.revokedAt
      && item.scope === 'once'
      && (!item.expiresAt || Date.parse(item.expiresAt) > now)
      && item.operation === operation)
    if (mandate) return { mandate }
    const pending = this.store.approvals(ticket.ticketId).find(item => item.status === 'pending' && item.operation === operation)
    if (pending) {
      await this.policy.block(ticket.ticketId, `等待审批：${reason}`)
      return { approval: pending }
    }
    const approval: ApprovalRecord = {
      approvalId: `approval-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      ticketId: ticket.ticketId,
      assignmentId: identity.assignmentId,
      sessionId: identity.sessionId,
      tool: 'dsh_superagent_git',
      operation,
      reason,
      status: 'pending',
      scope: 'once',
      createdAt: new Date().toISOString(),
    }
    await this.store.putApproval(approval)
    await this.policy.block(ticket.ticketId, `等待审批：${reason}`)
    await this.store.appendEvent(ticket.ticketId, 'git.approval-required', `${operation}：${reason}`)
    return { approval }
  }

  private async consumeGitMandate(mandate: MandateRecord): Promise<void> {
    if (mandate.scope !== 'once') return
    await this.store.updateMandate(mandate.mandateId, current => ({ ...current, revokedAt: new Date().toISOString() }))
  }

  async decideApproval(approvalId: string, approve: boolean, scope: 'once' | 'session' | 'ticket', decidedBy: string): Promise<TicketDetailView> {
    const approval = this.store.approval(approvalId)
    if (!approval) throw new Error('审批事项不存在')
    if (approval.status !== 'pending') throw new Error('审批事项已处理')
    const now = new Date().toISOString()
    if (!approve) {
      await this.store.updateApproval(approvalId, current => ({ ...current, status: 'rejected', decidedAt: now, decidedBy }))
      await this.store.appendEvent(approval.ticketId, 'approval.rejected', `拒绝 ${approval.operation}`)
      return this.detail(this.mustTicket(approval.ticketId))
    }
    const ticket = this.mustTicket(approval.ticketId)
    // Git push/merge must be approved one action at a time; a ticket/session
    // mandate would silently pre-authorize every later push or merge.
    const effectiveScope = approval.operation.startsWith('git:') ? 'once' : scope
    const mandate: MandateRecord = {
      mandateId: `mandate-${approval.ticketId}-${Date.now().toString(36)}`,
      ticketId: approval.ticketId,
      projectId: ticket.projectId,
      scope: effectiveScope,
      operation: approval.operation,
      policyVersion: 1,
      issuedAt: now,
      expiresAt: effectiveScope === 'once' ? new Date(Date.now() + 60 * 60_000).toISOString() : undefined,
    }
    await this.store.putMandate(mandate)
    await this.store.updateApproval(approvalId, current => ({ ...current, status: 'approved', scope: effectiveScope, decidedAt: now, decidedBy }))
    await this.store.appendEvent(approval.ticketId, 'approval.approved', `批准 ${approval.operation}（${effectiveScope}）`)
    const assignment = ticket.activeAssignmentId ? this.store.assignment(ticket.activeAssignmentId) : undefined
    const resumable = assignment?.status === 'RUNNING' && assignment.currentSessionId
    await this.store.updateTicket(approval.ticketId, current => ({
      ...current,
      status: resumable ? 'IN_PROGRESS' : 'READY',
      blockedReason: undefined,
      revision: current.revision + 1,
      updatedAt: now,
    }))
    if (resumable && assignment?.currentSessionId) {
      await this.runtime.prompt(assignment.currentSessionId, `审批已通过：${approval.operation}。请继续执行。`, {
        ticketId: approval.ticketId,
        assignmentId: assignment.assignmentId,
        form: 'notice',
        id: `sa:notice:${approvalId}`,
      }).catch(() => undefined)
    }
    return this.detail(this.mustTicket(approval.ticketId))
  }

  mandates(ticketId?: string): MandateView[] {
    const tickets = ticketId ? [this.mustTicket(ticketId)] : this.store.tickets()
    return tickets.flatMap(ticket => this.store.mandates(ticket.ticketId)).map(item => ({ ...item }))
  }

  async grantMandate(ticketId: string, operation: string, scope: 'once' | 'session' | 'ticket', issuedBy: string): Promise<MandateView> {
    const ticket = this.mustTicket(ticketId)
    if (operation.startsWith('git:') && scope !== 'once') {
      throw new Error('Git 操作只能使用一次性授权')
    }
    const now = new Date().toISOString()
    const mandate: MandateRecord = {
      mandateId: `mandate-${ticketId}-${Date.now().toString(36)}`,
      ticketId,
      projectId: ticket.projectId,
      scope,
      operation,
      policyVersion: 1,
      issuedAt: now,
      expiresAt: scope === 'once' ? new Date(Date.now() + 60 * 60_000).toISOString() : undefined,
    }
    await this.store.putMandate(mandate)
    await this.store.appendEvent(ticketId, 'mandate.granted', `${issuedBy} 授予 ${operation}（${scope}）`)
    return { ...mandate }
  }

  async revokeMandate(mandateId: string): Promise<MandateView> {
    const mandate = this.store.mandate(mandateId)
    if (!mandate) throw new Error('授权不存在')
    const updated = await this.store.updateMandate(mandateId, current => ({ ...current, revokedAt: new Date().toISOString() }))
    await this.store.appendEvent(mandate.ticketId, 'mandate.revoked', `撤销 ${mandate.operation}`)
    return { ...updated }
  }

  async addDeliverable(ticketId: string, name: string, kind: string, path: string | undefined, sessionId: string): Promise<DeliverableView> {
    const identity = this.policy.identity(sessionId)
    if (!identity || identity.role !== 'worker' || identity.ticketId !== ticketId) throw new Error('只有本 Ticket 的 Worker Session 可以登记交付物')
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

  events(ticketId: string): EventView[] {
    return this.store.events(ticketId).map(item => ({ ...item }))
  }

  private async dispatch(ticket: TicketRecord): Promise<void> {
    const step = this.currentStep(ticket)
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
      instruction: step?.instruction || this.instruction(ticket),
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
        roleText: workerPrompt(ticket, ceiling),
      })
      this.policy.register({
        sessionId,
        ticketId: ticket.ticketId,
        assignmentId,
        agentId: agent.agentId,
        role: 'worker',
        preset: agent.preset,
      })
      const prompt = this.workerPrompt(ticket, assignmentId, agent.name)
      await this.writeArtifacts(ticket, assignmentId, prompt)
      await this.runtime.prompt(sessionId, prompt, {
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
        revision: current.revision + 1,
        updatedAt: new Date().toISOString(),
      }))
      await this.store.appendEvent(ticket.ticketId, 'assignment.started', `${agent.name}（${sessionId}）开始执行 ${ticket.stage}`)
    } catch (error) {
      await this.failDispatch(ticket, assignment, session, error)
      throw error
    }
  }

  private async relaunch(ticket: TicketRecord, assignment: AssignmentRecord, mode: 'new-session' | 'reassign' | 'resume'): Promise<void> {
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
        roleText: workerPrompt(ticket, this.policy.effectiveCeiling(policy)),
      })
      this.policy.register({ sessionId, ticketId: ticket.ticketId, assignmentId: assignment.assignmentId, agentId: agent.agentId, role: 'worker', preset: agent.preset })
      const prompt = `${this.workerPrompt(ticket, assignment.assignmentId, agent.name, mode)}\n\n这是同一 Ticket 的第 ${assignment.attempt + 1} 次执行，请继续完成未完成的工作。`
      await this.writeArtifacts(ticket, assignment.assignmentId, prompt)
      await this.runtime.prompt(sessionId, prompt, { ticketId: ticket.ticketId, assignmentId: assignment.assignmentId, form: 'assignment', id: `sa:assignment:${assignment.assignmentId}:${sessionId}` })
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

  private async relay(ticket: TicketRecord, summary: string): Promise<void> {
    try {
      const sessionId = Runtime.orchestratorSessionId(ticket.projectId, ticket.projectRoot)
      if (!this.policy.identity(sessionId)) return
      await this.runtime.prompt(sessionId, `[Ticket ${ticket.ticketId}] 执行汇报：${summary}`, {
        ticketId: ticket.ticketId,
        form: 'relay',
        id: `sa:report:${ticket.ticketId}:${Date.now().toString(36)}`,
      })
    } catch {
      // Relay is best-effort; the ticket detail remains the source of truth.
    }
  }

  private async recover(): Promise<void> {
    const now = new Date().toISOString()
    for (const ticket of this.store.tickets()) {
      if (ACTIVE_STATUSES.includes(ticket.status)) {
        let reason = '执行中断（宿主重启）'
        for (const assignment of this.store.assignments(ticket.ticketId)) {
          if (assignment.status === 'RUNNING' || assignment.status === 'DISPATCHING') {
            await this.store.updateAssignment(assignment.assignmentId, current => ({ ...current, status: 'ENDED', endReason: 'INTERRUPTED', endedAt: now })).catch(() => undefined)
            if (assignment.currentSessionId) {
              await this.store.updateSession(assignment.currentSessionId, current => ({ ...current, status: 'INTERRUPTED', endedAt: now })).catch(() => undefined)
            }
            reason = `执行中断（宿主重启，Assignment ${assignment.assignmentId}）`
          }
        }
        await this.store.updateTicket(ticket.ticketId, current => ({ ...current, status: 'BLOCKED', blockedReason: reason, revision: current.revision + 1, updatedAt: now })).catch(() => undefined)
        await this.store.appendEvent(ticket.ticketId, 'ticket.interrupted', reason)
      }
      for (const approval of this.store.approvals(ticket.ticketId)) {
        if (approval.status === 'pending') await this.store.updateApproval(approval.approvalId, current => ({ ...current, status: 'expired' })).catch(() => undefined)
      }
      for (const mandate of this.store.mandates(ticket.ticketId)) {
        if (!mandate.revokedAt) await this.store.updateMandate(mandate.mandateId, current => ({ ...current, revokedAt: now })).catch(() => undefined)
      }
    }
  }

  private activeWorkers(): number {
    return [...this.store.tickets().flatMap(ticket => this.store.assignments(ticket.ticketId))]
      .filter(assignment => assignment.status === 'RUNNING' || assignment.status === 'DISPATCHING').length
  }

  private async runsFor(ticket: TicketRecord) {
    const runLinks = ticket.links.filter(link => link.kind === 'run')
    if (!this.workbench.available() || runLinks.length === 0) return []
    const runs = await Promise.all(runLinks.map(link => this.workbench.run(link.id)))
    return runs.filter((run): run is NonNullable<typeof run> => Boolean(run))
  }

  private normalizePlan(steps: PlanStep[], goal: string, fallbackAgentId?: string): PlanStep[] {
    return (steps ?? []).map((step, index) => {
      const role: PlanRole = step.role ?? 'execute'
      const target = reviewTargetFor(step.stage)
      const agentId = step.agentId
        || (role === 'review'
          ? (target === 'requirement' ? 'agent-requirement-reviewer' : 'agent-code-reviewer')
          : STAGE_AGENT[step.stage])
        || fallbackAgentId
        || 'agent-developer'
      return {
        id: step.id || `step-${index + 1}`,
        title: step.title || step.instruction.slice(0, 60) || `执行步骤 ${index + 1}`,
        stage: step.stage,
        agentId,
        instruction: step.instruction || (role === 'review' ? REVIEW_INSTRUCTION[target] : goal),
        role,
        status: step.status ?? 'PENDING',
        dependsOn: step.dependsOn,
      }
    })
  }

  private stageSteps(ticket: TicketRecord): PlanStep[] {
    return ticket.plan.filter(step => step.stage === ticket.stage)
  }

  /** 当前阶段活跃步骤：优先 activeStepId，其次第一个未完成步骤。 */
  private currentStep(ticket: TicketRecord): PlanStep | undefined {
    const steps = this.stageSteps(ticket)
    if (ticket.activeStepId) {
      const active = steps.find(step => step.id === ticket.activeStepId)
      if (active) return active
    }
    return steps.find(step => step.status !== 'PASSED' && step.status !== 'SKIPPED')
  }

  private nextPendingStep(ticket: TicketRecord): PlanStep | undefined {
    return this.stageSteps(ticket).find(step => step.status === 'PENDING' || step.status === 'FAILED')
  }

  private async markStep(ticketId: string, stepId: string | undefined, status: PlanStep['status']): Promise<void> {
    if (!stepId) return
    await this.store.updateTicket(ticketId, current => ({
      ...current,
      plan: current.plan.map(item => item.id === stepId ? { ...item, status } : item),
      revision: current.revision + 1,
      updatedAt: new Date().toISOString(),
    })).catch(() => undefined)
  }

  /** 只统计当前阶段的审核轮次，避免跨阶段累计把返工次数算爆。 */
  private reviewRetries(ticket: TicketRecord, target: ReviewTarget): number {
    return this.store.reviews(ticket.ticketId)
      .filter(review => review.targetKind === target && review.stage === ticket.stage && review.result !== 'PASS')
      .length
  }

  /**
   * 连续两轮 NEEDS_FIX 的阻断问题指纹完全相同：说明这一轮返工没有改动被指出的内容，
   * 再派发一次执行只会重复劳动，直接停下等人工。
   */
  private repeatedFindings(ticket: TicketRecord, target: ReviewTarget): boolean {
    const reviews = this.store.reviews(ticket.ticketId)
      .filter(item => item.targetKind === target && item.stage === ticket.stage && item.result === 'NEEDS_FIX')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    if (reviews.length < 2) return false
    const [latest, previous] = reviews
    const fingerprint = findingsFingerprint(latest.findings)
    return fingerprint !== '' && fingerprint === findingsFingerprint(previous.findings)
  }

  private reviewOutcome(ticket: TicketRecord, head?: string): 'PASS' | 'NEEDS_FIX' | 'BLOCKED' | 'STALE' | 'MISSING' | undefined {
    const reviewStep = this.stageSteps(ticket).find(step => step.role === 'review')
    if (!reviewStep) return undefined
    const target = reviewTargetFor(ticket.stage)
    const review = this.store.reviews(ticket.ticketId)
      .filter(item => item.targetKind === target && item.stage === ticket.stage)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
    if (!review) return 'MISSING'
    if (review.result === 'NEEDS_FIX') return 'NEEDS_FIX'
    if (review.result === 'BLOCKED') return 'BLOCKED'
    if (target === 'code') {
      if (!review.commit || !head || review.commit !== head) return 'STALE'
      const blocking = review.findings.filter(item => ['BLOCKER', 'CRITICAL', 'MAJOR'].includes(item.severity))
      if (blocking.length > 0) return 'NEEDS_FIX'
    }
    return 'PASS'
  }

  /** 最近一轮未通过审核的阻断问题摘要，用于返工指令。 */
  private reviewFindingsBrief(ticket: TicketRecord): string {
    const target = reviewTargetFor(ticket.stage)
    const review = this.store.reviews(ticket.ticketId)
      .filter(item => item.targetKind === target && item.stage === ticket.stage && item.result !== 'PASS')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
    if (!review) return ''
    const findings = review.findings
      .filter(item => ['BLOCKER', 'CRITICAL', 'MAJOR'].includes(item.severity))
      .map(item => `[${item.severity}/${item.category}] ${item.file ? `${item.file}${item.line ? `:${item.line}` : ''} ` : ''}${item.problem}`)
      .slice(0, 8)
    return [review.summary, ...findings].filter(Boolean).join('；').slice(0, MAX_EVIDENCE_NOTE * 2)
  }

  private instruction(ticket: TicketRecord): string {
    const step = this.currentStep(ticket)
    return step?.instruction || ticket.goal
  }

  private workerPrompt(ticket: TicketRecord, assignmentId: string, agentName: string, mode?: string): string {
    const acceptance = ticket.acceptance.map(item => `- ${item.acId}: ${item.text}`).join('\n') || '- 无'
    const evidence = ticket.acceptance.map(item => `  {"acId":"${item.acId}","kind":"file|command|report|test|run","locator":"...","note":"..."}`).join(',\n')
    const instruction = this.instruction(ticket)
    const step = this.currentStep(ticket)
    const stagePlan = this.stageSteps(ticket)
      .map(item => `- [${item.status ?? 'PENDING'}] ${item.title}（${item.role ?? 'execute'}，${item.agentId}）`)
      .join('\n') || '- 无'
    const reviewBrief = this.reviewFindingsBrief(ticket)
    const reviewBlock = step?.role === 'review'
      ? [
        '',
        '【审核步骤要求】',
        `- 审核对象：${reviewTargetFor(ticket.stage) === 'requirement' ? '已落盘需求（用 dsh_superagent_read 读取需求正文与验收标准）' : '当前任务分支相对基线的代码改动'}`,
        '- 代码审核：先调用 dsh_superagent_git op="status"，op="diff"（base 传基线分支）读取改动；需要时用只读文件工具阅读上下文。',
        `- 必须调用 dsh_superagent_review 提交结构化结论：ticketId=${ticket.ticketId}, targetKind="${reviewTargetFor(ticket.stage)}", result="PASS"|"NEEDS_FIX"|"BLOCKED", summary, findings=[{severity:"BLOCKER|CRITICAL|MAJOR|MINOR|INFO",category:"FUNCTIONAL|ARCHITECTURE|QUALITY|SECURITY|TEST|MAINTAINABILITY",file,line,problem,impact,suggestion}], checks={requirement_match,architecture_match,security,test_quality}${reviewTargetFor(ticket.stage) === 'code' ? ', commit="<当前 HEAD 的完整 SHA>"' : ', artifactId="<被审需求 ID>"'}。`,
        '- 存在 BLOCKER/CRITICAL/MAJOR 问题时 result 必须是 NEEDS_FIX 或 BLOCKED，不能给 PASS。',
        '- 审核只读：不要改代码、不要提交、不要 push/merge；不要自己改 Ticket 状态。',
        '- 提交审核后调用 dsh_superagent_report 汇报 ready，summary 里写审核结论，evidence 关联审核记录。',
      ].join('\n')
      : ''
    const repairBlock = reviewBrief
      ? ['', '【上一轮审核未通过，必须修复】', reviewBrief, '修复后重新提交证据；如果本阶段还有审核步骤，会由审核 Agent 复审。'].join('\n')
      : ''
    const imported = (ticket.importedStages ?? []).length > 0
      ? (ticket.importedStages ?? []).map(item => `- ${stageLabel(item.stage)}：${item.source.kind} ${item.source.id}（${item.source.title}）${item.summary ? `｜${item.summary}` : ''}`).join('\n')
      : '- 无（从当前任务开始）'
    const prior = this.store.reports(ticket.ticketId)
      .filter(item => item.state !== 'progress')
      .slice(-2)
      .map(item => `- ${item.createdAt} ${item.state}：${item.summary}`)
      .join('\n') || '- 无'
    const origin = ticket.origin
      ? `来源：${ticket.origin.kind} ${ticket.origin.id}｜${ticket.origin.title}\n来源摘要：${ticket.origin.summary ?? '无'}`
      : '来源：用户对话'
    const stageRule = STAGE_INSTRUCTIONS[ticket.stage] ?? '按本阶段指令完成工作。'
    const retry = mode ? `\n这是同一 Ticket 的重试（${mode}），Ticket、Assignment 与阶段都不变，请接着未完成的部分继续。` : ''
    return [
      `你是开发工作台的专业执行 Agent「${agentName}」。`,
      `Ticket：${ticket.ticketId}`,
      `目标：${ticket.goal}`,
      `当前阶段：${stageLabel(ticket.stage)}（${ticket.stage}）`,
      `流程：${ticket.stages.map(item => stageLabel(item.name)).join(' → ')}`,
      `本阶段指令：${instruction}`,
      `本阶段计划：\n${stagePlan}`,
      origin,
      `已导入的历史上下文：\n${imported}`,
      `最近汇报：\n${prior}`,
      `验收标准：\n${acceptance}`,
      stageRule,
      reviewBlock,
      repairBlock,
      `工作目录：${ticket.projectRoot}`,
      '全局规则：只处理本 Ticket 范围；不启动正式测试（正式 run 必须由工程师在工作台手动启动）；Git 操作必须使用 dsh_superagent_git，禁止用 shell 直接执行 git；开发阶段按 status→branch→commit→review→push→merge 推进，push/merge 必须先获得人工审批；不做部署；高风险操作等待人工审批。',
      '完成或无法继续时，必须调用工具 dsh_superagent_report，参数包括：',
      `ticketId=${ticket.ticketId}, state="ready"|"blocked"|"failed", summary, evidence=[\n${evidence}\n], deliverables=[...], artifacts=[{"kind":"requirement|proposal|run|document|feedback|defect|ticket|text","id":"...","title":"...","moduleId":"...","path":"..."}], unresolved=[...], requestId="<唯一字符串>"。`,
      'unresolved 只填写会阻塞本次交付的问题；环境限制、范围外事项、测试留待正式 run 等非阻塞说明写进 summary，不要放进 unresolved。',
      '只有真正完成、且每个验收项都有可核查证据时才能用 state="ready"；需求/方案阶段必须用 artifacts 指向真实落盘资产。',
      retry,
    ].join('\n')
  }

  private async writeArtifacts(ticket: TicketRecord, assignmentId: string, prompt: string): Promise<void> {
    const dir = this.artifactDir(ticket)
    await mkdir(join(dir, assignmentId), { recursive: true })
    await writeFile(join(dir, 'task.md'), `# ${ticket.title}\n\n## 目标\n\n${ticket.goal}\n\n## 验收标准\n\n${ticket.acceptance.map(item => `- [ ] ${item.acId} ${item.text}`).join('\n')}\n`, 'utf8')
    await writeFile(join(dir, 'context.json'), JSON.stringify({ ticket: this.view(ticket), assignmentId }, null, 2), 'utf8')
    await writeFile(join(dir, assignmentId, 'prompt.md'), prompt, 'utf8')
  }

  private artifactDir(ticket: TicketRecord): string {
    return join(ticket.projectRoot, this.config.artifactsSubdir, ticket.ticketId)
  }

  private async requireProject(projectId: string): Promise<ProjectOption> {
    if (!projectId) throw new Error('必须显式选择项目')
    if (!this.workbench.available()) throw new Error('工作台插件不可用，无法解析项目')
    const project = await this.workbench.project(projectId)
    if (!project) throw new Error(`项目 ${projectId} 不存在或未登记`)
    return project
  }

  private mustTicket(ticketId: string): TicketRecord {
    const ticket = this.store.ticket(ticketId)
    if (!ticket) throw new Error(`Ticket ${ticketId} 不存在`)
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
    const context = contextOf(ticket)
    const pending = this.store.approvals(ticket.ticketId).filter(item => item.status === 'pending').length
    const nextAction = nextActionFor(ticket, context, { pendingApprovals: pending, gate: this.latestGate(ticket) })
    return {
      ticketId: ticket.ticketId,
      projectId: ticket.projectId,
      projectRoot: ticket.projectRoot,
      title: ticket.title,
      goal: ticket.goal,
      kind: ticket.kind,
      sourceKind: ticket.sourceKind,
      status: ticket.status,
      stage: ticket.stage,
      stages: ticket.stages,
      acceptance: ticket.acceptance,
      plan: ticket.plan,
      autonomy: ticket.autonomy,
      priority: ticket.priority,
      mode: 'async',
      attempt: ticket.attempt,
      maxAttempts: ticket.maxAttempts,
      parentTicketId: ticket.parentTicketId,
      dependsOn: ticket.dependsOn,
      activeAssignmentId: ticket.activeAssignmentId,
      activeStepId: ticket.activeStepId,
      latestEvalId: ticket.latestEvalId,
      latestDecision: ticket.latestDecision,
      revision: ticket.revision,
      createdBy: ticket.createdBy,
      createdAt: ticket.createdAt,
      updatedAt: ticket.updatedAt,
      completedAt: ticket.completedAt,
      blockedReason: ticket.blockedReason,
      links: ticket.links,
      origin: ticket.origin,
      importedStages: ticket.importedStages ?? [],
      contextStatus: context.status,
      contextMissing: context.missing,
      nextAction,
    }
  }

  private detail(ticket: TicketRecord): TicketDetailView {
    const assignments = this.store.assignments(ticket.ticketId).map(item => ({ ...item }))
    const sessions = this.store.sessions(ticket.ticketId).map(item => ({ ...item }))
    const reports = this.store.reports(ticket.ticketId).map(item => ({ ...item }))
    const evalRecord = ticket.latestEvalId ? this.store.eval(ticket.latestEvalId) : undefined
    const policy = this.store.policy(`policy-${ticket.ticketId}-1`)
    return {
      ticket: this.view(ticket),
      assignments,
      sessions,
      reports,
      eval: evalRecord ? { ...evalRecord } as EvalView : undefined,
      policy: policy ? { ...policy } : undefined,
      mandates: this.store.mandates(ticket.ticketId).map(item => ({ ...item })),
      approvals: this.store.approvals(ticket.ticketId).map(item => ({ ...item })),
      deliverables: this.store.deliverables(ticket.ticketId).map(item => ({ ...item })) as DeliverableView[],
      reviews: this.store.reviews(ticket.ticketId).map(item => ({ ...item })) as ReviewView[],
      events: this.store.events(ticket.ticketId).map(item => ({ ...item })),
      context: contextOf(ticket),
    }
  }
}

const STAGE_INSTRUCTIONS: Record<StageName, string> = {
  analysis: '分析问题与现状，确认目标、范围、风险和建议阶段；本阶段不落盘需求或方案，结论写进汇报，供建单/续接使用。',
  requirements: '使用 requirement-writing 技能，把目标写成 draft 需求：先给用户看草稿，确认后写入 workspace/docs/功能模块/requirements.yaml 与对应模块 README，status 必须是 draft，禁止把需求改成 active。写完后运行 dsh_dev_audit_project，确保 errors 为空。汇报时 artifacts 必须带 kind="requirement"、真实需求 ID、moduleId。',
  design: '基于已确认需求写技术方案：用 dsh_dev_create_proposal 新建 draft 方案（或修订 draft），关联需求，写清实施计划与影响范围；禁止修改 active 需求。写完运行 dsh_dev_audit_project。汇报时 artifacts 必须带 kind="proposal"、真实方案 ID。',
  development: '按已确认方案实现代码与文档，保持工作台资产同步；可运行只读检查与本地单元测试，但不能启动工作台正式 run。代码改完后走 Git 流程：dsh_superagent_git op="status" 查看仓库，op="branch" 切到任务分支，op="commit" 提交，op="review" 生成 diff 记录，op="push" 推送（需人工审批）。汇报时给出可核查的文件/命令证据与交付物路径。',
  testing: '编写或更新测试设计与功能用例，核对验收项；正式测试必须由工程师在工作台手动启动，只有 archiveComplete && effectivePass 的 run 才能作为通过证据，evidence.locator 用 run:<taskId>。',
  delivery: '汇总交付物、文档与验收记录，确认可交付；需要合并且已通过 review 时，用 dsh_superagent_git op="merge" 合并回基线分支（需人工审批）；不做部署，不修改已 active 的需求。',
}

const ORCHESTRATOR_PROMPT = [
  '你是开发工作台的主控 Agent，也是 SuperAgent 任务编排的协调者。',
  '用户把问题、记录或需求交给你；先判断：简单问题直接回答，不建单；研发目标需要落成 Ticket。',
  '当用户表达的是一个研发需求、但还没确认执行时，调用 dsh_superagent_draft 生成任务草稿：它会生成一张对话内任务卡，用户可以在卡上修改标题、目标和验收标准，再点「交给 Agent 执行」。不要在这时直接建单。同一个需求只生成一张草稿卡，不要在一条回复里重复调用 dsh_superagent_draft。',
  '只有用户明确说“直接建单/马上执行”，或已经确认任务卡内容时，才调用 dsh_superagent_submit：projectId 必须显式；kind 用 requirement/bug/analysis；acceptance 至少一条；stages 可省略，后端按 kind 选模板。',
  '如果用户已经提供了需求、方案、反馈或缺陷，把来源放进 origin（kind/id/title）；后端会导入历史阶段并在工作流图中显示，Worker 会拿到上下文包。',
  'Ticket 创建后由用户或自主模式启动；你用 dsh_superagent_read 跟踪阶段、汇报与 Eval，并在需要时提示用户补充上下文或审批。',
  '你不能直接启动正式测试、不能写工作台台账、不能提交或部署；所有高风险操作都需要人工审批。',
].join('\n')

function workerPrompt(ticket: TicketRecord, permission: string): string {
  return [
    '你是开发工作台 SuperAgent 的专业执行 Agent。',
    `Ticket ${ticket.ticketId}，项目 ${ticket.projectRoot}，当前阶段 ${stageLabel(ticket.stage)}。`,
    `宿主授予的权限预设：${permission}。`,
    STAGE_INSTRUCTIONS[ticket.stage] ?? '按本阶段指令完成工作。',
    '只做本 Ticket 范围的工作；不启动正式测试；Git 操作必须使用 dsh_superagent_git（status/branch/commit/review/push/merge），禁止用 shell 直接执行 git；push/merge 必须等待人工审批；不做部署。',
    '完成或阻塞时必须调用 dsh_superagent_report，需求/方案阶段用 artifacts 指向真实资产。',
  ].join('\n')
}
