import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ApprovalView, EventView, PlanStep, TaskWorkflow, TicketDetailView, TicketView, WorkflowStats } from '../../src/superagent/shared/api.ts'
import type { CockpitTodo } from '../../src/shared/api.js'
import { NarrativeBar, DeliveryCards } from '../../src/superagent/client/collabView.tsx'
import { PlanSteps } from '../../src/superagent/client/TicketModal.tsx'
import { EventFilterChips, EventFooter, filterEventRows } from '../../src/superagent/client/fleet/PulseEvents.tsx'
import { TimelinePointPopover } from '../../src/superagent/client/fleet/PulseTimeline.tsx'
import { buildFleetTimeline, type FleetEventItem } from '../../src/superagent/client/fleet/fleetForest.ts'
import { openTicketTodo, TicketTodoButton } from '../../src/client/modules/Cockpit.tsx'

function ticket(extra: Partial<TicketView> = {}): TicketView {
  return {
    ticketId: 't1', projectId: 'p1', projectRoot: '/p1', title: '任务', goal: 'g', kind: 'feature', sourceKind: 'chat',
    status: 'IN_PROGRESS', stage: 'requirements', stages: [], acceptance: [], plan: [], autonomy: 'confirm', priority: 'P2',
    mode: 'async', attempt: 0, maxAttempts: 3, dependsOn: [], revision: 1, createdBy: 'u', createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z', links: [], importedStages: [], contextStatus: 'complete', contextMissing: [],
    ...extra,
  }
}
function workflow(extra: { t?: Partial<TicketView>; nodes?: TaskWorkflow['nodes']; stats?: WorkflowStats } = {}): TaskWorkflow {
  return {
    ticket: ticket(extra.t), nodes: extra.nodes ?? [], edges: [], currentStage: 'requirements', currentStageLabel: '需求',
    flowLabel: '需求', nextAction: { kind: 'continue', label: '继续' } as TaskWorkflow['nextAction'],
    context: { projectId: 'p1', ticketId: 't1', status: 'complete', missing: [], items: [] } as TaskWorkflow['context'],
    progress: { passed: 0, total: 6, percent: 0 }, stats: extra.stats ?? { stagesPassed: 0, stagesTotal: 6, participantAgents: 1, runningWorkers: 0 },
    pendingApprovals: 0, updatedAt: '2026-01-01T00:00:00Z', lastEvent: { at: '2026-01-01T00:00:00Z', type: 'progress', message: '正在改代码' },
  }
}
const noop = (): void => {}

describe('REQ-003 渲染级节流', () => {
  it('AC-004 第一条文案满 800ms 才被替换（组件使用 throttleStatusText）', () => {
    const task = workflow({ nodes: [{ nodeId: 'n1', kind: 'orchestrator', role: '主控', roleLabel: '主控', status: 'RUNNING', title: '', summary: '', artifacts: [], canOpenSession: false, activeRoleLabel: '执行' }] as TaskWorkflow['nodes'] })
    const props = { task, onOpenPlan: noop, onOpenSession: noop, onOpenDelivery: noop }
    const early = renderToStaticMarkup(React.createElement(NarrativeBar, { ...props, now: 400, throttleState: { text: '旧文案', changedAt: 0 } }))
    const late = renderToStaticMarkup(React.createElement(NarrativeBar, { ...props, now: 800, throttleState: { text: '旧文案', changedAt: 0 } }))
    expect(early).toContain('旧文案')
    expect(late).toContain('执行 · 正在改代码')
  })
})

describe('REQ-004 渲染级计划轨道', () => {
  const steps: PlanStep[] = [
    { id: 'a', title: '需求步骤', stage: 'requirements', agentId: 'a1', instruction: 'x', status: 'PASSED' },
    { id: 'b', title: '方案步骤', stage: 'design', agentId: 'a2', instruction: 'x', status: 'PENDING' },
    { id: 'c', title: '测试步骤', stage: 'testing', agentId: 'a3', instruction: 'x', status: 'PENDING' },
  ]
  it('AC-001 未来阶段未开始态、过去阶段保留已通过', () => {
    const html = renderToStaticMarkup(React.createElement(PlanSteps, { ticket: ticket({ plan: steps }) }))
    expect(html).toContain('需求步骤')
    expect(html).toContain('已通过')
    expect(html).toContain('方案步骤')
    expect(html).toContain('测试步骤')
    expect((html.match(/未开始/g) ?? []).length).toBeGreaterThanOrEqual(2)
  })
  it('AC-004 空计划时六个阶段格各显示本阶段无计划步骤', () => {
    const html = renderToStaticMarkup(React.createElement(PlanSteps, { ticket: ticket() }))
    expect((html.match(/本阶段无计划步骤/g) ?? []).length).toBe(6)
  })
})

