import { describe, expect, it } from 'vitest'
import { workspaceIdentity } from '../../src/host/project-operations.ts'
import { TestWorkbench } from '../../src/host/index.ts'
import { scenarioRegistry } from '../../src/scenarios/builtins.js'
import { scenarioWorkPayload } from '../../src/scenarios/work-launch.js'
import { scenarioHandoffEntry, scenarioHandoffTargets, type ScenarioSourceAssetType } from '../../src/scenarios/asset-handoff.js'
import { buildWorkControlPrompt } from '../../src/superagent/host/prompts.ts'
import type { WorkControlContext } from '../../src/shared/ports.ts'
import { WorkService } from '../../src/work/service.ts'
import type { WorkRepositoryPort } from '../../src/work/repository.ts'
import type { WorkRecord } from '../../src/work/model.ts'
import type { RequirementVersionCreateDraftRequest, RequirementVersionCreateDraftResult, WorkspaceView } from '../../src/shared/api.ts'
import { internalRegistry } from '../../src/shared/registry.ts'
import type { LegacyTicketSnapshot, LegacySuperagentExecutionSnapshot, SuperagentExecutionPort } from '../../src/shared/ports.ts'
import { withCallerSession } from '../../src/host/call-session.ts'

type AccessRequest = { actorId: string; projectId: string; action: 'read' | 'link' | 'unlink' }

function setupHost(legacyTickets: LegacyTicketSnapshot[] = [], projectAccess: (request: AccessRequest) => Promise<boolean> = async () => true) {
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
  const service = new WorkService(repository, undefined, async () => true, async () => legacyTickets, projectAccess)
  return Object.assign(Object.create(TestWorkbench.prototype), {
    initialization: Promise.resolve(),
    workService: service,
    projectContext: async ({ projectId }: { projectId: string }) => ({
      projectId, access: { decision: 'allowed', scope: 'workspace_registered_project' },
      assembledAt: '2026-11-18T10:00:00.000Z',
      project: { project: { id: projectId, name: 'Host Test Project' }, cases: [], revision: 'project-rev-1' },
      documentIndex: { projectId, roots: [], documents: [], errors: [], warnings: [] },
      documents: [],
    }),
  }) as TestWorkbench
}


