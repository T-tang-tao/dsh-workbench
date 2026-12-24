import { describe, expect, it } from 'vitest'
import { WorkService, WorkServiceError } from '../../src/work/service.ts'
import { WorkCreateIntent } from '../../src/client/work-create-intent.ts'
import { scenarioWorkPayload } from '../../src/scenarios/work-launch.ts'
import type { WorkRepositoryPort } from '../../src/work/repository.ts'
import type { LegacyTicketSnapshot } from '../../src/shared/ports.ts'
import type { WorkCreateRequest, WorkRecord } from '../../src/work/model.ts'

type AccessRequest = { actorId: string; projectId: string; action: 'read' | 'link' | 'unlink' }

function setup(legacyTickets: LegacyTicketSnapshot[] = [], projectAccess: (request: AccessRequest) => Promise<boolean> = async () => true) {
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
    delete: async id => records.delete(id),
  }
  let tick = 0
  return { records, service: new WorkService(repository, () => '2026-11-18T00:00:0' + tick++ + '.000Z', async () => true, async () => legacyTickets, projectAccess) }
}

const input = (overrides: Partial<WorkCreateRequest> = {}): WorkCreateRequest => ({
  idempotencyKey: 'create-work-0001',
  title: 'Build a Work record',
  goal: 'Create and query an independent Work',
  ...overrides,
})


async function setupReadyStep(service: WorkService, retryPolicy?: { maxAttempts: number; retryOn: ('transient_error' | 'timeout' | 'invalid_output' | 'environment_error')[] }, expectedArtifacts: string[] = []) {
  const created = await service.create(input())
  let work = await service.createPlan({
    workId: created.work.workId, expectedWorkRevision: created.work.revision,
    goalSnapshot: 'Execute a scoped step', acceptanceCriteria: ['The step result is verifiable'],
  })
  const planId = work.plans[0].planId
  work = await service.createStep({
    workId: work.workId, planId, expectedWorkRevision: work.revision,
    expectedPlanRevision: work.plans[0].revision, title: 'Execute',
    objective: 'Run the assigned execution attempt', order: 1,
    acceptanceCriteria: ['An execution record exists'], authorizationProfile: 'standard', expectedArtifacts,
    ...(retryPolicy ? { retryPolicy } : {}),
  })
  work = await service.transitionPlan({
    workId: work.workId, planId, expectedWorkRevision: work.revision,
    expectedRevision: work.plans[0].revision, to: 'proposed', reason: 'Submit plan',
  })
  work = await service.transitionPlan({
    workId: work.workId, planId, expectedWorkRevision: work.revision,
    expectedRevision: work.plans[0].revision, to: 'accepted', reason: 'Accept plan',
  })
  work = await service.transitionPlan({
    workId: work.workId, planId, expectedWorkRevision: work.revision,
    expectedRevision: work.plans[0].revision, to: 'active', reason: 'Activate plan',
  })
  const step = work.steps.find(item => item.planId === planId)!
  work = await service.transitionStep({
    workId: work.workId, planId, stepId: step.stepId,
    expectedWorkRevision: work.revision, expectedPlanRevision: work.plans[0].revision,
    expectedRevision: step.revision, to: 'ready', reason: 'Dependencies satisfied',
  })
  return { work, planId, stepId: step.stepId }
}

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

  it('binds the main-control session without changing Work status', async () => {
    const { service } = setup()
    const created = await service.create(input())
    const bound = await service.bindMainControl({
      workId: created.work.workId,
      expectedRevision: created.work.revision,
      sessionId: `sa-work-${created.work.workId}`,
      workspaceRoot: 'H:/workspace',
      boundBy: 'user',
    })
    expect(bound.status).toBe('draft')
    expect(bound.mainControl).toMatchObject({
      sessionId: `sa-work-${created.work.workId}`,
      workspaceRoot: 'H:/workspace',
      boundBy: 'user',
    })
    expect(bound.revision).toBe(created.work.revision + 1)
    expect(bound.statusHistory).toHaveLength(created.work.statusHistory.length)
    const again = await service.bindMainControl({
      workId: bound.workId,
      expectedRevision: bound.revision,
      sessionId: bound.mainControl!.sessionId,
      workspaceRoot: 'H:/workspace',
      boundBy: 'user',
    })
    expect(again.revision).toBe(bound.revision)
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
    expect(created.work.projectLinkHistory).toHaveLength(1)
    expect(created.work.projectLinkHistory[0]).toMatchObject({ action: 'linked', projectId: 'project-alpha', relationType: 'source', actorId: 'user', revision: 1 })
    expect((await service.listProjectWorks({ projectId: 'project-alpha' })).map(work => work.workId)).toEqual([created.work.workId])
  })

  it('links a Work created from the home project picker as its source project', async () => {
    const { service } = setup()
    const created = await service.create(input({
      idempotencyKey: 'create-work-home-project',
      origin: { kind: 'work-home', entry: 'home', sourceType: 'project', sourceId: 'project-alpha' },
    }))
    expect(created.work.origin).toMatchObject({ sourceType: 'project', sourceId: 'project-alpha' })
    expect(created.work.projectLinks).toHaveLength(1)
    expect(created.work.projectLinks[0]).toMatchObject({ projectId: 'project-alpha', relationType: 'source', isPrimary: false, revision: 1 })
    expect(created.work.projectLinkHistory[0]).toMatchObject({ action: 'linked', projectId: 'project-alpha', relationType: 'source', actorId: 'user' })
    expect((await service.listProjectWorks({ projectId: 'project-alpha' })).map(work => work.workId)).toEqual([created.work.workId])
  })

  it('refuses to link the home project picker when the caller cannot access that project', async () => {
    const { service } = setup([], async request => request.projectId !== 'project-beta')
    await expect(service.create(input({
      idempotencyKey: 'create-work-home-denied',
      origin: { kind: 'work-home', entry: 'home', sourceType: 'project', sourceId: 'project-beta' },
    }))).rejects.toMatchObject({ code: 'WORK_PROJECT_ACCESS_DENIED' })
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
      delete: async id => records.delete(id),
    }
    const restarted = new WorkService(repository, undefined, async () => true)
    const replay = await restarted.create(input())
    expect(replay.replayed).toBe(true)
    expect(replay.work.workId).toBe(first.work.workId)
    expect(records.size).toBe(1)
  })


  it('replays a scenario Work after lost response and browser reconstruction without a second record or session', async () => {
    const { service, records } = setup()
    const values = new Map<string, string>()
    const storage = { getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value) },
      removeItem: (key: string) => { values.delete(key) } }
    const payload = scenarioWorkPayload('requirements', 'project-alpha', 'Synthetic requirement goal')
    const scope = JSON.stringify(['workspace', 'project-alpha', 'requirements', 1, ''])
    const signature = { title: payload.title, goal: payload.goal, description: payload.description, priority: payload.priority ?? 'normal' }
    const firstReceipt = await new WorkCreateIntent().prepareReloadable(signature, scope, storage)
    const committed = await service.create({ ...payload, idempotencyKey: firstReceipt.key })
    // Lost response: the client did not acknowledge success; reconstruction must reuse the same receipt.
    const retryReceipt = await new WorkCreateIntent().prepareReloadable(signature, scope, storage)
    const replayed = await service.create({ ...payload, idempotencyKey: retryReceipt.key })
    expect(replayed.replayed).toBe(true)
    expect(replayed.work.workId).toBe(committed.work.workId)
    expect(records.size).toBe(1)
    expect(replayed.work.mainControl).toBeUndefined()
    retryReceipt.confirm()
    const newIntent = await new WorkCreateIntent().prepareReloadable(signature, scope, storage)
    const newlyCreated = await service.create({ ...payload, idempotencyKey: newIntent.key })
    expect(newlyCreated.work.workId).not.toBe(committed.work.workId)
    expect(records.size).toBe(2)
    // Late duplicate acknowledgment cannot clear the new pending intent.
    firstReceipt.confirm()
    expect((await new WorkCreateIntent().prepareReloadable(signature, scope, storage)).key).toBe(newIntent.key)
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
  it('enforces Project access against the caller identity before linking', async () => {
    const calls: AccessRequest[] = []
    const { service } = setup([], async request => {
      calls.push(request)
      return request.actorId === 'alice' && request.projectId === 'project-alpha' && request.action === 'link'
    })
    const created = await service.create(input())
    await expect(service.linkProject({
      workId: created.work.workId, projectId: 'project-alpha', relationType: 'primary', isPrimary: true, expectedWorkRevision: 1,
    }, 'agent-bob')).rejects.toMatchObject({ code: 'WORK_PROJECT_ACCESS_DENIED' })
    expect(calls).toEqual([{ actorId: 'agent-bob', projectId: 'project-alpha', action: 'link' }])
    await expect(service.linkProject({
      workId: created.work.workId, projectId: 'project-alpha', relationType: 'primary', isPrimary: true, expectedWorkRevision: 1,
    }, 'alice')).resolves.toMatchObject({ projectLinks: [{ projectId: 'project-alpha' }] })
  })

  it('requires read and unlink permission for Project projections and removals', async () => {
    const { service } = setup([], async request => request.actorId === 'alice' && request.projectId === 'project-alpha')
    const created = await service.create(input())
    const linked = await service.linkProject({
      workId: created.work.workId, projectId: 'project-alpha', relationType: 'context', isPrimary: false, expectedWorkRevision: 1,
    }, 'alice')
    await expect(service.listProjectWorks({ projectId: 'project-alpha' }, 'agent-bob')).rejects.toMatchObject({ code: 'WORK_PROJECT_ACCESS_DENIED' })
    await expect(service.unlinkProject({
      workId: linked.workId, projectId: 'project-alpha', expectedWorkRevision: linked.revision,
    }, 'agent-bob')).rejects.toMatchObject({ code: 'WORK_PROJECT_ACCESS_DENIED' })
    await expect(service.listProjectWorks({ projectId: 'project-alpha' }, 'alice')).resolves.toHaveLength(1)
    await expect(service.unlinkProject({
      workId: linked.workId, projectId: 'project-alpha', expectedWorkRevision: linked.revision,
    }, 'alice')).resolves.toMatchObject({ projectLinks: [] })
  })

  it('keeps Project link and unlink changes in an append-only audit history', async () => {
    const { service } = setup()
    const created = await service.create(input())
    expect(created.work.projectLinkHistory).toEqual([])
    const first = await service.linkProject({
      workId: created.work.workId, projectId: 'project-alpha', relationType: 'primary', isPrimary: true, expectedWorkRevision: 1,
    }, 'alice')
    expect(first.projectLinkHistory).toHaveLength(1)
    expect(first.projectLinkHistory[0]).toMatchObject({
      action: 'linked', actorId: 'alice', projectId: 'project-alpha', relationType: 'primary', isPrimary: true, revision: 2,
    })
    const firstHistory = structuredClone(first.projectLinkHistory)
    const second = await service.linkProject({
      workId: first.workId, projectId: 'project-beta', relationType: 'primary', isPrimary: true, expectedWorkRevision: first.revision,
    }, 'alice')
    expect(second.projectLinkHistory).toHaveLength(3)
    expect(second.projectLinkHistory.slice(1)).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: 'primary_demoted', projectId: 'project-alpha', relationType: 'context', isPrimary: false, revision: 3 }),
      expect.objectContaining({ action: 'linked', projectId: 'project-beta', relationType: 'primary', isPrimary: true, revision: 3 }),
    ]))
    expect(second.projectLinkHistory[0]).toEqual(firstHistory[0])
    const removed = await service.unlinkProject({
      workId: second.workId, projectId: 'project-beta', expectedWorkRevision: second.revision,
    }, 'alice')
    expect(removed.projectLinkHistory).toHaveLength(4)
    expect(removed.projectLinkHistory.at(-1)).toMatchObject({
      action: 'unlinked', actorId: 'alice', projectId: 'project-beta', relationType: 'primary', isPrimary: true, revision: 4,
    })
    expect(removed.projectLinks).toEqual([expect.objectContaining({ projectId: 'project-alpha', relationType: 'context', isPrimary: false })])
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


