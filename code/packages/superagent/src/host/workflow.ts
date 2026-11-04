import type {
  EvalGate, NextAction, StageName, TaskContextView, TaskWorkflow, TicketLink, TicketView, WorkflowEdge,
  WorkflowMetrics, WorkflowNode,
} from '../shared/api.ts'
import type {
  AgentRecord, AssignmentRecord, DeliverableRecord, EventRecord, ReportRecord, SessionRecord, TicketRecord,
} from './schema.ts'
import { STAGE_ROLES, stageLabel } from './context.ts'

export interface WorkflowInput {
  ticket: TicketRecord
  view: TicketView
  context: TaskContextView
  nextAction: NextAction
  pendingApprovals: number
  gate?: EvalGate
  assignments: AssignmentRecord[]
  sessions: SessionRecord[]
  reports: ReportRecord[]
  deliverables: DeliverableRecord[]
  events: EventRecord[]
  agents: AgentRecord[]
}

function metricsOf(sessions: SessionRecord[]): WorkflowMetrics {
  let messages = 0
  let toolCalls = 0
  let durationMs = 0
  let lastActivityAt: string | undefined
  for (const session of sessions) {
    messages += session.metrics?.messages ?? 0
    toolCalls += session.metrics?.toolCalls ?? 0
    const started = Date.parse(session.startedAt)
    const ended = session.endedAt ? Date.parse(session.endedAt) : Date.now()
    if (Number.isFinite(started) && Number.isFinite(ended)) durationMs += Math.max(0, ended - started)
    const candidate = session.metrics?.lastActivityAt ?? session.endedAt ?? session.startedAt
    if (candidate && (!lastActivityAt || candidate > lastActivityAt)) lastActivityAt = candidate
  }
  return { messages, toolCalls, durationMs, lastActivityAt }
}

function artifactsFor(
  stage: StageName,
  ticket: TicketRecord,
  deliverables: DeliverableRecord[],
): TicketLink[] {
  const result: TicketLink[] = []
  const seen = new Set<string>()
  const add = (kind: TicketLink['kind'], id: string, title: string) => {
    const key = `${kind}:${id}`
    if (!id || seen.has(key)) return
    seen.add(key)
    result.push({ kind, id, title })
  }
  for (const deliverable of deliverables) {
    if (deliverable.assetKind && deliverable.assetId) {
      add(deliverable.assetKind, deliverable.assetId, deliverable.assetTitle ?? deliverable.name)
    }
  }
  for (const link of ticket.links ?? []) {
    if (stage === 'requirements' && link.kind === 'requirement') add(link.kind, link.id, link.title)
    if (stage === 'analysis' && (link.kind === 'feedback' || link.kind === 'defect')) add(link.kind, link.id, link.title)
    if (stage === 'design' && link.kind === 'proposal') add(link.kind, link.id, link.title)
    if (stage === 'testing' && link.kind === 'run') add(link.kind, link.id, link.title)
    if (stage === 'delivery' && link.kind === 'document') add(link.kind, link.id, link.title)
  }
  return result
}

/**
 * Projects the ledger into the vertical workflow the board renders. The orchestrator
 * is always the root; every stage is a node, and an imported snapshot is a node even
 * when no Assignment ever ran for it.
 */