describe('REQ-005 渲染级交付卡', () => {
  const t = ticket({
    stages: [{ name: 'requirements', status: 'PASSED' }],
    acceptance: [
      { acId: 'AC1', text: '第一条验收', status: 'met' }, { acId: 'AC2', text: '第二条验收', status: 'met' },
      { acId: 'AC3', text: '第三条验收', status: 'met' }, { acId: 'AC4', text: '第四条验收', status: 'unmet' },
      { acId: 'AC5', text: '第五条验收', status: 'pending' },
    ],
    links: [{ kind: 'requirement', id: 'R1', title: '需求产出' }],
  })
  it('AC-002/004 三态计数上屏且展开列出全部 acceptance 与 artifacts', () => {
    const task = workflow({
      t,
      nodes: [{ nodeId: 'n1', kind: 'stage', stage: 'requirements', role: 'execute', roleLabel: '需求', status: 'PASSED', title: '', summary: '', artifacts: [{ kind: 'requirement', id: 'R1', title: '需求产出' }], canOpenSession: false }] as TaskWorkflow['nodes'],
    })
    const html = renderToStaticMarkup(React.createElement(DeliveryCards, { task, defaultOpenAll: true }))
    expect(html).toContain('覆盖 3/5（Ticket 级）')
    expect(html).toContain('达标 3')
    expect(html).toContain('未达标 1')
    expect(html).toContain('待定 1')
    for (const acId of ['AC1', 'AC2', 'AC3', 'AC4', 'AC5']) expect(html).toContain(acId)
    expect(html).toContain('需求产出')
  })
})

describe('REQ-006 渲染/交互级待决', () => {
  const todo = { id: 't1', projectId: 'p1', title: '任务', source: 'ticket', sourceLabel: '任务', projectName: 'P1', module: '', status: '', priority: '', at: '', atLabel: '', section: 'cockpit' } as CockpitTodo
  it('AC-001 去处理先切项目再打开看板', async () => {
    const order: string[] = []
    await openTicketTodo(todo, {
      accessible: () => true,
      selectProject: async () => { order.push('select'); return undefined },
      open: async () => { order.push('open') },
      fail: () => { order.push('fail') },
    })
    expect(order).toEqual(['select', 'open'])
  })
  it('AC-004 项目不可访问时按钮禁用', () => {
    const html = renderToStaticMarkup(React.createElement(TicketTodoButton, { todo, accessible: false, onOpen: noop }))
    expect(html).toContain('disabled')
  })
})

describe('REQ-007 渲染/交互级审批筛选', () => {
  const rows = [
    { kind: 'approval', typeLabel: '审批', full: 'a' }, { kind: 'approval', typeLabel: '审批', full: 'b' },
    { kind: 'approval', typeLabel: '审批', full: 'c' }, ...Array.from({ length: 20 }, (_, i) => ({ kind: 'message' as const, typeLabel: '消息', full: `m${i}` })),
  ] as FleetEventItem[]
  it('AC-001 审批计数 3 上屏，AC-002 筛选行集 3/23 与页脚文案', () => {
    const chips = renderToStaticMarkup(React.createElement(EventFilterChips, {
      counts: { all: 23, message: 20, report: 0, delegation: 0, approval: 3 }, active: 'all', onSelect: noop,
    }))
    expect(chips).toContain('审批 3')
    const selected = filterEventRows(rows, 'approval', '', () => true)
    expect(selected).toHaveLength(3)
    const foot = renderToStaticMarkup(React.createElement(EventFooter, { filtered: 3, total: 23, hidden: 0, clipped: false, isFiltered: true }))
    expect(foot).toContain('已筛选 3/23')
  })
})

describe('REQ-008 渲染级全文浮层', () => {
  it('AC-003 浮层显示未截断全文', () => {
    const text = `长文${'字'.repeat(300)}`
    const task = workflow({
      nodes: [{ nodeId: 'n1', kind: 'stage', stage: 'development', role: 'execute', roleLabel: '开发', status: 'RUNNING', title: '', summary: '', artifacts: [], canOpenSession: false }] as TaskWorkflow['nodes'],
    })
    const detail = {
      approvals: [{ approvalId: 'a1', ticketId: 't1', tool: 'shell', operation: 'run', reason: text, status: 'pending', scope: 'once', createdAt: '2026-01-01T00:00:00Z' }] as ApprovalView[],
      events: [] as EventView[], messages: [], reports: [], reviews: [], mandates: [], deliverables: [], assignments: [], sessions: [], notifications: [],
    } as TicketDetailView
    const lane = buildFleetTimeline(task, detail)[0]
    const item = lane.items.find(row => row.kind === 'approval')!
    expect(item.full).toBe(`shell · ${text}`)
    const html = renderToStaticMarkup(React.createElement(TimelinePointPopover, { at: item.at, label: item.label, text: item.full ?? item.text }))
    expect(html).toContain(text)
  })
})