async function createAcceptedArtifact(host: TestWorkbench, type: 'analysis' | 'test_report') {
  const created = await host.createWork({
    idempotencyKey: 'host-promotion-' + type + '-work-01',
    title: 'Artifact promotion ' + type,
    goal: 'Promote an accepted ' + type + ' Artifact',
  })
  const linked = await host.linkWorkProject({
    workId: created.work.workId, projectId: 'project-alpha',
    relationType: 'context', isPrimary: false, expectedWorkRevision: created.work.revision,
  })
  const artifact = await host.createWorkArtifact({
    workId: created.work.workId, expectedWorkRevision: linked.revision,
    idempotencyKey: 'host-promotion-' + type + '-artifact-01',
    type, title: 'Accepted ' + type,
    locator: 'work://artifacts/' + type + '-v1.json', checksum: 'f'.repeat(64),
  })
  let work = await host.getWork(created.work.workId)
  const submitted = await host.submitWorkArtifact({
    workId: created.work.workId, artifactId: artifact.artifactId,
    expectedWorkRevision: work!.revision, expectedArtifactRevision: artifact.revision,
    artifactVersion: 1, idempotencyKey: 'host-promotion-' + type + '-submit-01',
    rationale: 'Ready for human review',
  })
  work = await host.getWork(created.work.workId)
  const currentArtifact = await host.getWorkArtifact(created.work.workId, artifact.artifactId)
  await host.startWorkArtifactReview({
    workId: created.work.workId, decisionId: submitted.decisionId,
    expectedWorkRevision: work!.revision, expectedArtifactRevision: currentArtifact!.revision,
    idempotencyKey: 'host-promotion-' + type + '-review-01',
  })
  work = await host.getWork(created.work.workId)
  const reviewing = await host.getWorkArtifact(created.work.workId, artifact.artifactId)
  await host.decideWorkArtifact({
    workId: created.work.workId, decisionId: submitted.decisionId,
    expectedWorkRevision: work!.revision, expectedArtifactRevision: reviewing!.revision,
    decision: 'approved', reason: 'Approved for promotion',
    idempotencyKey: 'host-promotion-' + type + '-approve-01',
  })
  work = await host.getWork(created.work.workId)
  const accepted = await host.getWorkArtifact(created.work.workId, artifact.artifactId)
  return { workId: created.work.workId, artifactId: artifact.artifactId, work: work!, artifact: accepted! }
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
    expect(linked.projectLinkHistory).toHaveLength(1)
    expect(linked.projectLinkHistory[0]).toMatchObject({ action: 'linked', projectId: 'project-alpha', actorId: 'user', revision: 4 })
    expect((await host.listProjectWorks({ projectId: 'project-alpha' })).map(work => work.workId)).toContain(created.work.workId)
    expect(await host.listWorkTicketLinks(created.work.workId)).toEqual([])
    expect(await host.listWorkLegacyPlans(created.work.workId)).toEqual([])
    const unlinked = await host.unlinkWorkProject({ workId: created.work.workId, projectId: 'project-alpha', expectedWorkRevision: 4 })
    expect(unlinked.projectLinks).toEqual([])
    expect(unlinked.projectLinkHistory).toHaveLength(2)
    expect(unlinked.projectLinkHistory[1]).toMatchObject({ action: 'unlinked', projectId: 'project-alpha', actorId: 'user', revision: 5 })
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
  it('propagates the caller identity through the Host Project-link boundary', async () => {
    const host = setupHost([], async request => request.actorId === 'user' && request.action === 'link')
    const created = await host.createWork({
      idempotencyKey: 'remote-work-caller-identity-0001', title: 'Caller identity Work', goal: 'Check Host passes the caller to Project ACL',
    })
    await expect(withCallerSession('agent-1', () => host.linkWorkProject({
      workId: created.work.workId, projectId: 'project-alpha', relationType: 'context', isPrimary: false, expectedWorkRevision: created.work.revision,
    }))).rejects.toThrow('Project access denied')
    await expect(host.linkWorkProject({
      workId: created.work.workId, projectId: 'project-alpha', relationType: 'context', isPrimary: false, expectedWorkRevision: created.work.revision,
    })).resolves.toMatchObject({ projectLinks: [{ projectId: 'project-alpha' }] })
  })

  it('starts a linked SuperAgent Ticket and syncs Assignment, Session and evidence references', async () => {
    const legacyTicket: LegacyTicketSnapshot = {
      ticketId: 'ticket-agent-1', projectId: 'project-agent', title: 'Agent execution',
      status: 'READY', stage: 'development', revision: 1,
      createdAt: '2026-11-18T10:00:00.000Z', updatedAt: '2026-11-18T10:00:00.000Z',
      links: [],
    }
    const host = setupHost([legacyTicket])
    const created = await host.createWork({
      idempotencyKey: 'agent-work-create-001', title: 'Agent Work', goal: 'Run linked SuperAgent Ticket',
      origin: { kind: 'manual', entry: 'global', sourceType: 'ticket', sourceId: legacyTicket.ticketId },
    })
    const linked = await host.linkWorkProject({
      workId: created.work.workId, projectId: legacyTicket.projectId,
      relationType: 'primary', isPrimary: true, expectedWorkRevision: created.work.revision,
    })
    let work = await host.createWorkPlan({
      workId: linked.workId, expectedWorkRevision: linked.revision,
      goalSnapshot: 'Execute the linked Agent task', acceptanceCriteria: ['Run is linked to Assignment evidence'],
    })
    const planId = work.plans[0].planId
    work = await host.createWorkStep({
      workId: work.workId, planId, expectedWorkRevision: work.revision,
      expectedPlanRevision: work.plans[0].revision, title: 'Agent step',
      objective: 'Execute through SuperAgent', order: 1,
      acceptanceCriteria: ['Assignment and Session are linked'], authorizationProfile: 'standard',
    })
    work = await host.transitionWorkPlan({
      workId: work.workId, planId, expectedWorkRevision: work.revision,
      expectedRevision: work.plans[0].revision, to: 'proposed', reason: 'Submit',
    })
    work = await host.transitionWorkPlan({
      workId: work.workId, planId, expectedWorkRevision: work.revision,
      expectedRevision: work.plans[0].revision, to: 'accepted', reason: 'Accept',
    })
    work = await host.transitionWorkPlan({
      workId: work.workId, planId, expectedWorkRevision: work.revision,
      expectedRevision: work.plans[0].revision, to: 'active', reason: 'Activate',
    })
    const step = work.steps[0]
    work = await host.transitionWorkStep({
      workId: work.workId, planId, stepId: step.stepId,
      expectedWorkRevision: work.revision, expectedPlanRevision: work.plans[0].revision,
      expectedRevision: step.revision, to: 'ready', reason: 'Ready',
    })

    let current: LegacySuperagentExecutionSnapshot = {
      ticket: { ticketId: legacyTicket.ticketId, status: 'READY', revision: 1 },
      assignments: [], sessions: [], reports: [], reviews: [],
    }
    const running: LegacySuperagentExecutionSnapshot = {
      ticket: { ticketId: legacyTicket.ticketId, status: 'IN_PROGRESS', revision: 2, activeAssignmentId: 'assignment-agent-1' },
      assignments: [{
        assignmentId: 'assignment-agent-1', status: 'RUNNING',
        currentSessionId: 'session-agent-1', startedAt: '2026-11-18T10:01:00.000Z',
      }],
      sessions: [{
        sessionId: 'session-agent-1', assignmentId: 'assignment-agent-1', status: 'RUNNING',
        startedAt: '2026-11-18T10:01:00.000Z',
      }],
      reports: [], reviews: [],
    }
    const port: SuperagentExecutionPort = {
      ready: async () => {},
      ticketDetail: () => current,
      startTicket: async () => { current = running; return current },
    }
    internalRegistry.set<SuperagentExecutionPort>('superagent-execution', port)

    const run = await host.startWorkAgentRun({
      workId: work.workId, stepId: step.stepId, ticketId: legacyTicket.ticketId,
      expectedWorkRevision: work.revision, idempotencyKey: 'agent-run-start-001',
    })
    expect(run).toMatchObject({
      executorType: 'agent', status: 'running',
      ticketId: legacyTicket.ticketId, assignmentId: 'assignment-agent-1', sessionId: 'session-agent-1',
    })
    expect(run.contextManifest).toMatchObject({
      state: 'ready', workId: work.workId, stepId: step.stepId,
      runId: run.runId, ticketId: legacyTicket.ticketId,
    })

    current = {
      ...running,
      reports: [{
        reportId: 'report-agent-1', assignmentId: 'assignment-agent-1',
        sessionId: 'session-agent-1', state: 'ready', createdAt: '2026-11-18T10:03:00.000Z',
      }],
      eval: { evalId: 'eval-agent-1', assignmentId: 'assignment-agent-1', createdAt: '2026-11-18T10:04:00.000Z' },
      reviews: [{
        reviewId: 'review-agent-1', assignmentId: 'assignment-agent-1',
        sessionId: 'session-agent-1', result: 'PASS', createdAt: '2026-11-18T10:05:00.000Z',
      }],
    }
    const refreshed = await host.refreshWorkAgentRun(work.workId, run.runId)
    expect(refreshed.evidenceRefs.map(item => item.kind)).toEqual(['report', 'eval', 'review'])
    // Agent Center retries the same Assignment before Work has observed the original terminal state.
    current = {
      ...current,
      assignments: [{ ...running.assignments[0]!, currentSessionId: 'session-agent-2', status: 'RUNNING' }],
      sessions: [
        { ...running.sessions[0]!, status: 'FAILED', endedAt: '2026-11-18T10:06:00.000Z', error: 'original failure' },
        { ...running.sessions[0]!, sessionId: 'session-agent-2', startedAt: '2026-11-18T10:07:00.000Z', error: 'new failure must not leak' },
      ],
      reports: [...current.reports, {
        reportId: 'report-agent-2', assignmentId: 'assignment-agent-1', sessionId: 'session-agent-2',
        state: 'ready', createdAt: '2026-11-18T10:08:00.000Z',
      }],
    }
    const settled = await host.refreshWorkAgentRun(work.workId, run.runId)
    expect(settled).toMatchObject({ status: 'failed', sessionId: 'session-agent-1', assignmentId: 'assignment-agent-1',
      endedAt: '2026-11-18T10:06:00.000Z', errorSummary: 'original failure' })
    expect(settled.evidenceRefs).toEqual(refreshed.evidenceRefs)
    expect(await host.getWorkRun(work.workId, run.runId)).toEqual(settled)
    expect(await host.refreshWorkAgentRun(work.workId, run.runId)).toEqual(settled)
  })

})

