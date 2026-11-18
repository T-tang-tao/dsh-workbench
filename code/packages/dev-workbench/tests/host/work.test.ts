import { describe, expect, it } from 'vitest'
import { TestWorkbench } from '../../src/host/index.ts'
import { WorkService } from '../../src/work/service.ts'
import type { WorkRepositoryPort } from '../../src/work/repository.ts'
import type { PlanRepositoryPort } from '../../src/work/plan-repository.ts'
import type { PlanAggregate } from '../../src/work/model.ts'
import type { WorkRecord } from '../../src/work/model.ts'

function setupHost() {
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
  const plans = new Map<string, PlanAggregate>()
  const planRepository: PlanRepositoryPort = {
    get: id => plans.get(id),
    all: () => [...plans.values()],
    put: async aggregate => { plans.set(aggregate.plan.planId, structuredClone(aggregate)) },
    update: async (id, updater) => {
      const current = plans.get(id)
      if (!current) throw new Error('missing plan')
      const next = updater(structuredClone(current))
      plans.set(id, structuredClone(next))
      return next
    },
  }
  const service = new WorkService(repository, undefined, async () => true, undefined, planRepository)
  return Object.assign(Object.create(TestWorkbench.prototype), {
    initialization: Promise.resolve(),
    workService: service,
  }) as TestWorkbench
}

describe('TestWorkbench Work Remote methods', () => {
  it('exposes create/get/list/update through the Host service boundary', async () => {
    const host = setupHost()
    const created = await host.createWork({
      idempotencyKey: 'remote-work-0001',
      title: 'Remote Work',
      goal: 'Create through the Host Remote API',
    })
    expect(created.work.status).toBe('draft')
    expect((await host.getWork(created.work.workId))?.workId).toBe(created.work.workId)
    expect((await host.listWorks({ limit: 10 })).map(work => work.workId)).toEqual([created.work.workId])
    const updated = await host.updateWork({
      workId: created.work.workId,
      expectedRevision: 1,
      title: 'Remote Work updated',
    })
    expect(updated.revision).toBe(2)
    const transitioned = await host.transitionWork({
      workId: created.work.workId,
      expectedRevision: 2,
      to: 'ready',
      reason: '目标已确认',
    })
    expect(transitioned.status).toBe('ready')
    expect(transitioned.revision).toBe(3)
    expect(transitioned.statusHistory[transitioned.statusHistory.length - 1]).toMatchObject({ from: 'draft', to: 'ready', reason: '目标已确认' })
    const linked = await host.linkWorkProject({ workId: created.work.workId, projectId: 'project-alpha', relationType: 'primary', isPrimary: true, expectedWorkRevision: 3 })
    expect(linked.projectLinks).toHaveLength(1)
    expect((await host.listProjectWorks({ projectId: 'project-alpha' })).map(work => work.workId)).toContain(created.work.workId)
    expect(await host.listWorkTicketLinks(created.work.workId)).toEqual([])
    expect(await host.listWorkLegacyPlans(created.work.workId)).toEqual([])
    const plan = await host.createWorkPlan({
      workId: created.work.workId, expectedWorkRevision: 4, goalSnapshot: 'Remote Plan',
      acceptanceCriteria: ['Remote acceptance'],
    })
    expect((await host.listWorkPlans(created.work.workId)).map(item => item.plan.planId)).toEqual([plan.plan.planId])
    const editedPlan = await host.updateWorkPlan({ planId: plan.plan.planId, expectedRevision: 1, goalSnapshot: 'Remote Plan edited', reason: 'Clarify remotely' })
    expect(editedPlan.plan.goalSnapshot).toBe('Remote Plan edited')
    const withStep = await host.createPlanStep({
      planId: plan.plan.planId, expectedPlanRevision: 2, title: 'Remote Step',
      objective: 'Remote objective', order: 1, acceptanceCriteria: ['Remote step acceptance'],
      authorizationProfile: 'workspace-write', reason: 'Add through Remote',
    })
    expect(withStep.steps).toHaveLength(1)
    const editedStep = await host.updatePlanStep({ stepId: withStep.steps[0].stepId, expectedPlanRevision: 3, expectedRevision: 1, title: 'Remote Step edited', reason: 'Clarify remotely' })
    expect(editedStep.steps[0].title).toBe('Remote Step edited')
    const readyStep = await host.transitionPlanStep({
      stepId: withStep.steps[0].stepId, expectedPlanRevision: 4, expectedRevision: 2,
      to: 'ready', reason: 'Dependencies are clear',
    })
    expect(readyStep.steps[0].status).toBe('ready')
    expect(readyStep.steps[0].statusHistory.at(-1)).toMatchObject({ from: 'pending', to: 'ready', reason: 'Dependencies are clear', revision: 3 })
    const unlinked = await host.unlinkWorkProject({ workId: created.work.workId, projectId: 'project-alpha', expectedWorkRevision: 4 })
    expect(unlinked.projectLinks).toEqual([])
  })
})
