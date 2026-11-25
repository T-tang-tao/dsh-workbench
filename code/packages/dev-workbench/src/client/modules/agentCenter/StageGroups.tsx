import React from 'react'
import { Play } from 'lucide-react'
import type { BoardView } from '../../../superagent/shared/api.js'
import { boardTicketOf, buildPod, type StageGroupView, type TicketDependency } from './agentCenterView.js'
import { TicketPodCard } from './TicketPodCard.js'

/**
 * P2 按阶段布局：与按状态布局共用同一批 Pod 卡与真实投影，只改变分组方式。
 * 依赖层仍由 ProjectFleetCanvas 负责；这里只渲染卡片并回传节点/会话动作。
 */
export function StageGroups({ groups, board, selectedTicketId, sort, dependencies, onSelect, onOpenNode, onOpenSession, onOpenOrchestrator, onOpenDependency, onRefresh }: {
  groups: StageGroupView[]
  board?: BoardView
  selectedTicketId?: string
  sort: 'recent' | 'title'
  dependencies: TicketDependency[]
  onSelect: (ticketId: string, nodeId?: string) => void
  onOpenNode: (ticketId: string, nodeId: string) => void
  onOpenSession: (sessionId: string) => void
  onOpenOrchestrator: () => void
  onOpenDependency: (ticketId: string) => void
  onRefresh: () => void
}): React.ReactElement {
  return <div className="twb-ac-groups">
    {groups.map(group => {
      const items = [...group.items].sort((left, right) => sort === 'title'
        ? left.ticket.title.localeCompare(right.ticket.title)
        : right.ticket.updatedAt.localeCompare(left.ticket.updatedAt) || left.ticket.title.localeCompare(right.ticket.title))
      return <section className="twb-ac-group" key={group.stage} aria-label={`${group.label} ${group.count}`}>
        <div className="twb-ac-group-head">
          <h3>{group.label}</h3>
          <span className="twb-ac-group-count">{group.count}</span>
          <span className="twb-ac-muted">按当前阶段分组；状态与执行者仍在卡片内</span>
        </div>
        <div className="twb-ac-pod-grid">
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
        </div>
      </section>
    })}
  </div>
}