describe('WorkService Plan / Step persistence', () => {
  it('persists Plan, Step and version-bound Decision atomically with Work CAS', async () => {
    const { service } = setup()
    const created = await service.create(input())
    let work = await service.createPlan({
      workId: created.work.workId,
      expectedWorkRevision: 1,
      goalSnapshot: 'Deliver a versioned plan',
      acceptanceCriteria: ['All required steps are complete'],
    })
    expect(work.revision).toBe(2)
    expect(work.plans).toMatchObject([{ version: 1, status: 'draft', revision: 1 }])
    expect(await service.listPlans(work.workId)).toMatchObject([{ planId: work.plans[0].planId, version: 1 }])
    expect(await service.listSteps(work.workId, work.plans[0].planId)).toEqual([])

    work = await service.createStep({
      workId: work.workId,
      planId: work.plans[0].planId,
      expectedWorkRevision: work.revision,
      expectedPlanRevision: work.plans[0].revision,
      title: 'Implement',
      objective: 'Implement the feature',
      order: 1,
      dependsOn: [],
      acceptanceCriteria: ['Implementation is complete'],
      authorizationProfile: 'standard',
      contextPolicy: { rules: [], staleBehavior: 'confirm' },
    })
    expect(work.revision).toBe(3)
    expect(work.plans[0].revision).toBe(2)
    expect(work.steps[0]).toMatchObject({
      order: 1, status: 'pending', revision: 1, statusHistory: [{ from: null, to: 'pending' }],
      contextPolicy: { rules: [], staleBehavior: 'confirm' },
    })

    work = await service.transitionPlan({
      workId: work.workId,
      planId: work.plans[0].planId,
      expectedWorkRevision: work.revision,
      expectedRevision: work.plans[0].revision,
      to: 'proposed',
      reason: 'Ready for review',
    })
    work = await service.transitionPlan({
      workId: work.workId,
      planId: work.plans[0].planId,
      expectedWorkRevision: work.revision,
      expectedRevision: work.plans[0].revision,
      to: 'accepted',
      reason: 'Plan reviewed and accepted',
    })
    expect(work.planDecisions).toMatchObject([{
      decisionType: 'plan_acceptance',
      status: 'approved',
      planId: work.plans[0].planId,
      planVersion: 1,
      targetRevision: 4,
    }])
    work = await service.transitionPlan({
      workId: work.workId,
      planId: work.plans[0].planId,
      expectedWorkRevision: work.revision,
      expectedRevision: work.plans[0].revision,
      to: 'active',
      reason: 'Start the accepted Plan',
    })
    expect(work.activePlanId).toBe(work.plans[0].planId)
    work = await service.transitionStep({
      workId: work.workId,
      planId: work.plans[0].planId,
      stepId: work.steps[0].stepId,
      expectedWorkRevision: work.revision,
      expectedPlanRevision: work.plans[0].revision,
      expectedRevision: work.steps[0].revision,
      to: 'ready',
      reason: 'Dependencies are satisfied',
    })
    expect(work.steps[0]).toMatchObject({ status: 'ready', revision: 2 })
    expect(work.steps[0].statusHistory.at(-1)).toMatchObject({ from: 'pending', to: 'ready', reason: 'Dependencies are satisfied' })

    work = await service.transitionPlan({
      workId: work.workId,
      planId: work.plans[0].planId,
      expectedWorkRevision: work.revision,
      expectedRevision: work.plans[0].revision,
      to: 'superseded',
      reason: 'Replacing the plan with a revised version',
    })
    expect(work.activePlanId).toBeUndefined()
    expect(work.planDecisions.at(-1)).toMatchObject({ decisionType: 'plan_change', status: 'approved' })
    const next = await service.createPlan({
      workId: work.workId,
      expectedWorkRevision: work.revision,
      goalSnapshot: 'Deliver revised plan',
      acceptanceCriteria: ['Revised outcome is complete'],
    })
    expect(next.plans).toHaveLength(2)
    expect(next.plans[1]).toMatchObject({ version: 2, supersedesPlanId: work.plans[0].planId, status: 'draft' })
    expect(next.plans[1].changeHistory).toMatchObject([{
      mode: 'new_version',
      fromPlanId: work.plans[0].planId,
      toVersion: 2,
      decisionId: work.planDecisions[work.planDecisions.length - 1].decisionId,
    }])
  })

  it('rejects stale Work revisions and Steps whose dependencies are not complete', async () => {
    const { service } = setup()
    const created = await service.create(input())
    let work = await service.createPlan({
      workId: created.work.workId,
      expectedWorkRevision: 1,
      goalSnapshot: 'Plan with dependencies',
      acceptanceCriteria: ['Both steps complete'],
    })
    const planId = work.plans[0].planId
    work = await service.createStep({
      workId: work.workId, planId, expectedWorkRevision: work.revision, expectedPlanRevision: 1,
      title: 'First', objective: 'First step', order: 1, acceptanceCriteria: ['First done'], authorizationProfile: 'standard',
    })
    const firstId = work.steps[0].stepId
    work = await service.createStep({
      workId: work.workId, planId, expectedWorkRevision: work.revision, expectedPlanRevision: 2,
      title: 'Second', objective: 'Second step', order: 2, dependsOn: [firstId], acceptanceCriteria: ['Second done'], authorizationProfile: 'standard',
    })
    await expect(service.createPlan({
      workId: work.workId, expectedWorkRevision: 1, goalSnapshot: 'Stale', acceptanceCriteria: ['No'],
    })).rejects.toMatchObject({ code: 'WORK_REVISION_CONFLICT' })
    work = await service.transitionPlan({ workId: work.workId, planId, expectedWorkRevision: work.revision, expectedRevision: 3, to: 'proposed', reason: 'Review' })
    work = await service.transitionPlan({ workId: work.workId, planId, expectedWorkRevision: work.revision, expectedRevision: 4, to: 'accepted', reason: 'Accept' })
    work = await service.transitionPlan({ workId: work.workId, planId, expectedWorkRevision: work.revision, expectedRevision: 5, to: 'active', reason: 'Activate' })
    await expect(service.transitionStep({
      workId: work.workId, planId, stepId: work.steps[1].stepId,
      expectedWorkRevision: work.revision, expectedPlanRevision: work.plans[0].revision,
      expectedRevision: work.steps[1].revision, to: 'ready', reason: 'Try to start too early',
    })).rejects.toMatchObject({ code: 'WORK_STEP_DEPENDENCIES_UNMET' })
  })
})


describe('WorkService Plan runtime change governance', () => {
  it('requires runtime disposition for active Steps and carries it into successor history', async () => {
    const { service, records } = setup()
    const created = await service.create(input())
    let work = await service.createPlan({
      workId: created.work.workId,
      expectedWorkRevision: 1,
      goalSnapshot: 'A plan with an active run',
      acceptanceCriteria: ['The work is delivered'],
    })
    const planId = work.plans[0].planId
    work = await service.createStep({
      workId: work.workId, planId, expectedWorkRevision: work.revision, expectedPlanRevision: 1,
      title: 'Running step', objective: 'Execute work', order: 1,
      acceptanceCriteria: ['Execution is recorded'], authorizationProfile: 'standard',
    })
    work = await service.transitionPlan({ workId: work.workId, planId, expectedWorkRevision: work.revision, expectedRevision: 2, to: 'proposed', reason: 'Review' })
    work = await service.transitionPlan({ workId: work.workId, planId, expectedWorkRevision: work.revision, expectedRevision: 3, to: 'accepted', reason: 'Accept' })
    work = await service.transitionPlan({ workId: work.workId, planId, expectedWorkRevision: work.revision, expectedRevision: 4, to: 'active', reason: 'Activate' })
    const activeStep = { ...work.steps[0], status: 'running' as const, revision: 2 }
    const activePlan = { ...work.plans[0], revision: work.plans[0].revision + 1 }
    const stored = records.get(work.workId)!
    work = {
      ...work,
      plans: [activePlan],
      steps: [activeStep],
      revision: work.revision + 1,
    }
    records.set(work.workId, structuredClone({ ...stored, plans: [activePlan], steps: [activeStep], revision: work.revision }))
    await expect(service.transitionPlan({
      workId: work.workId, planId, expectedWorkRevision: work.revision,
      expectedRevision: work.plans[0].revision, to: 'superseded', reason: 'Replace active plan',
    })).rejects.toMatchObject({ code: 'WORK_PLAN_RUNTIME_DISPOSITION_REQUIRED' })
    work = await service.transitionPlan({
      workId: work.workId, planId, expectedWorkRevision: work.revision,
      expectedRevision: work.plans[0].revision, to: 'superseded', reason: 'Replace active plan',
      runtimeDisposition: 'continue_active_runs',
    })
    const next = await service.createPlan({
      workId: work.workId, expectedWorkRevision: work.revision,
      goalSnapshot: 'Successor plan', acceptanceCriteria: ['New version delivered'],
    })
    expect(next.plans[1].changeHistory[0]).toMatchObject({
      affectedStepIds: [activeStep.stepId],
      runtimeDisposition: 'continue_active_runs',
    })
  })
})


