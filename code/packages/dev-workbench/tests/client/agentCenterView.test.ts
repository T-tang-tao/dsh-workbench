import { describe, expect, it } from 'vitest'
import {
  activityBucket, activityCounts, activityGroups, activityStageGroups, acceptanceSummary, buildDependencies, buildPod, buildPodGraph,
  dependencyNeighborhood, scenarioTaskScope, EMPTY_ACTIVITY_FILTER, EMPTY_HISTORY_FILTER, filterActivityTasks, historyCounts, historyRows,
  mergeWorkspaceHealth, overviewSort, participantsOf, projectNeedsHuman, summarizeProject, type ProjectFleetSummary,
} from '../../src/client/modules/agentCenter/agentCenterView.js'
import type {
  BoardStats, BoardTicketView, BoardView, ProjectOption, StageName, TaskWorkflow, TicketStatus, TicketView,
  WorkflowAttempt, WorkflowNode,
} from '../../src/superagent/shared/api.ts'

const project = (id = 'p1', name = '项目一'): ProjectOption => ({ id, name, projectRoot: `H:/${id}` })

function ticket(patch: Partial<TicketView> & Pick<TicketView, 'ticketId' | 'title'>): TicketView {
  return {
    projectId: 'p1',
    projectRoot: 'H:/p1',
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
    createdAt: '2026-11-24T09:00:00+08:00',
    updatedAt: '2026-11-24T10:00:00+08:00',
    links: [],
    importedStages: [],
    contextStatus: 'complete',
    contextMissing: [],
    ...patch,
  }
}

