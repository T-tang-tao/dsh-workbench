import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'

export const workStatusSchema = z.enum([
  'draft',
  'ready',
  'in_progress',
  'waiting_human',
  'blocked',
  'completed',
  'canceled',
  'failed',
])
export const workPrioritySchema = z.enum(['low', 'normal', 'high', 'urgent'])
export const workRelationTypeSchema = z.enum(['primary', 'context', 'affected', 'source', 'delivery'])

export const workSourceRefSchema = z.object({
  projectId: z.string().trim().min(1).max(256),
  assetType: z.enum(['requirement', 'defect', 'proposal', 'test_report']),
  assetId: z.string().trim().min(1).max(256),
}).strict()

export const workOriginSchema = z.object({
  kind: z.string().trim().min(1).max(64),
  entry: z.string().trim().max(128).optional(),
  sourceType: z.string().trim().max(64).optional(),
  sourceId: z.string().trim().max(256).optional(),
  sourceRef: workSourceRefSchema.optional(),
  sourceRevision: z.string().trim().max(128).optional(),
  sessionId: z.string().trim().max(256).optional(),
}).strict().superRefine((origin, context) => {
  if (origin.sourceRef && origin.sourceType && origin.sourceType !== origin.sourceRef.assetType) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['sourceType'], message: 'sourceType must match sourceRef.assetType' })
  }
  if (origin.sourceRef && origin.sourceId && origin.sourceId !== origin.sourceRef.assetId) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['sourceId'], message: 'sourceId must match sourceRef.assetId' })
  }
})

/** A durable association between one Work and one registered Project. */
export const workProjectLinkSchema = z.object({
  linkId: z.string().uuid(),
  workId: z.string().uuid(),
  projectId: z.string().trim().min(1).max(256),
  relationType: workRelationTypeSchema,
  isPrimary: z.boolean(),
  linkedAt: z.string().min(1),
  linkedBy: z.string().trim().min(1).max(256),
  revision: z.number().int().positive(),
}).strict().superRefine((link, context) => {
  if (link.isPrimary !== (link.relationType === 'primary')) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['isPrimary'], message: 'The primary flag must match the primary relation type' })
  }
})

export const workProjectLinkCreateSchema = z.object({
  workId: z.string().uuid(),
  projectId: z.string().trim().min(1).max(256),
  relationType: workRelationTypeSchema,
  isPrimary: z.boolean().default(false),
  expectedWorkRevision: z.number().int().positive(),
}).strict().superRefine((link, context) => {
  if (link.isPrimary !== (link.relationType === 'primary')) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['isPrimary'], message: 'The primary flag must match the primary relation type' })
  }
})

export const workProjectUnlinkSchema = z.object({
  workId: z.string().uuid(),
  projectId: z.string().trim().min(1).max(256),
  expectedWorkRevision: z.number().int().positive(),
}).strict()

export const projectWorksListSchema = z.object({
  projectId: z.string().trim().min(1).max(256),
  limit: z.number().int().min(1).max(100).optional(),
}).strict()


/** Read-only projection of a legacy SuperAgent Ticket; never persisted in the Work domain. */
export const workTicketLinkSchema = z.object({
  workId: z.string().uuid(),
  ticketId: z.string().trim().min(1).max(256),
  projectId: z.string().trim().min(1).max(256),
  title: z.string().max(1000),
  status: z.string().trim().min(1).max(64),
  stage: z.string().trim().min(1).max(64),
  ticketRevision: z.number().int().nonnegative(),
  createdAt: z.string(),
  updatedAt: z.string(),
  matchKind: z.enum(['ticket_source', 'shared_origin']),
  readOnly: z.literal(true),
}).strict()

export const planDecisionStatusSchema = z.enum(['pending', 'approved', 'rejected', 'expired', 'withdrawn'])
export const planDecisionTypeSchema = z.enum(['plan_acceptance', 'plan_change'])

