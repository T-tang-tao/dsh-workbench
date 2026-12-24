import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'
import { contextManifestSchema, stepContextPolicySchema } from '../context/manifest.js'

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

export const workProjectLinkAuditActionSchema = z.enum(['linked', 'primary_demoted', 'unlinked'])
export const workProjectLinkAuditEventSchema = z.object({
  eventId: z.string().uuid(),
  workId: z.string().uuid(),
  projectId: z.string().trim().min(1).max(256),
  linkId: z.string().uuid(),
  action: workProjectLinkAuditActionSchema,
  relationType: workRelationTypeSchema,
  isPrimary: z.boolean(),
  actorId: z.string().trim().min(1).max(256),
  occurredAt: z.string().min(1),
  reason: z.string().trim().min(1).max(1000),
  revision: z.number().int().positive(),
}).strict()

export const workProjectAccessActionSchema = z.enum(['read', 'link', 'unlink'])
export type WorkProjectLinkAuditAction = z.infer<typeof workProjectLinkAuditActionSchema>
export type WorkProjectLinkAuditEvent = z.infer<typeof workProjectLinkAuditEventSchema>
export type WorkProjectAccessAction = z.infer<typeof workProjectAccessActionSchema>
export interface WorkProjectAccessRequest {
  actorId: string
  projectId: string
  action: WorkProjectAccessAction
}
export type WorkProjectAccessResolver = (request: WorkProjectAccessRequest) => Promise<boolean>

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
  matchKind: z.enum(['ticket_source', 'shared_origin', 'work_link']),
  readOnly: z.literal(true),
  /** Ticket 的等待态；读取失败时缺省，不伪造。 */
  waitingOn: z.string().trim().min(1).max(64).optional(),
  /** 未完成 Ticket 为 true；只读投影，不驱动 Work 状态。 */
  open: z.boolean().optional(),
}).strict()

/** Work 与 SuperAgent 主控会话的持久绑定；不是 Work 状态，也不复制 Ticket 生命周期。 */
export const workMainControlSchema = z.object({
  sessionId: z.string().trim().min(1).max(256),
  workspaceRoot: z.string().trim().min(1).max(4000),
  projectId: z.string().trim().min(1).max(256).optional(),
  boundAt: z.string().min(1),
  boundBy: z.string().trim().min(1).max(256),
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
  if (['active', 'completed'].includes(plan.status) && !plan.activatedAt) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['activatedAt'], message: 'Active and completed Plans require activatedAt' })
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

export type WorkPlanStatus = z.infer<typeof planStatusSchema>
export type PlanDecision = z.infer<typeof planDecisionSchema>
export type PlanChangeHistoryEntry = z.infer<typeof planChangeHistoryEntrySchema>
export type Plan = z.infer<typeof planSchema>
export type PlanCreateRequest = z.infer<typeof planCreateSchema>
export type PlanTransitionRequest = z.infer<typeof planTransitionSchema>

const planTransitions: Record<WorkPlanStatus, readonly WorkPlanStatus[]> = {
  draft: ['proposed', 'rejected'],
  proposed: ['draft', 'accepted', 'rejected'],
  accepted: ['active', 'superseded'],
  active: ['completed', 'superseded'],
  completed: [],
  superseded: [],
  rejected: [],
}

export function canTransitionPlan(from: WorkPlanStatus, to: WorkPlanStatus): boolean {
  return planTransitions[from].includes(to)
}

export function assertPlanTransition(from: WorkPlanStatus, to: WorkPlanStatus): void {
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
  acceptedRunId: z.string().uuid().optional(),
  acceptedAt: z.string().min(1).optional(),
  acceptedBy: z.string().trim().min(1).max(256).optional(),
  acceptanceReason: z.string().trim().min(1).max(1000).optional(),
  retryPolicy: stepRetryPolicySchema.default({ maxAttempts: 1, retryOn: [] }),
  timeoutSeconds: z.number().int().min(1).max(604800).default(3600),
  authorizationProfile: z.string().trim().min(1).max(128),
  contextPolicy: stepContextPolicySchema.optional(),
  revision: z.number().int().positive(),
}).strict().superRefine((step, context) => {
  if (step.status === 'succeeded' && (!step.acceptedRunId || !step.acceptedAt || !step.acceptedBy || !step.acceptanceReason)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['acceptedRunId'], message: 'Succeeded Steps require an explicit Run-bound acceptance record' })
  }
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
  contextPolicy: stepContextPolicySchema.optional(),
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
  contextPolicy: stepContextPolicySchema.optional(),
}).strict().refine(value => ['title', 'objective', 'description', 'order', 'dependsOn', 'capabilityRequirements', 'preferredCapabilityId', 'inputRefs', 'expectedArtifacts', 'acceptanceCriteria', 'retryPolicy', 'timeoutSeconds', 'authorizationProfile', 'contextPolicy'].some(key => Object.hasOwn(value, key)), 'at least one Step field must be changed')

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
export type StepCreateRequest = z.input<typeof stepCreateSchema>
export type StepUpdateRequest = z.infer<typeof stepUpdateSchema>
export type StepTransitionRequest = z.infer<typeof stepTransitionSchema>

export const stepAcceptSchema = z.object({
  workId: z.string().uuid(),
  planId: z.string().uuid(),
  stepId: z.string().uuid(),
  runId: z.string().uuid(),
  expectedWorkRevision: z.number().int().positive(),
  expectedPlanRevision: z.number().int().positive(),
  expectedRevision: z.number().int().positive(),
  reason: z.string().trim().min(1).max(1000),
}).strict()
export type StepAcceptRequest = z.infer<typeof stepAcceptSchema>

export const workCompletionGateBlockerSchema = z.object({
  code: z.string().trim().min(1).max(128),
  message: z.string().trim().min(1).max(1000),
  planId: z.string().uuid().optional(),
  stepId: z.string().uuid().optional(),
}).strict()
export const workCompletionGateSchema = z.object({
  workId: z.string().uuid(),
  workRevision: z.number().int().positive(),
  canComplete: z.boolean(),
  blockers: z.array(workCompletionGateBlockerSchema),
  evaluatedAt: z.string().min(1),
}).strict()
export type WorkCompletionGate = z.infer<typeof workCompletionGateSchema>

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

/**
 * 聚合增长治理上限。Runs 与状态历史是追加型事实，长期只增不减：
 * 热行只保留近期窗口（内嵌上限），超出的部分迁到 workRuns / workStatusHistory
 * 两张归档表，按 workId 前缀键控；硬上限是兜底，任何写入超过它都视为聚合失控。
 */
export const WORK_INLINE_RUNS = 50
export const WORK_INLINE_STATUS_HISTORY = 200
export const WORK_MAX_RUNS = 500
export const WORK_MAX_STATUS_HISTORY = 2000
export const WORK_MAX_PLANS = 100
export const WORK_MAX_STEPS = 500
export const WORK_MAX_PLAN_DECISIONS = 500

export const runStatusSchema = z.enum(['queued', 'starting', 'running', 'succeeded', 'failed', 'timed_out', 'canceled', 'interrupted', 'rejected'])
export const runExecutorTypeSchema = z.enum(['agent', 'tool', 'test_engine', 'workbench_task', 'python_runtime', 'command_executor', 'external'])