export function buildTaskWorkflow(input: WorkflowInput): TaskWorkflow {
  const { ticket, context, nextAction, assignments, sessions, reports, deliverables } = input
  const agents = new Map(input.agents.map(agent => [agent.agentId, agent]))
  const imported = new Map((ticket.importedStages ?? []).map(item => [item.stage, item]))
  const nodes: WorkflowNode[] = []
  const edges: WorkflowEdge[] = []
  const lastEvent = input.events.at(-1)

  const orchestrator: WorkflowNode = {
    nodeId: 'orchestrator',
    kind: 'orchestrator',
    role: 'orchestrator',
    roleLabel: '主代理',
    status: ticket.status,
    title: '主控 Agent',
    summary: lastEvent?.message ?? '负责理解目标、拆解与分派',
    metrics: metricsOf(sessions.filter(session => session.agentId === 'agent-orchestrator')),
    artifacts: [],
    canOpenSession: Boolean(input.ticket.projectId),
  }
  nodes.push(orchestrator)

  const stageNodes: { node: WorkflowNode; stage: StageName }[] = []
  for (const stage of ticket.stages) {
    const stageAssignments = assignments.filter(item => item.stage === stage.name)
    const assignment = stageAssignments.at(-1)
    const assignmentSessions = assignment
      ? sessions.filter(item => assignment.sessionIds.includes(item.sessionId) || item.assignmentId === assignment.assignmentId)
      : []
    const latestReport = assignment
      ? reports.filter(item => item.assignmentId === assignment.assignmentId).at(-1)
      : undefined
    const snapshot = imported.get(stage.name)
    const agent = assignment ? agents.get(assignment.agentId) : undefined
    const role = STAGE_ROLES[stage.name]
    const stageDeliverables = deliverables.filter(item =>
      assignments.some(candidate => candidate.assignmentId === item.assignmentId && candidate.stage === stage.name))
    const node: WorkflowNode = {
      nodeId: `stage-${stage.name}`,
      kind: snapshot ? 'imported' : 'stage',
      role: role.role,
      roleLabel: role.label,
      stage: stage.name,
      status: snapshot ? 'IMPORTED' : stage.status,
      title: stageLabel(stage.name),
      summary: snapshot?.summary
        ?? latestReport?.summary
        ?? (stage.status === 'RUNNING' ? '执行中' : stage.status === 'REVIEW' ? '等待验收' : '待开始'),
      agentId: assignment?.agentId,
      agentName: agent?.name,
      sessionId: assignment?.currentSessionId ?? assignmentSessions.at(-1)?.sessionId,
      attempt: assignment?.attempt ?? (stage.name === ticket.stage ? ticket.attempt : undefined),
      imported: Boolean(snapshot),
      metrics: metricsOf(assignmentSessions),
      artifacts: artifactsFor(stage.name, ticket, stageDeliverables),
      canOpenSession: Boolean(assignment?.currentSessionId ?? assignmentSessions.at(-1)?.sessionId),
    }
    nodes.push(node)
    stageNodes.push({ node, stage: stage.name })
  }

  if (stageNodes.length > 0) {
    edges.push({ from: 'orchestrator', to: stageNodes[0].node.nodeId, kind: stageNodes[0].node.imported ? 'import' : 'dispatch', label: stageNodes[0].node.imported ? '导入' : '分派' })
    for (let index = 0; index < stageNodes.length - 1; index += 1) {
      const current = stageNodes[index]
      const next = stageNodes[index + 1]
      edges.push({
        from: current.node.nodeId,
        to: next.node.nodeId,
        kind: next.node.imported ? 'import' : 'dispatch',
        label: next.node.imported ? '导入' : '分派',
      })
    }
    const current = stageNodes.find(item => item.stage === ticket.stage)
    if (current && (ticket.attempt > 1 || current.node.status === 'FAILED')) {
      edges.push({ from: current.node.nodeId, to: current.node.nodeId, kind: 'retry', label: `重试 ${current.node.attempt ?? ticket.attempt}` })
    }
    if (current && ['REVIEW', 'BLOCKED', 'FAILED'].includes(current.node.status)) {
      edges.push({ from: current.node.nodeId, to: 'orchestrator', kind: 'report', label: '汇报' })
    }
  }

  const passed = ticket.stages.filter(item => item.status === 'PASSED').length
  const total = ticket.stages.length || 1
  return {
    ticket: input.view,
    nodes,
    edges,
    currentStage: ticket.stage,
    currentStageLabel: stageLabel(ticket.stage),
    flowLabel: ticket.kind === 'requirement' ? '研发流程' : ticket.kind === 'bug' ? '缺陷修复流程' : '分析流程',
    nextAction,
    context,
    progress: { passed, total, percent: Math.round((passed / total) * 100) },
    pendingApprovals: input.pendingApprovals,
    lastEvent: lastEvent ? { at: lastEvent.at, type: lastEvent.type, message: lastEvent.message } : undefined,
    updatedAt: ticket.updatedAt,
  }
}