describe('WorkService Step editing', () => {
  it('updates draft Step content with Work, Plan and Step revision checks', async () => {
    const { service } = setup()
    const created = await service.create(input())
    let work = await service.createPlan({
      workId: created.work.workId, expectedWorkRevision: 1,
      goalSnapshot: 'Editable draft', acceptanceCriteria: ['Final output is correct'],
    })
    const planId = work.plans[0].planId
    work = await service.createStep({
      workId: work.workId, planId, expectedWorkRevision: work.revision, expectedPlanRevision: 1,
      title: 'Initial title', objective: 'Initial objective', order: 1,
      acceptanceCriteria: ['Initial acceptance'], authorizationProfile: 'standard',
    })
    const step = work.steps[0]
    const updated = await service.updateStep({
      workId: work.workId, planId, stepId: step.stepId,
      expectedWorkRevision: work.revision, expectedPlanRevision: work.plans[0].revision,
      expectedRevision: step.revision,
      title: 'Updated title',
      acceptanceCriteria: ['Updated acceptance'],
    })
    expect(updated.revision).toBe(work.revision + 1)
    expect(updated.plans[0].revision).toBe(work.plans[0].revision + 1)
    expect(updated.steps[0]).toMatchObject({ title: 'Updated title', acceptanceCriteria: ['Updated acceptance'], revision: 2 })
    await expect(service.updateStep({
      workId: work.workId, planId, stepId: step.stepId,
      expectedWorkRevision: work.revision, expectedPlanRevision: work.plans[0].revision,
      expectedRevision: step.revision, title: 'Stale update',
    })).rejects.toMatchObject({ code: 'WORK_REVISION_CONFLICT' })
  })
})


describe('WorkService Context Manifest contract', () => {
  const manifestFor = (workId: string, stepId: string, runId: string, contextId = '00000000-0000-4000-8000-000000000901') => ({
    contextId, workId, stepId, runId, assembledAt: '2026-11-18T10:00:00.000Z',
    policyRevision: 1, staleBehavior: 'block' as const, state: 'ready' as const,
    items: [{
      itemId: '00000000-0000-4000-8000-000000000902',
      itemType: 'step' as const, sourceId: stepId, sourceLocator: `work://${workId}/steps/${stepId}`,
      sourceRevision: '1', checksum: 'a'.repeat(64), permissionDecision: 'allowed' as const,
      freshness: 'fresh' as const, detailLevel: 'full' as const, includedReason: '当前执行 Step',
    }],
    missingRequired: [], warnings: [], blockedReasons: [],
  })

  it('attaches one immutable manifest to a queued Run and verifies Work/Step/Run scope', async () => {
    const { service } = setup()
    const { work, stepId } = await setupReadyStep(service)
    const created = await service.createRun({
      workId: work.workId, stepId, expectedWorkRevision: work.revision,
      idempotencyKey: 'context-run-001', executorType: 'agent',
    })
    const manifest = manifestFor(work.workId, stepId, created.run.runId)
    const attached = await service.updateRun({
      workId: work.workId, runId: created.run.runId,
      expectedWorkRevision: work.revision + 1, expectedRevision: 1,
      contextManifest: manifest, reason: 'Attach execution context manifest',
    })
    expect(attached.contextManifest).toEqual(manifest)
    await expect(service.updateRun({
      workId: work.workId, runId: created.run.runId,
      expectedWorkRevision: work.revision + 2, expectedRevision: 2,
      contextManifest: manifestFor(work.workId, stepId, created.run.runId, '00000000-0000-4000-8000-000000000903'),
      reason: 'Replace immutable context manifest',
    })).rejects.toMatchObject({ code: 'WORK_RUN_CONTEXT_MANIFEST_IMMUTABLE' })
    await expect(service.updateRun({
      workId: work.workId, runId: created.run.runId,
      expectedWorkRevision: work.revision + 2, expectedRevision: 2,
      contextManifest: manifestFor(work.workId, '00000000-0000-4000-8000-000000000999', created.run.runId),
      reason: 'Attach wrong Step context manifest',
    })).rejects.toMatchObject({ code: 'WORK_RUN_CONTEXT_MANIFEST_SCOPE' })
  })

  it('requires explicit actor confirmation before a stale manifest can become ready', async () => {
    const { service } = setup()
    const { work, stepId } = await setupReadyStep(service)
    const created = await service.createRun({
      workId: work.workId, stepId, expectedWorkRevision: work.revision,
      idempotencyKey: 'context-run-confirm-01', executorType: 'agent',
    })
    const base = manifestFor(work.workId, stepId, created.run.runId)
    const staleManifest = {
      ...base, staleBehavior: 'confirm' as const, state: 'requires_confirmation' as const,
      items: [{ ...base.items[0], freshness: 'stale' as const }],
    }
    const attached = await service.updateRun({
      workId: work.workId, runId: created.run.runId,
      expectedWorkRevision: work.revision + 1, expectedRevision: 1,
      contextManifest: staleManifest, reason: 'Attach stale context snapshot',
    })
    await expect(service.updateRun({
      workId: work.workId, runId: created.run.runId,
      expectedWorkRevision: work.revision + 2, expectedRevision: attached.revision,
      status: 'starting', reason: 'Attempt to bypass stale context confirmation',
    })).rejects.toMatchObject({ code: 'WORK_RUN_CONTEXT_NOT_READY' })
    const confirmed = await service.confirmRunContext({
      workId: work.workId, runId: created.run.runId, contextId: staleManifest.contextId,
      expectedWorkRevision: work.revision + 2, expectedRevision: attached.revision,
      reason: 'User confirms stale context',
    }, 'user-123')
    expect(confirmed.contextManifest).toMatchObject({
      contextId: staleManifest.contextId, state: 'ready',
      staleConfirmedBy: 'user-123', staleConfirmedAt: expect.any(String), staleConfirmationReason: 'User confirms stale context',
    })
    await expect(service.confirmRunContext({
      workId: work.workId, runId: created.run.runId, contextId: staleManifest.contextId,
      expectedWorkRevision: work.revision + 3, expectedRevision: confirmed.revision,
      reason: 'Duplicate confirmation',
    })).rejects.toMatchObject({ code: 'WORK_RUN_CONTEXT_NOT_CONFIRMABLE' })
  })

  it('rejects attaching a Context Manifest after execution has started', async () => {
    const { service } = setup()
    const { work, stepId } = await setupReadyStep(service)
    const created = await service.createRun({
      workId: work.workId, stepId, expectedWorkRevision: work.revision,
      idempotencyKey: 'context-run-002', executorType: 'agent',
    })
    await service.updateRun({
      workId: work.workId, runId: created.run.runId,
      expectedWorkRevision: work.revision + 1, expectedRevision: 1,
      status: 'starting', reason: 'Dispatch accepted',
    })
    await expect(service.updateRun({
      workId: work.workId, runId: created.run.runId,
      expectedWorkRevision: work.revision + 2, expectedRevision: 2,
      contextManifest: manifestFor(work.workId, stepId, created.run.runId),
      reason: 'Attach context after start',
    })).rejects.toMatchObject({ code: 'WORK_RUN_CONTEXT_MANIFEST_LATE' })
  })
})

describe('WorkService Run and evidence contract', () => {
  it('creates idempotent Run attempts, appends evidence and records terminal facts', async () => {
    const { service } = setup()
    const created = await service.create(input())
    const request = {
      workId: created.work.workId,
      expectedWorkRevision: 1,
      idempotencyKey: 'run-attempt-001',
      executorType: 'test_engine' as const,
      ticketId: 'ticket-legacy-1',
      assignmentId: 'assignment-1',
      sessionId: 'session-1',
      taskId: 'task-1',
      pythonRunId: 'python-run-1',
      environmentFingerprint: 'env-sha256:abc',
      codeRevision: 'commit-123',
      executionRequestHash: 'c'.repeat(64),
    }
    const first = await service.createRun(request)
    expect(first.replayed).toBe(false)
    expect(first.run).toMatchObject({
      status: 'queued',
      attempt: 1,
      ticketId: 'ticket-legacy-1',
      assignmentId: 'assignment-1',
      sessionId: 'session-1',
      taskId: 'task-1',
      pythonRunId: 'python-run-1',
      revision: 1,
    })
    const replay = await service.createRun(request)
    expect(replay.replayed).toBe(true)
    expect(replay.run.runId).toBe(first.run.runId)
    await expect(service.createRun({
      ...request, expectedWorkRevision: 999, executionRequestHash: 'd'.repeat(64),
    })).rejects.toMatchObject({ code: 'WORK_RUN_IDEMPOTENCY_CONFLICT' })

    let run = await service.updateRun({
      workId: created.work.workId, runId: first.run.runId,
      expectedWorkRevision: 2, expectedRevision: 1,
      status: 'starting', reason: 'Dispatch accepted',
    })
    run = await service.updateRun({
      workId: created.work.workId, runId: first.run.runId,
      expectedWorkRevision: 3, expectedRevision: 2,
      status: 'running', reason: 'Execution started',
    })
    expect(run.startedAt).toBeTruthy()
    run = await service.appendRunEvidence({
      workId: created.work.workId, runId: first.run.runId,
      expectedWorkRevision: 4, expectedRevision: 3,
      evidence: [{
        evidenceId: '00000000-0000-4000-8000-000000000001',
        kind: 'test_result',
        sourceSystem: 'python_runtime',
        sourceId: 'python-run-1',
        locator: 'artifacts/results.json',
        title: 'Automated test result',
        mediaType: 'application/json',
        createdAt: '2026-11-18T10:00:00.000Z',
      }],
    })
    expect(run.evidenceRefs).toHaveLength(1)
    run = await service.updateRun({
      workId: created.work.workId, runId: first.run.runId,
      expectedWorkRevision: 5, expectedRevision: 4,
      status: 'succeeded', archiveComplete: true, effectivePass: true,
      reason: 'All test results archived',
    })
    expect(run).toMatchObject({ status: 'succeeded', archiveComplete: true, effectivePass: true })
    expect((await service.listRuns(created.work.workId))).toHaveLength(1)
    expect(await service.getRun(created.work.workId, first.run.runId)).toMatchObject({ runId: first.run.runId })
    await expect(service.updateRun({
      workId: created.work.workId, runId: first.run.runId,
      expectedWorkRevision: 6, expectedRevision: 5,
      effectivePass: false, reason: 'Attempt to downgrade result',
    })).rejects.toMatchObject({ code: 'WORK_RUN_RESULT_IMMUTABLE' })
  })

  it('requires retry lineage and creates a separate Run for each attempt', async () => {
    const { service } = setup()
    const created = await service.create(input())
    const first = await service.createRun({
      workId: created.work.workId, expectedWorkRevision: 1,
      idempotencyKey: 'run-attempt-failed', executorType: 'agent',
    })
    let run = await service.updateRun({
      workId: created.work.workId, runId: first.run.runId,
      expectedWorkRevision: 2, expectedRevision: 1,
      status: 'starting', reason: 'Start',
    })
    run = await service.updateRun({
      workId: created.work.workId, runId: first.run.runId,
      expectedWorkRevision: 3, expectedRevision: 2,
      status: 'failed', reason: 'Execution failed',
    })
    await expect(service.createRun({
      workId: created.work.workId, expectedWorkRevision: 4,
      idempotencyKey: 'run-attempt-without-link', executorType: 'agent',
    })).rejects.toMatchObject({ code: 'WORK_RUN_RETRY_LINK_REQUIRED' })
    const retry = await service.createRun({
      workId: created.work.workId, expectedWorkRevision: 4,
      idempotencyKey: 'run-attempt-retry', executorType: 'agent',
      retryOfRunId: run.runId, retryReason: 'Transient worker failure; retry after restart',
    })
    expect(retry.run).toMatchObject({ attempt: 2, retryOfRunId: first.run.runId, status: 'queued' })
    expect(await service.listRuns(created.work.workId)).toHaveLength(2)
  })
})