it('exposes structured completion gate blockers through the Host Remote boundary', async () => {
  const host = setupHost()
  const created = await host.createWork({
    idempotencyKey: 'completion-gate-remote-01', title: 'Gate Remote', goal: 'Expose completion blockers',
  })
  const gate = await host.getWorkCompletionGate(created.work.workId)
  expect(gate.canComplete).toBe(false)
  expect(gate.blockers.map(item => item.code)).toContain('WORK_COMPLETION_PLAN_REQUIRED')
})


it('exposes idempotent Work Artifact creation and immutable version append through Host Remotes', async () => {
  const host = setupHost()
  const created = await host.createWork({
    idempotencyKey: 'host-artifact-work-01', title: 'Artifact Work', goal: 'Track an external reference',
  })
  const request = {
    workId: created.work.workId, expectedWorkRevision: created.work.revision,
    idempotencyKey: 'host-artifact-create-01',
    type: 'link' as const, title: 'Specification reference',
    locator: 'https://example.com/specification',
  }
  const artifact = await host.createWorkArtifact(request)
  expect(artifact).toMatchObject({ workId: created.work.workId, workRevision: 2, type: 'link', latestVersion: 1, status: 'generated' })
  expect((await host.getWorkArtifact(created.work.workId, artifact.artifactId))?.artifactId).toBe(artifact.artifactId)
  expect(await host.listWorkArtifacts(created.work.workId)).toMatchObject([{ artifactId: artifact.artifactId }])
  const appended = await host.appendWorkArtifactVersion({
    workId: created.work.workId, artifactId: artifact.artifactId,
    expectedWorkRevision: 2, expectedArtifactRevision: 1,
    idempotencyKey: 'host-artifact-version-02',
    locator: 'https://example.com/specification-v2',
  })
  expect(appended).toMatchObject({ workRevision: 3, latestVersion: 2, revision: 2 })
  expect(appended.versions.map(version => version.locator)).toEqual([
    'https://example.com/specification', 'https://example.com/specification-v2',
  ])
})

