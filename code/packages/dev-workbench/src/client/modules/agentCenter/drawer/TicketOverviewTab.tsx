import { redactEvidenceText } from '../../../../shared/evidence-redaction.ts'
import { useDecisionEvidence } from '../../../../superagent/client/DecisionEvidence.tsx'
import React, { useEffect, useRef, useState } from 'react'
import { Bot, Check, MessageSquare, Package, Pause, Play, RefreshCw, RotateCcw, ShieldCheck, Square, TriangleAlert, Users } from 'lucide-react'
import type {
  Decision, RetryMode, ReviewTargetKind, TaskWorkflow, TicketDetailView, VersionHandoffInput,
} from '../../../../superagent/shared/api.js'
import { PLAN_ROLE_LABEL, STATUS_LABEL, STAGE_LABEL, WAITING_ON_LABEL, failureText, time } from '../../../../superagent/client/labels.js'
import {
  acceptanceSummary, eventFeed, pendingApprovalsOf, type TicketPodView,
} from '../agentCenterView.js'
import { Badge } from '../../../ui.js'
import { VersionHandoffPanel } from './VersionHandoffPanel.js'
import {
  ACCEPTANCE_STATUS_LABEL, APPROVAL_STATUS_LABEL, ASSIGNMENT_STATUS_LABEL, Banner, Block, Facts, Progress, StatusTag, label,
} from '../AgentCenterCommon.js'

/**
 * 详情 Drawer · 总览首屏。
 *
 * 回答五个问题：这是哪条需求、现在谁在做、下一步/在等什么、有什么风险、验收走到哪；
 * 写操作只调用页面 store 的 action/retry/startReview/decide/approve，不本地改状态；
 * 历史记录只读，隐藏全部写操作。
 */
