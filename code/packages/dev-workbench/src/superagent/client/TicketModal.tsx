import { useDecisionEvidence } from './DecisionEvidence.tsx'
import { redactEvidenceText } from '../../shared/evidence-redaction.js'
import React, { useEffect, useState, useSyncExternalStore } from 'react'
import type {
  ApprovalView, AssignmentView, DeliverableView, EvalView, EventView, MandateView, PendingResidualRiskView, PolicyView,
  ReportView, ReviewView, RiskDecisionAction, RiskDecisionInput, ScenarioReplanPreview, SessionView, StageName, TicketDetailView, TicketView,
} from '../shared/api.ts'
import type { SuperagentStore } from './store.ts'
import type { SuperagentServices } from './session.ts'
import { scenarioRegistry } from '../../scenarios/builtins.ts'
import { dialogKeys, useDialogFocus } from '../../client/ui.js'
import { isStepBlocked, planRoleOf, stageIndex, topologicalPlan } from './collab.ts'
import {
  CATEGORY_LABEL, COVERAGE_LABEL, PLAN_ROLE_LABEL, PLAN_STATUS_LABEL, REPORT_LABEL, REVIEW_RESULT_LABEL, REVIEW_TARGET_LABEL,
  RISK_ACTION_LABEL, RISK_SEVERITY_LABEL, SEVERITY_LABEL, STAGE_LABEL, STATUS_LABEL, ctaLabelForKind, statusClass, time, failureText } from './labels.ts'

export type ResidualRiskSelectionMap = Record<string, { action?: RiskDecisionAction; note?: string }>

export function pruneResidualRiskSelections(
  selections: ResidualRiskSelectionMap,
  pending: readonly PendingResidualRiskView[],
): ResidualRiskSelectionMap {
  const valid = new Set(pending.map(item => item.riskKey))
  const next: ResidualRiskSelectionMap = {}
  for (const [key, value] of Object.entries(selections)) {
    if (valid.has(key)) next[key] = value
  }
  return next
}

export function evaluateResidualRiskFormState(
  pending: readonly PendingResidualRiskView[],
  selections: ResidualRiskSelectionMap,
): {
  unansweredCount: number
  hasRejection: boolean
  canPass: boolean
  decisions: RiskDecisionInput[]
  synthesizedNote: string
} {
  let unansweredCount = 0
  let hasRejection = false
  const decisions: RiskDecisionInput[] = []
  const escalatedParts: string[] = []
  const rejectedParts: string[] = []
  for (const risk of pending) {
    const choice = selections[risk.riskKey]
    if (!choice?.action) {
      unansweredCount += 1
      continue
    }
    const note = choice.note?.trim() || undefined
    decisions.push({ riskKey: risk.riskKey, action: choice.action, ...(note ? { note } : {}) })
    if (choice.action === 'escalate-unresolved') {
      hasRejection = true
      escalatedParts.push(`[${risk.id}] ${risk.statement}${note ? `（${note}）` : ''}`)
    } else if (choice.action === 'reject') {
      hasRejection = true
      rejectedParts.push(`[${risk.id}] ${risk.statement}${note ? `（${note}）` : ''}`)
    }
  }
  const noteParts: string[] = []
  if (escalatedParts.length) noteParts.push(`转阻塞未解决项：${escalatedParts.join('；')}`)
  if (rejectedParts.length) noteParts.push(`拒绝残余风险：${rejectedParts.join('；')}`)
  return {
    unansweredCount,
    hasRejection,
    canPass: pending.length === 0 || (unansweredCount === 0 && !hasRejection),
    decisions,
    synthesizedNote: noteParts.join('；'),
  }
}

function useSnapshot(store: SuperagentStore) {
  return useSyncExternalStore(store.subscribe, () => store.snapshot())
}

/** 完整记录抽屉：看板只回答「下一步」，五个 tab 的细节都在这里。 */
export function TicketModal({ store, services, ticketId, onClose, readOnlyExecution = false }: {
  store: SuperagentStore
  services: SuperagentServices
  ticketId: string
  onClose: () => void
  readOnlyExecution?: boolean
}) {
  const snap = useSnapshot(store)
  const [tab, setTab] = useState<'overview' | 'execution' | 'evidence' | 'permissions' | 'events'>('overview')
  const [decisionNote, setDecisionNote] = useState('')
  const [failReason, setFailReason] = useState('')

  useEffect(() => { void store.select(ticketId) }, [store, ticketId])
  const dialog = useDialogFocus<HTMLDivElement>()
  useEffect(() => {
    setTab('overview')
    setDecisionNote('')
    setFailReason('')
  }, [ticketId, snap.projectId])

  const detail = snap.detail?.ticket.ticketId === ticketId ? snap.detail : undefined
  return (
    <div className="sa-modal-backdrop" role="presentation" onMouseDown={onClose}>
      <div className="sa-modal" ref={dialog} onKeyDown={dialogKeys(dialog, onClose)} role="dialog" aria-modal="true" aria-label="任务详情" onMouseDown={event => event.stopPropagation()}>
        <button className="sa-modal-close" data-dialog-initial-focus onClick={onClose} aria-label="关闭">×</button>
        {!detail && <p className="sa-empty">读取任务详情…</p>}
        {detail && (
          <TicketDetail
            detail={detail}
            tab={tab}
            setTab={setTab}
            decisionNote={decisionNote}
            setDecisionNote={setDecisionNote}
            failReason={failReason}
            setFailReason={setFailReason}
            store={store}
            services={services}
            error={snap.error}
            readOnlyExecution={readOnlyExecution}
          />
        )}
      </div>
    </div>
  )
}

