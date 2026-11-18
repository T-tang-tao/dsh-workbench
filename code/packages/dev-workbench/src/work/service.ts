import { createHash, randomUUID } from 'node:crypto'
import { assertPlanTransition, assertStepTransition, assertValidStepDag, areStepDependenciesSatisfied, planAggregateSchema, planCreateSchema, planDecisionCreateSchema, planDecisionResolveSchema, planSchema, planTransitionSchema, planUpdateSchema, stepCreateSchema, stepSchema, stepTransitionSchema, stepUpdateSchema, assertWorkTransition, projectWorksListSchema, workCreateSchema, workListSchema, workProjectLinkCreateSchema, workProjectLinkSchema, workProjectUnlinkSchema, workRecordSchema, workSchema, workTransitionSchema, workUpdateSchema } from './model.ts'
import { projectLegacyTicketLinks } from './legacy-ticket-adapter.ts'
import { projectLegacyPlans } from './legacy-plan-adapter.ts'
import type { LegacyPlanProjection } from './legacy-plan-adapter.ts'
import type { LegacyTicketSnapshot } from '../shared/ports.ts'
import type { PlanAggregate, PlanCreateRequest, PlanDecision, PlanDecisionCreateRequest, PlanDecisionResolveRequest, PlanTransitionRequest, PlanUpdateRequest, StepCreateRequest, StepTransitionRequest, StepUpdateRequest, ProjectWorksListRequest, Work, WorkCreateRequest, WorkCreateResult, WorkListRequest, WorkProjectLinkCreateRequest, WorkProjectUnlinkRequest, WorkRecord, WorkTransitionRequest, WorkTicketLink, WorkUpdateRequest } from './model.ts'
import type { PlanRepositoryPort } from './plan-repository.ts'
import type { WorkRepositoryPort } from './repository.ts'
import { assertPlanAcceptanceAllowed, assertPlanChangeAllowed, createPlanChangeHistoryEntry } from './plan-governance.ts'

export class WorkServiceError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
    this.name = 'WorkServiceError'
  }
}

const hash = (value: string): string => createHash('sha256').update(value).digest('hex')

function publicWork(record: WorkRecord): Work {
  const { creationKeyHash: _key, creationPayloadHash: _payload, ...work } = record
  // Older Work rows predate statusHistory; schema defaults them to an empty audit trail.
  return structuredClone(workSchema.parse({ ...work, statusHistory: work.statusHistory ?? [] }))
}

