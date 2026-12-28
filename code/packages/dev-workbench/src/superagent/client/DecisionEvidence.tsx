import React, { useState } from 'react'
import type { TicketDetailView } from '../shared/api.ts'
import type { PendingTicketDecision } from './human-decision.ts'
import { redactEvidenceText } from '../../shared/evidence-redaction.ts'

export function useDecisionEvidence(detail: TicketDetailView, pending?: PendingTicketDecision) {
  const { ticket, decisionContext: context, eval: evaluation } = detail
  const [seen, setSeen] = useState(context)
  const prior = pending?.context ?? seen
  const changed = !!prior && !!context && (prior.contextHash !== context.contextHash || prior.revision !== context.revision)
  const blocker = detail.passBlocker || (!evaluation || evaluation.gate !== 'PASS'
    ? '本阶段评估尚未通过，请核对验收证据。'
    : evaluation.ticketId !== ticket.ticketId || evaluation.evalId !== ticket.latestEvalId
      || evaluation.assignmentId !== ticket.activeAssignmentId ? '评估不属于当前分派，请刷新详情。'
      : detail.approvals.some(row => row.status === 'pending') ? '请先处理待审批事项。' : undefined)
  const evidence = <div style={{ overflowWrap: 'anywhere' }}>
    {context ? <p>版本 {context.revision} · 证据摘要 {context.contextHash}</p>
      : <p role="alert">缺少验收依据，请刷新详情或升级工作台。</p>}
    {changed && <div role="alert">
      <p>验收依据已变化。上次查看的是版本 {prior.revision} · 证据摘要 {prior.contextHash}</p>
      {!pending && <button type="button" onClick={() => setSeen(context)}>已重新核对当前证据</button>}
    </div>}
    {blocker && <p>{redactEvidenceText(blocker)}</p>}
    {pending?.state === 'unknown-error' && <p role="status">提交结果未知，重试只会发送原决定和原备注。</p>}
  </div>
  return { evidence, locked: !!pending || !context || changed, passBlocked: !!blocker }
}
