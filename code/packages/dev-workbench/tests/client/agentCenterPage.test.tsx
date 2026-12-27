import { describe, expect, it, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { RuntimeOverviewCanvas } from '../../src/client/modules/agentCenter/RuntimeOverviewCanvas.js'
import { AgentCenterHome } from '../../src/client/modules/agentCenter/AgentCenterHome.js'
import { ProjectFleetCanvas } from '../../src/client/modules/agentCenter/ProjectFleetCanvas.js'
import { TicketPodCard } from '../../src/client/modules/agentCenter/TicketPodCard.js'
import { TicketPodGraph } from '../../src/client/modules/agentCenter/TicketPodGraph.js'
import { TicketWorkflowTab } from '../../src/client/modules/agentCenter/drawer/TicketWorkflowTab.js'
import { TicketDetailDrawer } from '../../src/client/modules/agentCenter/TicketDetailDrawer.js'
import { TicketHistory } from '../../src/client/modules/agentCenter/TicketHistory.js'
import { WorkspaceHealthBar } from '../../src/client/modules/agentCenter/WorkspaceHealthBar.js'
import { EMPTY_OVERVIEW_FILTER, Overview } from '../../src/client/modules/agentCenter/Overview.js'
import { ProjectSummaryCard } from '../../src/client/modules/agentCenter/ProjectSummaryCard.js'
import { AgentCenterRunCenter } from '../../src/client/modules/agentCenter/AgentCenterRunCenter.js'
import {
  EMPTY_HISTORY_FILTER, buildPod, historyCounts, historyRows, mergeWorkspaceHealth, summarizeProject,
  type ProjectFleetSummary,
} from '../../src/client/modules/agentCenter/agentCenterView.js'
import type { ModuleProps } from '../../src/client/ui.js'
import type { AgentServices } from '../../src/client/agent.js'
import type { WorkbenchState, WorkbenchStore } from '../../src/client/store.js'
import type {
  ApprovalView, AssignmentView, BoardStats, BoardTicketView, BoardView, ProjectOption, ProjectWorkflow, RunCenterView,
  StageName, TaskWorkflow, TicketDetailView, TicketStatus, TicketView, WorkflowAttempt, WorkflowNode,
} from '../../src/superagent/shared/api.ts'

/** REQ-029 P0 页面契约：只验真实数据投影和关键展示，不测交互副作用。 */

const project = (id = 'p1', name = '项目一'): ProjectOption => ({ id, name, projectRoot: `H:/${id}` })

function ticket(patch: Partial<TicketView> & Pick<TicketView, 'ticketId' | 'title'>): TicketView {
  return {
    projectId: 'p1', projectRoot: 'H:/p1', goal: '目标', kind: 'requirement', sourceKind: 'requirement',
    status: 'IN_PROGRESS', stage: 'development', stages: [], acceptance: [], plan: [], autonomy: 'confirm',
    priority: 'P1', mode: 'async', attempt: 1, maxAttempts: 3, dependsOn: [], revision: 1,
    createdBy: 'user', createdAt: '2026-11-24T09:00:00+08:00', updatedAt: '2026-11-24T10:00:00+08:00',
    links: [], importedStages: [], contextStatus: 'complete', contextMissing: [], ...patch,
  }
}

function attempt(patch: Partial<WorkflowAttempt> & Pick<WorkflowAttempt, 'assignmentId' | 'agentId' | 'status'>): WorkflowAttempt {
  return { roleLabel: '开发', attempt: 1, ...patch }
}

function node(patch: Partial<WorkflowNode> & Pick<WorkflowNode, 'nodeId' | 'stage' | 'status'>): WorkflowNode {
  return { kind: 'stage', role: 'execute', roleLabel: '执行', title: '阶段', summary: '', artifacts: [], canOpenSession: false, ...patch }
}

function task(input: { ticket: TicketView; nodes?: WorkflowNode[]; dependsOn?: string[]; pendingApprovals?: number }): TaskWorkflow {
  return {
    ticket: { ...input.ticket, dependsOn: input.dependsOn ?? input.ticket.dependsOn },
    nodes: input.nodes ?? [],
    edges: [],
    currentStage: input.ticket.stage,
    currentStageLabel: '开发',
    flowLabel: '',
    nextAction: { kind: 'none', label: '无下一步' },
    context: { status: 'complete', importedStages: [], requirements: [], missing: [], stale: [], canContinue: true },
    progress: { passed: 0, total: 6, percent: 0 },
    stats: { stagesPassed: 0, stagesTotal: 6, participantAgents: 0, runningWorkers: 0 },
    pendingApprovals: input.pendingApprovals ?? 0,
    updatedAt: input.ticket.updatedAt,
  }
}

function stats(patch: Partial<BoardStats> = {}): BoardStats {
  return { total: 0, running: 0, queued: 0, review: 0, blocked: 0, paused: 0, completed: 0, attention: 0, ...patch }
}

function boardTicket(ticketView: TicketView, patch: Partial<BoardTicketView> = {}): BoardTicketView {
  return { ticket: ticketView, progress: { passed: 0, total: 6, percent: 0 }, pendingApprovals: 0, ...patch }
}

function board(tickets: BoardTicketView[], patch: Partial<BoardStats> = {}): BoardView {
  return {
    project: project(), autonomy: 'confirm', tickets, stats: stats(patch),
    health: { workers: 1, maxWorkers: 1, queue: 0, effectsPending: 0, effectsFailed: 0 },
    orchestratorSessionId: 'sa-orchestrator-p1', revision: 1, updatedAt: '2026-11-24T10:00:00+08:00', tasks: [],
  }
}

function workflow(tasks: TaskWorkflow[], autonomy: 'confirm' | 'manual' | 'auto' = 'confirm'): ProjectWorkflow {
  return { project: project(), tasks, autonomy, orchestratorSessionId: 'sa-orchestrator-p1', revision: 1, updatedAt: '2026-11-24T10:00:00+08:00' }
}

function detailOf(task: TaskWorkflow, patch: Partial<TicketDetailView> = {}): TicketDetailView {
  const approval: ApprovalView = {
    approvalId: 'AP-1', ticketId: task.ticket.ticketId, tool: 'git', operation: 'push', reason: '需要推送',
    status: 'pending', createdAt: '2026-11-24T10:00:00+08:00', sessionId: 's1',
  } as unknown as ApprovalView
  return {
    ticket: task.ticket,
    assignments: [] as AssignmentView[],
    sessions: [], reports: [], reviews: [], mandates: [], deliverables: [],
    approvals: [approval], events: [], messages: [], notifications: [],
    ...patch,
  }
}

const okHandlers = { onSelect: vi.fn(), onSelectHistory: vi.fn(), onMode: vi.fn(), onOpenWorkerSession: vi.fn(), onOpenOrchestrator: vi.fn(), onNewRequirement: vi.fn(), onAgentDirectory: vi.fn(), onRunSettings: vi.fn(), onRefresh: vi.fn(), onBackOverview: vi.fn(), onStart: vi.fn(), onOpenDependency: vi.fn(), onSelectProject: vi.fn() }

describe('Agent Center page fallback', () => {
  it('renders real running tickets from lightweight fleet summaries before loading deep workflow data', () => {
    const running = ticket({ ticketId: 'T-01', title: 'QA visual regression' })
    const entry = boardTicket(running, { activeAgent: { agentId: 'qa', name: 'Verifier', sessionId: 'session-1', startedAt: running.updatedAt } })
    const summary = { ...board([entry], { total: 1, running: 1 }), tasks: undefined }
    const html = renderToStaticMarkup(<RuntimeOverviewCanvas rows={[{ project: project(), board: summary }]} stale={false}
      onTicket={() => {}} onSession={() => {}} />)
    expect(html).toContain('QA visual regression')
    expect(html).toContain('Verifier')
    expect(html).toContain('1 项正在运行')
    expect(html).toContain('twb-scene-flow-scroll')
    expect(html).toContain('<path')
    expect(html).not.toContain('twb-runtime-projects')
    expect(html).not.toContain('当前版本未返回项目的流程节点')
  })

  it('explains a missing SuperAgent service and never renders an empty project state', () => {
    const props = {
      store: {} as WorkbenchStore,
      state: { filters: { projectId: '' }, project: undefined } as unknown as WorkbenchState,
      navigate: () => {},
      onAgent: () => {},
      services: {} as AgentServices,
    } satisfies ModuleProps
    const html = renderToStaticMarkup(React.createElement(AgentCenterHome, props))
    expect(html).toContain('SuperAgent 服务未加载')
    expect(html).toContain('本页不会显示 0 或演示数据')
    expect(html).not.toContain('当前还没有项目')
  })
})

describe('Agent Center canvas', () => {
  const completed = task({ ticket: ticket({ ticketId: 'done', title: '完成不应出现', status: 'COMPLETED' }) })
  const failed = task({
    ticket: ticket({ ticketId: 'fail', title: '失败应出现', status: 'FAILED' }),
    dependsOn: ['done'],
    nodes: [node({ nodeId: 'n-fail', stage: 'development', status: 'FAILED' })],
  })
  const running = task({
    ticket: ticket({ ticketId: 'run', title: '进行中应出现', status: 'IN_PROGRESS', activeAssignmentId: 'a1' }),
    dependsOn: ['fail'],
    nodes: [
      node({ nodeId: 'orchestrator', kind: 'orchestrator', stage: 'analysis', status: 'RUNNING', title: '编排节点不应出现' }),
      node({
        nodeId: 'n-run', stage: 'development', status: 'RUNNING', title: '开发节点', agentName: '开发 Agent', sessionId: 's1',
        attempts: [attempt({ assignmentId: 'a1', agentId: 'agent-dev', agentName: '开发 Agent', status: 'RUNNING', sessionId: 's1' })],
      }),
    ],
  })
  const ready = task({ ticket: ticket({ ticketId: 'ready', title: '待启动应出现', status: 'READY' }) })
  const tickets = [completed, failed, running, ready].map(item => boardTicket(item.ticket, { queuePosition: item.ticket.ticketId === 'run' ? 1 : undefined }))
  const boardView = board(tickets, { total: 4, running: 1, attention: 1 })
  const workflowView = workflow([completed, failed, running, ready])

  it('shows one project orchestrator card, real active pods and hides completed/orchestrator nodes', () => {
    const html = renderToStaticMarkup(React.createElement(ProjectFleetCanvas, {
      projectId: 'p1', projectName: '项目一', projectRoot: 'H:/p1',
      projects: [project()],
      workflow: workflowView,
      board: boardView,
      loading: false,
      stale: false,
      selectedTicketId: undefined,
      mode: 'activity',
      busy: undefined,
      ...okHandlers,
    }))
    expect(html.split('aria-label="项目主控 Agent"').length - 1).toBe(1)
    expect(html).toContain('aria-label="项目画布项目"')
    // 完成项只作为前置需求锚点出现，不再是 Pod；这里按 data-ac-ticket 判断画布卡片。
    expect(html).not.toContain('data-ac-ticket="done"')
    expect(html).toContain('失败应出现')
    expect(html).toContain('进行中应出现')
    expect(html).toContain('待启动应出现')
    expect(html).toContain('待启动 1')
    expect(html).not.toContain('编排节点不应出现')
    expect(html).toMatch(/1 \/ 1/)
    expect(html).toContain('已完成')
    // P1：活动 Pod 之间只画真实依赖，且最近交付是只读摘要、不是 Pod。
    expect(html).toContain('data-ac-dependency-layer')
    expect(html).toContain('最近交付')
  })

  it('counts the paused ticket in the human headline', () => {
    const paused = task({ ticket: ticket({ ticketId: 'paused', title: 'paused', status: 'PAUSED', waitingOn:'human' }) })
    const html = renderToStaticMarkup(React.createElement(ProjectFleetCanvas, {projectId:'p1',projectName:'p1',projectRoot:'H:/p1',projects:[project()],workflow:workflow([paused]),board:board([boardTicket(paused.ticket)]),loading:false,stale:false,mode:'activity',busy:undefined,...okHandlers}))
    expect(html).toContain('待人工 <strong>1</strong>')
  })

  it('does not label a Ticket without a real Assignment as executing', () => {
    const noAssignment = task({ ticket: ticket({ ticketId: 'idle', title: '无执行者', status: 'IN_PROGRESS' }) })
    const pod = buildPod(noAssignment)
    const body = renderToStaticMarkup(React.createElement(ProjectFleetCanvas, {
      projectId: 'p1', projectName: '项目一', projectRoot: 'H:/p1',
      projects: [project()], workflow: workflow([noAssignment]), board: board([boardTicket(noAssignment.ticket)]),
      loading: false, stale: false, selectedTicketId: undefined, mode: 'activity', busy: undefined, ...okHandlers,
    }))
    expect(pod.currentExecutor).toBeUndefined()
    expect(body).toContain('当前没有 Worker 执行')
    expect(body).toContain('状态待同步')
  })

  it('hides empty pod boilerplate, trims worker-missing text and removes duplicate team count', () => {
    const clean = task({
      ticket: ticket({ ticketId: 'clean', title: '精简卡片', status: 'READY' }),
      nodes: [node({
        nodeId: 'n-dev', stage: 'development', status: 'SUCCEEDED', title: '开发',
        attempts: [attempt({ assignmentId: 'a1', agentId: 'dev', agentName: '开发 Agent', status: 'ENDED' })],
      })],
    })
    const html = renderToStaticMarkup(React.createElement(TicketPodCard, {
      pod: buildPod(clean), selected: false, onSelect: vi.fn(), onOpenNode: vi.fn(), onOpenSession: vi.fn(),
    }))
    expect(html).not.toContain('当前没有等待项')
    expect(html).not.toContain('当前无待处理事项')
    expect(html).not.toContain('没有前置依赖')
    expect(html).toContain('当前没有 Worker 执行')
    expect(html).not.toContain('没有活动 Assignment/Session 时不标执行中')
    expect(html).toContain('团队：开发 Agent')
    expect(html).not.toContain('参与 1 人')
  })

  it('renders plain text for normal graph statuses without duplicate live/sync chips while keeping real anomalies and boundaries', () => {
    const html = renderToStaticMarkup(React.createElement(TicketPodGraph, {
      nodes: [
        {
          nodeId: 'n-run', title: '开发节点', roleLabel: '执行', stage: 'development', stageLabel: '开发',
          status: 'RUNNING', statusLabel: '运行中', agentName: '开发 Agent', sessionId: 's-1',
          retryCount: 0, next: true, imported: true, live: true, canOpenSession: true, conflicts: [],
        },
        {
          nodeId: 'n-fail', title: '失败节点', roleLabel: '执行', stage: 'testing', stageLabel: '测试',
          status: 'FAILED', statusLabel: '失败', retryCount: 0, next: false, imported: false, live: false, canOpenSession: false, conflicts: [],
        },
        {
          nodeId: 'n-sync', title: '冲突节点', roleLabel: '执行', stage: 'review', stageLabel: '评审',
          status: 'RUNNING', statusLabel: '运行中', retryCount: 0, next: false, imported: false, live: false, canOpenSession: false,
          conflicts: ['状态待同步：没有活动的 Assignment/Session'],
        },
      ],
      edges: [],
      onOpenNode: vi.fn(),
      onOpenSession: vi.fn(),
    }))
    expect(html).toContain('<span class="twb-ac-muted">运行中</span>')
    expect(html).not.toContain('twb-ac-chip-live')
    expect(html).not.toContain('twb-ac-chip-warn')
    expect(html.split('状态待同步').length - 1).toBe(1)
    expect(html).toContain('>失败<')
    expect(html).not.toContain('<span class="twb-ac-muted">失败</span>')
    expect(html).toContain('下一步')
    expect(html).toContain('历史导入')
    expect(html).toContain('打开会话')
    expect(html).toContain('role="button"')
  })
})

describe('Agent Center detail drawer', () => {
  const review = task({
    ticket: ticket({
      ticketId: 'review', title: '待验收需求', status: 'REVIEW',
      acceptance: [{ acId: 'AC-1', text: '登录成功', status: 'met' }, { acId: 'AC-2', text: '失败提示', status: 'pending' }],
    }),
    pendingApprovals: 1,
  })
  const pod = buildPod(review)

  it('shows exact recorded plan, ended assignment cause and every bound historical session without inventing active execution', () => {
    const t=task({ticket:ticket({ticketId:'t-a',title:'Fixture',status:'PAUSED',activeStepId:'step-a',plan:[{id:'step-a',title:'Build',stage:'development',agentId:'agent-dev',instruction:'',role:'execute',status:'RUNNING'}]}),
      nodes:[node({nodeId:'stage-development',stage:'development',status:'PAUSED',attempts:[attempt({assignmentId:'asg-a',agentId:'agent-dev',status:'ENDED',sessionId:'session-second'})]})]})
    const d=detailOf(t,{assignments:[{assignmentId:'asg-a',ticketId:'t-a',agentId:'agent-dev',stage:'development',status:'ENDED',endReason:'INTERRUPTED',stepId:'step-a',sessionIds:['session-first','session-second','foreign-secret'],attempt:1,createdAt:'2026-12-24'} as AssignmentView],
      sessions:[{sessionId:'session-first',assignmentId:'asg-a',ticketId:'t-a',agentId:'agent-dev',preset:'dev',status:'FAILED',startedAt:'2026-12-24'}, {sessionId:'session-second',assignmentId:'asg-a',ticketId:'t-a',agentId:'agent-dev',preset:'dev',status:'INTERRUPTED',startedAt:'2026-12-24'}, {sessionId:'foreign-secret',assignmentId:'asg-a',ticketId:'t-b',agentId:'agent-dev',preset:'dev',status:'SUCCEEDED',startedAt:'2026-12-24'}]})
    const html = renderToStaticMarkup(<TicketWorkflowTab detail={d} task={t} pod={buildPod(t)} onOpenSession={vi.fn()}/>)
    expect(html).toContain('计划步骤（1）')
    expect(html).toContain('step-a')
    expect(html).toContain('当前无活动执行')
    expect(html).toContain('分派结束原因：被中断')
    expect(html).toContain('session-first')
    expect(html).toContain('session-second')
    expect(html).toContain('1 条会话记录未核对')
    expect(html).not.toContain('foreign-secret')
    const memberHtml = renderToStaticMarkup(<TicketDetailDrawer
      detail={d} task={t} pod={buildPod(t)} tab="participants" onTab={vi.fn()} onClose={vi.fn()}
      isHistory={false} onOpenSession={vi.fn()} onAction={vi.fn()} onRetry={vi.fn()} onStartReview={vi.fn()}
      onDecide={vi.fn()} onApprove={vi.fn()} onRefresh={vi.fn()} onReadOnlyHistory={vi.fn()} />)
    expect(memberHtml).toContain('session-first')
    expect(memberHtml).toContain('session-second')
    expect(memberHtml).not.toContain('foreign-secret')
    expect(memberHtml).toContain('分派 1 次 · 已核对会话 2 个')
    const running = {...d,ticket:{...d.ticket,status:'IN_PROGRESS' as const,activeAssignmentId:'asg-a'},
      assignments:d.assignments.map(a=>({...a,status:'RUNNING' as const,currentSessionId:'session-second'})),
      sessions:d.sessions.map(s=>s.sessionId==='session-second'?{...s,status:'RUNNING' as const}:s)}
    const activeHtml=renderToStaticMarkup(<TicketWorkflowTab detail={running} task={{...t,ticket:running.ticket}} pod={buildPod({...t,ticket:running.ticket})} onOpenSession={vi.fn()}/>)
    expect(activeHtml).not.toContain('当前无活动执行')
  })

  it('separates candidate acceptance from task and final integration', () => {
    const versionTarget = { releaseId: 'V1', ledgerRevision: 1, repository: 'acme/demo', integrationBranch: 'release/example',
      finalTarget: 'dev', owner: 'owner', requirementIds: ['REQ-1'], initialBaseCommit: 'a'.repeat(40) }
    const item = task({ ticket: ticket({ ticketId: 'T-1', title: 'version', versionTarget }) })
    const render = (versionDelivery?: TicketDetailView['versionDelivery']) => renderToStaticMarkup(React.createElement(TicketDetailDrawer, {
      detail: detailOf(item, { versionDelivery }), task: item, pod: buildPod(item),
      tab: 'overview', onTab: vi.fn(), onClose: vi.fn(),
      isHistory: false, onOpenSession: vi.fn(), onAction: vi.fn(), onRetry: vi.fn(), onStartReview: vi.fn(),
      onDecide: vi.fn(), onApprove: vi.fn(), onRefresh: vi.fn(), onReadOnlyHistory: vi.fn(),
    }))
    const candidate = 'b'.repeat(40)
    expect(render()).toContain('尚无可核实的合入记录')
    expect(render({ state: 'integrated' })).toContain('验收证据待核实')
    const pending = render({ state: 'pending', candidate })
    expect(pending).toContain('已合入版本 · 候选待版本验收')
    expect(pending).toContain(candidate)
    expect(pending).not.toMatch(/已合入最终目标|已发布/)
    expect(render({ state: 'final', candidate })).toContain('已合入最终目标')
  })

  it('renders five tabs and the real executor/next-step/risk summary', () => {
    const html = renderToStaticMarkup(React.createElement(TicketDetailDrawer, {
      detail: detailOf(review), task: review, pod,
      tab: 'overview', onTab: vi.fn(), onClose: vi.fn(),
      isHistory: false, onOpenSession: vi.fn(), onAction: vi.fn(), onRetry: vi.fn(), onStartReview: vi.fn(),
      onDecide: vi.fn(), onApprove: vi.fn(), onRefresh: vi.fn(), onReadOnlyHistory: vi.fn(),
    }))
    for (const label of ['总览', '执行流程', '成员', '交付物', '事件']) expect(html).toContain(`>${label}<`)
    expect(html).toContain('当前没有 Worker 执行')
    expect(html).toContain('验收决定')
    expect(html).toContain('批准一次')
    expect(html).toContain('备注（选择「不完整」或「不通过」时必填）')
    expect(html).toContain('AC-1')
    expect(html).not.toContain('项目主控会话')
  })

  it('offers idle READY pause but not on queued tickets', () => {
    const render = (queuedAt?: string) => { const ready = task({ticket:ticket({ticketId:'ready-pause',title:'ready-pause',status:'READY',queuedAt})}); return renderToStaticMarkup(React.createElement(TicketDetailDrawer,{detail:detailOf(ready),task:ready,pod:buildPod(ready),tab:'overview',onTab:vi.fn(),onClose:vi.fn(),isHistory:false,onOpenSession:vi.fn(),onAction:vi.fn(),onRetry:vi.fn(),onStartReview:vi.fn(),onDecide:vi.fn(),onApprove:vi.fn(),onRefresh:vi.fn(),onReadOnlyHistory:vi.fn()})) }
    expect(render()).toContain('暂停待启动')
    expect(render('2026-01-01')).not.toContain('暂停待启动')
  })

  it('hides write controls for history records', () => {
    const html = renderToStaticMarkup(React.createElement(TicketDetailDrawer, {
      detail: detailOf(review), task: review, pod,
      tab: 'overview', onTab: vi.fn(), onClose: vi.fn(),
      isHistory: true, onOpenSession: vi.fn(), onAction: vi.fn(), onRetry: vi.fn(), onStartReview: vi.fn(),
      onDecide: vi.fn(), onApprove: vi.fn(), onRefresh: vi.fn(), onReadOnlyHistory: vi.fn(),
    }))
    expect(html).toContain('历史记录（只读）')
    expect(html).not.toContain('验收决定')
    expect(html).not.toContain('批准一次')
  })
})

describe('Agent Center history and health', () => {
  const tasks = [
    task({ ticket: ticket({ ticketId: 'done', title: '完成需求', status: 'COMPLETED', completedAt: '2026-11-24T11:00:00+08:00' }) }),
    task({ ticket: ticket({ ticketId: 'cancel', title: '取消需求', status: 'CANCELLED', completedAt: '2026-11-24T10:30:00+08:00' }) }),
    task({ ticket: ticket({ ticketId: 'fail', title: '失败需求', status: 'FAILED' }) }),
  ]
  const rows = historyRows(tasks, EMPTY_HISTORY_FILTER)
  const counts = historyCounts(tasks)

  it('lists history as rows without rendering pods or activity canvas', () => {
    const html = renderToStaticMarkup(React.createElement(TicketHistory, {
      rows, filter: EMPTY_HISTORY_FILTER, counts,
      onFilter: vi.fn(), onSelect: vi.fn(), onBack: vi.fn(), selectedTicketId: undefined,
    }))
    expect(html).toContain('历史记录')
    expect(html).toContain('完成需求')
    expect(html).toContain('取消需求')
    expect(html).toContain('失败在解决前仍留在活动画布')
    expect(html).not.toContain('需求节点图')
    expect(html).not.toContain('主控 Agent')
  })

  it('shows global worker slots once and marks failed projects instead of zero', () => {
    const rowsView: ProjectFleetSummary[] = [
      { project: project('p1'), board: board([], { total: 2 }) },
      { project: project('p2'), board: { ...board([], { total: 1 }), project: project('p2'), health: { workers: 1, maxWorkers: 1, queue: 3, effectsPending: 0, effectsFailed: 0 } } },
      { project: project('p3'), error: '看板不可读' },
    ]
    const health = mergeWorkspaceHealth(rowsView.map(row => summarizeProject(row)))
    const html = renderToStaticMarkup(React.createElement(WorkspaceHealthBar, { health }))
    expect(html).toContain('运行中')
    expect(html).toContain('1 / 1')
    expect(html).toContain('Worker 数是 Host 上报的全局值，不按项目累加')
    expect(html).toContain('个项目暂不可用')
    expect(health.failedProjects).toBe(1)
  })
})

describe('Agent Center run center', () => {
  it('renders real diagnostics/resources/recovery actions and keeps empty vs failure apart', () => {
    const view: RunCenterView = {
      project: project(),
      summary: { total: 1, queued: 0, active: 1, attention: 0, terminal: 0, leasedResources: 1 },
      revision: 1,
      updatedAt: '2026-11-24T10:00:00+08:00',
      events: [{eventId:'E-1',ticketId:'T-1',at:'2026-11-24T10:00:00+08:00',type:'report.failed',message:String.raw`report docs/cases.csv:2 at D:\private\file.txt token=secret123`}],
      runs: [{
        runId: 'R-1', ticketId: 'T-1', projectId: 'p1', title: '登录需求', stage: 'development' as StageName,
        ticketStatus: 'IN_PROGRESS' as TicketStatus,
        assignmentId: 'A-1', assignmentStatus: 'RUNNING', sessionId: 'S-1', sessionStatus: 'RUNNING',
        diagnostics: [{ code: 'QUEUED', severity: 'info', message: '任务正在等待 Worker 槽位' }],
        events: [], actions: { canCancel: true, canResume: false, canRetry: true },
      }],
    }
    const html = renderToStaticMarkup(React.createElement(AgentCenterRunCenter, {
      projects: [project()], projectId: 'p1', projectName: '项目一', view, loading: false,
      onSelectProject: vi.fn(), onRefresh: vi.fn(), onAction: vi.fn(), onRetry: vi.fn(), onOpenTicket: vi.fn(),
    }))
    expect(html).toContain('运行中心')
    expect(html).toContain('QUEUED')
    expect(html).toContain('取消')
    expect(html).toContain('新会话重试')
    expect(html).toContain('隔离租约 1')
    expect(html).toContain('docs/cases.csv:2')
    expect(html).toContain('[REDACTED_PATH]')
    expect(html).not.toMatch(/private|secret123/)
    const run = view.runs[0]
    run.events = view.events
    run.diagnostics[0].message = 'error password=privateDiag'
    run.latestReport = { state: 'failed', summary: 'docs/result.csv:7 token=privateReport', unresolved: ['/home/private/problem'], createdAt: view.updatedAt }
    run.resource = { isolationId: 'i', intent: 'test', mode: 'directory', status: 'failed', executionRoot: 'C:/private/root', reportRoot: '', dataRoot: '', createdAt: view.updatedAt }
    const card = renderToStaticMarkup(<AgentCenterRunCenter projects={[project()]} projectId="p1" view={view} loading={false} onSelectProject={vi.fn()} onRefresh={vi.fn()} onAction={vi.fn()} onRetry={vi.fn()} onOpenTicket={vi.fn()} />)
    expect(card).not.toMatch(/private|secret123/)
    expect(card).toContain('docs/result.csv:7')
    expect(run.resource.executionRoot).toBe('C:/private/root')
  })
})


it('renders a historical run as read-only with its own end reason, never the current Ticket pause', () => {
  const view: RunCenterView = { project: project(), revision: 1, updatedAt: '2026-12-24T00:00:00Z', events: [], summary: {total: 1, active: 0, attention: 0, terminal: 1, queued: 0, leasedResources: 0}, runs: [{current: false, runId: 'historical', ticketId: 'T-1', projectId: 'p1', title: 'Historical run', stage: 'analysis', ticketStatus: 'PAUSED', assignmentId: 'A-old', assignmentStatus: 'ENDED', assignmentEndReason: 'COMPLETED', events: [], diagnostics: [], actions: {canCancel: true, canResume: true, canRetry: true}}] }
  const html = renderToStaticMarkup(<AgentCenterRunCenter projects={[project()]} projectId="p1" view={view} loading={false} onSelectProject={vi.fn()} onRefresh={vi.fn()} onAction={vi.fn()} onRetry={vi.fn()} onOpenTicket={vi.fn()} />)
  expect(html).toContain('正常完成')
  expect(html).toContain('历史执行')
  expect(html).not.toContain('已暂停')
  expect(html).not.toContain('新会话重试')
  expect(html).not.toContain('>恢复</button>')
  expect(html).toContain('完整记录')
})

describe('Agent Center overview loading skeleton and card actions', () => {
  const overviewHandlers = {
    query: '',
    onQuery: vi.fn(),
    filter: EMPTY_OVERVIEW_FILTER,
    onFilter: vi.fn(),
    sort: 'risk' as const,
    onSort: vi.fn(),
    onOpenProject: vi.fn(),
    onOpenOrchestrator: vi.fn(),
    onRefresh: vi.fn(),
    onOpenProjects: vi.fn(),
    onOpenConfig: vi.fn(),
  }

  const normalViews = [
    summarizeProject({ project: project('p1', '项目一'), board: board([boardTicket(ticket({ ticketId: 'T-1', title: '核心需求一' }))], { total: 1, running: 1 }) }),
    summarizeProject({ project: project('p2', '项目二'), board: { ...board([boardTicket(ticket({ ticketId: 'T-2', title: '核心需求二', projectId: 'p2' }))], { total: 1, running: 0 }), project: project('p2', '项目二') } }),
  ]
  const emptyHealth = mergeWorkspaceHealth([])
  const loadedHealth = mergeWorkspaceHealth(normalViews)

  it('renders one coherent aria-busy skeleton with shared layout classes and no fake actions or stats during cold load', () => {
    const html = renderToStaticMarkup(React.createElement(Overview, {
      views: [],
      health: emptyHealth,
      loading: true,
      ...overviewHandlers,
    }))
    expect(html).toContain('aria-busy="true"')
    expect(html.split('role="status"').length - 1).toBe(1)
    expect(html).toContain('正在读取各项目的运行状态…')
    expect(html).not.toContain('twb-ac-loading')
    expect(html).not.toContain('twb-inline-loading')
    expect(html).toContain('twb-ac-health')
    expect(html).toContain('twb-ac-health-metrics')
    expect(html).toContain('twb-ac-toolbar')
    expect(html).toContain('twb-ac-grid')
    expect(html).toContain('twb-ac-project-skeleton')
    expect(html).not.toMatch(/<(?:button|input|select|a)\b/)
    expect(html).not.toContain('role="alert"')
    expect(html).not.toContain('工作区还没有项目')
    expect(html).not.toContain('读取失败')
  })

  it('keeps static card titles, explicit per-project canvas and orchestrator actions, and concise overview footer count', () => {
    const html = renderToStaticMarkup(React.createElement(Overview, {
      views: normalViews,
      health: loadedHealth,
      loading: false,
      ...overviewHandlers,
    }))
    expect(html).toContain('<h2 class="twb-ac-project-title">项目一</h2>')
    expect(html).toContain('<h2 class="twb-ac-project-title">项目二</h2>')
    expect(html).not.toMatch(/<button[^>]*class="twb-ac-project-title"/)
    expect(html.split('aria-label="打开项目画布：项目一"').length - 1).toBe(1)
    expect(html.split('aria-label="打开主控会话：项目一"').length - 1).toBe(1)
    expect(html.split('aria-label="打开项目画布：项目二"').length - 1).toBe(1)
    expect(html.split('aria-label="打开主控会话：项目二"').length - 1).toBe(1)
    expect(html).toContain('共 2 个项目。')
    expect(html).not.toContain('点项目卡进入项目画布')

    const cardHtml = renderToStaticMarkup(React.createElement(ProjectSummaryCard, {
      view: normalViews[0],
      onOpen: vi.fn(),
      onOpenOrchestrator: vi.fn(),
    }))
    expect(cardHtml).toContain('<h2 class="twb-ac-project-title">项目一</h2>')
    expect(cardHtml.split('打开项目画布').length - 1).toBe(2) // aria-label + visible label on one button
    expect(cardHtml.split('<button').length - 1).toBe(2)
  })

  it('keeps loaded content during refresh and preserves empty and error states when not loading', () => {
    const refreshingHtml = renderToStaticMarkup(React.createElement(Overview, {
      views: normalViews,
      health: loadedHealth,
      loading: true,
      ...overviewHandlers,
    }))
    expect(refreshingHtml).toContain('项目一')
    expect(refreshingHtml).toContain('正在刷新…')
    expect(refreshingHtml).not.toContain('twb-ac-project-skeleton')

    const emptyHtml = renderToStaticMarkup(React.createElement(Overview, {
      views: [],
      health: emptyHealth,
      loading: false,
      ...overviewHandlers,
    }))
    expect(emptyHtml).toContain('工作区还没有项目')
    expect(emptyHtml).not.toContain('aria-busy="true"')
    expect(emptyHtml).not.toContain('role="alert"')

    const errorHtml = renderToStaticMarkup(React.createElement(Overview, {
      views: [],
      health: emptyHealth,
      loading: false,
      error: 'Host 不可达',
      ...overviewHandlers,
    }))
    expect(errorHtml).toContain('role="alert"')
    expect(errorHtml).toContain('工作区运行状态读取失败')
    expect(errorHtml).toContain('Host 不可达')
    expect(errorHtml).toContain('重新读取')
    expect(errorHtml).toContain('还没有可展示的项目')
  })
})
