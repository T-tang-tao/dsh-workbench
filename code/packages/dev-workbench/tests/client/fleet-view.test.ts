import { describe, expect, it } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { BoardView, TaskWorkflow, TicketView, WorkflowNode } from '../../src/shared/api.js'
import type { AgentCenterBoard } from '../../src/client/agentCenter.js'
import {
  FLEET_TASK_LIMIT, fleetGraph, fleetNodeIds, fleetProjectView, fleetProjects, fleetStageNodes, fleetTaskView, fleetTotals,
} from '../../src/client/fleetView.js'
import { FleetBoard, FleetList } from '../../src/client/modules/FleetBoard.js'
import type { ModuleProps } from '../../src/client/ui.js'

function ticket(patch: Partial<TicketView> & Pick<TicketView, 'ticketId' | 'title'>): TicketView {
  return {
    projectId: 'demo',
    projectRoot: 'H:/demo',
    goal: '目标',
    kind: 'requirement',
    sourceKind: 'requirement',
    status: 'IN_PROGRESS',
    stage: 'development',
    stages: [],
    acceptance: [],
    plan: [],
    autonomy: 'confirm',
    priority: 'P1',
    mode: 'async',
    attempt: 1,
    maxAttempts: 3,
    dependsOn: [],
    revision: 1,
    createdBy: 'user',
    createdAt: '2026-11-20T09:00:00+08:00',
    updatedAt: '2026-11-24T10:00:00+08:00',
    links: [],
    importedStages: [],
    contextStatus: 'ready',
    contextMissing: [],
    ...patch,
  }
}

function node(patch: Partial<WorkflowNode> & Pick<WorkflowNode, 'nodeId' | 'stage' | 'status'>): WorkflowNode {
  return {
    kind: 'stage',
    role: 'execute',
    roleLabel: '执行',
    title: '阶段',
    summary: '',
    artifacts: [],
    canOpenSession: false,
    ...patch,
  }
}

function task(patch: {
  ticket: TicketView
  nodes?: WorkflowNode[]
  passed?: number
  total?: number
  participants?: number
  pendingApprovals?: number
}): TaskWorkflow {
  return {
    ticket: patch.ticket,
    nodes: patch.nodes ?? [],
    edges: [],
    currentStage: patch.ticket.stage,
    currentStageLabel: '开发',
    flowLabel: '',
    nextAction: { kind: 'none', label: '' },
    context: { status: 'ready', importedStages: [] },
    progress: { passed: patch.passed ?? 0, total: patch.total ?? 6, percent: 0 },
    stats: { stagesPassed: patch.passed ?? 0, stagesTotal: patch.total ?? 6, participantAgents: patch.participants ?? 1, runningWorkers: 0 },
    pendingApprovals: patch.pendingApprovals ?? 0,
    updatedAt: patch.ticket.updatedAt,
  }
}

function board(autonomy: BoardView['autonomy'] = 'confirm'): BoardView {
  return {
    project: { id: 'demo', name: '开发工作台（自测）', projectRoot: 'H:/demo' },
    autonomy,
    tickets: [],
    stats: { total: 0, running: 0, queued: 0, review: 0, blocked: 0, paused: 0, completed: 0, attention: 0 },
    health: { workers: 1, maxWorkers: 1, queue: 0, effectsPending: 0, effectsFailed: 0 },
    orchestratorSessionId: 'sa-orchestrator-demo',
    revision: 7,
    updatedAt: '2026-11-24T10:00:00+08:00',
    tasks: [],
  }
}

function row(id: string, name: string, tasks: TaskWorkflow[], error?: string): AgentCenterBoard {
  return error
    ? { project: { id, name, projectRoot: `H:/${id}` }, error }
    : { project: { id, name, projectRoot: `H:/${id}` }, board: board(), tasks }
}