function attempt(patch: Partial<WorkflowAttempt> & Pick<WorkflowAttempt, 'assignmentId' | 'agentId' | 'status'>): WorkflowAttempt {
  return { roleLabel: '开发', attempt: 1, ...patch }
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

function task(patch: { ticket: TicketView; nodes?: WorkflowNode[]; edges?: TaskWorkflow['edges']; pendingApprovals?: number }): TaskWorkflow {
  return {
    ticket: patch.ticket,
    nodes: patch.nodes ?? [],
    edges: patch.edges ?? [],
    currentStage: patch.ticket.stage,
    currentStageLabel: '开发',
    flowLabel: '',
    nextAction: { kind: 'none', label: '无下一步' },
    context: { status: 'complete', importedStages: [], requirements: [], missing: [], stale: [], canContinue: true },
    progress: { passed: 0, total: 6, percent: 0 },
    stats: { stagesPassed: 0, stagesTotal: 6, participantAgents: 0, runningWorkers: 0 },
    pendingApprovals: patch.pendingApprovals ?? 0,
    updatedAt: patch.ticket.updatedAt,
  }
}

function boardTicket(patch: { ticket: TicketView; activeAgent?: BoardTicketView['activeAgent']; queuePosition?: number; pendingApprovals?: number }): BoardTicketView {
  return {
    ticket: patch.ticket,
    progress: { passed: 0, total: 6, percent: 0 },
    pendingApprovals: patch.pendingApprovals ?? 0,
    ...(patch.activeAgent ? { activeAgent: patch.activeAgent } : {}),
    ...(patch.queuePosition !== undefined ? { queuePosition: patch.queuePosition } : {}),
  }
}

function stats(patch: Partial<BoardStats> = {}): BoardStats {
  return { total: 0, running: 0, queued: 0, review: 0, blocked: 0, paused: 0, completed: 0, attention: 0, ...patch }
}

function board(patch: { tickets?: BoardTicketView[]; stats?: BoardStats; workers?: number; maxWorkers?: number; queue?: number; effectsFailed?: number; updatedAt?: string } = {}): BoardView {
  return {
    project: project(),
    autonomy: 'confirm',
    tickets: patch.tickets ?? [],
    stats: patch.stats ?? stats(),
    health: {
      workers: patch.workers ?? 0,
      maxWorkers: patch.maxWorkers ?? 1,
      queue: patch.queue ?? 0,
      effectsPending: 0,
      effectsFailed: patch.effectsFailed ?? 0,
    },
    orchestratorSessionId: 'sa-orchestrator-p1',
    revision: 3,
    updatedAt: patch.updatedAt ?? '2026-11-24T10:00:00+08:00',
    tasks: [],
  }
}

function summaryRow(id: string, patch: { board?: BoardView; error?: string; stale?: boolean; name?: string } = {}): ProjectFleetSummary {
  return {
    project: project(id, patch.name ?? id),
    ...(patch.board ? { board: patch.board } : {}),
    ...(patch.error ? { error: patch.error } : {}),
    ...(patch.stale ? { stale: patch.stale } : {}),
  }
}

describe('project summary and global health', () => {
  it('separates verified human work from project and delivery health', () => {
    const failed = boardTicket({ ticket: ticket({ ticketId: 'T-failed', title: '等待重试', status: 'FAILED' }) })
    const approval = boardTicket({ ticket: ticket({ ticketId: 'T-approval', title: '等待审批' }), pendingApprovals: 1 })
    const pending = board({ stats: stats({ total: 1, paused: 1, attention: 1 }) })

    expect(projectNeedsHuman(summarizeProject(summaryRow('paused', { board: pending })))).toBe(true)
    expect(projectNeedsHuman(summarizeProject(summaryRow('failed', { board: board({ tickets: [failed], stats: stats({ total: 1 }) }) })))).toBe(true)
    expect(projectNeedsHuman(summarizeProject(summaryRow('approval', { board: board({ tickets: [approval], stats: stats({ total: 1 }) }) })))).toBe(true)
    expect(projectNeedsHuman(summarizeProject(summaryRow('unavailable', { error: 'offline' })))).toBe(false)
    expect(projectNeedsHuman(summarizeProject(summaryRow('stale', { board: pending, stale: true })))).toBe(false)
    expect(projectNeedsHuman(summarizeProject(summaryRow('delivery', { board: board({ effectsFailed: 2 }) })))).toBe(false)
  })
  it('derives failed/cancelled/ready separately and keeps active as total minus terminal success/cancel', () => {
    const tickets = [
      boardTicket({ ticket: ticket({ ticketId: 'T-1', title: '完成', status: 'COMPLETED' }) }),
      boardTicket({ ticket: ticket({ ticketId: 'T-2', title: '取消', status: 'CANCELLED' }) }),
      boardTicket({ ticket: ticket({ ticketId: 'T-3', title: '失败', status: 'FAILED' }) }),
      boardTicket({ ticket: ticket({ ticketId: 'T-4', title: '待启动', status: 'READY' }) }),
      boardTicket({ ticket: ticket({ ticketId: 'T-5', title: '待验收', status: 'REVIEW' }) }),
    ]
    const view = summarizeProject(summaryRow('p1', {
      board: board({ tickets, stats: stats({ total: 5, review: 1, completed: 1, attention: 1 }) }),
    }))
    expect(view.counts).toBeDefined()
    expect(view.counts).toMatchObject({ total: 5, completed: 1, cancelled: 1, failed: 1, ready: 1, active: 3, attention: 1 })
    // 失败是活动集合的一部分（待处理异常），不是“已完成”。
    expect(view.counts!.active).toBe(3)
    expect(view.level).toBe('bad')
    expect(view.reasons.join('；')).toContain('1 个需求失败')
    expect(view.reasons.join('；')).toContain('1 个需求待人工处理')
    // 跨项目检索使用同一份只读投影：任一 Ticket 标题/编号都能命中项目。
    expect(view.searchText).toContain('待启动')
    expect(view.searchText).toContain('T-4')
  })

  it('keeps unreadable projects unknown instead of zero and lists the error as reason', () => {
    const view = summarizeProject(summaryRow('p1', { error: '目录不可读' }))
    expect(view.level).toBe('unknown')
    expect(view.counts).toBeUndefined()
    expect(view.reasons).toEqual(['目录不可读'])
  })

  it('does not sum global worker slots across projects', () => {
    const first = summarizeProject(summaryRow('p1', { board: board({ workers: 1, maxWorkers: 1, queue: 2 }) }))
    const second = summarizeProject(summaryRow('p2', { board: board({ workers: 1, maxWorkers: 1, queue: 3, effectsFailed: 2 }) }))
    const health = mergeWorkspaceHealth([first, second])
    expect(health.runningSlots).toBe(1)
    expect(health.maxSlots).toBe(1)
    // queue 是项目级，可以相加；effects 与 workers 是全局值，只取一次。
    expect(health.queue).toBe(5)
    expect(health.effectsFailed).toBe(2)
  })

  it('keeps occupied slots distinct from active workers and never adds global occupancy per project', () => {
    const occupied = { ...board({ workers: 0, queue: 1 }), health: { ...board().health!, occupiedWorkers: 1 } }
    const health = mergeWorkspaceHealth([summarizeProject(summaryRow('p1',{ board: occupied })), summarizeProject(summaryRow('p2',{ board: occupied }))])
    expect(health).toMatchObject({ runningSlots: 0, occupiedSlots: 1, maxSlots: 1, workerMismatch: false })
  })
  it('flags mismatched worker reports and failed projects without writing zeros', () => {
    const first = summarizeProject(summaryRow('p1', { board: board({ workers: 1 }) }))
    const broken = summarizeProject(summaryRow('p2', { error: '暂停' }))
    const second = summarizeProject(summaryRow('p3', { board: board({ workers: 2 }) }))
    const health = mergeWorkspaceHealth([first, broken, second])
    expect(health.failedProjects).toBe(1)
    expect(health.projects).toBe(3)
    expect(health.workerMismatch).toBe(true)
  })

  it('orders risk-first and supports recent/name sorts', () => {
    const bad = summarizeProject(summaryRow('p1', { name: 'b', board: board({ stats: stats({ total: 1, blocked: 1, attention: 1 }) }) }))
    const attention = summarizeProject(summaryRow('p2', { name: 'a', board: board({ stats: stats({ total: 1, review: 1, attention: 1 }) }) }))
    const normal = summarizeProject(summaryRow('p3', { name: 'c', board: board({ stats: stats({ total: 1 }) }) }))
    expect(overviewSort([normal, attention, bad]).map(view => view.projectId)).toEqual(['p1', 'p2', 'p3'])
    expect(overviewSort([bad, normal, attention], 'name').map(view => view.name)).toEqual(['a', 'b', 'c'])
    expect(overviewSort([bad, normal, attention], 'favorite', ['p3']).map(view => view.projectId)).toEqual(['p3', 'p1', 'p2'])
  })

  it('exposes the current work item with the real active agent', () => {
    const running = ticket({ ticketId: 'T-1', title: '正在开发', status: 'IN_PROGRESS', stage: 'development' })
    const view = summarizeProject(summaryRow('p1', {
      board: board({
        tickets: [boardTicket({ ticket: running, activeAgent: { agentId: 'agent-dev', name: '开发 Agent', sessionId: 's1', startedAt: '2026-11-24T09:30:00+08:00' } })],
        stats: stats({ total: 1, running: 1 }),
      }),
    }))
    expect(view.current).toMatchObject({ ticketId: 'T-1', title: '正在开发', agentName: '开发 Agent', sessionId: 's1', stageLabel: '开发' })
  })
})

describe('activity buckets and groups', () => {
  it('separates queued REVIEW/READY from unqueued READY and terminal states', () => {
    expect(activityBucket(ticket({ ticketId: 'A', title: 'a', status: 'REVIEW', queuedAt: '2026-11-24T10:00:00+08:00' }))).toBe('queued')
    expect(activityBucket(ticket({ ticketId: 'B', title: 'b', status: 'READY', waitingOn: 'queue' }))).toBe('queued')
    expect(activityBucket(ticket({ ticketId: 'C', title: 'c', status: 'READY' }))).toBe('ready')
    expect(activityBucket(ticket({ ticketId: 'D', title: 'd', status: 'PAUSED' }))).toBe('paused')
    expect(activityBucket(ticket({ ticketId: 'E', title: 'e', status: 'FAILED' }))).toBe('attention')
    expect(activityBucket(ticket({ ticketId: 'F', title: 'f', status: 'COMPLETED' }))).toBe('history')
    expect(activityBucket(ticket({ ticketId: 'G', title: 'g', status: 'CANCELLED' }))).toBe('history')
  })

  it('separates unknown, pre-dispatch, assigned and executing tickets', () => {
    expect(activityBucket(ticket({ ticketId:'unknown', title:'u', status:'FUTURE_STATE' as never }))).toBe('unknown')
    expect(activityBucket(ticket({ ticketId:'unknown', title:'u', status:'FUTURE_STATE' as never, queuedAt:'x' }))).toBe('unknown')
    expect(activityBucket(ticket({ ticketId:'failed',title:'f',status:'FAILED',queuedAt:'x' }))).toBe('attention')
    expect(activityBucket(ticket({ ticketId:'created', title:'c',status:'CREATED' }))).toBe('planning')
    expect(activityBucket(ticket({ ticketId:'assigned', title:'a',status:'ASSIGNED' }))).toBe('queued')
    expect(activityBucket(ticket({ ticketId:'no-worker',title:'n',status:'IN_PROGRESS' }))).toBe('unknown')
    expect(activityBucket(ticket({ ticketId:'active',title:'x',status:'IN_PROGRESS',activeAssignmentId:'asg' }))).toBe('running')
    const pod = buildPod(task({ ticket: ticket({ ticketId:'unknown',title:'u',status:'FUTURE_STATE' as never }) }))
    expect(pod.statusLabel).toContain('状态待核实')
  })

  it('keeps completed/cancelled out of the canvas, keeps failed in attention and folds READY', () => {
    const tasks = [
      task({ ticket: ticket({ ticketId: 'done', title: '完成', status: 'COMPLETED' }) }),
      task({ ticket: ticket({ ticketId: 'cancel', title: '取消', status: 'CANCELLED' }) }),
      task({ ticket: ticket({ ticketId: 'fail', title: '失败', status: 'FAILED' }) }),
      task({ ticket: ticket({ ticketId: 'ready', title: '待启动', status: 'READY' }) }),
      task({ ticket: ticket({ ticketId: 'run', title: '进行中', status: 'IN_PROGRESS', activeAssignmentId: 'asg-run' }) }),
    ]
    const groups = activityGroups(tasks)
    expect(groups.map(group => group.bucket)).toEqual(['attention', 'running', 'ready'])
    expect(groups.find(group => group.bucket === 'ready')).toMatchObject({ count: 1, collapsedByDefault: true })
    expect(activityCounts(tasks)).toMatchObject({ attention: 1, running: 1, ready: 1, history: 2 })
    expect(filterActivityTasks(tasks).map(item => item.ticket.ticketId)).not.toContain('done')
  })

  it('filters by status/stage/agent only from real attempts and onlyMine includes context/approval', () => {
    const withAgent = task({
      ticket: ticket({ ticketId: 'A', title: '开发任务', status: 'IN_PROGRESS', stage: 'development' }),
      nodes: [node({ nodeId: 'n1', stage: 'development', status: 'RUNNING', attempts: [attempt({ assignmentId: 'a1', agentId: 'agent-dev', agentName: '开发 Agent', status: 'RUNNING', sessionId: 's1' })] })],
    })
    const needsContext = task({
      ticket: ticket({ ticketId: 'B', title: '缺上下文', status: 'BLOCKED', contextStatus: 'missing', contextMissing: ['方案'] }),
      context: { status: 'missing', importedStages: [], requirements: [], missing: ['方案'], stale: [], canContinue: false },
    })
    expect(filterActivityTasks([withAgent, needsContext], { ...EMPTY_ACTIVITY_FILTER, agentId: 'agent-dev' }).map(item => item.ticket.ticketId)).toEqual(['A'])
    expect(filterActivityTasks([withAgent, needsContext], { ...EMPTY_ACTIVITY_FILTER, status: 'BLOCKED' }).map(item => item.ticket.ticketId)).toEqual(['B'])
    expect(filterActivityTasks([withAgent, needsContext], { ...EMPTY_ACTIVITY_FILTER, onlyMine: true }).map(item => item.ticket.ticketId)).toEqual(['B'])
  })

  it('keeps paused and explicitly waiting-to-start tickets in the human filter without queued/history tickets', () => {
    const items = [task({ticket:ticket({ticketId:'p',title:'paused',status:'PAUSED',waitingOn:'human'})}),task({ticket:ticket({ticketId:'r',title:'ready',status:'READY',waitingOn:'start'})}),task({ticket:ticket({ticketId:'q',title:'queued',status:'READY',waitingOn:'queue',queuedAt:'2026-01-01'})}),task({ticket:ticket({ticketId:'h',title:'done',status:'COMPLETED',waitingOn:'human'})})]
    expect(filterActivityTasks(items, { ...EMPTY_ACTIVITY_FILTER, onlyMine: true }).map(item => item.ticket.ticketId)).toEqual(['p','r'])
  })

  it('offers a stage grouping layout over the same activity set', () => {
    const tasks = [
      task({ ticket: ticket({ ticketId: 'dev', title: '开发中', status: 'IN_PROGRESS', stage: 'development' }) }),
      task({ ticket: ticket({ ticketId: 'test', title: '待测试', status: 'READY', stage: 'testing' }) }),
      task({ ticket: ticket({ ticketId: 'done', title: '完成', status: 'COMPLETED', stage: 'development' }) }),
    ]
    const groups = activityStageGroups(tasks)
    expect(groups.map(group => group.stage)).toEqual(['development', 'testing'])
    expect(groups.map(group => group.count)).toEqual([1, 1])
    expect(groups.flatMap(group => group.items.map(item => item.ticket.ticketId))).not.toContain('done')
  })
})

describe('pod and graph', () => {
  it('uses only real attempts for participants and current executor', () => {
    const running = task({
      ticket: ticket({ ticketId: 'T-1', title: '执行', status: 'IN_PROGRESS', stage: 'development', activeAssignmentId: 'a1' }),
      nodes: [
        node({ nodeId: 'orchestrator', kind: 'orchestrator', stage: 'analysis', status: 'RUNNING', title: '主控' }),
        node({ nodeId: 'n-dev', stage: 'development', status: 'RUNNING', agentName: '开发 Agent', sessionId: 's1', attempts: [attempt({ assignmentId: 'a1', agentId: 'agent-dev', agentName: '开发 Agent', status: 'RUNNING', sessionId: 's1', roleLabel: '开发' })] }),
        node({ nodeId: 'n-review', stage: 'development', status: 'REVIEW', agentName: '审核 Agent', attempts: [attempt({ assignmentId: 'a2', agentId: 'agent-review', agentName: '审核 Agent', status: 'ENDED', roleLabel: '审核', sessionId: 's2' })] }),
        node({ nodeId: 'n-analysis', stage: 'analysis', status: 'PASSED', agentName: '分析师' }),
        node({ nodeId: 'n-pending', stage: 'testing', status: 'PENDING', attempts: [attempt({ assignmentId: 'a-pending', agentId: 'agent-not-run', status: 'PENDING' })] }),
      ],
    })
    const pod = buildPod(running, boardTicket({ ticket: running.ticket }))
    expect(pod.graph.nodes.map(item => item.nodeId)).toEqual(['n-analysis', 'n-dev', 'n-review', 'n-pending'])
    expect(pod.graph.nodes.some(item => item.nodeId === 'orchestrator')).toBe(false)
    expect(pod.participants.map(item => item.agentId)).toEqual(['agent-dev', 'agent-review'])
    expect(pod.participants.find(item => item.agentId === 'agent-dev')).toMatchObject({ current: true })
    expect(pod.currentExecutor).toMatchObject({ agentId: 'agent-dev', sessionId: 's1', assignmentId: 'a1' })
    // 占位节点没有 Assignment，不能变成团队成员。
    expect(pod.participants.some(item => item.agentId === 'agent-analysis')).toBe(false)
  })

  it('marks active ticket/node without an assignment as a sync conflict', () => {
    const broken = task({
      ticket: ticket({ ticketId: 'T-1', title: '冲突', status: 'IN_PROGRESS' }),
      nodes: [node({ nodeId: 'n1', stage: 'development', status: 'RUNNING' })],
    })
    const pod = buildPod(broken)
    expect(pod.currentExecutor).toBeUndefined()
    expect(pod.conflicts.length).toBeGreaterThan(0)
    expect(pod.conflicts.join('；')).toContain('执行状态待同步')
    expect(pod.graph.nodes[0].conflicts.join('；')).toContain('状态待同步')
  })

  it('does not duplicate nodes for retries and keeps stage edges only', () => {
    const retryTask = task({
      ticket: ticket({ ticketId: 'T-1', title: '重试', status: 'IN_PROGRESS' }),
      nodes: [
        node({ nodeId: 'n1', stage: 'development', status: 'RUNNING', attempts: [attempt({ assignmentId: 'a1', agentId: 'dev', status: 'RUNNING' })] }),
        node({ nodeId: 'n2', stage: 'testing', status: 'PENDING' }),
      ],
      edges: [
        { from: 'orchestrator', to: 'n1', kind: 'dispatch' },
        { from: 'n1', to: 'n2', kind: 'dispatch' },
        { from: 'n1', to: 'n1#retry', kind: 'retry', label: '重试 1' },
      ],
    })
    const graph = buildPodGraph(retryTask)
    expect(graph.nodes.map(item => item.nodeId)).toEqual(['n1', 'n2'])
    expect(graph.edges).toEqual([{ from: 'n1', to: 'n2', kind: 'dispatch' }])
  })
})

describe('dependencies', () => {
  const tasks = [
    task({ ticket: ticket({ ticketId: 'done', title: '已完成前置', status: 'COMPLETED' }) }),
    task({ ticket: ticket({ ticketId: 'cancel', title: '取消前置', status: 'CANCELLED' }) }),
    task({ ticket: ticket({ ticketId: 'run', title: '活动需求', status: 'IN_PROGRESS', dependsOn: ['done', 'cancel', 'ghost', 'run'], parentTicketId: 'done' }) }),
  ]

  it('projects only declared dependencies and classifies targets', () => {
    const edges = buildDependencies(tasks)
    expect(edges.map(edge => `${edge.from}->${edge.to}:${edge.target}`)).toEqual([
      'done->run:history-completed',
      'cancel->run:history-other',
      'ghost->run:missing',
    ])
    expect(edges.every(edge => edge.to === 'run')).toBe(true)
  })

  it('highlights upstream and downstream chains without inventing links', () => {
    const edges = buildDependencies(tasks)
    expect([...dependencyNeighborhood(edges, 'run')].sort()).toEqual(['cancel', 'done', 'ghost', 'run'])
    expect([...dependencyNeighborhood(edges, 'other')]).toEqual(['other'])
  })
})

describe('history and detail helpers', () => {
  const tasks = [
    task({ ticket: ticket({ ticketId: 'done', title: '完成需求', status: 'COMPLETED', completedAt: '2026-11-24T11:00:00+08:00' }) }),
    task({ ticket: ticket({ ticketId: 'cancel', title: '取消需求', status: 'CANCELLED', completedAt: '2026-11-24T10:30:00+08:00', blockedReason: '不需要了' }) }),
    task({ ticket: ticket({ ticketId: 'fail', title: '失败需求', status: 'FAILED' }) }),
    task({ ticket: ticket({ ticketId: 'run', title: '活动需求', status: 'IN_PROGRESS' }) }),
  ]

  it('keeps completed/cancelled/failed counts separate and sorts by time', () => {
    expect(historyCounts(tasks)).toEqual({ COMPLETED: 1, CANCELLED: 1, FAILED: 1 })
    const rows = historyRows(tasks)
    expect(rows.map(row => row.ticketId)).toEqual(['done', 'cancel', 'fail'])
    expect(rows.map(row => row.resultLabel)).toEqual(['已完成', '已取消', '失败'])
  })

  it('filters history by status, type and query without touching the activity list', () => {
    const completed = historyRows(tasks, { ...EMPTY_HISTORY_FILTER, statuses: ['COMPLETED'] })
    expect(completed.map(row => row.ticketId)).toEqual(['done'])
    expect(historyRows(tasks, { ...EMPTY_HISTORY_FILTER, query: '取消' }).map(row => row.ticketId)).toEqual(['cancel'])
    expect(historyRows(tasks, { ...EMPTY_HISTORY_FILTER, type: '开发' }).length).toBeGreaterThan(0)
  })

  it('counts acceptance and exposes pending approvals from detail only', () => {
    const ticketView = ticket({
      ticketId: 'T-1', title: '验收',
      acceptance: [
        { acId: 'AC-1', text: 'a', status: 'met' },
        { acId: 'AC-2', text: 'b', status: 'pending' },
        { acId: 'AC-3', text: 'c', status: 'unmet' },
      ],
    })
    expect(acceptanceSummary(ticketView)).toEqual({ met: 1, total: 3, text: '已满足 1 / 3' })
    expect(acceptanceSummary(ticket({ ticketId: 'T-2', title: '空', acceptance: [] }))).toMatchObject({ met: 0, total: 0 })
  })
})

describe('project canvas scene scope', () => {
  const byScene = (id: string, primary: string, stepIds: string[] = [], dependsOn: string[] = []) => task({
    ticket: ticket({
      ticketId: id, title: id, stage: 'development', dependsOn,
      scenarioComposition: {
        entry: primary, resolverVersion: 1, workspaceIdentity: 'workspace', workspaceRevision: 0, projectRevision: 0,
        scenarioVersions: [], primaryScenarioIds: [primary], requiredScenarioIds: [primary],
        steps: stepIds.map((scene, index) => ({ stepId: String(index), scenarioIds: [scene], agentId: 'agent-reviewer', preset: 'shared' })),
      },
    }),
  })
  const test = byScene('auto', 'testing')
  const product = byScene('product', 'development', [], ['auto'])
  const plan = byScene('plan', 'requirements', ['ui-design'])
  const same = byScene('same', 'testing', [], ['auto'])
  const unknown = task({ ticket: ticket({ ticketId: 'old', title: '旧任务', dependsOn: ['product'] }) })
  const rows = [test, product, plan, same, unknown]
  const dependencies = buildDependencies(rows)
  const ids = (scope: string) => scenarioTaskScope(rows, scope, dependencies).map(item => item.ticket.ticketId)

  it('keeps testing automation in testing regardless of its development stage', () => {
    expect(ids('testing')).toEqual(['auto', 'same'])
    expect(ids('development')).toEqual(['product'])
    expect(ids('ui-design')).toEqual(['plan'])
  })

  it('shows explicitly mixed work and disjoint saved dependencies while keeping unknown separate', () => {
    expect(ids(':cross')).toEqual(['auto', 'product', 'plan'])
    expect(ids(':unrecorded')).toEqual(['old'])
    expect(ids('')).toHaveLength(5)
  })
})