/** Evidence metadata is a flat JSON map: the Remote codec cannot own recursive types such as z.json(). */
const runEvidenceMetadataValueSchema = z.union([z.string(), z.number(), z.boolean(), z.array(z.string())])

export const runEvidenceRefSchema = z.object({
  evidenceId: z.string().uuid(),
  kind: z.enum(['log', 'report', 'eval', 'review', 'commit', 'test_result', 'output', 'external_link']),
  sourceSystem: z.enum(['superagent', 'workbench', 'python_runtime', 'git', 'external']),
  sourceId: z.string().trim().min(1).max(512),
  locator: z.string().trim().min(1).max(4000),
  title: z.string().trim().min(1).max(256).optional(),
  mediaType: z.string().trim().min(1).max(128).optional(),
  checksum: z.string().trim().min(1).max(256).optional(),
  createdAt: z.string().min(1),
  metadata: z.record(z.string(), runEvidenceMetadataValueSchema).default({}),
}).strict()

export const runStatusHistoryEntrySchema = z.object({
  eventId: z.string().uuid(),
  from: runStatusSchema.nullable(),
  to: runStatusSchema,
  reason: z.string().trim().min(1).max(1000),
  changedBy: z.string().trim().min(1).max(256),
  changedAt: z.string().min(1),
  revision: z.number().int().positive(),
}).strict()

/** One immutable execution attempt; source-system IDs are retained, never substituted for runId. */
export const runSchema = z.object({
  runId: z.string().uuid(),
  workId: z.string().uuid(),
  stepId: z.string().uuid().optional(),
  executorType: runExecutorTypeSchema,
  status: runStatusSchema,
  attempt: z.number().int().positive(),
  retryOfRunId: z.string().uuid().optional(),
  retryReason: z.string().trim().min(1).max(1000).optional(),
  ticketId: z.string().trim().min(1).max(256).optional(),
  assignmentId: z.string().trim().min(1).max(256).optional(),
  sessionId: z.string().trim().min(1).max(256).optional(),
  taskId: z.string().trim().min(1).max(256).optional(),
  pythonRunId: z.string().trim().min(1).max(256).optional(),
  startedAt: z.string().min(1).optional(),
  endedAt: z.string().min(1).optional(),
  exitCode: z.number().int().optional(),
  errorSummary: z.string().max(5000).optional(),
  logRefs: z.array(z.string().trim().min(1).max(4000)).default([]),
  evidenceRefs: z.array(runEvidenceRefSchema).default([]),
  metrics: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
  environmentFingerprint: z.string().trim().max(512).optional(),
  codeRevision: z.string().trim().max(256).optional(),
  archiveComplete: z.boolean().default(false),
  effectivePass: z.boolean().optional(),
  idempotencyKey: z.string().trim().min(8).max(200),
  idempotencyPayloadHash: z.string().length(64),
  executionRequestHash: z.string().length(64).optional(),
  contextManifest: contextManifestSchema.optional(),
  statusHistory: z.array(runStatusHistoryEntrySchema).default([]),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  revision: z.number().int().positive(),
}).strict().superRefine((run, context) => {
  const terminal = ['succeeded', 'failed', 'timed_out', 'canceled', 'interrupted', 'rejected'].includes(run.status)
  if (terminal && !run.endedAt) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['endedAt'], message: 'Terminal Runs require endedAt' })
  }
  if (run.archiveComplete && !terminal) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['archiveComplete'], message: 'Run archive can only be complete after a terminal status' })
  }
  if (run.endedAt && !terminal) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['endedAt'], message: 'Only terminal Runs can have endedAt' })
  }
  if (run.statusHistory.length > 0 && run.statusHistory[run.statusHistory.length - 1].to !== run.status) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['statusHistory'], message: 'Latest Run status history must match the current status' })
  }
  if (new Set(run.logRefs).size !== run.logRefs.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['logRefs'], message: 'Run log references must be unique' })
  }
  if (run.status === 'running' && !run.startedAt) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['startedAt'], message: 'Running Runs require startedAt' })
  }
  if (run.startedAt && run.endedAt && Date.parse(run.endedAt) < Date.parse(run.startedAt)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['endedAt'], message: 'Run cannot end before it starts' })
  }
  if (run.retryOfRunId && !run.retryReason) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['retryReason'], message: 'Retry Runs require an explicit retry reason' })
  }
  if (!run.retryOfRunId && run.retryReason) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['retryReason'], message: 'retryReason is only valid when retryOfRunId is present' })
  }
  if (run.effectivePass === true && (run.status !== 'succeeded' || !run.archiveComplete || !['test_engine', 'python_runtime'].includes(run.executorType))) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['effectivePass'], message: 'Effective test pass requires a successful test run with a complete archive' })
  }
  if (new Set(run.evidenceRefs.map(item => item.evidenceId)).size !== run.evidenceRefs.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['evidenceRefs'], message: 'Evidence IDs must be unique within a Run' })
  }
})

export const runCreateSchema = z.object({
  workId: z.string().uuid(),
  expectedWorkRevision: z.number().int().positive(),
  idempotencyKey: z.string().trim().min(8).max(200),
  stepId: z.string().uuid().optional(),
  executorType: runExecutorTypeSchema,
  retryOfRunId: z.string().uuid().optional(),
  retryReason: z.string().trim().min(1).max(1000).optional(),
  ticketId: z.string().trim().min(1).max(256).optional(),
  assignmentId: z.string().trim().min(1).max(256).optional(),
  sessionId: z.string().trim().min(1).max(256).optional(),
  taskId: z.string().trim().min(1).max(256).optional(),
  pythonRunId: z.string().trim().min(1).max(256).optional(),
  environmentFingerprint: z.string().trim().max(512).optional(),
  codeRevision: z.string().trim().max(256).optional(),
  executionRequestHash: z.string().length(64).optional(),
}).strict().superRefine((request, context) => {
  if (request.retryOfRunId && !request.retryReason) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['retryReason'], message: 'Retry Runs require an explicit retry reason' })
  }
  if (!request.retryOfRunId && request.retryReason) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['retryReason'], message: 'retryReason is only valid when retryOfRunId is present' })
  }
})

export const agentRunStartSchema = z.object({
  workId: z.string().uuid(),
  stepId: z.string().uuid(),
  ticketId: z.string().trim().min(1).max(256),
  expectedWorkRevision: z.number().int().positive(),
  idempotencyKey: z.string().trim().min(8).max(200),
  retryOfRunId: z.string().uuid().optional(),
  retryReason: z.string().trim().min(1).max(1000).optional(),
  retryMode: z.enum(['new-session', 'reassign', 'resume']).optional(),
}).strict().superRefine((request, context) => {
  if (request.retryOfRunId && !request.retryReason) context.addIssue({ code: z.ZodIssueCode.custom, path: ['retryReason'], message: 'Retry requires an explicit reason' })
  if (!request.retryOfRunId && (request.retryReason || request.retryMode)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['retryMode'], message: 'Retry options require retryOfRunId' })
})

export type AgentRunStartRequest = z.infer<typeof agentRunStartSchema>

