import { describe, expect, it } from 'vitest'
import { buildTaskWorkflow, type WorkflowInput } from '../../src/superagent/host/workflow.ts'
import { contextOf, importedStagesFor, nextActionFor } from '../../src/superagent/host/context.ts'
import type { TicketView } from '../../src/superagent/shared/api.ts'
import type { AgentRecord, AssignmentRecord, SessionRecord, TicketRecord } from '../../src/superagent/host/schema.ts'

const ticket = (over: Partial<TicketRecord> = {}): TicketRecord => ({
  ticketId: 'SA-1', projectId: 'p', projectRoot: '/p', title: 't', goal: 'g', kind: 'requirement',
  sourceKind: 'workbench', status: 'READY', stage: 'design',
  stages: [
    { name: 'analysis', status: 'PASSED' },
    { name: 'requirements', status: 'PASSED' },
    { name: 'design', status: 'READY' },
    { name: 'development', status: 'PENDING' },
    { name: 'testing', status: 'PENDING' },
    { name: 'delivery', status: 'PENDING' },
  ],
  acceptance: [{ acId: 'AC-1', text: 'a', status: 'pending' }], plan: [],
  autonomy: 'confirm', priority: 'P2', mode: 'async', attempt: 1, maxAttempts: 3, dependsOn: [],
  revision: 1, createdBy: 'orchestrator', createdAt: '2026-11-03T00:00:00.000Z',
  updatedAt: '2026-11-03T00:00:00.000Z', links: [],
  importedStages: importedStagesFor({ kind: 'requirement', id: 'REQ-1', title: '需求' }),
  ...over,
})

const view = (source: TicketRecord): TicketView => source as unknown as TicketView

const assignment: AssignmentRecord = {
  assignmentId: 'asg-1', ticketId: 'SA-1', agentId: 'agent-product', stage: 'design', instruction: 'i',
  expectedOutput: 'o', status: 'RUNNING', sessionIds: ['s1'], currentSessionId: 's1', attempt: 1,
  createdAt: '2026-11-03T00:00:00.000Z',
}
const session: SessionRecord = {
  sessionId: 's1', assignmentId: 'asg-1', ticketId: 'SA-1', agentId: 'agent-product', preset: 'x',
  status: 'RUNNING', startedAt: '2026-11-03T00:00:00.000Z', metrics: { messages: 12, toolCalls: 7 },
}

const agent = (over: Partial<AgentRecord> = {}): AgentRecord => ({
  agentId: 'agent-product', name: '产品', description: '', domain: 'product', tags: [], preset: 'x',
  assignable: true, enabled: true, runtimeStatus: 'available', ...over,
})

function input(source: TicketRecord, over: Partial<WorkflowInput> = {}): WorkflowInput {
  const context = contextOf(source)
  return {
    ticket: source,
    view: view(source),
    context,
    nextAction: nextActionFor(source, context),
    pendingApprovals: 0,
    assignments: [], sessions: [], reports: [], deliverables: [], events: [], agents: [],
    ...over,
  }
}

