import { describe, expect, it } from 'vitest'
import { planDecisionSchema, planSchema, stepSchema } from '../../src/work/model.ts'
import {
  appendPlanChangeHistory,
  assertPlanAcceptanceAllowed,
  assertPlanChangeAllowed,
  assessPlanChange,
  createPlanChangeHistoryEntry,
  isPlanDecisionCurrent,
} from '../../src/work/plan-governance.ts'
import type { Plan, PlanDecision, Step } from '../../src/work/model.ts'

const workId = '00000000-0000-4000-8000-000000000001'
const planId = '00000000-0000-4000-8000-000000000011'
const successorId = '00000000-0000-4000-8000-000000000012'
const stepId = '00000000-0000-4000-8000-000000000021'

function makePlan(overrides: Partial<Plan> = {}): Plan {
  return planSchema.parse({
    planId,
    workId,
    version: 2,
    status: 'active',
    goalSnapshot: 'Deliver the approved outcome',
    acceptanceCriteria: ['All required outputs are verified'],
    createdBy: 'user',
    createdAt: '2026-11-18T00:00:00.000Z',
    acceptedAt: '2026-11-18T00:01:00.000Z',
    activatedAt: '2026-11-18T00:02:00.000Z',
    revision: 3,
    ...overrides,
  })
}

function makeStep(status: Step['status'] = 'pending'): Step {
  return stepSchema.parse({
    stepId,
    planId,
    title: 'Implement the approved change',
    objective: 'Complete the scoped implementation',
    order: 1,
    acceptanceCriteria: ['Implementation is reviewed'],
    authorizationProfile: 'workspace-write',
    status,
    ...(status === 'succeeded' ? {
      acceptedRunId: '00000000-0000-4000-8000-000000000041',
      acceptedAt: '2026-11-18T00:03:00.000Z',
      acceptedBy: 'reviewer',
      acceptanceReason: 'Run evidence satisfies the acceptance criteria',
    } : {}),
    revision: 1,
  })
}

function makeDecision(plan: Plan, decisionType: PlanDecision['decisionType'] = 'plan_change', overrides: Partial<PlanDecision> = {}): PlanDecision {
  return planDecisionSchema.parse({
    decisionId: '00000000-0000-4000-8000-000000000031',
    workId: plan.workId,
    planId: plan.planId,
    planVersion: plan.version,
    targetRevision: plan.revision,
    decisionType,
    status: 'approved',
    requestedBy: 'agent',
    decidedBy: 'owner',
    rationale: 'Reviewed the exact Plan revision',
    policyRevision: 1,
    createdAt: '2026-11-18T00:03:00.000Z',
    decidedAt: '2026-11-18T00:04:00.000Z',
    ...overrides,
  })
}

describe('Plan version-bound decisions', () => {
  it('accepts only an approved decision for the exact Plan version and revision', () => {
    const plan = makePlan()
    const decision = makeDecision(plan)
    expect(isPlanDecisionCurrent(plan, decision, 'plan_change', 1)).toBe(true)
    expect(isPlanDecisionCurrent({ ...plan, revision: 4 }, decision, 'plan_change', 1)).toBe(false)
    expect(isPlanDecisionCurrent(plan, decision, 'plan_acceptance', 1)).toBe(false)
    expect(isPlanDecisionCurrent(plan, decision, 'plan_change', 2)).toBe(false)
    expect(isPlanDecisionCurrent({ ...plan, workId: '00000000-0000-4000-8000-000000000099' }, decision, 'plan_change', 1)).toBe(false)
  })

  it('requires reviewer identity and timestamp for final decisions', () => {
    const plan = makePlan()
    expect(planDecisionSchema.safeParse({
      ...makeDecision(plan),
      decidedBy: undefined,
      decidedAt: undefined,
    }).success).toBe(false)
  })

  it('rejects expired approvals and requires a separate acceptance decision', () => {
    const plan = makePlan({ status: 'proposed', acceptedAt: undefined, activatedAt: undefined })
    const expired = makeDecision(plan, 'plan_acceptance', { expiresAt: '2026-11-17T00:00:00.000Z' })
    expect(isPlanDecisionCurrent(plan, expired, 'plan_acceptance', 1, new Date('2026-11-18T00:00:00.000Z'))).toBe(false)
    expect(() => assertPlanAcceptanceAllowed(plan, makeDecision(plan), 1)).toThrow('PLAN_DECISION_STALE')
    expect(() => assertPlanAcceptanceAllowed(plan, makeDecision(plan, 'plan_acceptance'), 1)).not.toThrow()
  })
})

