import React from 'react'
import type { BoardView, TaskWorkflow } from '../../../superagent/shared/api.js'
import { activityBucket, boardTicketOf, buildPod, type TicketDependency } from './agentCenterView.js'
import { TicketPodCard } from './TicketPodCard.js'

/**
 * P2 依赖视图：只展示与其他活动需求存在真实依赖关系的卡片。
 *
 * 依赖只来自 dependsOn/parentTicketId；完成/取消的前置不在活动画布，由卡片锚点和只读检查点表达。
 * 没有依赖时显示空态，不把「没有关系」画成假连线。
 */
export function DependencyGroups({ tasks, board, dependencies, selectedTicketId, sort, onSelect, onOpenNode, onOpenSession, onOpenOrchestrator, onOpenDependency, onRefresh }: {
  tasks: TaskWorkflow[]
  board?: BoardView
  dependencies: TicketDependency[]
  selectedTicketId?: string
  sort: 'recent' | 'title'
  onSelect: (ticketId: string, nodeId?: string) => void
  onOpenNode: (ticketId: string, nodeId: string) => void
  onOpenSession: (sessionId: string) => void
  onOpenOrchestrator: () => void
  onOpenDependency: (ticketId: string) => void
  onRefresh: () => void
}): React.ReactElement {
  const ids = new Set(dependencies.flatMap(edge => [edge.from, edge.to]))
  const items = tasks
    .filter(task => activityBucket(task.ticket) !== 'history' && ids.has(task.ticket.ticketId))
    .sort((left, right) => sort === 'title'
      ? left.ticket.title.localeCompare(right.ticket.title)
      : right.ticket.updatedAt.localeCompare(left.ticket.updatedAt) || left.ticket.title.localeCompare(right.ticket.title))
  return <div className="twb-ac-groups">
    <section className="twb-ac-group" aria-label={`依赖链上的需求 ${items.length}`}>
      <div className="twb-ac-group-head">
        <h3>依赖链上的需求</h3>
        <span className="twb-ac-group-count">{items.length}</span>
        <span className="twb-ac-muted">只显示与其他活动需求存在 dependsOn / parentTicketId 关系的卡片</span>
      </div>
      {items.length === 0
        ? <p className="twb-ac-muted">当前活动需求之间没有已声明的依赖关系；完成的前置只作为卡片锚点出现。</p>
        : <div className="twb-ac-pod-grid">
          {items.map(task => <TicketPodCard
            key={task.ticket.ticketId}
            pod={buildPod(task, boardTicketOf(board, task.ticket.ticketId))}
            selected={selectedTicketId === task.ticket.ticketId}
            dependencies={dependencies}
            onSelect={() => onSelect(task.ticket.ticketId)}
            onOpenNode={nodeId => onOpenNode(task.ticket.ticketId, nodeId)}
            onOpenSession={onOpenSession}
            onOpenOrchestrator={onOpenOrchestrator}
            onOpenDependency={onOpenDependency}
            onRefresh={onRefresh}
          />)}
        </div>}
    </section>
  </div>
}