it('exposes human Artifact review submission and resolution through Host Remotes', async () => {
  const host = setupHost()
  const created = await host.createWork({
    idempotencyKey: 'host-artifact-review-work-01', title: 'Artifact review Work', goal: 'Review a document Artifact',
  })
  const artifact = await host.createWorkArtifact({
    workId: created.work.workId, expectedWorkRevision: created.work.revision,
    idempotencyKey: 'host-artifact-review-create-01',
    type: 'document', title: 'Reviewable document',
    locator: 'work://artifacts/reviewable-v1.md', checksum: 'd'.repeat(64),
  })
  const submitted = await host.submitWorkArtifact({
    workId: created.work.workId, artifactId: artifact.artifactId,
    expectedWorkRevision: 2, expectedArtifactRevision: 1, artifactVersion: 1,
    idempotencyKey: 'host-artifact-review-submit-01', rationale: 'Ready for review',
  })
  expect(submitted).toMatchObject({ status: 'pending', decisionType: 'artifact_review', requestedBy: 'user' })
  const reviewing = await host.startWorkArtifactReview({
    workId: created.work.workId, decisionId: submitted.decisionId,
    expectedWorkRevision: 3, expectedArtifactRevision: 2,
    idempotencyKey: 'host-artifact-review-start-01',
  })
  expect(reviewing.reviewStartedAt).toBeTruthy()
  const decided = await host.decideWorkArtifact({
    workId: created.work.workId, decisionId: submitted.decisionId,
    expectedWorkRevision: 4, expectedArtifactRevision: 3,
    decision: 'approved', reason: 'Reviewed and accepted',
    idempotencyKey: 'host-artifact-review-decision-01',
  })
  expect(decided).toMatchObject({ status: 'approved', decidedBy: 'user', resolvedArtifactRevision: 4 })
  expect(await host.getWorkArtifact(created.work.workId, artifact.artifactId)).toMatchObject({ status: 'accepted' })
})