function TicketDetail({ detail, tab, setTab, decisionNote, setDecisionNote, failReason, setFailReason, store, services, error, readOnlyExecution }: {
  detail: TicketDetailView
  tab: 'overview' | 'execution' | 'evidence' | 'permissions' | 'events'
  setTab: (tab: 'overview' | 'execution' | 'evidence' | 'permissions' | 'events') => void
  decisionNote: string
  setDecisionNote: (value: string) => void
  failReason: string
  setFailReason: (value: string) => void
  store: SuperagentStore
  services: SuperagentServices
  error?: string
  readOnlyExecution: boolean
}) {
  const { ticket } = detail
  const [pending, setPending] = useState<'start' | 'continue' | 'pause' | 'resume' | 'cancel'>()
  const [confirmCancel, setConfirmCancel] = useState(false)
  const pendingApprovals = detail.approvals.filter(approval => approval.status === 'pending' || approval.decisionComplete === false)
  const openSession = (sessionId?: string): void => { if (sessionId) services.openConversation(sessionId) }
  // 动作必须自带 pending：之前取消没有任何进行中反馈，点了像没反应（用户反馈的“取消会卡住”）。
  const act = async (name: 'start' | 'continue' | 'pause' | 'resume' | 'cancel'): Promise<void> => {
    setPending(name)
    try { await store.action(name, ticket.ticketId) } finally { setPending(undefined) }
  }

  return (
    <>
      <header className="sa-detail-head">
        <div>
          <p className="sa-eyebrow">{ticket.ticketId} · {ticket.projectId}</p>
          <h2>{ticket.title}</h2>
          <p className="sa-meta">
            <em className={`sa-status ${statusClass(ticket.status)}`}>{STATUS_LABEL[ticket.status]}</em>
            <span>阶段 {STAGE_LABEL[ticket.stage]}</span>
            {ticket.stepAttempt !== undefined && <span>步骤尝试 {ticket.stepAttempt}/{ticket.maxAttempts}</span>}
            <span>更新 {time(ticket.updatedAt)}</span>
          </p>
        </div>
        <div className="sa-detail-actions">
          {!['COMPLETED', 'FAILED', 'CANCELLED'].includes(ticket.status) && (
            <button className="sa-btn" disabled={Boolean(pending)} onClick={() => setConfirmCancel(value => !value)}>取消任务</button>
          )}
          {ticket.status === 'READY' && (
            <button className="sa-btn primary" disabled={Boolean(pending)} onClick={() => void act('start')}>
              {pending === 'start' ? '启动中…' : '开始执行'}
            </button>
          )}
          {/* 验收只有「验收决策」四态一个入口；这里只负责把人带到那里。 */}
          {ticket.status === 'REVIEW' && (
            <button
              className="sa-btn primary"
              onClick={() => {
                setTab('overview')
                window.setTimeout(() => document.querySelector('.sa-decide')?.scrollIntoView({ block: 'center' }), 0)
              }}
            >
              {ticket.nextAction ? ctaLabelForKind(ticket.nextAction.kind, '查看验收') : '查看验收'}
            </button>
          )}
          {ticket.status === 'PAUSED' && (
            <button className="sa-btn primary" disabled={Boolean(pending)} onClick={() => void act('resume')}>
              {pending === 'resume' ? '恢复中…' : '恢复'}
            </button>
          )}
          {['ASSIGNED', 'IN_PROGRESS'].includes(ticket.status) && (
            <button className="sa-btn" disabled={Boolean(pending)} onClick={() => void act('pause')}>
              {pending === 'pause' ? '暂停中…' : '暂停'}
            </button>
          )}
        </div>
      </header>

      {confirmCancel && !['COMPLETED', 'FAILED', 'CANCELLED'].includes(ticket.status) && <section className="sa-block" aria-label="确认取消">
        <p>取消后不会再派工，任务从当前队列移入已结束；历史和证据仍可查看。</p>
        <div className="sa-row">
          <button className="sa-btn danger" disabled={Boolean(pending)} onClick={() => void act('cancel')}>{pending === 'cancel' ? '正在取消…' : '确认取消任务'}</button>
          <button className="sa-btn" disabled={Boolean(pending)} onClick={() => setConfirmCancel(false)}>保留任务</button>
        </div>
        {error && <p role="alert">{error}</p>}
      </section>}

      {ticket.blockedReason && <p className="sa-banner">{failureText(ticket.blockedReason)}</p>}

      {pendingApprovals.length > 0 && (
        <section className="sa-approval">
          <h3>待审批（{pendingApprovals.length}）</h3>
          {pendingApprovals.map(approval => (
            <div className="sa-approval-row" key={approval.approvalId}>
              <span><strong>{approval.tool}</strong> {redactEvidenceText(approval.operation)} · {redactEvidenceText(approval.reason)}</span>
              {approval.decisionComplete === false
                ? <button className="sa-btn small" onClick={() => void store.decideApproval(ticket.ticketId, approval.approvalId, approval.status === 'approved', approval.requestedScope ?? 'once')}>核对原审批并补记回执</button>
                : <span className="sa-approval-actions">
                <button className="sa-btn small" onClick={() => void store.decideApproval(ticket.ticketId, approval.approvalId, true, 'once')}>批准一次</button>
                {!approval.operation.startsWith('git:') && <>
                <button className="sa-btn small" disabled={!approval.sessionId} onClick={() => void store.decideApproval(ticket.ticketId, approval.approvalId, true, 'session')}>批准本会话</button>
                <button className="sa-btn small" onClick={() => void store.decideApproval(ticket.ticketId, approval.approvalId, true, 'ticket')}>批准本任务</button></>}
                <button className="sa-btn small danger" onClick={() => void store.decideApproval(ticket.ticketId, approval.approvalId, false, 'once')}>拒绝</button>
              </span>}
            </div>
          ))}
        </section>
      )}

      <nav className="sa-tabs">
        {(['overview', 'execution', 'evidence', 'permissions', 'events'] as const).map(key => (
          <button key={key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>
            {{ overview: '概览', execution: '执行', evidence: '证据', permissions: '权限', events: '事件' }[key]}
          </button>
        ))}
      </nav>

      {tab === 'overview' && <Overview detail={detail} decisionNote={decisionNote} setDecisionNote={setDecisionNote} failReason={failReason} setFailReason={setFailReason} store={store} error={error} />}
      {tab === 'execution' && <Execution assignments={detail.assignments} sessions={detail.sessions} openSession={openSession} readOnlyExecution={readOnlyExecution} />}
      {tab === 'evidence' && <Evidence reports={detail.reports} evalView={detail.eval} deliverables={detail.deliverables} reviews={detail.reviews} quality={detail.qualityHistory} />}
      {tab === 'permissions' && <Permissions policy={detail.policy} mandates={detail.mandates} approvals={detail.approvals} />}
      {tab === 'events' && <Events events={detail.events} />}
    </>
  )
}

function Overview({ detail, decisionNote, setDecisionNote, failReason, setFailReason, store, error }: {
  detail: TicketDetailView
  decisionNote: string
  setDecisionNote: (value: string) => void
  failReason: string
  setFailReason: (value: string) => void
  store: SuperagentStore
  error?: string
}) {
  const { ticket } = detail
  const [deciding, setDeciding] = useState<string>()
  const [riskSelections, setRiskSelections] = useState<ResidualRiskSelectionMap>({})
  const pendingRisks = detail.pendingResidualRisks ?? []
  const isFinalStage = !ticket.stages.some(item => item.name !== ticket.stage && item.status !== 'PASSED')
  const showFinalRiskSignoff = ticket.status === 'REVIEW' && isFinalStage && pendingRisks.length > 0
  const riskKeySignature = pendingRisks.map(item => item.riskKey).join('|')
  useEffect(() => {
    setRiskSelections(prev => pruneResidualRiskSelections(prev, pendingRisks))
  }, [ticket.ticketId, riskKeySignature])
  const riskState = evaluateResidualRiskFormState(showFinalRiskSignoff ? pendingRisks : [], riskSelections)
  // 验收决策必须自成一条反馈：host 侧拒绝（如「本阶段还有未完成的计划步骤」）
  // 以前只写进 store.error，被抽屉盖住，用户看到的就是点了没反应（F19）。
  const pending = store.pendingDecision(detail)
  const review = useDecisionEvidence(detail, pending)
  const locked = !!deciding || review.locked
  const decide = async (decision: 'PASS' | 'NEEDS_REVIEW' | 'INCOMPLETE' | 'FAIL', replay = false): Promise<void> => {
    setDeciding(decision)
    const decisionsToSend = showFinalRiskSignoff && riskState.decisions.length > 0 ? riskState.decisions : undefined
    const effectiveNote = decisionNote.trim() || (decision !== 'PASS' ? riskState.synthesizedNote : '')
    try { await store.decide(detail, decision, effectiveNote, replay, decisionsToSend) } finally { setDeciding(undefined) }
  }

  return (
    <div className="sa-pane">
      {ticket.scenarioComposition && detail.assignments.length === 0
        && ['CREATED', 'READY', 'BLOCKED'].includes(ticket.status) && store.canReconfirmScenario()
        && <ScenarioReplanPanel key={`${ticket.ticketId}:${ticket.revision}`} ticket={ticket} store={store} />}
      <section className="sa-block">
        <h3>目标</h3>
        <p className="sa-goal">{ticket.goal}</p>
        {ticket.links.length > 0 && <p className="sa-links">关联：{ticket.links.map(link => `${link.kind}:${link.title || link.id}`).join('；')}</p>}
      </section>
      <section className="sa-block">
        <h3>阶段</h3>
        <ol className="sa-stages">
          {ticket.stages.map(stage => (
            <li key={stage.name} className={`sa-stage ${statusClass(stage.status)}`}>
              <strong>{STAGE_LABEL[stage.name]}</strong>
              <span>{stage.status}</span>
            </li>
          ))}
        </ol>
      </section>
      <PlanSteps ticket={ticket} />
      <section className="sa-block">
        <h3>验收标准</h3>
        {ticket.acceptance.length === 0 && <p className="sa-empty">未填写验收标准；缺少验收证据的任务无法通过验收。</p>}
        <ul className="sa-ac">
          {ticket.acceptance.map(item => <li key={item.acId}><code>{item.acId}</code> {item.text}</li>)}
        </ul>
      </section>
      {ticket.status === 'REVIEW' && (
        <section className="sa-block sa-decide">
          <h3>验收决策</h3>
          {review.evidence}
          <button className="sa-btn" disabled={!!deciding} onClick={() => void store.select(ticket.ticketId)}>刷新验收依据</button>
          {pending?.state === 'unknown-error' && <button className="sa-btn" disabled={!!deciding}
            onClick={() => void decide(pending.input.decision, true)}>重试原决定（版本 {pending.input.expectedRevision}）</button>}
          {showFinalRiskSignoff && (
            <div className="sa-residual-risks" aria-label="残余风险知情确认">
              <h4>残余风险知情确认（{pendingRisks.length} 条）</h4>
              <p className="sa-meta">终验进入完成前，请对每条非阻塞残余风险明确表态；未全部接受前不可通过。</p>
              <ul>
                {pendingRisks.map(risk => {
                  const chosen = riskSelections[risk.riskKey]
                  return (
                    <li key={risk.riskKey}>
                      <p>
                        <strong><code>{risk.id}</code> {redactEvidenceText(risk.statement)}</strong>
                        <span className="sa-meta">
                          {' · '}{STAGE_LABEL[risk.stage]}
                          {risk.severity ? ` · 严重度 ${RISK_SEVERITY_LABEL[risk.severity] ?? risk.severity}` : ''}
                        </span>
                      </p>
                      <p className="sa-meta">影响：{redactEvidenceText(risk.impact)}</p>
                      {risk.mitigation && <p className="sa-meta">缓解：{redactEvidenceText(risk.mitigation)}</p>}
                      <div className="sa-row" role="group" aria-label={`残余风险 ${risk.id} 表态`}>
                        {(['accept', 'reject', 'escalate-unresolved'] as const).map(action => (
                          <button
                            key={action}
                            type="button"
                            className={`sa-btn small${chosen?.action === action ? ' primary' : ''}`}
                            aria-pressed={chosen?.action === action}
                            disabled={locked}
                            onClick={() => setRiskSelections(prev => ({ ...prev, [risk.riskKey]: { ...prev[risk.riskKey], action } }))}
                          >
                            {RISK_ACTION_LABEL[action]}
                          </button>
                        ))}
                      </div>
                      <input
                        className="sa-input"
                        value={chosen?.note ?? ''}
                        disabled={locked}
                        onChange={event => setRiskSelections(prev => ({ ...prev, [risk.riskKey]: { ...prev[risk.riskKey], note: event.target.value } }))}
                        placeholder="该条风险说明（可选）"
                      />
                    </li>
                  )
                })}
              </ul>
              {riskState.unansweredCount > 0 && <p className="sa-warn">尚有 {riskState.unansweredCount} 条残余风险未表态，全部表态为「接受」后才能通过。</p>}
              {riskState.hasRejection && <p className="sa-warn">存在拒绝或转阻塞的风险项，不能通过；可点击下方「按表态退回返工」。</p>}
            </div>
          )}
          <input className="sa-input" value={decisionNote} onChange={event => setDecisionNote(event.target.value)} placeholder="验收备注（退回 / 不通过时必填）" />
          {error && <p className="sa-next-error" role="alert">{error}</p>}
          <div className="sa-row">
            <button className="sa-btn primary" disabled={locked || review.passBlocked || (showFinalRiskSignoff && !riskState.canPass)} onClick={() => void decide('PASS')}>{deciding === 'PASS' ? '验收中…' : '通过'}</button>
            {showFinalRiskSignoff && riskState.hasRejection && (
              <button className="sa-btn danger" disabled={locked} onClick={() => void decide('INCOMPLETE')}>
                {deciding === 'INCOMPLETE' ? '退回中…' : '按表态退回返工'}
              </button>
            )}
            <button className="sa-btn" disabled={locked} onClick={() => void decide('NEEDS_REVIEW')}>需要人工复核</button>
            <button
              className="sa-btn"
              disabled={locked || (!decisionNote.trim() && !riskState.hasRejection)}
              title={decisionNote.trim() || riskState.hasRejection ? undefined : '退回前请写清缺什么，执行方才能按备注返工'}
              onClick={() => void decide('INCOMPLETE')}
            >
              {deciding === 'INCOMPLETE' ? '退回中…' : '不完整，退回'}
            </button>
            <button
              className="sa-btn danger"
              disabled={locked || (!decisionNote.trim() && !riskState.hasRejection)}
              title={decisionNote.trim() || riskState.hasRejection ? undefined : '不通过前请写清原因，执行方才能按备注返工'}
              onClick={() => void decide('FAIL')}
            >
              {deciding === 'FAIL' ? '提交中…' : '不通过'}
            </button>
          </div>
        </section>
      )}
      {['BLOCKED', 'REVIEW'].includes(ticket.status) && (
        <section className="sa-block">
          <h3>重试</h3>
          <div className="sa-row">
            <button className="sa-btn" onClick={() => void store.retry(ticket.ticketId, 'new-session')}>同 Agent 新会话</button>
            <button className="sa-btn" onClick={() => void store.retry(ticket.ticketId, 'reassign')}>重新分配 Agent</button>
          </div>
        </section>
      )}
      {ticket.status === 'PAUSED' && (
        <section className="sa-block">
          <h3>恢复执行</h3>
          <div className="sa-row">
            <button className="sa-btn" onClick={() => void store.retry(ticket.ticketId, 'resume')}>继续原会话</button>
          </div>
        </section>
      )}
      {!['COMPLETED', 'FAILED', 'CANCELLED'].includes(ticket.status) && (
        <section className="sa-block">
          <h3>终止任务</h3>
          <div className="sa-row">
            <input className="sa-input" value={failReason} onChange={event => setFailReason(event.target.value)} placeholder="失败原因（必填）" />
            <button
              className="sa-btn danger"
              disabled={!failReason.trim()}
              onClick={() => void store.fail(ticket.ticketId, failReason.trim())}
            >
              标记失败
            </button>
          </div>
        </section>
      )}
    </div>
  )
}

function ScenarioReplanPanel({ ticket, store }: { ticket: TicketView; store: SuperagentStore }) {
  const [preview, setPreview] = useState<ScenarioReplanPreview>()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string>()
  const input = { ticketId: ticket.ticketId, expectedRevision: ticket.revision }
  const check = async (): Promise<void> => {
    setPending(true)
    setError(undefined)
    setPreview(undefined)
    try { setPreview(await store.previewScenarioReplan(input)) }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
    finally { setPending(false) }
  }
  const confirm = async (): Promise<void> => {
    if (!preview?.confirmation) return
    setPending(true)
    setError(undefined)
    try { await store.confirmScenarioReplan({ ...input, confirmation: preview.confirmation }); setPreview(undefined) }
    catch (reason) {
      setPreview(undefined)
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally { setPending(false) }
  }
  const scenarioLabel = (id: string): string => scenarioRegistry.get(id)?.label ?? id
  return (
    <section aria-label="场景计划确认" className="sa-section">
      <h3>场景计划</h3>
      <button type="button" className="sa-btn" disabled={pending} onClick={() => void check()}>
        {pending && !preview ? '读取中…' : '预览当前场景配置'}
      </button>
      {error && <p role="alert">{error}</p>}
      {preview && (
        <div aria-live="polite">
          <p>工作区版本 {preview.workspaceRevision} · 项目版本 {preview.projectRevision}</p>
          <p>所需场景：{preview.requiredScenarioIds.map(scenarioLabel).join('、') || '无'}</p>
          <ol>
            {preview.steps.map(step => <li key={step.stepId}>{STAGE_LABEL[step.stage]} · {step.title} · {step.scenarioIds.map(scenarioLabel).join('、')}</li>)}
          </ol>
          {preview.diagnostics.map((item, index) => <p key={`${item.code}:${index}`}>{item.message}</p>)}
          {preview.confirmation && (
            <button type="button" className="sa-btn primary" disabled={pending} onClick={() => void confirm()}>
              {pending ? '确认中…' : '确认此计划'}
            </button>
          )}
        </div>
      )}
    </section>
  )
}

/** REQ-004：全量计划按拓扑序展示，未来阶段未开始、过去阶段保留真实状态。 */
export function PlanSteps({ ticket }: { ticket: TicketView }) {
  const [expanded, setExpanded] = useState<string | null>(null)
  const steps = topologicalPlan(ticket.plan)
  if (steps.length === 0) return (
    <section className="sa-block">
      <h3>计划步骤 <span className="sa-meta">全量计划 · 拓扑序</span></h3>
      <ol className="sa-plan">
        {(Object.keys(STAGE_LABEL) as StageName[]).map(stage => (
          <li key={stage} className="sa-stage" data-stage={stage}>{STAGE_LABEL[stage]}：本阶段无计划步骤</li>
        ))}
      </ol>
    </section>
  )
  const byId = new Map(ticket.plan.map(step => [step.id, step]))
  const current = stageIndex(ticket.stage)
  return (
    <section className="sa-block">
      <h3>计划步骤 <span className="sa-meta">全量计划 · 拓扑序</span></h3>
      <ol className="sa-plan">
        {steps.map(step => {
          const status = stageIndex(step.stage) > current ? 'PENDING' : step.status ?? 'PENDING'
          const blocked = isStepBlocked(step, byId)
          const role = planRoleOf(step)
          return (
            <li key={step.id} className={`sa-stage ${statusClass(status)} ${step.id === ticket.activeStepId ? 'current' : ''}`}>
              <button className="sa-link" onClick={() => setExpanded(expanded === step.id ? null : step.id)} aria-expanded={expanded === step.id}>
                <strong data-plan-shape={role}>{step.title}</strong>
              </button>
              <span className="sa-meta">
                {PLAN_ROLE_LABEL[role]} · {PLAN_STATUS_LABEL[status] ?? status}
                {blocked ? ' · 阻塞' : ''}{step.id === ticket.activeStepId ? ' · 当前' : ''}
              </span>
              {expanded === step.id && (
                <div className="sa-plan-detail">
                  <p>{step.instruction}</p>
                  <p className="sa-meta">审核对象：{step.reviewTarget ?? (step.stage === 'requirements' ? 'requirement' : 'code')}</p>
                </div>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

function Execution({ assignments, sessions, openSession, readOnlyExecution }: { assignments: AssignmentView[]; sessions: SessionView[]; openSession: (sessionId?: string) => void; readOnlyExecution: boolean }) {
  if (assignments.length === 0) return <p className="sa-empty">尚未产生任务分配。</p>
  const bySession = new Map(sessions.map(item => [item.sessionId, item]))
  return (
    <div className="sa-pane">
      {assignments.map(assignment => (
        <section className="sa-block" key={assignment.assignmentId}>
          <h3>{assignment.assignmentId} <em className={`sa-status ${statusClass(assignment.status)}`}>{assignment.status}</em></h3>
          <p className="sa-meta">
            <span>Agent {assignment.agentId}</span>
            <span>阶段 {STAGE_LABEL[assignment.stage]}</span>
            {assignment.role && <span>角色 {PLAN_ROLE_LABEL[assignment.role] ?? assignment.role}</span>}
            {assignment.stepId && <span>步骤 {assignment.stepId}</span>}
            {assignment.scenarioExecution && (
              <span title={assignment.scenarioExecution.planFingerprint}>
                {assignment.scenarioExecution.scenarioIds.map(id => scenarioRegistry.get(id)?.label ?? id).join('、')}
                {' · 计划 '}{assignment.scenarioExecution.planFingerprint.slice(0, 12)}
              </span>
            )}
            <span>第 {assignment.attempt} 次</span>
          </p>
          <p className="sa-instruction">{assignment.instruction}</p>
          <ul className="sa-sessions">
            {assignment.sessionIds.map(sessionId => {
              const session = bySession.get(sessionId)
              const record = session?.assignmentId === assignment.assignmentId ? session : undefined
              return <li key={sessionId}>
                <code>{sessionId}</code>
                {sessionId === assignment.currentSessionId && <em>当前</em>}
                {/* 工作区修复失败的历史会话不再重试：明确标出，避免被当成还能接管。 */}
                {record?.workspaceRepair && <em className="sa-session-broken" title={`工作区不可用：${record.workspaceRepair.reason}（${record.workspaceRepair.at}）`}>工作区不可用</em>}
                <button className="sa-link" onClick={() => openSession(sessionId)}>{readOnlyExecution ? '查看执行记录' : '打开会话'}</button>
                {record?.promptTrace
                  ? <PromptDispatchTrace trace={record.promptTrace} />
                  : <span className="sa-meta">未记录派发追溯</span>}
              </li>
            })}
          </ul>
          {assignment.endReason && <p className="sa-meta">结束原因：{assignment.endReason}</p>}
        </section>
      ))}
    </div>
  )
}

function PromptDispatchTrace({ trace }: { trace: NonNullable<SessionView['promptTrace']> }) {
  return (
    <details className="sa-prompt-trace">
      <summary>派发提示词追溯</summary>
      <p className="sa-meta">仅记录 Host 派发的版本和哈希，不包含完整模型上下文。</p>
      <p>Prompt Pack <code>{trace.pack}</code> v{trace.packVersion} · 插件 {trace.pluginVersion === 'unknown' ? '未记录版本' : trace.pluginVersion}</p>
      <p>派发 SHA-256 <code>{trace.composedHash}</code></p>
      <p>团队规则 {trace.teamRules ? <>修订 {trace.teamRules.revision} · <code>{trace.teamRules.hash}</code></> : '未单独记录'}</p>
      {trace.fragments.length > 0 && <ul>{trace.fragments.map((fragment, index) => <li key={`${fragment.id}:${fragment.version}:${index}`}>
        <code>{fragment.id}</code> v{fragment.version} · <code>{fragment.hash}</code>
      </li>)}</ul>}
    </details>
  )
}

const QUALITY_LABEL = {
  'not-run': '未完成运行', blocked: '运行受阻', failed: '未通过',
  missing: '证据缺失', stale: '提交已不匹配', passed: '当时通过',
} as const

function QualityLayers({ quality }: { quality?: TicketDetailView['qualityHistory'] }) {
  return <section className="sa-block">
    <h3>分层质量证据</h3>
    <p className="sa-meta">旧记录只反映当次验收，不代表当前提交、远端版本或其他层已通过。</p>
    <ul className="sa-checks">
      <li>L1 静态校验 · 此任务不自动读取本地命令记录</li>
      <li>L2 单元验证 · 此任务不自动读取本地命令记录</li>
      <li>L3 集成验证 · {quality?.length ? '下列为近期运行证据' : '无正式运行证据记录'}</li>
      <li>L4 真实流程验收 · 此页不会从 Eval、独立审核或 L3 推断通过</li>
    </ul>
    {(quality ?? []).map(({ assignmentId, recordedAt, result }, index) => <details key={`${assignmentId}:${recordedAt}:${index}`}>
      <summary>{QUALITY_LABEL[result.status]} · {time(recordedAt)} · {assignmentId}</summary>
      {result.source === 'development-side' && <p>开发侧等效证据，不能计为正式 L3 通过。</p>}
      {result.sourceCommit && <p>验收时本地源码 <code>{result.sourceCommit}</code></p>}
      <ul>{result.records.map(record => <li key={record.locator}><code>{record.locator}</code> · {QUALITY_LABEL[record.status]}</li>)}</ul>
    </details>)}
  </section>
}

function Evidence({ reports, evalView, deliverables, reviews, quality }: {
  reports: ReportView[]
  evalView?: EvalView
  deliverables: DeliverableView[]
  reviews: ReviewView[]
  quality?: TicketDetailView['qualityHistory']
}) {
  return (
    <div className="sa-pane">
      {evalView && (
        <section className="sa-block">
          <h3>验收检查 <em className={`sa-status ${statusClass(evalView.gate)}`}>{evalView.gate}</em></h3>
          <p>{evalView.summary}</p>
          <ul className="sa-checks">
            {evalView.checks.map(check => <li key={check.name} className={check.ok ? 'ok' : 'bad'}>{check.ok ? '通过' : '未通过'} · {check.name}：{check.detail}</li>)}
          </ul>
        </section>
      )}
      <QualityLayers quality={quality} />
      <ReviewList reviews={reviews} />
      {reports.length === 0 && <p className="sa-empty">还没有 Agent 汇报。Agent 必须调用 dsh_superagent_report 且附验收证据。</p>}
      {reports.map(report => (
        <section className="sa-block" key={report.reportId}>
          <h3>{REPORT_LABEL[report.state] ?? report.state} <span className="sa-meta">{time(report.createdAt)}</span></h3>
          {report.receiptState === 'pending' && <p role="status">汇报待恢复写入，尚未完成落账。</p>}
          {report.receiptState === 'conflict' && <p role="alert">汇报写入冲突：{report.receiptError}</p>}
          <p>{report.summary}</p>
          {report.engineeringReport && <details>
            <summary>深度工程审视</summary>
            <p>范围：{report.engineeringReport.scope}</p>
            {report.engineeringReport.findings.length > 0 && <ul>{report.engineeringReport.findings.map((finding, index) => <li key={index}>{finding}</li>)}</ul>}
            <p>关键取舍：{report.engineeringReport.tradeoffs}</p>
            <p>遗留风险：{report.engineeringReport.remainingRisks}</p>
            {report.engineeringReport.performance.status === 'measured'
              ? <p>实测声明：{report.engineeringReport.performance.baseline} → {report.engineeringReport.performance.candidate} {report.engineeringReport.performance.unit}；环境 {report.engineeringReport.performance.environment}。数值与口径由 Reviewer 复核。</p>
              : <p>性能未给出实测结论：{report.engineeringReport.performance.reason}</p>}
          </details>}
          {report.evidence.length > 0 && (
            <ul className="sa-evidence">
              {report.evidence.map((item, index) => <li key={`${item.acId}-${index}`}><code>{item.acId}</code> {item.kind}: {item.locator} {item.note}</li>)}
            </ul>
          )}
          {report.unresolved.length > 0 && <p className="sa-warn">未解决：{report.unresolved.join('；')}</p>}
          <ReportResidualRisks report={report} />
          {report.humanAction && <p>需要人工：{report.humanAction}</p>}
        </section>
      ))}
      {deliverables.length > 0 && (
        <section className="sa-block">
          <h3>成果</h3>
          <ul>{deliverables.map(item => <li key={item.deliverableId}>{item.name} <span className="sa-meta">{item.kind}{item.path ? ` · ${item.path}` : ''} · v{item.version}</span></li>)}</ul>
        </section>
      )}
    </div>
  )
}

export function ReportResidualRisks({ report }: { report: ReportView }) {
  const risks = report.residualRisks ?? []
  if (risks.length > 0) {
    return (
      <div className="sa-residual-risks" aria-label="残余风险">
        <p className="sa-meta">残余风险（{risks.length} 条，非阻塞）：</p>
        <ul>
          {risks.map(risk => (
            <li key={risk.id}>
              <code>{risk.id}</code> {redactEvidenceText(risk.statement)}
              {risk.severity ? `（严重度：${RISK_SEVERITY_LABEL[risk.severity] ?? risk.severity}）` : ''}
              {' · 影响：'}{redactEvidenceText(risk.impact)}
              {risk.mitigation ? ` · 缓解：${redactEvidenceText(risk.mitigation)}` : ''}
            </li>
          ))}
        </ul>
      </div>
    )
  }
  if (report.residualRiskDeclared) {
    return <p className="sa-meta">残余风险：已明确声明无残余风险</p>
  }
  return <p className="sa-meta">残余风险：未声明残余风险</p>
}

/**
 * 审核记录：独立审核 Agent 给出的结论，绑定 commit 或需求资产版本。
 * 这里只投影记录，不提供「改判」——审核不能由执行方自己覆盖。
 */
export function ReviewList({ reviews }: { reviews: ReviewView[] }) {
  if (reviews.length === 0) return null
  return (
    <section className="sa-block">
      <h3>审核记录 <span className="sa-meta">{reviews.length} 次</span></h3>
      {reviews.map(review => (
        <section className="sa-review" key={review.reviewId}>
          <p className="sa-meta">
            <em className={`sa-status ${statusClass(review.result)}`}>{REVIEW_RESULT_LABEL[review.result] ?? review.result}</em>
            <span>{REVIEW_TARGET_LABEL[review.targetKind] ?? review.targetKind}</span>
            <span>第 {review.round} 轮</span>
            <span>{review.reviewerAgentId}</span>
            <span>{review.modelId ? `模型 ${review.modelId}` : '模型未记录'}</span>
          </p>
          <p>{review.summary}</p>
          {review.commit && <p className="sa-meta">Commit <code>{review.commit.slice(0, 12)}</code>{review.base ? ` · 基准 ${review.base.slice(0, 12)}` : ''}</p>}
          {review.artifactId && <p className="sa-meta">对象 {review.artifactKind ?? 'asset'}:{review.artifactId}{review.artifactRevision ? ` · ${review.artifactRevision}` : ''}</p>}
          {review.coverage && review.coverage.length > 0 && (
            <div className="sa-coverage">
              <p className="sa-meta">
                AC 覆盖矩阵
                <span>{review.coverage.filter(item => item.status === 'covered').length} / {review.coverage.length} 已覆盖</span>
              </p>
              <ul>
                {review.coverage.map(item => (
                  <li key={item.acId}>
                    <em className={`sa-status ${statusClass(item.status)}`}>{COVERAGE_LABEL[item.status] ?? item.status}</em>
                    <code>{item.acId}</code>
                    {item.note && <span className="sa-meta">{item.note}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {review.findings.length > 0 && (
            <ul className="sa-findings">
              {review.findings.map(finding => (
                <li key={finding.id}>
                  <strong className={`sa-status ${['BLOCKER', 'CRITICAL', 'MAJOR'].includes(finding.severity) ? 'bad' : 'warn'}`}>
                    {SEVERITY_LABEL[finding.severity] ?? finding.severity}
                  </strong>
                  <span className="sa-meta">
                    {CATEGORY_LABEL[finding.category] ?? finding.category}
                    {finding.file ? ` · ${finding.file}${finding.line ? `:${finding.line}` : ''}` : ''}
                  </span>
                  <p>{finding.problem}</p>
                  {finding.impact && <p className="sa-meta">影响：{finding.impact}</p>}
                  {finding.suggestion && <p className="sa-meta">建议：{finding.suggestion}</p>}
                </li>
              ))}
            </ul>
          )}
          <p className="sa-meta">审核时间 {time(review.createdAt)}</p>
        </section>
      ))}
    </section>
  )
}

function Permissions({ policy, mandates, approvals }: { policy?: PolicyView; mandates: MandateView[]; approvals: ApprovalView[] }) {
  return (
    <div className="sa-pane">
      {policy && (
        <section className="sa-block">
          <h3>任务策略</h3>
          <p className="sa-meta"><span>上限 {policy.permissionCeiling}</span><span>版本 {policy.version}</span><span>网络 {policy.network ? '允许' : '禁止'}</span></p>
          <p>可写路径：{policy.writes.join('；') || '无'}</p>
          <p>禁止工具：{policy.deniedTools.join('、') || '无'}</p>
        </section>
      )}
      <section className="sa-block">
        <h3>授权</h3>
        {mandates.length === 0 ? <p className="sa-empty">没有额外授权。</p> : (
          <ul>{mandates.map(item => <li key={item.mandateId}>{item.scope} · {item.operation} · {item.revokedAt ? '已撤销' : item.expiresAt ? `至 ${time(item.expiresAt)}` : '有效'}</li>)}</ul>
        )}
      </section>
      <section className="sa-block">
        <h3>审批记录</h3>
        {approvals.length === 0 ? <p className="sa-empty">没有审批记录。</p> : (
          <ul>{approvals.map(item => <li key={item.approvalId}>{time(item.createdAt)} · {item.tool} · <em className={`sa-status ${statusClass(item.status)}`}>{item.status}</em> · {item.reason}</li>)}</ul>
        )}
      </section>
    </div>
  )
}

/** 事件不变量：完整事件流，最新在上——排障时先看最后发生了什么。 */
function Events({ events }: { events: EventView[] }) {
  return (
    <div className="sa-pane">
      <ul className="sa-events">
        {[...events].reverse().map(event => <li key={event.eventId}><span>{time(event.at)}</span> <code>{event.type}</code> {redactEvidenceText(event.message)}</li>)}
      </ul>
    </div>
  )
}
