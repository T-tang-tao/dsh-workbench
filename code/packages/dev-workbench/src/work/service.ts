import { createHash, randomUUID } from 'node:crypto'
import { areStepDependenciesSatisfied, assertPlanTransition, assertRunTransition, assertStepTransition, assertValidStepDag, assertWorkTransition, planCreateSchema, planDecisionSchema, planSchema, planTransitionSchema, projectWorksListSchema, runCreateSchema, runEvidenceAppendSchema, runContextConfirmSchema, runSchema, runUpdateSchema, artifactCreateSchema, artifactSchema, artifactVersionAppendSchema, artifactVersionSchema, artifactSubmitSchema, artifactDecisionStartReviewSchema, artifactDecisionResolveSchema, artifactPromotionPrepareSchema, artifactPromotionCompleteSchema, artifactDecisionSchema, artifactPromotionSchema, stepAcceptSchema, stepCreateSchema, stepSchema, stepTransitionSchema, stepUpdateSchema, workArchiveSchema, workCompletionGateSchema, workCreateSchema, workDeleteSchema, workListSchema, runPageRequestSchema, workPageRequestSchema, workProjectLinkAuditEventSchema, workProjectLinkCreateSchema, workProjectLinkSchema, workProjectUnlinkSchema, workRecordSchema, workRestoreSchema, workSchema, workTransitionSchema, workUpdateSchema, workMainControlBindSchema, workMainControlSchema } from './model.ts'
import { workArchiveBlockers, workDeleteBlockers } from '../shared/work-lifecycle.ts'
import { projectLegacyTicketLinks } from './legacy-ticket-adapter.ts'
import { projectLegacyPlans } from './legacy-plan-adapter.ts'
import { appendPlanChangeHistory, createPlanChangeHistoryEntry, isPlanDecisionCurrent } from './plan-governance.ts'
import type { LegacyPlanProjection } from './legacy-plan-adapter.ts'
import type { LegacyTicketSnapshot } from '../shared/ports.ts'
import type { Artifact, ArtifactCreateRequest, ArtifactSourceRef, ArtifactVersionAppendRequest, ArtifactDecision, ArtifactPromotion, ArtifactSubmitRequest, ArtifactDecisionStartReviewRequest, ArtifactDecisionResolveRequest, ArtifactPromotionPrepareRequest, ArtifactPromotionCompleteRequest, ArtifactPromotionRequest, Plan, PlanCreateRequest, PlanDecision, PlanTransitionRequest, ProjectWorksListRequest, Run, RunCreateRequest, RunCreateResult, RunEvidenceAppendRequest, RunContextConfirmRequest, RunPage, RunPageRequest, RunUpdateRequest, Step, StepAcceptRequest, StepCreateRequest, StepTransitionRequest, StepUpdateRequest, Work, WorkArchiveRequest, WorkCompletionGate, WorkCreateRequest, WorkCreateResult, WorkDeleteRequest, WorkDeleteResult, WorkListRequest, WorkPage, WorkPageRequest, WorkProjectAccessResolver, WorkProjectLinkCreateRequest, WorkProjectUnlinkRequest, WorkRecord, WorkRestoreRequest, WorkTransitionRequest, WorkTicketLink, WorkUpdateRequest, WorkMainControlBindRequest } from './model.ts'
import type { WorkRepositoryPort } from './repository.ts'

export class WorkServiceError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
    this.name = 'WorkServiceError'
  }
}

const hash = (value: string): string => createHash('sha256').update(value).digest('hex')

/** 写操作的串行化键：解析前的原始 workId 足够定位聚合，非法 id 之后仍会被 schema 拒绝。 */
function workKeyOf(input: unknown): string | undefined {
  const id = (input as { workId?: unknown } | null)?.workId
  return typeof id === 'string' && id.trim() ? id.trim() : undefined
}
const artifactEvidenceKinds = new Set<string>(['output', 'test_result', 'report', 'review'])
const agentEvidenceKinds = new Set<string>(['report', 'eval', 'review'])

function requiresUiBaseline(work: Work): boolean {
  const uiImpact = (work.artifacts ?? [])
    .map(artifact => ({ artifact, version: artifact.versions[artifact.versions.length - 1] }))
    .filter(item => item.version?.metadata.uiKind === 'impact')
    .sort((left, right) => right.artifact.updatedAt.localeCompare(left.artifact.updatedAt)
      || (right.version?.version ?? 0) - (left.version?.version ?? 0)
      || left.artifact.artifactId.localeCompare(right.artifact.artifactId))[0]
  const uiLevel = uiImpact?.version?.metadata.level
  return uiLevel === 'major' || uiLevel === 'new'
}

function evaluateCompletionGate(work: Work, evaluatedAt: string, uiBaselineVerified: boolean): WorkCompletionGate {
  const blockers: WorkCompletionGate['blockers'] = []
  const plans = [...(work.plans ?? [])].sort((left, right) => right.version - left.version)
  const plan = plans[0]
  const completedAt = work.statusHistory.filter(event => event.to === 'completed').at(-1)?.changedAt
  const decisionTime = work.status === 'completed' && completedAt ? Date.parse(completedAt) : Date.parse(evaluatedAt)
  const add = (code: string, message: string, stepId?: string) => blockers.push({
    code, message, ...(plan ? { planId: plan.planId } : {}), ...(stepId ? { stepId } : {}),
  })
  if (!plan) add('WORK_COMPLETION_PLAN_REQUIRED', 'Work has no Plan to complete')
  else {
    if (plan.status !== 'completed') add('WORK_COMPLETION_PLAN_INCOMPLETE', 'The latest Plan must be completed before Work can be completed')
    const steps = (work.steps ?? []).filter(step => step.planId === plan.planId)
    if (steps.length === 0) add('WORK_COMPLETION_STEPS_REQUIRED', 'The latest Plan must contain at least one Step')
    const approval = (work.planDecisions ?? []).find(decision =>
      decision.planId === plan.planId && decision.planVersion === plan.version && decision.targetRevision <= plan.revision
      && decision.decisionType === 'plan_acceptance' && decision.status === 'approved'
      && (!decision.expiresAt || Date.parse(decision.expiresAt) > decisionTime))
    if (!approval) add('WORK_COMPLETION_PLAN_NOT_APPROVED', 'The latest Plan must have an approved version-bound acceptance Decision')
    if ((work.planDecisions ?? []).some(decision => decision.planId === plan.planId && decision.status === 'pending')) {
      add('WORK_COMPLETION_DECISION_PENDING', 'The latest Plan has a pending Decision')
    }
    for (const step of steps) {
      if (step.status === 'skipped') {
        const last = step.statusHistory.at(-1)
        if (!last || last.to !== 'skipped' || last.changedBy === 'system') {
          add('WORK_COMPLETION_SKIP_NOT_AUTHORIZED', 'Skipped Step must have an explicit non-system reason', step.stepId)
        }
        continue
      }
      if (step.status !== 'succeeded') {
        add('WORK_COMPLETION_STEP_INCOMPLETE', 'Every required Step must be succeeded or explicitly skipped', step.stepId)
        continue
      }
      const acceptedRun = step.acceptedRunId
        ? (work.runs ?? []).find(run => run.runId === step.acceptedRunId && run.stepId === step.stepId)
        : undefined
      const latestRun = (work.runs ?? []).filter(run => run.stepId === step.stepId).sort((left, right) => left.attempt - right.attempt).at(-1)
      if (!acceptedRun || acceptedRun.status !== 'succeeded' || latestRun?.runId !== acceptedRun.runId) {
        add('WORK_COMPLETION_STEP_RUN_REQUIRED', 'Succeeded Step must reference its latest accepted successful Run', step.stepId)
        continue
      }
      if (['test_engine', 'python_runtime'].includes(acceptedRun.executorType) && (acceptedRun.effectivePass !== true || acceptedRun.archiveComplete !== true)) {
        add('WORK_COMPLETION_TEST_EVIDENCE_REQUIRED', 'Test Step requires a complete Python Runtime report with effectivePass=true', step.stepId)
      }
      if (['test_engine', 'python_runtime'].includes(acceptedRun.executorType) && !acceptedRun.evidenceRefs.some(item => item.kind === 'test_result')) {
        add('WORK_COMPLETION_TEST_REPORT_REQUIRED', 'Test Step requires a retained Python Runtime test_result EvidenceRef', step.stepId)
      }
      if (step.expectedArtifacts.length > 0 && acceptedRun.evidenceRefs.filter(item => artifactEvidenceKinds.has(item.kind)).length < step.expectedArtifacts.length) {
        add('WORK_COMPLETION_ARTIFACT_EVIDENCE_REQUIRED', 'Step declares expected artifacts but its accepted Run has no output/report evidence', step.stepId)
      }
      for (const expected of step.expectedArtifacts) {
        const acceptedArtifact = (work.artifacts ?? []).some(item =>
          item.stepId === step.stepId && item.status === 'accepted'
          && (item.title.toLocaleLowerCase() === expected.toLocaleLowerCase() || item.type === expected))
        if (!acceptedArtifact) add('WORK_COMPLETION_ARTIFACT_NOT_ACCEPTED', 'Step requires an Artifact with accepted status: ' + expected, step.stepId)
      }
      if (acceptedRun.executorType === 'agent' && !acceptedRun.evidenceRefs.some(item => agentEvidenceKinds.has(item.kind))) {
        add('WORK_COMPLETION_AGENT_REVIEW_REQUIRED', 'Agent success requires report, eval or review evidence before Step acceptance', step.stepId)
      }
      if (acceptedRun.executorType !== 'agent' && acceptedRun.executorType !== 'test_engine' && acceptedRun.evidenceRefs.length === 0) {
        add('WORK_COMPLETION_EVIDENCE_REQUIRED', 'Accepted Step Run must retain at least one EvidenceRef', step.stepId)
      }
    }
  }
  if ((work.artifactDecisions ?? []).some(decision => decision.status === 'pending')) {
    add('WORK_COMPLETION_ARTIFACT_DECISION_PENDING', 'Work has a pending Artifact review Decision')
  }
  if ((work.artifactPromotions ?? []).some(promotion => promotion.status !== 'succeeded')) {
    add('WORK_COMPLETION_ARTIFACT_PROMOTION_INCOMPLETE', 'A requested Project Asset promotion has not completed successfully')
  }
  // UI 设计工作台：major/new 的 Work 必须有已接受的设计基线；没有 impact 记录的 Work 不受影响。
  // 取最新一条 impact：updatedAt 倒序后取首项（此前 sort 倒序再 .at(-1) 实际取到最旧记录）。
  // updatedAt 相同时按版本号、再按 artifactId 兜底，保证门禁结果稳定。
  if (requiresUiBaseline(work)) {
    if (!(work.artifacts ?? []).some(artifact => artifact.status === 'accepted' && artifact.versions[artifact.versions.length - 1]?.metadata.uiKind === 'prototype')) {
      add('ui-baseline-required', 'major/new UI work requires an accepted design baseline before completion')
    } else if (!uiBaselineVerified) {
      add('ui-baseline-integrity-required', 'Accepted UI baseline files changed or cannot be verified; review a new design version')
    }
  }
  if (!['in_progress', 'completed'].includes(work.status)) add('WORK_COMPLETION_STATUS_INVALID', 'Work must be in_progress before it can be completed')
  return workCompletionGateSchema.parse({
    workId: work.workId, workRevision: work.revision, canComplete: blockers.length === 0, blockers, evaluatedAt,
  })
}



/** 排序键：updatedAt 倒序 + workId 正序，保证翻页稳定且不重复。 */
function compareWorkRows(left: WorkRecord, right: WorkRecord): number {
  return right.updatedAt.localeCompare(left.updatedAt) || left.workId.localeCompare(right.workId)
}

function workSearchText(record: WorkRecord): string {
  return [record.title, record.goal, record.description, record.workId, record.owner ?? '', ...record.labels,
    ...record.projectLinks.map(link => link.projectId)].join(' ').toLocaleLowerCase()
}

function encodeWorkCursor(record: WorkRecord): string {
  return Buffer.from(JSON.stringify([record.updatedAt, record.workId]), 'utf8').toString('base64url')
}

function decodeWorkCursor(cursor?: string): { updatedAt: string; workId: string } | undefined {
  if (!cursor) return undefined
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown
    if (!Array.isArray(parsed) || parsed.length !== 2) throw new Error('bad cursor')
    const [updatedAt, workId] = parsed as [unknown, unknown]
    if (typeof updatedAt !== 'string' || typeof workId !== 'string' || !updatedAt || !workId) throw new Error('bad cursor')
    return { updatedAt, workId }
  } catch {
    throw new WorkServiceError('WORK_INVALID_CURSOR', 'Work list cursor is invalid')
  }
}

function isAfterCursor(record: WorkRecord, cursor: { updatedAt: string; workId: string }): boolean {
  const order = record.updatedAt.localeCompare(cursor.updatedAt)
  if (order !== 0) return order < 0
  return record.workId.localeCompare(cursor.workId) > 0
}

function encodeRunCursor(run: Run): string {
  return Buffer.from(JSON.stringify([run.createdAt, run.runId]), 'utf8').toString('base64url')
}

function decodeRunCursor(cursor: string): { createdAt: string; runId: string } {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown
    if (!Array.isArray(parsed) || parsed.length !== 2) throw new Error('bad cursor')
    const [createdAt, runId] = parsed as [unknown, unknown]
    if (typeof createdAt !== 'string' || typeof runId !== 'string' || !createdAt || !runId) throw new Error('bad cursor')
    return { createdAt, runId }
  } catch {
    throw new WorkServiceError('WORK_INVALID_CURSOR', 'Run history cursor is invalid')
  }
}

/** Run 历史按创建时间倒序；同一毫秒用 runId 定序，避免翻页重复或漏项。 */
function isRunAfterCursor(run: Run, cursor: { createdAt: string; runId: string }): boolean {
  const order = run.createdAt.localeCompare(cursor.createdAt)
  if (order !== 0) return order < 0
  return run.runId.localeCompare(cursor.runId) < 0
}

function publicWork(record: WorkRecord): Work {
  const { creationKeyHash: _key, creationPayloadHash: _payload, ...work } = record
  // Older Work rows predate statusHistory and projectLinkHistory; schema defaults both to empty audit trails.
  return structuredClone(workSchema.parse({ ...work, statusHistory: work.statusHistory ?? [] }))
}

/** Work application services serialize writes and use storage CAS for revision-checked updates. */
export class WorkService {
  private queue: Promise<unknown> = Promise.resolve()
  private readonly keyedQueues = new Map<string, Promise<unknown>>()

  constructor(
    private readonly repository: WorkRepositoryPort,
    private readonly now: () => string = () => new Date().toISOString(),
    private readonly projectExists: (projectId: string) => Promise<boolean> = async () => true,
    private readonly legacyTickets: () => Promise<LegacyTicketSnapshot[]> = async () => [],
    private readonly projectAccess: WorkProjectAccessResolver = async () => true,
    private readonly verifyUiBaseline: (work: Work) => Promise<boolean> = async () => false,
  ) {}

  private async hasProjectAccess(projectId: string, actorId: string, action: 'read' | 'link' | 'unlink'): Promise<boolean> {
    return this.projectAccess({ actorId, projectId, action })
  }

  private async requireProjectAccess(projectId: string, actorId: string, action: 'read' | 'link' | 'unlink'): Promise<void> {
    if (!await this.hasProjectAccess(projectId, actorId, action)) {
      throw new WorkServiceError('WORK_PROJECT_ACCESS_DENIED', `Project access denied for ${action}: ${projectId}`)
    }
  }