/** Work application services serialize writes and use storage CAS for revision-checked updates. */
export class WorkService {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly repository: WorkRepositoryPort, private readonly now: () => string = () => new Date().toISOString(), private readonly projectExists: (projectId: string) => Promise<boolean> = async () => true, private readonly legacyTickets: () => Promise<LegacyTicketSnapshot[]> = async () => [], private readonly planRepository?: PlanRepositoryPort) {}

  private serial<T>(action: () => Promise<T>): Promise<T> {
    const result = this.queue.then(action)
    this.queue = result.catch(() => undefined)
    return result
  }

  async create(input: WorkCreateRequest): Promise<WorkCreateResult> {
    return this.serial(async () => {
      const request = workCreateSchema.parse(input)
      const data = {
        title: request.title,
        goal: request.goal,
        description: request.description ?? '',
        priority: request.priority ?? 'normal',
        origin: request.origin ?? { kind: 'manual', entry: 'global' },
        createdBy: request.createdBy ?? 'user',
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
      const at = this.now()
      const workId = randomUUID()
      const projectLinks = sourceRef ? [workProjectLinkSchema.parse({
        linkId: randomUUID(),
        workId,
        projectId: sourceRef.projectId,
        relationType: 'source',
        isPrimary: false,
        linkedAt: at,
        linkedBy: data.createdBy,
        revision: 1,
      })] : []
      const record = workRecordSchema.parse({
        workId,
        ...data,
        status: 'draft',
        projectLinks,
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
    })
  }

  async get(workId: string): Promise<Work | null> {
    const id = String(workId ?? '').trim()
    if (!id) throw new WorkServiceError('WORK_INVALID_ID', 'workId is required')
    const record = this.repository.get(id)
    return record ? publicWork(record) : null
  }

  async list(input: WorkListRequest = {}): Promise<Work[]> {
    const request = workListSchema.parse(input)
    return this.repository.all()
      .filter(record => !request.status || record.status === request.status)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.createdAt.localeCompare(a.createdAt))
      .slice(0, request.limit ?? 50)
      .map(publicWork)
  }

  async update(input: WorkUpdateRequest): Promise<Work> {
    return this.serial(async () => {
      const request = workUpdateSchema.parse(input)
      const current = this.repository.get(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      if (current.revision !== request.expectedRevision) {
        throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedRevision + ', current ' + current.revision)
      }

      const updated = await this.repository.update(request.workId, stored => {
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
    })
  }
  /** Link a registered Project to a Work; the Work row is the single atomic source of truth. */
  async linkProject(input: WorkProjectLinkCreateRequest, linkedBy = 'user'): Promise<Work> {
    return this.serial(async () => {
      const request = workProjectLinkCreateSchema.parse(input)
      if (!await this.projectExists(request.projectId)) throw new WorkServiceError('WORK_PROJECT_NOT_FOUND', 'Project is not registered or accessible: ' + request.projectId)
      const current = this.repository.get(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      if (current.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedWorkRevision + ', current ' + current.revision)
      if (current.projectLinks.some(link => link.projectId === request.projectId)) throw new WorkServiceError('WORK_PROJECT_ALREADY_LINKED', 'Project is already linked to this Work')
      const updated = await this.repository.update(request.workId, stored => {
        if (stored.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedWorkRevision + ', current ' + stored.revision)
        const at = this.now()
        const links = stored.projectLinks.map(link => request.isPrimary && link.isPrimary
          ? workProjectLinkSchema.parse({ ...link, relationType: 'context', isPrimary: false, revision: link.revision + 1 })
          : link)
        const link = workProjectLinkSchema.parse({
          linkId: randomUUID(), workId: request.workId, projectId: request.projectId,
          relationType: request.relationType, isPrimary: request.isPrimary, linkedAt: at, linkedBy, revision: 1,
        })
        return workRecordSchema.parse({ ...stored, projectLinks: [...links, link], updatedAt: at, revision: stored.revision + 1 })
      })
      return publicWork(updated)
    })
  }

  /** Unlink one Project without deleting the Work or its history. */
  async unlinkProject(input: WorkProjectUnlinkRequest): Promise<Work> {
    return this.serial(async () => {
      const request = workProjectUnlinkSchema.parse(input)
      const current = this.repository.get(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      if (current.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedWorkRevision + ', current ' + current.revision)
      if (!current.projectLinks.some(link => link.projectId === request.projectId)) throw new WorkServiceError('WORK_PROJECT_LINK_NOT_FOUND', 'Project is not linked to this Work')
      const updated = await this.repository.update(request.workId, stored => {
        if (stored.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedWorkRevision + ', current ' + stored.revision)
        return workRecordSchema.parse({ ...stored, projectLinks: stored.projectLinks.filter(link => link.projectId !== request.projectId), updatedAt: this.now(), revision: stored.revision + 1 })
      })
      return publicWork(updated)
    })
  }

  /** Project-side view is a query over the same Work records, never a copied Project task list. */
  async listProjectWorks(input: ProjectWorksListRequest): Promise<Work[]> {
    const request = projectWorksListSchema.parse(input)
    return this.repository.all()
      .filter(record => record.projectLinks.some(link => link.projectId === request.projectId))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.createdAt.localeCompare(a.createdAt))
      .slice(0, request.limit ?? 50)
      .map(publicWork)
  }
  /** Read-only projection over legacy Ticket records; this method never writes to either domain. */
  async listTicketLinks(workId: string): Promise<WorkTicketLink[]> {
    const work = await this.get(workId)
    if (!work) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + workId)
    const accessibleProjectLinks: Work['projectLinks'] = []
    for (const link of work.projectLinks) {
      if (await this.projectExists(link.projectId)) accessibleProjectLinks.push(link)
    }
    return projectLegacyTicketLinks({ ...work, projectLinks: accessibleProjectLinks }, await this.legacyTickets())
  }

  /** Read-only legacy Plan/Step projection. It reuses the exact Ticket association rules and never persists or mutates either domain. */
  async listLegacyPlans(workId: string): Promise<LegacyPlanProjection[]> {
    const work = await this.get(workId)
    if (!work) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + workId)
    const accessibleProjectLinks: Work['projectLinks'] = []
    for (const link of work.projectLinks) {
      if (await this.projectExists(link.projectId)) accessibleProjectLinks.push(link)
    }
    return projectLegacyPlans({ ...work, projectLinks: accessibleProjectLinks }, await this.legacyTickets())
  }


  private plans(): PlanRepositoryPort {
    if (!this.planRepository) throw new WorkServiceError('PLAN_STORAGE_UNAVAILABLE', 'Plan storage is not configured')
    return this.planRepository
  }

  async listPlans(workId: string): Promise<PlanAggregate[]> {
    const work = await this.get(workId)
    if (!work) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + workId)
    return this.plans().all().filter(item => item.plan.workId === workId).sort((a, b) => b.plan.version - a.plan.version)
  }

  async createPlan(input: PlanCreateRequest, createdBy = 'user'): Promise<PlanAggregate> {
    return this.serial(async () => {
      const request = planCreateSchema.parse(input)
      const work = this.repository.get(request.workId)
      if (!work) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      if (['completed', 'canceled'].includes(work.status)) throw new WorkServiceError('WORK_TERMINAL', 'A completed or canceled Work cannot receive a new Plan')
      if (work.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict')
      const existing = this.plans().all().filter(item => item.plan.workId === request.workId)
      const latest = existing.slice().sort((a, b) => b.plan.version - a.plan.version)[0]
      if (existing.some(item => ['draft', 'proposed', 'accepted', 'active'].includes(item.plan.status))) {
        throw new WorkServiceError('PLAN_ALREADY_OPEN', 'This Work already has a non-terminal Plan; finish or supersede it before creating another version')
      }
      const successorDecisionId = latest?.plan.status === 'superseded'
        ? [...latest.plan.changeHistory].reverse().find(entry => entry.changedFields.includes('status') && entry.decisionId)?.decisionId
        : undefined
      const successorDecision = successorDecisionId ? latest?.decisions.find(item => item.decisionId === successorDecisionId) : undefined
      if (latest?.plan.status === 'superseded' && (!successorDecision || successorDecision.status !== 'approved' || successorDecision.planVersion !== latest.plan.version || successorDecision.targetRevision + 1 !== latest.plan.revision)) {
        throw new WorkServiceError('PLAN_DECISION_STALE', 'A successor Plan requires the approved change Decision that superseded the previous Plan')
      }
      const at = this.now()
      const plan = planSchema.parse({
        planId: randomUUID(), workId: request.workId,
        version: existing.reduce((max, item) => Math.max(max, item.plan.version), 0) + 1,
        status: 'draft', goalSnapshot: request.goalSnapshot, nonGoals: request.nonGoals ?? [],
        acceptanceCriteria: request.acceptanceCriteria, createdBy, createdAt: at, revision: 1,
        ...(successorDecision && latest ? { supersedesPlanId: latest.plan.planId } : {}),
        changeHistory: [],
      })
      const changeHistory = successorDecision && latest ? [createPlanChangeHistoryEntry({
        fromPlan: latest.plan, toPlan: plan, reason: successorDecision.rationale,
        changedFields: ['goalSnapshot', 'acceptanceCriteria', 'steps'], changedBy, changedAt: at,
        decisionId: successorDecision.decisionId,
      })] : []
      const aggregate = planAggregateSchema.parse({ plan: { ...plan, changeHistory }, steps: [], decisions: [] })
      await this.plans().put(aggregate)
      return aggregate
    })
  }


  async updatePlan(input: PlanUpdateRequest, changedBy = 'user'): Promise<PlanAggregate> {
    return this.serial(async () => {
      const request = planUpdateSchema.parse(input)
      const current = this.plans().get(request.planId)
      if (!current) throw new WorkServiceError('PLAN_NOT_FOUND', 'Plan not found')
      if (current.plan.revision !== request.expectedRevision) throw new WorkServiceError('PLAN_REVISION_CONFLICT', 'Plan revision conflict')
      const changedFields = ['goalSnapshot', 'nonGoals', 'acceptanceCriteria'].filter(key => Object.hasOwn(request, key))
      try {
        assertPlanChangeAllowed(current.plan, current.steps, {
          planId: current.plan.planId, expectedRevision: request.expectedRevision, mode: 'in_place',
          reason: request.reason, changedFields,
        })
      } catch (error) {
        throw new WorkServiceError('PLAN_CHANGE_BLOCKED', error instanceof Error ? error.message : 'Plan cannot be changed in place')
      }
      const nextPlan = planSchema.parse({
        ...current.plan,
        ...(request.goalSnapshot !== undefined ? { goalSnapshot: request.goalSnapshot } : {}),
        ...(request.nonGoals !== undefined ? { nonGoals: request.nonGoals } : {}),
        ...(request.acceptanceCriteria !== undefined ? { acceptanceCriteria: request.acceptanceCriteria } : {}),
        revision: current.plan.revision + 1,
      })
      const history = createPlanChangeHistoryEntry({
        fromPlan: current.plan, toPlan: nextPlan, reason: request.reason, changedFields,
        changedBy, changedAt: this.now(),
      })
      return this.plans().update(request.planId, stored => {
        if (stored.plan.revision !== request.expectedRevision) throw new WorkServiceError('PLAN_REVISION_CONFLICT', 'Plan revision conflict')
        return planAggregateSchema.parse({ ...stored, plan: { ...nextPlan, changeHistory: [...stored.plan.changeHistory, history] } })
      })
    })
  }

  async updateStep(input: StepUpdateRequest, changedBy = 'user'): Promise<PlanAggregate> {
    return this.serial(async () => {
      const request = stepUpdateSchema.parse(input)
      const aggregate = this.plans().all().find(item => item.steps.some(step => step.stepId === request.stepId))
      if (!aggregate) throw new WorkServiceError('STEP_NOT_FOUND', 'Step not found')
      if (aggregate.plan.revision !== request.expectedPlanRevision) throw new WorkServiceError('PLAN_REVISION_CONFLICT', 'Plan revision conflict')
      const currentStep = aggregate.steps.find(step => step.stepId === request.stepId)!
      if (currentStep.revision !== request.expectedRevision) throw new WorkServiceError('STEP_REVISION_CONFLICT', 'Step revision conflict')
      try {
        assertPlanChangeAllowed(aggregate.plan, aggregate.steps, {
          planId: aggregate.plan.planId, expectedRevision: request.expectedPlanRevision, mode: 'in_place',
          reason: request.reason, changedFields: ['steps'],
        })
      } catch (error) {
        throw new WorkServiceError('PLAN_CHANGE_BLOCKED', error instanceof Error ? error.message : 'Plan Steps cannot be changed in place')
      }
      const nextStep = stepSchema.parse({
        ...currentStep,
        ...(request.title !== undefined ? { title: request.title } : {}),
        ...(request.objective !== undefined ? { objective: request.objective } : {}),
        ...(request.description !== undefined ? { description: request.description } : {}),
        ...(request.order !== undefined ? { order: request.order } : {}),
        ...(request.dependsOn !== undefined ? { dependsOn: request.dependsOn } : {}),
        ...(request.capabilityRequirements !== undefined ? { capabilityRequirements: request.capabilityRequirements } : {}),
        ...(Object.hasOwn(request, 'preferredCapabilityId') ? (request.preferredCapabilityId === null ? { preferredCapabilityId: undefined } : { preferredCapabilityId: request.preferredCapabilityId }) : {}),
        ...(request.inputRefs !== undefined ? { inputRefs: request.inputRefs } : {}),
        ...(request.expectedArtifacts !== undefined ? { expectedArtifacts: request.expectedArtifacts } : {}),
        ...(request.acceptanceCriteria !== undefined ? { acceptanceCriteria: request.acceptanceCriteria } : {}),
        ...(request.retryPolicy !== undefined ? { retryPolicy: request.retryPolicy } : {}),
        ...(request.timeoutSeconds !== undefined ? { timeoutSeconds: request.timeoutSeconds } : {}),
        ...(request.authorizationProfile !== undefined ? { authorizationProfile: request.authorizationProfile } : {}),
        revision: currentStep.revision + 1,
      })
      const steps = aggregate.steps.map(step => step.stepId === request.stepId ? nextStep : step)
      if (steps.some(step => steps.some(other => other.stepId !== step.stepId && other.order === step.order))) {
        throw new WorkServiceError('STEP_ORDER_CONFLICT', 'Step order must be unique within a Plan')
      }
      try { assertValidStepDag(steps) } catch (error) {
        throw new WorkServiceError('STEP_DAG_INVALID', error instanceof Error ? error.message : 'Invalid Step dependency graph')
      }
      const nextPlan = planSchema.parse({ ...aggregate.plan, revision: aggregate.plan.revision + 1 })
      const history = createPlanChangeHistoryEntry({
        fromPlan: aggregate.plan, toPlan: nextPlan, reason: request.reason,
        changedFields: ['steps'], changedBy, changedAt: this.now(),
      })
      return this.plans().update(aggregate.plan.planId, stored => {
        if (stored.plan.revision !== request.expectedPlanRevision) throw new WorkServiceError('PLAN_REVISION_CONFLICT', 'Plan revision conflict')
        const storedStep = stored.steps.find(step => step.stepId === request.stepId)
        if (!storedStep || storedStep.revision !== request.expectedRevision) throw new WorkServiceError('STEP_REVISION_CONFLICT', 'Step revision conflict')
        return planAggregateSchema.parse({
          ...stored, plan: { ...nextPlan, changeHistory: [...stored.plan.changeHistory, history] }, steps,
        })
      })
    })
  }

  async createStep(input: StepCreateRequest, changedBy = 'user'): Promise<PlanAggregate> {
    return this.serial(async () => {
      const request = stepCreateSchema.parse(input)
      const current = this.plans().get(request.planId)
      if (!current) throw new WorkServiceError('PLAN_NOT_FOUND', 'Plan not found')
      if (current.plan.revision !== request.expectedPlanRevision) throw new WorkServiceError('PLAN_REVISION_CONFLICT', 'Plan revision conflict')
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
        retryPolicy: request.retryPolicy,
        timeoutSeconds: request.timeoutSeconds,
        authorizationProfile: request.authorizationProfile,
        revision: 1,
      })
      try {
        assertPlanChangeAllowed(current.plan, current.steps, {
          planId: current.plan.planId, expectedRevision: request.expectedPlanRevision, mode: 'in_place',
          reason: request.reason, changedFields: ['steps'],
        })
      } catch (error) {
        throw new WorkServiceError('PLAN_CHANGE_BLOCKED', error instanceof Error ? error.message : 'Plan cannot be changed')
      }
      if (current.steps.some(item => item.order === step.order)) throw new WorkServiceError('STEP_ORDER_CONFLICT', 'Step order must be unique within a Plan')
      const steps = [...current.steps, step]
      try { assertValidStepDag(steps) } catch (error) {
        throw new WorkServiceError('STEP_DAG_INVALID', error instanceof Error ? error.message : 'Invalid Step dependency graph')
      }
      const nextPlan = planSchema.parse({ ...current.plan, revision: current.plan.revision + 1 })
      const history = createPlanChangeHistoryEntry({ fromPlan: current.plan, toPlan: nextPlan, reason: request.reason, changedFields: ['steps'], changedBy, changedAt: this.now() })
      return this.plans().update(request.planId, stored => {
        if (stored.plan.revision !== request.expectedPlanRevision) throw new WorkServiceError('PLAN_REVISION_CONFLICT', 'Plan revision conflict')
        return planAggregateSchema.parse({ ...stored, plan: { ...nextPlan, changeHistory: [...current.plan.changeHistory, history] }, steps })
      })
    })
  }

  async transitionStep(input: StepTransitionRequest): Promise<PlanAggregate> {
    return this.serial(async () => {
      const request = stepTransitionSchema.parse(input)
      const aggregate = this.plans().all().find(item => item.steps.some(step => step.stepId === request.stepId))
      if (!aggregate) throw new WorkServiceError('STEP_NOT_FOUND', 'Step not found')
      if (aggregate.plan.revision !== request.expectedPlanRevision) throw new WorkServiceError('PLAN_REVISION_CONFLICT', 'Plan revision conflict')
      const step = aggregate.steps.find(item => item.stepId === request.stepId)!
      if (step.revision !== request.expectedRevision) throw new WorkServiceError('STEP_REVISION_CONFLICT', 'Step revision conflict')
      if (['assigned', 'running', 'waiting_human', 'reviewing', 'succeeded', 'failed', 'skipped'].includes(request.to)) {
        throw new WorkServiceError('STEP_EXECUTION_ADAPTER_REQUIRED', 'Execution-related Step states are owned by the Run adapter and are not manually writable yet')
      }
      try { assertStepTransition(step.status, request.to) } catch {
        throw new WorkServiceError('STEP_INVALID_TRANSITION', 'Invalid Step state transition: ' + step.status + ' -> ' + request.to)
      }
      if (request.to === 'ready' && !areStepDependenciesSatisfied(step, aggregate.steps)) {
        throw new WorkServiceError('STEP_DEPENDENCIES_UNSATISFIED', 'Step dependencies must succeed or be skipped before this Step can become ready')
      }
      const at = this.now()
      const steps = aggregate.steps.map(item => item.stepId === request.stepId ? stepSchema.parse({
        ...item,
        status: request.to,
        revision: item.revision + 1,
        statusHistory: [...item.statusHistory, {
          eventId: randomUUID(), from: item.status, to: request.to, reason: request.reason,
          changedBy: 'user', changedAt: at, revision: item.revision + 1,
        }],
      }) : item)
      return this.plans().update(aggregate.plan.planId, stored => {
        if (stored.plan.revision !== request.expectedPlanRevision) throw new WorkServiceError('PLAN_REVISION_CONFLICT', 'Plan revision conflict')
        const currentStep = stored.steps.find(item => item.stepId === request.stepId)
        if (!currentStep || currentStep.revision !== request.expectedRevision) throw new WorkServiceError('STEP_REVISION_CONFLICT', 'Step revision conflict')
        return planAggregateSchema.parse({ ...stored, steps })
      })
    })
  }

  async createPlanDecision(input: PlanDecisionCreateRequest, requestedBy = 'user'): Promise<PlanAggregate> {
    return this.serial(async () => {
      const request = planDecisionCreateSchema.parse(input)
      const aggregate = this.plans().get(request.planId)
      if (!aggregate) throw new WorkServiceError('PLAN_NOT_FOUND', 'Plan not found')
      if (aggregate.plan.revision !== request.expectedPlanRevision) throw new WorkServiceError('PLAN_REVISION_CONFLICT', 'Plan revision conflict')
      if (request.decisionType === 'plan_acceptance' && aggregate.plan.status !== 'proposed') {
        throw new WorkServiceError('PLAN_DECISION_INVALID', 'Acceptance decisions can only be requested for a proposed Plan')
      }
      if (request.decisionType === 'plan_change' && !['accepted', 'active'].includes(aggregate.plan.status)) {
        throw new WorkServiceError('PLAN_DECISION_INVALID', 'Change decisions require an accepted or active Plan')
      }
      const decision: PlanDecision = {
        decisionId: randomUUID(), workId: aggregate.plan.workId, planId: aggregate.plan.planId,
        planVersion: aggregate.plan.version, targetRevision: aggregate.plan.revision,
        decisionType: request.decisionType, status: 'pending', requestedBy,
        rationale: request.rationale, conditions: request.conditions ?? [], policyRevision: request.policyRevision,
        createdAt: this.now(), ...(request.expiresAt ? { expiresAt: request.expiresAt } : {}),
      }
      return this.plans().update(request.planId, stored => {
        if (stored.plan.revision !== request.expectedPlanRevision) throw new WorkServiceError('PLAN_REVISION_CONFLICT', 'Plan revision conflict')
        return planAggregateSchema.parse({ ...stored, decisions: [...stored.decisions, decision] })
      })
    })
  }

  async resolvePlanDecision(input: PlanDecisionResolveRequest): Promise<PlanAggregate> {
    return this.serial(async () => {
      const request = planDecisionResolveSchema.parse(input)
      const aggregate = this.plans().get(request.planId)
      if (!aggregate) throw new WorkServiceError('PLAN_NOT_FOUND', 'Plan not found')
      if (aggregate.plan.revision !== request.expectedPlanRevision) throw new WorkServiceError('PLAN_REVISION_CONFLICT', 'Plan revision conflict')
      const decision = aggregate.decisions.find(item => item.decisionId === request.decisionId)
      if (!decision || decision.status !== 'pending') throw new WorkServiceError('PLAN_DECISION_NOT_PENDING', 'Decision is missing or already resolved')
      if (decision.planVersion !== aggregate.plan.version || decision.targetRevision !== aggregate.plan.revision) throw new WorkServiceError('PLAN_DECISION_STALE', 'Decision does not target current Plan revision')
      const at = this.now()
      return this.plans().update(request.planId, stored => {
        if (stored.plan.revision !== request.expectedPlanRevision) throw new WorkServiceError('PLAN_REVISION_CONFLICT', 'Plan revision conflict')
        const decisions = stored.decisions.map(item => item.decisionId === request.decisionId ? { ...item, status: request.outcome, decidedBy: request.decidedBy, decidedAt: at } : item)
        return planAggregateSchema.parse({ ...stored, decisions })
      })
    })
  }

  async transitionPlan(input: PlanTransitionRequest): Promise<PlanAggregate> {
    return this.serial(async () => {
      const request = planTransitionSchema.parse(input)
      const current = this.plans().get(request.planId)
      if (!current) throw new WorkServiceError('PLAN_NOT_FOUND', 'Plan not found')
      if (current.plan.revision !== request.expectedRevision) throw new WorkServiceError('PLAN_REVISION_CONFLICT', 'Plan revision conflict')
      try { assertPlanTransition(current.plan.status, request.to) } catch {
        throw new WorkServiceError('PLAN_INVALID_TRANSITION', 'Invalid Plan state transition: ' + current.plan.status + ' -> ' + request.to)
      }
      if (request.to === 'accepted') {
        const decision = current.decisions.find(item => item.decisionId === request.decisionId)
        if (!request.policyRevision) throw new WorkServiceError('PLAN_POLICY_REVISION_REQUIRED', 'Policy revision is required')
        try { assertPlanAcceptanceAllowed(current.plan, decision, request.policyRevision, new Date(this.now())) } catch (error) {
          throw new WorkServiceError('PLAN_DECISION_STALE', error instanceof Error ? error.message : 'Current approval required')
        }
      }
      if (request.to === 'rejected' && current.plan.status === 'proposed') {
        const decision = current.decisions.find(item => item.decisionId === request.decisionId)
        const expiresAt = decision?.expiresAt ? Date.parse(decision.expiresAt) : Number.POSITIVE_INFINITY
        if (!decision || decision.status !== 'rejected' || decision.decisionType !== 'plan_acceptance' ||
          decision.workId !== current.plan.workId || decision.planId !== current.plan.planId ||
          decision.planVersion !== current.plan.version || decision.targetRevision !== current.plan.revision ||
          decision.policyRevision !== request.policyRevision || expiresAt <= Date.parse(this.now())) {
          throw new WorkServiceError('PLAN_DECISION_STALE', 'A current rejection Decision for this exact Plan revision is required')
        }
      }
      if (request.to === 'superseded') {
        const decision = current.decisions.find(item => item.decisionId === request.decisionId)
        if (!request.policyRevision) throw new WorkServiceError('PLAN_POLICY_REVISION_REQUIRED', 'Policy revision is required')
        try {
          assertPlanChangeAllowed(current.plan, current.steps, {
            planId: current.plan.planId, expectedRevision: request.expectedRevision, mode: 'new_version',
            reason: request.reason, changedFields: ['status'],
            policyRevision: request.policyRevision, runtimeDisposition: request.runtimeDisposition,
          }, decision, new Date(this.now()))
        } catch (error) {
          throw new WorkServiceError('PLAN_CHANGE_BLOCKED', error instanceof Error ? error.message : 'Plan change approval required')
        }
      }
      if (request.to === 'completed' && (current.steps.length === 0 || current.steps.some(step => !['succeeded', 'skipped'].includes(step.status)))) {
        throw new WorkServiceError('PLAN_COMPLETION_GATE_REQUIRED', 'All Steps must be succeeded or skipped before completing the Plan')
      }
      const at = this.now()
      const plan = planSchema.parse({
        ...current.plan, status: request.to, revision: current.plan.revision + 1,
        ...(request.to === 'accepted' ? { acceptedAt: at } : {}),
        ...(request.to === 'active' ? { activatedAt: at } : {}),
      })
      const affectedStepIds = request.to === 'superseded'
        ? current.steps.filter(step => ['assigned', 'running', 'waiting_human', 'reviewing'].includes(step.status)).map(step => step.stepId)
        : []
      const history = createPlanChangeHistoryEntry({
        fromPlan: current.plan, toPlan: plan, reason: request.reason, changedFields: ['status'],
        changedBy: 'user', changedAt: at,
        ...(request.decisionId ? { decisionId: request.decisionId } : {}),
        ...(request.runtimeDisposition ? { runtimeDisposition: request.runtimeDisposition } : {}),
        affectedStepIds,
      })
      return this.plans().update(request.planId, stored => {
        if (stored.plan.revision !== request.expectedRevision) throw new WorkServiceError('PLAN_REVISION_CONFLICT', 'Plan revision conflict')
        return planAggregateSchema.parse({ ...stored, plan: { ...plan, changeHistory: [...stored.plan.changeHistory, history] } })
      })
    })
  }

  /** Transition Work business state with mandatory rationale and an atomic append-only history entry. */
  async transition(input: WorkTransitionRequest, changedBy = 'user', completionGateSatisfied = false): Promise<Work> {
    return this.serial(async () => {
      const request = workTransitionSchema.parse(input)
      const current = this.repository.get(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      if (current.revision !== request.expectedRevision) {
        throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedRevision + ', current ' + current.revision)
      }
      if (request.to === 'completed' && !completionGateSatisfied) {
        throw new WorkServiceError('WORK_COMPLETION_GATE_REQUIRED', 'Work cannot be completed until the Plan/Step/Artifact/Decision completion gate is satisfied')
      }
      try {
        assertWorkTransition(current.status, request.to, completionGateSatisfied)
      } catch {
        throw new WorkServiceError('WORK_INVALID_TRANSITION', 'Invalid Work state transition: ' + current.status + ' -> ' + request.to)
      }

      const updated = await this.repository.update(request.workId, stored => {
        if (stored.revision !== request.expectedRevision) {
          throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedRevision + ', current ' + stored.revision)
        }
        if (request.to === 'completed' && !completionGateSatisfied) {
          throw new WorkServiceError('WORK_COMPLETION_GATE_REQUIRED', 'Work cannot be completed until the completion gate is satisfied')
        }
        try {
          assertWorkTransition(stored.status, request.to, completionGateSatisfied)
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
    })
  }

}
