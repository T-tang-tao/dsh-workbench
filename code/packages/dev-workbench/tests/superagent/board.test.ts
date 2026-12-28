import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { boardStats, stageProgress } from '../../src/superagent/host/board.ts'
import type { NextAction, TaskWorkflow, TicketView, WorkflowNode } from '../../src/superagent/shared/api.ts'
import type { SuperagentSnapshot, SuperagentStore } from '../../src/superagent/client/store.ts'
import type { SuperagentServices } from '../../src/superagent/client/session.ts'
import { SuperagentBoard, nextStageNode, TaskActions, WorkflowTree } from '../../src/superagent/client/BoardPanel.tsx'

function ticket(id: string, status: TicketView['status'], stages: TicketView['stages']): TicketView {
  return {
    ticketId: id, projectId: 'p', projectRoot: '/p', title: id, goal: 'g', kind: 'analysis', sourceKind: 'chat',
    status, stage: 'analysis', stages, acceptance: [], plan: [], autonomy: 'confirm', priority: 'P2', mode: 'async',
    attempt: 0, maxAttempts: 3, dependsOn: [], revision: 1, createdBy: 'o', createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z', links: [],
  }
}

describe('board metrics', () => {
  it('counts tickets by state without averaging across tickets', () => {
    const tickets = [
      ticket('a', 'IN_PROGRESS', [{ name: 'analysis', status: 'PASSED' }, { name: 'development', status: 'RUNNING' }]),
      ticket('b', 'REVIEW', [{ name: 'analysis', status: 'PASSED' }]),
      ticket('c', 'BLOCKED', [{ name: 'analysis', status: 'READY' }]),
      ticket('d', 'COMPLETED', [{ name: 'analysis', status: 'PASSED' }]),
    ]
    expect(boardStats(tickets)).toEqual({
      total: 4, running: 1, queued: 0, review: 1, blocked: 1, paused: 0, completed: 1, attention: 2,
    })
  })

  it('counts queued tickets separately from blocked ones', () => {
    const tickets = [
      { ...ticket('a', 'READY', []), queuedAt: '2026-01-01T00:00:00Z' },
      ticket('b', 'PAUSED', []),
    ]
    expect(boardStats(tickets)).toMatchObject({ queued: 1, blocked: 0, paused: 1, attention: 1 })
  })

  it('counts a queued independent review as queue, not actionable review', () => {
    const tickets = [
      {
        ...ticket('queued', 'REVIEW', []),
        queuedAt: '2026-01-01T00:00:00Z',
        reviewDispatchRequestedAt: '2026-01-01T00:00:00Z',
      },
      ticket('actionable', 'REVIEW', []),
    ]
    expect(boardStats(tickets)).toMatchObject({
      queued: 1,
      review: 1,
      attention: 1,
    })
  })

  it('reports per-ticket progress and never divides by zero', () => {
    expect(stageProgress(ticket('a', 'READY', [{ name: 'analysis', status: 'PASSED' }, { name: 'design', status: 'READY' }])))
      .toEqual({ passed: 1, total: 2, percent: 50 })
    expect(stageProgress(ticket('b', 'READY', [])).percent).toBe(0)
  })
})

function workflow(status: TicketView['status'], next: NextAction): TaskWorkflow {
  return {
    ticket: { ...ticket('SA-1', status, []), blockedReason: status === 'BLOCKED' ? '缺少上下文' : undefined },
    nodes: [],
    edges: [],
    currentStage: 'analysis',
    currentStageLabel: '分析',
    flowLabel: '分析流程',
    nextAction: next,
    context: { status: 'complete', importedStages: [], requirements: [], missing: [], stale: [], canContinue: true },
    progress: { passed: 0, total: 6, percent: 0 },
    pendingApprovals: 0,
    updatedAt: '2026-01-01T00:00:00Z',
  }
}

