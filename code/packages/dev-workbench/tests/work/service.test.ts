import { describe, expect, it } from 'vitest'
import { WorkService, WorkServiceError } from '../../src/work/service.ts'
import type { WorkRepositoryPort } from '../../src/work/repository.ts'
import type { PlanRepositoryPort } from '../../src/work/plan-repository.ts'
import type { PlanAggregate } from '../../src/work/model.ts'
import type { LegacyTicketSnapshot } from '../../src/shared/ports.ts'
import type { WorkCreateRequest, WorkRecord } from '../../src/work/model.ts'

function setup(legacyTickets: LegacyTicketSnapshot[] = []) {
  const records = new Map<string, WorkRecord>()
  const repository: WorkRepositoryPort = {
    get: id => records.get(id),
    all: () => [...records.values()],
    findByCreationKeyHash: hash => [...records.values()].find(record => record.creationKeyHash === hash),
    put: async record => { records.set(record.workId, structuredClone(record)) },
    update: async (id, updater) => {
      const current = records.get(id)
      if (!current) throw new Error('missing row')
      const next = updater(structuredClone(current))
      records.set(id, structuredClone(next))
      return next
    },
  }
  const planRecords = new Map<string, PlanAggregate>()
  const planRepository: PlanRepositoryPort = {
    get: id => planRecords.get(id),
    all: () => [...planRecords.values()],
    put: async aggregate => { planRecords.set(aggregate.plan.planId, structuredClone(aggregate)) },
    update: async (id, updater) => {
      const current = planRecords.get(id)
      if (!current) throw new Error('missing plan')
      const next = updater(structuredClone(current))
      planRecords.set(id, structuredClone(next))
      return next
    },
  }
  let tick = 0
  return { records, planRecords, service: new WorkService(repository, () => '2026-11-18T00:00:0' + tick++ + '.000Z', async () => true, async () => legacyTickets, planRepository) }
}

const input = (overrides: Partial<WorkCreateRequest> = {}): WorkCreateRequest => ({
  idempotencyKey: 'create-work-0001',
  title: 'Build a Work record',
  goal: 'Create and query an independent Work',
  ...overrides,
})