export const testRunStartSchema = z.object({
  workId: z.string().uuid(),
  stepId: z.string().uuid(),
  expectedWorkRevision: z.number().int().positive(),
  idempotencyKey: z.string().trim().min(8).max(200),
  retryOfRunId: z.string().uuid().optional(),
  retryReason: z.string().trim().min(1).max(1000).optional(),
  testRequest: z.object({
    projectId: z.string().trim().min(1).max(256),
    env: z.string().trim().min(1).max(256),
    suite: z.string().trim().min(1).max(256),
    level: z.string().trim().min(1).max(128),
    selection: z.enum(['all', 'selected', 'rerun-failed']),
    caseIds: z.array(z.string().trim().min(1).max(256)),
    nodeids: z.array(z.string().trim().min(1).max(2000)),
    keyword: z.string().max(512).optional(),
    report: z.enum(['json', 'html', 'allure']),
    output: z.string().max(2000).optional(),
    rerunFailed: z.string().max(256).optional(),
    planId: z.string().max(256).optional(),
  }).strict(),
}).strict().superRefine((request, context) => {
  if (request.retryOfRunId && !request.retryReason) context.addIssue({ code: z.ZodIssueCode.custom, path: ['retryReason'], message: 'Retry requires an explicit reason' })
  if (!request.retryOfRunId && request.retryReason) context.addIssue({ code: z.ZodIssueCode.custom, path: ['retryReason'], message: 'retryReason requires retryOfRunId' })
})

export type TestRunStartRequest = z.infer<typeof testRunStartSchema>

export const runUpdateSchema = z.object({
  workId: z.string().uuid(),
  runId: z.string().uuid(),
  expectedWorkRevision: z.number().int().positive(),
  expectedRevision: z.number().int().positive(),
  status: runStatusSchema.optional(),
  ticketId: z.string().trim().min(1).max(256).nullable().optional(),
  assignmentId: z.string().trim().min(1).max(256).nullable().optional(),
  sessionId: z.string().trim().min(1).max(256).nullable().optional(),
  taskId: z.string().trim().min(1).max(256).nullable().optional(),
  pythonRunId: z.string().trim().min(1).max(256).nullable().optional(),
  startedAt: z.string().min(1).nullable().optional(),
  endedAt: z.string().min(1).nullable().optional(),
  exitCode: z.number().int().nullable().optional(),
  errorSummary: z.string().max(5000).nullable().optional(),
  logRefs: z.array(z.string().trim().min(1).max(4000)).optional(),
  metrics: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  environmentFingerprint: z.string().trim().max(512).nullable().optional(),
  codeRevision: z.string().trim().max(256).nullable().optional(),
  archiveComplete: z.boolean().optional(),
  effectivePass: z.boolean().nullable().optional(),
  contextManifest: contextManifestSchema.optional(),
  reason: z.string().trim().min(1).max(1000),
}).strict().refine(value => ['status', 'ticketId', 'assignmentId', 'sessionId', 'taskId', 'pythonRunId', 'startedAt', 'endedAt', 'exitCode', 'errorSummary', 'logRefs', 'metrics', 'environmentFingerprint', 'codeRevision', 'archiveComplete', 'effectivePass', 'contextManifest'].some(key => Object.hasOwn(value, key)), 'at least one Run field must be changed')

export const runContextConfirmSchema = z.object({
  workId: z.string().uuid(),
  runId: z.string().uuid(),
  contextId: z.string().uuid(),
  expectedWorkRevision: z.number().int().positive(),
  expectedRevision: z.number().int().positive(),
  reason: z.string().trim().min(1).max(1000),
}).strict()

export type RunContextConfirmRequest = z.infer<typeof runContextConfirmSchema>

export const runEvidenceAppendSchema = z.object({
  workId: z.string().uuid(),
  runId: z.string().uuid(),
  expectedWorkRevision: z.number().int().positive(),
  expectedRevision: z.number().int().positive(),
  evidence: z.array(runEvidenceRefSchema).min(1).max(100),
}).strict()

export type RunStatus = z.infer<typeof runStatusSchema>
export type RunExecutorType = z.infer<typeof runExecutorTypeSchema>
export type RunEvidenceRef = z.infer<typeof runEvidenceRefSchema>
export type Run = z.infer<typeof runSchema>
export type RunCreateRequest = z.infer<typeof runCreateSchema>
export type RunUpdateRequest = z.infer<typeof runUpdateSchema>
export type RunEvidenceAppendRequest = z.infer<typeof runEvidenceAppendSchema>
export interface RunCreateResult { run: Run; replayed: boolean }

const runTransitions: Record<RunStatus, readonly RunStatus[]> = {
  queued: ['starting', 'canceled', 'rejected'],
  starting: ['running', 'failed', 'timed_out', 'canceled', 'interrupted', 'rejected'],
  running: ['succeeded', 'failed', 'timed_out', 'canceled', 'interrupted'],
  succeeded: [],
  failed: [],
  timed_out: [],
  canceled: [],
  interrupted: [],
  rejected: [],
}

export function canTransitionRun(from: RunStatus, to: RunStatus): boolean {
  return runTransitions[from].includes(to)
}

export function assertRunTransition(from: RunStatus, to: RunStatus): void {
  if (!canTransitionRun(from, to)) throw new Error('Invalid Run state transition: ' + from + ' -> ' + to)
}

export const artifactTypeSchema = z.enum(['document', 'code_change', 'test_report', 'test_case', 'dataset', 'analysis', 'review', 'package', 'link', 'other'])
export const artifactStatusSchema = z.enum(['generated', 'submitted', 'under_review', 'accepted', 'rejected', 'archived', 'superseded'])

const artifactLocatorSchema = z.string().trim().min(1).max(4000).refine(locator => {
  if (/[\u0000-\u001f]/.test(locator) || locator.split(/[\\/]/).includes('..')) return false
  if (/^https:\/\/(?![^/]*@)[^\s]+$/i.test(locator)) return true
  if (/^(work|project|python_runtime|python-runtime|superagent|git):\/\/[^\s]+$/i.test(locator)) return true
  if (/^[a-z][a-z0-9+.-]*:/i.test(locator)) return false
  if (locator.startsWith('/') || locator.startsWith('\\\\') || /^[a-z]:/i.test(locator)) return false
  return true
}, 'Artifact locator must be a safe URI or relative path')

export const artifactSourceRefSchema = z.object({
  sourceType: z.enum(['work', 'step', 'run', 'context_manifest', 'artifact', 'project_asset', 'external']),
  sourceId: z.string().trim().min(1).max(512),
  projectId: z.string().trim().min(1).max(256).optional(),
  sourceRevision: z.string().trim().max(512).optional(),
  locator: artifactLocatorSchema.optional(),
  checksum: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
}).strict().superRefine((source, context) => {
  if (source.sourceType === 'project_asset' && !source.projectId) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['projectId'], message: 'Project Asset source references require projectId' })
  }
})