it('blocks timeout retries unless retryOn allows them and maxAttempts remains', async () => {
  const { service } = setup()
  const ready = await setupReadyStep(service, { maxAttempts: 2, retryOn: ['transient_error'] })
  let work = await service.get(ready.work.workId)
  const first = await service.createRun({
    workId: ready.work.workId, stepId: ready.stepId, expectedWorkRevision: work!.revision,
    idempotencyKey: 'run-timeout-policy-01', executorType: 'test_engine',
  })
  work = await service.get(ready.work.workId)
  let run = await service.updateRun({
    workId: work!.workId, runId: first.run.runId, expectedWorkRevision: work!.revision,
    expectedRevision: first.run.revision, status: 'starting', reason: 'Start timed test',
  })
  work = await service.get(ready.work.workId)
  run = await service.updateRun({
    workId: work!.workId, runId: first.run.runId, expectedWorkRevision: work!.revision,
    expectedRevision: run.revision, status: 'timed_out', endedAt: '2026-11-18T00:01:00.000Z',
    errorSummary: 'Step deadline exceeded', reason: 'Timeout',
  })
  work = await service.get(ready.work.workId)
  await expect(service.createRun({
    workId: work!.workId, stepId: ready.stepId, expectedWorkRevision: work!.revision,
    idempotencyKey: 'run-timeout-policy-retry-01', executorType: 'test_engine',
    retryOfRunId: run.runId, retryReason: 'Retry after investigating timeout',
  })).rejects.toMatchObject({ code: 'WORK_RUN_RETRY_POLICY_BLOCKED' })

  const secondService = setup().service
  const second = await setupReadyStep(secondService, { maxAttempts: 1, retryOn: ['timeout'] })
  let secondWork = await secondService.get(second.work.workId)
  const original = await secondService.createRun({
    workId: second.work.workId, stepId: second.stepId, expectedWorkRevision: secondWork!.revision,
    idempotencyKey: 'run-timeout-policy-max-01', executorType: 'test_engine',
  })
  secondWork = await secondService.get(second.work.workId)
  let originalRun = await secondService.updateRun({
    workId: second.work.workId, runId: original.run.runId, expectedWorkRevision: secondWork!.revision,
    expectedRevision: original.run.revision, status: 'starting', reason: 'Start',
  })
  secondWork = await secondService.get(second.work.workId)
  originalRun = await secondService.updateRun({
    workId: second.work.workId, runId: original.run.runId, expectedWorkRevision: secondWork!.revision,
    expectedRevision: originalRun.revision, status: 'timed_out', endedAt: '2026-11-18T00:02:00.000Z',
    errorSummary: 'Step deadline exceeded', reason: 'Timeout',
  })
  secondWork = await secondService.get(second.work.workId)
  await expect(secondService.createRun({
    workId: second.work.workId, stepId: second.stepId, expectedWorkRevision: secondWork!.revision,
    idempotencyKey: 'run-timeout-policy-max-retry-01', executorType: 'test_engine',
    retryOfRunId: originalRun.runId, retryReason: 'Retry after timeout',
  })).rejects.toMatchObject({ code: 'WORK_RUN_MAX_ATTEMPTS_EXCEEDED' })
})


it('allows retry of a completed Test Task whose Python report did not pass', async () => {
  const { service } = setup()
  const ready = await setupReadyStep(service, { maxAttempts: 2, retryOn: ['transient_error'] })
  let work = await service.get(ready.work.workId)
  const first = await service.createRun({
    workId: ready.work.workId, stepId: ready.stepId, expectedWorkRevision: work!.revision,
    idempotencyKey: 'run-test-failed-report-01', executorType: 'test_engine',
  })
  work = await service.get(ready.work.workId)
  let run = await service.updateRun({
    workId: work!.workId, runId: first.run.runId, expectedWorkRevision: work!.revision,
    expectedRevision: first.run.revision, status: 'starting', reason: 'Start',
  })
  work = await service.get(ready.work.workId)
  run = await service.updateRun({
    workId: work!.workId, runId: first.run.runId, expectedWorkRevision: work!.revision,
    expectedRevision: run.revision, status: 'running', reason: 'Task running',
  })
  work = await service.get(ready.work.workId)
  run = await service.updateRun({
    workId: work!.workId, runId: first.run.runId, expectedWorkRevision: work!.revision,
    expectedRevision: run.revision, status: 'succeeded', exitCode: 0,
    archiveComplete: true, effectivePass: false,
    metrics: { pythonState: 'failed' }, errorSummary: 'assertion failed',
    reason: 'Task completed but test report failed',
  })
  work = await service.get(ready.work.workId)
  const retry = await service.createRun({
    workId: work!.workId, stepId: ready.stepId, expectedWorkRevision: work!.revision,
    idempotencyKey: 'run-test-failed-report-retry-01', executorType: 'test_engine',
    retryOfRunId: run.runId, retryReason: 'Fix failing assertion and retry',
  })
  expect(retry.run).toMatchObject({ attempt: 2, retryOfRunId: run.runId, status: 'queued' })
})


describe('WorkService Run records and evidence contract', () => {
  it('preserves external execution IDs, idempotency, retries and append-only evidence', async () => {
    const { service } = setup()
    const ready = await setupReadyStep(service, { maxAttempts: 2, retryOn: ['transient_error'] })
    const request = {
      workId: ready.work.workId, expectedWorkRevision: ready.work.revision,
      idempotencyKey: 'run-agent-attempt-1', stepId: ready.stepId,
      executorType: 'agent' as const, ticketId: 'ticket-001',
      assignmentId: 'assignment-001', sessionId: 'session-001',
    }
    const first = await service.createRun(request, 'agent:orchestrator')
    expect(first.replayed).toBe(false)
    expect(first.run).toMatchObject({
      workId: ready.work.workId, stepId: ready.stepId, attempt: 1,
      ticketId: 'ticket-001', assignmentId: 'assignment-001', sessionId: 'session-001',
      status: 'queued',
    })
    expect((await service.createRun(request)).replayed).toBe(true)

    let work = await service.get(ready.work.workId)
    const starting = await service.updateRun({
      workId: work!.workId, runId: first.run.runId, expectedWorkRevision: work!.revision,
      expectedRevision: 1, status: 'starting', reason: 'Assignment dispatched',
    }, 'agent:orchestrator')
    work = await service.get(ready.work.workId)
    const running = await service.updateRun({
      workId: work!.workId, runId: first.run.runId, expectedWorkRevision: work!.revision,
      expectedRevision: starting.revision, status: 'running', reason: 'Assignment session started',
    }, 'agent:orchestrator')
    expect(running.startedAt).toBeTruthy()
    work = await service.get(ready.work.workId)
    const failed = await service.updateRun({
      workId: work!.workId, runId: first.run.runId, expectedWorkRevision: work!.revision,
      expectedRevision: running.revision, status: 'failed', errorSummary: 'Agent process exited unexpectedly',
      reason: 'Worker failed',
    }, 'agent:orchestrator')
    expect(failed.endedAt).toBeTruthy()
    expect(failed.statusHistory.map(item => item.to)).toEqual(['queued', 'starting', 'running', 'failed'])

    work = await service.get(ready.work.workId)
    const retry = await service.createRun({
      workId: work!.workId, expectedWorkRevision: work!.revision,
      idempotencyKey: 'run-python-attempt-2', stepId: ready.stepId,
      executorType: 'python_runtime', retryOfRunId: failed.runId,
      retryReason: 'Agent process failed; resume through Python runtime validation',
      taskId: 'task-001', pythonRunId: 'python-run-001',
    })
    expect(retry.run).toMatchObject({
      attempt: 2, retryOfRunId: failed.runId, taskId: 'task-001',
      pythonRunId: 'python-run-001', executorType: 'python_runtime',
    })
    work = await service.get(ready.work.workId)
    const retryStarting = await service.updateRun({
      workId: work!.workId, runId: retry.run.runId, expectedWorkRevision: work!.revision,
      expectedRevision: 1, status: 'starting', reason: 'Python task created',
    })
    work = await service.get(ready.work.workId)
    const retryStarted = await service.updateRun({
      workId: work!.workId, runId: retry.run.runId, expectedWorkRevision: work!.revision,
      expectedRevision: retryStarting.revision, status: 'running', reason: 'Python runtime started',
    })
    work = await service.get(ready.work.workId)
    const succeeded = await service.updateRun({
      workId: work!.workId, runId: retry.run.runId, expectedWorkRevision: work!.revision,
      expectedRevision: retryStarted.revision, status: 'succeeded', exitCode: 0,
      archiveComplete: true, effectivePass: true, reason: 'Test archive completed and quality gate passed',
    })
    expect(succeeded).toMatchObject({ status: 'succeeded', archiveComplete: true, effectivePass: true, taskId: 'task-001', pythonRunId: 'python-run-001' })

    work = await service.get(ready.work.workId)
    const evidence = {
      evidenceId: '00000000-0000-4000-8000-000000000091',
      kind: 'test_result' as const, sourceSystem: 'python_runtime' as const,
      sourceId: 'python-run-001', locator: 'reports/result.json',
      title: 'Python test report', mediaType: 'application/json',
      createdAt: '2026-11-18T00:02:00.000Z',
    }
    const withEvidence = await service.appendRunEvidence({
      workId: work!.workId, runId: retry.run.runId, expectedWorkRevision: work!.revision,
      expectedRevision: succeeded.revision, evidence: [evidence],
    })
    expect(withEvidence.evidenceRefs).toContainEqual(expect.objectContaining(evidence))
    expect(await service.listRuns(ready.work.workId, ready.stepId)).toHaveLength(2)
    expect(await service.getRun(ready.work.workId, retry.run.runId)).toEqual(withEvidence)
    await expect(service.appendRunEvidence({
      workId: ready.work.workId, runId: retry.run.runId,
      expectedWorkRevision: (await service.get(ready.work.workId))!.revision,
      expectedRevision: withEvidence.revision, evidence: [evidence],
    })).rejects.toMatchObject({ code: 'WORK_RUN_EVIDENCE_DUPLICATE' })
    await expect(service.updateRun({
      workId: ready.work.workId, runId: first.run.runId,
      expectedWorkRevision: (await service.get(ready.work.workId))!.revision,
      expectedRevision: failed.revision, sessionId: 'session-replaced', reason: 'Attempt to rewrite source ID',
    })).rejects.toMatchObject({ code: 'WORK_RUN_SOURCE_ID_IMMUTABLE' })
  })

  it('does not treat a completed Workbench task as an effective test pass', async () => {
    const { service } = setup()
    const work = await service.create(input())
    const created = await service.createRun({
      workId: work.work.workId, expectedWorkRevision: work.work.revision,
      idempotencyKey: 'workbench-task-run-001', executorType: 'workbench_task',
      taskId: 'task-002', pythonRunId: 'python-run-002',
    })
    const current = await service.get(work.work.workId)
    const starting = await service.updateRun({
      workId: work.work.workId, runId: created.run.runId,
      expectedWorkRevision: current!.revision, expectedRevision: 1,
      status: 'starting', reason: 'Workbench Task started',
    })
    const runningWork = await service.get(work.work.workId)
    const running = await service.updateRun({
      workId: work.work.workId, runId: created.run.runId,
      expectedWorkRevision: runningWork!.revision, expectedRevision: starting.revision,
      status: 'running', reason: 'Workbench Task is running',
    })
    const completedWork = await service.get(work.work.workId)
    const completed = await service.updateRun({
      workId: work.work.workId, runId: created.run.runId,
      expectedWorkRevision: completedWork!.revision, expectedRevision: running.revision,
      status: 'succeeded', archiveComplete: true, reason: 'Task process exited',
    })
    expect(completed.status).toBe('succeeded')
    expect(completed.archiveComplete).toBe(true)
    expect(completed.effectivePass).toBeUndefined()
    const latest = await service.get(work.work.workId)
    await expect(service.updateRun({
      workId: work.work.workId, runId: created.run.runId,
      expectedWorkRevision: latest!.revision, expectedRevision: completed.revision,
      effectivePass: true, reason: 'Invalidly claim task as test pass',
    })).rejects.toThrow()
  })
})

