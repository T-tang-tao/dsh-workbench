import type {
  EvalGate, NextAction, StageName, TaskContextView, TaskWorkflow, TicketLink, TicketView, WorkflowAttempt,
  WorkflowEdge, WorkflowMetrics, WorkflowNode, WorkflowStats,
} from '../shared/api.ts'
import type {
  AgentRecord, AssignmentRecord, DeliverableRecord, EventRecord, ReportRecord, SessionRecord, TicketRecord,
} from './schema.ts'
import { STAGE_ROLES, stageLabel } from './context.ts'

/** Assignment 角色 → 中文名；与客户端 PLAN_ROLE_LABEL 同义，host 侧不复用客户端词表。 */
const ASSIGNMENT_ROLE_LABEL: Record<string, string> = { execute: '执行', review: '审核', test: '测试', deliver: '交付' }

/** 阶段节点摘要必须跟阶段终态一致，终态之后不能再显示「待开始」。 */
export function workflowStageSummary(status: string): string {
  if (status === 'RUNNING') return '执行中'
  if (status === 'REVIEW') return '等待验收'
  if (status === 'PASSED') return '已通过'
  if (status === 'FAILED') return '执行失败'
  if (status === 'CANCELLED') return '已取消'
  if (status === 'SKIPPED') return '已跳过'
  return '待开始'
}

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
  // Retry and review may report the same stable asset with newer content.
  // Keep the latest card while preserving all immutable deliverable records.
  const latest = new Map<string, DeliverableRecord>()
  for (const deliverable of deliverables) {
    if (!deliverable.assetKind || !deliverable.assetId) continue
    const key = `${deliverable.assetKind}:${deliverable.assetId}`
    const previous = latest.get(key)
    if (!previous || deliverable.createdAt >= previous.createdAt) latest.set(key, deliverable)
  }
  for (const deliverable of latest.values()) {
    const title = deliverable.assetTitle ?? deliverable.name
    const version = deliverable.assetKind === 'requirement' ? deliverable.assetVersionId : undefined
    add(deliverable.assetKind!, deliverable.assetId!, version && !title.includes(version) ? `${title} (${version})` : title)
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

  // 主控节点表达主控会话本身是否在跑，不复制 Ticket 状态：Ticket 的 ASSIGNED / IN_PROGRESS
  // 说的是 Worker 正在执行，写在主控卡上会让同一份执行出现两个「运行中」。
  const orchestratorSessions = sessions.filter(session => session.agentId === 'agent-orchestrator')
  const orchestratorLive = orchestratorSessions.some(session => session.status === 'STARTING' || session.status === 'RUNNING')
  const orchestrator: WorkflowNode = {
    nodeId: 'orchestrator',
    kind: 'orchestrator',
    role: 'orchestrator',
    roleLabel: '主代理',
    status: orchestratorLive ? 'RUNNING' : 'IDLE',
    title: '主控 Agent',
    summary: lastEvent?.message ?? '负责理解目标、拆解与分派',
    metrics: metricsOf(orchestratorSessions),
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
    // Imported snapshots remain available in context, but are stage results only
    // when the stage was satisfied entirely by import, never when scheduled or run.
    const snapshot = stage.status === 'PASSED' && !stageAssignments.some(item => item.status !== 'PENDING')
      ? imported.get(stage.name) : undefined
    const agent = assignment ? agents.get(assignment.agentId) : undefined
    const role = STAGE_ROLES[stage.name]
    // 阶段节点只回答「推进到哪一阶段」；谁执行、谁审核、第几次尝试由 attempts 承载，
    // 不再把最近一次 Assignment 的角色拼到阶段固定角色上（否则开发阶段会显示审核员）。
    const attempts: WorkflowAttempt[] = stageAssignments.map(item => ({
      assignmentId: item.assignmentId,
      role: item.role,
      roleLabel: item.role ? (ASSIGNMENT_ROLE_LABEL[item.role] ?? role.label) : role.label,
      agentId: item.agentId,
      agentName: agents.get(item.agentId)?.name,
      sessionId: item.currentSessionId ?? item.sessionIds.at(-1),
      status: item.status,
      attempt: item.attempt,
      startedAt: item.startedAt,
      endedAt: item.endedAt,
    }))
    const activeRoleRuns = assignment
      ? stageAssignments.filter(item => (item.role ?? 'execute') === (assignment.role ?? 'execute')).length
      : undefined
    const executor = [...stageAssignments].reverse().find(item => !item.role || item.role === 'execute')
    const executorAgent = executor ? agents.get(executor.agentId) : undefined
    const stageDeliverables = deliverables.filter(item =>
      assignments.some(candidate => candidate.assignmentId === item.assignmentId && candidate.stage === stage.name))
    const stopUnconfirmed = stage.name === ticket.stage && ticket.status === 'BLOCKED' && ticket.quarantine?.state === 'quarantined'
    const node: WorkflowNode = {
      nodeId: `stage-${stage.name}`,
      kind: snapshot ? 'imported' : 'stage',
      role: role.role,
      roleLabel: role.label,
      stage: stage.name,
      status: snapshot ? 'IMPORTED' : stopUnconfirmed ? 'BLOCKED' : ticket.status === 'PAUSED' && stage.name === ticket.stage ? 'PAUSED' : stage.status,
      title: stageLabel(stage.name),
      summary: (stopUnconfirmed ? '旧执行停止未确认，原执行目录已保留' : undefined)
        ?? snapshot?.summary
        ?? latestReport?.summary
        ?? workflowStageSummary(stage.status),
      agentId: executor?.agentId ?? assignment?.agentId,
      agentName: executorAgent?.name ?? agent?.name,
      sessionId: assignment?.currentSessionId ?? assignmentSessions.at(-1)?.sessionId,
      attempts: attempts.length > 0 ? attempts : undefined,
      activeRoleLabel: attempts.at(-1)?.roleLabel,
      attempt: activeRoleRuns,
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
    if (current && (current.node.attempt ?? 0) > 1) {
      edges.push({ from: current.node.nodeId, to: current.node.nodeId, kind: 'retry', label: `重试 ${current.node.attempt}` })
    }
    if (current && ['REVIEW', 'BLOCKED', 'FAILED'].includes(current.node.status)) {
      edges.push({ from: current.node.nodeId, to: 'orchestrator', kind: 'report', label: '汇报' })
    }
  }

  const passed = ticket.stages.filter(item => item.status === 'PASSED').length
  const total = ticket.stages.length || 1
  // 统计口径与节点数解耦：参与 Agent 看实际跑过的 Assignment（重试是同一节点再执行，不新增成员），
  // 运行 Worker 只数真正占用槽位的 Assignment，主控会话不重复计入。
  const stats: WorkflowStats = {
    stagesPassed: passed,
    stagesTotal: ticket.stages.length,
    participantAgents: new Set(assignments.filter(item => item.status !== 'PENDING').map(item => item.agentId)).size,
    // 历史 Ticket 可能在取消 / 失败后留下 RUNNING Assignment；终态以 Ticket 为准，
    // 摘要条不能再把这些记录算成仍占槽位的 Worker。
    runningWorkers: ['COMPLETED', 'FAILED', 'CANCELLED'].includes(ticket.status)
      ? 0
      : assignments.filter(item => item.status === 'RUNNING' || item.status === 'DISPATCHING').length,
  }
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
    stats,
    pendingApprovals: input.pendingApprovals,
    lastEvent: lastEvent ? { at: lastEvent.at, type: lastEvent.type, message: lastEvent.message } : undefined,
    updatedAt: ticket.updatedAt,
  }
}