export const artifactVersionSchema = z.object({
  version: z.number().int().positive(),
  locator: artifactLocatorSchema,
  mediaType: z.string().trim().min(1).max(128).optional(),
  checksum: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
  sourceRefs: z.array(artifactSourceRefSchema).max(100).default([]),
  runId: z.string().uuid().optional(),
  status: artifactStatusSchema.default('generated'),
  createdAt: z.string().min(1),
  createdBy: z.string().trim().min(1).max(256),
  idempotencyKey: z.string().trim().min(8).max(200).optional(),
  idempotencyPayloadHash: z.string().length(64).optional(),
  metadata: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
}).strict().superRefine((version, context) => {
  if (!!version.idempotencyKey !== !!version.idempotencyPayloadHash) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['idempotencyPayloadHash'], message: 'Artifact version idempotency key and payload hash must be provided together' })
  }
  const refs = new Set<string>()
  for (const [index, source] of version.sourceRefs.entries()) {
    const key = [source.sourceType, source.sourceId].join(':')
    if (refs.has(key)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['sourceRefs', index], message: 'Artifact source references must be unique' })
    refs.add(key)
  }
})

export const artifactSchema = z.object({
  artifactId: z.string().uuid(),
  workId: z.string().uuid(),
  workRevision: z.number().int().positive(),
  stepId: z.string().uuid().optional(),
  type: artifactTypeSchema,
  title: z.string().trim().min(1).max(256),
  status: artifactStatusSchema,
  latestVersion: z.number().int().positive(),
  versions: z.array(artifactVersionSchema).min(1).max(100).default([]),
  supersedesArtifactId: z.string().uuid().optional(),
  createdAt: z.string().min(1),
  createdBy: z.string().trim().min(1).max(256),
  updatedAt: z.string().min(1),
  revision: z.number().int().positive(),
  idempotencyKey: z.string().trim().min(8).max(200),
  idempotencyPayloadHash: z.string().length(64),
}).strict().superRefine((artifact, context) => {
  if (artifact.latestVersion !== artifact.versions.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['latestVersion'], message: 'Artifact versions must be contiguous from 1 to latestVersion' })
  }
  const latest = artifact.versions[artifact.versions.length - 1]
  if (latest && (latest.version !== artifact.latestVersion || latest.status !== artifact.status)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['status'], message: 'Artifact status and latest version must agree' })
  }
  for (const [index, version] of artifact.versions.entries()) {
    if (artifact.type === 'link' && !/^https:\/\/[^\s]+$/i.test(version.locator)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['versions', index, 'locator'], message: 'Link Artifacts must use HTTPS locators' })
    }
    if (version.version !== index + 1) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['versions', index, 'version'], message: 'Artifact versions must be append-only and sequential' })
    }
    if (artifact.type !== 'link' && !version.checksum) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['versions', index, 'checksum'], message: 'File and content Artifacts require a SHA-256 checksum' })
    }
    if (version.version > 1 && (!version.idempotencyKey || !version.idempotencyPayloadHash)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['versions', index, 'idempotencyKey'], message: 'Appended Artifact versions require idempotency metadata' })
    }
  }
})

export const artifactCreateSchema = z.object({
  workId: z.string().uuid(),
  expectedWorkRevision: z.number().int().positive(),
  idempotencyKey: z.string().trim().min(8).max(200),
  stepId: z.string().uuid().optional(),
  runId: z.string().uuid().optional(),
  type: artifactTypeSchema,
  title: z.string().trim().min(1).max(256),
  supersedesArtifactId: z.string().uuid().optional(),
  locator: artifactLocatorSchema,
  mediaType: z.string().trim().min(1).max(128).optional(),
  checksum: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
  sourceRefs: z.array(artifactSourceRefSchema).max(100).default([]),
  metadata: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
}).strict()

export const artifactVersionAppendSchema = z.object({
  workId: z.string().uuid(),
  artifactId: z.string().uuid(),
  expectedWorkRevision: z.number().int().positive(),
  expectedArtifactRevision: z.number().int().positive(),
  idempotencyKey: z.string().trim().min(8).max(200),
  runId: z.string().uuid().optional(),
  locator: artifactLocatorSchema,
  mediaType: z.string().trim().min(1).max(128).optional(),
  checksum: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
  sourceRefs: z.array(artifactSourceRefSchema).max(100).default([]),
  metadata: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
}).strict()

export type ArtifactType = z.infer<typeof artifactTypeSchema>
export type ArtifactStatus = z.infer<typeof artifactStatusSchema>
export type ArtifactSourceRef = z.infer<typeof artifactSourceRefSchema>
export type ArtifactVersion = z.infer<typeof artifactVersionSchema>
export type Artifact = z.infer<typeof artifactSchema>
export type ArtifactCreateRequest = z.input<typeof artifactCreateSchema>
export type ArtifactVersionAppendRequest = z.input<typeof artifactVersionAppendSchema>

export const artifactDecisionTypeSchema = z.enum(['artifact_review', 'asset_promotion'])
export const artifactDecisionStatusSchema = z.enum(['pending', 'approved', 'rejected'])
export const artifactPromotionTargetSchema = z.enum(['requirement', 'proposal', 'defect', 'ui_baseline'])
export const artifactPromotionStatusSchema = z.enum(['pending', 'succeeded', 'failed'])

export const artifactDecisionSchema = z.object({
  decisionId: z.string().uuid(),
  workId: z.string().uuid(),
  artifactId: z.string().uuid(),
  artifactRevision: z.number().int().positive(),
  artifactVersion: z.number().int().positive(),
  decisionType: artifactDecisionTypeSchema,
  status: artifactDecisionStatusSchema,
  requestedBy: z.string().trim().min(1).max(256),
  decidedBy: z.string().trim().min(1).max(256).optional(),
  rationale: z.string().trim().min(1).max(2000),
  resolutionReason: z.string().trim().min(1).max(2000).optional(),
  reviewStartedAt: z.string().min(1).optional(),
  reviewStartIdempotencyKey: z.string().trim().min(8).max(200).optional(),
  reviewStartPayloadHash: z.string().length(64).optional(),
  policyRevision: z.number().int().positive().default(1),
  targetProjectId: z.string().trim().min(1).max(256).optional(),
  targetType: artifactPromotionTargetSchema.optional(),
  idempotencyKey: z.string().trim().min(8).max(200),
  idempotencyPayloadHash: z.string().length(64),
  resolutionIdempotencyKey: z.string().trim().min(8).max(200).optional(),
  resolutionPayloadHash: z.string().length(64).optional(),
  resolvedArtifactRevision: z.number().int().positive().optional(),
  createdAt: z.string().min(1),
  decidedAt: z.string().min(1).optional(),
}).strict().superRefine((decision, context) => {
  if (decision.status === 'pending' && decision.decisionType !== 'artifact_review') {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['status'], message: 'Asset promotion decisions must be explicitly approved at creation' })
  }
  if (decision.decisionType === 'artifact_review' && ['approved', 'rejected'].includes(decision.status) && !decision.reviewStartedAt) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['reviewStartedAt'], message: 'Artifact review must enter under_review before a Decision is resolved' })
  }
  if (decision.decisionType === 'asset_promotion' && (!decision.targetProjectId || !decision.targetType)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['targetType'], message: 'Asset promotion decisions require a target Project and asset type' })
  }
  if (['approved', 'rejected'].includes(decision.status) && (!decision.decidedBy || !decision.decidedAt || !decision.resolvedArtifactRevision)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['decidedAt'], message: 'Resolved Artifact decisions require actor, time and resolved Artifact revision' })
  }
  if (!!decision.reviewStartIdempotencyKey !== !!decision.reviewStartPayloadHash) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['reviewStartPayloadHash'], message: 'Review-start idempotency key and hash must be provided together' })
  }
  if (!!decision.resolutionIdempotencyKey !== !!decision.resolutionPayloadHash) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['resolutionPayloadHash'], message: 'Decision resolution idempotency key and hash must be provided together' })
  }
})