describe('board header entry points', () => {
  it('keeps team runtime settings reachable when the task sidebar collapses', () => {
    const source = readFileSync(new URL('../../src/superagent/client/BoardPanel.tsx', import.meta.url), 'utf8')
    const headerStart = source.indexOf('<header className="sa-app-head">')
    const headerEnd = source.indexOf('</header>', headerStart)
    const header = source.slice(headerStart, headerEnd)

    expect(header).toContain('aria-label="打开团队运行设置"')
    expect(header).toContain('onClick={openPolicy}')
  })

  function boardFixture() {
    const taskOne: TaskWorkflow = {
      ...workflow('READY', { kind: 'start', label: '开始分析', detail: '等待启动' }),
      stats: { stagesPassed: 0, stagesTotal: 6, participantAgents: 1, runningWorkers: 0 },
      ticket: { ...ticket('SA-1', 'READY', [{ name: 'analysis', status: 'READY' }]), title: '当前工作执行单 A' },
    }
    const taskTwo: TaskWorkflow = {
      ...workflow('IN_PROGRESS', { kind: 'wait', label: '等待执行', detail: '执行中' }),
      stats: { stagesPassed: 0, stagesTotal: 6, participantAgents: 1, runningWorkers: 1 },
      ticket: { ...ticket('SA-2', 'IN_PROGRESS', [{ name: 'analysis', status: 'RUNNING' }]), title: '当前工作执行单 B' },
    }
    const project = { id: 'p', name: '示例项目', projectRoot: '/p' }
    const snapshot: SuperagentSnapshot = {
      projectId: 'p',
      selectedTicketId: 'SA-1',
      tickets: [taskOne.ticket, taskTwo.ticket],
      loading: false,
      creating: false,
      realtime: 'polling',
      workspace: {
        workspaceRoot: '/ws',
        selectedProjectId: 'p',
        projects: [project],
        agents: [],
        workbenchAvailable: true,
        capabilities: {
          roleModelOverride: false,
          orchestratorModelInheritance: false,
          autoPush: false,
          autoMerge: false,
          projectWorkerLimit: false,
        },
        maxConcurrentWorkers: 1,
      },
      workflow: {
        project,
        autonomy: 'confirm',
        orchestratorSessionId: 'sa-orchestrator-p',
        revision: 1,
        updatedAt: '2026-01-01T00:00:00Z',
        tasks: [taskOne, taskTwo],
      },
      board: {
        project,
        autonomy: 'confirm',
        orchestratorSessionId: 'sa-orchestrator-p',
        revision: 1,
        updatedAt: '2026-01-01T00:00:00Z',
        tickets: [],
        tasks: [taskOne, taskTwo],
        stats: { total: 2, running: 1, queued: 0, review: 0, blocked: 0, paused: 0, completed: 0, attention: 0 },
      },
    }
    const store = {
      subscribe: () => () => undefined,
      snapshot: () => snapshot,
      selectionGeneration: () => 1,
      projectGuard: () => () => true,
      canCreateScenarioTicket: () => true,
      connect: async () => undefined,
      refresh: async () => undefined,
      select: async () => undefined,
      attachSession: async () => undefined,
    } as unknown as SuperagentStore
    const services = {
      openConversation: () => undefined,
      openBoardTab: () => undefined,
    } as unknown as SuperagentServices
    return { store, services }
  }

  it('removes project-level header/sidebar/guide entries in immersive mode while keeping task switcher, refresh and controller entry', () => {
    const { store, services } = boardFixture()
    const markup = renderToStaticMarkup(React.createElement(SuperagentBoard, {
      store,
      services,
      sessionId: 'sa-work-1f2947de-9650-4a40-af45-97e30b62b12c',
      immersive: true,
    }))

    expect(markup).not.toContain('aria-label="切换项目"')
    expect(markup).not.toContain('>只读审计<')
    expect(markup).not.toContain('>新建场景任务<')
    expect(markup).not.toContain('>运行中心<')
    expect(markup).not.toContain('aria-label="打开团队运行设置"')
    expect(markup).not.toContain('>运行设置<')
    expect(markup).not.toContain('>团队运行设置<')
    expect(markup).not.toContain('写需求')
    expect(markup).not.toContain('写一条需求')

    expect(markup).toContain('aria-label="切换任务"')
    expect(markup).toContain('当前工作执行单 A')
    expect(markup).toContain('当前工作执行单 B')
    expect(markup).toContain('aria-label="刷新任务"')
    expect(markup).toContain('aria-label="回到主控会话">◫</button>')
    expect(markup).toContain('sa-autonomy')
    expect(markup).toContain('成果与验收')

    const noController = renderToStaticMarkup(React.createElement(SuperagentBoard, {
      store,
      services,
      sessionId: '',
      immersive: true,
    }))
    expect(noController).toContain('aria-label="回到主控会话" disabled=""')
    expect(noController).not.toContain('>只读审计<')
    expect(noController).not.toContain('aria-label="打开团队运行设置"')
  })

  it('preserves all project-level entries in standalone BoardPanel', () => {
    const { store, services } = boardFixture()
    const markup = renderToStaticMarkup(React.createElement(SuperagentBoard, {
      store,
      services,
      sessionId: 'sa-orchestrator-p',
      immersive: false,
    }))

    expect(markup).toContain('aria-label="切换项目"')
    expect(markup).toContain('>只读审计<')
    expect(markup).toContain('>新建场景任务<')
    expect(markup).toContain('>运行中心<')
    expect(markup).toContain('aria-label="打开团队运行设置"')
    expect(markup).toContain('>运行设置<')
    expect(markup).toContain('>团队运行设置<')
    expect(markup).toContain('＋ 写需求')
    expect(markup).toContain('写一条需求')

    expect(markup).toContain('aria-label="切换任务"')
    expect(markup).toContain('aria-label="刷新任务"')
    expect(markup).toContain('aria-label="回到主控会话"')
  })
})

