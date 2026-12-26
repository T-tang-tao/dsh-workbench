import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AgentInspector } from '../../src/superagent/client/fleet/AgentInspector.tsx'
import { describe, expect, it } from 'vitest'
import { buildTaskWorkflow, type WorkflowInput } from '../../src/superagent/host/workflow.ts'
import { contextOf, importedStagesFor, nextActionFor } from '../../src/superagent/host/context.ts'
import type { AssignmentRecord, TicketRecord } from '../../src/superagent/host/schema.ts'
import type {
  AssignmentView, MessageView, ReportView, ReviewView, TicketDetailView, TicketView,
} from '../../src/superagent/shared/api.ts'
import type { SuperagentStore } from '../../src/superagent/client/store.ts'
import type { FleetEventItem, FleetWorkItem } from '../../src/superagent/client/fleet/fleetForest.ts'
import { buildFleetEvents, buildFleetForest, buildFleetWorkItems, fleetDetail } from '../../src/superagent/client/fleet/fleetForest.ts'
import { recentItems } from '../../src/superagent/client/model.ts'
import { narrativeOf } from '../../src/superagent/client/collab.ts'
import { buildPod } from '../../src/client/modules/agentCenter/agentCenterView.ts'
import {
  buildFleetFocus, focusMatchesEvent, focusMatchesWorkItem, focusSummary,
} from '../../src/superagent/client/fleet/focus.ts'

const ticket = (over: Partial<TicketRecord> = {}): TicketRecord => ({
  ticketId: 'SA-1', projectId: 'p', projectRoot: '/p', title: 't', goal: 'g', kind: 'requirement',
  sourceKind: 'workbench', status: 'IN_PROGRESS', stage: 'development',
  stages: [
    { name: 'analysis', status: 'PASSED' },
    { name: 'requirements', status: 'PASSED' },
    { name: 'design', status: 'PASSED' },
    { name: 'development', status: 'IN_PROGRESS' },
    { name: 'testing', status: 'PENDING' },
    { name: 'delivery', status: 'PENDING' },
  ],
  acceptance: [{ acId: 'AC-1', text: 'a', status: 'pending' }],
  plan: [
    { id: 'step-dev', title: '实现', stage: 'development', agentId: 'agent-developer', instruction: '写代码' },
    { id: 'step-test', title: '测试', stage: 'testing', agentId: 'agent-tester', instruction: '写测试' },
  ],
  autonomy: 'confirm', priority: 'P2', mode: 'async', attempt: 2, maxAttempts: 3, dependsOn: [],
  revision: 1, createdBy: 'orchestrator', createdAt: '2026-11-03T00:00:00.000Z',
  updatedAt: '2026-11-03T00:00:00.000Z', links: [],
  importedStages: importedStagesFor({ kind: 'requirement', id: 'REQ-1', title: '需求' }),
  ...over,
})

const assignment = (over: Partial<AssignmentRecord>): AssignmentRecord => ({
  assignmentId: 'asg-dev', ticketId: 'SA-1', agentId: 'agent-developer', stage: 'development',
  instruction: 'i', expectedOutput: 'o', status: 'RUNNING', sessionIds: ['s-dev'], currentSessionId: 's-dev',
  attempt: 1, createdAt: '2026-11-03T00:00:00.000Z', ...over,
})

const devAssignment = assignment({})
// 同一阶段还有一次审核 / 返工 Assignment：阶段聚焦必须一并覆盖，而不是只取最后一次。
const reviewAssignment = assignment({
  assignmentId: 'asg-review', agentId: 'agent-reviewer', sessionIds: ['s-review'],
  currentSessionId: 's-review', createdAt: '2026-11-03T01:00:00.000Z',
})
const designAssignment = assignment({
  assignmentId: 'asg-design', agentId: 'agent-architect', stage: 'design', sessionIds: ['s-design'],
  currentSessionId: 's-design',
})

function workflowOf(source: TicketRecord, assignments: AssignmentRecord[]) {
  const input: WorkflowInput = {
    ticket: source,
    view: source as unknown as TicketView,
    context: contextOf(source),
    nextAction: nextActionFor(source, contextOf(source)),
    pendingApprovals: 0,
    assignments, sessions: [], reports: [], deliverables: [], events: [], agents: [],
  }
  return buildTaskWorkflow(input)
}