describe('fleet task projection', () => {
  it('keeps board wording and exposes requirement, session and bucket', () => {
    const view = fleetTaskView(task({
      ticket: ticket({
        ticketId: 'SA-1', title: '需求 REQ-026 的实现', status: 'REVIEW',
        links: [{ kind: 'requirement', id: 'DEV_WORKBENCH-REQ-026', title: 'Agent 中心' }],
        blockedReason: '缺少证据',
      }),
      nodes: [node({ nodeId: 'n1', stage: 'development', status: 'PASSED', sessionId: 'sess-1', agentName: '开发 Agent' })],
      passed: 3, participants: 2, pendingApprovals: 1,
    }))
    expect(view.ticketId).toBe('SA-1')
    expect(view.bucket).toBe('review')
    expect(view.requirement).toEqual({ id: 'DEV_WORKBENCH-REQ-026', title: 'Agent 中心' })
    expect(view.sessionId).toBe('sess-1')
    expect(view.progress).toEqual({ passed: 3, total: 6, percent: 0 })
    expect(view.participants).toBe(2)
    expect(view.pendingApprovals).toBe(1)
    expect(view.blockedReason).toBe('缺少证据')
  })

  it('groups tickets by the same buckets as the board', () => {
    expect(fleetTaskView(task({ ticket: ticket({ ticketId: 'a', title: 'a', status: 'PAUSED' }) })).bucket).toBe('review')
    expect(fleetTaskView(task({ ticket: ticket({ ticketId: 'b', title: 'b', status: 'BLOCKED' }) })).bucket).toBe('blocked')
    expect(fleetTaskView(task({ ticket: ticket({ ticketId: 'c', title: 'c', status: 'COMPLETED' }) })).bucket).toBe('done')
    expect(fleetTaskView(task({ ticket: ticket({ ticketId: 'd', title: 'd', status: 'ASSIGNED' }) })).bucket).toBe('running')
  })
})

describe('fleet project projection', () => {
  const review = task({ ticket: ticket({ ticketId: 'r1', title: '等你验收', status: 'REVIEW', updatedAt: '2026-11-24T09:00:00+08:00' }) })
  const runningOld = task({ ticket: ticket({ ticketId: 'w1', title: '早一点运行', status: 'IN_PROGRESS', updatedAt: '2026-11-23T09:00:00+08:00' }) })
  const runningNew = task({ ticket: ticket({ ticketId: 'w2', title: '晚一点运行', status: 'IN_PROGRESS', updatedAt: '2026-11-24T11:00:00+08:00' }) })

  it('orders by bucket then by updatedAt and counts totals', () => {
    const view = fleetProjectView(row('demo', '开发工作台（自测）', [runningOld, review, runningNew]))
    expect(view.tasks.map(item => item.ticketId)).toEqual(['r1', 'w2', 'w1'])
    expect(view.totals).toMatchObject({ tasks: 3, review: 1, running: 2, blocked: 0, done: 0 })
    expect(view.autonomy).toBe('confirm')
    expect(view.revision).toBe(7)
  })

  it('filters by keyword across title, type and requirement', () => {
    const withReq = task({ ticket: ticket({ ticketId: 'r2', title: '补证据', links: [{ kind: 'requirement', id: 'REQ-9', title: '审计' }] }) })
    expect(fleetProjectView(row('demo', 'demo', [review, withReq]), 'REQ-9').tasks.map(item => item.ticketId)).toEqual(['r2'])
    expect(fleetProjectView(row('demo', 'demo', [review, withReq]), '不存在').tasks).toHaveLength(0)
  })

  it('keeps failed projects separate from totals', () => {
    const view = fleetProjectView(row('bad', '坏项目', [], 'board 读取失败'))
    expect(view.error).toBe('board 读取失败')
    expect(view.tasks).toHaveLength(0)
    const totals = fleetTotals([row('demo', 'demo', [review, runningNew]), row('bad', '坏项目', [], 'board 读取失败')])
    expect(totals).toMatchObject({ projects: 2, failedProjects: 1, tasks: 2, review: 1, running: 1 })
  })

  it('truncates at the task limit and reports the hidden count', () => {
    const many = Array.from({ length: FLEET_TASK_LIMIT + 2 }, (_, index) => task({ ticket: ticket({ ticketId: `t${index}`, title: `任务 ${index}` }) }))
    const view = fleetProjectView(row('demo', 'demo', many))
    expect(view.tasks).toHaveLength(FLEET_TASK_LIMIT)
    expect(view.hiddenTasks).toBe(2)
  })

  it('ranks projects with pending review first and sorts by name otherwise', () => {
    const projects = fleetProjects([
      row('idle', '空项目', []),
      row('busy', '进行中项目', [runningNew]),
      row('review', '待处理项目', [review]),
    ])
    expect(projects.map(project => project.projectId)).toEqual(['review', 'busy', 'idle'])
  })
})