/** A human/policy decision is bound to one exact Plan version and revision. */
export const planDecisionSchema = z.object({
  decisionId: z.string().uuid(),
  workId: z.string().uuid(),
  planId: z.string().uuid(),
  planVersion: z.number().int().positive(),
  targetRevision: z.number().int().positive(),
  decisionType: planDecisionTypeSchema,
  status: planDecisionStatusSchema,
  requestedBy: z.string().trim().min(1).max(256),
  decidedBy: z.string().trim().min(1).max(256).optional(),
  rationale: z.string().trim().min(1).max(2000),
  conditions: z.array(z.string().trim().min(1).max(1000)).max(50).default([]),
  policyRevision: z.number().int().positive(),
  affectedStepIds: z.array(z.string().uuid()).default([]),
  runtimeDisposition: z.enum(['continue_active_runs', 'stop_and_replan']).optional(),
  createdAt: z.string().min(1),
  decidedAt: z.string().min(1).optional(),
  expiresAt: z.string().min(1).optional(),
}).strict().superRefine((decision, context) => {
  if (['approved', 'rejected'].includes(decision.status) && (!decision.decidedBy || !decision.decidedAt)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['decidedAt'], message: 'Final decisions require decidedBy and decidedAt' })
  }
})

export const planChangeHistoryEntrySchema = z.object({
  eventId: z.string().uuid(),
  planId: z.string().uuid(),
  fromPlanId: z.string().uuid(),
  fromVersion: z.number().int().positive(),
  toVersion: z.number().int().positive(),
  fromRevision: z.number().int().positive(),
  toRevision: z.number().int().positive(),
  mode: z.enum(['in_place', 'new_version']),
  reason: z.string().trim().min(1).max(1000),
  changedFields: z.array(z.string().trim().min(1).max(128)).min(1).max(100).refine(fields => new Set(fields).size === fields.length, 'changedFields must be unique'),
  affectedStepIds: z.array(z.string().uuid()).default([]),
  runtimeDisposition: z.enum(['continue_active_runs', 'stop_and_replan']).optional(),
  decisionId: z.string().uuid().optional(),
  changedBy: z.string().trim().min(1).max(256),
  changedAt: z.string().min(1),
}).strict().superRefine((entry, context) => {
  if (entry.mode === 'in_place' && (entry.planId !== entry.fromPlanId || entry.toVersion !== entry.fromVersion || entry.toRevision <= entry.fromRevision)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['toRevision'], message: 'In-place changes must retain Plan identity/version and advance revision' })
  }
  if (entry.mode === 'new_version' && (entry.planId === entry.fromPlanId || entry.toVersion <= entry.fromVersion || entry.toRevision !== 1)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['toVersion'], message: 'New Plan versions require a new identity, higher version and initial revision 1' })
  }
  if (entry.mode === 'new_version' && !entry.decisionId) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['decisionId'], message: 'New Plan versions require a version-bound change decision' })
  }
  if (entry.affectedStepIds.length > 0 && !entry.runtimeDisposition) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['runtimeDisposition'], message: 'Affected active Steps require an explicit runtime disposition' })
  }
})

export const planStatusSchema = z.enum(['draft', 'proposed', 'accepted', 'active', 'completed', 'superseded', 'rejected'])

/** Versioned execution intent owned by Work; legacy Ticket.plan remains a separate compatibility source. */
export const planSchema = z.object({
  planId: z.string().uuid(),
  workId: z.string().uuid(),
  version: z.number().int().positive(),
  status: planStatusSchema,
  goalSnapshot: z.string().trim().min(1).max(5000),
  nonGoals: z.array(z.string().trim().min(1).max(1000)).default([]),
  acceptanceCriteria: z.array(z.string().trim().min(1).max(1000)).min(1).max(100).refine(items => new Set(items).size === items.length, 'acceptanceCriteria must be unique'),
  createdBy: z.string().trim().min(1).max(256),
  createdAt: z.string().min(1),
  acceptedAt: z.string().min(1).optional(),
  activatedAt: z.string().min(1).optional(),
  supersedesPlanId: z.string().uuid().optional(),
  revision: z.number().int().positive(),
  changeHistory: z.array(planChangeHistoryEntrySchema).default([]),
}).strict().superRefine((plan, context) => {
  if (['accepted', 'active', 'completed', 'superseded'].includes(plan.status) && !plan.acceptedAt) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['acceptedAt'], message: 'Accepted and later Plans require acceptedAt' })
  }
  if (['active', 'completed', 'superseded'].includes(plan.status) && !plan.activatedAt) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['activatedAt'], message: 'Active and later Plans require activatedAt' })
  }
})