it('promotes an accepted Artifact through the existing Requirement Version service and records its backlink', async () => {
  const host = setupHost()
  let promotedRequest: RequirementVersionCreateDraftRequest | undefined
  let promotionAttempts = 0
  Object.assign(host, {
    workspace: async () => ({ projects: [{ id: 'project-alpha', name: 'Project Alpha', path: '', projectRoot: '' }] }) as unknown as WorkspaceView,
    requirementVersionCreateDraft: async (request: RequirementVersionCreateDraftRequest): Promise<RequirementVersionCreateDraftResult> => {
      promotedRequest = request
      promotionAttempts += 1
      if (promotionAttempts === 1) throw new Error('Temporary Project service failure')
      return { ok: true, action: 'create-draft', requirementId: 'REQ-2026-001', requirementVersionId: 'REQ-VER-001', revision: 1 }
    },
  })
  const created = await host.createWork({
    idempotencyKey: 'host-artifact-promotion-work-01', title: 'Requirement promotion', goal: 'Promote accepted requirement brief',
  })
  const linked = await host.linkWorkProject({
    workId: created.work.workId, projectId: 'project-alpha',
    relationType: 'context', isPrimary: false, expectedWorkRevision: created.work.revision,
  })
  const artifact = await host.createWorkArtifact({
    workId: created.work.workId, expectedWorkRevision: linked.revision,
    idempotencyKey: 'host-artifact-promotion-create-01',
    type: 'document', title: 'Requirement brief',
    locator: 'work://artifacts/requirement-brief.md', checksum: 'e'.repeat(64),
  })
  const submitted = await host.submitWorkArtifact({
    workId: created.work.workId, artifactId: artifact.artifactId,
    expectedWorkRevision: 3, expectedArtifactRevision: 1, artifactVersion: 1,
    idempotencyKey: 'host-artifact-promotion-submit-01', rationale: 'Ready for review',
  })
  await host.startWorkArtifactReview({
    workId: created.work.workId, decisionId: submitted.decisionId,
    expectedWorkRevision: 4, expectedArtifactRevision: 2,
    idempotencyKey: 'host-artifact-promotion-start-01',
  })
  await host.decideWorkArtifact({
    workId: created.work.workId, decisionId: submitted.decisionId,
    expectedWorkRevision: 5, expectedArtifactRevision: 3,
    decision: 'approved', reason: 'Accepted for promotion',
    idempotencyKey: 'host-artifact-promotion-approve-01',
  })
  const promotionRequest = {
    workId: created.work.workId, artifactId: artifact.artifactId,
    expectedWorkRevision: 6, expectedArtifactRevision: 4, artifactVersion: 1,
    projectId: 'project-alpha', targetType: 'requirement' as const,
    idempotencyKey: 'host-artifact-promotion-run-01', rationale: 'Promote the reviewed requirement',
    payload: { expectedRevision: 0, moduleId: 'orders', title: 'Order payment flow', description: 'As a user, pay for an order.', acceptanceCriteria: ['Payment is recorded'] },
  }
  const failed = await host.promoteWorkArtifact(promotionRequest)
  expect(failed).toMatchObject({ status: 'failed', errorCode: 'PROJECT_ASSET_PROMOTION_FAILED' })
  const promotion = await host.promoteWorkArtifact(promotionRequest)
  expect(promotionAttempts).toBe(2)
  expect(promotedRequest?.source).toContain(`work://${created.work.workId}/artifacts/${artifact.artifactId}/versions/1?decision=`)
  expect(promotion).toMatchObject({
    status: 'succeeded', targetType: 'requirement', projectId: 'project-alpha',
    targetAssetId: 'REQ-2026-001', targetRevision: 1, targetVersionId: 'REQ-VER-001',
  })
})


