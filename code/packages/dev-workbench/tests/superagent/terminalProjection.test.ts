import { describe, expect, it } from 'vitest'
import { contextOf, nextActionFor } from '../../src/superagent/host/context.ts'
import type { AssignmentRecord, StageName, TicketRecord } from '../../src/superagent/host/schema.ts'
import { projectExecutionState, ticketView } from '../../src/superagent/host/views.ts'
import { buildTaskWorkflow, workflowStageSummary } from '../../src/superagent/host/workflow.ts'
import type { Store } from '../../src/superagent/host/store.ts'
import type { TicketView } from '../../src/superagent/shared/api.ts'
import { buildFleetForest, currentActorLabel } from '../../src/superagent/client/fleet/fleetForest.ts'

const NOW = '2026-11-08T12:00:00.000Z'
const STAGES: StageName[] = ['analysis', 'requirements', 'design', 'development', 'testing', 'delivery']

function ticketOf(overrides: Partial<TicketRecord> = {}): TicketRecord {
  return {
    ticketId: 'SA-LEGACY-1',
    projectId: 'demo',
    projectRoot: '/demo',
    title: '历史取消任务',
    goal: '验证终态读模型',
    kind: 'requirement',
    sourceKind: 'chat',
    status: 'CANCELLED',
    stage: 'requirements',
    stages: STAGES.map(name => ({
      name,
      status: name === 'analysis' ? 'PASSED' : name === 'requirements' ? 'RUNNING' : 'PENDING',
      ...(name === 'requirements' ? { assignmentId: 'asg-review' } : {}),
    })),
    acceptance: [{ acId: 'AC-1', text: '完成', status: 'pending' }],
    plan: [{
      id: 'step-requirements-review',
      title: '独立审核需求',
      stage: 'requirements',
      agentId: 'agent-requirement-reviewer',
      instruction: '审核需求',
      role: 'review',
      status: 'RUNNING',
    }],
    autonomy: 'manual',
    priority: 'P2',
    mode: 'async',
    attempt: 1,
    maxAttempts: 3,
    activeAssignmentId: 'asg-review',
    activeStepId: 'step-requirements-review',
    queuedAt: NOW,
    reviewDispatchRequestedAt: NOW,
    dependsOn: [],
    revision: 1,
    createdBy: 'tester',
    createdAt: NOW,
    updatedAt: NOW,
    links: [],
    ...overrides,
  }
}

function assignmentOf(): AssignmentRecord {
  return {
    assignmentId: 'asg-review',
    ticketId: 'SA-LEGACY-1',
    agentId: 'agent-requirement-reviewer',
    stage: 'requirements',
    role: 'review',
    instruction: '审核需求',
    expectedOutput: 'review',
    status: 'RUNNING',
    sessionIds: ['session-review'],
    currentSessionId: 'session-review',
    attempt: 1,
    createdAt: NOW,
  }
}

describe('terminal attempt projection', () => {
  it('projects the explicit requirement review mode even in an analysis stage', () => {
    const ready = ticketOf({ status: 'READY', stage: 'analysis', plan: [{ id: 'review', title: 'Review', stage: 'analysis', agentId: 'agent-requirement-reviewer', instruction: 'Review', role: 'review', reviewTarget: 'requirement', status: 'PENDING' }], activeStepId: 'review', queuedAt: undefined, reviewDispatchRequestedAt: undefined })
    const store = { assignments: () => [], approvals: () => [], reports: () => [], isolations: () => [] } as unknown as Store
    const policy = { requirementReviewMode: 'manual', codeReviewMode: 'automatic' } as import('../../src/superagent/shared/api.ts').ProjectPolicy
    expect(ticketView(store, ready, undefined, policy).nextAction).toMatchObject({ kind: 'start-review', targetKind: 'requirement' })
  })

  it('reports only the last explicit plan step, not the entire completed stage', () => {
    const terminal = ticketOf({ status: 'COMPLETED', attempt: 0, activeAssignmentId: undefined, activeStepId: undefined, plan: [
      { id: 'draft', title: 'Draft', stage: 'requirements', agentId: 'agent-product', instruction: 'Draft', role: 'execute', status: 'PASSED' },
      { id: 'review', title: 'Review', stage: 'requirements', agentId: 'agent-requirement-reviewer', instruction: 'Review', role: 'review', status: 'PASSED' },
    ] })
    const rows: AssignmentRecord[] = [
      { ...assignmentOf(), assignmentId: 'draft', stepId: 'draft', attempt: 1, status: 'ENDED', sessionIds: ['d1'], currentSessionId: 'd1' },
      { ...assignmentOf(), assignmentId: 'review', stepId: 'review', attempt: 2, status: 'ENDED', sessionIds: ['r1', 'r2'], currentSessionId: 'r2' },
      { ...assignmentOf(), assignmentId: 'review2', stepId: 'review', attempt: 4, status: 'ENDED', sessionIds: ['r3'], currentSessionId: 'r3' },
    ]
    const store = { assignments: () => rows, approvals: () => [], reports: () => [], isolations: () => [] } as unknown as Store
    expect(ticketView(store, terminal, 'PASS').stepAttempt).toBe(3)
    expect(ticketView(store, { ...terminal, plan: [] }, 'PASS').stepAttempt).toBeUndefined()
  })
})