const detailOf = (over: Partial<TicketDetailView> = {}): TicketDetailView => ({
  ticket: ticket() as unknown as TicketView,
  assignments: [
    devAssignment, reviewAssignment, designAssignment,
  ] as unknown as AssignmentView[],
  sessions: [], reports: [], reviews: [], mandates: [], approvals: [], deliverables: [],
  events: [], messages: [], notifications: [],
  ...over,
})

const messageOf = (over: Partial<MessageView>): MessageView => ({
  messageId: 'msg-1', ticketId: 'SA-1', form: 'progress', summary: 's',
  createdAt: '2026-11-03T02:00:00.000Z', ...over,
})

const reportOf = (over: Partial<ReportView>): ReportView => ({
  reportId: 'r-1', ticketId: 'SA-1', assignmentId: 'asg-dev', sessionId: 's-dev', state: 'ready',
  summary: 'done', evidence: [], deliverables: [], unresolved: [],
  createdAt: '2026-11-03T03:00:00.000Z', ...over,
})

const reviewOf = (over: Partial<ReviewView>): ReviewView => ({
  reviewId: 'v-1', ticketId: 'SA-1', assignmentId: 'asg-review', sessionId: 's-review',
  stage: 'development', reviewerAgentId: 'agent-reviewer', targetKind: 'code', result: 'PASS',
  summary: 'ok', findings: [], round: 1, createdAt: '2026-11-03T04:00:00.000Z', ...over,
})