describe('fleet collaboration graph', () => {
  const workflow = task({
    ticket: ticket({ ticketId: 'SA-9', title: '需求实现', status: 'IN_PROGRESS' }),
    nodes: [
      node({ nodeId: 'orchestrator', kind: 'orchestrator', stage: 'analysis', status: 'IN_PROGRESS' }),
      node({ nodeId: 'n1', stage: 'requirements', status: 'PASSED', agentName: '产品 Agent', sessionId: 's1', attempt: 2, artifacts: [{ kind: 'requirement', id: 'REQ-1', title: '需求' }] }),
      node({ nodeId: 'n2', stage: 'requirements', status: 'PASSED', agentName: '产品 Agent' }),
      node({ nodeId: 'n3', stage: 'development', status: 'IN_PROGRESS', agentName: '开发 Agent', sessionId: 's2' }),
    ],
    passed: 2,
  })

  it('builds six stage nodes with deduped agents and summaries', () => {
    const stages = fleetStageNodes(workflow)
    expect(stages).toHaveLength(6)
    expect(stages.map(stage => stage.stage)).toEqual(['analysis', 'requirements', 'design', 'development', 'testing', 'delivery'])
    const requirements = stages.find(stage => stage.stage === 'requirements')!
    expect(requirements.agents).toEqual(['产品 Agent'])
    expect(requirements.artifacts).toBe(1)
    expect(requirements.summary).toContain('第 2 次尝试')
    expect(requirements.sessionId).toBe('s1')
    expect(stages.find(stage => stage.stage === 'development')!.sessionId).toBe('s2')
  })

  it('links the ticket card to every stage and only to existing nodes', () => {
    const graph = fleetGraph(workflow)
    const ids = fleetNodeIds(graph)
    expect(graph.links).toHaveLength(6)
    for (const link of graph.links) {
      expect(link.from).toBe('SA-9')
      expect(ids).toContain(link.to)
    }
    expect(graph.hasSession).toBe(true)
  })
})

describe('fleet board views', () => {
  const props = { services: {} } as unknown as ModuleProps

  it('degrades when the SuperAgent service is absent', () => {
    const html = renderToStaticMarkup(React.createElement(FleetBoard, props))
    expect(html).toContain('SuperAgent 服务未加载')
    expect(html).toContain('打开 SuperAgent 看板')
  })

  it('renders the loading state before the first response', () => {
    const withService = { services: { agentCenter: { boards: async () => [] } } } as unknown as ModuleProps
    const html = renderToStaticMarkup(React.createElement(FleetBoard, withService))
    expect(html).toContain('正在读取全部项目看板')
  })

  it('renders the list view with tasks and failed projects', () => {
    const review = fleetTaskView(task({ ticket: ticket({ ticketId: 'r1', title: '等你验收', status: 'REVIEW' }) }))
    const html = renderToStaticMarkup(React.createElement(FleetList, {
      projects: [
        { ...fleetProjectView(row('demo', '开发工作台（自测）', [])), tasks: [review], totals: { tasks: 1, review: 1, running: 0, blocked: 0, done: 0, pendingApprovals: 0 } },
        fleetProjectView(row('bad', '坏项目', [], 'board 读取失败')),
      ],
      onOpenBoard: () => {},
    }))
    expect(html).toContain('等你验收')
    expect(html).toContain('待你处理')
    expect(html).toContain('暂不可用：board 读取失败')
    expect(html).toContain('打开看板')
  })
})
