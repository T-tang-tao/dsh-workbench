import React from 'react'
import { Play } from 'lucide-react'
import type { BoardView } from '../../../superagent/shared/api.js'
import {
  boardTicketOf, buildPod, type ActivityGroupView, type TicketDependency,
} from './agentCenterView.js'
import { TicketPodCard } from './TicketPodCard.js'

/**
 * 活动画布的分组渲染。
 *
 * 分组与计数全部来自 activityGroups()：READY 且未排队的「待启动」组默认折叠，展开后是紧凑行；
 * 其余组渲染完整 Pod。排序是页面本地行为（最近更新 / 标题），不改投影口径。
 */
export function ActivityGroups({ groups, board, selectedTicketId, sort, dependencies, onSelect, onOpenNode, onOpenSession, onOpenOrchestrator, onOpenDependency, onStart, onRefresh, busy }: {
  groups: ActivityGroupView[]
  board?: BoardView
  selectedTicketId?: string
  sort: 'recent' | 'title'
  dependencies: TicketDependency[]
  onSelect: (ticketId: string, nodeId?: string) => void
  onOpenNode: (ticketId: string, nodeId: string) => void
  onOpenSession: (sessionId: string) => void
  onOpenOrchestrator: () => void
  onOpenDependency: (ticketId: string) => void
  onStart: (ticketId: string) => void
  onRefresh: () => void
  busy?: string
}): React.ReactElement {
  return <div className="twb-ac-groups">
    {groups.map(group => {
      const items = [...group.items].sort((left, right) => sort === 'title'
        ? left.ticket.title.localeCompare(right.ticket.title)
        : right.ticket.updatedAt.localeCompare(left.ticket.updatedAt) || left.ticket.title.localeCompare(right.ticket.title))
      return <section className="twb-ac-group" key={group.bucket} aria-label={`${group.label} ${group.count}`}>
        <div className="twb-ac-group-head">
          <h3>{group.label}</h3>
          <span className="twb-ac-group-count">{group.count}</span>
          {group.collapsedByDefault && <span className="twb-ac-muted">未排队，展开后可逐个启动</span>}
        </div>
        {group.collapsedByDefault
          ? <details className="twb-ac-ready">
            <summary>待启动 {group.count}</summary>
            <div className="twb-ac-ready-list">
              {items.map(task => {
                const pod = buildPod(task, boardTicketOf(board, task.ticket.ticketId))
                const starting = busy === `${task.ticket.ticketId}:start`
                return <div className="twb-ac-ready-row" key={task.ticket.ticketId}>
                  <div className="twb-ac-ready-main">
                    <strong>{task.ticket.title || '未命名需求'}</strong>
                    <span className="twb-ac-muted"><code>{task.ticket.ticketId}</code> · {pod.typeLabel} · {pod.updatedLabel}</span>
                  </div>
                  <div className="twb-ac-inline">
                    <button type="button" onClick={() => onSelect(task.ticket.ticketId)}>查看</button>
                    <button type="button" className="twb-primary" disabled={!!busy} aria-busy={starting || undefined} onClick={() => onStart(task.ticket.ticketId)}><Play size={13} />{starting ? '启动中…' : '启动'}</button>
                  </div>
                </div>
              })}
            </div>
          </details>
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
    })}
  </div>
}
