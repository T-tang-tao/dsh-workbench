import { describe, expect, it } from 'vitest'
import type { PlanStep, ReviewView, StageName, TaskWorkflow, TicketDetailView, TicketView, WorkflowStats } from '../../src/superagent/shared/api.ts'
import {
  acceptanceCount, deliveryCardsOf, isStepBlocked, narrativeOf, planRoleOf, throttleStatusText, topologicalPending, topologicalPlan,
} from '../../src/superagent/client/collab.ts'
import { buildFleetEvents } from '../../src/superagent/client/fleet/fleetForest.ts'
import { pendingTodos } from '../../src/client/modules/collab.ts'

function step(id: string, status: PlanStep['status'] = 'PENDING', extra: Partial<PlanStep> = {}): PlanStep {
  return { id, title: id, stage: 'development', agentId: `agent-${id}`, instruction: 'x', status, ...extra }
}

function ticket(extra: Partial<TicketView> = {}): TicketView {
  return {
    ticketId: 't1', projectId: 'p1', projectRoot: '/p1', title: '任务', goal: 'g', kind: 'feature', sourceKind: 'chat',
    status: 'IN_PROGRESS', stage: 'development', stages: [], acceptance: [], plan: [], autonomy: 'confirm', priority: 'P2',
    mode: 'async', attempt: 0, maxAttempts: 3, dependsOn: [], revision: 1, createdBy: 'u', createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z', links: [], importedStages: [], contextStatus: 'complete', contextMissing: [],
    ...extra,
  }
}

function workflow(extra: { t?: Partial<TicketView>; nodes?: TaskWorkflow['nodes']; stats?: WorkflowStats; updatedAt?: string } = {}): TaskWorkflow {
  return {
    ticket: ticket(extra.t), nodes: extra.nodes ?? [], edges: [], currentStage: 'development', currentStageLabel: '开发',
    flowLabel: '开发', nextAction: { kind: 'continue', label: '继续' } as TaskWorkflow['nextAction'],
    context: { projectId: 'p1', ticketId: 't1', status: 'complete', missing: [], items: [] } as TaskWorkflow['context'],
    progress: { passed: 0, total: 6, percent: 0 }, stats: extra.stats ?? { stagesPassed: 0, stagesTotal: 6, participantAgents: 1, runningWorkers: 0 },
    pendingApprovals: 0, updatedAt: extra.updatedAt ?? '2026-01-01T00:00:00Z',
  }
}

describe('REQ-003 叙事条投影', () => {
  it('AC-001 三条 PENDING 按拓扑序，先依赖后后继', () => {
    const plan = [step('c'), step('a'), step('b', 'PASSED'), step('d', undefined, { dependsOn: ['a'] }), step('e', 'PASSED')]
    expect(topologicalPending(plan, 3).map(item => item.id)).toEqual(['c', 'a', 'd'])
  })
  it('AC-002 空计划返回空数组', () => expect(topologicalPending([])).toEqual([]))
  it.each(['FAILED', 'CANCELLED'] as const)('terminal %s hides stale activity without deleting its plan', status => {
    const t = ticket({ status, plan: [step('old')] })
    const task = workflow({ t })
    const view = narrativeOf(task)
    expect(view.terminal).toBe(status)
    expect(view.upcoming).toEqual([])
    expect(view.doing).toEqual({})
    expect(task.ticket.plan).toEqual(t.plan)
  })
  it('AC-003 无 PASSED 阶段时 done 为空', () => {
    expect(narrativeOf(workflow()).done).toBeUndefined()
  })
  it('AC-004 状态文案 400ms 内变化不替换，满 800ms 才替换', () => {
    const first = throttleStatusText(undefined, 'A', 0, 0)
    expect(throttleStatusText(first.text, 'B', 400, first.changedAt).text).toBe('A')
    const at800 = throttleStatusText(first.text, 'B', 800, first.changedAt)
    expect(at800.text).toBe('B')
    expect(throttleStatusText('B', 'B', 1000, at800.changedAt).changedAt).toBe(at800.changedAt)
  })
  it('AC-005 Ticket 级覆盖 3/5 与决策结论', () => {
    const t = ticket({
      stages: [{ name: 'requirements', status: 'PASSED' }],
      acceptance: [
        { acId: 'a1', text: '', status: 'met' }, { acId: 'a2', text: '', status: 'met' }, { acId: 'a3', text: '', status: 'met' },
        { acId: 'a4', text: '', status: 'unmet' }, { acId: 'a5', text: '', status: 'pending' },
      ],
      latestDecision: 'PASS',
    })
    const view = narrativeOf(workflow({ t }), Date.parse('2026-01-01T00:00:00Z'))
    expect(view.done?.coverage).toBe('3/5')
    expect(view.done?.stage).toBe('requirements')
    expect(view.done?.decision).toBe('PASS')
  })
  it('边界：缺失依赖与环排末尾，不整行失败', () => {
    const plan = [step('x', undefined, { dependsOn: ['missing'] }), step('y', undefined, { dependsOn: ['z'] }), step('z', undefined, { dependsOn: ['y'] })]
    expect(topologicalPlan(plan).map(item => item.id)).toEqual(['x', 'y', 'z'])
  })
})

