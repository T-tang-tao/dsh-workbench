import React from 'react'
import type { TaskWorkflow, TicketDetailView } from '../shared/api.js'
import { redactEvidenceText } from '../../shared/evidence-redaction.js'
import { controlBoardScope } from './controlBoardScope.js'
import type { SuperagentSnapshot } from './store.js'

/** Use the same authoritative detail revision as the visible board ticket. */
export function buildTaskResultSummary(task: TaskWorkflow, detail?: TicketDetailView) {
  const { ticket } = task
  const current = detail?.ticket.ticketId === ticket.ticketId &&
    detail.ticket.projectId === ticket.projectId && detail.ticket.projectRoot === ticket.projectRoot &&
    detail.ticket.revision === ticket.revision ? detail : undefined
  const stage = task.nodes.filter(node => node.kind !== 'orchestrator' && node.stage === task.currentStage)
  const owner = stage.length === 1 ? stage[0].agentName ?? stage[0].agentId : undefined
  const currentAssignment = current?.assignments.filter(item => item.ticketId === ticket.ticketId &&
    item.assignmentId === ticket.activeAssignmentId) ?? []
  const assignment = currentAssignment.length === 1 ? currentAssignment[0] : undefined
  const sessions = assignment ? (current?.sessions ?? []).filter(item => item.ticketId === ticket.ticketId &&
    item.assignmentId === assignment.assignmentId && assignment.sessionIds.includes(item.sessionId)) : []
  const reports = assignment ? (current?.reports ?? []).filter(item => item.ticketId === ticket.ticketId &&
    item.assignmentId === assignment.assignmentId && item.receiptState === 'applied' &&
    sessions.filter(session => session.sessionId === item.sessionId).length === 1) : []
  const evaluation = current?.eval && current.eval.ticketId === ticket.ticketId &&
    current.eval.assignmentId === assignment?.assignmentId && current.eval.evalId === ticket.latestEvalId
    ? current.eval : undefined
  return {
    availability: current ? 'verified' : 'unverified',
    owner,
    evaluation: evaluation?.gate ?? 'unknown',
    failures: evaluation?.checks.filter(item => !item.ok) ?? [],
    blocker: current?.passBlocker,
    acceptance: ticket.acceptance.map(item => ({ ...item,
      evidence: reports.flatMap(report => report.evidence.filter(evidence => evidence.acId === item.acId).map(evidence => ({ ...evidence, reportId: report.reportId, createdAt: report.createdAt }))),
    })),
    deliverables: (current?.deliverables ?? []).filter(item => item.ticketId === ticket.ticketId &&
      item.assignmentId === assignment?.assignmentId && reports.filter(report =>
        report.reportId === item.sourceReportId && report.sessionId === item.sourceSessionId).length === 1),
    unresolved: reports.flatMap(item => item.unresolved),
  }
}

/** A click in the result grid may read a particular AC only while its scope remains current. */
export function resolveAcceptanceEvidence({ controllerSessionId, activeTicketId, acId, snapshot }: {
  controllerSessionId: string; activeTicketId: string; acId: string; snapshot: SuperagentSnapshot
}) {
  const scope = controlBoardScope(controllerSessionId)
  const workflow = snapshot.workflow ?? snapshot.board
  if (scope?.kind !== 'work' || snapshot.selectedTicketId !== activeTicketId ||
      !workflow || workflow.project.id !== snapshot.projectId) return undefined
  const tasks = (workflow.tasks ?? []).filter(item => item.ticket.ticketId === activeTicketId &&
    item.ticket.projectId === snapshot.projectId && item.ticket.links.some(link => link.kind === 'work' && link.id === scope.workId))
  if (tasks.length !== 1) return undefined
  const task = tasks[0]
  const result = buildTaskResultSummary(task, snapshot.detail)
  const acceptance = result.acceptance.filter(item => item.acId === acId)
  if (acceptance.length !== 1) return undefined
  return { ticketId: activeTicketId, revision: task.ticket.revision, availability: result.availability, acceptance: acceptance[0] }
}

const AC_STATUS = { met: '达标', unmet: '未达标', pending: '待核验' } as const

/** Compact, result-first read-only section. Decisions still use the established versioned TicketModal. */
export function TaskResultSummary({ task, detail, onInspect }: { task: TaskWorkflow, detail?: TicketDetailView, onInspect?: (acId: string) => void }) {
  const result = buildTaskResultSummary(task, detail)
  const ready = result.availability === 'verified'
  const met = result.acceptance.filter(item => item.status === 'met').length
  const nextActor = ['review','approve','provide-context'].includes(task.nextAction.kind) ? '你'
    : ['wait','none'].includes(task.nextAction.kind) ? undefined : result.owner ?? '待确认'
  return <section className="sa-result-summary" aria-label="当前成果与验收">
    <header className="sa-section-head"><h3>成果与验收</h3><span>{task.currentStageLabel} · 版本 {task.ticket.revision}</span></header>
    {!ready && <p role="status">详细证据尚未核实，正在等待同一版本的任务记录。</p>}
    <div className="sa-result-progress">
      {result.acceptance.length > 0 && <><progress aria-label="标准达标进度" max={result.acceptance.length} value={met} /><span>{met} / {result.acceptance.length} 项达标</span></>}
      {nextActor && <strong>下一步处理人：{nextActor}</strong>}
    </div>
    <div className="sa-result-columns">
      <section><h4>验收标准</h4>
        {result.acceptance.length ? <ul className="sa-result-list">{result.acceptance.map(item =>
          <li key={item.acId}><div>{onInspect ? <button type="button" className="sa-text-btn" onClick={()=>onInspect(item.acId)}>{item.acId} 查看依据</button> : <strong>{item.acId}</strong>}<span className={item.status==='unmet'?'sa-result-exception':undefined}>{AC_STATUS[item.status] ?? '未知'}</span></div>
            <p>{item.text}</p>{item.evidence.length ? <ul aria-label="已登记证据">{item.evidence.map((e,i)=><li key={i}>{redactEvidenceText(e.locator)}{e.note && <small> · {redactEvidenceText(e.note)}</small>}</li>)}</ul>
              : <small>本次分派无已核验关联证据</small>}</li>)}</ul> : <p>尚未填写验收标准。</p>}
      </section>
      <section><h4>本次分派产出</h4>
        {!ready ? <p>待核实</p> : result.deliverables.length ? <ul className="sa-result-list">{result.deliverables.map(item=><li key={item.deliverableId}><strong>{item.name}</strong>{item.path && <p>{redactEvidenceText(item.path)}</p>}</li>)}</ul>
          : <p>尚无可核验的本次分派产出。</p>}
        <h4>评估及缺口</h4>
        {result.evaluation === 'unknown' ? <p>当前分派评估未知。</p> : <p>当前评估：{result.evaluation === 'PASS' ? '通过' : result.evaluation === 'INCOMPLETE' ? '证据不完整' : result.evaluation === 'FAIL' ? '未通过' : '待复核'}</p>}
        {result.failures.length>0 && <ul>{result.failures.map((item,i)=><li key={i}>{redactEvidenceText(item.detail)}</li>)}</ul>}
        {result.unresolved.length>0 && <ul>{result.unresolved.map((item,i)=><li key={i}>{redactEvidenceText(item)}</li>)}</ul>}
        {result.blocker && <p className="sa-result-exception">{redactEvidenceText(result.blocker)}</p>}
      </section>
    </div>
    <footer><span>当前执行者：{result.owner ?? '未确认'}</span></footer>
  </section>
}
