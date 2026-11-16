/**
 * §7.7 Agent 检视抽屉：就地展开（窄右栏没有并排空间），只读。
 *
 * 数据全来自 TaskWorkflow + store.snapshot().detail；底部「打开会话 / 任务详情」
 * 只做只读跳转，不放任何会改 Ticket 状态的按钮（A5）。
 */
import React from 'react'
import type { WorkflowNode } from '../../shared/api.ts'
import type { FleetForest, FleetProps } from './fleetForest.ts'
import { MESSAGE_TEXT_MAX, REPLY_TEXT_MAX, fleetDetail } from './fleetForest.ts'
import { NODE_STATUS_LABEL, PLAN_STATUS_LABEL, STAGE_LABEL, clock, duration, statusClass } from '../labels.ts'
import { clip } from '../fold.ts'

interface InspectorProps extends FleetProps {
  forest: FleetForest
  node: WorkflowNode | undefined
  onOpenConversation?: (sessionId: string) => void
  onOpenRecord?: () => void
}

export function AgentInspector({ task, store, node, forest, onFocus, onOpenConversation, onOpenRecord }: InspectorProps) {
  if (!node) return null
  const detail = fleetDetail(store)
  const tone = statusClass(node.status)
  const fleetNode = forest.byId.get(node.nodeId)
  const stepMatches = task.ticket.plan.filter(step => step.agentId === node.agentId)
  const messages = detail?.messages.slice(-6) ?? []
  const report = detail?.reports.at(-1)?.summary

  return (
    <aside className="fleet-inspector" aria-label="Agent 检视">
      <header className="fleet-inspector-head">
        <span className={`sa-dot ${tone}`} />
        <strong>{node.roleLabel}</strong>
        <span className="fleet-inspector-sub">
          {NODE_STATUS_LABEL[node.status] ?? node.status}
          {node.stage ? ` · ${STAGE_LABEL[node.stage]}` : ''}
          {node.attempt ? ` · 第 ${node.attempt} 次` : ''}
        </span>
        <button className="sa-text-btn" onClick={() => onFocus(null)} aria-label="取消聚焦">✕</button>
      </header>
      <div className="fleet-inspector-metrics">
        <span>{node.metrics?.messages ?? 0} 消息</span>
        <span>{node.metrics?.toolCalls ?? 0} 工具</span>
        <span>{duration(node.metrics?.durationMs)}</span>
      </div>
      <section className="fleet-inspector-block">
        <h4>负责步骤</h4>
        {stepMatches.length > 0 ? (
          <ul className="fleet-inspector-list">
            {stepMatches.map(step => (
              <li key={step.id}>
                <span>{clip(step.title, 40)}</span>
                <span className="fleet-inspector-tag">{PLAN_STATUS_LABEL[step.status ?? ''] ?? '未开始'}</span>
              </li>
            ))}
          </ul>
        ) : <p className="sa-muted">暂无已分配步骤。</p>}
      </section>
      <section className="fleet-inspector-block">
        <h4>最近消息</h4>
        {messages.length > 0 ? (
          <ul className="fleet-inspector-list">
            {messages.map(message => (
              <li key={message.messageId}>
                <time>{clock(message.createdAt)}</time>
                <span>{clip(message.summary, MESSAGE_TEXT_MAX)}</span>
              </li>
            ))}
          </ul>
        ) : <p className="sa-muted">暂无消息。</p>}
      </section>
      <section className="fleet-inspector-block">
        <h4>最终回报</h4>
        <p className="sa-muted">{report ? clip(report, REPLY_TEXT_MAX) : '—'}</p>
      </section>
      <section className="fleet-inspector-block">
        <h4>配置 / 初始提示词</h4>
        <p className="sa-muted">—</p>
      </section>
      <footer className="fleet-inspector-actions">
        {node.canOpenSession && node.sessionId && (
          <button className="sa-text-btn" onClick={() => node.sessionId && onOpenConversation?.(node.sessionId)}>打开会话</button>
        )}
        <button className="sa-text-btn" onClick={() => onOpenRecord?.()}>任务详情</button>
        {fleetNode?.hasReport && <span className="fleet-inspector-tag">已汇报</span>}
      </footer>
    </aside>
  )
}