describe('WorkService', () => {
  it('creates a standalone Work and reads it back from the repository', async () => {
    const { service } = setup()
    const created = await service.create(input())
    expect(created.replayed).toBe(false)
    expect(created.work.statusHistory).toHaveLength(1)
    expect(created.work.statusHistory[0]).toMatchObject({ from: null, to: 'draft', reason: '创建 Work', revision: 1 })
    expect(created.work).toMatchObject({
      title: 'Build a Work record',
      status: 'draft',
      priority: 'normal',
      projectLinks: [],
      revision: 1,
      origin: { kind: 'manual', entry: 'global' },
    })
    expect('creationKeyHash' in created.work).toBe(false)
    expect(await service.get(created.work.workId)).toEqual(created.work)
    expect(await service.list()).toEqual([created.work])
  })

  it('creates a source-linked Work with its Project association in the same record', async () => {
    const { service } = setup()
    const created = await service.create(input({
      origin: {
        kind: 'project_asset',
        entry: 'requirement',
        sourceType: 'requirement',
        sourceId: 'REQ-001',
        sourceRef: { projectId: 'project-alpha', assetType: 'requirement', assetId: 'REQ-001' },
        sourceRevision: '4',
      },
    }))
    expect(created.work.origin).toMatchObject({
      sourceRef: { projectId: 'project-alpha', assetType: 'requirement', assetId: 'REQ-001' },
      sourceRevision: '4',
    })
    expect(created.work.projectLinks).toHaveLength(1)
    expect(created.work.projectLinks[0]).toMatchObject({
      projectId: 'project-alpha',
      relationType: 'source',
      isPrimary: false,
      revision: 1,
    })
    expect((await service.listProjectWorks({ projectId: 'project-alpha' })).map(work => work.workId)).toEqual([created.work.workId])
  })

  it('replays the same idempotency key after service reconstruction', async () => {
    const { records, service } = setup()
    const first = await service.create(input())
    const repository: WorkRepositoryPort = {
      get: id => records.get(id),
      all: () => [...records.values()],
      findByCreationKeyHash: hash => [...records.values()].find(record => record.creationKeyHash === hash),
      put: async record => { records.set(record.workId, structuredClone(record)) },
      update: async (id, updater) => {
        const current = records.get(id)
        if (!current) throw new Error('missing row')
        const next = updater(structuredClone(current))
        records.set(id, structuredClone(next))
        return next
      },
    }
    const restarted = new WorkService(repository, undefined, async () => true)
    const replay = await restarted.create(input())
    expect(replay.replayed).toBe(true)
    expect(replay.work.workId).toBe(first.work.workId)
    expect(records.size).toBe(1)
  })

  it('rejects reuse of an idempotency key with a different payload', async () => {
    const { service } = setup()
    await service.create(input())
    await expect(service.create(input({ title: 'A different Work' }))).rejects.toMatchObject({
      code: 'WORK_IDEMPOTENCY_CONFLICT',
    })
  })

  it('updates metadata only when expectedRevision matches and increments the revision', async () => {
    const { service } = setup()
    const created = await service.create(input())
    const updated = await service.update({
      workId: created.work.workId,
      expectedRevision: 1,
      title: 'Updated title',
      labels: ['backend', 'direction-c'],
    })
    expect(updated).toMatchObject({ title: 'Updated title', revision: 2, labels: ['backend', 'direction-c'] })
    await expect(service.update({
      workId: created.work.workId,
      expectedRevision: 1,
      title: 'Stale write',
    })).rejects.toBeInstanceOf(WorkServiceError)
    expect((await service.get(created.work.workId))?.title).toBe('Updated title')
  })

  it('records legal Work transitions with a mandatory reason and revision history', async () => {
    const { service } = setup()
    const created = await service.create(input())
    const ready = await service.transition({
      workId: created.work.workId,
      expectedRevision: 1,
      to: 'ready',
      reason: '目标和范围已确认',
    })
    expect(ready).toMatchObject({ status: 'ready', revision: 2 })
    expect(ready.statusHistory).toHaveLength(2)
    expect(ready.statusHistory[1]).toMatchObject({
      from: 'draft',
      to: 'ready',
      reason: '目标和范围已确认',
      changedBy: 'user',
      revision: 2,
    })
    await expect(service.transition({
      workId: created.work.workId,
      expectedRevision: 1,
      to: 'canceled',
      reason: 'stale status action',
    })).rejects.toMatchObject({ code: 'WORK_REVISION_CONFLICT' })
    await expect(service.transition({
      workId: created.work.workId,
      expectedRevision: 2,
      to: 'completed',
      reason: 'try to bypass gate',
    })).rejects.toMatchObject({ code: 'WORK_COMPLETION_GATE_REQUIRED' })
    await expect(service.transition({
      workId: created.work.workId,
      expectedRevision: 2,
      to: 'blocked',
      reason: 'skip transition rule',
    })).rejects.toMatchObject({ code: 'WORK_INVALID_TRANSITION' })
  })

  it('serializes concurrent writes so only one write with a revision can win', async () => {
    const { service } = setup()
    const created = await service.create(input())
    const request = { workId: created.work.workId, expectedRevision: 1, title: 'winner' }
    const results = await Promise.allSettled([service.update(request), service.update({ ...request, title: 'stale' })])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1)
    expect((await service.get(created.work.workId))?.revision).toBe(2)
  })
})


  it('returns legacy Ticket associations as a read-only source projection', async () => {
    const { service } = setup([{
      ticketId: 'ticket-001',
      projectId: 'project-alpha',
      title: 'Legacy requirement execution',
      status: 'IN_PROGRESS',
      stage: 'development',
      revision: 7,
      createdAt: '2026-11-17T00:00:00.000Z',
      updatedAt: '2026-11-18T01:00:00.000Z',
      origin: { kind: 'requirement', id: 'REQ-001', revision: '4' },
      links: [],
      plan: [{ id: 'step-1', title: 'Implement', stage: 'development', agentId: 'dev-agent', instruction: 'Build it', role: 'execute', status: 'RUNNING', dependsOn: [] }],
      stages: [{ name: 'development', status: 'RUNNING', assignmentId: 'assignment-1' }],
      acceptance: [{ acId: 'AC-1', text: 'Feature works', status: 'pending' }],
      activeStepId: 'step-1',
      activeAssignmentId: 'assignment-1',
    }])
    const created = await service.create(input({
      origin: { kind: 'project_asset', sourceType: 'requirement', sourceId: 'REQ-001', sourceRevision: '4' },
    }))
    await service.linkProject({
      workId: created.work.workId,
      projectId: 'project-alpha',
      relationType: 'source',
      isPrimary: false,
      expectedWorkRevision: 1,
    })
    const links = await service.listTicketLinks(created.work.workId)
    expect(links).toMatchObject([{
      workId: created.work.workId,
      ticketId: 'ticket-001',
      projectId: 'project-alpha',
      ticketRevision: 7,
      matchKind: 'shared_origin',
      readOnly: true,
    }])
    expect((await service.get(created.work.workId))?.revision).toBe(2)
    const plans = await service.listLegacyPlans(created.work.workId)
    expect(plans).toMatchObject([{
      ticketId: 'ticket-001',
      ticketRevision: 7,
      readOnly: true,
      steps: [{ legacyStepId: 'step-1', stage: 'development', status: 'RUNNING', dependsOn: [] }],
      stages: [{ name: 'development', status: 'RUNNING', assignmentId: 'assignment-1' }],
      acceptance: [{ acId: 'AC-1', status: 'pending' }],
      activeStepId: 'step-1',
      activeAssignmentId: 'assignment-1',
    }])

  })