describe('fleet focus mapping', () => {
  it('redacts the last event in task summaries without changing the original event', () => {
    const flow = workflowOf(ticket(), [devAssignment])
    flow.lastEvent = { at:'2026-11-03T02:00:00Z', type:'report.failed', message:String.raw`D:\private\notes.txt token=secret123 docs/requirements.yaml:12` }
    const projections = [recentItems(flow), narrativeOf(flow), buildPod(flow).lastActivity]
    for (const result of projections) {
      const displayed = JSON.stringify(result)
      expect(displayed).toContain('[REDACTED_PATH]')
      expect(displayed).not.toMatch(/private|secret123/)
    }
    expect(flow.lastEvent.message).toContain('secret123')
    const failure = buildPod({ ...flow, ticket: { ...flow.ticket, status:'FAILED', blockedReason: flow.lastEvent.message } })
    expect(JSON.stringify(failure.attention)).not.toMatch(/private|secret123/)

  })
  it('redacts event, message, report, review and approval bodies before clipping, without altering evidence or refs', () => {
    const sensitive = 'docs/requirements.yaml:12 ' + 'x'.repeat(125) + ' token=secret123 ' + String.raw`D:\private\notes.txt`
    const detail = detailOf({
      events:[{eventId:'event',ticketId:'SA-1',at:'2026-11-03T02:00:00Z',type:'report.failed',message:sensitive}],
      messages:[messageOf({ summary:sensitive, assignmentId:'asg-dev' })],
      reports:[reportOf({ summary:sensitive })], reviews:[reviewOf({ summary:sensitive })],
      approvals:[{approvalId:'approval',ticketId:'SA-1',tool:'git',operation:'push',reason:sensitive,status:'pending',scope:'once',createdAt:'2026-11-03T00:00:00Z'}],
    })
    const before = JSON.stringify(detail)
    const rows = buildFleetEvents(workflowOf(ticket(), [devAssignment]), detail).filter(row => row.kind !== 'delegation')
    expect(rows).toHaveLength(5)
    for (const row of rows) {
      expect(row.full).toContain('docs/requirements.yaml:12')
      expect(row.full).toContain('[REDACTED_PATH]')
      expect(row.full).toContain('[REDACTED]')
      expect(row.text + row.full).not.toMatch(/secret123|private/)
    }
    expect(rows.find(row=>row.id==='r-r-1')?.refs).toMatchObject({assignmentIds:['asg-dev'],sessionIds:['s-dev']})
    expect(JSON.stringify(detail)).toBe(before)
  })

  it('不做聚焦时不筛任何任务与记录', () => {
    const flow = workflowOf(ticket(), [devAssignment])
    const detail = detailOf()
    const focus = buildFleetFocus(flow, detail, null)
    expect(focus).toBeUndefined()
    expect(focusMatchesWorkItem(focus, buildFleetWorkItems(flow, detail)[0])).toBe(true)
    expect(focusMatchesEvent(focus, { id: 'x', seq: 1, at: '2026-11-03T00:00:00.000Z', kind: 'message', typeLabel: 't', text: '', full: '' })).toBe(true)
  })

  it('阶段节点聚焦覆盖该阶段的执行 + 审核 Assignment，而不是只按 ownerId 比较', () => {
    const flow = workflowOf(ticket(), [devAssignment, reviewAssignment, designAssignment])
    const detail = detailOf()
    const focus = buildFleetFocus(flow, detail, 'stage-development')
    expect(focus).toMatchObject({ baseNodeId: 'stage-development', stage: 'development', ticketLevel: false })
    expect(focus?.assignmentIds).toEqual(['asg-dev', 'asg-review'])
    expect(focus?.agentIds).toEqual(expect.arrayContaining(['agent-developer', 'agent-reviewer']))
    expect(focus?.sessionIds).toEqual(expect.arrayContaining(['s-dev', 's-review']))
    expect(focusSummary(focus!)).toBe('开发阶段')

    const items = buildFleetWorkItems(flow, detail)
    const visible = items.filter(item => focusMatchesWorkItem(focus, item))
    expect(visible.map(item => item.id)).toEqual(['step-dev'])
    expect(items.some(item => item.id === 'step-test')).toBe(true)
  })

  it('重试克隆节点归到基准节点，不产生第二个身份', () => {
    const flow = workflowOf(ticket(), [devAssignment, reviewAssignment])
    const detail = detailOf()
    const base = buildFleetFocus(flow, detail, 'stage-development')
    const retry = buildFleetFocus(flow, detail, 'stage-development#retry')
    expect(retry?.baseNodeId).toBe('stage-development')
    expect(retry?.nodeId).toBe('stage-development#retry')
    expect(retry?.assignmentIds).toEqual(base?.assignmentIds)
    expect(retry?.stage).toBe('development')
  })

  it('重试不派生第二张成员卡，只在原节点记录重试次数', () => {
    const flow = workflowOf(ticket(), [devAssignment, reviewAssignment])
    // fixture 的 ticket.attempt 为 2，workflow 会在当前阶段产生一条 retry 自环。
    expect(flow.edges.some(edge => edge.kind === 'retry')).toBe(true)
    const forest = buildFleetForest(flow)
    expect(forest.flat.some(item => item.nodeId.includes('#retry'))).toBe(false)
    const dev = forest.byId.get('stage-development')
    expect(dev?.retryLabels).toHaveLength(1)
    expect(dev?.retryLabels[0]).toContain('重试')
    expect(forest.byId.get('stage-testing')?.retryLabels).toEqual([])
  })

  it('主控节点聚焦到整个 Ticket：全部工作项与记录都算命中', () => {
    const flow = workflowOf(ticket(), [devAssignment, reviewAssignment, designAssignment])
    const detail = detailOf()
    const focus = buildFleetFocus(flow, detail, 'orchestrator')
    expect(focus?.ticketLevel).toBe(true)
    expect(focusSummary(focus!)).toBe('整个任务')
    for (const item of buildFleetWorkItems(flow, detail)) {
      expect(focusMatchesWorkItem(focus, item)).toBe(true)
    }
  })

  it('消息 / 汇报 / 审核行按结构化 refs 命中聚焦阶段', () => {
    const detail = detailOf({
      messages: [messageOf({ messageId: 'msg-dev', assignmentId: 'asg-dev' })],
      reports: [
        reportOf({ reportId: 'r-dev', assignmentId: 'asg-dev', sessionId: 's-dev' }),
        reportOf({
          reportId: 'r-design', assignmentId: 'asg-design', sessionId: 's-design',
          createdAt: '2026-11-03T05:00:00.000Z',
        }),
      ],
      reviews: [reviewOf({})],
    })
    const flow = workflowOf(ticket(), [devAssignment, reviewAssignment, designAssignment])
    const rows = buildFleetEvents(flow, detail)
    const focus = buildFleetFocus(flow, detail, 'stage-development')
    const visible = rows.filter(row => focusMatchesEvent(focus, row)).map(row => row.id)
    expect(visible).toContain('m-msg-dev')
    expect(visible).toContain('r-r-dev')
    expect(visible).toContain('v-v-1')
    expect(visible).not.toContain('r-r-design')
  })

  it('不再用正文包含节点 ID 来判断关联：跨 ticket / 无归属的行不会误命中', () => {
    const flow = workflowOf(ticket(), [devAssignment])
    const detail = detailOf()
    const focus = buildFleetFocus(flow, detail, 'stage-development')
    const foreign: FleetEventItem = {
      id: 'r-foreign', seq: 9, at: '2026-11-03T00:00:00.000Z', kind: 'report', typeLabel: '汇报 · ready',
      text: 'stage-development 的记录', full: '正文里恰好出现 stage-development',
      refs: { sessionIds: ['s-other'], assignmentIds: ['asg-other'] },
    }
    expect(focusMatchesEvent(focus, foreign)).toBe(false)

    const textOnly: FleetEventItem = {
      id: 'e-text', seq: 10, at: '2026-11-03T00:00:00.000Z', kind: 'message', typeLabel: 'event',
      text: 'stage-development', full: 'stage-development',
    }
    expect(focusMatchesEvent(focus, textOnly)).toBe(false)
  })

  it('协作任务卡上的成员聚焦被当作 Agent 身份处理，不返回空结果', () => {
    const flow = workflowOf(ticket(), [devAssignment, designAssignment])
    const detail = detailOf()
    const focus = buildFleetFocus(flow, detail, 'agent-developer')
    expect(focus).toMatchObject({ ticketLevel: false, agentIds: ['agent-developer'] })
    const visible: FleetWorkItem[] = buildFleetWorkItems(flow, detail)
      .filter(item => focusMatchesWorkItem(focus, item))
    expect(visible.map(item => item.id)).toEqual(['step-dev'])
  })
})


