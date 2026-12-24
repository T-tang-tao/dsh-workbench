import React, { useState } from 'react'
import type { TicketDetailView } from '../../../../superagent/shared/api.js'
import { Block } from '../AgentCenterCommon.js'

const PAGE_SIZE = 8

export function TicketExecutionEvidence({ detail, onOpenWork }: { detail: TicketDetailView; onOpenWork?: (id: string) => void }) {
  const [page, setPage] = useState(0)
  const sessions = detail.sessions.filter(session => session.ticketId === detail.ticket.ticketId)
    .slice().sort((a, b) => b.startedAt.localeCompare(a.startedAt) || a.sessionId.localeCompare(b.sessionId))
  const assignments = new Map(detail.assignments.filter(item => item.ticketId === detail.ticket.ticketId)
    .map(item => [item.assignmentId, item]))
  const pageCount = Math.max(1, Math.ceil(sessions.length / PAGE_SIZE))
  const currentPage = Math.min(page, pageCount - 1)
  const workId = detail.ticket.scenarioComposition?.workId

  return <Block title="能力与执行证据">
    {workId && onOpenWork && <p><button type="button" className="twb-ac-link" onClick={() => onOpenWork(workId)}>查看关联 Work 的运行与产物</button></p>}
    {detail.policy && detail.policy.projectId === detail.ticket.projectId
      ? <details>
        <summary>任务策略 · v{detail.policy.version}</summary>
        <p>权限上限 · {detail.policy.permissionCeiling}</p>
        {!!detail.policy.allowedTools.length && <p>工具允许清单 · {detail.policy.allowedTools.join('、')}</p>}
        {!!detail.policy.deniedTools.length && <p>工具禁止清单 · {detail.policy.deniedTools.join('、')}</p>}
        <p className="twb-ac-muted">实际调用还需通过对应步骤的门禁与审批。</p>
      </details> : <p className="twb-ac-muted">任务策略未上报。</p>}
    {sessions.length > 64 && <p className="twb-ac-muted">新增工具和测试资产证据仅随最近 64 个会话显示。</p>}
    {!sessions.length && <p className="twb-ac-muted">尚无会话证据。</p>}
    <ul className="twb-ac-artifact-list">{sessions.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE).map(session => {
      const assignment = assignments.get(session.assignmentId)
      const reports = detail.reports.filter(report => report.ticketId === session.ticketId
        && report.assignmentId === assignment?.assignmentId && report.sessionId === session.sessionId)
      const reviews = detail.reviews.filter(review => review.ticketId === session.ticketId
        && review.assignmentId === assignment?.assignmentId && review.sessionId === session.sessionId)
      const artifacts = assignment ? detail.deliverables.filter(item => item.ticketId === session.ticketId
        && item.assignmentId === assignment.assignmentId) : []
      return <li key={session.sessionId}><div>
        <strong>{session.agentId} · {session.preset}</strong>
        <p><code>{session.sessionId}</code>{assignment && <> · Assignment <code>{assignment.assignmentId}</code></>}</p>
        <div className="twb-ac-muted">
          {session.promptTrace ? <details>
            <summary>派发 Prompt · {session.promptTrace.pack} v{session.promptTrace.packVersion}</summary>
            <p>插件版本 <code>{session.promptTrace.pluginVersion}</code></p>
            <p>组合摘要 <code>{session.promptTrace.composedHash}</code></p>
            {session.promptTrace.teamRules
              ? <p>团队规则 · v{session.promptTrace.teamRules.revision} <code>{session.promptTrace.teamRules.hash}</code></p>
              : <p>团队规则版本未上报。</p>}
            <ul className="twb-plain-list">{session.promptTrace.fragments.map(item => <li key={item.id}><span>{item.id} · v{item.version}</span><code>{item.hash}</code></li>)}</ul>
          </details> : <p>Prompt 派发版本未上报。</p>}
          <p>Skill 实际加载未上报。</p>
        </div>
        {session.toolEvidence?.length ? <details>
          <summary>最近工具结果 · {session.toolEvidence.length} 条</summary>
          <ul className="twb-plain-list">{session.toolEvidence.map(item => <li key={item.resultSeq}>
            <code>{item.tool}</code><span>{item.outcome === 'error' ? '工具返回错误' : '工具已返回'}</span>
            <span className="twb-ac-muted">事件 {item.callSeq} → {item.resultSeq}</span>
          </li>)}</ul>
        </details> : <p className="twb-ac-muted">无可核对的工具结果记录。</p>}
        <div>
          {session.testAssetWrites?.map(item => <p key={item.kind + ':' + item.revision}>
            测试资产已保存 · {item.kind === 'script' ? '脚本' : '数据'} · 修订 <code>{item.revision}</code>
          </p>)}
          {reports.map(item => <p key={item.reportId}>会话汇报 <code>{item.reportId}</code></p>)}
          {reviews.map(item => <p key={item.reviewId}>会话审核 <code>{item.reviewId}</code></p>)}
          {artifacts.map(item => <p key={item.deliverableId}>分派交付物 <code>{item.deliverableId}</code> · v{item.version}</p>)}
        </div>
      </div></li>
    })}</ul>
    {pageCount > 1 && <div className="twb-inline-actions" aria-label="会话证据分页">
      <button type="button" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>上一页</button>
      <span>{currentPage + 1} / {pageCount}</span>
      <button type="button" disabled={currentPage + 1 >= pageCount} onClick={() => setPage(currentPage + 1)}>下一页</button>
    </div>}
  </Block>
}
