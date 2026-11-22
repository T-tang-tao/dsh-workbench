import { describe, expect, it } from 'vitest'
import { assertPlanTransition, assertRunTransition, assertStepTransition, assertValidStepDag, assertWorkTransition, areStepDependenciesSatisfied, canTransitionPlan, canTransitionRun, canTransitionStep, canTransitionWork, planSchema, planTransitionSchema, runCreateSchema, runSchema, stepSchema, stepTransitionSchema, workOriginSchema, workProjectLinkCreateSchema, workProjectLinkSchema, workSchema, workTransitionSchema } from '../../src/work/model.ts'

describe('Work state rules', () => {
  it('allows the documented forward and recovery transitions', () => {
    expect(canTransitionWork('draft', 'ready')).toBe(true)
    expect(canTransitionWork('in_progress', 'waiting_human')).toBe(true)
    expect(canTransitionWork('blocked', 'in_progress')).toBe(true)
    expect(canTransitionWork('failed', 'ready')).toBe(true)
    expect(canTransitionWork('completed', 'ready')).toBe(false)
  })

  it('requires the Plan/Step/Decision completion gate before completed', () => {
    expect(canTransitionWork('in_progress', 'completed')).toBe(false)
    expect(canTransitionWork('in_progress', 'completed', true)).toBe(true)
    expect(() => assertWorkTransition('in_progress', 'completed')).toThrow('Invalid Work state transition')
  })

  it('rejects transitions not in the Work state machine', () => {
    expect(() => assertWorkTransition('draft', 'in_progress')).toThrow('Invalid Work state transition')
    expect(() => assertWorkTransition('canceled', 'ready')).toThrow('Invalid Work state transition')
  })
  it('requires a non-empty rationale and expected revision for status actions', () => {
    const valid = {
      workId: '00000000-0000-4000-8000-000000000001',
      expectedRevision: 2,
      to: 'blocked',
      reason: 'Waiting for the upstream dependency',
    }
    expect(workTransitionSchema.safeParse(valid).success).toBe(true)
    expect(workTransitionSchema.safeParse({ ...valid, reason: '   ' }).success).toBe(false)
    expect(workTransitionSchema.safeParse({ ...valid, expectedRevision: 0 }).success).toBe(false)
  })
})

describe('Work source references', () => {
  const sourceOrigin = {
    kind: 'project_asset',
    entry: 'requirement',
    sourceType: 'requirement',
    sourceId: 'REQ-001',
    sourceRef: { projectId: 'project-alpha', assetType: 'requirement', assetId: 'REQ-001' },
    sourceRevision: '4',
  }

  it('preserves a typed source reference and its source revision', () => {
    expect(workOriginSchema.safeParse(sourceOrigin).success).toBe(true)
    expect(workOriginSchema.safeParse({ ...sourceOrigin, sourceId: 'REQ-002' }).success).toBe(false)
    expect(workOriginSchema.safeParse({ ...sourceOrigin, sourceRef: { ...sourceOrigin.sourceRef, assetType: 'ticket' } }).success).toBe(false)
  })

  it('keeps legacy sourceType/sourceId fields optional for existing Work records', () => {
    expect(workOriginSchema.safeParse({ kind: 'manual', entry: 'global' }).success).toBe(true)
  })
})

describe('WorkProjectLink domain rules', () => {
  const workId = '00000000-0000-4000-8000-000000000001'
  const link = {
    linkId: '00000000-0000-4000-8000-000000000002',
    workId, projectId: 'project-alpha', relationType: 'primary' as const, isPrimary: true,
    linkedAt: '2026-11-18T00:00:00.000Z', linkedBy: 'user', revision: 1,
  }
  it('requires stable Work/Project identity and consistent primary semantics', () => {
    expect(workProjectLinkSchema.safeParse(link).success).toBe(true)
    expect(workProjectLinkSchema.safeParse({ ...link, isPrimary: false }).success).toBe(false)
    expect(workProjectLinkSchema.safeParse({ ...link, workId: 'not-a-uuid' }).success).toBe(false)
  })
  it('requires an expected Work revision for link commands', () => {
    const request = { workId, projectId: 'project-beta', relationType: 'context', isPrimary: false, expectedWorkRevision: 2 }
    expect(workProjectLinkCreateSchema.safeParse(request).success).toBe(true)
    expect(workProjectLinkCreateSchema.safeParse({ ...request, expectedWorkRevision: 0 }).success).toBe(false)
  })
  it('allows zero or many distinct Project links but only one primary link', () => {
    const base = { workId, title: 'Goal', goal: 'Complete a goal', description: '', status: 'draft', priority: 'normal', origin: { kind: 'manual' }, createdBy: 'user', createdAt: '2026-11-18T00:00:00.000Z', updatedAt: '2026-11-18T00:00:00.000Z', revision: 1, labels: [] }
    expect(workSchema.safeParse({ ...base, projectLinks: [] }).success).toBe(true)
    expect(workSchema.safeParse({ ...base, projectLinks: [link] }).success).toBe(true)
    const second = { ...link, linkId: '00000000-0000-4000-8000-000000000003', projectId: 'project-beta' }
    expect(workSchema.safeParse({ ...base, projectLinks: [link, second] }).success).toBe(false)
    expect(workSchema.safeParse({ ...base, projectLinks: [link, { ...second, relationType: 'context', isPrimary: false }] }).success).toBe(true)
  })
})