describe('REQ-004 意图轨道投影', () => {
  it('AC-002 依赖 FAILED 的步骤阻塞', () => {
    const byId = new Map([['a', step('a', 'FAILED')], ['b', step('b', undefined, { dependsOn: ['a'] })]])
    expect(isStepBlocked(byId.get('b')!, byId)).toBe(true)
  })
  it('AC-003 role 形状：review 与原 role 可区分', () => {
    expect(planRoleOf(step('r', undefined, { role: 'review' }))).toBe('review')
    expect(planRoleOf(step('e'))).toBe('execute')
    expect(planRoleOf(step('t', undefined, { stage: 'testing' }))).toBe('test')
    expect(planRoleOf(step('d', undefined, { stage: 'delivery' }))).toBe('deliver')
  })
  it('边界：未来阶段 role 推导只渲染不回写原步骤', () => {
    const original = step('t', undefined, { stage: 'testing' })
    expect(planRoleOf(original)).toBe('test')
    expect(original.role).toBeUndefined()
  })
})

describe('REQ-005 交付卡投影', () => {
  const review = (stage: StageName, result: ReviewView['result']): ReviewView => ({
    reviewId: `v-${stage}`, ticketId: 't1', assignmentId: 'a1', sessionId: 's1', stage, reviewerAgentId: 'agent-review',
    targetKind: 'code', result, summary: `${stage} summary`, findings: [], round: 1, createdAt: '2026-01-02T00:00:00Z',
  })
  it('AC-001 两个 PASSED 阶段按阶段序出两张卡', () => {
    const t = ticket({ stages: [{ name: 'requirements', status: 'PASSED' }, { name: 'design', status: 'PASSED' }] })
    expect(deliveryCardsOf(workflow({ t })).map(card => card.stage)).toEqual(['requirements', 'design'])
  })
  it('AC-002 Ticket 级三态计数 3/1/1 与 3/5', () => {
    const t = ticket({
      stages: [{ name: 'requirements', status: 'PASSED' }],
      acceptance: [
        { acId: '1', text: '', status: 'met' }, { acId: '2', text: '', status: 'met' }, { acId: '3', text: '', status: 'met' },
        { acId: '4', text: '', status: 'unmet' }, { acId: '5', text: '', status: 'pending' },
      ],
    })
    const card = deliveryCardsOf(workflow({ t }))[0]
    expect(card.coverage).toMatchObject({ met: 3, unmet: 1, pending: 1, total: 5 })
  })
  it('AC-003 阶段结论取 ReviewView.result 的 NEEDS_FIX', () => {
    const t = ticket({ stages: [{ name: 'requirements', status: 'PASSED' }], latestDecision: 'PASS' })
    const detail = { reviews: [review('requirements', 'NEEDS_FIX')] } as TicketDetailView
    expect(deliveryCardsOf(workflow({ t }), detail)[0].review?.result).toBe('NEEDS_FIX')
  })
  it('identifies reviewer from its exact review assignment, not Session status or executor', () => {
    const t = ticket({ stages: [{ name: 'requirements', status: 'PASSED' }] })
    const task = workflow({ t, nodes: [{
      nodeId: 'requirements', kind: 'stage', stage: 'requirements', role: 'product', roleLabel: '需求',
      status: 'PASSED', title: '需求', summary: '', agentName: '需求执行员', artifacts: [], canOpenSession: false,
      attempts: [
        { assignmentId: 'a0', role: 'execute', roleLabel: '执行', agentId: 'worker', agentName: '需求执行员', status: 'SUCCEEDED', attempt: 1 },
        { assignmentId: 'a1', role: 'review', roleLabel: '审核', agentId: 'agent-review', agentName: '独立需求审核员', status: 'ENDED', attempt: 1 },
      ],
    }] })
    const detail = { reviews: [review('requirements', 'PASS')] } as TicketDetailView
    expect(deliveryCardsOf(task, detail)[0]).toMatchObject({ executor: '需求执行员', reviewer: '独立需求审核员' })
    expect(deliveryCardsOf(task)[0].reviewer).toBeUndefined()
  })
  it('falls back to the recorded reviewer id, never a different assignment', () => {
    const t = ticket({ stages: [{ name: 'requirements', status: 'PASSED' }] })
    const detail = { reviews: [review('requirements', 'PASS')] } as TicketDetailView
    expect(deliveryCardsOf(workflow({ t }), detail)[0].reviewer).toBe('agent-review')
  })
  it('does not attribute a different stage integration review to a requirement card', () => {
    const t = ticket({ stages: [{ name: 'requirements', status: 'PASSED' }, { name: 'delivery', status: 'PASSED' }] })
    const detail = { reviews: [{
      ...review('delivery', 'PASS'), targetKind: 'integration', coverage: [{ acId: 'AC1', status: 'covered' }],
    }] } as TicketDetailView
    const cards = deliveryCardsOf(workflow({ t }), detail)
    expect(cards[0].integrationCoverage).toBeUndefined()
    expect(cards[1].integrationCoverage).toBe('1/1')
  })
  it('AC-005 空 acceptance 为 0/0', () => {
    const t = ticket({ stages: [{ name: 'requirements', status: 'PASSED' }] })
    expect(acceptanceCount(t.acceptance)).toEqual({ met: 0, unmet: 0, pending: 0, total: 0 })
  })
})