export const artifactPromotionSchema = z.object({
  promotionId: z.string().uuid(),
  decisionId: z.string().uuid(),
  workId: z.string().uuid(),
  artifactId: z.string().uuid(),
  artifactVersion: z.number().int().positive(),
  artifactRevision: z.number().int().positive(),
  projectId: z.string().trim().min(1).max(256),
  targetType: artifactPromotionTargetSchema,
  status: artifactPromotionStatusSchema,
  idempotencyKey: z.string().trim().min(8).max(200),
  requestHash: z.string().length(64),
  targetAssetId: z.string().trim().min(1).max(512).optional(),
  targetRevision: z.number().int().positive().optional(),
  targetVersionId: z.string().trim().min(1).max(512).optional(),
  errorCode: z.string().trim().min(1).max(128).optional(),
  errorMessage: z.string().trim().min(1).max(2000).optional(),
  createdBy: z.string().trim().min(1).max(256),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  revision: z.number().int().positive(),
}).strict().superRefine((promotion, context) => {
  if (promotion.status === 'succeeded' && (!promotion.targetAssetId || promotion.targetRevision === undefined)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['targetAssetId'], message: 'Successful promotions require target asset identity and revision' })
  }
  if (promotion.status === 'failed' && (!promotion.errorCode || !promotion.errorMessage)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['errorCode'], message: 'Failed promotions require an error code and message' })
  }
})

export const artifactSubmitSchema = z.object({
  workId: z.string().uuid(),
  artifactId: z.string().uuid(),
  expectedWorkRevision: z.number().int().positive(),
  expectedArtifactRevision: z.number().int().positive(),
  artifactVersion: z.number().int().positive(),
  idempotencyKey: z.string().trim().min(8).max(200),
  rationale: z.string().trim().min(1).max(2000),
}).strict()

export const artifactDecisionStartReviewSchema = z.object({
  workId: z.string().uuid(),
  decisionId: z.string().uuid(),
  expectedWorkRevision: z.number().int().positive(),
  expectedArtifactRevision: z.number().int().positive(),
  idempotencyKey: z.string().trim().min(8).max(200),
}).strict()

export const artifactDecisionResolveSchema = z.object({
  workId: z.string().uuid(),
  decisionId: z.string().uuid(),
  expectedWorkRevision: z.number().int().positive(),
  expectedArtifactRevision: z.number().int().positive(),
  decision: z.enum(['approved', 'rejected']),
  reason: z.string().trim().min(1).max(2000),
  idempotencyKey: z.string().trim().min(8).max(200),
}).strict()

export const artifactPromotionPrepareSchema = z.object({
  workId: z.string().uuid(),
  artifactId: z.string().uuid(),
  expectedWorkRevision: z.number().int().positive(),
  expectedArtifactRevision: z.number().int().positive(),
  artifactVersion: z.number().int().positive(),
  projectId: z.string().trim().min(1).max(256),
  targetType: artifactPromotionTargetSchema,
  idempotencyKey: z.string().trim().min(8).max(200),
  requestHash: z.string().length(64),
  rationale: z.string().trim().min(1).max(2000),
}).strict()

const artifactPromotionRequirementPayloadSchema = z.object({
  expectedRevision: z.number().int().nonnegative(),
  requirementId: z.string().trim().min(1).max(128).optional(),
  moduleId: z.string().trim().min(1).max(128).optional(),
  title: z.string().trim().min(1).max(256).optional(),
  priority: z.string().trim().min(1).max(32).optional(),
  risk: z.string().trim().min(1).max(32).optional(),
  description: z.string().max(20000).optional(),
  acceptanceCriteria: z.array(z.string().trim().min(1).max(2000)).max(100).optional(),
  changes: z.object({
    title: z.string().trim().min(1).max(256).optional(),
    moduleId: z.string().trim().min(1).max(128).optional(),
    priority: z.string().trim().min(1).max(32).optional(),
    risk: z.string().trim().min(1).max(32).optional(),
    source: z.string().trim().max(4000).optional(),
    description: z.string().max(20000).optional(),
    acceptanceCriteria: z.array(z.object({ acId: z.string().trim().min(1), text: z.string().optional() })).max(100).optional(),
    addAcceptanceCriteria: z.array(z.string().trim().min(1).max(2000)).max(100).optional(),
    removeAcceptanceCriteria: z.array(z.string().trim().min(1)).max(100).optional(),
  }).strict().optional(),
}).strict().superRefine((payload, context) => {
  if (payload.requirementId && !payload.changes) context.addIssue({ code: z.ZodIssueCode.custom, path: ['changes'], message: 'Updating a requirement requires explicit version changes' })
  if (payload.requirementId && payload.changes && Object.keys(payload.changes).length === 0) context.addIssue({ code: z.ZodIssueCode.custom, path: ['changes'], message: 'Requirement version changes cannot be empty' })
  if (!payload.requirementId && payload.changes) context.addIssue({ code: z.ZodIssueCode.custom, path: ['requirementId'], message: 'Requirement changes require an existing requirementId' })
  if (!payload.requirementId && !payload.title) context.addIssue({ code: z.ZodIssueCode.custom, path: ['title'], message: 'Creating a requirement draft requires a title' })
  if (!payload.requirementId && !payload.moduleId) context.addIssue({ code: z.ZodIssueCode.custom, path: ['moduleId'], message: 'Creating a requirement draft requires a moduleId' })
  if (!payload.requirementId && payload.expectedRevision !== 0) context.addIssue({ code: z.ZodIssueCode.custom, path: ['expectedRevision'], message: 'Creating a requirement draft must start at revision 0' })
  if (payload.requirementId && payload.expectedRevision < 1) context.addIssue({ code: z.ZodIssueCode.custom, path: ['expectedRevision'], message: 'Updating a requirement requires a positive expected revision' })
})
const artifactPromotionProposalPayloadSchema = z.object({
  title: z.string().trim().min(1).max(256),
  description: z.string().trim().min(1).max(20000),
  module: z.string().trim().max(128).optional(),
  kind: z.enum(['new-module', 'iterate']).optional(),
  plan: z.string().max(20000).optional(),
  impact: z.string().max(10000).optional(),
  linkedRequirementIds: z.array(z.string().trim().min(1)).max(100).optional(),
  linkedFeedbackIds: z.array(z.string().trim().min(1)).max(100).optional(),
}).strict()
const artifactPromotionDefectPayloadSchema = z.object({
  title: z.string().trim().min(1).max(256),
  severity: z.enum(['low', 'medium', 'high']),
  expected: z.string().trim().min(1).max(10000),
  actual: z.string().trim().min(1).max(10000),
  moduleId: z.string().trim().min(1).max(128).optional(),
  evidence: z.array(z.string().trim().min(1).max(4000)).max(50).optional(),
  caseIds: z.array(z.string().trim().min(1)).max(100).optional(),
  requirementIds: z.array(z.string().trim().min(1)).max(100).optional(),
  runId: z.string().trim().min(1).max(256).optional(),
}).strict()
const artifactPromotionUiBaselinePayloadSchema = z.object({
  designId: z.string().trim().regex(/^UI-[A-Za-z0-9][A-Za-z0-9-]{2,63}$/),
  designVersion: z.number().int().positive().max(100000),
  manifestChecksum: z.string().regex(/^[a-f0-9]{64}$/i),
  screenIds: z.array(z.string().trim().min(1).max(200)).max(200).optional(),
  requirementRefs: z.array(z.string().trim().min(1).max(512)).max(100).optional(),
}).strict()