  /**
   * 同一 Work 的写操作必须串行（否则读-改-写会丢更新），不同 Work 之间没有共享状态，
   * 不能互相排队。只有不落在具体 Work 上的写操作（创建、幂等键查重）才走全局队列。
   */
  private serial<T>(action: () => Promise<T>, key?: string): Promise<T> {
    if (!key) {
      const result = this.queue.then(action)
      this.queue = result.catch(() => undefined)
      return result
    }
    const previous = this.keyedQueues.get(key) ?? Promise.resolve()
    const tail = previous.then(action)
    const settled = tail.catch(() => undefined)
    this.keyedQueues.set(key, settled)
    void settled.then(() => { if (this.keyedQueues.get(key) === settled) this.keyedQueues.delete(key) })
    return tail
  }

  /** 归档 Work 只允许恢复或删除；CAS 回调内检查，避免读到旧 revision 后绕过。 */
  private updateRecord(workId: string, updater: (current: WorkRecord) => WorkRecord, options: { allowArchived?: boolean } = {}): Promise<WorkRecord> {
    return this.repository.update(workId, stored => {
      if (stored.archivedAt && !options.allowArchived) throw new WorkServiceError('WORK_ARCHIVED', 'Work 已归档，只能恢复或删除：' + workId)
      return updater(stored)
    })
  }

  /**
   * actorId 必须来自 Host 的可信调用身份，不能用请求体里的 createdBy。
   * createdBy 是业务数据，历史调用方仍在传，但它不再参与授权判定，也不决定审计主体。
   */
  async create(input: WorkCreateRequest, actorId = 'user'): Promise<WorkCreateResult> {
    return this.serial(async () => {
      const request = workCreateSchema.parse(input)
      const actor = actorId.trim() || 'user'
      const data = {
        title: request.title,
        goal: request.goal,
        description: request.description ?? '',
        priority: request.priority ?? 'normal',
        origin: request.origin ?? { kind: 'manual', entry: 'global' },
        createdBy: actor,
        labels: request.labels ?? [],
        ...(request.dueAt ? { dueAt: request.dueAt } : {}),
        ...(request.owner ? { owner: request.owner } : {}),
      }
      const creationKeyHash = hash(request.idempotencyKey)
      const creationPayloadHash = hash(JSON.stringify(data))
      const existing = this.repository.findByCreationKeyHash(creationKeyHash)
      if (existing) {
        if (existing.creationPayloadHash !== creationPayloadHash) {
          throw new WorkServiceError('WORK_IDEMPOTENCY_CONFLICT', 'Idempotency key was already used with a different Work payload')
        }
        return { work: publicWork(existing), replayed: true }
      }

      const sourceRef = request.origin?.sourceRef
      if (sourceRef && !await this.projectExists(sourceRef.projectId)) {
        throw new WorkServiceError('WORK_PROJECT_NOT_FOUND', 'Source Project is not registered or accessible: ' + sourceRef.projectId)
      }
      if (sourceRef) await this.requireProjectAccess(sourceRef.projectId, data.createdBy, 'link')
      // 工作首页只选了项目上下文、没有来源资产：把该项目作为来源关联写进 Work，否则页面显示「未关联项目」。
      const originProjectId = !sourceRef && request.origin?.sourceType === 'project' ? (request.origin.sourceId || '').trim() : ''
      if (originProjectId && !await this.projectExists(originProjectId)) {
        throw new WorkServiceError('WORK_PROJECT_NOT_FOUND', 'Origin Project is not registered or accessible: ' + originProjectId)
      }
      if (originProjectId) await this.requireProjectAccess(originProjectId, data.createdBy, 'link')
      const at = this.now()
      const workId = randomUUID()
      const linkedProjectId = sourceRef?.projectId ?? originProjectId
      const sourceLink = linkedProjectId ? workProjectLinkSchema.parse({
        linkId: randomUUID(),
        workId,
        projectId: linkedProjectId,
        relationType: 'source',
        isPrimary: false,
        linkedAt: at,
        linkedBy: data.createdBy,
        revision: 1,
      }) : undefined
      const projectLinks = sourceLink ? [sourceLink] : []
      const projectLinkHistory = sourceLink ? [workProjectLinkAuditEventSchema.parse({
        eventId: randomUUID(), workId, projectId: sourceLink.projectId, linkId: sourceLink.linkId,
        action: 'linked', relationType: sourceLink.relationType, isPrimary: sourceLink.isPrimary,
        actorId: data.createdBy, occurredAt: at, reason: 'Work 来源 Project 关联', revision: 1,
      })] : []
      const record = workRecordSchema.parse({
        workId,
        ...data,
        status: 'draft',
        projectLinks,
        projectLinkHistory,
        createdAt: at,
        updatedAt: at,
        revision: 1,
        statusHistory: [{
          eventId: randomUUID(),
          from: null,
          to: 'draft',
          reason: '创建 Work',
          changedBy: data.createdBy,
          changedAt: at,
          revision: 1,
        }],
        creationKeyHash,
        creationPayloadHash,
      })
      await this.repository.put(record)
      return { work: publicWork(record), replayed: false }
    }, workKeyOf(input))
  }

  /**
   * 服务端过滤 + 游标分页。旧 list() 保留给既有调用方，语义不变；
   * 页面用 listPage()，超过一页的 Work 也能被搜索到。
   */
  async listPage(input: WorkPageRequest = {}, actorId = 'user'): Promise<WorkPage> {
    const request = workPageRequestSchema.parse(input)
    const limit = request.limit ?? 50
    if (request.projectId) {
      if (!await this.projectExists(request.projectId)) throw new WorkServiceError('WORK_PROJECT_NOT_FOUND', 'Project is not registered or accessible: ' + request.projectId)
      await this.requireProjectAccess(request.projectId, actorId, 'read')
    }
    // A scoped search uses the original Work records and the same project ACL.
    // Do not return a full multi-project Work if any of its linked projects are not readable.
    const access = new Map<string, Promise<boolean>>()
    if (request.projectId) access.set(request.projectId, Promise.resolve(true))
    const readable = (id: string): Promise<boolean> => {
      let pending = access.get(id)
      if (!pending) { pending = this.projectExists(id).then(exists => exists && this.hasProjectAccess(id, actorId, 'read')); access.set(id,pending) }
      return pending
    }
    const needle = request.query?.toLocaleLowerCase()
    const cursor = decodeWorkCursor(request.cursor)
    const candidates = this.repository.all()
      .filter(record => !request.projectId || record.projectLinks.some(link => link.projectId === request.projectId))
      .filter(record => request.includeArchived === true || !record.archivedAt)
      .filter(record => !request.status || record.status === request.status)
      .filter(record => !request.priority || record.priority === request.priority)
      .filter(record => !needle || (request.queryMode === 'title-id' ? `${record.title} ${record.workId}`.toLocaleLowerCase() : workSearchText(record)).includes(needle))
    const matched = (request.projectId ? (await Promise.all(candidates.map(async record =>
      (await Promise.all(record.projectLinks.map(link => readable(link.projectId)))).every(Boolean) ? record : undefined
    ))).filter((row): row is WorkRecord => Boolean(row)) : candidates).sort(compareWorkRows)
    const remaining = cursor ? matched.filter(record => isAfterCursor(record, cursor)) : matched
    const page = remaining.slice(0, limit)
    const hasMore = remaining.length > limit
    const last = page[page.length - 1]
    let executionLinks: WorkTicketLink[] | undefined
    let executionLinksUnavailable = false
    if (request.includeExecutionLinks) {
      try {
        const snapshots = (await this.legacyTickets()).filter(ticket => !request.projectId || ticket.projectId === request.projectId)
        const readableTickets = (await Promise.all(snapshots.map(async ticket => await readable(ticket.projectId) ? ticket : undefined))).filter((row): row is LegacyTicketSnapshot => Boolean(row))
        executionLinks = page.flatMap(record => projectLegacyTicketLinks(publicWork(record), readableTickets).filter(link => link.matchKind !== 'shared_origin'))
      } catch { executionLinksUnavailable = true }
    }
    return {
      ...(executionLinks ? { executionLinks } : {}),
      ...(executionLinksUnavailable ? { executionLinksUnavailable } : {}),
      items: page.map(publicWork),
      total: matched.length,
      hasMore,
      ...(hasMore && last ? { nextCursor: encodeWorkCursor(last) } : {}),
    }
  }

  async get(workId: string): Promise<Work | null> {
    const id = String(workId ?? '').trim()
    if (!id) throw new WorkServiceError('WORK_INVALID_ID', 'workId is required')
    // 单 Work 视图给出热窗口；完整历史走 listRuns / listRunsPage（归档表合并）。
    const record = this.repository.get(id)
    return record ? publicWork(record) : null
  }