it('promotes an accepted analysis Artifact through the existing Proposal domain writer', async () => {
  const host = setupHost()
  let captured: { operation: string; projectId: string; payload: Record<string, unknown> } | undefined
  Object.assign(host, {
    workspace: async () => ({ projects: [{ id: 'project-alpha', name: 'Project Alpha', path: '', projectRoot: '' }] }) as unknown as WorkspaceView,
    ledgerWrite: async (operation: string, projectId: string, payload: Record<string, unknown>) => {
      captured = { operation, projectId, payload }
      return { ok: true, rowJson: JSON.stringify({ proposal_id: 'PROP-2026-001', revision: 1 }) }
    },
  })
  const accepted = await createAcceptedArtifact(host, 'analysis')
  const promoted = await host.promoteWorkArtifact({
    workId: accepted.workId, artifactId: accepted.artifactId,
    expectedWorkRevision: accepted.work.revision, expectedArtifactRevision: accepted.artifact.revision,
    artifactVersion: 1, projectId: 'project-alpha', targetType: 'proposal',
    idempotencyKey: 'host-promotion-proposal-01', rationale: 'Promote the reviewed proposal',
    payload: { title: 'Order payment improvement', description: 'Improve the payment flow', kind: 'iterate' },
  })
  expect(captured).toMatchObject({
    operation: 'create-proposal', projectId: 'project-alpha',
    payload: { title: 'Order payment improvement', source: expect.stringContaining(`work://${accepted.workId}/artifacts/${accepted.artifactId}/versions/1?decision=`) },
  })
  expect(promoted).toMatchObject({ status: 'succeeded', targetType: 'proposal', targetAssetId: 'PROP-2026-001', targetRevision: 1 })
})

it('promotes an accepted test report through the existing Defect domain writer', async () => {
  const host = setupHost()
  let captured: { operation: string; projectId: string; payload: Record<string, unknown> } | undefined
  Object.assign(host, {
    workspace: async () => ({ projects: [{ id: 'project-alpha', name: 'Project Alpha', path: '', projectRoot: '' }] }) as unknown as WorkspaceView,
    ledgerWrite: async (operation: string, projectId: string, payload: Record<string, unknown>) => {
      captured = { operation, projectId, payload }
      return { ok: true, rowJson: JSON.stringify({ defect_id: 'BUG-2026-001', revision: 2 }) }
    },
  })
  const accepted = await createAcceptedArtifact(host, 'test_report')
  const promoted = await host.promoteWorkArtifact({
    workId: accepted.workId, artifactId: accepted.artifactId,
    expectedWorkRevision: accepted.work.revision, expectedArtifactRevision: accepted.artifact.revision,
    artifactVersion: 1, projectId: 'project-alpha', targetType: 'defect',
    idempotencyKey: 'host-promotion-defect-01', rationale: 'Promote the verified test failure',
    payload: { title: 'Order payment remains pending', severity: 'high', expected: 'Payment should complete', actual: 'Payment remains pending', evidence: ['run://failure/report.json'] },
  })
  expect(captured).toMatchObject({
    operation: 'create-defect', projectId: 'project-alpha',
    payload: {
      title: 'Order payment remains pending',
      evidence: expect.arrayContaining([
        'run://failure/report.json',
        expect.stringContaining(`work://${accepted.workId}/artifacts/${accepted.artifactId}/versions/1?decision=`),
      ]),
    },
  })
  expect(promoted).toMatchObject({ status: 'succeeded', targetType: 'defect', targetAssetId: 'BUG-2026-001', targetRevision: 2 })
})

it('archives, hides and restores a Work through the Remote surface', async () => {
  const host = setupHost()
  const created = await host.createWork({ idempotencyKey: 'host-archive-work-01', title: 'Archive me', goal: 'Hide an unused Work' })
  const archived = await host.archiveWork({ workId: created.work.workId, expectedRevision: created.work.revision, reason: '清理实验记录' })
  expect(archived).toMatchObject({ status: 'draft', archiveReason: '清理实验记录', revision: created.work.revision + 1 })
  expect(archived.archivedAt).toBeTruthy()
  expect(await host.listWorks({ limit: 10 })).toEqual([])
  expect((await host.listWorks({ limit: 10, includeArchived: true })).map(work => work.workId)).toEqual([created.work.workId])

  const restored = await host.restoreWork({ workId: archived.workId, expectedRevision: archived.revision })
  expect(restored.archivedAt).toBeUndefined()
  expect((await host.listWorks({ limit: 10 })).map(work => work.workId)).toEqual([created.work.workId])
})