it('returns every Work with active Runs for startup recovery, not only the newest list page', async () => {
  const { service } = setup()
  const older = await service.create(input({ idempotencyKey: 'recovery-older-work-01' }))
  const newer = await service.create(input({ idempotencyKey: 'recovery-newer-work-01' }))
  const active = await service.createRun({
    workId: older.work.workId, expectedWorkRevision: older.work.revision,
    idempotencyKey: 'recovery-active-run-01', executorType: 'agent',
  })
  await service.updateRun({
    workId: older.work.workId, runId: active.run.runId,
    expectedWorkRevision: 2, expectedRevision: 1,
    status: 'starting', reason: 'Persisted before Host restart',
  })
  expect(await service.listForRunRecovery()).toMatchObject([
    { workId: older.work.workId, runs: [{ runId: active.run.runId, status: 'starting' }] },
  ])
  expect((await service.listForRunRecovery()).some(work => work.workId === newer.work.workId)).toBe(false)
})

describe('WorkService Step acceptance and completion gate', () => {
  it('accepts a Step against the latest passing Test Run and completes Work only after Plan completion', async () => {
    const { service } = setup()
    const ready = await setupReadyStep(service, undefined, ['release-package', 'test-report'])
    let work = await service.get(ready.work.workId)
    work = await service.transition({ workId: work!.workId, expectedRevision: work!.revision, to: 'ready', reason: 'Scope confirmed' })
    work = await service.transition({ workId: work.workId, expectedRevision: work.revision, to: 'in_progress', reason: 'Execution started' })
    const created = await service.createRun({
      workId: work.workId, stepId: ready.stepId, expectedWorkRevision: work.revision,
      idempotencyKey: 'completion-test-run-01', executorType: 'test_engine',
    })
    let current = await service.get(work.workId)
    let run = await service.updateRun({
      workId: work.workId, runId: created.run.runId, expectedWorkRevision: current!.revision,
      expectedRevision: created.run.revision, status: 'starting', reason: 'Start test run',
    })
    current = await service.get(work.workId)
    run = await service.updateRun({
      workId: work.workId, runId: run.runId, expectedWorkRevision: current!.revision,
      expectedRevision: run.revision, status: 'running', startedAt: '2026-11-18T10:00:00.000Z',
      reason: 'Test process running',
    })
    current = await service.get(work.workId)
    run = await service.updateRun({
      workId: work.workId, runId: run.runId, expectedWorkRevision: current!.revision,
      expectedRevision: run.revision, status: 'succeeded', endedAt: '2026-11-18T10:01:00.000Z',
      archiveComplete: true, effectivePass: true, exitCode: 0, reason: 'Python report passed',
    })
    current = await service.get(work.workId)
    run = await service.appendRunEvidence({
      workId: work.workId, runId: run.runId, expectedWorkRevision: current!.revision,
      expectedRevision: run.revision, evidence: [{
        evidenceId: '00000000-0000-4000-8000-000000000901',
        kind: 'output', sourceSystem: 'python_runtime', sourceId: 'python-run-completion-01',
        locator: 'reports/release-package.zip', title: 'Release package', createdAt: '2026-11-18T10:01:00.000Z',
      }, {
        evidenceId: '00000000-0000-4000-8000-000000000902',
        kind: 'test_result', sourceSystem: 'python_runtime', sourceId: 'python-run-completion-01',
        locator: 'reports/result.json', title: 'Python test report', createdAt: '2026-11-18T10:01:00.000Z',
      }],
    })
    for (const requiredArtifact of [
      { key: 'release-package', type: 'package' as const, locator: 'work://artifacts/release-package.zip', checksum: 'b'.repeat(64) },
      { key: 'test-report', type: 'test_report' as const, locator: 'work://artifacts/test-report.json', checksum: 'c'.repeat(64) },
    ]) {
      current = await service.get(work.workId)
      const artifact = await service.createArtifact({
        workId: work.workId, expectedWorkRevision: current!.revision,
        idempotencyKey: `completion-artifact-${requiredArtifact.key}-01`, stepId: ready.stepId,
        type: requiredArtifact.type, title: requiredArtifact.key, locator: requiredArtifact.locator,
        checksum: requiredArtifact.checksum,
      }, 'author')
      current = await service.get(work.workId)
      const decision = await service.submitArtifact({
        workId: work.workId, artifactId: artifact.artifactId,
        expectedWorkRevision: current!.revision, expectedArtifactRevision: artifact.revision,
        artifactVersion: 1, idempotencyKey: `completion-artifact-${requiredArtifact.key}-submit-01`,
        rationale: 'Submit the required completion Artifact for review',
      }, 'author')
      current = await service.get(work.workId)
      const submitted = await service.getArtifact(work.workId, artifact.artifactId)
      await service.startArtifactReview({
        workId: work.workId, decisionId: decision.decisionId,
        expectedWorkRevision: current!.revision, expectedArtifactRevision: submitted!.revision,
        idempotencyKey: `completion-artifact-${requiredArtifact.key}-review-01`,
      })
      current = await service.get(work.workId)
      const reviewing = await service.getArtifact(work.workId, artifact.artifactId)
      await service.decideArtifact({
        workId: work.workId, decisionId: decision.decisionId,
        expectedWorkRevision: current!.revision, expectedArtifactRevision: reviewing!.revision,
        decision: 'approved', reason: 'Required completion Artifact reviewed',
        idempotencyKey: `completion-artifact-${requiredArtifact.key}-approve-01`,
      }, 'reviewer')
    }
    current = await service.get(work.workId)
    const accepted = await service.acceptStep({
      workId: work.workId, planId: ready.planId, stepId: ready.stepId, runId: run.runId,
      expectedWorkRevision: current!.revision, expectedPlanRevision: current!.plans[0].revision,
      expectedRevision: current!.steps[0].revision, reason: 'Reviewed output and verified acceptance criteria',
    }, 'reviewer')
    expect(accepted.steps[0]).toMatchObject({
      status: 'succeeded', acceptedRunId: run.runId, acceptedBy: 'reviewer',
      acceptanceReason: 'Reviewed output and verified acceptance criteria',
    })
    let plan = await service.transitionPlan({
      workId: accepted.workId, planId: ready.planId, expectedWorkRevision: accepted.revision,
      expectedRevision: accepted.plans[0].revision, to: 'completed', reason: 'All Steps accepted',
    })
    const gate = await service.getCompletionGate(work.workId)
    expect(gate).toMatchObject({ canComplete: true, blockers: [] })
    const completed = await service.transition({
      workId: plan.workId, expectedRevision: plan.revision, to: 'completed',
      reason: 'All required work and evidence accepted',
    })
    expect(completed.status).toBe('completed')
    expect((await service.getCompletionGate(completed.workId)).canComplete).toBe(true)
  })

  it('rejects Agent success without report/eval/review evidence and does not trust Session success alone', async () => {
    const { service } = setup()
    const ready = await setupReadyStep(service)
    let work = await service.get(ready.work.workId)
    const created = await service.createRun({
      workId: work!.workId, stepId: ready.stepId, expectedWorkRevision: work!.revision,
      idempotencyKey: 'completion-agent-run-01', executorType: 'agent',
    })
    work = await service.get(ready.work.workId)
    let run = await service.updateRun({
      workId: work!.workId, runId: created.run.runId, expectedWorkRevision: work!.revision,
      expectedRevision: created.run.revision, status: 'starting', reason: 'Agent started',
    })
    work = await service.get(ready.work.workId)
    run = await service.updateRun({
      workId: work!.workId, runId: run.runId, expectedWorkRevision: work!.revision,
      expectedRevision: run.revision, status: 'running', startedAt: '2026-11-18T11:00:00.000Z',
      reason: 'Agent running',
    })
    work = await service.get(ready.work.workId)
    run = await service.updateRun({
      workId: work!.workId, runId: run.runId, expectedWorkRevision: work!.revision,
      expectedRevision: run.revision, status: 'succeeded', endedAt: '2026-11-18T11:01:00.000Z',
      reason: 'Session completed',
    })
    work = await service.get(ready.work.workId)
    await expect(service.acceptStep({
      workId: work!.workId, planId: ready.planId, stepId: ready.stepId, runId: run.runId,
      expectedWorkRevision: work!.revision, expectedPlanRevision: work!.plans[0].revision,
      expectedRevision: work!.steps[0].revision, reason: 'Attempt to accept without evidence',
    }, 'reviewer')).rejects.toMatchObject({ code: 'WORK_STEP_ACCEPTANCE_AGENT_EVIDENCE_REQUIRED' })
  })

  it('does not allow a failed Test Run to be accepted even when the process exited successfully', async () => {
    const { service } = setup()
    const ready = await setupReadyStep(service)
    let work = await service.get(ready.work.workId)
    const created = await service.createRun({
      workId: work!.workId, stepId: ready.stepId, expectedWorkRevision: work!.revision,
      idempotencyKey: 'completion-failed-test-run-01', executorType: 'test_engine',
    })
    work = await service.get(ready.work.workId)
    let run = await service.updateRun({
      workId: work!.workId, runId: created.run.runId, expectedWorkRevision: work!.revision,
      expectedRevision: created.run.revision, status: 'starting', reason: 'Start',
    })
    work = await service.get(ready.work.workId)
    run = await service.updateRun({
      workId: work!.workId, runId: run.runId, expectedWorkRevision: work!.revision,
      expectedRevision: run.revision, status: 'running', startedAt: '2026-11-18T12:00:00.000Z',
      reason: 'Running',
    })
    work = await service.get(ready.work.workId)
    run = await service.updateRun({
      workId: work!.workId, runId: run.runId, expectedWorkRevision: work!.revision,
      expectedRevision: run.revision, status: 'succeeded', endedAt: '2026-11-18T12:01:00.000Z',
      archiveComplete: true, effectivePass: false, exitCode: 0, reason: 'Python report failed',
    })
    work = await service.get(ready.work.workId)
    await expect(service.acceptStep({
      workId: work!.workId, planId: ready.planId, stepId: ready.stepId, runId: run.runId,
      expectedWorkRevision: work!.revision, expectedPlanRevision: work!.plans[0].revision,
      expectedRevision: work!.steps[0].revision, reason: 'Attempt to accept failed test',
    }, 'reviewer')).rejects.toMatchObject({ code: 'WORK_STEP_ACCEPTANCE_TEST_NOT_PASSED' })
  })

  it('reports blockers instead of allowing Work completion with an unfinished Step', async () => {
    const { service } = setup()
    const ready = await setupReadyStep(service)
    let work = await service.get(ready.work.workId)
    work = await service.transition({ workId: work!.workId, expectedRevision: work!.revision, to: 'ready', reason: 'Scope confirmed' })
    work = await service.transition({ workId: work.workId, expectedRevision: work.revision, to: 'in_progress', reason: 'Execution started' })
    const gate = await service.getCompletionGate(work.workId)
    expect(gate.canComplete).toBe(false)
    expect(gate.blockers.map(item => item.code)).toContain('WORK_COMPLETION_PLAN_INCOMPLETE')
    await expect(service.transition({
      workId: work.workId, expectedRevision: work.revision, to: 'completed', reason: 'Try to bypass gate',
    })).rejects.toMatchObject({ code: 'WORK_COMPLETION_GATE_REQUIRED' })
  })
})