describe('fleet ticket detail isolation', () => {
  it('does not reuse a previous ticket snapshot while the next ticket detail is loading', () => {
    let detail = detailOf()
    const store = { snapshot: () => ({ detail }) } as SuperagentStore
    const first = detail.ticket.ticketId
    const next = first + '-next'

    expect(fleetDetail(store, first)).toBe(detail)
    expect(fleetDetail(store, next)).toBeUndefined()

    detail = { ...detail, ticket: { ...detail.ticket, ticketId: next } }
    expect(fleetDetail(store, next)).toBe(detail)
    expect(fleetDetail(store, first)).toBeUndefined()
  })
})

it('shows expected outputs and only evidence and results for the selected workflow node', () => {
  const testAssignment = assignment({ assignmentId: 'asg-test', stage: 'testing', currentSessionId: 's-test', sessionIds: ['s-test'] })
  const flow = workflowOf(ticket(), [devAssignment, testAssignment])
  const detail = detailOf({
    assignments: [{ ...devAssignment, expectedOutput: '待办功能代码' }, testAssignment] as unknown as AssignmentView[],
    reports: [
      reportOf({ summary: '开发产物', evidence: [{ acId: 'AC-1', kind: 'file', locator: 'src/todo.ts', note: '' }] }),
      reportOf({ reportId: 'r-other', ticketId: 'SA-OTHER', summary: '不相关任务结果' }),
      reportOf({ reportId: 'r-test', assignmentId: 'asg-test', sessionId: 's-test', summary: '其他阶段结果', evidence: [{ acId: 'AC-1', kind: 'file', locator: 'tests/test-only.ts', note: '' }] }),
    ],
  })
  const store = { snapshot: () => ({ detail }) } as unknown as SuperagentStore
  const forest = buildFleetForest(flow)
  const node = flow.nodes.find(item => item.stage === 'development')!
  const ui = renderToStaticMarkup(React.createElement(AgentInspector, {
    task: flow, store, forest, node, onFocus: () => {}, selectedNodeId: node.nodeId,
  }))
  expect(ui).toContain('待办功能代码')
  expect(ui).toContain('开发产物')
  expect(ui).toContain('src/todo.ts')
  expect(ui).not.toMatch(/其他阶段结果|不相关任务结果|tests\/test-only/u)
})