describe('workflow projection', () => {  it('shows a quarantined stage as blocked rather than still running', () => {
    const source = ticket({
      status: 'BLOCKED', blockedReason: '旧执行停止未确认',
      stages: ticket().stages.map(stage => stage.name === 'design' ? { ...stage, status: 'RUNNING' } : stage),
      quarantine: { state: 'quarantined', assignmentId: 'asg-1', sessionId: 's1', reason: '宿主恢复后停止未确认', since: 'x' },
    })
    const flow = buildTaskWorkflow(input(source, { assignments: [{ ...assignment, status: 'ENDED' }], sessions: [{ ...session, status: 'INTERRUPTED' }] }))
    expect(flow.nodes.find(node => node.stage === 'design')).toMatchObject({ status: 'BLOCKED', summary: expect.stringContaining('停止') })
    expect(flow.nodes.find(node => node.stage === 'development')?.status).toBe('PENDING')
    expect(flow.nextAction).toMatchObject({ kind: 'wait', label: '待确认旧执行已停止' })
  })


  it.each([
    ['requirement','研发流程'],['bug','缺陷修复流程'],['feature','完整功能研发流程'],
    ['refactor','重构流程'],['development','开发任务流程'],['analysis','分析流程'],
    ['test-design','测试设计流程'],['test-run','测试执行流程'],['automation','自动化测试流程'],
    ['ui-design','UI 设计流程'],['technical-audit','只读技术审计流程'],['unknown-legacy','任务流程'],
  ])('labels %s consistently in workflow and next-action detail', (kind,fullLabel) => {
    const source=ticket({kind,status:'READY',stage:'analysis',stages:[{name:'analysis',status:'READY'}],importedStages:[]})
    const flow=buildTaskWorkflow(input(source))
    expect(flow.flowLabel).toBe(fullLabel)
    expect(flow.nextAction.detail).toBe(fullLabel+' · 当前阶段 分析')
  })

  it('renders imported stages as grey nodes before the current stage', () => {
    const flow = buildTaskWorkflow(input(ticket()))
    expect(flow.nodes).toHaveLength(7)
    expect(flow.nodes[1]).toMatchObject({ stage: 'analysis', kind: 'imported', status: 'IMPORTED' })
    expect(flow.nodes[2]).toMatchObject({ stage: 'requirements', kind: 'imported' })
    expect(flow.currentStage).toBe('design')
    expect(flow.flowLabel).toBe('研发流程')
    expect(flow.progress).toMatchObject({ passed: 2, total: 6 })
    expect(flow.nextAction.kind).toBe('start')
  })

  it('does not let an imported requirement baseline hide a current revision execution', () => {
    const source = ticket({ status: 'REVIEW', stage: 'requirements', stages: [
      { name: 'analysis', status: 'PASSED' }, { name: 'requirements', status: 'REVIEW' },
    ] })
    const execution = { ...assignment, stage: 'requirements' as const, status: 'PASSED' as const }
    const flow = buildTaskWorkflow(input(source, { assignments: [execution], sessions: [{ ...session, status: 'SUCCEEDED' }], reports: [{
      reportId: 'r1', ticketId: source.ticketId, assignmentId: execution.assignmentId, sessionId: session.sessionId, state: 'ready',
      summary: 'new immutable requirement revision', evidence: [], deliverables: [], unresolved: [], requestId: 'r1', createdAt: 'x',
    }] }))
    expect(flow.nodes.find(node => node.stage === 'analysis')).toMatchObject({ imported: true, status: 'IMPORTED' })
    expect(flow.nodes.find(node => node.stage === 'requirements')).toMatchObject({
      kind: 'stage', imported: false, status: 'REVIEW', summary: 'new immutable requirement revision', sessionId: 's1',
    })
    expect(flow.context.importedStages.some(stage => stage.stage === 'requirements')).toBe(true)
    expect(flow.edges.some(edge => edge.to === 'stage-requirements' && edge.kind === 'dispatch')).toBe(true)
  })

  it('renders an explicitly scheduled revision as ready, not imported, before the first assignment', () => {
    const source = ticket({ status: 'READY', stage: 'requirements', stages: [
      { name: 'analysis', status: 'PASSED' }, { name: 'requirements', status: 'READY' },
    ] })
    const flow = buildTaskWorkflow(input(source))
    expect(flow.nodes.find(node => node.stage === 'requirements')).toMatchObject({ imported: false, kind: 'stage', status: 'READY' })
    expect(flow.context.importedStages.some(stage => stage.stage === 'requirements')).toBe(true)
  })

  it('accumulates session metrics into the stage node', () => {
    const flow = buildTaskWorkflow(input(ticket(), { assignments: [assignment], sessions: [session] }))
    const design = flow.nodes.find(node => node.stage === 'design')
    expect(design?.metrics).toMatchObject({ messages: 12, toolCalls: 7 })
    expect(design?.sessionId).toBe('s1')
    expect(design?.canOpenSession).toBe(true)
  })

  it('draws a retry self edge and a report edge back to the orchestrator', () => {
    const retried = ticket({ attempt: 2, status: 'BLOCKED', stage: 'design', stages: ticket().stages.map(item => item.name === 'design' ? { ...item, status: 'FAILED' as const } : item) })
    const flow = buildTaskWorkflow(input(retried, { assignments: [{ ...assignment, status: 'FAILED' }, { ...assignment, assignmentId: 'asg-retry', attempt: 2, status: 'FAILED' }] }))
    expect(flow.edges.some(edge => edge.kind === 'retry' && edge.from === 'stage-design' && edge.to === 'stage-design')).toBe(true)
    expect(flow.edges.some(edge => edge.kind === 'report' && edge.from === 'stage-design' && edge.to === 'orchestrator')).toBe(true)
  })

  it('shows a deliverable only on the stage that produced it', () => {
    const flow = buildTaskWorkflow(input(ticket(), {
      assignments: [assignment],
      sessions: [session],
      deliverables: [{
        deliverableId: 'd1', ticketId: 'SA-1', assignmentId: 'asg-1', name: '方案', kind: 'asset',
        version: 1, createdAt: '2026-11-03T00:00:00.000Z', assetKind: 'proposal', assetId: 'P-1', assetTitle: '方案',
      }],
    }))
    expect(flow.nodes.find(node => node.stage === 'design')?.artifacts.map(item => item.id)).toEqual(['P-1'])
    expect(flow.nodes.find(node => node.stage === 'analysis')?.artifacts).toEqual([])
  })

  it('shows the newest version of a repeated requirement artifact after a retry, not the failed baseline', () => {
    const source = ticket({ status: 'COMPLETED', stage: 'requirements', stages: [
      { name: 'analysis', status: 'PASSED' }, { name: 'requirements', status: 'PASSED' },
    ], links: [{ kind: 'requirement', id: 'REQ-1', title: 'requirement' }] })
    const execution = { ...assignment, stage: 'requirements' as const, status: 'PASSED' as const }
    const first = { deliverableId: 'old-baseline', ticketId: 'SA-1', assignmentId: 'asg-1', name: 'base', kind: 'asset' as const,
      version: 1, createdAt: '2026-11-03T00:00:00.000Z', assetKind: 'requirement' as const, assetId: 'REQ-1', assetTitle: 'baseline only', assetVersionId: 'RV-REQ-1-0001' }
    const latest = { ...first, deliverableId: 'new-delivery', assetTitle: 'new requirement', assetVersionId: 'RV-REQ-1-0002', createdAt: '2026-11-03T00:01:00.000Z' }
    const flow = buildTaskWorkflow(input(source, { assignments: [execution], deliverables: [first, latest] }))
    expect(flow.nodes.find(node => node.stage === 'requirements')?.artifacts).toEqual([
      { kind: 'requirement', id: 'REQ-1', title: 'new requirement (RV-REQ-1-0002)' },
    ])
    expect(flow.context.importedStages.some(stage => stage.stage === 'requirements')).toBe(true)
  })

  it('keeps missing context visible on the board task', () => {
    const bare = ticket({ importedStages: [], links: [], stages: ticket().stages.map(item => item.name === 'requirements' ? { ...item, status: 'PENDING' as const } : item) })
    const flow = buildTaskWorkflow(input(bare))
    expect(flow.context.status).toBe('missing')
    expect(flow.nextAction.kind).toBe('provide-context')
  })

  it('does not copy the ticket status onto the orchestrator node', () => {
    const running = ticket({ status: 'IN_PROGRESS', stage: 'development' })
    const idle = buildTaskWorkflow(input(running, { assignments: [{ ...assignment, stage: 'development' }] }))
    expect(idle.nodes[0]).toMatchObject({ nodeId: 'orchestrator', status: 'IDLE' })
    const live = buildTaskWorkflow(input(running, {
      sessions: [{ ...session, assignmentId: 'asg-orchestrator', agentId: 'agent-orchestrator', status: 'RUNNING' }],
    }))
    expect(live.nodes[0]).toMatchObject({ nodeId: 'orchestrator', status: 'RUNNING' })
  })

  it('lists execution, review and retry assignments separately inside one stage', () => {
    const reviewing = ticket({ status: 'REVIEW', stage: 'development', attempt: 3 })
    const flow = buildTaskWorkflow(input(reviewing, {
      assignments: [
        { ...assignment, assignmentId: 'asg-dev', stage: 'development', agentId: 'agent-developer', role: 'execute', status: 'PASSED', sessionIds: ['s-dev'], currentSessionId: 's-dev' },
        { ...assignment, assignmentId: 'asg-review', stage: 'development', agentId: 'agent-reviewer', role: 'review', status: 'RUNNING', attempt: 3, sessionIds: ['s-review'], currentSessionId: 's-review' },
      ],
      sessions: [
        { ...session, sessionId: 's-dev', assignmentId: 'asg-dev', agentId: 'agent-developer', status: 'SUCCEEDED' },
        { ...session, sessionId: 's-review', assignmentId: 'asg-review', agentId: 'agent-reviewer' },
      ],
      agents: [
        agent({ agentId: 'agent-developer', name: '开发者', domain: 'development' }),
        agent({ agentId: 'agent-reviewer', name: '代码审核员', domain: 'development' }),
      ],
    }))
    const development = flow.nodes.find(node => node.stage === 'development')
    // 阶段角色仍是开发，主执行 Agent 是开发者；审核只体现在 attempts 与「当前角色」上。
    expect(development).toMatchObject({ roleLabel: '开发', agentName: '开发者', activeRoleLabel: '审核' })
    expect(development?.attempts?.map(item => [item.assignmentId, item.roleLabel, item.agentName])).toEqual([
      ['asg-dev', '执行', '开发者'],
      ['asg-review', '审核', '代码审核员'],
    ])
    expect(development?.sessionId).toBe('s-review')
    expect(development?.attempt).toBe(1)
    expect(flow.edges.some(edge => edge.kind === 'retry')).toBe(false)
  })

  it('counts participants and running workers from assignments, not graph nodes', () => {
    const flow = buildTaskWorkflow(input(ticket({ status: 'IN_PROGRESS', stage: 'development' }), {
      assignments: [
        { ...assignment, assignmentId: 'asg-dev', stage: 'development', agentId: 'agent-developer', status: 'PENDING' },
        { ...assignment, assignmentId: 'asg-review', stage: 'development', agentId: 'agent-reviewer', status: 'RUNNING' },
      ],
    }))
    // 未开始的 Assignment 不算参与；重试克隆节点不额外计入；运行 Worker 只数真正在跑的。
    expect(flow.stats).toEqual({ stagesPassed: 2, stagesTotal: 6, participantAgents: 1, runningWorkers: 1 })
    expect(flow.nodes.filter(node => node.nodeId !== 'orchestrator')).toHaveLength(6)
  })
})