describe('Work Artifact metadata and immutable versions', () => {
  it('creates an idempotent Run-bound Artifact with automatic Work, Step and Run source references', async () => {
    const { service } = setup()
    const { work, stepId } = await setupReadyStep(service)
    const createdRun = await service.createRun({
      workId: work.workId, stepId, expectedWorkRevision: work.revision,
      idempotencyKey: 'artifact-source-run-01', executorType: 'test_engine',
    })
    const request = {
      workId: work.workId, expectedWorkRevision: work.revision + 1,
      idempotencyKey: 'artifact-create-report-01', stepId, runId: createdRun.run.runId,
      type: 'test_report' as const, title: 'Smoke test report',
      locator: 'python_runtime://runs/python-run-01/report.json',
      mediaType: 'application/json', checksum: 'a'.repeat(64),
      metadata: { suite: 'smoke', passed: 8, failed: 0 },
    }
    const artifact = await service.createArtifact(request, 'tester')
    expect(artifact).toMatchObject({
      workId: work.workId, stepId, type: 'test_report', status: 'generated',
      latestVersion: 1, revision: 1, createdBy: 'tester',
      versions: [{
        version: 1, locator: request.locator, checksum: 'a'.repeat(64),
        runId: createdRun.run.runId, status: 'generated',
      }],
    })
    expect(artifact.versions[0].sourceRefs.map(source => source.sourceType)).toEqual(expect.arrayContaining(['work', 'step', 'run']))
    const replay = await service.createArtifact(request, 'tester')
    expect(replay.artifactId).toBe(artifact.artifactId)
    expect(await service.getArtifact(work.workId, artifact.artifactId)).toEqual(artifact)
    expect(await service.listArtifacts(work.workId, stepId, createdRun.run.runId)).toEqual([artifact])
    await expect(service.createArtifact({ ...request, title: 'Different payload' }, 'tester'))
      .rejects.toMatchObject({ code: 'WORK_ARTIFACT_IDEMPOTENCY_CONFLICT' })
  })

  it('appends a new immutable version without overwriting the prior locator, checksum or source provenance', async () => {
    const { service } = setup()
    const { work, stepId } = await setupReadyStep(service)
    const first = await service.createArtifact({
      workId: work.workId, expectedWorkRevision: work.revision,
      idempotencyKey: 'artifact-version-create-01', stepId,
      type: 'document', title: 'Design draft',
      locator: 'work://artifacts/design-v1.md', mediaType: 'text/markdown',
      checksum: 'b'.repeat(64),
    })
    const afterCreate = await service.get(work.workId)
    const next = await service.appendArtifactVersion({
      workId: work.workId, artifactId: first.artifactId,
      expectedWorkRevision: afterCreate!.revision, expectedArtifactRevision: first.revision,
      idempotencyKey: 'artifact-version-append-02',
      locator: 'work://artifacts/design-v2.md', mediaType: 'text/markdown',
      checksum: 'c'.repeat(64), metadata: { change: 'incorporated review feedback' },
    }, 'designer')
    expect(next).toMatchObject({ latestVersion: 2, status: 'generated', revision: 2 })
    expect(next.versions).toHaveLength(2)
    expect(next.versions[0]).toMatchObject({ version: 1, locator: 'work://artifacts/design-v1.md', checksum: 'b'.repeat(64) })
    expect(next.versions[1]).toMatchObject({ version: 2, locator: 'work://artifacts/design-v2.md', checksum: 'c'.repeat(64), idempotencyKey: 'artifact-version-append-02', createdBy: 'designer' })
    const replay = await service.appendArtifactVersion({
      workId: work.workId, artifactId: first.artifactId,
      expectedWorkRevision: afterCreate!.revision, expectedArtifactRevision: first.revision,
      idempotencyKey: 'artifact-version-append-02',
      locator: 'work://artifacts/design-v2.md', mediaType: 'text/markdown',
      checksum: 'c'.repeat(64), metadata: { change: 'incorporated review feedback' },
    }, 'designer')
    expect(replay.revision).toBe(2)
    await expect(service.appendArtifactVersion({
      workId: work.workId, artifactId: first.artifactId,
      expectedWorkRevision: (await service.get(work.workId))!.revision, expectedArtifactRevision: 2,
      idempotencyKey: 'artifact-version-append-02',
      locator: 'work://artifacts/different.md', mediaType: 'text/markdown',
      checksum: 'd'.repeat(64),
    })).rejects.toMatchObject({ code: 'WORK_ARTIFACT_VERSION_IDEMPOTENCY_CONFLICT' })
    await expect(service.appendArtifactVersion({
      workId: work.workId, artifactId: first.artifactId,
      expectedWorkRevision: (await service.get(work.workId))!.revision, expectedArtifactRevision: 2,
      idempotencyKey: 'artifact-version-append-03',
      locator: 'work://artifacts/design-v2.md', mediaType: 'text/markdown',
      checksum: 'd'.repeat(64),
    })).rejects.toMatchObject({ code: 'WORK_ARTIFACT_LOCATOR_REUSED' })
  })

  it('rejects unsafe locators, missing checksums and cross-Work Run associations', async () => {
    const { service } = setup()
    const { work, stepId } = await setupReadyStep(service)
    await expect(service.createArtifact({
      workId: work.workId, expectedWorkRevision: work.revision,
      idempotencyKey: 'artifact-unsafe-path-01', stepId,
      type: 'document', title: 'Unsafe path', locator: '../outside.md', checksum: 'e'.repeat(64),
    })).rejects.toThrow()
    await expect(service.createArtifact({
      workId: work.workId, expectedWorkRevision: work.revision,
      idempotencyKey: 'artifact-no-checksum-01', stepId,
      type: 'document', title: 'Missing checksum', locator: 'work://artifacts/no-checksum.md',
    })).rejects.toThrow()
    await expect(service.createArtifact({
      workId: work.workId, expectedWorkRevision: work.revision,
      idempotencyKey: 'artifact-wrong-step-01',
      stepId: '00000000-0000-4000-8000-000000000099',
      type: 'document', title: 'Wrong Step', locator: 'work://artifacts/wrong.md', checksum: 'f'.repeat(64),
    })).rejects.toMatchObject({ code: 'WORK_ARTIFACT_STEP_NOT_FOUND' })
  })

  it('does not mutate an accepted Artifact by appending a new version', async () => {
    const { records, service } = setup()
    const created = await service.create(input())
    const artifact = await service.createArtifact({
      workId: created.work.workId, expectedWorkRevision: created.work.revision,
      idempotencyKey: 'artifact-accepted-lock-01',
      type: 'link', title: 'Accepted specification', locator: 'https://example.com/accepted',
    })
    const stored = records.get(created.work.workId)!
    records.set(created.work.workId, {
      ...stored,
      artifacts: stored.artifacts.map(item => item.artifactId === artifact.artifactId
        ? { ...item, status: 'accepted' as const, versions: item.versions.map(version => ({ ...version, status: 'accepted' as const })) }
        : item),
    })
    const accepted = await service.getArtifact(created.work.workId, artifact.artifactId)
    await expect(service.appendArtifactVersion({
      workId: created.work.workId, artifactId: artifact.artifactId,
      expectedWorkRevision: stored.revision, expectedArtifactRevision: accepted!.revision,
      idempotencyKey: 'artifact-accepted-append-02',
      locator: 'https://example.com/accepted-v2',
    })).rejects.toMatchObject({ code: 'WORK_ARTIFACT_VERSION_LOCKED' })
  })

  it('keeps link Artifacts HTTPS-only and does not require a payload checksum', async () => {
    const { service } = setup()
    const { work } = await setupReadyStep(service)
    const link = await service.createArtifact({
      workId: work.workId, expectedWorkRevision: work.revision,
      idempotencyKey: 'artifact-link-create-01',
      type: 'link', title: 'External reference', locator: 'https://example.com/spec',
    })
    expect(link.versions[0].checksum).toBeUndefined()
    await expect(service.createArtifact({
      workId: work.workId, expectedWorkRevision: (await service.get(work.workId))!.revision,
      idempotencyKey: 'artifact-link-http-01',
      type: 'link', title: 'Insecure link', locator: 'http://example.com/spec',
    })).rejects.toThrow()
  })
})