export const planCreateSchema = z.object({
  workId: z.string().uuid(),
  expectedWorkRevision: z.number().int().positive(),
  goalSnapshot: z.string().trim().min(1).max(5000),
  nonGoals: z.array(z.string().trim().min(1).max(1000)).max(50).optional(),
  acceptanceCriteria: z.array(z.string().trim().min(1).max(1000)).min(1).max(100).refine(items => new Set(items).size === items.length, 'acceptanceCriteria must be unique'),
}).strict()

export const planTransitionSchema = z.object({
  workId: z.string().uuid(),
  planId: z.string().uuid(),
  expectedWorkRevision: z.number().int().positive(),
  expectedRevision: z.number().int().positive(),
  to: planStatusSchema,
  reason: z.string().trim().min(1).max(1000),
  runtimeDisposition: z.enum(['continue_active_runs', 'stop_and_replan']).optional(),
}).strict()

export type PlanStatus = z.infer<typeof planStatusSchema>
export type PlanDecision = z.infer<typeof planDecisionSchema>
export type PlanChangeHistoryEntry = z.infer<typeof planChangeHistoryEntrySchema>
export type Plan = z.infer<typeof planSchema>
export type PlanCreateRequest = z.infer<typeof planCreateSchema>
export type PlanTransitionRequest = z.infer<typeof planTransitionSchema>
export type StepCreateRequest = z.infer<typeof stepCreateSchema>
export type StepUpdateRequest = z.infer<typeof stepUpdateSchema>

const planTransitions: Record<PlanStatus, readonly PlanStatus[]> = {
  draft: ['proposed', 'rejected'],
  proposed: ['draft', 'accepted', 'rejected'],
  accepted: ['active', 'superseded'],
  active: ['completed', 'superseded'],
  completed: [],
  superseded: [],
  rejected: [],
}

export function canTransitionPlan(from: PlanStatus, to: PlanStatus): boolean {
  return planTransitions[from].includes(to)
}

export function assertPlanTransition(from: PlanStatus, to: PlanStatus): void {
  if (!canTransitionPlan(from, to)) throw new Error('Invalid Plan state transition: ' + from + ' -> ' + to)
}


export const stepStatusSchema = z.enum(['pending', 'ready', 'assigned', 'running', 'waiting_human', 'reviewing', 'succeeded', 'failed', 'blocked', 'canceled', 'skipped'])

export const stepRetryPolicySchema = z.object({
  maxAttempts: z.number().int().min(1).max(20).default(1),
  retryOn: z.array(z.enum(['transient_error', 'timeout', 'invalid_output', 'environment_error'])).default([]),
}).strict()

/** A schedulable, independently observable unit inside a versioned Plan. */
export const stepStatusHistoryEntrySchema = z.object({
  eventId: z.string().uuid(),
  from: stepStatusSchema.nullable(),
  to: stepStatusSchema,
  reason: z.string().trim().min(1).max(1000),
  changedBy: z.string().trim().min(1).max(256),
  changedAt: z.string().min(1),
  revision: z.number().int().positive(),
}).strict()

