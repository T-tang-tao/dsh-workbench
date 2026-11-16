/**
 * 「Agent 团队」块：单一紧凑看板里的成员列表。
 *
 * 每个 Agent 一张紧凑成员卡（角色 / 阶段 / 状态 / 状态点），点卡片就地展开
 * 该成员的完整检视（复用 AgentInspector），不再单独开侧边抽屉。
 * 共享 selectedNodeId：协作图里点中的节点，这里同步展开并高亮。
 *
 * 数据全部只读派生自 TaskWorkflow + store.snapshot().detail；
 * 卡片与详情里的「打开会话 / 任务详情」都只做只读跳转，不写 Ticket 状态。
 */
import React from 'react'
import type { WorkflowNode } from '../../shared/api.ts'
import type { FleetForest, FleetNode, FleetProps } from './fleetForest.ts'
import { AgentInspector } from './AgentInspector.tsx'
import { NODE_STATUS_LABEL, STAGE_LABEL, statusClass } from '../labels.ts'

type TeamProps = FleetProps & { forest: FleetForest }

export function AgentTeam(props: TeamProps) {
  const { forest, selectedNodeId, onFocus } = props
  const root = forest.flat.find(item => item.node.kind === 'orchestrator')
  const members = forest.flat.filter(item => item.node.kind !== 'orchestrator')
  const selected = selectedNodeId ? forest.byId.get(selectedNodeId)?.node : undefined
  const agentCount = members.length + (root ? 1 : 0)

  return (
    <section className="fleet-section fleet-team" aria-label="Agent 团队">
      <header className="sa-section-head">
        <h3>Agent 团队</h3>
        <span>{agentCount} 位成员</span>
      </header>
      <div className="fleet-team-grid">
        {root && (
          <TeamCard item={root} selected={selectedNodeId === root.nodeId} onFocus={onFocus} />
        )}
        {members.map(item => (
          <TeamCard
            key={item.nodeId}
            item={item}
            selected={selectedNodeId === item.nodeId}
            onFocus={onFocus}
          />
        ))}
        {agentCount === 0 && <p className="sa-muted">还没有团队成员。启动任务后，这里显示主控与各阶段 Agent。</p>}
      </div>
      {/* 就地展开：选中某成员时，把完整检视贴在同一块内，不另开抽屉。 */}
      {selected && <AgentInspector {...props} node={selected} />}
    </section>
  )
}

function TeamCard({ item, selected, onFocus }: {
  item: FleetNode
  selected: boolean
  onFocus: (id: string | null) => void
}) {
  const node: WorkflowNode = item.node
  const tone = statusClass(node.status)
  const stage = node.stage ? STAGE_LABEL[node.stage] : (node.kind === 'orchestrator' ? '主控' : '—')
  const status = NODE_STATUS_LABEL[node.status] ?? node.status
  return (
    <button
      type="button"
      className={`fleet-team-card ${tone} ${selected ? 'is-selected' : ''} ${item.live ? 'is-live' : ''}`}
      aria-pressed={selected}
      title={`${node.roleLabel} · ${stage} · ${status}`}
      onClick={() => onFocus(selected ? null : item.nodeId)}
    >
      <span className={`sa-dot ${tone}`} aria-hidden="true" />
      <span className="fleet-team-role">{node.roleLabel}</span>
      <span className="fleet-team-stage">{stage}</span>
      <span className="fleet-team-status">{status}</span>
      {item.retryLabels.length > 0 && (
        <span className="fleet-team-badge" title={item.retryLabels.join(' / ')}>重试 ×{item.retryLabels.length}</span>
      )}
      {item.imported && <span className="fleet-team-badge">导入</span>}
    </button>
  )
}