it('permanently deletes a Work without evidence and rejects one with a plan', async () => {
  const host = setupHost()
  const created = await host.createWork({ idempotencyKey: 'host-delete-work-01', title: 'Delete me', goal: 'Remove an unused Work' })
  expect(await host.deleteWork({ workId: created.work.workId, expectedRevision: created.work.revision })).toEqual({ workId: created.work.workId, deleted: true })
  expect(await host.getWork(created.work.workId)).toBeNull()

  const planned = await host.createWork({ idempotencyKey: 'host-delete-work-02', title: 'Keep me', goal: 'Keep a planned Work' })
  const withPlan = await host.createWorkPlan({ workId: planned.work.workId, expectedWorkRevision: planned.work.revision, goalSnapshot: 'Plan', acceptanceCriteria: ['Done'] })
  await expect(host.deleteWork({ workId: withPlan.workId, expectedRevision: withPlan.revision })).rejects.toThrow(/只能归档/)
})


describe('scenario entry to existing Work Host boundary', () => {
  it('persists each built-in scenario as one project-linked draft and replays the same creation key', async () => {
    const host = setupHost()
    for (const scenario of scenarioRegistry.list()) {
      const payload = { ...scenarioWorkPayload(scenario.id, 'project-alpha', '核对场景业务目标'), idempotencyKey: 'scene-host-' + scenario.id }
      const result = await host.createWork(payload)
      expect(result.work.status).toBe('draft')
      expect(result.work.origin).toMatchObject({ kind: 'scenario', entry: scenario.id, sourceType: 'project', sourceId: 'project-alpha' })
      expect(result.work.projectLinks).toMatchObject([{ projectId: 'project-alpha', relationType: 'source' }])
      expect(result.work.runs ?? []).toHaveLength(0)
      expect(result.work.mainControl).toBeUndefined()
      expect(await host.listWorkTicketLinks(result.work.workId)).toEqual([])
      const replay = await host.createWork(payload)
      expect(replay.replayed).toBe(true)
      expect(replay.work.workId).toBe(result.work.workId)
    }
    expect(await host.listProjectWorks({ projectId: 'project-alpha' })).toHaveLength(scenarioRegistry.list().length)
  })
  it('preserves source identity, revision and destination on an existing asset handoff', async () => {
    const host = setupHost()
    const request = {
      idempotencyKey: 'scene-handoff-req-01',
      title: '设计已登记需求',
      goal: '形成设计方案，等待审批',
      origin: { kind: 'project_asset', entry: scenarioHandoffEntry('requirement', 'ui-design'), sourceType: 'requirement', sourceId: 'REQ-01', sourceRevision: '7', sourceRef: { projectId: 'project-alpha', assetType: 'requirement' as const, assetId: 'REQ-01' } },
    }
    const created = await host.createWork(request)
    expect(created.work.origin).toEqual(request.origin)
    expect(created.work.projectLinks).toMatchObject([{ projectId: 'project-alpha', relationType: 'source' }])
    expect(created.work.status).toBe('draft')
    expect((await host.createWork(request)).work.workId).toBe(created.work.workId)
    const denied = setupHost([], async access => access.action !== 'link')
    await expect(denied.createWork(request)).rejects.toThrow(/Project access denied/)
  })
  it('carries every supported asset and destination through the real Host context into the Work main-control prompt', async () => {
    const host = setupHost()
    let visibleProjectIds = ['project-alpha', 'project-beta']
    Object.assign(host, { workspace: async () => ({
      configured: true, workspaceRoot: '/workspace',
      projects: visibleProjectIds.map(id => ({ id, name: id, projectRoot: '/workspace/' + id, path: '/workspace/assets/' + id })),
    }) as unknown as WorkspaceView })
    // Call the existing private implementation of the registered WorkControlPort, rather than mocking the prompt context.
    const control = host as unknown as { workControlContext(workId: string): Promise<WorkControlContext | undefined> }
    const types: ScenarioSourceAssetType[] = ['requirement', 'proposal', 'defect', 'test_report']
    const workIds = new Set<string>()
    for (const assetType of types) {
      const sourceId = assetType + '-fixture-01'
      for (const target of scenarioHandoffTargets(assetType)) {
        const request = {
          idempotencyKey: 'scene-matrix-' + assetType + '-' + target.id,
          title: 'Follow up ' + sourceId,
          goal: 'Inspect existing evidence; wait for human approval',
          origin: { kind: 'project_asset', entry: scenarioHandoffEntry(assetType, target.id), sourceType: assetType, sourceId, sourceRevision: 'revision-7', sourceRef: { projectId: 'project-alpha', assetType, assetId: sourceId } },
        }
        const created = await host.createWork(request)
        const work = created.work
        workIds.add(work.workId)
        expect(work.status).toBe('draft')
        expect(work.runs ?? []).toHaveLength(0)
        expect(await host.listWorkTicketLinks(work.workId)).toEqual([])
        expect((await host.createWork(request)).work.workId).toBe(work.workId)
        const context = (await control.workControlContext(work.workId))!
        expect(context).toMatchObject({ workId: work.workId, workbenchWorkspaceRoot:'/workspace', workspaceRoot:'/workspace/project-alpha', projects:[{id:'project-alpha',projectRoot:'/workspace/project-alpha',projectPath:'/workspace/assets/project-alpha'}], scenarioId: target.id, primaryProjectId: 'project-alpha', scenarioSource: { projectId: 'project-alpha', assetType, assetId: sourceId, revision: 'revision-7' } })
        const prompt = buildWorkControlPrompt(context)
        expect(prompt).toContain('研发场景：' + target.label)
        expect(prompt).toContain(assetType + '/' + sourceId)
        expect(prompt).toContain('来源版本：revision-7')
        expect(prompt).toContain('不是权限')
        expect(prompt).toContain('不要修改 Work 状态')
        // A removed project must not silently leak source references into a different project.
        visibleProjectIds = ['project-beta']
        const removed = (await control.workControlContext(work.workId))!
        expect(removed.missingProjectIds).toEqual(['project-alpha'])
        expect(removed.scenarioSource).toBeUndefined()
        expect(removed.scenarioId).toBeUndefined()
        expect(buildWorkControlPrompt(removed)).not.toContain(assetType + '/' + sourceId)
        visibleProjectIds = ['project-alpha', 'project-beta']
      }
    }
    expect(workIds.size).toBe(types.reduce((sum, type) => sum + scenarioHandoffTargets(type).length, 0))
    expect(await host.listProjectWorks({ projectId: 'project-beta' })).toEqual([])
  })
  it('does not bypass project link authorization when a scenario is selected', async () => {
    const host = setupHost([], async request => request.action !== 'link')
    await expect(host.createWork({ ...scenarioWorkPayload('testing', 'project-alpha', '检查回归范围'), idempotencyKey: 'scene-denied-001' })).rejects.toThrow(/Project access denied/)
    expect(await host.listWorks({ limit: 10 })).toEqual([])
  })
})

