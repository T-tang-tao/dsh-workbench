import React from 'react'
import type { WorkflowNode } from '../../shared/api.ts'
import type { FleetForest, FleetProps } from './fleetForest.ts'
import { REPLY_TEXT_MAX, fleetDetail } from './fleetForest.ts'
import { NODE_STATUS_LABEL, STAGE_LABEL, statusClass } from '../labels.ts'
import { clip } from '../fold.ts'

const reportLabel = { progress: '阶段进展，未交付', ready: '已提交，是否通过以验收为准', blocked: '受阻', failed: '失败', dropped: '已撤回' } as const

interface InspectorProps extends FleetProps {
  forest: FleetForest
  node: WorkflowNode | undefined
  onOpenConversation?: (sessionId: string) => void
  onOpenRecord?: () => void
}

export function AgentInspector({ task, store, node, onFocus, onOpenConversation, onOpenRecord }: InspectorProps) {
  if (!node) return null
  const ticketId = task.ticket.ticketId
  const detail = fleetDetail(store, ticketId)
  const wholeTask = node.kind === 'orchestrator'
  const exactSession = node.kind === 'session' ? node.sessionId : undefined
  const matchesSession = (sessionIds: string[], currentSessionId?: string) =>
    Boolean(exactSession && (sessionIds.includes(exactSession) || currentSessionId === exactSession))
  const assignments = detail?.assignments.filter(item => item.ticketId === ticketId
    && (wholeTask || (node.kind === 'session' ? matchesSession(item.sessionIds, item.currentSessionId)
      : Boolean(node.stage && item.stage === node.stage)))) ?? []
  const assignmentIds = new Set(assignments.map(item => item.assignmentId))
  if (!wholeTask && node.kind !== 'session' && node.stage) {
    for (const attempt of node.attempts ?? []) assignmentIds.add(attempt.assignmentId)
  }
  const latest = new Map<string, NonNullable<typeof detail>['reports'][number]>()
  for (const report of detail?.reports ?? []) {
    if (report.ticketId !== ticketId || (!wholeTask && !assignmentIds.has(report.assignmentId))
      || (node.kind === 'session' && report.sessionId !== exactSession)) continue
    const previous = latest.get(report.assignmentId)
    if (!previous || report.createdAt >= previous.createdAt) latest.set(report.assignmentId, report)
  }
  const results = [...latest.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const plan = task.ticket.plan.filter(item => wholeTask || (node.kind === 'session'
    ? assignments.some(assignment => assignment.stepId === item.id)
    : Boolean(node.stage && item.stage === node.stage)))
  const expected = [...new Set((assignments.length
    ? assignments.map(item => item.expectedOutput)
    : plan.map(item => item.instruction)).map(item => item.trim()).filter(Boolean))]
  const evaluation = detail?.eval
  const scopedEval = evaluation?.ticketId === ticketId
    && (wholeTask || (node.kind !== 'session' && assignmentIds.has(evaluation.assignmentId))) ? evaluation : undefined
  return (
    <aside className="fleet-inspector" aria-label="节点结果">
      <header className="fleet-inspector-head">
        <span className={'sa-dot ' + statusClass(node.status)} />
        <strong>{node.stage ? STAGE_LABEL[node.stage] : node.roleLabel}结果</strong>
        <span className="fleet-inspector-sub">{NODE_STATUS_LABEL[node.status] ?? node.status}</span>
        <button className="sa-text-btn" onClick={() => onFocus(null)} aria-label="取消聚焦">✕</button>
      </header>
      <section className="fleet-inspector-block">
        <h4>预期交付</h4>
        {expected.length ? <ul className="fleet-inspector-list">{expected.map(item => <li key={item}>{clip(item, REPLY_TEXT_MAX)}</li>)}</ul>
          : <p className="sa-muted">{wholeTask ? task.ticket.goal : '暂无明确交付项。'}</p>}
      </section>
      <section className="fleet-inspector-block">
        <h4>实际结果与证据</h4>
        {!detail ? <p className="sa-muted">尚未取得节点的结果记录。</p> : !results.length ? <p className="sa-muted">此节点暂无交付报告。</p> : results.map(result =>
          <article key={result.reportId}>
            <p><strong>{reportLabel[result.state]}：</strong>{clip(result.summary, REPLY_TEXT_MAX)}</p>
            {result.evidence.length > 0 && <ul className="fleet-inspector-list">{result.evidence.map((item, index) =>
              <li key={index}><span>{item.acId}</span><code>{item.locator}</code><span>{item.note}</span></li>)}</ul>}
            {result.unresolved.length > 0 && <p>尚未解决：{result.unresolved.join('；')}</p>}
            {result.humanAction && <p>需要处理：{result.humanAction}</p>}
          </article>)}
        {scopedEval && <p>本阶段验收：{scopedEval.summary}</p>}
      </section>
      <footer className="fleet-inspector-actions">
        <button className="sa-text-btn" onClick={() => onOpenRecord?.()}>完整任务记录</button>
        {node.canOpenSession && node.sessionId && onOpenConversation && <details><summary>排查执行过程</summary>
          <button className="sa-text-btn" onClick={() => node.sessionId && onOpenConversation(node.sessionId)}>查看执行会话</button>
        </details>}
      </footer>
    </aside>
  )
}