export const stepSchema = z.object({
  stepId: z.string().uuid(),
  planId: z.string().uuid(),
  title: z.string().trim().min(1).max(200),
  objective: z.string().trim().min(1).max(3000),
  description: z.string().max(10000).default(''),
  order: z.number().int().positive(),
  dependsOn: z.array(z.string().uuid()).default([]),
  capabilityRequirements: z.array(z.string().trim().min(1).max(128)).default([]),
  preferredCapabilityId: z.string().trim().min(1).max(256).optional(),
  inputRefs: z.array(z.string().trim().min(1).max(2000)).default([]),
  expectedArtifacts: z.array(z.string().trim().min(1).max(200)).default([]),
  acceptanceCriteria: z.array(z.string().trim().min(1).max(1000)).min(1),
  status: stepStatusSchema.default('pending'),
  statusHistory: z.array(stepStatusHistoryEntrySchema).default([]),
  retryPolicy: stepRetryPolicySchema.default({}),
  timeoutSeconds: z.number().int().min(1).max(604800).default(3600),
  authorizationProfile: z.string().trim().min(1).max(128),
  revision: z.number().int().positive(),
}).strict().superRefine((step, context) => {
  if (step.dependsOn.includes(step.stepId)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['dependsOn'], message: 'A Step cannot depend on itself' })
  }
  if (new Set(step.dependsOn).size !== step.dependsOn.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['dependsOn'], message: 'Step dependencies must be unique' })
  }
})

export const stepCreateSchema = z.object({
  workId: z.string().uuid(),
  planId: z.string().uuid(),
  expectedWorkRevision: z.number().int().positive(),
  expectedPlanRevision: z.number().int().positive(),
  title: z.string().trim().min(1).max(200),
  objective: z.string().trim().min(1).max(3000),
  description: z.string().max(10000).optional(),
  order: z.number().int().positive(),
  dependsOn: z.array(z.string().uuid()).max(100).default([]),
  capabilityRequirements: z.array(z.string().trim().min(1).max(128)).max(50).default([]),
  preferredCapabilityId: z.string().trim().min(1).max(256).optional(),
  inputRefs: z.array(z.string().trim().min(1).max(2000)).max(100).default([]),
  expectedArtifacts: z.array(z.string().trim().min(1).max(200)).max(100).default([]),
  acceptanceCriteria: z.array(z.string().trim().min(1).max(1000)).min(1).max(50),
  retryPolicy: stepRetryPolicySchema.optional(),
  timeoutSeconds: z.number().int().min(1).max(604800).optional(),
  authorizationProfile: z.string().trim().min(1).max(128),
}).strict()

export const stepUpdateSchema = z.object({
  workId: z.string().uuid(),
  planId: z.string().uuid(),
  stepId: z.string().uuid(),
  expectedWorkRevision: z.number().int().positive(),
  expectedPlanRevision: z.number().int().positive(),
  expectedRevision: z.number().int().positive(),
  title: z.string().trim().min(1).max(200).optional(),
  objective: z.string().trim().min(1).max(3000).optional(),
  description: z.string().max(10000).optional(),
  order: z.number().int().positive().optional(),
  dependsOn: z.array(z.string().uuid()).max(100).optional(),
  capabilityRequirements: z.array(z.string().trim().min(1).max(128)).max(50).optional(),
  preferredCapabilityId: z.string().trim().min(1).max(256).nullable().optional(),
  inputRefs: z.array(z.string().trim().min(1).max(2000)).max(100).optional(),
  expectedArtifacts: z.array(z.string().trim().min(1).max(200)).max(100).optional(),
  acceptanceCriteria: z.array(z.string().trim().min(1).max(1000)).min(1).max(50).optional(),
  retryPolicy: stepRetryPolicySchema.optional(),
  timeoutSeconds: z.number().int().min(1).max(604800).optional(),
  authorizationProfile: z.string().trim().min(1).max(128).optional(),
}).strict().refine(value => ['title', 'objective', 'description', 'order', 'dependsOn', 'capabilityRequirements', 'preferredCapabilityId', 'inputRefs', 'expectedArtifacts', 'acceptanceCriteria', 'retryPolicy', 'timeoutSeconds', 'authorizationProfile'].some(key => Object.hasOwn(value, key)), 'at least one Step field must be changed')