describe('Plan change and runtime protection', () => {
  it('allows an unaccepted Plan with no execution history to change in place', () => {
    const plan = makePlan({ status: 'draft', acceptedAt: undefined, activatedAt: undefined })
    expect(assessPlanChange(plan, [makeStep('pending')])).toMatchObject({ mode: 'in_place', requiresDecision: false })
    expect(assertPlanChangeAllowed(plan, [makeStep('pending')], {
      planId: plan.planId,
      expectedRevision: plan.revision,
      mode: 'in_place',
      reason: 'Clarify the objective',
      changedFields: ['goalSnapshot'],
    }).mode).toBe('in_place')
  })

  it('requires a new version and a current change decision for accepted or executed Plans', () => {
    const plan = makePlan()
    const steps = [makeStep('succeeded')]
    expect(assessPlanChange(plan, steps).mode).toBe('new_version')
    expect(() => assertPlanChangeAllowed(plan, steps, {
      planId: plan.planId, expectedRevision: plan.revision, mode: 'in_place',
      reason: 'Change acceptance', changedFields: ['acceptanceCriteria'],
    })).toThrow('PLAN_NEW_VERSION_REQUIRED')
    expect(() => assertPlanChangeAllowed(plan, steps, {
      planId: plan.planId, expectedRevision: plan.revision, mode: 'new_version', policyRevision: 1,
      reason: 'Change acceptance', changedFields: ['acceptanceCriteria'],
    })).toThrow('PLAN_DECISION_STALE')
    expect(assertPlanChangeAllowed(plan, steps, {
      planId: plan.planId, expectedRevision: plan.revision, mode: 'new_version', policyRevision: 1,
      reason: 'Change acceptance', changedFields: ['acceptanceCriteria'],
    }, makeDecision(plan)).mode).toBe('new_version')
  })

  it('requires an explicit disposition for currently running Steps', () => {
    const plan = makePlan()
    const steps = [makeStep('running')]
    const command = {
      planId: plan.planId,
      expectedRevision: plan.revision,
      mode: 'new_version' as const,
      policyRevision: 1,
      reason: 'Replan around the new constraint',
      changedFields: ['goalSnapshot'],
    }
    expect(() => assertPlanChangeAllowed(plan, steps, command, makeDecision(plan))).toThrow('PLAN_RUNTIME_DISPOSITION_REQUIRED')
    expect(assertPlanChangeAllowed(plan, steps, {
      ...command,
      runtimeDisposition: 'continue_active_runs',
    }, makeDecision(plan))).toMatchObject({ requiresRuntimeDisposition: true, affectedStepIds: [stepId] })
  })

  it('blocks changes to terminal Plans', () => {
    const plan = makePlan({ status: 'completed' })
    expect(assessPlanChange(plan, [])).toMatchObject({ blocked: true, mode: 'blocked' })
    expect(() => assertPlanChangeAllowed(plan, [], {
      planId: plan.planId, expectedRevision: plan.revision, mode: 'in_place',
      reason: 'Late edit', changedFields: ['goalSnapshot'],
    })).toThrow('PLAN_CHANGE_BLOCKED')
  })
})

describe('Plan change history', () => {
  it('records in-place revision changes without changing Plan identity or version', () => {
    const fromPlan = makePlan({ status: 'draft', acceptedAt: undefined, activatedAt: undefined, version: 1, revision: 1 })
    const toPlan = makePlan({ status: 'draft', acceptedAt: undefined, activatedAt: undefined, version: 1, revision: 2 })
    expect(createPlanChangeHistoryEntry({
      fromPlan, toPlan, reason: 'Clarify scope', changedFields: ['goalSnapshot'],
      changedBy: 'owner', changedAt: '2026-11-18T00:05:00.000Z',
    })).toMatchObject({ mode: 'in_place', fromVersion: 1, toVersion: 1, fromRevision: 1, toRevision: 2 })
  })

  it('appends history without replacing earlier events and rejects foreign targets', () => {
    const fromPlan = makePlan({ status: 'draft', acceptedAt: undefined, activatedAt: undefined, version: 1, revision: 1 })
    const toPlan = makePlan({ status: 'draft', acceptedAt: undefined, activatedAt: undefined, version: 1, revision: 2 })
    const entry = createPlanChangeHistoryEntry({
      fromPlan, toPlan, reason: 'Clarify scope', changedFields: ['goalSnapshot'],
      changedBy: 'owner', changedAt: '2026-11-18T00:05:00.000Z',
    })
    const withHistory = appendPlanChangeHistory(toPlan, entry)
    expect(withHistory.changeHistory).toHaveLength(1)
    expect(() => appendPlanChangeHistory({ ...withHistory, changeHistory: [] }, { ...entry, planId: successorId })).toThrow('PLAN_HISTORY_TARGET_MISMATCH')
  })

  it('records a successor version and its required decision reference', () => {
    const fromPlan = makePlan({ status: 'active', version: 1, revision: 4 })
    const toPlan = makePlan({
      planId: successorId, status: 'draft', version: 2, revision: 1,
      acceptedAt: undefined, activatedAt: undefined, supersedesPlanId: fromPlan.planId,
    })
    expect(createPlanChangeHistoryEntry({
      fromPlan, toPlan, reason: 'Replan after a new constraint', changedFields: ['goalSnapshot'],
      changedBy: 'owner', changedAt: '2026-11-18T00:06:00.000Z',
      affectedStepIds: [stepId],
      runtimeDisposition: 'continue_active_runs',
      decisionId: '00000000-0000-4000-8000-000000000031',
    })).toMatchObject({ mode: 'new_version', fromVersion: 1, toVersion: 2, toRevision: 1, runtimeDisposition: 'continue_active_runs' })
    expect(() => createPlanChangeHistoryEntry({
      fromPlan, toPlan: { ...toPlan, supersedesPlanId: undefined }, reason: 'Invalid successor',
      changedFields: ['goalSnapshot'], changedBy: 'owner', changedAt: '2026-11-18T00:06:00.000Z',
      decisionId: '00000000-0000-4000-8000-000000000031',
    })).toThrow('PLAN_HISTORY_INVALID')
  })
})