export const artifactPromotionRequestSchema = z.discriminatedUnion('targetType', [
  z.object({
    workId: z.string().uuid(), artifactId: z.string().uuid(),
    expectedWorkRevision: z.number().int().positive(), expectedArtifactRevision: z.number().int().positive(),
    artifactVersion: z.number().int().positive(), projectId: z.string().trim().min(1).max(256),
    targetType: z.literal('requirement'), idempotencyKey: z.string().trim().min(8).max(200),
    rationale: z.string().trim().min(1).max(2000), payload: artifactPromotionRequirementPayloadSchema,
  }).strict(),
  z.object({
    workId: z.string().uuid(), artifactId: z.string().uuid(),
    expectedWorkRevision: z.number().int().positive(), expectedArtifactRevision: z.number().int().positive(),
    artifactVersion: z.number().int().positive(), projectId: z.string().trim().min(1).max(256),
    targetType: z.literal('proposal'), idempotencyKey: z.string().trim().min(8).max(200),
    rationale: z.string().trim().min(1).max(2000), payload: artifactPromotionProposalPayloadSchema,
  }).strict(),
  z.object({
    workId: z.string().uuid(), artifactId: z.string().uuid(),
    expectedWorkRevision: z.number().int().positive(), expectedArtifactRevision: z.number().int().positive(),
    artifactVersion: z.number().int().positive(), projectId: z.string().trim().min(1).max(256),
    targetType: z.literal('defect'), idempotencyKey: z.string().trim().min(8).max(200),
    rationale: z.string().trim().min(1).max(2000), payload: artifactPromotionDefectPayloadSchema,
  }).strict(),
  z.object({
    workId: z.string().uuid(), artifactId: z.string().uuid(),
    expectedWorkRevision: z.number().int().positive(), expectedArtifactRevision: z.number().int().positive(),
    artifactVersion: z.number().int().positive(), projectId: z.string().trim().min(1).max(256),
    targetType: z.literal('ui_baseline'), idempotencyKey: z.string().trim().min(8).max(200),
    rationale: z.string().trim().min(1).max(2000), payload: artifactPromotionUiBaselinePayloadSchema,
  }).strict(),
])
export type ArtifactPromotionRequest = z.infer<typeof artifactPromotionRequestSchema>

export const artifactPromotionCompleteSchema = z.object({
  workId: z.string().uuid(),
  promotionId: z.string().uuid(),
  expectedWorkRevision: z.number().int().positive(),
  expectedPromotionRevision: z.number().int().positive(),
  status: z.enum(['succeeded', 'failed']),
  targetAssetId: z.string().trim().min(1).max(512).optional(),
  targetRevision: z.number().int().positive().optional(),
  targetVersionId: z.string().trim().min(1).max(512).optional(),
  errorCode: z.string().trim().min(1).max(128).optional(),
  errorMessage: z.string().trim().min(1).max(2000).optional(),
}).strict().superRefine((request, context) => {
  if (request.status === 'succeeded' && (!request.targetAssetId || request.targetRevision === undefined)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['targetAssetId'], message: 'Successful promotion completion requires target asset identity and revision' })
  }
  if (request.status === 'failed' && (!request.errorCode || !request.errorMessage)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['errorCode'], message: 'Failed promotion completion requires an error code and message' })
  }
})

export type ArtifactDecision = z.infer<typeof artifactDecisionSchema>
export type ArtifactPromotion = z.infer<typeof artifactPromotionSchema>
export type ArtifactSubmitRequest = z.input<typeof artifactSubmitSchema>
export type ArtifactDecisionStartReviewRequest = z.input<typeof artifactDecisionStartReviewSchema>
export type ArtifactDecisionResolveRequest = z.input<typeof artifactDecisionResolveSchema>
export type ArtifactPromotionPrepareRequest = z.input<typeof artifactPromotionPrepareSchema>
export type ArtifactPromotionCompleteRequest = z.input<typeof artifactPromotionCompleteSchema>