describe('WorkProjectLink service operations', () => {
  it('links, queries and unlinks a Project using Work revision CAS', async () => {
    const { service } = setup()
    const created = await service.create(input())
    const linked = await service.linkProject({ workId: created.work.workId, projectId: 'project-alpha', relationType: 'primary', isPrimary: true, expectedWorkRevision: 1 })
    expect(linked.revision).toBe(2)
    expect(linked.projectLinks).toHaveLength(1)
    expect(linked.projectLinks[0]).toMatchObject({ projectId: 'project-alpha', relationType: 'primary', isPrimary: true, revision: 1 })
    expect((await service.listProjectWorks({ projectId: 'project-alpha' })).map(work => work.workId)).toEqual([created.work.workId])
    const unlinked = await service.unlinkProject({ workId: created.work.workId, projectId: 'project-alpha', expectedWorkRevision: 2 })
    expect(unlinked.projectLinks).toEqual([])
    expect(unlinked.revision).toBe(3)
    expect(await service.listProjectWorks({ projectId: 'project-alpha' })).toEqual([])
  })
  it('demotes the previous primary link atomically when a new primary is selected', async () => {
    const { service } = setup()
    const created = await service.create(input())
    const first = await service.linkProject({ workId: created.work.workId, projectId: 'project-alpha', relationType: 'primary', isPrimary: true, expectedWorkRevision: 1 })
    const second = await service.linkProject({ workId: created.work.workId, projectId: 'project-beta', relationType: 'primary', isPrimary: true, expectedWorkRevision: first.revision })
    expect(second.projectLinks.filter(link => link.isPrimary)).toHaveLength(1)
    expect(second.projectLinks.find(link => link.projectId === 'project-alpha')).toMatchObject({ relationType: 'context', isPrimary: false, revision: 2 })
    expect(second.projectLinks.find(link => link.projectId === 'project-beta')).toMatchObject({ relationType: 'primary', isPrimary: true })
  })
})


