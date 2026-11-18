import { describe, expect, it } from 'vitest'
import { TestWorkbench } from '../../src/host/index.ts'
import { WorkService } from '../../src/work/service.ts'
import type { WorkRepositoryPort } from '../../src/work/repository.ts'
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
  const service = new WorkService(repository, undefined, async () => true)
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
    const unlinked = await host.unlinkWorkProject({ workId: created.work.workId, projectId: 'project-alpha', expectedWorkRevision: 4 })
    expect(unlinked.projectLinks).toEqual([])
    const planWork = await host.createWorkPlan({
      workId: created.work.workId,
      expectedWorkRevision: unlinked.revision,
      goalSnapshot: 'Plan created through Host',
      acceptanceCriteria: ['Host API persists the plan'],
    })
    expect(planWork.plans).toHaveLength(1)
    const stepWork = await host.createWorkStep({
      workId: planWork.workId,
      planId: planWork.plans[0].planId,
      expectedWorkRevision: planWork.revision,
      expectedPlanRevision: planWork.plans[0].revision,
      title: 'Host step',
      objective: 'Persist a step through Host',
      order: 1,
      acceptanceCriteria: ['Step exists'],
      authorizationProfile: 'standard',
    })
    expect(stepWork.steps).toHaveLength(1)
    expect(stepWork.steps[0].title).toBe('Host step')

    let runWork = await host.transitionWorkPlan({
      workId: stepWork.workId, planId: stepWork.plans[0].planId,
      expectedWorkRevision: stepWork.revision, expectedRevision: stepWork.plans[0].revision,
      to: 'proposed', reason: 'Submit Plan',
    })
    runWork = await host.transitionWorkPlan({
      workId: runWork.workId, planId: runWork.plans[0].planId,
      expectedWorkRevision: runWork.revision, expectedRevision: runWork.plans[0].revision,
      to: 'accepted', reason: 'Accept Plan',
    })
    runWork = await host.transitionWorkPlan({
      workId: runWork.workId, planId: runWork.plans[0].planId,
      expectedWorkRevision: runWork.revision, expectedRevision: runWork.plans[0].revision,
      to: 'active', reason: 'Activate Plan',
    })
    runWork = await host.transitionWorkStep({
      workId: runWork.workId, planId: runWork.plans[0].planId, stepId: runWork.steps[0].stepId,
      expectedWorkRevision: runWork.revision, expectedPlanRevision: runWork.plans[0].revision,
      expectedRevision: runWork.steps[0].revision, to: 'ready', reason: 'Ready for execution',
    })
    const agentRun = await host.createWorkRun({
      workId: runWork.workId, expectedWorkRevision: runWork.revision,
      idempotencyKey: 'host-run-0001', stepId: runWork.steps[0].stepId,
      executorType: 'agent', ticketId: 'ticket-host', assignmentId: 'assignment-host',
      sessionId: 'session-host',
    })
    expect(agentRun.run).toMatchObject({ ticketId: 'ticket-host', assignmentId: 'assignment-host', sessionId: 'session-host' })
    expect(await host.listWorkRuns(runWork.workId, runWork.steps[0].stepId)).toHaveLength(1)
    expect(await host.getWorkRun(runWork.workId, agentRun.run.runId)).toMatchObject({ runId: agentRun.run.runId })

    expect(await host.listWorkPlans(stepWork.workId)).toMatchObject([{ planId: planWork.plans[0].planId, version: 1 }])
    expect(await host.listWorkSteps(stepWork.workId, planWork.plans[0].planId)).toMatchObject([{ stepId: stepWork.steps[0].stepId, title: 'Host step' }])
    const latestWork = await host.getWork(stepWork.workId)
    const taskRun = await host.createWorkRun({
      workId: stepWork.workId,
      expectedWorkRevision: latestWork!.revision,
      idempotencyKey: 'host-run-create-001',
      executorType: 'workbench_task',
      taskId: 'task-host-1',
    })
    expect(taskRun.run).toMatchObject({ status: 'queued', taskId: 'task-host-1' })
    expect(await host.listWorkRuns(stepWork.workId)).toHaveLength(2)
  })
})