export const stepTransitionSchema = z.object({
  workId: z.string().uuid(),
  planId: z.string().uuid(),
  stepId: z.string().uuid(),
  expectedWorkRevision: z.number().int().positive(),
  expectedPlanRevision: z.number().int().positive(),
  expectedRevision: z.number().int().positive(),
  to: stepStatusSchema,
  reason: z.string().trim().min(1).max(1000),
}).strict()

export type StepStatus = z.infer<typeof stepStatusSchema>
export type StepRetryPolicy = z.infer<typeof stepRetryPolicySchema>
export type Step = z.infer<typeof stepSchema>
export type StepTransitionRequest = z.infer<typeof stepTransitionSchema>

const stepTransitions: Record<StepStatus, readonly StepStatus[]> = {
  pending: ['ready', 'blocked', 'canceled', 'skipped'],
  ready: ['assigned', 'blocked', 'canceled'],
  assigned: ['running', 'failed', 'blocked', 'canceled'],
  running: ['waiting_human', 'reviewing', 'succeeded', 'failed', 'blocked', 'canceled'],
  waiting_human: ['running', 'blocked', 'canceled'],
  reviewing: ['succeeded', 'failed', 'blocked'],
  succeeded: [],
  failed: ['ready', 'canceled'],
  blocked: ['ready', 'canceled'],
  canceled: [],
  skipped: [],
}

export function canTransitionStep(from: StepStatus, to: StepStatus): boolean {
  return stepTransitions[from].includes(to)
}

export function assertStepTransition(from: StepStatus, to: StepStatus): void {
  if (!canTransitionStep(from, to)) throw new Error('Invalid Step state transition: ' + from + ' -> ' + to)
}

export function areStepDependenciesSatisfied(step: Pick<Step, 'dependsOn'>, steps: readonly Step[]): boolean {
  const byId = new Map(steps.map(item => [item.stepId, item]))
  return step.dependsOn.every(id => {
    const dependency = byId.get(id)
    return !!dependency && (dependency.status === 'succeeded' || dependency.status === 'skipped')
  })
}

/** Validate that every dependency exists in the same Plan and that the graph is acyclic. */
export function assertValidStepDag(steps: readonly Step[]): void {
  const ids = new Set<string>()
  const planId = steps[0]?.planId
  for (const step of steps) {
    if (step.planId !== planId) throw new Error('All Steps in a DAG must belong to the same Plan')
    if (ids.has(step.stepId)) throw new Error('Duplicate Step ID: ' + step.stepId)
    ids.add(step.stepId)
  }
  const byId = new Map(steps.map(step => [step.stepId, step]))
  const visiting = new Set<string>()
  const visited = new Set<string>()
  const visit = (stepId: string): void => {
    if (visiting.has(stepId)) throw new Error('Step dependency cycle detected at: ' + stepId)
    if (visited.has(stepId)) return
    const step = byId.get(stepId)
    if (!step) throw new Error('Unknown Step dependency: ' + stepId)
    visiting.add(stepId)
    for (const dependencyId of step.dependsOn) {
      if (!byId.has(dependencyId)) throw new Error('Unknown Step dependency: ' + dependencyId)
      visit(dependencyId)
    }
    visiting.delete(stepId)
    visited.add(stepId)
  }
  for (const step of steps) visit(step.stepId)
}

export const workStatusHistoryEntrySchema = z.object({
  eventId: z.string().uuid(),
  from: workStatusSchema.nullable(),
  to: workStatusSchema,
  reason: z.string().trim().min(1).max(1000),
  changedBy: z.string().trim().min(1).max(256),
  changedAt: z.string().min(1),
  revision: z.number().int().positive(),
}).strict()