describe('scenario source identity at the Host boundary', () => {
  it.each(['requirement', 'proposal', 'defect'] as const)('rejects duplicate %s IDs on listing and recheck', async assetType => {
    const source = { projectId: 'project-alpha', assetId: 'A', assetType }
    const row = { id: 'A', title: 'original', revision: 2 }
    const rows = [row]
    const view = { projectId: source.projectId, [assetType + 's']: rows }
    const host = setupHost() as unknown as {
      scenarioSources(project: string, kind: string): Promise<unknown[]>
      scenarioSourceVersion(root: string, input: typeof source): Promise<{ fingerprint: string } | undefined>
    }
    Object.assign(host, { snapshot: () => ({ workspaceRoot: 'fixture' }), validateWorkspace: () => {}, query: async () => view })
    const list = () => host.scenarioSources(source.projectId, assetType)
    const version = () => host.scenarioSourceVersion(workspaceIdentity('fixture'), source)
    expect(await list()).toEqual([{ assetId: 'A', title: 'original', revision: '2' }])
    const original = await version()
    expect(original).toMatchObject({ revision: '2', fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/) })
    rows.push({ ...row, title: 'duplicate' })
    await expect(list()).rejects.toThrow(/编号重复/)
    await expect(version()).rejects.toThrow(/编号重复/)
    rows.push({ ...row, id: 'B' })
    expect(await host.scenarioSourceVersion(workspaceIdentity('fixture'), { ...source, assetId: 'B' })).toBeDefined()
    rows.pop()
    rows.reverse()
    await expect(version()).rejects.toThrow(/编号重复/)
    rows.pop()
    expect((await version())?.fingerprint).not.toBe(original?.fingerprint)
    rows.pop()
    expect(await version()).toBeUndefined()
    view.projectId = 'other'
    await expect(version()).rejects.toThrow(/项目不匹配/)
    await expect(host.scenarioSourceVersion('other', source)).rejects.toThrow(/工作区已变化/)
  })
})
