/**
 * 唯一聚焦模型（报告 F1）：协作图节点、协作任务、事件流共用一套身份映射。
 *
 * 图形节点 `nodeId`（如 `stage-development`）与协作面板的身份字段
 * （`ownerId` = `agent-developer`、事件行 `sessionId` / `actor`）是不同身份体系。
 * 旧实现直接拿 `nodeId` 去比这些字段，选中阶段节点后任务看板与通讯记录必然被筛空。
 *
 * 这里把「选中哪个节点」换算成一张显式映射：Ticket + 阶段 + Assignment + Agent + Session，
 * 各面板只按这张映射匹配，不再出现「拿一种 ID 去猜另一种 ID」或正文包含判断。
 */
import type { StageName, TaskWorkflow, TicketDetailView } from '../../shared/api.ts'
import type { FleetEventItem, FleetWorkItem } from './fleetForest.ts'
import { STAGE_LABEL } from '../labels.ts'

export interface FleetFocus {
  /** 用户点中的原始节点 ID（可能是 `xxx#retry` 派生节点）。 */
  nodeId: string
  /** 归属的基准节点 ID：重试派生节点归到原节点，避免同一阶段出现两个身份。 */
  baseNodeId: string
  ticketId: string
  /** 主控节点聚焦到整个 Ticket；阶段 / 会话节点只聚焦自己。 */
  ticketLevel: boolean
  stage?: StageName
  assignmentIds: string[]
  agentIds: string[]
  sessionIds: string[]
}

const RETRY_SUFFIX = '#retry'

function baseNodeIdOf(nodeId: string): string {
  return nodeId.endsWith(RETRY_SUFFIX) ? nodeId.slice(0, -RETRY_SUFFIX.length) : nodeId
}

/**
 * 把「选中的图节点」换算成显式聚焦上下文。
 *
 * - 主控节点：Ticket 级，覆盖全部工作项与记录；
 * - 阶段节点（含重试克隆）：阶段级，覆盖该阶段全部 Assignment（执行、审核、返工）及其 Agent / Session；
 * - 非图节点（如点协作任务卡上的「归属：agent-developer」）：按 Agent / Session ID 匹配；
 * - 找不到任何归属时返回 undefined，表示「不筛选」，绝不悄悄清空面板。
 */
export function buildFleetFocus(
  task: TaskWorkflow,
  detail: TicketDetailView | undefined,
  nodeId: string | null,
): FleetFocus | undefined {
  if (!nodeId) return undefined
  const baseNodeId = baseNodeIdOf(nodeId)
  const node = task.nodes.find(item => item.nodeId === baseNodeId)

  if (!node) {
    // 协作任务卡的归属是 Agent ID，事件行的参与者可能是 Session ID：按这两种身份收窄。
    return {
      nodeId, baseNodeId, ticketId: task.ticket.ticketId, ticketLevel: false,
      assignmentIds: [], agentIds: [nodeId], sessionIds: [nodeId],
    }
  }

  const assignments = detail?.assignments ?? []
  const ticketLevel = node.kind === 'orchestrator'
  const stage = ticketLevel ? undefined : node.stage
  // 阶段级聚焦按阶段取 Assignment（执行 + 审核 + 返工都在内），而不是只取最后一次。
  const scoped = stage ? assignments.filter(item => item.stage === stage) : assignments

  const agentIds = new Set<string>()
  const sessionIds = new Set<string>()
  if (node.agentId) agentIds.add(node.agentId)
  if (node.sessionId) sessionIds.add(node.sessionId)
  for (const assignment of scoped) {
    if (assignment.agentId) agentIds.add(assignment.agentId)
    for (const sessionId of assignment.sessionIds ?? []) if (sessionId) sessionIds.add(sessionId)
    if (assignment.currentSessionId) sessionIds.add(assignment.currentSessionId)
  }

  return {
    nodeId,
    baseNodeId,
    ticketId: task.ticket.ticketId,
    ticketLevel,
    stage,
    assignmentIds: scoped.map(item => item.assignmentId),
    agentIds: [...agentIds],
    sessionIds: [...sessionIds],
  }
}

function intersects(left: string[] | undefined, right: string[] | undefined): boolean {
  if (!left || !right || left.length === 0 || right.length === 0) return false
  const set = new Set(right)
  return left.some(value => set.has(value))
}

/** 面板抬头用的聚焦说明：让用户知道「现在看的是哪些记录」，而不是面对空白。 */
export function focusSummary(focus: FleetFocus): string {
  if (focus.ticketLevel) return '整个任务'
  if (focus.stage) return `${STAGE_LABEL[focus.stage]}阶段`
  const id = focus.agentIds[0] ?? focus.nodeId
  return `成员 ${id}`
}

/** 协作任务卡是否属于当前聚焦：Ticket 级看全部，阶段级看该阶段的计划项与执行人。 */
export function focusMatchesWorkItem(focus: FleetFocus | undefined, item: FleetWorkItem): boolean {
  if (!focus) return true
  if (focus.ticketLevel) return true
  if (item.kind === 'ticket') return false
  if (focus.stage && item.stage === focus.stage) return true
  return intersects(item.ownerId ? [item.ownerId] : undefined, focus.agentIds)
}

/** 事件行是否属于当前聚焦：只按结构化引用匹配，不再用正文包含 ID。 */
export function focusMatchesEvent(focus: FleetFocus | undefined, row: FleetEventItem): boolean {
  if (!focus) return true
  if (focus.ticketLevel) return true
  const refs = row.refs
  if (intersects(refs?.assignmentIds, focus.assignmentIds)) return true
  if (intersects(refs?.sessionIds, focus.sessionIds)) return true
  if (intersects(refs?.agentIds, focus.agentIds)) return true
  if (refs?.stage && focus.stage && refs.stage === focus.stage) return true
  // 兼容尚未补 refs 的行（旧投影 / 事件日志只有 Ticket 级字段）：只有 Session / 参与者身份能对上才算。
  if (row.sessionId && focus.sessionIds.includes(row.sessionId)) return true
  if (row.actor && focus.agentIds.includes(row.actor)) return true
  return false
}