describe('REQ-006 待决纳入判定', () => {
  const base = { ticketId: 't1', projectId: 'p1', title: '任务', pendingApprovals: 0, updatedAt: '2026-01-01T00:00:00Z' }
  it('AC-001 review 纳入且来源标签为任务', () => {
    const rows = pendingTodos([{ ...base, status: 'REVIEW', waitingOn: 'review' }], Date.parse('2026-01-01T00:00:00Z'), () => 'P1')
    expect(rows).toHaveLength(1)
    expect(rows[0].sourceLabel).toBe('任务')
    expect(rows[0].status).toBe('REVIEW')
    expect(rows[0].module).toBe('等你验收')
    expect(rows[0].actionLabel).toBe('查看验收')
  })
  it('projects lifecycle status separately from wait reason', () => {
    const row = pendingTodos([{ ...base, status: 'PAUSED', waitingOn: 'human' }], 0, () => 'P1')[0]
    expect(row.status).toBe('PAUSED')
    expect(row.module).toBe('等你恢复')
    expect(row.actionLabel).toBe('查看恢复条件')
    expect(pendingTodos([{ ...base, waitingOn: 'human' }], 0, () => 'P1')[0].status).toBe('')
  })
  it('AC-002 worker 不纳入', () => {
    expect(pendingTodos([{ ...base, waitingOn: 'worker' }], 0, () => 'P1')).toEqual([])
  })
  it('AC-003（项目推进新版契约）最近更新 30 小时前不冒充等待时长或实际超时', () => {
    const now = Date.parse('2026-01-02T06:00:00Z')
    const rows = pendingTodos([{ ...base, waitingOn: 'review' }], now, () => 'P1')
    expect(rows[0].atLabel).toContain('30 小时')
    expect(rows[0].atLabel).not.toContain('超时')
    expect(rows[0].atLabel).not.toContain('已等待')
    expect(rows[0].atLabel).toContain('按最近更新时间')
  })
  it('边界：同一 Ticket 只产一条；缺失时间不超时', () => {
    expect(pendingTodos([{ ...base, waitingOn: 'review', pendingApprovals: 2 }], 0, () => 'P1')).toHaveLength(1)
    expect(pendingTodos([{ ...base, updatedAt: 'bad', waitingOn: 'review' }], 0, () => 'P1')[0].atLabel).toContain('—')
  })
})

describe('REQ-007 审批事件计数', () => {
  const task = workflow()
  const detail = {
    approvals: [
      { approvalId: 'a1', ticketId: 't1', tool: 'git', operation: 'push', reason: 'r', status: 'pending', scope: 'once', createdAt: '2026-01-01T00:00:00Z' },
      { approvalId: 'a2', ticketId: 't1', tool: 'git', operation: 'merge', reason: 'r', status: 'approved', scope: 'once', createdAt: '2026-01-01T00:00:00Z' },
      { approvalId: 'a3', ticketId: 't1', tool: 'shell', operation: 'run', reason: 'r', status: 'rejected', scope: 'once', createdAt: '2026-01-01T00:00:00Z' },
    ],
    nodes: [], assignments: [], sessions: [], reports: [], reviews: [], mandates: [], deliverables: [], events: [], messages: [], notifications: [],
  } as unknown as TicketDetailView
  it('AC-001/002 审批 3 条从 delegation 分离', () => {
    const rows = buildFleetEvents(task, detail)
    expect(rows.filter(row => row.kind === 'approval')).toHaveLength(3)
    expect(rows.filter(row => row.kind === 'delegation')).toHaveLength(0)
  })
  it('AC-004 无审批时计数为 0', () => {
    expect(buildFleetEvents(workflow(), undefined).filter(row => row.kind === 'approval')).toHaveLength(0)
  })
})