describe('Work Plan / Step persistence and CAS', () => {
  it('creates a versioned Plan, appends Steps with Plan CAS and blocks premature readiness', async () => {
    const { service } = setup()
    const work = await service.create(input())
    const plan = await service.createPlan({
      workId: work.work.workId,
      expectedWorkRevision: work.work.revision,
      goalSnapshot: 'Deliver a reviewable feature',
      acceptanceCriteria: ['Feature is implemented', 'Local verification succeeds'],
    })
    expect(plan.plan).toMatchObject({ version: 1, status: 'draft', revision: 1 })
    const first = await service.createStep({
      planId: plan.plan.planId, expectedPlanRevision: 1, title: 'Foundation',
      objective: 'Implement the foundation', order: 1, acceptanceCriteria: ['Foundation is complete'],
      authorizationProfile: 'workspace-write', reason: 'Add the first implementation step',
    })
    expect(first.plan.revision).toBe(2)
    const second = await service.createStep({
      planId: plan.plan.planId, expectedPlanRevision: 2, title: 'Integration',
      objective: 'Integrate the foundation', order: 2, dependsOn: [first.steps[0].stepId],
      acceptanceCriteria: ['Integration is complete'], authorizationProfile: 'workspace-write',
      reason: 'Add a dependent integration step',
    })
    expect(second.steps).toHaveLength(2)
    await expect(service.transitionStep({
      stepId: second.steps[1].stepId, expectedPlanRevision: 3, expectedRevision: 1,
      to: 'ready', reason: 'Try to start before dependency',
    })).rejects.toMatchObject({ code: 'STEP_DEPENDENCIES_UNSATISFIED' })
    await expect(service.createStep({
      planId: plan.plan.planId, expectedPlanRevision: 2, title: 'Stale step',
      objective: 'Should fail CAS', order: 3, acceptanceCriteria: ['Never added'],
      authorizationProfile: 'workspace-write', reason: 'Stale request',
    })).rejects.toMatchObject({ code: 'PLAN_REVISION_CONFLICT' })
  })

  it('requires a version-bound approved decision before accepting a Plan', async () => {
    const { service } = setup()
    const work = await service.create(input())
    const created = await service.createPlan({
      workId: work.work.workId, expectedWorkRevision: 1, goalSnapshot: 'Plan goal',
      acceptanceCriteria: ['Outcome is verified'],
    })
    const proposed = await service.transitionPlan({
      planId: created.plan.planId, expectedRevision: 1, to: 'proposed', reason: 'Submit for review',
    })
    await expect(service.transitionPlan({
      planId: proposed.plan.planId, expectedRevision: 2, to: 'accepted', reason: 'Accept without approval',
      policyRevision: 1,
    })).rejects.toMatchObject({ code: 'PLAN_DECISION_STALE' })
    const pending = await service.createPlanDecision({
      planId: proposed.plan.planId, expectedPlanRevision: 2, decisionType: 'plan_acceptance',
      rationale: 'Review this Plan', policyRevision: 4,
    })
    const approved = await service.resolvePlanDecision({
      planId: pending.plan.planId, expectedPlanRevision: 2,
      decisionId: pending.decisions[0].decisionId, outcome: 'approved', decidedBy: 'reviewer',
    })
    const accepted = await service.transitionPlan({
      planId: approved.plan.planId, expectedRevision: 2, to: 'accepted', reason: 'Approved',
      decisionId: approved.decisions[0].decisionId, policyRevision: 4,
    })
    expect(accepted.plan).toMatchObject({ status: 'accepted', revision: 3, version: 1 })
    expect(accepted.plan.changeHistory.at(-1)).toMatchObject({ changedFields: ['status'], reason: 'Approved', toRevision: 3 })
  })

  it('does not allow the UI/Remote caller to mark a Step succeeded without the Run adapter', async () => {
    const { service } = setup()
    const work = await service.create(input())
    const plan = await service.createPlan({
      workId: work.work.workId, expectedWorkRevision: 1, goalSnapshot: 'Plan goal',
      acceptanceCriteria: ['Outcome is verified'],
    })
    const withStep = await service.createStep({
      planId: plan.plan.planId, expectedPlanRevision: 1, title: 'Step',
      objective: 'Implement', order: 1, acceptanceCriteria: ['Works'],
      authorizationProfile: 'workspace-write', reason: 'Add step',
    })
    await expect(service.transitionStep({
      stepId: withStep.steps[0].stepId, expectedPlanRevision: 2, expectedRevision: 1,
      to: 'succeeded', reason: 'Do not fabricate execution evidence',
    })).rejects.toMatchObject({ code: 'STEP_EXECUTION_ADAPTER_REQUIRED' })
  })
})