describe('终态 Ticket 只读投影', () => {
  it('取消态清空活动指针，并把遗留运行阶段和计划步骤投影为已取消', () => {
    const legacy = ticketOf()

    const projected = projectExecutionState(legacy)

    expect(projected).not.toBe(legacy)
    expect(projected).toMatchObject({
      status: 'CANCELLED',
      activeAssignmentId: undefined,
      activeStepId: undefined,
      queuedAt: undefined,
      reviewDispatchRequestedAt: undefined,
    })
    expect(projected.stages.find(stage => stage.name === 'requirements')).toMatchObject({
      status: 'CANCELLED',
      assignmentId: undefined,
    })
    expect(projected.plan[0]?.status).toBe('CANCELLED')

    // 投影不修改历史账本本身。
    expect(legacy.activeAssignmentId).toBe('asg-review')
    expect(legacy.stages.find(stage => stage.name === 'requirements')?.status).toBe('RUNNING')
    expect(legacy.plan[0]?.status).toBe('RUNNING')
  })

  it('完成态和失败态分别覆盖遗留运行阶段，不伪造第三种状态', () => {
    const completed = projectExecutionState(ticketOf({ status: 'COMPLETED' }))
    expect(completed.stages.find(stage => stage.name === 'requirements')?.status).toBe('PASSED')
    expect(completed.plan[0]?.status).toBe('PASSED')

    const failed = projectExecutionState(ticketOf({ status: 'FAILED' }))
    expect(failed.stages.find(stage => stage.name === 'requirements')?.status).toBe('FAILED')
    expect(failed.plan[0]?.status).toBe('FAILED')
  })

  it('终态动作说明不再把已停止的阶段说成当前执行阶段', () => {
    const context = contextOf(ticketOf())

    expect(nextActionFor(ticketOf({ status: 'CANCELLED' }), context)).toMatchObject({
      kind: 'none',
      label: '已取消',
      detail: '任务已取消，已停止阶段不会再派发新执行',
    })
    expect(nextActionFor(ticketOf({ status: 'FAILED' }), context).detail).toBe('任务已失败，需新建任务后继续')
    expect(nextActionFor(ticketOf({ status: 'COMPLETED' }), context).detail).toBe('任务已完成，阶段执行记录已保留')
  })
  it('取消任务的历史审核记录仍在，但看板不再把它显示为当前执行角色或运行 Worker', () => {
    const projected = projectExecutionState(ticketOf())
    const context = contextOf(projected)
    const flow = buildTaskWorkflow({
      ticket: projected,
      view: projected as unknown as TicketView,
      context,
      nextAction: nextActionFor(projected, context),
      pendingApprovals: 0,
      assignments: [assignmentOf()],
      sessions: [], reports: [], deliverables: [], events: [], agents: [],
    })
    const requirements = flow.nodes.find(node => node.stage === 'requirements')!

    expect(requirements).toMatchObject({ status: 'CANCELLED', summary: '已取消' })
    expect(requirements.attempts).toHaveLength(1)
    expect(currentActorLabel(requirements)).toBeUndefined()
    expect(flow.stats.runningWorkers).toBe(0)
    expect(buildFleetForest(flow).byId.get('stage-requirements')?.live).toBe(false)
  })

  it('执行中的异角色审核仍显示为当前角色，终态摘要覆盖所有阶段状态', () => {
    expect(currentActorLabel({
      nodeId: 'stage-requirements', kind: 'stage', role: 'product', roleLabel: '产品', status: 'RUNNING',
      title: '需求', summary: '等待验收', artifacts: [], canOpenSession: false,
      attempts: [{
        assignmentId: 'asg-review', role: 'review', roleLabel: '审核', agentId: 'agent-requirement-reviewer',
        agentName: '需求审核 Agent', status: 'RUNNING', attempt: 1,
      }],
    })).toBe('审核 · 需求审核 Agent')
    expect(workflowStageSummary('CANCELLED')).toBe('已取消')
    expect(workflowStageSummary('FAILED')).toBe('执行失败')
    expect(workflowStageSummary('PASSED')).toBe('已通过')
  })
})