  async list(input: WorkListRequest = {}): Promise<Work[]> {
    const request = workListSchema.parse(input)
    return this.repository.all()
      .filter(record => request.includeArchived === true || !record.archivedAt)
      .filter(record => !request.status || record.status === request.status)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.createdAt.localeCompare(a.createdAt))
      .slice(0, request.limit ?? 50)
      .map(publicWork)
  }

  async update(input: WorkUpdateRequest): Promise<Work> {
    return this.serial(async () => {
      const request = workUpdateSchema.parse(input)
      const current = this.full(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      if (current.revision !== request.expectedRevision) {
        throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedRevision + ', current ' + current.revision)
      }

      const updated = await this.updateRecord(request.workId, stored => {
        if (stored.revision !== request.expectedRevision) {
          throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedRevision + ', current ' + stored.revision)
        }
        const next: Record<string, unknown> = {
          ...stored,
          updatedAt: this.now(),
          revision: stored.revision + 1,
        }
        for (const key of ['title', 'goal', 'description', 'priority', 'labels'] as const) {
          if (request[key] !== undefined) next[key] = request[key]
        }
        if (Object.hasOwn(request, 'dueAt')) {
          if (request.dueAt === null) delete next.dueAt
          else next.dueAt = request.dueAt
        }
        if (Object.hasOwn(request, 'owner')) {
          if (request.owner === null) delete next.owner
          else next.owner = request.owner
        }
        return workRecordSchema.parse(next)
      })
      return publicWork(updated)
    }, workKeyOf(input))
  }

  /** Bind or refresh the SuperAgent main-control session; binding is not a Work status change. */
  async bindMainControl(input: WorkMainControlBindRequest, changedBy = 'user'): Promise<Work> {
    return this.serial(async () => {
      const request = workMainControlBindSchema.parse(input)
      const current = this.full(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      if (current.revision !== request.expectedRevision) {
        throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedRevision + ', current ' + current.revision)
      }
      if (current.archivedAt) throw new WorkServiceError('WORK_ARCHIVED', 'Work 已归档，不能绑定主控：' + request.workId)
      if (request.projectId && !current.projectLinks.some(link => link.projectId === request.projectId)) {
        throw new WorkServiceError('WORK_PROJECT_NOT_FOUND', 'Main-control project is not linked to the Work: ' + request.projectId)
      }
      const existing = current.mainControl
      if (existing && existing.sessionId === request.sessionId && existing.workspaceRoot === request.workspaceRoot && existing.projectId === request.projectId) {
        return publicWork(current)
      }
      const at = this.now()
      const updated = await this.updateRecord(request.workId, stored => {
        if (stored.revision !== request.expectedRevision) {
          throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedRevision + ', current ' + stored.revision)
        }
        const mainControl = workMainControlSchema.parse({
          sessionId: request.sessionId,
          workspaceRoot: request.workspaceRoot,
          ...(request.projectId ? { projectId: request.projectId } : {}),
          boundAt: at,
          boundBy: request.boundBy ?? changedBy,
        })
        return workRecordSchema.parse({ ...stored, mainControl, updatedAt: at, revision: stored.revision + 1 })
      })
      return publicWork(updated)
    }, workKeyOf(input))
  }

  private artifactSources(work: WorkRecord, stepId: string | undefined, runId: string | undefined, explicit: ArtifactSourceRef[]): ArtifactSourceRef[] {
    const step = stepId ? work.steps.find(item => item.stepId === stepId) : undefined
    const run = runId ? work.runs.find(item => item.runId === runId) : undefined
    const automatic: ArtifactSourceRef[] = [
      { sourceType: 'work', sourceId: work.workId, sourceRevision: String(work.revision), locator: `work://${work.workId}` },
      ...(step ? [{ sourceType: 'step' as const, sourceId: step.stepId, sourceRevision: String(step.revision), locator: `work://${work.workId}/steps/${step.stepId}` }] : []),
      ...(run ? [{ sourceType: 'run' as const, sourceId: run.runId, sourceRevision: String(run.revision), locator: `work://${work.workId}/runs/${run.runId}` }] : []),
      ...(run?.contextManifest ? [{
        sourceType: 'context_manifest' as const, sourceId: run.contextManifest.contextId,
        sourceRevision: run.contextManifest.assembledAt,
        locator: `work://${work.workId}/runs/${run.runId}/context`,
      }] : []),
    ]
    const refs = new Map<string, ArtifactSourceRef>()
    for (const source of [...automatic, ...explicit]) {
      const key = source.sourceType + ':' + source.sourceId
      const previous = refs.get(key)
      if (previous && JSON.stringify(previous) !== JSON.stringify(source)) {
        throw new WorkServiceError('WORK_ARTIFACT_SOURCE_CONFLICT', 'Artifact source reference conflicts with its authoritative Work / Step / Run reference: ' + key)
      }
      refs.set(key, source)
    }
    return [...refs.values()]
  }

  private async validateArtifactAssociations(work: WorkRecord, stepId: string | undefined, runId: string | undefined, sourceRefs: ArtifactSourceRef[]): Promise<void> {
    const step = stepId ? work.steps.find(item => item.stepId === stepId) : undefined
    if (stepId && !step) throw new WorkServiceError('WORK_ARTIFACT_STEP_NOT_FOUND', 'Artifact Step not found: ' + stepId)
    const run = runId ? work.runs.find(item => item.runId === runId) : undefined
    if (runId && !run) throw new WorkServiceError('WORK_ARTIFACT_RUN_NOT_FOUND', 'Artifact Run not found: ' + runId)
    if (run && stepId && run.stepId !== stepId) throw new WorkServiceError('WORK_ARTIFACT_RUN_STEP_MISMATCH', 'Artifact Run must belong to the selected Step')
    for (const source of sourceRefs) {
      if (source.sourceType === 'step' && !work.steps.some(item => item.stepId === source.sourceId)) throw new WorkServiceError('WORK_ARTIFACT_SOURCE_NOT_FOUND', 'Artifact Step source not found: ' + source.sourceId)
      if (source.sourceType === 'run' && !work.runs.some(item => item.runId === source.sourceId)) throw new WorkServiceError('WORK_ARTIFACT_SOURCE_NOT_FOUND', 'Artifact Run source not found: ' + source.sourceId)
      if (source.sourceType === 'context_manifest' && !work.runs.some(item => item.contextManifest?.contextId === source.sourceId)) throw new WorkServiceError('WORK_ARTIFACT_SOURCE_NOT_FOUND', 'Artifact Context Manifest source not found: ' + source.sourceId)
      if (source.sourceType === 'artifact' && !work.artifacts.some(item => item.artifactId === source.sourceId)) throw new WorkServiceError('WORK_ARTIFACT_SOURCE_NOT_FOUND', 'Artifact source not found: ' + source.sourceId)
      if (source.sourceType === 'project_asset') {
        if (!work.projectLinks.some(link => link.projectId === source.projectId)) throw new WorkServiceError('WORK_ARTIFACT_PROJECT_NOT_LINKED', 'Artifact Project Asset source must belong to a Project linked to this Work')
        if (!await this.projectExists(source.projectId!)) throw new WorkServiceError('WORK_ARTIFACT_PROJECT_ACCESS_DENIED', 'Artifact Project Asset source is not registered in the current workspace')
      }
      if (source.sourceType === 'work' && source.sourceId !== work.workId) throw new WorkServiceError('WORK_ARTIFACT_SOURCE_SCOPE', 'Artifact Work source must match the owning Work')
    }
  }

  async listArtifacts(workId: string, stepId?: string, runId?: string): Promise<Artifact[]> {
    const work = await this.get(workId)
    if (!work) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + workId)
    if (stepId && !work.steps.some(step => step.stepId === stepId)) throw new WorkServiceError('WORK_STEP_NOT_FOUND', 'Step not found: ' + stepId)
    if (runId && !work.runs.some(run => run.runId === runId)) throw new WorkServiceError('WORK_RUN_NOT_FOUND', 'Run not found: ' + runId)
    return (work.artifacts ?? [])
      .filter(artifact => (!stepId || artifact.stepId === stepId) &&
        (!runId || artifact.versions.some(version => version.runId === runId)))
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
  }

  async getArtifact(workId: string, artifactId: string): Promise<Artifact | null> {
    const work = await this.get(workId)
    if (!work) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + workId)
    return work.artifacts.find(artifact => artifact.artifactId === artifactId) ?? null
  }

  /** Create metadata for a Work-owned Artifact; payload bytes remain in the source system. */
  async createArtifact(input: ArtifactCreateRequest, createdBy = 'user'): Promise<Artifact> {
    return this.serial(async () => {
      const request = artifactCreateSchema.parse(input)
      const current = this.full(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      const { expectedWorkRevision: _expectedWorkRevision, idempotencyKey: _idempotencyKey, ...payload } = request
      const payloadHash = hash(JSON.stringify(payload))
      const existing = (current.artifacts ?? []).find(item => item.idempotencyKey === request.idempotencyKey)
      if (existing) {
        if (existing.idempotencyPayloadHash !== payloadHash) throw new WorkServiceError('WORK_ARTIFACT_IDEMPOTENCY_CONFLICT', 'Artifact idempotency key was reused with a different payload')
        return existing
      }
      if (current.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedWorkRevision + ', current ' + current.revision)
      const associatedRun = request.runId ? current.runs.find(item => item.runId === request.runId) : undefined
      const stepId = request.stepId ?? associatedRun?.stepId
      if (['completed', 'canceled'].includes(current.status)) throw new WorkServiceError('WORK_ARTIFACT_WORK_TERMINAL', 'Cannot create an Artifact for a completed or canceled Work')
      await this.validateArtifactAssociations(current, stepId, request.runId, request.sourceRefs)
      if (request.supersedesArtifactId) {
        const previous = current.artifacts.find(item => item.artifactId === request.supersedesArtifactId)
        if (!previous) throw new WorkServiceError('WORK_ARTIFACT_SUPERSEDES_NOT_FOUND', 'Artifact to supersede was not found')
        if (previous.type !== request.type) throw new WorkServiceError('WORK_ARTIFACT_SUPERSEDES_TYPE', 'A superseding Artifact must retain the previous Artifact type')
        if (!['accepted', 'rejected'].includes(previous.status)) throw new WorkServiceError('WORK_ARTIFACT_SUPERSEDES_STATUS', 'A successor can only be created for an accepted or rejected Artifact')
      }
      const at = this.now()
      const supersededSource: ArtifactSourceRef[] = request.supersedesArtifactId ? [{ sourceType: 'artifact', sourceId: request.supersedesArtifactId, sourceRevision: String(current.artifacts.find(item => item.artifactId === request.supersedesArtifactId)!.revision), locator: `work://${request.workId}/artifacts/${request.supersedesArtifactId}` }] : []
      const refs = this.artifactSources(current, stepId, request.runId, [...supersededSource, ...request.sourceRefs])
      const version = artifactVersionSchema.parse({
        version: 1, locator: request.locator,
        ...(request.mediaType ? { mediaType: request.mediaType } : {}),
        ...(request.checksum ? { checksum: request.checksum } : {}),
        sourceRefs: refs, ...(request.runId ? { runId: request.runId } : {}),
        status: 'generated', createdAt: at, createdBy, metadata: request.metadata,
      })
      const artifact = artifactSchema.parse({
        artifactId: randomUUID(), workId: request.workId, workRevision: current.revision + 1,
        ...(stepId ? { stepId } : {}),
        type: request.type, title: request.title, status: 'generated',
        latestVersion: 1, versions: [version],
        ...(request.supersedesArtifactId ? { supersedesArtifactId: request.supersedesArtifactId } : {}),
        createdAt: at, createdBy, updatedAt: at, revision: 1,
        idempotencyKey: request.idempotencyKey, idempotencyPayloadHash: payloadHash,
      })
      let replayed: Artifact | undefined
      const updated = await this.updateRecord(request.workId, stored => {
        const duplicate = stored.artifacts.find(item => item.idempotencyKey === request.idempotencyKey)
        if (duplicate) {
          if (duplicate.idempotencyPayloadHash !== payloadHash) throw new WorkServiceError('WORK_ARTIFACT_IDEMPOTENCY_CONFLICT', 'Artifact idempotency key was reused with a different payload')
          replayed = duplicate
          return stored
        }
        if (stored.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedWorkRevision + ', current ' + stored.revision)
        return workRecordSchema.parse({
          ...stored, artifacts: [...stored.artifacts, artifact],
          updatedAt: at, revision: stored.revision + 1,
        })
      })
      return replayed ?? (updated.artifacts.find(item => item.artifactId === artifact.artifactId) ?? artifact)
    }, workKeyOf(input))
  }

  /** Append a new immutable version; the previous locator and checksum are never overwritten. */
  async appendArtifactVersion(input: ArtifactVersionAppendRequest, createdBy = 'user'): Promise<Artifact> {
    return this.serial(async () => {
      const request = artifactVersionAppendSchema.parse(input)
      const current = this.full(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      const artifact = current.artifacts.find(item => item.artifactId === request.artifactId)
      if (!artifact) throw new WorkServiceError('WORK_ARTIFACT_NOT_FOUND', 'Artifact not found: ' + request.artifactId)
      const { expectedWorkRevision: _expectedWorkRevision, expectedArtifactRevision: _expectedArtifactRevision, idempotencyKey: _idempotencyKey, ...payload } = request
      const payloadHash = hash(JSON.stringify(payload))
      const existingVersion = artifact.versions.find(version => version.idempotencyKey === request.idempotencyKey)
      if (existingVersion) {
        if (existingVersion.idempotencyPayloadHash !== payloadHash) throw new WorkServiceError('WORK_ARTIFACT_VERSION_IDEMPOTENCY_CONFLICT', 'Artifact version idempotency key was reused with a different payload')
        return artifact
      }
      if (current.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedWorkRevision + ', current ' + current.revision)
      if (artifact.revision !== request.expectedArtifactRevision) throw new WorkServiceError('WORK_ARTIFACT_REVISION_CONFLICT', 'Artifact revision conflict: expected ' + request.expectedArtifactRevision + ', current ' + artifact.revision)
      if (['accepted', 'archived', 'superseded', 'under_review', 'submitted'].includes(artifact.status)) throw new WorkServiceError('WORK_ARTIFACT_VERSION_LOCKED', 'Artifact cannot be versioned while submitted, under review, archived or superseded')
      if (artifact.versions.some(version => version.locator === request.locator)) throw new WorkServiceError('WORK_ARTIFACT_LOCATOR_REUSED', 'A new Artifact version must use a new immutable locator; do not overwrite a prior version in place')
      if (['completed', 'canceled'].includes(current.status)) throw new WorkServiceError('WORK_ARTIFACT_WORK_TERMINAL', 'Cannot append an Artifact version for a completed or canceled Work')
      await this.validateArtifactAssociations(current, artifact.stepId, request.runId, request.sourceRefs)
      const at = this.now()
      const refs = this.artifactSources(current, artifact.stepId, request.runId, request.sourceRefs)
      const version = artifactVersionSchema.parse({
        version: artifact.latestVersion + 1, locator: request.locator,
        ...(request.mediaType ? { mediaType: request.mediaType } : {}),
        ...(request.checksum ? { checksum: request.checksum } : {}),
        sourceRefs: refs, ...(request.runId ? { runId: request.runId } : {}),
        status: 'generated', createdAt: at, createdBy,
        idempotencyKey: request.idempotencyKey, idempotencyPayloadHash: payloadHash,
        metadata: request.metadata,
      })
      const nextArtifact = artifactSchema.parse({
        ...artifact, workRevision: current.revision + 1, status: 'generated', latestVersion: version.version,
        versions: [...artifact.versions, version], updatedAt: at, revision: artifact.revision + 1,
      })
      let replayed: Artifact | undefined
      const updated = await this.updateRecord(request.workId, stored => {
        const currentArtifact = stored.artifacts.find(item => item.artifactId === request.artifactId)
        if (!currentArtifact) throw new WorkServiceError('WORK_ARTIFACT_NOT_FOUND', 'Artifact not found: ' + request.artifactId)
        const duplicate = currentArtifact.versions.find(item => item.idempotencyKey === request.idempotencyKey)
        if (duplicate) {
          if (duplicate.idempotencyPayloadHash !== payloadHash) throw new WorkServiceError('WORK_ARTIFACT_VERSION_IDEMPOTENCY_CONFLICT', 'Artifact version idempotency key was reused with a different payload')
          replayed = currentArtifact
          return stored
        }
        if (stored.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedWorkRevision + ', current ' + stored.revision)
        if (currentArtifact.revision !== request.expectedArtifactRevision) throw new WorkServiceError('WORK_ARTIFACT_REVISION_CONFLICT', 'Artifact revision conflict: expected ' + request.expectedArtifactRevision + ', current ' + currentArtifact.revision)
        return workRecordSchema.parse({
          ...stored,
          artifacts: stored.artifacts.map(item => item.artifactId === request.artifactId ? nextArtifact : item),
          updatedAt: at, revision: stored.revision + 1,
        })
      })
      return replayed ?? (updated.artifacts.find(item => item.artifactId === request.artifactId) ?? nextArtifact)
    }, workKeyOf(input))
  }

  /** Submit the latest generated Artifact version for explicit human review. */
  async submitArtifact(input: ArtifactSubmitRequest, requestedBy = 'user'): Promise<ArtifactDecision> {
    return this.serial(async () => {
      const request = artifactSubmitSchema.parse(input)
      const current = this.full(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      const { expectedWorkRevision: _workRevision, expectedArtifactRevision: _artifactRevision, idempotencyKey: _key, ...payload } = request
      const payloadHash = hash(JSON.stringify(payload))
      const existing = current.artifactDecisions.find(item => item.idempotencyKey === request.idempotencyKey)
      if (existing) {
        if (existing.idempotencyPayloadHash !== payloadHash) throw new WorkServiceError('WORK_ARTIFACT_DECISION_IDEMPOTENCY_CONFLICT', 'Artifact submission key was reused with a different payload')
        return existing
      }
      if (current.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict')
      const artifact = current.artifacts.find(item => item.artifactId === request.artifactId)
      if (!artifact) throw new WorkServiceError('WORK_ARTIFACT_NOT_FOUND', 'Artifact not found')
      if (artifact.revision !== request.expectedArtifactRevision) throw new WorkServiceError('WORK_ARTIFACT_REVISION_CONFLICT', 'Artifact revision conflict')
      const pendingReview = current.artifactDecisions.find(item => item.artifactId === artifact.artifactId && item.artifactVersion === request.artifactVersion && item.decisionType === 'artifact_review' && item.status === 'pending')
      if (pendingReview) throw new WorkServiceError('WORK_ARTIFACT_REVIEW_ALREADY_PENDING', 'This Artifact version already has a pending review Decision')
      if (artifact.latestVersion !== request.artifactVersion || artifact.status !== 'generated') {
        throw new WorkServiceError('WORK_ARTIFACT_NOT_SUBMITTABLE', 'Only the latest generated Artifact version can be submitted for review')
      }
      if (['completed', 'canceled'].includes(current.status)) throw new WorkServiceError('WORK_ARTIFACT_WORK_TERMINAL', 'Cannot submit an Artifact for a completed or canceled Work')
      const at = this.now()
      const decision = artifactDecisionSchema.parse({
        decisionId: randomUUID(), workId: request.workId, artifactId: artifact.artifactId,
        artifactRevision: artifact.revision + 1, artifactVersion: request.artifactVersion,
        decisionType: 'artifact_review', status: 'pending', requestedBy,
        rationale: request.rationale, policyRevision: 1, idempotencyKey: request.idempotencyKey,
        idempotencyPayloadHash: payloadHash, createdAt: at,
      })
      const nextArtifact = artifactSchema.parse({
        ...artifact, workRevision: current.revision + 1, status: 'submitted',
        versions: artifact.versions.map(item => item.version === artifact.latestVersion ? { ...item, status: 'submitted' } : item),
        updatedAt: at, revision: artifact.revision + 1,
      })
      let replayed: ArtifactDecision | undefined
      await this.updateRecord(request.workId, stored => {
        const duplicate = stored.artifactDecisions.find(item => item.idempotencyKey === request.idempotencyKey)
        if (duplicate) {
          if (duplicate.idempotencyPayloadHash !== payloadHash) throw new WorkServiceError('WORK_ARTIFACT_DECISION_IDEMPOTENCY_CONFLICT', 'Artifact submission key was reused with a different payload')
          replayed = duplicate
          return stored
        }
        if (stored.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict')
        const currentArtifact = stored.artifacts.find(item => item.artifactId === request.artifactId)
        if (!currentArtifact || currentArtifact.revision !== request.expectedArtifactRevision || currentArtifact.status !== 'generated' || currentArtifact.latestVersion !== request.artifactVersion) {
          throw new WorkServiceError('WORK_ARTIFACT_REVISION_CONFLICT', 'Artifact changed while submitting for review')
        }
        return workRecordSchema.parse({
          ...stored,
          artifacts: stored.artifacts.map(item => item.artifactId === request.artifactId ? nextArtifact : item),
          artifactDecisions: [...stored.artifactDecisions, decision],
          updatedAt: at, revision: stored.revision + 1,
        })
      })
      return replayed ?? decision
    }, workKeyOf(input))
  }

  /** Move a submitted Artifact into under_review before a human resolves its Decision. */
  async startArtifactReview(input: ArtifactDecisionStartReviewRequest): Promise<ArtifactDecision> {
    return this.serial(async () => {
      const request = artifactDecisionStartReviewSchema.parse(input)
      const current = this.full(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      const decision = current.artifactDecisions.find(item => item.decisionId === request.decisionId)
      if (!decision) throw new WorkServiceError('WORK_ARTIFACT_DECISION_NOT_FOUND', 'Artifact Decision not found')
      const { expectedWorkRevision: _workRevision, expectedArtifactRevision: _artifactRevision, idempotencyKey: _key, ...payload } = request
      const payloadHash = hash(JSON.stringify(payload))
      if (decision.reviewStartIdempotencyKey === request.idempotencyKey) {
        if (decision.reviewStartPayloadHash !== payloadHash) throw new WorkServiceError('WORK_ARTIFACT_REVIEW_START_CONFLICT', 'Review-start key was reused with a different payload')
        return decision
      }
      if (current.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict')
      if (['completed', 'canceled'].includes(current.status)) throw new WorkServiceError('WORK_ARTIFACT_WORK_TERMINAL', 'Cannot start Artifact review for a completed or canceled Work')
      const artifact = current.artifacts.find(item => item.artifactId === decision.artifactId)
      if (!artifact) throw new WorkServiceError('WORK_ARTIFACT_NOT_FOUND', 'Decision Artifact not found')
      if (artifact.revision !== request.expectedArtifactRevision || artifact.revision !== decision.artifactRevision) {
        throw new WorkServiceError('WORK_ARTIFACT_REVISION_CONFLICT', 'Artifact changed after submission')
      }
      if (decision.decisionType !== 'artifact_review' || decision.status !== 'pending' || artifact.status !== 'submitted' || decision.reviewStartedAt || artifact.latestVersion !== decision.artifactVersion) {
        throw new WorkServiceError('WORK_ARTIFACT_REVIEW_NOT_SUBMITTED', 'Only a pending review Decision for a submitted Artifact can enter review')
      }
      const at = this.now()
      const nextArtifact = artifactSchema.parse({
        ...artifact, status: 'under_review',
        versions: artifact.versions.map(item => item.version === artifact.latestVersion ? { ...item, status: 'under_review' } : item),
        workRevision: current.revision + 1, updatedAt: at, revision: artifact.revision + 1,
      })
      const nextDecision = artifactDecisionSchema.parse({
        ...decision, artifactRevision: artifact.revision + 1, reviewStartedAt: at,
        reviewStartIdempotencyKey: request.idempotencyKey, reviewStartPayloadHash: payloadHash,
      })
      let replayed: ArtifactDecision | undefined
      await this.updateRecord(request.workId, stored => {
        const currentDecision = stored.artifactDecisions.find(item => item.decisionId === request.decisionId)
        const currentArtifact = stored.artifacts.find(item => item.artifactId === decision.artifactId)
        if (!currentDecision || !currentArtifact) throw new WorkServiceError('WORK_ARTIFACT_DECISION_NOT_FOUND', 'Artifact Decision or Artifact no longer exists')
        if (currentDecision.reviewStartIdempotencyKey === request.idempotencyKey) {
          if (currentDecision.reviewStartPayloadHash !== payloadHash) throw new WorkServiceError('WORK_ARTIFACT_REVIEW_START_CONFLICT', 'Review-start key was reused with a different payload')
          replayed = currentDecision
          return stored
        }
        if (stored.revision !== request.expectedWorkRevision || currentArtifact.revision !== request.expectedArtifactRevision || currentDecision.status !== 'pending' || currentArtifact.status !== 'submitted') {
          throw new WorkServiceError('WORK_ARTIFACT_REVISION_CONFLICT', 'Work or Artifact changed while starting review')
        }
        return workRecordSchema.parse({
          ...stored,
          artifacts: stored.artifacts.map(item => item.artifactId === artifact.artifactId ? nextArtifact : item),
          artifactDecisions: stored.artifactDecisions.map(item => item.decisionId === decision.decisionId ? nextDecision : item),
          updatedAt: at, revision: stored.revision + 1,
        })
      })
      return replayed ?? nextDecision
    }, workKeyOf(input))
  }

  /** Resolve a pending review Decision and bind the result to the exact submitted Artifact revision. */
  async decideArtifact(input: ArtifactDecisionResolveRequest, decidedBy = 'user'): Promise<ArtifactDecision> {
    return this.serial(async () => {
      const request = artifactDecisionResolveSchema.parse(input)
      const current = this.full(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      const { expectedWorkRevision: _workRevision, expectedArtifactRevision: _artifactRevision, idempotencyKey: _key, ...payload } = request
      const payloadHash = hash(JSON.stringify(payload))
      const decision = current.artifactDecisions.find(item => item.decisionId === request.decisionId)
      if (!decision) throw new WorkServiceError('WORK_ARTIFACT_DECISION_NOT_FOUND', 'Artifact Decision not found')
      if (decision.resolutionIdempotencyKey === request.idempotencyKey) {
        if (decision.resolutionPayloadHash !== payloadHash) throw new WorkServiceError('WORK_ARTIFACT_DECISION_RESOLUTION_CONFLICT', 'Decision resolution key was reused with a different payload')
        return decision
      }
      if (current.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict')
      if (['completed', 'canceled'].includes(current.status)) throw new WorkServiceError('WORK_ARTIFACT_WORK_TERMINAL', 'Cannot resolve an Artifact review for a completed or canceled Work')
      const artifact = current.artifacts.find(item => item.artifactId === decision.artifactId)
      if (!artifact) throw new WorkServiceError('WORK_ARTIFACT_NOT_FOUND', 'Decision Artifact not found')
      if (artifact.revision !== request.expectedArtifactRevision || artifact.revision !== decision.artifactRevision) {
        throw new WorkServiceError('WORK_ARTIFACT_REVISION_CONFLICT', 'Artifact changed after the review Decision was requested')
      }
      if (decision.decisionType !== 'artifact_review' || decision.status !== 'pending' || artifact.status !== 'under_review' || !decision.reviewStartedAt || artifact.latestVersion !== decision.artifactVersion) {
        throw new WorkServiceError('WORK_ARTIFACT_DECISION_NOT_PENDING', 'Only a pending review for the current under-review Artifact version can be resolved')
      }
      const at = this.now()
      const nextArtifactStatus = request.decision === 'approved' ? 'accepted' : 'rejected'
      const nextArtifact = artifactSchema.parse({
        ...artifact, workRevision: current.revision + 1, status: nextArtifactStatus,
        versions: artifact.versions.map(item => item.version === artifact.latestVersion ? { ...item, status: nextArtifactStatus } : item),
        updatedAt: at, revision: artifact.revision + 1,
      })
      const nextDecision = artifactDecisionSchema.parse({
        ...decision, status: request.decision, decidedBy, decidedAt: at,
        resolutionReason: request.reason, resolutionIdempotencyKey: request.idempotencyKey,
        resolutionPayloadHash: payloadHash, resolvedArtifactRevision: artifact.revision + 1,
      })
      let replayed: ArtifactDecision | undefined
      await this.updateRecord(request.workId, stored => {
        const currentDecision = stored.artifactDecisions.find(item => item.decisionId === request.decisionId)
        const currentArtifact = stored.artifacts.find(item => item.artifactId === decision.artifactId)
        if (!currentDecision || !currentArtifact) throw new WorkServiceError('WORK_ARTIFACT_DECISION_NOT_FOUND', 'Artifact Decision or Artifact no longer exists')
        if (currentDecision.resolutionIdempotencyKey === request.idempotencyKey) {
          if (currentDecision.resolutionPayloadHash !== payloadHash) throw new WorkServiceError('WORK_ARTIFACT_DECISION_RESOLUTION_CONFLICT', 'Decision resolution key was reused with a different payload')
          replayed = currentDecision
          return stored
        }
        if (stored.revision !== request.expectedWorkRevision || currentArtifact.revision !== request.expectedArtifactRevision || currentDecision.status !== 'pending') {
          throw new WorkServiceError('WORK_ARTIFACT_REVISION_CONFLICT', 'Work or Artifact changed while resolving the Decision')
        }
        return workRecordSchema.parse({
          ...stored,
          artifacts: stored.artifacts.map(item => item.artifactId === artifact.artifactId ? nextArtifact : item),
          artifactDecisions: stored.artifactDecisions.map(item => item.decisionId === decision.decisionId ? nextDecision : item),
          updatedAt: at, revision: stored.revision + 1,
        })
      })
      return replayed ?? nextDecision
    }, workKeyOf(input))
  }

  /** Record an explicit, version-bound human approval to promote an accepted Artifact. */
  async prepareArtifactPromotion(input: ArtifactPromotionPrepareRequest, decidedBy = 'user'): Promise<ArtifactPromotion> {
    return this.serial(async () => {
      const request = artifactPromotionPrepareSchema.parse(input)
      const current = this.full(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      const existing = current.artifactPromotions.find(item => item.idempotencyKey === request.idempotencyKey)
      if (existing) {
        if (existing.requestHash !== request.requestHash || existing.artifactId !== request.artifactId || existing.projectId !== request.projectId || existing.targetType !== request.targetType) {
          throw new WorkServiceError('WORK_ARTIFACT_PROMOTION_IDEMPOTENCY_CONFLICT', 'Artifact promotion key was reused with a different request')
        }
        return existing
      }
      const priorPromotion = current.artifactPromotions.find(item =>
        item.artifactId === request.artifactId && item.artifactVersion === request.artifactVersion
        && item.projectId === request.projectId && item.targetType === request.targetType)
      if (priorPromotion) {
        if (priorPromotion.status === 'succeeded' && priorPromotion.requestHash === request.requestHash) return priorPromotion
        if (priorPromotion.status === 'succeeded') throw new WorkServiceError('WORK_ARTIFACT_PROMOTION_ALREADY_COMPLETED', 'This Artifact version was already promoted with a different payload; create a successor Artifact for a new promotion')
        throw new WorkServiceError('WORK_ARTIFACT_PROMOTION_RETRY_KEY_REQUIRED', 'A previous promotion attempt exists; retry it with the original idempotency key')
      }
      if (current.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict')
      if (['completed', 'canceled'].includes(current.status)) throw new WorkServiceError('WORK_ARTIFACT_WORK_TERMINAL', 'Cannot start a Project Asset promotion for a completed or canceled Work')
      const artifact = current.artifacts.find(item => item.artifactId === request.artifactId)
      if (!artifact) throw new WorkServiceError('WORK_ARTIFACT_NOT_FOUND', 'Artifact not found')
      if (artifact.revision !== request.expectedArtifactRevision || artifact.status !== 'accepted' || artifact.latestVersion !== request.artifactVersion) {
        throw new WorkServiceError('WORK_ARTIFACT_NOT_ACCEPTED', 'Only the current accepted Artifact version can be promoted')
      }
      const compatibleTypes = { requirement: 'document', proposal: 'analysis', defect: 'test_report', ui_baseline: 'code_change' } as const
      if (artifact.type !== compatibleTypes[request.targetType]) {
        throw new WorkServiceError('WORK_ARTIFACT_PROMOTION_TYPE_UNSUPPORTED', 'Artifact type ' + artifact.type + ' cannot be promoted to ' + request.targetType)
      }
      const reviewDecision = current.artifactDecisions.find(item =>
        item.artifactId === artifact.artifactId && item.artifactVersion === request.artifactVersion
        && item.decisionType === 'artifact_review' && item.status === 'approved'
        && item.resolvedArtifactRevision === artifact.revision)
      if (!reviewDecision) throw new WorkServiceError('WORK_ARTIFACT_REVIEW_REQUIRED', 'Artifact promotion requires an approved review Decision for this exact version')
      if (artifact.supersedesArtifactId) {
        const previous = current.artifacts.find(item => item.artifactId === artifact.supersedesArtifactId)
        const alreadyPromotedSuccessor = current.artifactPromotions.some(item => item.artifactId === artifact.artifactId && item.status === 'succeeded')
        const competingSuccessor = current.artifactPromotions.find(item => {
          const candidate = current.artifacts.find(candidateArtifact => candidateArtifact.artifactId === item.artifactId)
          return candidate !== undefined && candidate.supersedesArtifactId === artifact.supersedesArtifactId && candidate.artifactId !== artifact.artifactId
        })
        if (competingSuccessor) throw new WorkServiceError('WORK_ARTIFACT_SUPERSESSION_IN_PROGRESS', 'Another successor Artifact already has a promotion attempt for this source Artifact')
        if (!previous || (!['accepted', 'rejected'].includes(previous.status) && !(previous.status === 'superseded' && alreadyPromotedSuccessor))) {
          throw new WorkServiceError('WORK_ARTIFACT_SUPERSEDES_STATUS', 'A promoted successor can only supersede an accepted or rejected Artifact')
        }
      }
      if (!current.projectLinks.some(link => link.projectId === request.projectId)) throw new WorkServiceError('WORK_ARTIFACT_PROJECT_NOT_LINKED', 'Promotion Project must be linked to this Work')
      if (!await this.projectExists(request.projectId)) throw new WorkServiceError('WORK_ARTIFACT_PROJECT_ACCESS_DENIED', 'Promotion Project is not registered in the current workspace')
      const at = this.now()
      const decision = artifactDecisionSchema.parse({
        decisionId: randomUUID(), workId: request.workId, artifactId: artifact.artifactId,
        artifactRevision: artifact.revision, artifactVersion: artifact.latestVersion,
        decisionType: 'asset_promotion', status: 'approved', requestedBy: decidedBy, decidedBy,
        rationale: request.rationale, resolutionReason: request.rationale, policyRevision: 1,
        targetProjectId: request.projectId, targetType: request.targetType,
        idempotencyKey: 'decision:' + hash(request.idempotencyKey).slice(0, 48), idempotencyPayloadHash: request.requestHash,
        decidedAt: at, resolvedArtifactRevision: artifact.revision, createdAt: at,
      })
      const promotion = artifactPromotionSchema.parse({
        promotionId: randomUUID(), decisionId: decision.decisionId, workId: request.workId,
        artifactId: artifact.artifactId, artifactVersion: artifact.latestVersion, artifactRevision: artifact.revision,
        projectId: request.projectId, targetType: request.targetType, status: 'pending',
        idempotencyKey: request.idempotencyKey, requestHash: request.requestHash,
        createdBy: decidedBy, createdAt: at, updatedAt: at, revision: 1,
      })
      let replayed: ArtifactPromotion | undefined
      await this.updateRecord(request.workId, stored => {
        const duplicate = stored.artifactPromotions.find(item => item.idempotencyKey === request.idempotencyKey)
        if (duplicate) {
          if (duplicate.requestHash !== request.requestHash) throw new WorkServiceError('WORK_ARTIFACT_PROMOTION_IDEMPOTENCY_CONFLICT', 'Artifact promotion key was reused with a different request')
          replayed = duplicate
          return stored
        }
        if (stored.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict')
        const currentArtifact = stored.artifacts.find(item => item.artifactId === request.artifactId)
        if (!currentArtifact || currentArtifact.revision !== request.expectedArtifactRevision || currentArtifact.status !== 'accepted') {
          throw new WorkServiceError('WORK_ARTIFACT_REVISION_CONFLICT', 'Artifact changed while preparing promotion')
        }
        return workRecordSchema.parse({
          ...stored, artifactDecisions: [...stored.artifactDecisions, decision],
          artifactPromotions: [...stored.artifactPromotions, promotion],
          updatedAt: at, revision: stored.revision + 1,
        })
      })
      return replayed ?? promotion
    }, workKeyOf(input))
  }

  /** Persist the idempotent external promotion outcome; failed attempts remain retryable. */
  async completeArtifactPromotion(input: ArtifactPromotionCompleteRequest): Promise<ArtifactPromotion> {
    return this.serial(async () => {
      const request = artifactPromotionCompleteSchema.parse(input)
      const current = this.full(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      const promotion = current.artifactPromotions.find(item => item.promotionId === request.promotionId)
      if (!promotion) throw new WorkServiceError('WORK_ARTIFACT_PROMOTION_NOT_FOUND', 'Artifact Promotion not found')
      if (promotion.status === 'succeeded') {
        if (request.status !== 'succeeded' || promotion.targetAssetId !== request.targetAssetId || promotion.targetRevision !== request.targetRevision || promotion.targetVersionId !== request.targetVersionId) {
          throw new WorkServiceError('WORK_ARTIFACT_PROMOTION_IMMUTABLE', 'A completed Artifact promotion cannot be changed')
        }
        return promotion
      }
      if (current.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict')
      if (promotion.revision !== request.expectedPromotionRevision) throw new WorkServiceError('WORK_ARTIFACT_PROMOTION_REVISION_CONFLICT', 'Artifact Promotion revision conflict')
      const at = this.now()
      const promotedArtifact = current.artifacts.find(item => item.artifactId === promotion.artifactId)
      const supersededArtifact = request.status === 'succeeded' && promotedArtifact?.supersedesArtifactId
        ? current.artifacts.find(item => item.artifactId === promotedArtifact.supersedesArtifactId)
        : undefined
      const alreadyPromotedSuccessor = current.artifactPromotions.some(item => item.artifactId === promotion.artifactId && item.status === 'succeeded')
      const competingSuccessor = request.status === 'succeeded' && promotedArtifact?.supersedesArtifactId
        ? current.artifactPromotions.find(item => {
            const candidate = current.artifacts.find(candidateArtifact => candidateArtifact.artifactId === item.artifactId)
            return candidate !== undefined && candidate.supersedesArtifactId === promotedArtifact.supersedesArtifactId && candidate.artifactId !== promotedArtifact.artifactId
          })
        : undefined
      if (competingSuccessor) throw new WorkServiceError('WORK_ARTIFACT_SUPERSESSION_IN_PROGRESS', 'Another successor Artifact already has a promotion attempt for this source Artifact')
      if (request.status === 'succeeded' && promotedArtifact?.supersedesArtifactId && (!supersededArtifact || (!['accepted', 'rejected'].includes(supersededArtifact.status) && !(supersededArtifact.status === 'superseded' && alreadyPromotedSuccessor)))) {
        throw new WorkServiceError('WORK_ARTIFACT_SUPERSEDES_STATUS', 'The previous Artifact can no longer be superseded')
      }
      const nextPromotion = artifactPromotionSchema.parse({
        ...promotion, status: request.status,
        ...(request.targetAssetId ? { targetAssetId: request.targetAssetId } : {}),
        ...(request.targetRevision !== undefined ? { targetRevision: request.targetRevision } : {}),
        ...(request.targetVersionId ? { targetVersionId: request.targetVersionId } : {}),
        ...(request.status === 'failed' ? { errorCode: request.errorCode!, errorMessage: request.errorMessage! } : { errorCode: undefined, errorMessage: undefined }),
        updatedAt: at, revision: promotion.revision + 1,
      })
      let replayed: ArtifactPromotion | undefined
      await this.updateRecord(request.workId, stored => {
        const currentPromotion = stored.artifactPromotions.find(item => item.promotionId === request.promotionId)
        if (!currentPromotion) throw new WorkServiceError('WORK_ARTIFACT_PROMOTION_NOT_FOUND', 'Artifact Promotion not found')
        if (currentPromotion.status === 'succeeded') {
          if (request.status === 'succeeded' && currentPromotion.targetAssetId === request.targetAssetId && currentPromotion.targetRevision === request.targetRevision && currentPromotion.targetVersionId === request.targetVersionId) {
            replayed = currentPromotion
            return stored
          }
          throw new WorkServiceError('WORK_ARTIFACT_PROMOTION_IMMUTABLE', 'A completed Artifact promotion cannot be changed')
        }
        if (stored.revision !== request.expectedWorkRevision || currentPromotion.revision !== request.expectedPromotionRevision) {
          throw new WorkServiceError('WORK_ARTIFACT_PROMOTION_REVISION_CONFLICT', 'Work or Artifact Promotion changed while saving the outcome')
        }
        const storedPromotedArtifact = stored.artifacts.find(item => item.artifactId === currentPromotion.artifactId)
        const storedPrevious = request.status === 'succeeded' && storedPromotedArtifact?.supersedesArtifactId
          ? stored.artifacts.find(item => item.artifactId === storedPromotedArtifact.supersedesArtifactId)
          : undefined
        const storedSameSuccessorPromoted = stored.artifactPromotions.some(item => item.artifactId === currentPromotion.artifactId && item.status === 'succeeded')
        const storedCompetingSuccessor = request.status === 'succeeded' && storedPromotedArtifact?.supersedesArtifactId
          ? stored.artifactPromotions.find(item => {
              const candidate = stored.artifacts.find(candidateArtifact => candidateArtifact.artifactId === item.artifactId)
              return candidate !== undefined && candidate.supersedesArtifactId === storedPromotedArtifact.supersedesArtifactId && candidate.artifactId !== storedPromotedArtifact.artifactId
            })
          : undefined
        if (storedCompetingSuccessor) throw new WorkServiceError('WORK_ARTIFACT_SUPERSESSION_IN_PROGRESS', 'Another successor Artifact already has a promotion attempt for this source Artifact')
        if (request.status === 'succeeded' && storedPromotedArtifact?.supersedesArtifactId && (!storedPrevious || (!['accepted', 'rejected'].includes(storedPrevious.status) && !(storedPrevious.status === 'superseded' && storedSameSuccessorPromoted)))) {
          throw new WorkServiceError('WORK_ARTIFACT_SUPERSEDES_STATUS', 'The previous Artifact changed before supersession was recorded')
        }
        const nextArtifacts = storedPrevious && storedPrevious.status !== 'superseded' ? stored.artifacts.map(item => item.artifactId === storedPrevious.artifactId
          ? artifactSchema.parse({
              ...item, status: 'superseded',
              versions: item.versions.map(version => version.version === item.latestVersion ? { ...version, status: 'superseded' } : version),
              workRevision: stored.revision + 1, updatedAt: at, revision: item.revision + 1,
            })
          : item) : stored.artifacts
        return workRecordSchema.parse({
          ...stored, artifacts: nextArtifacts,
          artifactPromotions: stored.artifactPromotions.map(item => item.promotionId === promotion.promotionId ? nextPromotion : item),
          updatedAt: at, revision: stored.revision + 1,
        })
      })
      return replayed ?? nextPromotion
    }, workKeyOf(input))
  }

  /**
   * 需要完整执行历史的路径：热行 + 归档合并。热行只保留内嵌窗口，
   * 归档里有更早的终态 Run 与状态历史，按 workId 前缀读回。
   */
  private full(workId: string): WorkRecord | undefined {
    return this.repository.getWithArchive?.(workId) ?? this.repository.get(workId)
  }

  /** Query immutable execution attempts for a Work, optionally scoped to a Step. */
  async listRuns(workId: string, stepId?: string): Promise<Run[]> {
    const work = this.full(workId)
    if (!work) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + workId)
    if (stepId && !(work.steps ?? []).some(step => step.stepId === stepId)) throw new WorkServiceError('WORK_STEP_NOT_FOUND', 'Step not found: ' + stepId)
    return (work.runs ?? [])
      .filter(run => !stepId || run.stepId === stepId)
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.attempt - right.attempt)
  }

  /** Run 历史分页：热行 + 归档一起翻，游标是 [createdAt, runId] 复合键。 */
  async listRunsPage(input: RunPageRequest): Promise<RunPage> {
    const request = runPageRequestSchema.parse(input)
    const work = this.full(request.workId)
    if (!work) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
    if (request.stepId && !(work.steps ?? []).some(step => step.stepId === request.stepId)) {
      throw new WorkServiceError('WORK_STEP_NOT_FOUND', 'Step not found: ' + request.stepId)
    }
    const all = (work.runs ?? [])
      .filter(run => !request.stepId || run.stepId === request.stepId)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.runId.localeCompare(left.runId))
    const after = request.cursor ? decodeRunCursor(request.cursor) : undefined
    const matched = after ? all.filter(run => isRunAfterCursor(run, after)) : all
    const limit = request.limit ?? 50
    const items = matched.slice(0, limit)
    const hasMore = matched.length > items.length
    const last = items[items.length - 1]
    return {
      items,
      total: all.length,
      hasMore,
      ...(hasMore && last ? { nextCursor: encodeRunCursor(last) } : {}),
      archived: (this.repository.archivedRuns?.(request.workId).length ?? 0) > 0,
    }
  }

  async getRun(workId: string, runId: string): Promise<Run | null> {
    const work = this.full(workId)
    if (!work) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + workId)
    return (work.runs ?? []).find(run => run.runId === runId) ?? null
  }

  /** Return every Work containing a non-terminal Run for Host startup reconciliation. */
  async listForRunRecovery(): Promise<Work[]> {
    const active = new Set(['queued', 'starting', 'running'])
    return this.repository.all()
      .filter(record => (record.runs ?? []).some(run => active.has(run.status)))
      .map(publicWork)
  }

  /**
   * Host 启动时的归档恢复：只核对归档表里真正出现过的 Work。
   * 归档协议是「先写归档、再切热行」，所以崩溃只会留下重复或孤儿，不会留下缺口——
   * 这里把重复压掉、把孤儿收回，并返回明细供启动日志与诊断使用。
   */
  async reconcileArchives(): Promise<{ inspected: number; repaired: string[]; failed: string[] }> {
    const workIds = this.repository.archivedWorkIds?.() ?? []
    const repaired: string[] = []
    const failed: string[] = []
    for (const workId of workIds) {
      try {
        const check = await this.repository.reconcile?.(workId)
        if (check && !check.clean) repaired.push(workId)
      } catch {
        // 单个 Work 的归档核对失败不能拖住启动；失败明细由调用方记日志后继续。
        failed.push(workId)
      }
    }
    return { inspected: workIds.length, repaired, failed }
  }

  /** Create one durable execution attempt. A retry always points at the previous attempt. */
  async createRun(input: RunCreateRequest, createdBy = 'user'): Promise<RunCreateResult> {
    return this.serial(async () => {
      const request = runCreateSchema.parse(input)
      const current = this.full(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      const { expectedWorkRevision: _expectedWorkRevision, idempotencyKey: _idempotencyKey, ...payload } = request
      const payloadHash = hash(JSON.stringify(payload))
      const existing = (current.runs ?? []).find(run => run.idempotencyKey === request.idempotencyKey)
      if (existing) {
        if (existing.idempotencyPayloadHash !== payloadHash) throw new WorkServiceError('WORK_RUN_IDEMPOTENCY_CONFLICT', 'Run idempotency key was reused with a different payload')
        return { run: existing, replayed: true }
      }
      if (current.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedWorkRevision + ', current ' + current.revision)
      if (request.stepId) {
        const step = (current.steps ?? []).find(item => item.stepId === request.stepId)
        if (!step) throw new WorkServiceError('WORK_STEP_NOT_FOUND', 'Step not found: ' + request.stepId)
        const plan = (current.plans ?? []).find(item => item.planId === step.planId)
        if (!plan || plan.status !== 'active' || current.activePlanId !== plan.planId) throw new WorkServiceError('WORK_PLAN_NOT_ACTIVE', 'Runs can only be created for Steps in the active Plan')
        if (!['ready', 'assigned'].includes(step.status)) throw new WorkServiceError('WORK_STEP_NOT_READY', 'Step must be ready or assigned before creating a Run')
      }
      const priorRuns = (current.runs ?? []).filter(run => run.stepId === request.stepId).sort((left, right) => left.attempt - right.attempt)
      let attempt = 1
      if (request.retryOfRunId) {
        const previous = priorRuns.find(run => run.runId === request.retryOfRunId)
        if (!previous || priorRuns[priorRuns.length - 1]?.runId !== previous.runId) throw new WorkServiceError('WORK_RUN_RETRY_SOURCE_INVALID', 'Retry must reference the latest Run for the same Step')
        const failedTestOutcome = previous.status === 'succeeded' && ['test_engine', 'python_runtime'].includes(previous.executorType) && previous.effectivePass !== true
        if (!['failed', 'timed_out', 'interrupted'].includes(previous.status) && !failedTestOutcome) throw new WorkServiceError('WORK_RUN_NOT_RETRYABLE', 'Only failed, timed out, interrupted or unsuccessful test Runs can be retried')
        attempt = previous.attempt + 1
        const retryStep = request.stepId ? (current.steps ?? []).find(item => item.stepId === request.stepId) : undefined
        // Step-bound Runs obey the Step policy; legacy/unscoped Runs retain the P4-001 retry contract.
        if (request.stepId && !retryStep) throw new WorkServiceError('WORK_RUN_RETRY_STEP_REQUIRED', 'Retry Step was not found')
        if (retryStep) {
          if (attempt > retryStep.retryPolicy.maxAttempts) {
            throw new WorkServiceError('WORK_RUN_MAX_ATTEMPTS_EXCEEDED', 'Step retry policy maxAttempts has been reached')
          }
          const summary = (previous.errorSummary ?? '').toLowerCase()
          const pythonState = String(previous.metrics.pythonState ?? '')
          const failureKind = previous.status === 'timed_out' || previous.metrics.timedOut === true ? 'timeout'
            : /environment|python executable|interpreter|environment.*missing|环境|解释器/.test(summary) ? 'environment_error'
            : /invalid runtime result|invalid.*json|schema validation|malformed report/.test(summary) ? 'invalid_output'
            : failedTestOutcome && (!previous.archiveComplete || !pythonState || pythonState === 'passed') ? 'invalid_output'
            : 'transient_error'
          if (!retryStep.retryPolicy.retryOn.includes(failureKind)) {
            throw new WorkServiceError('WORK_RUN_RETRY_POLICY_BLOCKED', 'Step retry policy does not allow retry for failure kind: ' + failureKind)
          }
        }
      } else if (priorRuns.length > 0) {
        throw new WorkServiceError('WORK_RUN_RETRY_LINK_REQUIRED', 'A subsequent attempt must reference retryOfRunId')
      }
      const at = this.now()
      const run = runSchema.parse({
        runId: randomUUID(),
        workId: request.workId,
        ...(request.stepId ? { stepId: request.stepId } : {}),
        executorType: request.executorType,
        status: 'queued',
        attempt,
        ...(request.retryOfRunId ? { retryOfRunId: request.retryOfRunId, retryReason: request.retryReason } : {}),
        ...(request.ticketId ? { ticketId: request.ticketId } : {}),
        ...(request.assignmentId ? { assignmentId: request.assignmentId } : {}),
        ...(request.sessionId ? { sessionId: request.sessionId } : {}),
        ...(request.taskId ? { taskId: request.taskId } : {}),
        ...(request.pythonRunId ? { pythonRunId: request.pythonRunId } : {}),
        ...(request.environmentFingerprint ? { environmentFingerprint: request.environmentFingerprint } : {}),
        ...(request.codeRevision ? { codeRevision: request.codeRevision } : {}),
        logRefs: [],
        evidenceRefs: [],
        metrics: {},
        archiveComplete: false,
        idempotencyKey: request.idempotencyKey,
        idempotencyPayloadHash: payloadHash,
        ...(request.executionRequestHash ? { executionRequestHash: request.executionRequestHash } : {}),
        statusHistory: [{ eventId: randomUUID(), from: null, to: 'queued', reason: '创建 Run', changedBy: createdBy, changedAt: at, revision: 1 }],
        createdAt: at,
        updatedAt: at,
        revision: 1,
      })
      const updated = await this.updateRecord(request.workId, stored => {
        if (stored.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedWorkRevision + ', current ' + stored.revision)
        return workRecordSchema.parse({ ...stored, runs: [...(stored.runs ?? []), run], updatedAt: at, revision: stored.revision + 1 })
      })
      const persisted = (updated.runs ?? []).find(item => item.runId === run.runId)!
      return { run: persisted, replayed: false }
    }, workKeyOf(input))
  }

  /** Update source-system IDs and lifecycle facts without overwriting prior Run evidence. */
  async updateRun(input: RunUpdateRequest, changedBy = 'user'): Promise<Run> {
    return this.serial(async () => {
      const request = runUpdateSchema.parse(input)
      const current = this.full(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      if (current.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict')
      const run = (current.runs ?? []).find(item => item.runId === request.runId)
      if (!run) throw new WorkServiceError('WORK_RUN_NOT_FOUND', 'Run not found: ' + request.runId)
      if (run.revision !== request.expectedRevision) throw new WorkServiceError('WORK_RUN_REVISION_CONFLICT', 'Run revision conflict')
      if (request.status && request.status !== run.status) {
        try { assertRunTransition(run.status, request.status) } catch { throw new WorkServiceError('WORK_RUN_INVALID_TRANSITION', 'Invalid Run state transition: ' + run.status + ' -> ' + request.status) }
      }
      if (request.status && ['starting', 'running'].includes(request.status) && run.contextManifest && run.contextManifest.state !== 'ready') {
        throw new WorkServiceError('WORK_RUN_CONTEXT_NOT_READY', 'Run cannot start until its Context Manifest is ready')
      }
      const at = this.now()
      const next: Record<string, unknown> = { ...run, updatedAt: at, revision: run.revision + 1 }
      if (request.contextManifest) {
        const manifest = request.contextManifest
        if (manifest.workId !== run.workId || manifest.runId !== run.runId || manifest.stepId !== run.stepId) {
          throw new WorkServiceError('WORK_RUN_CONTEXT_MANIFEST_SCOPE', 'Context Manifest must match its Work, Step and Run')
        }
        if (run.contextManifest) {
          if (run.contextManifest.contextId !== manifest.contextId || JSON.stringify(run.contextManifest) !== JSON.stringify(manifest)) {
            throw new WorkServiceError('WORK_RUN_CONTEXT_MANIFEST_IMMUTABLE', 'Run Context Manifest is immutable once attached')
          }
        } else {
          if (run.status !== 'queued') throw new WorkServiceError('WORK_RUN_CONTEXT_MANIFEST_LATE', 'Context Manifest must be attached before Run execution starts')
          next.contextManifest = manifest
        }
      }
      for (const key of ['ticketId', 'assignmentId', 'sessionId', 'taskId', 'pythonRunId', 'startedAt', 'endedAt', 'environmentFingerprint', 'codeRevision'] as const) {
        if (Object.hasOwn(request, key)) {
          const incoming = request[key]
          const existing = run[key]
          if (existing && incoming !== existing) throw new WorkServiceError('WORK_RUN_SOURCE_ID_IMMUTABLE', key + ' is immutable once attached to a Run')
          if (incoming === null) delete next[key]
          else next[key] = incoming
        }
      }
      for (const key of ['exitCode', 'errorSummary'] as const) if (Object.hasOwn(request, key)) {
        if (request[key] === null) delete next[key]
        else next[key] = request[key]
      }
      if (request.logRefs !== undefined) {
        const existing = new Set(run.logRefs)
        if (new Set(request.logRefs).size !== request.logRefs.length || request.logRefs.some(ref => existing.has(ref))) throw new WorkServiceError('WORK_RUN_LOG_DUPLICATE', 'Run log references are append-only and unique')
        next.logRefs = [...run.logRefs, ...request.logRefs]
      }
      if (request.metrics !== undefined) next.metrics = { ...run.metrics, ...request.metrics }
      if (request.archiveComplete !== undefined) {
        if (run.archiveComplete && !request.archiveComplete) throw new WorkServiceError('WORK_RUN_ARCHIVE_IMMUTABLE', 'A completed Run archive cannot be reopened')
        next.archiveComplete = request.archiveComplete
      }
      if (Object.hasOwn(request, 'effectivePass')) {
        if (run.effectivePass === true && request.effectivePass !== true) throw new WorkServiceError('WORK_RUN_RESULT_IMMUTABLE', 'An effective pass cannot be downgraded')
        if (request.effectivePass === null) delete next.effectivePass
        else next.effectivePass = request.effectivePass
      }
      if (request.status && request.status !== run.status) {
        next.status = request.status
        if (request.status === 'running' && !next.startedAt) next.startedAt = at
        if (['succeeded', 'failed', 'timed_out', 'canceled', 'interrupted', 'rejected'].includes(request.status) && !next.endedAt) next.endedAt = at
        next.statusHistory = [...(run.statusHistory ?? []), {
          eventId: randomUUID(), from: run.status, to: request.status, reason: request.reason,
          changedBy, changedAt: at, revision: run.revision + 1,
        }]
      }
      const nextRun = runSchema.parse(next)
      const updated = await this.updateRecord(request.workId, stored => {
        if (stored.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict')
        const currentRun = (stored.runs ?? []).find(item => item.runId === request.runId)
        if (!currentRun || currentRun.revision !== request.expectedRevision) throw new WorkServiceError('WORK_RUN_REVISION_CONFLICT', 'Run changed while saving')
        return workRecordSchema.parse({
          ...stored,
          runs: (stored.runs ?? []).map(item => item.runId === run.runId ? nextRun : item),
          updatedAt: at,
          revision: stored.revision + 1,
        })
      })
      return (updated.runs ?? []).find(item => item.runId === run.runId)!
    }, workKeyOf(input))
  }

  /** Explicitly confirm stale-but-authorized context; the original source snapshot remains immutable. */
  async confirmRunContext(input: RunContextConfirmRequest, confirmedBy = 'user'): Promise<Run> {
    return this.serial(async () => {
      const request = runContextConfirmSchema.parse(input)
      const current = this.full(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      if (current.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict')
      const run = (current.runs ?? []).find(item => item.runId === request.runId)
      if (!run) throw new WorkServiceError('WORK_RUN_NOT_FOUND', 'Run not found: ' + request.runId)
      if (run.revision !== request.expectedRevision) throw new WorkServiceError('WORK_RUN_REVISION_CONFLICT', 'Work Run revision conflict')
      if (run.status !== 'queued') throw new WorkServiceError('WORK_RUN_CONTEXT_CONFIRM_LATE', 'Context can only be confirmed before execution starts')
      const manifest = run.contextManifest
      if (!manifest || manifest.contextId !== request.contextId) throw new WorkServiceError('WORK_RUN_CONTEXT_NOT_FOUND', 'Context Manifest does not match this Run')
      if (manifest.state !== 'requires_confirmation' || manifest.staleBehavior !== 'confirm') {
        throw new WorkServiceError('WORK_RUN_CONTEXT_NOT_CONFIRMABLE', 'This Context Manifest does not require stale-context confirmation')
      }
      if (manifest.blockedReasons.length || manifest.missingRequired.length || manifest.items.some(item => item.permissionDecision !== 'allowed')) {
        throw new WorkServiceError('WORK_RUN_CONTEXT_BLOCKED', 'Context contains missing or unauthorized sources and cannot be confirmed')
      }
      if (!manifest.items.some(item => item.freshness === 'stale')) {
        throw new WorkServiceError('WORK_RUN_CONTEXT_NOT_STALE', 'Context Manifest has no stale source to confirm')
      }
      const at = this.now()
      const confirmedManifest = {
        ...manifest, state: 'ready' as const, staleConfirmedAt: at, staleConfirmedBy: confirmedBy, staleConfirmationReason: request.reason,
      }
      const nextRun = runSchema.parse({
        ...run, contextManifest: confirmedManifest, updatedAt: at, revision: run.revision + 1,
      })
      const updated = await this.updateRecord(request.workId, stored => {
        if (stored.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict')
        const latest = (stored.runs ?? []).find(item => item.runId === request.runId)
        if (!latest || latest.revision !== request.expectedRevision || latest.status !== 'queued') {
          throw new WorkServiceError('WORK_RUN_REVISION_CONFLICT', 'Work Run changed while confirming context')
        }
        return workRecordSchema.parse({
          ...stored,
          runs: (stored.runs ?? []).map(item => item.runId === run.runId ? nextRun : item),
          updatedAt: at, revision: stored.revision + 1,
        })
      })
      return (updated.runs ?? []).find(item => item.runId === run.runId)!
    }, workKeyOf(input))
  }

  /** Evidence references are append-only; content remains owned by the source system. */
  async appendRunEvidence(input: RunEvidenceAppendRequest): Promise<Run> {
    return this.serial(async () => {
      const request = runEvidenceAppendSchema.parse(input)
      const current = this.full(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      if (current.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict')
      const run = (current.runs ?? []).find(item => item.runId === request.runId)
      if (!run) throw new WorkServiceError('WORK_RUN_NOT_FOUND', 'Run not found: ' + request.runId)
      if (run.revision !== request.expectedRevision) throw new WorkServiceError('WORK_RUN_REVISION_CONFLICT', 'Run revision conflict')
      const ids = new Set((current.runs ?? []).flatMap(item => item.evidenceRefs.map(evidence => evidence.evidenceId)))
      const incomingIds = request.evidence.map(item => item.evidenceId)
      if (new Set(incomingIds).size !== incomingIds.length || incomingIds.some(id => ids.has(id))) throw new WorkServiceError('WORK_RUN_EVIDENCE_DUPLICATE', 'Evidence IDs are append-only and unique within the Work')
      const at = this.now()
      const nextRun = runSchema.parse({
        ...run,
        evidenceRefs: [...run.evidenceRefs, ...request.evidence],
        updatedAt: at,
        revision: run.revision + 1,
      })
      const updated = await this.updateRecord(request.workId, stored => {
        if (stored.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict')
        const currentRun = (stored.runs ?? []).find(item => item.runId === request.runId)
        if (!currentRun || currentRun.revision !== request.expectedRevision) throw new WorkServiceError('WORK_RUN_REVISION_CONFLICT', 'Run changed while appending evidence')
        return workRecordSchema.parse({
          ...stored,
          runs: (stored.runs ?? []).map(item => item.runId === run.runId ? nextRun : item),
          updatedAt: at,
          revision: stored.revision + 1,
        })
      })
      return (updated.runs ?? []).find(item => item.runId === run.runId)!
    }, workKeyOf(input))
  }

  /** Independently queryable Plan collection for a Work; no side effects. */
  async listPlans(workId: string): Promise<Plan[]> {
    const work = await this.get(workId)
    if (!work) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + workId)
    return [...(work.plans ?? [])].sort((left, right) => right.version - left.version)
  }

  /** Independently queryable Step collection scoped to its owning Plan. */
  async listSteps(workId: string, planId: string): Promise<Step[]> {
    const work = await this.get(workId)
    if (!work) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + workId)
    if (!(work.plans ?? []).some(plan => plan.planId === planId)) throw new WorkServiceError('WORK_PLAN_NOT_FOUND', 'Plan not found: ' + planId)
    return (work.steps ?? []).filter(step => step.planId === planId).sort((left, right) => left.order - right.order)
  }

  /** Create a draft Plan in the Work aggregate using one Work-row CAS write. */
  async createPlan(input: PlanCreateRequest, createdBy = 'user'): Promise<Work> {
    return this.serial(async () => {
      const request = planCreateSchema.parse(input)
      const current = this.full(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      if (current.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedWorkRevision + ', current ' + current.revision)
      const plans = current.plans ?? []
      const latest = [...plans].sort((left, right) => right.version - left.version)[0]
      if (latest && ['draft', 'proposed', 'accepted', 'active'].includes(latest.status)) {
        throw new WorkServiceError('WORK_PLAN_ALREADY_OPEN', 'The latest Plan must be rejected, completed or explicitly superseded before creating another version')
      }
      const changeDecision = latest?.status === 'superseded'
        ? (current.planDecisions ?? []).find(decision => isPlanDecisionCurrent(latest, decision, 'plan_change', 1))
        : undefined
      if (latest?.status === 'superseded' && !changeDecision) {
        throw new WorkServiceError('WORK_PLAN_CHANGE_DECISION_REQUIRED', 'A superseded Plan requires an approved version-bound change Decision before a successor can be created')
      }
      const at = this.now()
      let plan = planSchema.parse({
        planId: randomUUID(),
        workId: request.workId,
        version: (latest?.version ?? 0) + 1,
        status: 'draft',
        goalSnapshot: request.goalSnapshot,
        nonGoals: request.nonGoals ?? [],
        acceptanceCriteria: request.acceptanceCriteria,
        createdBy,
        createdAt: at,
        ...(latest?.status === 'superseded' ? { supersedesPlanId: latest.planId } : {}),
        revision: 1,
        changeHistory: [],
      })
      if (latest?.status === 'superseded' && changeDecision) {
        const changedFields = [
          ...(latest.goalSnapshot !== plan.goalSnapshot ? ['goalSnapshot'] : []),
          ...(JSON.stringify(latest.nonGoals) !== JSON.stringify(plan.nonGoals) ? ['nonGoals'] : []),
          ...(JSON.stringify(latest.acceptanceCriteria) !== JSON.stringify(plan.acceptanceCriteria) ? ['acceptanceCriteria'] : []),
        ]
        const history = createPlanChangeHistoryEntry({
          fromPlan: latest,
          toPlan: plan,
          reason: changeDecision.rationale,
          changedFields: changedFields.length ? changedFields : ['version'],
          changedBy: createdBy,
          changedAt: at,
          affectedStepIds: changeDecision.affectedStepIds,
          ...(changeDecision.runtimeDisposition ? { runtimeDisposition: changeDecision.runtimeDisposition } : {}),
          decisionId: changeDecision.decisionId,
        })
        plan = appendPlanChangeHistory(plan, history)
      }
      const updated = await this.updateRecord(request.workId, stored => {
        if (stored.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedWorkRevision + ', current ' + stored.revision)
        return workRecordSchema.parse({ ...stored, plans: [...(stored.plans ?? []), plan], updatedAt: at, revision: stored.revision + 1 })
      })
      return publicWork(updated)
    }, workKeyOf(input))
  }

  /** Plan lifecycle transitions and their version-bound human Decision are atomic with Work. */
  async transitionPlan(input: PlanTransitionRequest, changedBy = 'user'): Promise<Work> {
    return this.serial(async () => {
      const request = planTransitionSchema.parse(input)
      const current = this.full(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      if (current.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedWorkRevision + ', current ' + current.revision)
      const plan = (current.plans ?? []).find(item => item.planId === request.planId)
      if (!plan) throw new WorkServiceError('WORK_PLAN_NOT_FOUND', 'Plan not found: ' + request.planId)
      if (plan.revision !== request.expectedRevision) throw new WorkServiceError('WORK_PLAN_REVISION_CONFLICT', 'Plan revision conflict: expected ' + request.expectedRevision + ', current ' + plan.revision)
      try { assertPlanTransition(plan.status, request.to) } catch { throw new WorkServiceError('WORK_PLAN_INVALID_TRANSITION', 'Invalid Plan state transition: ' + plan.status + ' -> ' + request.to) }
      if (request.to === 'proposed' && !(current.steps ?? []).some(step => step.planId === plan.planId)) {
        throw new WorkServiceError('WORK_PLAN_STEPS_REQUIRED', 'A Plan must contain at least one Step before it can be proposed')
      }
      if (request.to === 'completed' && (current.steps ?? []).some(step => step.planId === plan.planId && !['succeeded', 'skipped'].includes(step.status))) {
        throw new WorkServiceError('WORK_PLAN_COMPLETION_GATE_REQUIRED', 'Every Step must succeed or be skipped before the Plan can be completed')
      }
      if (request.to === 'active' && (current.plans ?? []).some(item => item.planId !== plan.planId && item.status === 'active')) {
        throw new WorkServiceError('WORK_ACTIVE_PLAN_EXISTS', 'Another Plan is already active for this Work')
      }
      const at = this.now()
      const planSteps = (current.steps ?? []).filter(step => step.planId === plan.planId)
      const affectedStepIds = planSteps.filter(step => ['assigned', 'running', 'waiting_human', 'reviewing'].includes(step.status)).map(step => step.stepId)
      if (request.to === 'superseded' && affectedStepIds.length > 0 && !request.runtimeDisposition) {
        throw new WorkServiceError('WORK_PLAN_RUNTIME_DISPOSITION_REQUIRED', 'Active Steps require an explicit runtime disposition before superseding the Plan')
      }
      let decision: PlanDecision | undefined
      if (request.to === 'accepted' || request.to === 'rejected' || request.to === 'superseded') {
        const decisionType = request.to === 'superseded' ? 'plan_change' : 'plan_acceptance'
        decision = planDecisionSchema.parse({
          decisionId: randomUUID(),
          workId: request.workId,
          planId: plan.planId,
          planVersion: plan.version,
          targetRevision: plan.revision + 1,
          decisionType,
          status: request.to === 'rejected' ? 'rejected' : 'approved',
          requestedBy: changedBy,
          decidedBy: changedBy,
          rationale: request.reason,
          conditions: [],
          policyRevision: 1,
          affectedStepIds: request.to === 'superseded' ? affectedStepIds : [],
          ...(request.to === 'superseded' && request.runtimeDisposition ? { runtimeDisposition: request.runtimeDisposition } : {}),
          createdAt: at,
          decidedAt: at,
        })
      }
      const nextPlan = planSchema.parse({
        ...plan,
        status: request.to,
        ...(request.to === 'accepted' ? { acceptedAt: at } : {}),
        ...(request.to === 'active' ? { acceptedAt: plan.acceptedAt ?? at, activatedAt: at } : {}),
        ...(request.to === 'superseded' ? { acceptedAt: plan.acceptedAt ?? at, ...(plan.activatedAt ? { activatedAt: plan.activatedAt } : {}) } : {}),
        ...(request.to === 'completed' ? { activatedAt: plan.activatedAt ?? at } : {}),
        revision: plan.revision + 1,
      })
      const updated = await this.updateRecord(request.workId, stored => {
        if (stored.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedWorkRevision + ', current ' + stored.revision)
        const currentPlan = (stored.plans ?? []).find(item => item.planId === request.planId)
        if (!currentPlan || currentPlan.revision !== request.expectedRevision) throw new WorkServiceError('WORK_PLAN_REVISION_CONFLICT', 'Plan changed while saving')
        const next: Record<string, unknown> = {
          ...stored,
          plans: (stored.plans ?? []).map(item => item.planId === plan.planId ? nextPlan : item),
          ...(decision ? { planDecisions: [...(stored.planDecisions ?? []), decision] } : {}),
          updatedAt: at,
          revision: stored.revision + 1,
        }
        if (request.to === 'active') next.activePlanId = plan.planId
        if ((request.to === 'superseded' || request.to === 'completed') && stored.activePlanId === plan.planId) delete next.activePlanId
        return workRecordSchema.parse(next)
      })
      return publicWork(updated)
    }, workKeyOf(input))
  }

  /** Add one Step to a draft Plan; Plan, Step and Work revisions advance in one CAS. */
  async createStep(input: StepCreateRequest, createdBy = 'user'): Promise<Work> {
    return this.serial(async () => {
      const request = stepCreateSchema.parse(input)
      const current = this.full(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      if (current.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict')
      const plan = (current.plans ?? []).find(item => item.planId === request.planId)
      if (!plan) throw new WorkServiceError('WORK_PLAN_NOT_FOUND', 'Plan not found: ' + request.planId)
      if (plan.revision !== request.expectedPlanRevision) throw new WorkServiceError('WORK_PLAN_REVISION_CONFLICT', 'Plan revision conflict')
      if (plan.status !== 'draft') throw new WorkServiceError('WORK_PLAN_LOCKED', 'Steps can only be edited while the Plan is draft')
      const steps = (current.steps ?? []).filter(item => item.planId === plan.planId)
      if (steps.some(item => item.order === request.order)) throw new WorkServiceError('WORK_STEP_ORDER_CONFLICT', 'Step order is already used in this Plan')
      const at = this.now()
      const step = stepSchema.parse({
        stepId: randomUUID(),
        planId: request.planId,
        title: request.title,
        objective: request.objective,
        description: request.description ?? '',
        order: request.order,
        dependsOn: request.dependsOn,
        capabilityRequirements: request.capabilityRequirements,
        ...(request.preferredCapabilityId ? { preferredCapabilityId: request.preferredCapabilityId } : {}),
        inputRefs: request.inputRefs,
        expectedArtifacts: request.expectedArtifacts,
        acceptanceCriteria: request.acceptanceCriteria,
        status: 'pending',
        statusHistory: [{ eventId: randomUUID(), from: null, to: 'pending', reason: '创建 Step', changedBy: createdBy, changedAt: at, revision: 1 }],
        retryPolicy: request.retryPolicy ?? {},
        timeoutSeconds: request.timeoutSeconds ?? 3600,
        authorizationProfile: request.authorizationProfile,
        ...(request.contextPolicy ? { contextPolicy: request.contextPolicy } : {}),
        revision: 1,
      })
      const nextSteps = [...(current.steps ?? []), step]
      try { assertValidStepDag(nextSteps.filter(item => item.planId === plan.planId)) } catch (error) {
        throw new WorkServiceError('WORK_STEP_DAG_INVALID', error instanceof Error ? error.message : String(error))
      }
      const nextPlan = planSchema.parse({ ...plan, revision: plan.revision + 1 })
      const updated = await this.updateRecord(request.workId, stored => {
        if (stored.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict')
        const currentPlan = (stored.plans ?? []).find(item => item.planId === request.planId)
        if (!currentPlan || currentPlan.revision !== request.expectedPlanRevision) throw new WorkServiceError('WORK_PLAN_REVISION_CONFLICT', 'Plan revision conflict')
        return workRecordSchema.parse({
          ...stored,
          plans: (stored.plans ?? []).map(item => item.planId === plan.planId ? nextPlan : item),
          steps: [...(stored.steps ?? []), step],
          updatedAt: at,
          revision: stored.revision + 1,
        })
      })
      return publicWork(updated)
    }, workKeyOf(input))
  }

  /** Update Step details only before a Plan is proposed; the complete DAG is revalidated. */
  async updateStep(input: StepUpdateRequest): Promise<Work> {
    return this.serial(async () => {
      const request = stepUpdateSchema.parse(input)
      const current = this.full(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      if (current.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict')
      const plan = (current.plans ?? []).find(item => item.planId === request.planId)
      if (!plan) throw new WorkServiceError('WORK_PLAN_NOT_FOUND', 'Plan not found: ' + request.planId)
      if (plan.revision !== request.expectedPlanRevision) throw new WorkServiceError('WORK_PLAN_REVISION_CONFLICT', 'Plan revision conflict')
      if (plan.status !== 'draft') throw new WorkServiceError('WORK_PLAN_LOCKED', 'Steps can only be edited while the Plan is draft')
      const step = (current.steps ?? []).find(item => item.stepId === request.stepId && item.planId === plan.planId)
      if (!step) throw new WorkServiceError('WORK_STEP_NOT_FOUND', 'Step not found: ' + request.stepId)
      if (step.revision !== request.expectedRevision) throw new WorkServiceError('WORK_STEP_REVISION_CONFLICT', 'Step revision conflict')
      const fields = ['title', 'objective', 'description', 'order', 'dependsOn', 'capabilityRequirements', 'inputRefs', 'expectedArtifacts', 'acceptanceCriteria', 'retryPolicy', 'timeoutSeconds', 'authorizationProfile', 'contextPolicy'] as const
      const patch: Record<string, unknown> = { ...step, revision: step.revision + 1 }
      for (const key of fields) if (request[key] !== undefined) patch[key] = request[key]
      if (Object.hasOwn(request, 'preferredCapabilityId')) {
        if (request.preferredCapabilityId === null) delete patch.preferredCapabilityId
        else patch.preferredCapabilityId = request.preferredCapabilityId
      }
      const nextStep = stepSchema.parse(patch)
      const nextSteps = (current.steps ?? []).map(item => item.stepId === step.stepId ? nextStep : item)
      if (nextSteps.filter(item => item.planId === plan.planId).some((item, index, items) => items.some((other, otherIndex) => otherIndex !== index && other.order === item.order))) {
        throw new WorkServiceError('WORK_STEP_ORDER_CONFLICT', 'Step order is already used in this Plan')
      }
      try { assertValidStepDag(nextSteps.filter(item => item.planId === plan.planId)) } catch (error) {
        throw new WorkServiceError('WORK_STEP_DAG_INVALID', error instanceof Error ? error.message : String(error))
      }
      const nextPlan = planSchema.parse({ ...plan, revision: plan.revision + 1 })
      const at = this.now()
      const updated = await this.updateRecord(request.workId, stored => {
        if (stored.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict')
        const currentPlan = (stored.plans ?? []).find(item => item.planId === request.planId)
        if (!currentPlan || currentPlan.revision !== request.expectedPlanRevision) throw new WorkServiceError('WORK_PLAN_REVISION_CONFLICT', 'Plan revision conflict')
        const currentStep = (stored.steps ?? []).find(item => item.stepId === request.stepId)
        if (!currentStep || currentStep.revision !== request.expectedRevision) throw new WorkServiceError('WORK_STEP_REVISION_CONFLICT', 'Step revision conflict')
        return workRecordSchema.parse({
          ...stored,
          plans: (stored.plans ?? []).map(item => item.planId === plan.planId ? nextPlan : item),
          steps: (stored.steps ?? []).map(item => item.stepId === step.stepId ? nextStep : item),
          updatedAt: at,
          revision: stored.revision + 1,
        })
      })
      return publicWork(updated)
    }, workKeyOf(input))
  }

  /** User-facing Step actions cannot claim execution; assignment/run transitions belong to P4 adapters. */
  async transitionStep(input: StepTransitionRequest, changedBy = 'user'): Promise<Work> {
    return this.serial(async () => {
      const request = stepTransitionSchema.parse(input)
      if (!['ready', 'blocked', 'canceled', 'skipped'].includes(request.to)) {
        throw new WorkServiceError('WORK_STEP_EXECUTION_OWNED', 'Execution statuses are reserved for Assignment / Run adapters')
      }
      const current = this.full(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      if (current.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict')
      const plan = (current.plans ?? []).find(item => item.planId === request.planId)
      if (!plan) throw new WorkServiceError('WORK_PLAN_NOT_FOUND', 'Plan not found: ' + request.planId)
      if (plan.revision !== request.expectedPlanRevision) throw new WorkServiceError('WORK_PLAN_REVISION_CONFLICT', 'Plan revision conflict')
      const step = (current.steps ?? []).find(item => item.stepId === request.stepId && item.planId === plan.planId)
      if (!step) throw new WorkServiceError('WORK_STEP_NOT_FOUND', 'Step not found: ' + request.stepId)
      if (step.revision !== request.expectedRevision) throw new WorkServiceError('WORK_STEP_REVISION_CONFLICT', 'Step revision conflict')
      if (['assigned', 'running', 'waiting_human', 'reviewing'].includes(step.status)) {
        throw new WorkServiceError('WORK_STEP_EXECUTION_OWNED', 'An active Step can only be changed by its Assignment / Run lifecycle')
      }
      try { assertStepTransition(step.status, request.to) } catch { throw new WorkServiceError('WORK_STEP_INVALID_TRANSITION', 'Invalid Step state transition: ' + step.status + ' -> ' + request.to) }
      if (request.to === 'ready') {
        if (plan.status !== 'active' || current.activePlanId !== plan.planId) throw new WorkServiceError('WORK_PLAN_NOT_ACTIVE', 'Only Steps in the active Plan can become ready')
        const planSteps = (current.steps ?? []).filter(item => item.planId === plan.planId)
        if (!areStepDependenciesSatisfied(step, planSteps)) throw new WorkServiceError('WORK_STEP_DEPENDENCIES_UNMET', 'Step dependencies must succeed or be skipped before this Step is ready')
      }
      const at = this.now()
      const nextStep = stepSchema.parse({
        ...step,
        status: request.to,
        revision: step.revision + 1,
        statusHistory: [...(step.statusHistory ?? []), {
          eventId: randomUUID(), from: step.status, to: request.to, reason: request.reason,
          changedBy, changedAt: at, revision: step.revision + 1,
        }],
      })
      const nextPlan = planSchema.parse({ ...plan, revision: plan.revision + 1 })
      const updated = await this.updateRecord(request.workId, stored => {
        if (stored.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict')
        const currentPlan = (stored.plans ?? []).find(item => item.planId === request.planId)
        if (!currentPlan || currentPlan.revision !== request.expectedPlanRevision) throw new WorkServiceError('WORK_PLAN_REVISION_CONFLICT', 'Plan revision conflict')
        const currentStep = (stored.steps ?? []).find(item => item.stepId === request.stepId)
        if (!currentStep || currentStep.revision !== request.expectedRevision) throw new WorkServiceError('WORK_STEP_REVISION_CONFLICT', 'Step revision conflict')
        return workRecordSchema.parse({
          ...stored,
          plans: (stored.plans ?? []).map(item => item.planId === plan.planId ? nextPlan : item),
          steps: (stored.steps ?? []).map(item => item.stepId === step.stepId ? nextStep : item),
          updatedAt: at,
          revision: stored.revision + 1,
        })
      })
      return publicWork(updated)
    }, workKeyOf(input))
  }

  /** Link a registered Project to a Work; the Work row is the single atomic source of truth. */
  async linkProject(input: WorkProjectLinkCreateRequest, linkedBy = 'user'): Promise<Work> {
    return this.serial(async () => {
      const request = workProjectLinkCreateSchema.parse(input)
      if (!await this.projectExists(request.projectId)) throw new WorkServiceError('WORK_PROJECT_NOT_FOUND', 'Project is not registered or accessible: ' + request.projectId)
      await this.requireProjectAccess(request.projectId, linkedBy, 'link')
      const current = this.full(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      if (current.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedWorkRevision + ', current ' + current.revision)
      if (current.projectLinks.some(link => link.projectId === request.projectId)) throw new WorkServiceError('WORK_PROJECT_ALREADY_LINKED', 'Project is already linked to this Work')
      const updated = await this.updateRecord(request.workId, stored => {
        if (stored.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedWorkRevision + ', current ' + stored.revision)
        const at = this.now()
        const nextRevision = stored.revision + 1
        const history = [...(stored.projectLinkHistory ?? [])]
        const links = stored.projectLinks.map(link => {
          if (!request.isPrimary || !link.isPrimary) return link
          const demoted = workProjectLinkSchema.parse({ ...link, relationType: 'context', isPrimary: false, revision: link.revision + 1 })
          history.push(workProjectLinkAuditEventSchema.parse({
            eventId: randomUUID(), workId: request.workId, projectId: demoted.projectId, linkId: demoted.linkId,
            action: 'primary_demoted', relationType: demoted.relationType, isPrimary: demoted.isPrimary,
            actorId: linkedBy, occurredAt: at, reason: '切换主 Project', revision: nextRevision,
          }))
          return demoted
        })
        const link = workProjectLinkSchema.parse({
          linkId: randomUUID(), workId: request.workId, projectId: request.projectId,
          relationType: request.relationType, isPrimary: request.isPrimary, linkedAt: at, linkedBy, revision: 1,
        })
        history.push(workProjectLinkAuditEventSchema.parse({
          eventId: randomUUID(), workId: request.workId, projectId: link.projectId, linkId: link.linkId,
          action: 'linked', relationType: link.relationType, isPrimary: link.isPrimary,
          actorId: linkedBy, occurredAt: at, reason: '关联 Project', revision: nextRevision,
        }))
        return workRecordSchema.parse({ ...stored, projectLinks: [...links, link], projectLinkHistory: history, updatedAt: at, revision: nextRevision })
      })
      return publicWork(updated)
    }, workKeyOf(input))
  }

  /** Unlink one Project without deleting the Work or its history. */
  async unlinkProject(input: WorkProjectUnlinkRequest, unlinkedBy = 'user'): Promise<Work> {
    return this.serial(async () => {
      const request = workProjectUnlinkSchema.parse(input)
      if (!await this.projectExists(request.projectId)) throw new WorkServiceError('WORK_PROJECT_NOT_FOUND', 'Project is not registered or accessible: ' + request.projectId)
      await this.requireProjectAccess(request.projectId, unlinkedBy, 'unlink')
      const current = this.full(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      if (current.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedWorkRevision + ', current ' + current.revision)
      if (!current.projectLinks.some(link => link.projectId === request.projectId)) throw new WorkServiceError('WORK_PROJECT_LINK_NOT_FOUND', 'Project is not linked to this Work')
      const updated = await this.updateRecord(request.workId, stored => {
        if (stored.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedWorkRevision + ', current ' + stored.revision)
        const removed = stored.projectLinks.find(link => link.projectId === request.projectId)
        if (!removed) throw new WorkServiceError('WORK_PROJECT_LINK_NOT_FOUND', 'Project is not linked to this Work')
        const at = this.now()
        const nextRevision = stored.revision + 1
        const projectLinkHistory = [...(stored.projectLinkHistory ?? []), workProjectLinkAuditEventSchema.parse({
          eventId: randomUUID(), workId: request.workId, projectId: removed.projectId, linkId: removed.linkId,
          action: 'unlinked', relationType: removed.relationType, isPrimary: removed.isPrimary,
          actorId: unlinkedBy, occurredAt: at, reason: '解除 Project 关联', revision: nextRevision,
        })]
        return workRecordSchema.parse({ ...stored, projectLinks: stored.projectLinks.filter(link => link.projectId !== request.projectId), projectLinkHistory, updatedAt: at, revision: nextRevision })
      })
      return publicWork(updated)
    }, workKeyOf(input))
  }

  /** Project-side view is a query over the same Work records, never a copied Project task list. */
  async listProjectWorks(input: ProjectWorksListRequest, actorId = 'user'): Promise<Work[]> {
    const request = projectWorksListSchema.parse(input)
    if (!await this.projectExists(request.projectId)) throw new WorkServiceError('WORK_PROJECT_NOT_FOUND', 'Project is not registered or accessible: ' + request.projectId)
    await this.requireProjectAccess(request.projectId, actorId, 'read')
    return this.repository.all()
      .filter(record => !record.archivedAt)
      .filter(record => record.projectLinks.some(link => link.projectId === request.projectId))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.createdAt.localeCompare(a.createdAt))
      .slice(0, request.limit ?? 50)
      .map(publicWork)
  }
  /** Read-only projection over legacy Ticket records; this method never writes to either domain. */
  async listTicketLinks(workId: string, actorId = 'user'): Promise<WorkTicketLink[]> {
    const work = await this.get(workId)
    if (!work) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + workId)
    const accessibleProjectLinks: Work['projectLinks'] = []
    for (const link of work.projectLinks) {
      if (await this.projectExists(link.projectId) && await this.hasProjectAccess(link.projectId, actorId, 'read')) accessibleProjectLinks.push(link)
    }
    const projected = projectLegacyTicketLinks({ ...work, projectLinks: accessibleProjectLinks }, await this.legacyTickets())
    const accessible: WorkTicketLink[] = []
    for (const link of projected) {
      if (await this.projectExists(link.projectId) && await this.hasProjectAccess(link.projectId, actorId, 'read')) accessible.push(link)
    }
    return accessible
  }

  /** Accept a Step only against its latest successful Run and retained evidence. */
  async acceptStep(input: StepAcceptRequest, changedBy = 'user'): Promise<Work> {
    return this.serial(async () => {
      const request = stepAcceptSchema.parse(input)
      if (changedBy === 'system') throw new WorkServiceError('WORK_STEP_ACCEPTANCE_FORBIDDEN', 'Step acceptance requires an explicit human or trusted reviewer')
      const current = this.full(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      if (current.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict')
      const plan = (current.plans ?? []).find(item => item.planId === request.planId)
      if (!plan) throw new WorkServiceError('WORK_PLAN_NOT_FOUND', 'Plan not found: ' + request.planId)
      if (plan.revision !== request.expectedPlanRevision) throw new WorkServiceError('WORK_PLAN_REVISION_CONFLICT', 'Plan revision conflict')
      if (plan.status !== 'active' || current.activePlanId !== plan.planId) throw new WorkServiceError('WORK_PLAN_NOT_ACTIVE', 'Only Steps in the active Plan can be accepted')
      const step = (current.steps ?? []).find(item => item.stepId === request.stepId && item.planId === plan.planId)
      if (!step) throw new WorkServiceError('WORK_STEP_NOT_FOUND', 'Step not found: ' + request.stepId)
      if (step.revision !== request.expectedRevision) throw new WorkServiceError('WORK_STEP_REVISION_CONFLICT', 'Step revision conflict')
      if (!['ready', 'assigned', 'running', 'reviewing'].includes(step.status)) {
        throw new WorkServiceError('WORK_STEP_ACCEPTANCE_STATE_INVALID', 'Only a ready, assigned, running or reviewing Step can be accepted')
      }
      if (!areStepDependenciesSatisfied(step, (current.steps ?? []).filter(item => item.planId === plan.planId))) {
        throw new WorkServiceError('WORK_STEP_DEPENDENCIES_UNMET', 'Step dependencies must succeed or be skipped before acceptance')
      }
      const attempts = (current.runs ?? []).filter(run => run.stepId === step.stepId).sort((left, right) => left.attempt - right.attempt)
      const run = attempts.at(-1)
      if (!run || run.runId !== request.runId) throw new WorkServiceError('WORK_STEP_ACCEPTANCE_STALE_RUN', 'Acceptance must reference the latest Run attempt for this Step')
      if (run.status !== 'succeeded') throw new WorkServiceError('WORK_STEP_ACCEPTANCE_RUN_NOT_SUCCEEDED', 'Only a succeeded Run can be accepted')
      if (['test_engine', 'python_runtime'].includes(run.executorType) && (run.archiveComplete !== true || run.effectivePass !== true)) {
        throw new WorkServiceError('WORK_STEP_ACCEPTANCE_TEST_NOT_PASSED', 'Test acceptance requires a complete archived Python Runtime report with effectivePass=true')
      }
      if (['test_engine', 'python_runtime'].includes(run.executorType) && !run.evidenceRefs.some(item => item.kind === 'test_result')) {
        throw new WorkServiceError('WORK_STEP_ACCEPTANCE_TEST_REPORT_REQUIRED', 'Test acceptance requires a retained Python Runtime test_result EvidenceRef')
      }
      if (step.expectedArtifacts.length > 0 && run.evidenceRefs.filter(item => artifactEvidenceKinds.has(item.kind)).length < step.expectedArtifacts.length) {
        throw new WorkServiceError('WORK_STEP_ACCEPTANCE_ARTIFACT_EVIDENCE_REQUIRED', 'Expected artifacts require at least one output, test result, report or review EvidenceRef')
      }
      if (run.executorType === 'agent' && !run.evidenceRefs.some(item => agentEvidenceKinds.has(item.kind))) {
        throw new WorkServiceError('WORK_STEP_ACCEPTANCE_AGENT_EVIDENCE_REQUIRED', 'Agent Run success alone is insufficient; attach report, eval or review evidence')
      }
      if (!['agent', 'test_engine'].includes(run.executorType) && run.evidenceRefs.length === 0) {
        throw new WorkServiceError('WORK_STEP_ACCEPTANCE_EVIDENCE_REQUIRED', 'Step acceptance requires at least one EvidenceRef')
      }
      const at = this.now()
      const accepted = stepSchema.parse({
        ...step, status: 'succeeded', acceptedRunId: run.runId, acceptedAt: at,
        acceptedBy: changedBy, acceptanceReason: request.reason,
        revision: step.revision + 1,
        statusHistory: [...(step.statusHistory ?? []), {
          eventId: randomUUID(), from: step.status, to: 'succeeded', reason: request.reason,
          changedBy, changedAt: at, revision: step.revision + 1,
        }],
      })
      const nextPlan = planSchema.parse({ ...plan, revision: plan.revision + 1 })
      const updated = await this.updateRecord(request.workId, stored => {
        if (stored.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict')
        const currentPlan = (stored.plans ?? []).find(item => item.planId === request.planId)
        if (!currentPlan || currentPlan.revision !== request.expectedPlanRevision) throw new WorkServiceError('WORK_PLAN_REVISION_CONFLICT', 'Work Plan revision conflict')
        const currentStep = (stored.steps ?? []).find(item => item.stepId === request.stepId)
        if (!currentStep || currentStep.revision !== request.expectedRevision) throw new WorkServiceError('WORK_STEP_REVISION_CONFLICT', 'Work Step revision conflict')
        const latestRun = (stored.runs ?? []).filter(item => item.stepId === request.stepId).sort((left, right) => left.attempt - right.attempt).at(-1)
        if (!latestRun || latestRun.runId !== request.runId || latestRun.status !== 'succeeded') {
          throw new WorkServiceError('WORK_STEP_ACCEPTANCE_STALE_RUN', 'The accepted Run changed before the Step could be committed')
        }
        return workRecordSchema.parse({
          ...stored,
          plans: (stored.plans ?? []).map(item => item.planId === plan.planId ? nextPlan : item),
          steps: (stored.steps ?? []).map(item => item.stepId === step.stepId ? accepted : item),
          updatedAt: at,
          revision: stored.revision + 1,
        })
      })
      return publicWork(updated)
    }, workKeyOf(input))
  }

  private async verifyCompletionBaseline(work: Work): Promise<boolean> {
    if (!requiresUiBaseline(work)) return true
    try { return await this.verifyUiBaseline(work) } catch { return false }
  }

  async getCompletionGate(workId: string): Promise<WorkCompletionGate> {
    const work = await this.get(workId)
    if (!work) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + workId)
    return evaluateCompletionGate(work, this.now(), await this.verifyCompletionBaseline(work))
  }

  /** Read-only legacy Plan/Step projection. It reuses the exact Ticket association rules and never persists or mutates either domain. */
  async listLegacyPlans(workId: string, actorId = 'user'): Promise<LegacyPlanProjection[]> {
    const work = await this.get(workId)
    if (!work) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + workId)
    const accessibleProjectLinks: Work['projectLinks'] = []
    for (const link of work.projectLinks) {
      if (await this.projectExists(link.projectId) && await this.hasProjectAccess(link.projectId, actorId, 'read')) accessibleProjectLinks.push(link)
    }
    return projectLegacyPlans({ ...work, projectLinks: accessibleProjectLinks }, await this.legacyTickets())
  }

  /** Transition Work business state with mandatory rationale and an atomic append-only history entry. */
  async transition(input: WorkTransitionRequest, changedBy = 'user'): Promise<Work> {
    return this.serial(async () => {
      const request = workTransitionSchema.parse(input)
      const current = this.full(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      if (current.revision !== request.expectedRevision) {
        throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedRevision + ', current ' + current.revision)
      }
      const currentPublic = publicWork(current)
      const baselineVerified = request.to === 'completed' && await this.verifyCompletionBaseline(currentPublic)
      const gate = request.to === 'completed' ? evaluateCompletionGate(currentPublic, this.now(), baselineVerified) : undefined
      if (request.to === 'completed' && !gate?.canComplete) {
        const detail = gate?.blockers.map(item => item.code + ': ' + item.message).join('; ') ?? 'Completion gate unavailable'
        throw new WorkServiceError('WORK_COMPLETION_GATE_REQUIRED', detail)
      }
      try {
        assertWorkTransition(current.status, request.to, gate?.canComplete === true)
      } catch {
        throw new WorkServiceError('WORK_INVALID_TRANSITION', 'Invalid Work state transition: ' + current.status + ' -> ' + request.to)
      }

      const updated = await this.updateRecord(request.workId, stored => {
        if (stored.revision !== request.expectedRevision) {
          throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedRevision + ', current ' + stored.revision)
        }
        const storedGate = request.to === 'completed' ? evaluateCompletionGate(publicWork(stored), this.now(), baselineVerified) : undefined
        if (request.to === 'completed' && !storedGate?.canComplete) {
          throw new WorkServiceError('WORK_COMPLETION_GATE_REQUIRED', storedGate?.blockers.map(item => item.code + ': ' + item.message).join('; ') ?? 'Completion gate unavailable')
        }
        try {
          assertWorkTransition(stored.status, request.to, storedGate?.canComplete === true)
        } catch {
          throw new WorkServiceError('WORK_INVALID_TRANSITION', 'Invalid Work state transition: ' + stored.status + ' -> ' + request.to)
        }
        const at = this.now()
        const revision = stored.revision + 1
        return workRecordSchema.parse({
          ...stored,
          status: request.to,
          statusHistory: [
            ...(stored.statusHistory ?? []),
            {
              eventId: randomUUID(),
              from: stored.status,
              to: request.to,
              reason: request.reason,
              changedBy,
              changedAt: at,
              revision,
            },
          ],
          updatedAt: at,
          revision,
        })
      })
      return publicWork(updated)
    }, workKeyOf(input))
  }

  /** 归档是可恢复的可见性事实：不改状态、不追加状态历史，只冻结后续写入。 */
  async archive(input: WorkArchiveRequest, archivedBy = 'user'): Promise<Work> {
    return this.serial(async () => {
      const request = workArchiveSchema.parse(input)
      const current = this.full(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      if (current.revision !== request.expectedRevision) {
        throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedRevision + ', current ' + current.revision)
      }
      if (current.archivedAt) return publicWork(current)
      const blockers = workArchiveBlockers(current)
      if (blockers.length) throw new WorkServiceError('WORK_ARCHIVE_BLOCKED', blockers.join(' '))
      const at = this.now()
      const updated = await this.updateRecord(request.workId, stored => {
        if (stored.revision !== request.expectedRevision) {
          throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedRevision + ', current ' + stored.revision)
        }
        return workRecordSchema.parse({
          ...stored,
          archivedAt: at,
          archivedBy,
          ...(request.reason ? { archiveReason: request.reason } : {}),
          updatedAt: at,
          revision: stored.revision + 1,
        })
      }, { allowArchived: true })
      return publicWork(updated)
    }, workKeyOf(input))
  }

  async restore(input: WorkRestoreRequest): Promise<Work> {
    return this.serial(async () => {
      const request = workRestoreSchema.parse(input)
      const current = this.full(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      if (current.revision !== request.expectedRevision) {
        throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedRevision + ', current ' + current.revision)
      }
      if (!current.archivedAt) return publicWork(current)
      const at = this.now()
      const updated = await this.updateRecord(request.workId, stored => {
        if (stored.revision !== request.expectedRevision) {
          throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedRevision + ', current ' + stored.revision)
        }
        const next: Record<string, unknown> = { ...stored, updatedAt: at, revision: stored.revision + 1 }
        delete next.archivedAt
        delete next.archivedBy
        delete next.archiveReason
        return workRecordSchema.parse(next)
      }, { allowArchived: true })
      return publicWork(updated)
    }, workKeyOf(input))
  }

  /** 物理删除整行聚合；只有没有任何执行证据的 Work 可以删除。 */
  async delete(input: WorkDeleteRequest): Promise<WorkDeleteResult> {
    return this.serial(async () => {
      const request = workDeleteSchema.parse(input)
      const current = this.full(request.workId)
      if (!current) return { workId: request.workId, deleted: false }
      if (current.revision !== request.expectedRevision) {
        throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedRevision + ', current ' + current.revision)
      }
      const blockers = workDeleteBlockers(current)
      if (blockers.length) throw new WorkServiceError('WORK_DELETE_BLOCKED', blockers.join(' '))
      const deleted = await this.repository.delete(request.workId)
      return { workId: request.workId, deleted }
    }, workKeyOf(input))
  }

}