describe('Plan version and lifecycle rules', () => {
  const plan = {
    planId: '00000000-0000-4000-8000-000000000011',
    workId: '00000000-0000-4000-8000-000000000001',
    version: 1,
    status: 'draft' as const,
    goalSnapshot: 'Deliver the requested outcome',
    nonGoals: ['Do not change unrelated systems'],
    acceptanceCriteria: ['Required output exists'],
    createdBy: 'user',
    createdAt: '2026-11-18T00:00:00.000Z',
    revision: 1,
  }

  it('models an independent, versioned Plan owned by Work', () => {
    expect(planSchema.safeParse(plan).success).toBe(true)
    expect(planSchema.safeParse({ ...plan, version: 0 }).success).toBe(false)
    expect(planSchema.safeParse({ ...plan, acceptanceCriteria: [] }).success).toBe(false)
  })

  it('requires accepted and activated timestamps after their lifecycle milestones', () => {
    expect(planSchema.safeParse({ ...plan, status: 'accepted' }).success).toBe(false)
    expect(planSchema.safeParse({ ...plan, status: 'accepted', acceptedAt: '2026-11-18T01:00:00.000Z' }).success).toBe(true)
    expect(planSchema.safeParse({ ...plan, status: 'active', acceptedAt: '2026-11-18T01:00:00.000Z' }).success).toBe(false)
    expect(planSchema.safeParse({ ...plan, status: 'active', acceptedAt: '2026-11-18T01:00:00.000Z', activatedAt: '2026-11-18T01:01:00.000Z' }).success).toBe(true)
  })

  it('allows proposal, acceptance, activation and supersession but protects terminal states', () => {
    expect(canTransitionPlan('draft', 'proposed')).toBe(true)
    expect(canTransitionPlan('proposed', 'accepted')).toBe(true)
    expect(canTransitionPlan('accepted', 'active')).toBe(true)
    expect(canTransitionPlan('active', 'superseded')).toBe(true)
    expect(canTransitionPlan('superseded', 'active')).toBe(false)
    expect(canTransitionPlan('rejected', 'draft')).toBe(false)
    expect(() => assertPlanTransition('completed', 'active')).toThrow('Invalid Plan state transition')
  })

  it('requires a reason and expected revision for a Plan transition command', () => {
    const request = {
      workId: plan.workId,
      planId: plan.planId,
      expectedWorkRevision: 3,
      expectedRevision: 2,
      to: 'proposed',
      reason: 'Ready for user review',
    }
    expect(planTransitionSchema.safeParse(request).success).toBe(true)
    expect(planTransitionSchema.safeParse({ ...request, expectedRevision: 0 }).success).toBe(false)
    expect(planTransitionSchema.safeParse({ ...request, reason: ' ' }).success).toBe(false)
  })
})

