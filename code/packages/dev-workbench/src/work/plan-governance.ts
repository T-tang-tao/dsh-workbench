import { randomUUID } from 'node:crypto'
import { planChangeHistoryEntrySchema, planSchema } from './model.ts'
import type { Plan, PlanChangeHistoryEntry, PlanDecision, WorkPlanStatus, Step } from './model.ts'

export type PlanChangeMode = 'in_place' | 'new_version'
export type RuntimeStepDisposition = 'continue_active_runs' | 'stop_and_replan'

export interface PlanChangeAssessment {
  blocked: boolean
  mode: PlanChangeMode | 'blocked'
  requiresDecision: boolean
  requiresRuntimeDisposition: boolean
  affectedStepIds: string[]
  reason: string
}

export interface PlanChangeCommand {
  planId: string
  expectedRevision: number
  mode: PlanChangeMode
  reason: string
  changedFields: string[]
  runtimeDisposition?: RuntimeStepDisposition
  policyRevision?: number
}

/** A decision is reusable only for the exact Plan identity, version and revision it reviewed. */
export function isPlanDecisionCurrent(
  plan: Pick<Plan, 'workId' | 'planId' | 'version' | 'revision'>,
  decision: PlanDecision,
  decisionType: PlanDecision['decisionType'],
  expectedPolicyRevision: number,
  now = new Date(),
): boolean {
  if (
    decision.status !== 'approved' ||
    decision.workId !== plan.workId ||
    decision.policyRevision !== expectedPolicyRevision ||
    decision.decisionType !== decisionType ||
    decision.planId !== plan.planId ||
    decision.planVersion !== plan.version ||
    decision.targetRevision !== plan.revision
  ) return false
  if (!decision.expiresAt) return true
  const expiresAt = Date.parse(decision.expiresAt)
  return Number.isFinite(expiresAt) && expiresAt > now.getTime()
}

export function assertPlanDecisionCurrent(
  plan: Pick<Plan, 'workId' | 'planId' | 'version' | 'revision'>,
  decision: PlanDecision | undefined,
  decisionType: PlanDecision['decisionType'],
  expectedPolicyRevision: number,
  now = new Date(),
): asserts decision is PlanDecision {
  if (!decision || !isPlanDecisionCurrent(plan, decision, decisionType, expectedPolicyRevision, now)) {
    throw new Error('PLAN_DECISION_STALE: an approved decision for the exact Plan version and revision is required')
  }
}

/**
 * Accepted/active Plans and Plans with any execution history are immutable.
 * Running steps require an explicit disposition before a successor can be proposed.
 */
export function assessPlanChange(plan: Plan, steps: readonly Step[]): PlanChangeAssessment {
  if (steps.some(step => step.planId !== plan.planId)) throw new Error('PLAN_STEP_MISMATCH: every Step must belong to the target Plan')
  if (['completed', 'superseded', 'rejected'].includes(plan.status)) {
    return {
      blocked: true,
      mode: 'blocked',
      requiresDecision: false,
      requiresRuntimeDisposition: false,
      affectedStepIds: [],
      reason: 'Terminal Plans cannot be changed; create a new Plan from the Work instead.',
    }
  }
  const started = steps.filter(step => !['pending', 'ready'].includes(step.status))
  const active = steps.filter(step => ['assigned', 'running', 'waiting_human', 'reviewing'].includes(step.status))
  const requiresNewVersion = ['accepted', 'active'].includes(plan.status) || started.length > 0
  return {
    blocked: false,
    mode: requiresNewVersion ? 'new_version' : 'in_place',
    requiresDecision: requiresNewVersion,
    requiresRuntimeDisposition: active.length > 0,
    affectedStepIds: active.map(step => step.stepId),
    reason: requiresNewVersion
      ? 'Accepted/active or executed Plans must be changed through a new version; execution history remains attached to the old version.'
      : 'An unaccepted Plan with no execution history may be edited in place using revision CAS.',
  }
}