export const workSchema = z.object({
  workId: z.string().uuid(),
  title: z.string().min(1).max(200),
  goal: z.string().min(1).max(5000),
  description: z.string().max(10000),
  status: workStatusSchema,
  priority: workPrioritySchema,
  origin: workOriginSchema,
  /** 主控会话绑定；旧行没有该字段时按未绑定读取。 */
  mainControl: workMainControlSchema.optional(),
  projectLinks: z.array(workProjectLinkSchema).default([]),
  /** Project association changes are append-only facts stored with the Work row. */
  projectLinkHistory: z.array(workProjectLinkAuditEventSchema).max(2000).default([]),
  /** Plans, Steps and plan Decisions are stored atomically with their owning Work row. */
  plans: z.array(planSchema).max(WORK_MAX_PLANS).default([]),
  steps: z.array(stepSchema).max(WORK_MAX_STEPS).default([]),
  planDecisions: z.array(planDecisionSchema).max(WORK_MAX_PLAN_DECISIONS).default([]),
  /** 只保留内嵌窗口内的 Run；更早的终态 Run 由 WorkRepository 迁到 workRuns 归档表。 */
  runs: z.array(runSchema).max(WORK_MAX_RUNS).default([]),
  /** Artifact metadata and immutable version references are owned by the Work aggregate; payload bodies remain external. */
  artifacts: z.array(artifactSchema).max(500).default([]),
  artifactDecisions: z.array(artifactDecisionSchema).max(1000).default([]),
  artifactPromotions: z.array(artifactPromotionSchema).max(500).default([]),
  activePlanId: z.string().optional(),
  createdBy: z.string().min(1).max(256),
  createdAt: z.string(),
  updatedAt: z.string(),
  revision: z.number().int().positive(),
  /** Append-only state history stored on the Work row for atomic state + audit updates. */
  statusHistory: z.array(workStatusHistoryEntrySchema).max(WORK_MAX_STATUS_HISTORY).default([]),
  labels: z.array(z.string().min(1).max(50)),
  dueAt: z.string().optional(),
  owner: z.string().min(1).max(256).optional(),
  /** 归档只是可恢复的可见性事实，不改变 status 或状态历史。 */
  archivedAt: z.string().optional(),
  archivedBy: z.string().min(1).max(256).optional(),
  archiveReason: z.string().max(500).optional(),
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
  if (work.mainControl?.projectId && !projectIds.has(work.mainControl.projectId)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['mainControl', 'projectId'], message: 'Main-control project must be linked to the Work' })
  }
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
    if (step.acceptedRunId) {
      const acceptedRun = work.runs.find(run => run.runId === step.acceptedRunId && run.stepId === step.stepId)
      if (!acceptedRun || acceptedRun.status !== 'succeeded') {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ['steps', index, 'acceptedRunId'], message: 'Step acceptance must reference a succeeded Run for the same Step' })
      }
    }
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
  const runIds = new Set<string>()
  const runKeys = new Set<string>()
  const evidenceIds = new Set<string>()
  for (const [index, run] of work.runs.entries()) {
    if (run.workId !== work.workId) context.addIssue({ code: z.ZodIssueCode.custom, path: ['runs', index, 'workId'], message: 'Run must belong to its containing Work' })
    if (runIds.has(run.runId)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['runs', index, 'runId'], message: 'Duplicate Run ID' })
    if (runKeys.has(run.idempotencyKey)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['runs', index, 'idempotencyKey'], message: 'Run idempotency keys must be unique within Work' })
    if (run.stepId && !work.steps.some(step => step.stepId === run.stepId)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['runs', index, 'stepId'], message: 'Run Step must belong to the same Work' })
    if (run.retryOfRunId && !work.runs.some(previous => previous.runId === run.retryOfRunId && previous.workId === work.workId && previous.stepId === run.stepId && previous.attempt + 1 === run.attempt)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['runs', index, 'retryOfRunId'], message: 'Retry must reference the previous attempt for the same Step' })
    }
    for (const evidence of run.evidenceRefs) {
      if (evidenceIds.has(evidence.evidenceId)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['runs', index, 'evidenceRefs'], message: 'Evidence IDs must be unique within a Work' })
      evidenceIds.add(evidence.evidenceId)
    }
    runIds.add(run.runId)
    runKeys.add(run.idempotencyKey)
  }
  for (const field of ['sessionId', 'taskId', 'pythonRunId'] as const) {
    const ids = work.runs.map(run => run[field]).filter((id): id is string => !!id)
    if (new Set(ids).size !== ids.length) context.addIssue({ code: z.ZodIssueCode.custom, path: ['runs'], message: field + ' must identify at most one Run within a Work' })
  }
  const artifactIds = new Set<string>()
  const artifactKeys = new Set<string>()
  for (const [index, artifact] of work.artifacts.entries()) {
    if (artifact.workId !== work.workId) context.addIssue({ code: z.ZodIssueCode.custom, path: ['artifacts', index, 'workId'], message: 'Artifact must belong to its containing Work' })
    if (artifact.workRevision > work.revision) context.addIssue({ code: z.ZodIssueCode.custom, path: ['artifacts', index, 'workRevision'], message: 'Artifact Work revision cannot exceed its containing Work revision' })
    if (artifactIds.has(artifact.artifactId)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['artifacts', index, 'artifactId'], message: 'Duplicate Artifact ID' })
    if (artifactKeys.has(artifact.idempotencyKey)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['artifacts', index, 'idempotencyKey'], message: 'Artifact idempotency keys must be unique within Work' })
    if (artifact.stepId && !stepIds.has(artifact.stepId)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['artifacts', index, 'stepId'], message: 'Artifact Step must belong to the same Work' })
    if (artifact.supersedesArtifactId && artifact.supersedesArtifactId === artifact.artifactId) context.addIssue({ code: z.ZodIssueCode.custom, path: ['artifacts', index, 'supersedesArtifactId'], message: 'Artifact cannot supersede itself' })
    if (artifact.supersedesArtifactId && !work.artifacts.some(previous => previous.artifactId === artifact.supersedesArtifactId)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['artifacts', index, 'supersedesArtifactId'], message: 'Superseded Artifact must belong to the same Work' })
    for (const [versionIndex, version] of artifact.versions.entries()) {
      if (version.runId) {
        const run = work.runs.find(item => item.runId === version.runId)
        if (!run || (artifact.stepId && run.stepId !== artifact.stepId)) {
          context.addIssue({ code: z.ZodIssueCode.custom, path: ['artifacts', index, 'versions', versionIndex, 'runId'], message: 'Artifact Run must belong to the same Work and Step' })
        }
      }
      for (const [sourceIndex, source] of version.sourceRefs.entries()) {
        if (source.sourceType === 'work' && source.sourceId !== work.workId) context.addIssue({ code: z.ZodIssueCode.custom, path: ['artifacts', index, 'versions', versionIndex, 'sourceRefs', sourceIndex], message: 'Work source reference must match the owning Work' })
        if (source.sourceType === 'step' && !stepIds.has(source.sourceId)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['artifacts', index, 'versions', versionIndex, 'sourceRefs', sourceIndex], message: 'Step source reference must belong to the same Work' })
        if (source.sourceType === 'run' && !runIds.has(source.sourceId)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['artifacts', index, 'versions', versionIndex, 'sourceRefs', sourceIndex], message: 'Run source reference must belong to the same Work' })
        if (source.sourceType === 'context_manifest' && !work.runs.some(run => run.contextManifest?.contextId === source.sourceId)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['artifacts', index, 'versions', versionIndex, 'sourceRefs', sourceIndex], message: 'Context Manifest source must belong to a Run in the same Work' })
        if (source.sourceType === 'artifact' && !artifactIds.has(source.sourceId)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['artifacts', index, 'versions', versionIndex, 'sourceRefs', sourceIndex], message: 'Artifact source reference must point to an earlier Artifact in the same Work' })
      }
    }
    artifactIds.add(artifact.artifactId)
    artifactKeys.add(artifact.idempotencyKey)
  }
  const decisionIds = new Set<string>()
  const decisionKeys = new Set<string>()
  for (const [index, decision] of work.artifactDecisions.entries()) {
    const artifact = work.artifacts.find(item => item.artifactId === decision.artifactId)
    if (decision.workId !== work.workId || !artifact) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['artifactDecisions', index, 'artifactId'], message: 'Artifact Decision must reference an Artifact in the same Work' })
      continue
    }
    if (decisionIds.has(decision.decisionId)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['artifactDecisions', index, 'decisionId'], message: 'Duplicate Artifact Decision ID' })
    if (decisionKeys.has(decision.idempotencyKey)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['artifactDecisions', index, 'idempotencyKey'], message: 'Artifact Decision idempotency keys must be unique within Work' })
    if (decision.artifactVersion > artifact.versions.length || decision.artifactRevision > artifact.revision) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['artifactDecisions', index, 'artifactVersion'], message: 'Artifact Decision cannot reference a future Artifact version or revision' })
    }
    if (decision.resolvedArtifactRevision && decision.resolvedArtifactRevision > artifact.revision) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['artifactDecisions', index, 'resolvedArtifactRevision'], message: 'Resolved Artifact revision cannot exceed the current Artifact revision' })
    }
    if (decision.status === 'pending' && (decision.decisionType !== 'artifact_review' || !['submitted', 'under_review'].includes(artifact.status) || artifact.latestVersion !== decision.artifactVersion || artifact.revision !== decision.artifactRevision || (artifact.status === 'under_review' && !decision.reviewStartedAt) || (artifact.status === 'submitted' && !!decision.reviewStartedAt))) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['artifactDecisions', index, 'status'], message: 'Pending review Decision must bind the current submitted or under-review Artifact revision' })
    }
    if (decision.decisionType === 'asset_promotion' && (decision.status !== 'approved' || !['accepted', 'superseded'].includes(artifact.status) || artifact.latestVersion !== decision.artifactVersion || artifact.revision < decision.artifactRevision)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['artifactDecisions', index, 'artifactRevision'], message: 'Asset promotion Decision must remain bound to its accepted Artifact version' })
    }
    decisionIds.add(decision.decisionId)
    decisionKeys.add(decision.idempotencyKey)
  }
  const promotionIds = new Set<string>()
  const promotionKeys = new Set<string>()
  for (const [index, promotion] of work.artifactPromotions.entries()) {
    const decision = work.artifactDecisions.find(item => item.decisionId === promotion.decisionId)
    if (promotion.workId !== work.workId || !decision || decision.decisionType !== 'asset_promotion' || decision.status !== 'approved') {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['artifactPromotions', index, 'decisionId'], message: 'Artifact Promotion must reference an approved asset-promotion Decision in the same Work' })
    }
    if (decision && (decision.artifactId !== promotion.artifactId || decision.artifactVersion !== promotion.artifactVersion || decision.artifactRevision !== promotion.artifactRevision || decision.targetProjectId !== promotion.projectId || decision.targetType !== promotion.targetType)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['artifactPromotions', index, 'decisionId'], message: 'Artifact Promotion scope must match its approved Decision' })
    }
    if (!artifactIds.has(promotion.artifactId)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['artifactPromotions', index, 'artifactId'], message: 'Artifact Promotion must reference a Work Artifact' })
    }
    if (promotionIds.has(promotion.promotionId)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['artifactPromotions', index, 'promotionId'], message: 'Duplicate Artifact Promotion ID' })
    if (promotionKeys.has(promotion.idempotencyKey)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['artifactPromotions', index, 'idempotencyKey'], message: 'Artifact Promotion idempotency keys must be unique within Work' })
    promotionIds.add(promotion.promotionId)
    promotionKeys.add(promotion.idempotencyKey)
  }
  if (work.archivedAt && !work.archivedBy) context.addIssue({ code: z.ZodIssueCode.custom, path: ['archivedBy'], message: 'Archived Work requires archivedBy' })
  if (!work.archivedAt && (work.archivedBy || work.archiveReason)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['archivedAt'], message: 'Archived fields require archivedAt' })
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