export const workSchema = z.object({
  workId: z.string().uuid(),
  title: z.string().min(1).max(200),
  goal: z.string().min(1).max(5000),
  description: z.string().max(10000),
  status: workStatusSchema,
  priority: workPrioritySchema,
  origin: workOriginSchema,
  projectLinks: z.array(workProjectLinkSchema).default([]),
  /** Plans, Steps and plan Decisions are stored atomically with their owning Work row. */
  plans: z.array(planSchema).default([]),
  steps: z.array(stepSchema).default([]),
  planDecisions: z.array(planDecisionSchema).default([]),
  activePlanId: z.string().optional(),
  createdBy: z.string().min(1).max(256),
  createdAt: z.string(),
  updatedAt: z.string(),
  revision: z.number().int().positive(),
  /** Append-only state history stored on the Work row for atomic state + audit updates. */
  statusHistory: z.array(workStatusHistoryEntrySchema).default([]),
  labels: z.array(z.string().min(1).max(50)),
  dueAt: z.string().optional(),
  owner: z.string().min(1).max(256).optional(),
}).strict().superRefine((work, context) => {
  const projectIds = new Set<string>()
  let primaryCount = 0
  for (const [index, link] of work.projectLinks.entries()) {
    if (link.workId !== work.workId) context.addIssue({ code: z.ZodIssueCode.custom, path: ['projectLinks', index, 'workId'], message: 'Project link must belong to its containing Work' })
    if (projectIds.has(link.projectId)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['projectLinks', index, 'projectId'], message: 'A Work cannot link the same Project more than once' })
    projectIds.add(link.projectId)
    if (link.isPrimary) primaryCount += 1
  }
  if (primaryCount > 1) context.addIssue({ code: z.ZodIssueCode.custom, path: ['projectLinks'], message: 'A Work can have at most one primary Project' })
  const planIds = new Set<string>()
  const planVersions = new Set<number>()
  for (const [index, plan] of work.plans.entries()) {
    if (plan.workId !== work.workId) context.addIssue({ code: z.ZodIssueCode.custom, path: ['plans', index, 'workId'], message: 'Plan must belong to its containing Work' })
    if (planIds.has(plan.planId)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['plans', index, 'planId'], message: 'Duplicate Plan ID' })
    if (planVersions.has(plan.version)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['plans', index, 'version'], message: 'Plan version must be unique within Work' })
    planIds.add(plan.planId)
    planVersions.add(plan.version)
  }
  const stepIds = new Set<string>()
  for (const [index, step] of work.steps.entries()) {
    if (!planIds.has(step.planId)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['steps', index, 'planId'], message: 'Step must reference a Plan in the same Work' })
    if (stepIds.has(step.stepId)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['steps', index, 'stepId'], message: 'Duplicate Step ID' })
    stepIds.add(step.stepId)
  }
  for (const plan of work.plans) {
    const planSteps = work.steps.filter(step => step.planId === plan.planId)
    try { assertValidStepDag(planSteps) } catch (error) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['steps'], message: error instanceof Error ? error.message : String(error) })
    }
    const orders = new Set<number>()
    for (const step of planSteps) {
      if (orders.has(step.order)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['steps'], message: 'Step order must be unique within a Plan' })
      orders.add(step.order)
    }
  }
  if (work.activePlanId && !work.plans.some(plan => plan.planId === work.activePlanId && plan.status === 'active')) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['activePlanId'], message: 'activePlanId must reference the active Plan' })
  }
  for (const [index, decision] of work.planDecisions.entries()) {
    const decisionPlan = work.plans.find(plan => plan.planId === decision.planId)
    if (decision.workId !== work.workId || !decisionPlan || decision.planVersion !== decisionPlan.version) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['planDecisions', index], message: 'Plan Decision must reference the exact Plan version in the same Work' })
    }
  }
})

// Idempotency metadata is stored with the Work row so a create is one durable write.
export const workRecordSchema = workSchema.extend({
  creationKeyHash: z.string().length(64),
  creationPayloadHash: z.string().length(64),
})

const labelsSchema = z.array(z.string().trim().min(1).max(50)).max(30)
  .refine(labels => new Set(labels).size === labels.length, 'labels must be unique')