export function TicketOverviewTab({ detail, task, pod, isHistory, busy, actionError, onOpenSession, onAction, onRetry, onConfirmHandoff, onStartReview, pendingDecision, onDecide, onApprove, onRefresh, onOpenArtifacts, onClearActionError }: {
  detail: TicketDetailView
  task: TaskWorkflow
  pod: TicketPodView
  isHistory: boolean
  busy?: string
  actionError?: string
  onOpenSession: (sessionId: string) => void
  onAction: (kind: 'start' | 'continue' | 'pause' | 'resume' | 'cancel') => void
  onRetry: (mode: RetryMode) => void
  onConfirmHandoff?: (input: VersionHandoffInput) => void
  onStartReview: (target: ReviewTargetKind) => void
  pendingDecision?: import('../../../../superagent/client/human-decision.ts').PendingTicketDecision
  onDecide: (decision: Decision, note: string, replay?: boolean) => void
  onApprove: (approvalId: string, approve: boolean, scope: 'once' | 'session' | 'ticket') => void
  onRefresh: () => void
  onOpenArtifacts?: () => void
  onClearActionError?: () => void
}): React.ReactElement {
  const ticket = detail.ticket
  const review = useDecisionEvidence(detail, pendingDecision)
  const acceptance = acceptanceSummary(ticket)
  const approvals = isHistory ? [] : [...pendingApprovalsOf(detail), ...detail.approvals.filter(item => item.decisionComplete === false)]
  const events = eventFeed(task, detail).slice(0, 5)
  const evidenceCount = detail.reports.reduce((sum, report) => sum + report.evidence.length, 0)
  const acceptanceRef = useRef<HTMLDivElement>(null)
  const [note, setNote] = useState('')
  const [confirmCancel, setConfirmCancel] = useState(false)
  const writable = !isHistory
  const anyBusy = Boolean(busy)
  const keyOf = (suffix: string): string => `${ticket.ticketId}:${suffix}`
  const busyLabel = (suffix: string, text: string): string => busy === keyOf(suffix) ? '处理中…' : text

  // REVIEW 状态打开详情时把验收区滚进视野：用户先看到要决定的事，而不是从顶部找。
  useEffect(() => {
    if (ticket.status !== 'REVIEW') return
    acceptanceRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [ticket.status, ticket.ticketId])

  return <div className="twb-ac-tab-overview">
    <Block title="状态">
      <div className="twb-ac-inline twb-ac-overview-status">
        <StatusTag status={pod.bucket === 'unknown' ? undefined : ticket.status} text={pod.statusLabel} />
        <span>阶段 {STAGE_LABEL[ticket.stage]}</span>
        <span className="twb-ac-muted">{pod.typeLabel}</span>
        {ticket.priority && <Badge tone={ticket.priority === 'P0' ? 'red' : ticket.priority === 'P1' ? 'amber' : 'gray'}>{ticket.priority}</Badge>}
      </div>
      <p className="twb-ac-phrase">{pod.statusPhrase}</p>
      <Facts items={[
        { label: '需求编号', value: <code>{ticket.ticketId}</code> },
        { label: '最近更新', value: time(ticket.updatedAt) },
        { label: '步骤尝试', value: ticket.stepAttempt === undefined ? '—' : `${ticket.stepAttempt} / ${ticket.maxAttempts}` },
      ]} />
    </Block>

    {ticket.versionTarget && <Block title="版本与分支">
      <Facts items={[
        { label: '版本', value: ticket.versionTarget.releaseId },
        { label: '远端仓库', value: ticket.versionTarget.repository },
        { label: '任务分支', value: <code>sa/{ticket.ticketId.toLowerCase()}</code> },
        { label: 'PR 目标', value: <code>{ticket.versionTarget.integrationBranch}</code> },
        { label: '最终目标', value: <code>{ticket.versionTarget.finalTarget}</code> },
        { label: '绑定时基线', value: <code title={ticket.versionTarget.initialBaseCommit}>{ticket.versionTarget.initialBaseCommit.slice(0, 12)}</code> },
        { label: '版本负责人', value: ticket.versionTarget.owner },
        { label: '版本交付', value: detail.versionDelivery?.state === 'final' ? '已合入最终目标'
          : detail.versionDelivery?.state === 'pending' ? '已合入版本 · 候选待版本验收'
          : detail.versionDelivery?.state === 'integrated' ? '已合入版本 · 验收证据待核实' : '尚无可核实的合入记录' },
        ...(detail.versionDelivery && 'candidate' in detail.versionDelivery ? [{
          label: detail.versionDelivery.state === 'final' ? '验收提交' : '候选提交',
          value: <code title={detail.versionDelivery.candidate}>{detail.versionDelivery.candidate.slice(0, 12)}</code>,
        }] : []),
      ]} />
      <VersionHandoffPanel key={ticket.ticketId} ticket={ticket} readOnly={isHistory} busy={anyBusy} onConfirm={onConfirmHandoff} />
    </Block>}
    <Block title="当前执行者">
      {pod.currentExecutor
        ? <div className="twb-ac-executor">
          <Bot size={15} aria-hidden="true" />
          <div>
            <strong>{pod.currentExecutor.name}</strong>
            <p className="twb-ac-muted">{pod.currentExecutor.roleLabel}{pod.currentExecutor.stage ? ` · ${STAGE_LABEL[pod.currentExecutor.stage]}` : ''} · 状态 {label(ASSIGNMENT_STATUS_LABEL, pod.currentExecutor.status, pod.currentExecutor.status)}</p>
          </div>
          {pod.currentExecutor.sessionId && <button type="button" className="twb-ac-link" onClick={() => onOpenSession(pod.currentExecutor!.sessionId as string)}><MessageSquare size={13} />打开会话</button>}
        </div>
        : <p className="twb-ac-muted">当前没有 Worker 执行：没有活动的 Assignment/Session，不显示为执行中。</p>}
    </Block>

    <Block title="下一步与等待">
      <p>{task.nextAction.label ? `下一步：${task.nextAction.label}` : 'Host 当前没有给出下一步动作。'}</p>
      {task.nextAction.detail && <p className="twb-ac-muted">{task.nextAction.detail}</p>}
      <p className="twb-ac-muted">
        {task.ticket.waitingOn ? `等待：${WAITING_ON_LABEL[task.ticket.waitingOn]}` : '等待：未标注'}
        {pod.queuePosition !== undefined ? ` · 队列第 ${pod.queuePosition} 位` : ''}
        {pod.pendingApprovals > 0 ? ` · 待审批 ${pod.pendingApprovals} 项` : ''}
      </p>
    </Block>

    {writable && <Block title="操作" actions={<button type="button" disabled={anyBusy} onClick={onRefresh}><RefreshCw size={13} />刷新</button>}>
      {actionError && <Banner tone="error" title="动作未完成" detail={actionError} onDismiss={onClearActionError} />}
      <div className="twb-ac-actions-row">
        {ticket.status === 'READY' && <>
          <button type="button" className="twb-primary" disabled={anyBusy} aria-busy={busy === keyOf('start') || undefined} onClick={() => onAction('start')}><Play size={14} />{busyLabel('start', '启动')}</button>
          {task.nextAction.kind === 'start-review' && <button type="button" disabled={anyBusy} aria-busy={busy === keyOf('review') || undefined} onClick={() => onStartReview(task.nextAction.targetKind ?? 'requirement')}><ShieldCheck size={14} />{busyLabel('review', '启动独立审核')}</button>}
        </>}
        {(ticket.status === 'CREATED' || ticket.status === 'PLANNING') && <button type="button" className="twb-primary" disabled={anyBusy} aria-busy={busy === keyOf('continue') || undefined} onClick={() => onAction('continue')}><Play size={14} />{busyLabel('continue', '继续')}</button>}
        {ticket.status === 'READY' && !ticket.queuedAt && <button type="button" disabled={anyBusy} aria-busy={busy === keyOf('pause') || undefined} onClick={() => onAction('pause')}><Pause size={14} />{busyLabel('pause', '暂停待启动')}</button>}
        {(ticket.status === 'ASSIGNED' || ticket.status === 'IN_PROGRESS') && <button type="button" disabled={anyBusy} aria-busy={busy === keyOf('pause') || undefined} onClick={() => onAction('pause')}><Pause size={14} />{busyLabel('pause', '暂停')}</button>}
        {ticket.status === 'PAUSED' && <button type="button" className="twb-primary" disabled={anyBusy} aria-busy={busy === keyOf('resume') || undefined} onClick={() => onAction('resume')}><Play size={14} />{busyLabel('resume', '恢复')}</button>}
        {ticket.versionHandoff?.state !== 'pending' && (ticket.status === 'BLOCKED' || ticket.status === 'FAILED') && <button type="button" disabled={anyBusy} aria-busy={busy === keyOf('retry') || undefined} onClick={() => onRetry('new-session')}><RotateCcw size={14} />{busyLabel('retry', ticket.versionHandoff?.state === 'confirmed' ? '开始接手' : '重试（新会话）')}</button>}
        {ticket.status === 'REVIEW' && <button type="button" className="twb-primary" onClick={() => acceptanceRef.current?.scrollIntoView?.({ block: 'nearest' })}><Check size={14} />去验收区做决定</button>}
        {(ticket.status === 'BLOCKED' || ticket.status === 'FAILED') && (confirmCancel
          ? <>
            <button type="button" className="twb-danger" disabled={anyBusy} aria-busy={busy === keyOf('cancel') || undefined} onClick={() => { setConfirmCancel(false); onAction('cancel') }}><Square size={14} />{busyLabel('cancel', '确认取消需求')}</button>
            <button type="button" disabled={anyBusy} onClick={() => setConfirmCancel(false)}>保留</button>
          </>
          : <button type="button" className="twb-danger" disabled={anyBusy} onClick={() => setConfirmCancel(true)}><Square size={14} />取消需求</button>)}
      </div>
      {writable && <p className="twb-ac-muted">动作由 Host 状态机校验；成功后页面会重新读取快照，不在本地乐观改状态。</p>}
    </Block>}

    <Block title="风险与人工事项">
      {pod.attention.length > 0
        ? <ul className="twb-ac-attention-list">{pod.attention.map((item, index) => <li key={`${item.text}:${index}`} className={`is-${item.tone}`}><TriangleAlert size={13} aria-hidden="true" />{item.text}</li>)}</ul>
        : <p className="twb-ac-muted">当前无待处理事项。</p>}
      {pod.conflicts.length > 0 && <div className="twb-ac-conflicts" role="status">
        <strong>状态待同步</strong>
        {pod.conflicts.map((item, index) => <p key={`${item}:${index}`}>{item}</p>)}
        <button type="button" className="twb-ac-link" onClick={onRefresh}><RefreshCw size={12} />刷新复核</button>
      </div>}
    </Block>

    {approvals.length > 0 && <Block title={`待审批 ${approvals.length} 项`}>
      <div className="twb-ac-approvals">{approvals.map(approval => {
        const approvalBusy = busy === `${ticket.ticketId}:approval:${approval.approvalId}`
        const git = approval.operation.startsWith('git:')
        return <div className="twb-ac-approval" key={approval.approvalId}>
          <div>
            <strong>{approval.tool} · {redactEvidenceText(approval.operation)}</strong>
            <p>{redactEvidenceText(approval.reason || '未填写申请原因')}</p>
            <p className="twb-ac-muted">{label(APPROVAL_STATUS_LABEL, approval.status)} · {time(approval.createdAt)}{approval.sessionId ? ` · 会话 ${approval.sessionId}` : ''}</p>
          </div>
          {approval.decisionComplete === false
            ? <button type="button" disabled={anyBusy} onClick={() => onApprove(approval.approvalId, approval.status === 'approved', approval.requestedScope ?? 'once')}>核对原审批并补记回执</button>
            : <>
          <div className="twb-ac-approval-actions">
            <button type="button" disabled={anyBusy} aria-busy={approvalBusy || undefined} onClick={() => onApprove(approval.approvalId, true, 'once')}>{approvalBusy ? '处理中…' : '批准一次'}</button>
            {!git && <><button type="button" disabled={anyBusy || !approval.sessionId} onClick={() => onApprove(approval.approvalId, true, 'session')}>批准本会话</button>
            <button type="button" disabled={anyBusy} onClick={() => onApprove(approval.approvalId, true, 'ticket')}>批准本任务</button></>}
            <button type="button" className="twb-danger" disabled={anyBusy} onClick={() => onApprove(approval.approvalId, false, 'once')}>拒绝</button>
          </div></>}
        </div>
      })}</div>
    </Block>}

    <Block title="阶段进度与验收">
      <div ref={acceptanceRef}>
        <Progress passed={pod.progress.passed} total={pod.progress.total} percent={pod.progress.percent} />
        <div className="twb-ac-rail" aria-label="阶段轨道">
          {pod.stages.map(stage => <span key={stage.stage} className={`twb-ac-rail-seg is-${stage.state}${stage.current ? ' is-current' : ''}`}>
            <strong>{stage.label}</strong>
            <small>{stage.stateLabel}{stage.summary ? ` · ${stage.summary}` : ''}</small>
          </span>)}
        </div>
        <p>验收标准：{acceptance.text}</p>
        {ticket.acceptance.length > 0
          ? <ul className="twb-ac-ac-list">{ticket.acceptance.map(item => <li key={item.acId}>
            <Badge tone={item.status === 'met' ? 'green' : item.status === 'unmet' ? 'red' : 'gray'}>{ACCEPTANCE_STATUS_LABEL[item.status]}</Badge>
            <span>{item.text || '未填写验收内容'}</span>
            <code>{item.acId}</code>
          </li>)}</ul>
          : <p className="twb-ac-muted">该需求没有填写验收标准；不能把「未填写」当成通过。</p>}
      </div>
      {writable && ticket.status === 'REVIEW' && <div className="twb-ac-decide" aria-label="验收决定">
        <strong>验收决定</strong>
        {review.evidence}
        {pendingDecision?.state === 'unknown-error' && <button type="button" disabled={anyBusy}
          onClick={() => onDecide(pendingDecision.input.decision, pendingDecision.input.note ?? '', true)}>
          重试原决定（版本 {pendingDecision.input.expectedRevision}）</button>}
        <label className="twb-ac-note">
          <span>备注（选择「不完整」或「不通过」时必填）</span>
          <textarea value={note} rows={3} placeholder="说明依据、缺口或退回原因" onChange={event => setNote(event.target.value)} />
        </label>
        <div className="twb-ac-actions-row">
          {([
            { value: 'PASS', text: '通过' },
            { value: 'FAIL', text: '不通过', needNote: true },
            { value: 'NEEDS_REVIEW', text: '需复核' },
            { value: 'INCOMPLETE', text: '不完整', needNote: true },
          ] as { value: Decision; text: string; needNote?: boolean }[]).map(item => <button
            type="button"
            key={item.value}
            className={item.value === 'PASS' ? 'twb-primary' : item.value === 'FAIL' ? 'twb-danger' : undefined}
            disabled={anyBusy || review.locked || (item.value === 'PASS' && review.passBlocked) || (!!item.needNote && !note.trim())}
            title={item.needNote && !note.trim() ? '该决定必须填写备注' : undefined}
            aria-busy={busy === keyOf('decide') || undefined}
            onClick={() => onDecide(item.value, note.trim())}
          >{busy === keyOf('decide') ? '提交中…' : item.text}</button>)}
        </div>

      </div>}
    </Block>

    <Block title="团队">
      {pod.participants.length > 0
        ? <ul className="twb-ac-participant-mini">{pod.participants.map(item => <li key={item.agentId}>
          <Users size={13} aria-hidden="true" />
          <span>{item.name}{item.current ? '（当前）' : ''}</span>
          <span className="twb-ac-muted">{item.roles.length ? item.roles.map(role => label(PLAN_ROLE_LABEL, role, role)).join(' / ') : '未记录角色'} · 分派 {item.attempts} 次 · 已核对会话 {item.sessionIds.length} 个</span>
          {item.sessionIds.length > 0 && <button type="button" className="twb-ac-link" onClick={() => onOpenSession(item.sessionIds[item.sessionIds.length - 1])}><MessageSquare size={12} />打开会话</button>}
        </li>)}</ul>
        : <p className="twb-ac-muted">还没有真实的执行参与记录（参与者只来自 attempts）。</p>}
    </Block>

    <Block title="最近事件">
      {events.length > 0
        ? <ul className="twb-ac-event-mini">{events.map(event => <li key={event.id}>
          <span className="twb-ac-muted">{time(event.at)}</span>
          <span>{event.text}</span>
        </li>)}</ul>
        : <p className="twb-ac-muted">还没有事件记录。</p>}
    </Block>

    <Block title="产物" actions={onOpenArtifacts && <button type="button" className="twb-ac-link" onClick={onOpenArtifacts}><Package size={13} />查看交付物</button>}>
      <Facts items={[
        { label: '汇报', value: String(detail.reports.length) },
        { label: '审核', value: String(detail.reviews.length) },
        { label: '评测', value: detail.eval ? (detail.eval.gate === 'PASS' ? '已通过' : detail.eval.gate === 'FAIL' ? '未通过' : '不完整') : '无记录' },
        { label: '交付物', value: String(detail.deliverables.length) },
        { label: '证据', value: String(evidenceCount) },
      ]} />
      {writable && ticket.blockedReason && <p className="twb-ac-warn-text">阻塞原因：{failureText(ticket.blockedReason)}</p>}
    </Block>
  </div>
}