/** 主控绑定不是状态变更：只记录会话与工作区锚点，不写 statusHistory。 */
export const workMainControlBindSchema = z.object({
  workId: z.string().uuid(),
  expectedRevision: z.number().int().positive(),
  sessionId: z.string().trim().min(1).max(256),
  workspaceRoot: z.string().trim().min(1).max(4000),
  projectId: z.string().trim().min(1).max(256).optional(),
  boundBy: z.string().trim().min(1).max(256).optional(),
}).strict()

export const workArchiveSchema = z.object({
  workId: z.string().uuid(),
  expectedRevision: z.number().int().positive(),
  reason: z.string().trim().min(1).max(500).optional(),
}).strict()

export const workRestoreSchema = z.object({
  workId: z.string().uuid(),
  expectedRevision: z.number().int().positive(),
}).strict()

export const workDeleteSchema = z.object({
  workId: z.string().uuid(),
  expectedRevision: z.number().int().positive(),
  reason: z.string().trim().min(1).max(500).optional(),
}).strict()

export const workListSchema = z.object({
  status: workStatusSchema.optional(),
  limit: z.number().int().min(1).max(100).optional(),
  /** 默认排除已归档 Work；为 true 时一并返回。 */
  includeArchived: z.boolean().optional(),
}).strict()

/** 服务端过滤 + 游标分页：状态/优先级/关键字都在服务端生效，不受已加载条数限制。 */
export const workPageRequestSchema = z.object({
  projectId: z.string().trim().min(1).max(256).optional(),
  queryMode: z.enum(['title-id']).optional(),
  status: workStatusSchema.optional(),
  priority: workPrioritySchema.optional(),
  query: z.string().trim().max(200).optional(),
  cursor: z.string().max(512).optional(),
  limit: z.number().int().min(1).max(100).optional(),
  includeArchived: z.boolean().optional(),
  /** Opt-in read-only direct Ticket activity projection for the Work list. */
  includeExecutionLinks: z.boolean().optional(),
}).strict()

export type WorkPageRequest = z.infer<typeof workPageRequestSchema>

export interface WorkPage {
  items: Work[]
  /** 过滤条件下的总条数（不随游标变化）。 */
  total: number
  hasMore: boolean
  nextCursor?: string
  executionLinks?: WorkTicketLink[]
  executionLinksUnavailable?: boolean
}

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
export type WorkMainControlBindRequest = z.infer<typeof workMainControlBindSchema>
export type WorkArchiveRequest = z.infer<typeof workArchiveSchema>
export type WorkRestoreRequest = z.infer<typeof workRestoreSchema>
export type WorkDeleteRequest = z.infer<typeof workDeleteSchema>
export interface WorkCreateResult { work: Work; replayed: boolean }
export interface WorkDeleteResult { workId: string; deleted: boolean }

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

/**
 * 归档行：热行只留近期窗口，冷数据按 `workId/runId`（或 `workId/eventId`）键控存放。
 * 归档行自带 workId，撤销工作项时按前缀清理，不需要全表扫描。
 */
export const archivedRunSchema = z.object({
  workId: z.string().uuid(),
  run: runSchema,
}).strict()
export const archivedStatusHistorySchema = z.object({
  workId: z.string().uuid(),
  entry: workStatusHistoryEntrySchema,
}).strict()
export type ArchivedRun = z.infer<typeof archivedRunSchema>
export type ArchivedStatusHistory = z.infer<typeof archivedStatusHistorySchema>

/** Run 历史分页请求：游标是 `[createdAt, runId]` 的 base64url 复合键，避免同毫秒抖动重复。 */
export const runPageRequestSchema = z.object({
  workId: z.string().uuid(),
  stepId: z.string().uuid().optional(),
  cursor: z.string().trim().max(512).optional(),
  limit: z.number().int().min(1).max(200).optional(),
}).strict()
export type RunPageRequest = z.infer<typeof runPageRequestSchema>

export interface RunPage {
  items: Run[]
  total: number
  hasMore: boolean
  nextCursor?: string
  /** 归档里还有更早的 Run，调用方按 nextCursor 继续翻而不是假设已取全。 */
  archived: boolean
}

export const workDomain = defineDomain({
  name: 'dev_workbench_works',
  version: 1,
  tables: {
    works: domainTable(workRecordSchema),
    work_runs: domainTable(archivedRunSchema),
    work_status_history: domainTable(archivedStatusHistorySchema),
  },
})