/** Enforce CAS, immutable execution history, version-bound approval and active-run disposition. */
export function assertPlanChangeAllowed(
  plan: Plan,
  steps: readonly Step[],
  command: PlanChangeCommand,
  decision?: PlanDecision,
  now = new Date(),
): PlanChangeAssessment {
  if (command.planId !== plan.planId) throw new Error('PLAN_ID_MISMATCH: change command targets another Plan')
  if (command.expectedRevision !== plan.revision) throw new Error('PLAN_REVISION_CONFLICT: expected Plan revision does not match')
  if (!command.reason.trim() || !command.changedFields.length || new Set(command.changedFields).size !== command.changedFields.length) {
    throw new Error('PLAN_CHANGE_INVALID: reason and unique changedFields are required')
  }
  const assessment = assessPlanChange(plan, steps)
  if (assessment.blocked) throw new Error('PLAN_CHANGE_BLOCKED: ' + assessment.reason)
  if (command.mode !== assessment.mode) {
    throw new Error(assessment.mode === 'new_version'
      ? 'PLAN_NEW_VERSION_REQUIRED: create a successor Plan; do not overwrite the accepted or executed version'
      : 'PLAN_IN_PLACE_CHANGE_REQUIRED: this unaccepted Plan can be revised in place')
  }
  if (assessment.requiresRuntimeDisposition && !command.runtimeDisposition) {
    throw new Error('PLAN_RUNTIME_DISPOSITION_REQUIRED: choose whether active runs continue or stop before replanning')
  }
  if (assessment.requiresDecision) {
    if (!command.policyRevision || !Number.isInteger(command.policyRevision)) throw new Error('PLAN_POLICY_REVISION_REQUIRED: current policy revision is required')
    assertPlanDecisionCurrent(plan, decision, 'plan_change', command.policyRevision, now)
  }
  return assessment
}

/** Activation requires a separate acceptance decision; a plan-change approval is not interchangeable. */
export function assertPlanAcceptanceAllowed(plan: Plan, decision: PlanDecision | undefined, policyRevision: number, now = new Date()): void {
  if (plan.status !== 'proposed') throw new Error('PLAN_NOT_PROPOSED: only a proposed Plan can be accepted')
  assertPlanDecisionCurrent(plan, decision, 'plan_acceptance', policyRevision, now)
}

/** Build the append-only event after the caller has successfully applied a revision/version change. */
export function createPlanChangeHistoryEntry(input: {
  fromPlan: Plan
  toPlan: Plan
  reason: string
  changedFields: string[]
  changedBy: string
  changedAt: string
  affectedStepIds?: string[]
  runtimeDisposition?: RuntimeStepDisposition
  decisionId?: string
}): PlanChangeHistoryEntry {
  const { fromPlan, toPlan } = input
  const mode: PlanChangeMode = fromPlan.planId === toPlan.planId ? 'in_place' : 'new_version'
  if (fromPlan.workId !== toPlan.workId) throw new Error('PLAN_WORK_MISMATCH: successor Plan must belong to the same Work')
  if (mode === 'in_place' && (fromPlan.version !== toPlan.version || toPlan.revision <= fromPlan.revision)) {
    throw new Error('PLAN_HISTORY_INVALID: in-place edits must preserve version and advance revision')
  }
  if (mode === 'new_version' && (toPlan.version <= fromPlan.version || toPlan.revision !== 1 || toPlan.supersedesPlanId !== fromPlan.planId)) {
    throw new Error('PLAN_HISTORY_INVALID: successor Plan must increase version, start at revision 1 and supersede its predecessor')
  }
  return planChangeHistoryEntrySchema.parse({
    eventId: randomUUID(),
    planId: toPlan.planId,
    fromPlanId: fromPlan.planId,
    fromVersion: fromPlan.version,
    toVersion: toPlan.version,
    fromRevision: fromPlan.revision,
    toRevision: toPlan.revision,
    mode,
    reason: input.reason,
    changedFields: input.changedFields,
    affectedStepIds: input.affectedStepIds ?? [],
    ...(input.runtimeDisposition ? { runtimeDisposition: input.runtimeDisposition } : {}),
    ...(input.decisionId ? { decisionId: input.decisionId } : {}),
    changedBy: input.changedBy,
    changedAt: input.changedAt,
  })
}

/** Append a validated event to its owning Plan without replacing earlier history. */
export function appendPlanChangeHistory(plan: Plan, entry: PlanChangeHistoryEntry): Plan {
  if (entry.planId !== plan.planId || entry.toVersion !== plan.version || entry.toRevision !== plan.revision) {
    throw new Error('PLAN_HISTORY_TARGET_MISMATCH: history entry must target the current Plan version and revision')
  }
  if (plan.changeHistory.some(existing => existing.eventId === entry.eventId)) {
    throw new Error('PLAN_HISTORY_DUPLICATE: change history events are append-only and event IDs cannot repeat')
  }
  return planSchema.parse({ ...plan, changeHistory: [...plan.changeHistory, entry] })
}

export function isPlanTerminal(status: WorkPlanStatus): boolean {
  return ['completed', 'superseded', 'rejected'].includes(status)
}