describe('Work Artifact review Decisions and Project Asset promotion', () => {
  async function createSubmittedArtifact() {
    const { service } = setup()
    const created = await service.create(input())
    const linked = await service.linkProject({
      workId: created.work.workId, projectId: 'project-alpha',
      relationType: 'context', isPrimary: false, expectedWorkRevision: created.work.revision,
    })
    const artifact = await service.createArtifact({
      workId: created.work.workId, expectedWorkRevision: linked.revision,
      idempotencyKey: 'artifact-review-create-01',
      type: 'document', title: 'Approved requirement brief',
      locator: 'work://artifacts/requirement-brief-v1.md', checksum: 'a'.repeat(64),
    })
    const decision = await service.submitArtifact({
      workId: created.work.workId, artifactId: artifact.artifactId,
      expectedWorkRevision: (await service.get(created.work.workId))!.revision,
      expectedArtifactRevision: artifact.revision, artifactVersion: 1,
      idempotencyKey: 'artifact-review-submit-01', rationale: 'Ready for human review',
    }, 'author')
    return { service, workId: created.work.workId, artifact, decision }
  }

  it('submits one exact Artifact version and resolves it with an immutable human Decision', async () => {
    const { service, workId, artifact, decision } = await createSubmittedArtifact()
    expect(decision).toMatchObject({
      decisionType: 'artifact_review', status: 'pending',
      artifactId: artifact.artifactId, artifactVersion: 1, requestedBy: 'author',
    })
    const submitted = await service.getArtifact(workId, artifact.artifactId)
    expect(submitted).toMatchObject({ status: 'submitted', revision: 2, versions: [{ status: 'submitted' }] })
    const pendingGate = await service.getCompletionGate(workId)
    expect(pendingGate.blockers.map(item => item.code)).toContain('WORK_COMPLETION_ARTIFACT_DECISION_PENDING')
    const current = await service.get(workId)
    await expect(service.submitArtifact({
      workId, artifactId: artifact.artifactId,
      expectedWorkRevision: current!.revision, expectedArtifactRevision: submitted!.revision,
      artifactVersion: 1, idempotencyKey: 'artifact-review-submit-duplicate-02',
      rationale: 'Do not create a second pending review',
    }, 'author')).rejects.toMatchObject({ code: 'WORK_ARTIFACT_REVIEW_ALREADY_PENDING' })
    const started = await service.startArtifactReview({
      workId, decisionId: decision.decisionId,
      expectedWorkRevision: current!.revision, expectedArtifactRevision: submitted!.revision,
      idempotencyKey: 'artifact-review-start-01',
    })
    expect(started.reviewStartedAt).toBeTruthy()
    const reviewing = await service.getArtifact(workId, artifact.artifactId)
    expect(reviewing).toMatchObject({ status: 'under_review', revision: 3, versions: [{ status: 'under_review' }] })
    const afterStart = await service.get(workId)
    const approved = await service.decideArtifact({
      workId, decisionId: decision.decisionId,
      expectedWorkRevision: afterStart!.revision, expectedArtifactRevision: reviewing!.revision,
      decision: 'approved', reason: 'Evidence and content reviewed',
      idempotencyKey: 'artifact-review-resolve-01',
    }, 'reviewer')
    expect(approved).toMatchObject({
      status: 'approved', decidedBy: 'reviewer', resolvedArtifactRevision: 4,
      resolutionReason: 'Evidence and content reviewed',
    })
    expect(await service.getArtifact(workId, artifact.artifactId)).toMatchObject({
      status: 'accepted', revision: 4, versions: [{ status: 'accepted' }],
    })
    const replay = await service.decideArtifact({
      workId, decisionId: decision.decisionId,
      expectedWorkRevision: afterStart!.revision, expectedArtifactRevision: reviewing!.revision,
      decision: 'approved', reason: 'Evidence and content reviewed',
      idempotencyKey: 'artifact-review-resolve-01',
    }, 'reviewer')
    expect(replay.decisionId).toBe(approved.decisionId)
  })

  it('keeps a submitted Artifact immutable while its review Decision is pending', async () => {
    const { service, workId, artifact, decision } = await createSubmittedArtifact()
    const submitted = await service.getArtifact(workId, artifact.artifactId)
    await expect(service.appendArtifactVersion({
      workId, artifactId: artifact.artifactId,
      expectedWorkRevision: (await service.get(workId))!.revision,
      expectedArtifactRevision: submitted!.revision,
      idempotencyKey: 'artifact-review-new-version-02',
      locator: 'work://artifacts/requirement-brief-v2.md', checksum: 'b'.repeat(64),
    })).rejects.toMatchObject({ code: 'WORK_ARTIFACT_VERSION_LOCKED' })
    const current = await service.get(workId)
    await expect(service.decideArtifact({
      workId, decisionId: decision.decisionId,
      expectedWorkRevision: current!.revision, expectedArtifactRevision: submitted!.revision,
      decision: 'approved', reason: 'Cannot resolve before review starts',
      idempotencyKey: 'artifact-review-before-start-01',
    }, 'reviewer')).rejects.toMatchObject({ code: 'WORK_ARTIFACT_DECISION_NOT_PENDING' })
  })


  it('rejects an Artifact version and allows resubmission only through a new immutable version', async () => {
    const { service, workId, artifact, decision } = await createSubmittedArtifact()
    let current = await service.get(workId)
    const submitted = await service.getArtifact(workId, artifact.artifactId)
    await service.startArtifactReview({
      workId, decisionId: decision.decisionId,
      expectedWorkRevision: current!.revision, expectedArtifactRevision: submitted!.revision,
      idempotencyKey: 'artifact-reject-start-01',
    })
    current = await service.get(workId)
    const reviewing = await service.getArtifact(workId, artifact.artifactId)
    await service.decideArtifact({
      workId, decisionId: decision.decisionId,
      expectedWorkRevision: current!.revision, expectedArtifactRevision: reviewing!.revision,
      decision: 'rejected', reason: 'Acceptance criteria need clarification',
      idempotencyKey: 'artifact-reject-decision-01',
    }, 'reviewer')
    current = await service.get(workId)
    const rejected = await service.getArtifact(workId, artifact.artifactId)
    expect(rejected).toMatchObject({ status: 'rejected', versions: [{ status: 'rejected' }] })
    const revised = await service.appendArtifactVersion({
      workId, artifactId: artifact.artifactId,
      expectedWorkRevision: current!.revision, expectedArtifactRevision: rejected!.revision,
      idempotencyKey: 'artifact-reject-new-version-02',
      locator: 'work://artifacts/requirement-brief-v2.md', checksum: 'b'.repeat(64),
    })
    expect(revised).toMatchObject({
      status: 'generated', latestVersion: 2, revision: 5,
      versions: [{ status: 'rejected' }, { status: 'generated' }],
    })
  })

  it('records a version-bound promotion Decision and a retryable external promotion outcome', async () => {
    const { service, workId, artifact, decision } = await createSubmittedArtifact()
    let current = await service.get(workId)
    const submitted = await service.getArtifact(workId, artifact.artifactId)
    await service.startArtifactReview({
      workId, decisionId: decision.decisionId,
      expectedWorkRevision: current!.revision, expectedArtifactRevision: submitted!.revision,
      idempotencyKey: 'artifact-review-promote-start-01',
    })
    current = await service.get(workId)
    const reviewing = await service.getArtifact(workId, artifact.artifactId)
    await service.decideArtifact({
      workId, decisionId: decision.decisionId,
      expectedWorkRevision: current!.revision, expectedArtifactRevision: reviewing!.revision,
      decision: 'approved', reason: 'Accepted for promotion',
      idempotencyKey: 'artifact-review-promote-approve-01',
    }, 'reviewer')
    current = await service.get(workId)
    const accepted = await service.getArtifact(workId, artifact.artifactId)
    const request = {
      workId, artifactId: artifact.artifactId,
      expectedWorkRevision: current!.revision, expectedArtifactRevision: accepted!.revision,
      artifactVersion: 1, projectId: 'project-alpha', targetType: 'requirement' as const,
      idempotencyKey: 'artifact-promotion-requirement-01', requestHash: 'c'.repeat(64),
      rationale: 'Promote the accepted requirement brief',
    }
    await expect(service.prepareArtifactPromotion(request, 'reviewer')).resolves.toMatchObject({
      status: 'pending', targetType: 'requirement', projectId: 'project-alpha', revision: 1,
    })
    expect((await service.getCompletionGate(workId)).blockers.map(item => item.code)).toContain('WORK_COMPLETION_ARTIFACT_PROMOTION_INCOMPLETE')
    current = await service.get(workId)
    const pending = current!.artifactPromotions[0]
    const failed = await service.completeArtifactPromotion({
      workId, promotionId: pending.promotionId,
      expectedWorkRevision: current!.revision, expectedPromotionRevision: pending.revision,
      status: 'failed', errorCode: 'TEMPORARY_FAILURE', errorMessage: 'Project service unavailable',
    })
    expect(failed).toMatchObject({ status: 'failed', revision: 2, errorCode: 'TEMPORARY_FAILURE' })
    current = await service.get(workId)
    const succeeded = await service.completeArtifactPromotion({
      workId, promotionId: failed.promotionId,
      expectedWorkRevision: current!.revision, expectedPromotionRevision: failed.revision,
      status: 'succeeded', targetAssetId: 'REQ-2026-001', targetRevision: 1, targetVersionId: 'REQ-VER-001',
    })
    expect(succeeded).toMatchObject({
      status: 'succeeded', targetAssetId: 'REQ-2026-001',
      targetRevision: 1, targetVersionId: 'REQ-VER-001', revision: 3,
    })
    current = await service.get(workId)
    const unlinked = await service.unlinkProject({ workId, projectId: 'project-alpha', expectedWorkRevision: current!.revision })
    expect(unlinked.projectLinks).toEqual([])
    expect(unlinked.artifactDecisions.some(item => item.decisionType === 'asset_promotion')).toBe(true)
    expect(unlinked.artifactPromotions).toHaveLength(1)
    await expect(service.prepareArtifactPromotion({
      ...request, expectedWorkRevision: current!.revision, expectedArtifactRevision: accepted!.revision,
    }, 'reviewer')).resolves.toMatchObject({ status: 'succeeded', promotionId: pending.promotionId })
    await expect(service.prepareArtifactPromotion({
      ...request, idempotencyKey: 'artifact-promotion-duplicate-02', requestHash: 'c'.repeat(64),
      expectedWorkRevision: current!.revision, expectedArtifactRevision: accepted!.revision,
    }, 'reviewer')).resolves.toMatchObject({ status: 'succeeded', promotionId: pending.promotionId })
  })

  it('marks the prior accepted Artifact superseded only after its successor is promoted', async () => {
    const { service, workId, artifact, decision } = await createSubmittedArtifact()
    let current = await service.get(workId)
    const submitted = await service.getArtifact(workId, artifact.artifactId)
    await service.startArtifactReview({
      workId, decisionId: decision.decisionId,
      expectedWorkRevision: current!.revision, expectedArtifactRevision: submitted!.revision,
      idempotencyKey: 'artifact-supersede-first-start-01',
    })
    current = await service.get(workId)
    const reviewing = await service.getArtifact(workId, artifact.artifactId)
    await service.decideArtifact({
      workId, decisionId: decision.decisionId,
      expectedWorkRevision: current!.revision, expectedArtifactRevision: reviewing!.revision,
      decision: 'approved', reason: 'Accept first version',
      idempotencyKey: 'artifact-supersede-first-approve-01',
    }, 'reviewer')
    current = await service.get(workId)
    const successor = await service.createArtifact({
      workId, expectedWorkRevision: current!.revision,
      idempotencyKey: 'artifact-supersede-successor-01',
      type: 'document', title: 'Requirement brief revised',
      supersedesArtifactId: artifact.artifactId,
      locator: 'work://artifacts/requirement-brief-v2.md', checksum: 'f'.repeat(64),
    })
    current = await service.get(workId)
    const successorDecision = await service.submitArtifact({
      workId, artifactId: successor.artifactId,
      expectedWorkRevision: current!.revision, expectedArtifactRevision: successor.revision,
      artifactVersion: 1, idempotencyKey: 'artifact-supersede-submit-02',
      rationale: 'Submit successor for review',
    }, 'author')
    current = await service.get(workId)
    const successorSubmitted = await service.getArtifact(workId, successor.artifactId)
    await service.startArtifactReview({
      workId, decisionId: successorDecision.decisionId,
      expectedWorkRevision: current!.revision, expectedArtifactRevision: successorSubmitted!.revision,
      idempotencyKey: 'artifact-supersede-start-02',
    })
    current = await service.get(workId)
    const successorReviewing = await service.getArtifact(workId, successor.artifactId)
    await service.decideArtifact({
      workId, decisionId: successorDecision.decisionId,
      expectedWorkRevision: current!.revision, expectedArtifactRevision: successorReviewing!.revision,
      decision: 'approved', reason: 'Accept successor',
      idempotencyKey: 'artifact-supersede-approve-02',
    }, 'reviewer')
    current = await service.get(workId)
    const acceptedSuccessor = await service.getArtifact(workId, successor.artifactId)
    const promotion = await service.prepareArtifactPromotion({
      workId, artifactId: successor.artifactId,
      expectedWorkRevision: current!.revision, expectedArtifactRevision: acceptedSuccessor!.revision,
      artifactVersion: 1, projectId: 'project-alpha', targetType: 'requirement',
      idempotencyKey: 'artifact-supersede-promote-02', requestHash: '1'.repeat(64),
      rationale: 'Promote the accepted successor',
    }, 'reviewer')
    current = await service.get(workId)
    await service.completeArtifactPromotion({
      workId, promotionId: promotion.promotionId,
      expectedWorkRevision: current!.revision, expectedPromotionRevision: promotion.revision,
      status: 'succeeded', targetAssetId: 'REQ-2026-002', targetRevision: 1, targetVersionId: 'REQ-VER-002',
    })
    expect(await service.getArtifact(workId, artifact.artifactId)).toMatchObject({ status: 'superseded' })
    expect(await service.getArtifact(workId, successor.artifactId)).toMatchObject({ status: 'accepted' })
  })

  it('archives and restores a Work without changing its status or state history', async () => {
    const { service } = setup()
    const created = await service.create(input())
    const archived = await service.archive({ workId: created.work.workId, expectedRevision: created.work.revision, reason: '清理实验记录' }, 'user-a')
    expect(archived).toMatchObject({ status: 'draft', archivedBy: 'user-a', archiveReason: '清理实验记录', revision: created.work.revision + 1 })
    expect(archived.archivedAt).toBeTruthy()
    expect(archived.statusHistory).toHaveLength(1)
    expect(await service.list({})).toEqual([])
    expect((await service.list({ includeArchived: true })).map(work => work.workId)).toEqual([created.work.workId])

    const restored = await service.restore({ workId: created.work.workId, expectedRevision: archived.revision })
    expect(restored.archivedAt).toBeUndefined()
    expect(restored.archivedBy).toBeUndefined()
    expect(restored.archiveReason).toBeUndefined()
    expect(restored.status).toBe('draft')
    expect(restored.revision).toBe(archived.revision + 1)
  })

  it('refuses to archive an in-progress Work and any write to an archived Work', async () => {
    const { service } = setup()
    const created = await service.create(input())
    let work = await service.transition({ workId: created.work.workId, expectedRevision: created.work.revision, to: 'ready', reason: 'Ready' }, 'user')
    work = await service.transition({ workId: work.workId, expectedRevision: work.revision, to: 'in_progress', reason: 'Start' }, 'user')
    await expect(service.archive({ workId: work.workId, expectedRevision: work.revision })).rejects.toMatchObject({ code: 'WORK_ARCHIVE_BLOCKED' })

    const second = await service.create(input({ idempotencyKey: 'create-work-archive-write-02' }))
    const archived = await service.archive({ workId: second.work.workId, expectedRevision: second.work.revision })
    await expect(service.update({ workId: archived.workId, expectedRevision: archived.revision, title: 'Changed' })).rejects.toMatchObject({ code: 'WORK_ARCHIVED' })
    await expect(service.transition({ workId: archived.workId, expectedRevision: archived.revision, to: 'ready', reason: 'Ready' }, 'user')).rejects.toMatchObject({ code: 'WORK_ARCHIVED' })
    await expect(service.createPlan({ workId: archived.workId, expectedWorkRevision: archived.revision, goalSnapshot: 'Plan', acceptanceCriteria: ['Done'] })).rejects.toMatchObject({ code: 'WORK_ARCHIVED' })
  })

  it('permanently deletes only a Work without execution evidence', async () => {
    const { service } = setup()
    const created = await service.create(input())
    await expect(service.delete({ workId: created.work.workId, expectedRevision: created.work.revision + 1 })).rejects.toMatchObject({ code: 'WORK_REVISION_CONFLICT' })
    const result = await service.delete({ workId: created.work.workId, expectedRevision: created.work.revision, reason: '清空实验' })
    expect(result).toEqual({ workId: created.work.workId, deleted: true })
    expect(await service.get(created.work.workId)).toBeNull()
    expect(await service.delete({ workId: created.work.workId, expectedRevision: 1 })).toEqual({ workId: created.work.workId, deleted: false })

    const withPlan = await service.create(input({ idempotencyKey: 'create-work-delete-plan-02' }))
    const planned = await service.createPlan({ workId: withPlan.work.workId, expectedWorkRevision: withPlan.work.revision, goalSnapshot: 'Plan', acceptanceCriteria: ['Done'] })
    await expect(service.delete({ workId: planned.workId, expectedRevision: planned.revision })).rejects.toMatchObject({ code: 'WORK_DELETE_BLOCKED' })
  })

  it('authorizes creation with the trusted actor instead of the request body', async () => {
    const actors: string[] = []
    const { service } = setup([], async request => { actors.push(request.actorId); return request.actorId === 'user' })
    const origin = { kind: 'manual', sourceType: 'project', sourceId: 'project-alpha' } as const

    // Agent 会话即便在请求体里声明 createdBy: 'user'，也不能通过项目关联授权。
    await expect(service.create(input({ idempotencyKey: 'create-trusted-agent', origin, createdBy: 'user' }), 'agent-session-9'))
      .rejects.toMatchObject({ code: 'WORK_PROJECT_ACCESS_DENIED' })

    const created = await service.create(input({ idempotencyKey: 'create-trusted-human', origin, createdBy: 'forged-user' }), 'user')
    expect(created.work.createdBy).toBe('user')
    expect(created.work.projectLinks[0]?.linkedBy).toBe('user')
    expect(created.work.statusHistory[0]?.changedBy).toBe('user')
    expect(actors).toContain('agent-session-9')
  })

  it('evaluates the UI baseline gate against the newest impact artifact', async () => {
    const { service } = setup()
    const created = await service.create(input({ idempotencyKey: 'ui-impact-latest-work' }))
    const workId = created.work.workId

    async function addImpact(idempotencyKey: string, level: 'minor' | 'major' | 'new'): Promise<void> {
      const current = await service.get(workId)
      await service.createArtifact({
        workId, expectedWorkRevision: current!.revision, idempotencyKey,
        type: 'document', title: `UI impact ${level}`, locator: `impact/${idempotencyKey}.md`, checksum: 'a'.repeat(64),
        metadata: { uiKind: 'impact', level },
      })
    }

    // 旧 minor + 新 major：最新记录是 major，必须要求设计基线。
    await addImpact('ui-impact-old-minor', 'minor')
    await addImpact('ui-impact-new-major', 'major')
    expect((await service.getCompletionGate(workId)).blockers.map(item => item.code)).toContain('ui-baseline-required')

    // 旧 major + 新 minor：最新记录是 minor，不得再因旧 major 阻塞。
    const second = await service.create(input({ idempotencyKey: 'ui-impact-latest-work-02' }))
    const secondId = second.work.workId
    const first = await service.get(secondId)
    await service.createArtifact({
      workId: secondId, expectedWorkRevision: first!.revision, idempotencyKey: 'ui-impact-old-major',
      type: 'document', title: 'UI impact major', locator: 'impact/old-major.md', checksum: 'b'.repeat(64),
      metadata: { uiKind: 'impact', level: 'major' },
    })
    const middle = await service.get(secondId)
    await service.createArtifact({
      workId: secondId, expectedWorkRevision: middle!.revision, idempotencyKey: 'ui-impact-new-minor',
      type: 'document', title: 'UI impact minor', locator: 'impact/new-minor.md', checksum: 'c'.repeat(64),
      metadata: { uiKind: 'impact', level: 'minor' },
    })
    expect((await service.getCompletionGate(secondId)).blockers.map(item => item.code)).not.toContain('ui-baseline-required')
  })

})