export const workCreateSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(200),
  title: z.string().trim().min(1).max(200),
  goal: z.string().trim().min(1).max(5000),
  description: z.string().max(10000).optional(),
  priority: workPrioritySchema.optional(),
  origin: workOriginSchema.optional(),
  createdBy: z.string().trim().min(1).max(256).optional(),
  labels: labelsSchema.optional(),
  dueAt: z.string().max(64).refine(value => Number.isFinite(Date.parse(value)), 'dueAt must be a valid date-time').optional(),
  owner: z.string().trim().min(1).max(256).optional(),
}).strict()

export const workUpdateSchema = z.object({
  workId: z.string().uuid(),
  expectedRevision: z.number().int().positive(),
  title: z.string().trim().min(1).max(200).optional(),
  goal: z.string().trim().min(1).max(5000).optional(),
  description: z.string().max(10000).optional(),
  priority: workPrioritySchema.optional(),
  labels: labelsSchema.optional(),
  dueAt: z.string().max(64).refine(value => Number.isFinite(Date.parse(value)), 'dueAt must be a valid date-time').nullable().optional(),
  owner: z.string().trim().min(1).max(256).nullable().optional(),
}).strict().refine(
  value => ['title', 'goal', 'description', 'priority', 'labels', 'dueAt', 'owner'].some(key => Object.hasOwn(value, key)),
  'at least one Work field must be changed',
)

export const workTransitionSchema = z.object({
  workId: z.string().uuid(),
  expectedRevision: z.number().int().positive(),
  to: workStatusSchema,
  reason: z.string().trim().min(1).max(1000),
}).strict()

export const workListSchema = z.object({
  status: workStatusSchema.optional(),
  limit: z.number().int().min(1).max(100).optional(),
}).strict()

export type WorkStatus = z.infer<typeof workStatusSchema>
export type WorkPriority = z.infer<typeof workPrioritySchema>
export type WorkOrigin = z.infer<typeof workOriginSchema>
export type WorkProjectLink = z.infer<typeof workProjectLinkSchema>
export type WorkProjectLinkCreateRequest = z.infer<typeof workProjectLinkCreateSchema>
export type WorkProjectUnlinkRequest = z.infer<typeof workProjectUnlinkSchema>
export type ProjectWorksListRequest = z.infer<typeof projectWorksListSchema>
export type WorkTicketLink = z.infer<typeof workTicketLinkSchema>
export type Work = z.infer<typeof workSchema>
export type WorkRecord = z.infer<typeof workRecordSchema>
export type WorkCreateRequest = z.infer<typeof workCreateSchema>
export type WorkUpdateRequest = z.infer<typeof workUpdateSchema>
export type WorkListRequest = z.infer<typeof workListSchema>
export type WorkStatusHistoryEntry = z.infer<typeof workStatusHistoryEntrySchema>
export type WorkTransitionRequest = z.infer<typeof workTransitionSchema>
export interface WorkCreateResult { work: Work; replayed: boolean }

const transitions: Record<WorkStatus, readonly WorkStatus[]> = {
  draft: ['ready', 'canceled'],
  ready: ['in_progress', 'canceled'],
  in_progress: ['waiting_human', 'blocked', 'completed', 'canceled', 'failed'],
  waiting_human: ['in_progress', 'blocked', 'canceled'],
  blocked: ['in_progress', 'canceled'],
  completed: [],
  canceled: [],
  failed: ['ready'],
}

/** The completion gate must be supplied by the Plan/Step/Decision layer, not by an Agent reply. */
export function canTransitionWork(from: WorkStatus, to: WorkStatus, completionGateSatisfied = false): boolean {
  if (to === 'completed' && !completionGateSatisfied) return false
  return transitions[from].includes(to)
}

export function assertWorkTransition(from: WorkStatus, to: WorkStatus, completionGateSatisfied = false): void {
  if (!canTransitionWork(from, to, completionGateSatisfied)) {
    throw new Error('Invalid Work state transition: ' + from + ' -> ' + to)
  }
}

export const workDomain = defineDomain({
  name: 'dev_workbench_works',
  version: 1,
  tables: {
    works: domainTable(workRecordSchema),
  },
})