describe('Step model and dependency DAG', () => {
  const planId = '00000000-0000-4000-8000-000000000021'
  const stepAId = '00000000-0000-4000-8000-000000000022'
  const stepBId = '00000000-0000-4000-8000-000000000023'
  const makeStep = (stepId: string, dependsOn: string[] = []) => stepSchema.parse({
    stepId, planId, title: 'Step ' + stepId.slice(-1), objective: 'Complete a discrete outcome',
    order: stepId === stepAId ? 1 : 2, dependsOn, acceptanceCriteria: ['Output is verified'],
    authorizationProfile: 'read-only', revision: 1,
  })

  it('defines an independently versioned Step with explicit acceptance and authorization', () => {
    const step = makeStep(stepAId)
    expect(step).toMatchObject({ status: 'pending', timeoutSeconds: 3600, retryPolicy: { maxAttempts: 1, retryOn: [] } })
    expect(stepSchema.safeParse({ ...step, authorizationProfile: '' }).success).toBe(false)
    expect(stepSchema.safeParse({ ...step, dependsOn: [stepAId] }).success).toBe(false)
    expect(stepSchema.safeParse({ ...step, status: 'succeeded' }).success).toBe(false)
    expect(stepSchema.safeParse({
      ...step, status: 'succeeded', acceptedRunId: '00000000-0000-4000-8000-000000000201',
      acceptedAt: '2026-11-18T10:00:00.000Z', acceptedBy: 'reviewer', acceptanceReason: 'Verified output',
    }).success).toBe(true)
  })

  it('rejects missing dependencies and cycles in the Plan DAG', () => {
    expect(() => assertValidStepDag([makeStep(stepAId), makeStep(stepBId, [stepAId])])).not.toThrow()
    expect(() => assertValidStepDag([makeStep(stepAId, [stepBId]), makeStep(stepBId, [stepAId])])).toThrow('cycle')
    expect(() => assertValidStepDag([makeStep(stepAId, ['00000000-0000-4000-8000-000000000099'])])).toThrow('Unknown Step dependency')
    expect(() => assertValidStepDag([makeStep(stepAId), stepSchema.parse({ ...makeStep(stepBId), planId: '00000000-0000-4000-8000-000000000099' })])).toThrow('same Plan')
  })

  it('only marks a Step dependency satisfied after succeeded or approved skipped', () => {
    const first = makeStep(stepAId)
    const second = makeStep(stepBId, [stepAId])
    expect(areStepDependenciesSatisfied(second, [first])).toBe(false)
    expect(areStepDependenciesSatisfied(second, [{ ...first, status: 'succeeded' }])).toBe(true)
    expect(areStepDependenciesSatisfied(second, [{ ...first, status: 'skipped' }])).toBe(true)
  })

  it('enforces Step state transitions and revision-bound reason commands', () => {
    expect(canTransitionStep('pending', 'ready')).toBe(true)
    expect(canTransitionStep('running', 'reviewing')).toBe(true)
    expect(canTransitionStep('succeeded', 'ready')).toBe(false)
    expect(() => assertStepTransition('canceled', 'running')).toThrow('Invalid Step state transition')
    const request = {
      workId: '00000000-0000-4000-8000-000000000001',
      planId: '00000000-0000-4000-8000-000000000002',
      stepId: stepAId, expectedWorkRevision: 1, expectedPlanRevision: 1,
      expectedRevision: 1, to: 'ready', reason: 'Dependencies are satisfied',
    }
    expect(stepTransitionSchema.safeParse(request).success).toBe(true)
    expect(stepTransitionSchema.safeParse({ ...request, reason: ' ' }).success).toBe(false)
  })
})


describe('Run contract', () => {
  const baseRun = {
    runId: '00000000-0000-4000-8000-000000000101',
    workId: '00000000-0000-4000-8000-000000000102',
    executorType: 'test_engine' as const,
    status: 'queued' as const,
    attempt: 1,
    idempotencyKey: 'run-contract-0001',
    idempotencyPayloadHash: 'a'.repeat(64),
    createdAt: '2026-11-18T10:00:00.000Z',
    updatedAt: '2026-11-18T10:00:00.000Z',
    revision: 1,
  }

  it('preserves a distinct Run identity and validates terminal test evidence', () => {
    expect(runSchema.parse(baseRun)).toMatchObject({ status: 'queued', attempt: 1, archiveComplete: false })
    expect(runSchema.safeParse({ ...baseRun, status: 'running' }).success).toBe(false)
    expect(runSchema.safeParse({
      ...baseRun,
      status: 'succeeded',
      startedAt: '2026-11-18T10:01:00.000Z',
      endedAt: '2026-11-18T10:02:00.000Z',
      archiveComplete: true,
      effectivePass: true,
    }).success).toBe(true)
    expect(runSchema.safeParse({
      ...baseRun,
      status: 'succeeded',
      endedAt: '2026-11-18T10:02:00.000Z',
      archiveComplete: false,
      effectivePass: true,
    }).success).toBe(false)
  })

  it('requires a retry reason whenever retryOfRunId is present', () => {
    expect(runCreateSchema.safeParse({
      workId: baseRun.workId, expectedWorkRevision: 1, idempotencyKey: 'run-retry-0001',
      executorType: 'agent', retryOfRunId: baseRun.runId,
    }).success).toBe(false)
    expect(runCreateSchema.safeParse({
      workId: baseRun.workId, expectedWorkRevision: 1, idempotencyKey: 'run-retry-0002',
      executorType: 'agent', retryOfRunId: baseRun.runId, retryReason: 'Transient worker failure',
    }).success).toBe(true)
  })

  it('allows forward execution transitions but never reuses a terminal Run for retry', () => {
    expect(canTransitionRun('queued', 'starting')).toBe(true)
    expect(canTransitionRun('running', 'failed')).toBe(true)
    expect(canTransitionRun('succeeded', 'running')).toBe(false)
    expect(() => assertRunTransition('failed', 'starting')).toThrow()
  })
})