describe('task actions bar', () => {
  it('renders the next step, buttons and detail inside one bar', () => {
    const markup = renderToStaticMarkup(React.createElement(TaskActions, {
      task: workflow('BLOCKED', { kind: 'retry', label: '重试需求', detail: '审核两次没过，需要人工介入' }),
      act: () => undefined,
      onProvide: () => undefined,
      onOpenConversation: () => undefined,
      onOpenRecord: () => undefined,
    }))
    expect(markup).toContain('下一步')
    expect(markup).toContain('重试需求')
    expect(markup).toContain('审核两次没过，需要人工介入')
    expect(markup).toContain('补充上下文')
    expect(markup).toContain('看执行会话')
    expect(markup).toContain('完整记录')
    expect(markup).toContain('sa-trace-actions')
    expect(markup).not.toContain('class="sa-next"')
  })

  it('disables the primary button while waiting', () => {
    const markup = renderToStaticMarkup(React.createElement(TaskActions, {
      task: workflow('IN_PROGRESS', { kind: 'wait', label: '等待 Agent 执行', detail: '等主控汇报' }),
      act: () => undefined,
      onProvide: () => undefined,
      onOpenConversation: () => undefined,
      onOpenRecord: () => undefined,
    }))
    expect(markup).toContain('disabled')
    expect(markup).not.toContain('补充上下文')
  })

  it('keeps the action bar inside the collaboration section instead of a standalone card', () => {
    const source = readFileSync(new URL('../../src/superagent/client/BoardPanel.tsx', import.meta.url), 'utf8')
    expect(source).not.toContain('className={`sa-next')
    expect(source).toContain('<TaskActions')
  })
})

function graphNode(over: Partial<WorkflowNode>): WorkflowNode {
  return {
    nodeId: 'n', kind: 'stage', role: 'execute', roleLabel: '执行 Agent', stage: 'analysis', status: 'PENDING',
    title: '', summary: '', artifacts: [], canOpenSession: false, ...over,
  }
}

/** 图里要有一张「下一步」卡片：还没开始的阶段也能直接点开始。 */
function graphWorkflow(kind: NextAction['kind'] = 'start'): TaskWorkflow {
  return {
    ...workflow('READY', { kind, label: '开始执行', detail: '设计阶段还没开始，点卡片开始' }),
    currentStage: 'design',
    currentStageLabel: '设计',
    nodes: [
      graphNode({ nodeId: 'root', kind: 'orchestrator', role: 'orchestrator', roleLabel: '主控 Agent', status: 'RUNNING' }),
      graphNode({ nodeId: 'n-analysis', stage: 'analysis', status: 'PASSED', sessionId: 's-old' }),
      graphNode({ nodeId: 'n-design', stage: 'design', status: 'PENDING' }),
    ],
  }
}

describe('collaboration graph', () => {
  it('把下一步的未开始阶段选成可点卡片，等待态没有可点节点', () => {
    expect(nextStageNode(graphWorkflow())?.nodeId).toBe('n-design')
    expect(nextStageNode(graphWorkflow('wait'))).toBeUndefined()
    expect(nextStageNode(graphWorkflow('none'))).toBeUndefined()
  })

  it('下一步渲染成卡片内主按钮，而不是只在图外的动作条里', () => {
    const markup = renderToStaticMarkup(React.createElement(WorkflowTree, {
      task: graphWorkflow(),
      onOpen: () => undefined,
      onSelect: () => undefined,
      onAct: () => undefined,
      onProvide: () => undefined,
    }))
    expect(markup).toContain('sa-node-cta')
    expect(markup).toContain('开始执行')
    expect(markup).toContain('下一步')
    expect(markup).toContain('这一步还没开始')
  })

  it('图里有可点卡片时，动作条不再重复同一个主按钮', () => {
    const markup = renderToStaticMarkup(React.createElement(TaskActions, {
      task: graphWorkflow(),
      act: () => undefined,
      hidePrimary: true,
      onProvide: () => undefined,
      onOpenConversation: () => undefined,
      onOpenRecord: () => undefined,
    }))
    expect(markup).toContain('在上方协作图里点这一步的卡片执行')
    expect(markup).toContain('看执行会话')
  })
})