describe('Plan successor version governance', () => {
  it('requires a current plan_change approval to supersede and link a successor version', async () => {
    const { service } = setup()
    const work = await service.create(input())
    const first = await service.createPlan({
      workId: work.work.workId, expectedWorkRevision: 1, goalSnapshot: 'First version',
      acceptanceCriteria: ['First outcome'],
    })
    const proposed = await service.transitionPlan({ planId: first.plan.planId, expectedRevision: 1, to: 'proposed', reason: 'Submit' })
    const acceptanceRequest = await service.createPlanDecision({
      planId: proposed.plan.planId, expectedPlanRevision: 2, decisionType: 'plan_acceptance',
      rationale: 'Approve first version', policyRevision: 2,
    })
    const acceptanceApproved = await service.resolvePlanDecision({
      planId: proposed.plan.planId, expectedPlanRevision: 2, decisionId: acceptanceRequest.decisions[0].decisionId,
      outcome: 'approved', decidedBy: 'reviewer',
    })
    const accepted = await service.transitionPlan({
      planId: proposed.plan.planId, expectedRevision: 2, to: 'accepted', reason: 'Accept',
      decisionId: acceptanceApproved.decisions[0].decisionId, policyRevision: 2,
    })
    expect(accepted.plan.status).toBe('accepted')
    const active = await service.transitionPlan({ planId: first.plan.planId, expectedRevision: 3, to: 'active', reason: 'Activate' })
    const changeRequest = await service.createPlanDecision({
      planId: active.plan.planId, expectedPlanRevision: 4, decisionType: 'plan_change',
      rationale: 'The scope must change', policyRevision: 2,
    })
    const changeApproved = await service.resolvePlanDecision({
      planId: active.plan.planId, expectedPlanRevision: 4, decisionId: changeRequest.decisions[0].decisionId,
      outcome: 'approved', decidedBy: 'reviewer',
    })
    const superseded = await service.transitionPlan({
      planId: active.plan.planId, expectedRevision: 4, to: 'superseded', reason: 'Approved scope change',
      decisionId: changeApproved.decisions[0].decisionId, policyRevision: 2,
    })
    expect(superseded.plan).toMatchObject({ status: 'superseded', revision: 5 })
    const next = await service.createPlan({
      workId: work.work.workId, expectedWorkRevision: 1, goalSnapshot: 'Second version',
      acceptanceCriteria: ['Updated outcome'],
    })
    expect(next.plan).toMatchObject({ version: 2, supersedesPlanId: first.plan.planId })
    expect(next.plan.changeHistory[0]).toMatchObject({ mode: 'new_version', decisionId: changeApproved.decisions[0].decisionId })
  })
})


describe('Plan and Step editable drafts', () => {
  it('updates a draft Plan and Step using both Plan and Step revision CAS', async () => {
    const { service } = setup()
    const work = await service.create(input())
    const plan = await service.createPlan({
      workId: work.work.workId, expectedWorkRevision: 1, goalSnapshot: 'Initial goal',
      acceptanceCriteria: ['Initial acceptance'],
    })
    const updatedPlan = await service.updatePlan({
      planId: plan.plan.planId, expectedRevision: 1,
      goalSnapshot: 'Revised goal', acceptanceCriteria: ['Revised acceptance'],
      reason: 'Clarify the intended outcome',
    })
    expect(updatedPlan.plan).toMatchObject({ goalSnapshot: 'Revised goal', revision: 2 })
    const withStep = await service.createStep({
      planId: plan.plan.planId, expectedPlanRevision: 2, title: 'Initial step',
      objective: 'Initial objective', order: 1, acceptanceCriteria: ['Initial step acceptance'],
      authorizationProfile: 'workspace-write', reason: 'Add the initial step',
    })
    const updatedStep = await service.updateStep({
      stepId: withStep.steps[0].stepId, expectedPlanRevision: 3, expectedRevision: 1,
      title: 'Updated step', objective: 'Updated objective',
      acceptanceCriteria: ['Updated step acceptance'], reason: 'Clarify the step',
    })
    expect(updatedStep.plan.revision).toBe(4)
    expect(updatedStep.steps[0]).toMatchObject({ title: 'Updated step', revision: 2 })
    await expect(service.updateStep({
      stepId: withStep.steps[0].stepId, expectedPlanRevision: 3, expectedRevision: 1,
      title: 'Stale update', reason: 'Stale request',
    })).rejects.toMatchObject({ code: 'PLAN_REVISION_CONFLICT' })
  })
})
