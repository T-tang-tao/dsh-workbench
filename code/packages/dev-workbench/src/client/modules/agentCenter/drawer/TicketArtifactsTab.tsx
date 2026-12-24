import React from 'react'
import type { TicketDetailView, SessionToolAuditView } from '../../../../superagent/shared/api.js'
import { REVIEW_RESULT_LABEL, time } from '../../../../superagent/client/labels.js'
import { TicketExecutionEvidence } from './TicketExecutionEvidence.js'
import { Badge } from '../../../ui.js'
import { redactEvidenceText as redact } from '../../../../shared/evidence-redaction.js'
import {
  COVERAGE_STATUS_LABEL, EVAL_GATE_LABEL, REPORT_STATE_LABEL, REVIEW_CATEGORY_LABEL, REVIEW_SEVERITY_LABEL,
  REVIEW_TARGET_TEXT, Block, EmptyBlock, label, toneOf,
} from '../AgentCenterCommon.js'

/**
 * 详情 Drawer · 交付物：reports / reviews / eval / deliverables / evidence 分区展示。
 * 每一类没有记录时各自说明「无记录」，不造占位，也不把未执行写成通过。
 */
export function TicketArtifactsTab({ detail, onOpenWork, onToolAudit }: { detail: TicketDetailView; onOpenWork?: (id: string) => void; onToolAudit?: (ticketId: string, sessionId: string) => Promise<SessionToolAuditView> }): React.ReactElement {
  const evidence = detail.reports.flatMap(report => report.evidence.map(item => ({ ...item, reportId: report.reportId, createdAt: report.createdAt })))
  const empty = detail.reports.length === 0 && detail.reviews.length === 0 && !detail.eval
    && detail.deliverables.length === 0 && evidence.length === 0
  if (empty) {
    return <div className="twb-ac-tab-artifacts">
      <TicketExecutionEvidence key={detail.ticket.ticketId} detail={detail} onOpenWork={onOpenWork} onToolAudit={onToolAudit} />
      <EmptyBlock title="还没有交付物或产物记录" detail="执行 Agent 汇报后才会产生汇报、证据与交付物；未执行不代表通过。" />
    </div>
  }
  return <div className="twb-ac-tab-artifacts">
    <TicketExecutionEvidence key={detail.ticket.ticketId} detail={detail} onOpenWork={onOpenWork} onToolAudit={onToolAudit} />
    <Block title={`交付物（${detail.deliverables.length}）`}>
      {detail.deliverables.length === 0
        ? <p className="twb-ac-muted">没有交付物记录。</p>
        : <ul className="twb-ac-artifact-list">{detail.deliverables.map(item => <li key={item.deliverableId}>
          <div>
            <strong>{redact(item.name || item.deliverableId)}</strong>
            <p className="twb-ac-muted">类型 {item.kind || '未记录'} · 版本 v{item.version}{item.assetKind ? ` · 资产 ${item.assetKind}` : ''}{item.assetId ? ` · ${item.assetId}` : ''}</p>
            {item.path && <code>{redact(item.path)}</code>}
          </div>
          <span className="twb-ac-muted">{time(item.createdAt)}</span>
        </li>)}</ul>}
    </Block>

    <Block title={`汇报（${detail.reports.length}）`}>
      {detail.reports.length === 0
        ? <p className="twb-ac-muted">没有汇报记录。</p>
        : <ul className="twb-ac-artifact-list">{detail.reports.map(report => <li key={report.reportId}>
          <div>
            <div className="twb-ac-inline">
              <Badge tone={toneOf(report.state)}>{label(REPORT_STATE_LABEL, report.state)}</Badge>
              {report.receiptState === 'pending' && <Badge tone="amber">待恢复写入</Badge>}
              {report.receiptState === 'conflict' && <Badge tone="red">写入冲突</Badge>}
              <code>{report.reportId}</code>
              <span className="twb-ac-muted">{time(report.createdAt)}</span>
            </div>
            {report.receiptError && <p className="twb-ac-warn-text">{redact(report.receiptError)}</p>}
            <p>{report.summary ? redact(report.summary) : '未填写汇报摘要'}</p>
            {report.unresolved.length > 0 && <p className="twb-ac-warn-text">未解决：{report.unresolved.map(redact).join('；')}</p>}
            {report.humanAction && <p className="twb-ac-warn-text">需要人工：{redact(report.humanAction)}</p>}
            <p className="twb-ac-muted">Assignment {report.assignmentId} · Session {report.sessionId} · 证据 {report.evidence.length} 条</p>
          </div>
        </li>)}</ul>}
    </Block>

    <Block title={`审核（${detail.reviews.length}）`}>
      {detail.reviews.length === 0
        ? <p className="twb-ac-muted">没有审核记录。</p>
        : <ul className="twb-ac-artifact-list">{detail.reviews.map(review => <li key={review.reviewId}>
          <div>
            <div className="twb-ac-inline">
              <Badge tone={toneOf(review.result)}>{label(REVIEW_RESULT_LABEL, review.result)}</Badge>
              <span>{label(REVIEW_TARGET_TEXT, review.targetKind)}</span>
              <span className="twb-ac-muted">第 {review.round} 轮 · {time(review.createdAt)}</span>
            </div>
            <p>{review.summary ? redact(review.summary) : '未填写审核摘要'}</p>
            <p className="twb-ac-muted">审核 Agent {review.reviewerAgentId} · 阶段 {review.stage} · 会话 {review.sessionId}</p>
            {review.findings.length > 0 && <ul className="twb-ac-findings">{review.findings.map(finding => <li key={finding.id}>
              <Badge tone={finding.severity === 'BLOCKER' || finding.severity === 'CRITICAL' ? 'red' : finding.severity === 'MAJOR' ? 'amber' : 'gray'}>{label(REVIEW_SEVERITY_LABEL, finding.severity)}</Badge>
              <Badge tone="gray">{label(REVIEW_CATEGORY_LABEL, finding.category)}</Badge>
              <span>{redact(finding.problem)}{finding.file ? `（${redact(finding.file)}${finding.line ? `:${finding.line}` : ''}）` : ''}</span>
            </li>)}</ul>}
            {review.coverage && review.coverage.length > 0 && <p className="twb-ac-muted">AC 覆盖：{review.coverage.map(item => `${item.acId} ${label(COVERAGE_STATUS_LABEL, item.status)}`).join(' · ')}</p>}
          </div>
        </li>)}</ul>}
    </Block>

    <Block title="评测">
      {detail.eval
        ? <div>
          <div className="twb-ac-inline">
            <Badge tone={toneOf(detail.eval.gate)}>{label(EVAL_GATE_LABEL, detail.eval.gate)}</Badge>
            <code>{detail.eval.evalId}</code>
            <span className="twb-ac-muted">{time(detail.eval.createdAt)}</span>
          </div>
          <p>{detail.eval.summary ? redact(detail.eval.summary) : '未填写评测摘要'}</p>
          <ul className="twb-ac-checks">{detail.eval.checks.map(check => <li key={check.name}>
            <Badge tone={check.ok ? 'green' : 'red'}>{check.ok ? '通过' : '未通过'}</Badge>
            <span>{check.name}</span>
            {check.detail && <span className="twb-ac-muted">{redact(check.detail)}</span>}
          </li>)}</ul>
        </div>
        : <p className="twb-ac-muted">没有评测记录；这不等于评测通过。</p>}
    </Block>

    <Block title={`证据（${evidence.length}）`}>
      {evidence.length === 0
        ? <p className="twb-ac-muted">没有证据记录。</p>
        : <ul className="twb-ac-artifact-list">{evidence.map((item, index) => <li key={`${item.reportId}:${item.acId}:${index}`}>
          <div>
            <strong>{item.acId || '未关联 AC'} · {item.kind || '未记录类型'}</strong>
            <code>{item.locator ? redact(item.locator) : '未记录定位'}</code>
            {item.note && <p className="twb-ac-muted">{redact(item.note)}</p>}
            <p className="twb-ac-muted">来自汇报 {item.reportId}</p>
          </div>
        </li>)}</ul>}
    </Block>
  </div>
}
