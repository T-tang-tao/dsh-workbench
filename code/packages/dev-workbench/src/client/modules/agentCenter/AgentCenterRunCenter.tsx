import { redactEvidenceText } from '../../../shared/evidence-redaction.js'
import React, { useEffect, useMemo, useState } from 'react'
import { RefreshCw, RotateCcw, Square } from 'lucide-react'
import type { ProjectOption, RunCenterRunView, RunCenterView, RetryStopInput, RetryStopResult } from '../../../superagent/shared/api.js'
import { WorkerSlotStatus } from '../../../superagent/client/WorkerSlotStatus.tsx'
import { historicalRunLabel, matchesRunFilter } from '../../../superagent/shared/run-center-filters.js'
import { STAGE_LABEL, STATUS_LABEL, WAITING_ON_LABEL, time } from '../../../superagent/client/labels.js'
import {
  ASSIGNMENT_STATUS_LABEL, DIAGNOSTIC_LABEL, REPORT_STATE_LABEL, RESOURCE_MODE_LABEL, RESOURCE_STATUS_LABEL,
  SESSION_STATUS_LABEL, Banner, EmptyBlock, LoadingBlock, StatusTag, label,
} from './AgentCenterCommon.js'

export type RunFilter = 'all' | 'active' | 'attention' | 'terminal'

const FILTER_LABEL: Record<RunFilter, string> = { all: '全部', active: '执行中', attention: '需处理', terminal: '已结束' }
const SEVERITY_TONE: Record<string, string> = { error: 'is-error', warning: 'is-warning', info: 'is-info' }

/**
 * 运行中心：项目级诊断视图。
 *
 * 统计与筛选共用 Host 口径，历史分派只读；
 * 动作取消/恢复复用 Ticket 动作，新会话重试走 retry(new-session)；诊断只在这里展示，不塞回 Pod。
 */
export function AgentCenterRunCenter({ projects, projectId, projectName, hideProjectPicker, view, loading, error, actionError, busy, onSelectProject, onRefresh, onAction, onRetry, onRetryStop, onOpenTicket, onDismissActionError }: {
  projects: ProjectOption[]
  projectId?: string
  projectName?: string
  hideProjectPicker?: boolean
  view?: RunCenterView
  loading: boolean
  error?: string
  actionError?: string
  busy?: string
  onSelectProject: (projectId: string) => void
  onRefresh: () => void
  onAction: (run: RunCenterRunView, kind: 'cancel' | 'resume') => void
  onRetry: (run: RunCenterRunView) => void
  onRetryStop?: (input: RetryStopInput) => Promise<RetryStopResult>
  onOpenTicket: (ticketId: string) => void
  onDismissActionError?: () => void
}): React.ReactElement {
  const [filter, setFilter] = useState<RunFilter>('all')
  useEffect(() => { setFilter('all') }, [projectId])

  const runs = useMemo(() => view ? view.runs.filter(run => matchesRunFilter(run, filter)) : [], [view, filter])
  const diagnostics = useMemo(() => {
    const counts = { error: 0, warning: 0, info: 0 }
    for (const run of view?.runs ?? []) for (const item of run.diagnostics) counts[item.severity] += 1
    return counts
  }, [view])

  const selector = hideProjectPicker ? null : <label className="twb-ac-project-select">
    <span>项目</span>
    <select aria-label="运行中心项目" value={projectId ?? ''} disabled={!projects.length || loading} onChange={event => onSelectProject(event.target.value)}>
      {!projectId && <option value="">请选择项目</option>}
      {projects.map(project => <option key={project.id} value={project.id}>{project.name || project.id}</option>)}
    </select>
  </label>

  if (!projectId) {
    return <section className="twb-ac-run-center" aria-label="运行中心">
      {selector}
      <EmptyBlock
        title="先在总览选择一个项目"
        detail="运行中心按项目读取诊断、资源与恢复动作；从总览项目卡进入画布后会自动继承该项目。"
        action={projects.length > 0
          ? <div className="twb-ac-inline">{projects.map(project => <button type="button" key={project.id} onClick={() => onSelectProject(project.id)}>{project.name || project.id}</button>)}</div>
          : undefined}
      />
    </section>
  }

  return <section className="twb-ac-run-center" aria-label="运行中心">
    <div className="twb-ac-run-head">
      <div>
        <h2>{projectName || projectId} · 运行中心</h2>
        <p className="twb-ac-muted">来源：Agent 中心 · 先查看异常与最近事件，再打开完整记录核对执行证据。</p>
      </div>
      <div className="twb-ac-inline">
        {selector}
        <button type="button" disabled={loading} aria-busy={loading || undefined} onClick={onRefresh}><RefreshCw size={14} className={loading ? 'twb-spin' : ''} />{loading ? '正在刷新…' : '刷新'}</button>
      </div>
    </div>
    {error && <Banner tone="error" title="运行中心读取失败" detail={error} retry="重试" onRetry={onRefresh} busy={loading} />}
    {actionError && <Banner tone="error" title="运行动作失败" detail={actionError} onDismiss={onDismissActionError} />}

    {!view
      ? loading ? <LoadingBlock text="正在读取运行中心…" /> : !error ? <EmptyBlock title="还没有运行中心数据" detail="刷新后重新读取；读取失败不会显示为 0。" action={<button type="button" onClick={onRefresh}>重新读取</button>} /> : null
      : <>
        <div className="twb-ac-run-summary" aria-label="运行统计">
          {(Object.keys(FILTER_LABEL) as RunFilter[]).map(key => <button
            type="button"
            key={key}
            aria-pressed={filter === key}
            className={filter === key ? 'is-active' : undefined}
            onClick={() => setFilter(key)}
          ><strong>{key === 'all' ? view.summary.total : key === 'active' ? view.summary.active : key === 'attention' ? view.summary.attention : view.summary.terminal}</strong><span>{FILTER_LABEL[key]}</span></button>)}
          <span className="twb-ac-muted">隔离租约 {view.summary.leasedResources} · 排队 {view.summary.queued}</span>
          <span className="twb-ac-muted" aria-label="诊断聚合">诊断 错误 {diagnostics.error} · 警告 {diagnostics.warning} · 提示 {diagnostics.info}</span>
        </div>

        {view.globalSlots && <WorkerSlotStatus slots={view.globalSlots} onRetry={onRetryStop} />}
        {runs.length === 0
          ? <EmptyBlock title="当前筛选没有运行记录" detail="空列表与读取失败分开显示；可切换筛选或刷新。" action={<button type="button" onClick={onRefresh}>刷新</button>} />
          : <div className="twb-ac-run-list">{runs.map(run => <RunRow
            key={run.runId}
            run={run}
            busy={busy}
            onAction={onAction}
            onRetry={onRetry}
            onOpenTicket={onOpenTicket}
          />)}</div>}

        <details className="twb-ac-run-events">
          <summary>项目事件（{view.events.length}）</summary>
          {view.events.length === 0
            ? <p className="twb-ac-muted">还没有项目事件。</p>
            : <ul>{view.events.slice(0, 50).map(event => <li key={event.eventId}><span className="twb-ac-muted">{time(event.at)}</span><code>{event.type}</code><span>{redactEvidenceText(event.message)}</span></li>)}</ul>}
        </details>
      </>}
  </section>
}

function RunRow({ run, busy, onAction, onRetry, onOpenTicket }: {
  run: RunCenterRunView
  busy?: string
  onAction: (run: RunCenterRunView, kind: 'cancel' | 'resume') => void
  onRetry: (run: RunCenterRunView) => void
  onOpenTicket: (ticketId: string) => void
}): React.ReactElement {
  const [confirmRun, setConfirmRun] = React.useState('')
  const cancelKey = `${run.ticketId}:cancel`
  const resumeKey = `${run.ticketId}:resume`
  const retryKey = `${run.ticketId}:retry`
  const latestDiagnostic = run.diagnostics[0]
  const latestEvent = run.events[0]
  return <article className="twb-ac-run-row" aria-label={`运行：${run.title}`}>
    <header>
      <div>
        <button type="button" className="twb-ac-link" onClick={() => onOpenTicket(run.ticketId)}>{run.title || run.ticketId}</button>
        <p className="twb-ac-muted">
          <code>{run.runId}</code> · 需求 <code>{run.ticketId}</code>
          {run.assignmentId ? ` · 分派 ${run.assignmentId}` : ' · 无分派'}
          {run.sessionId ? ` · 会话 ${run.sessionId}` : ' · 无会话'}
        </p>
      </div>
      <StatusTag status={run.current === false ? run.assignmentEndReason ?? run.assignmentStatus : run.ticketStatus} text={run.current === false ? `历史执行 · ${historicalRunLabel(run)}` : STATUS_LABEL[run.ticketStatus] ?? run.ticketStatus} />
    </header>
    <p className="twb-ac-run-meta">
      阶段 {STAGE_LABEL[run.stage] ?? run.stage}
      {run.current !== false && run.waitingOn ? ` · 等待：${WAITING_ON_LABEL[run.waitingOn] ?? run.waitingOn}` : ''}
      {run.assignmentStatus ? ` · 分派状态：${label(ASSIGNMENT_STATUS_LABEL, run.assignmentStatus, run.assignmentStatus)}` : ''}
      {run.sessionStatus ? ` · 会话状态：${label(SESSION_STATUS_LABEL, run.sessionStatus, run.sessionStatus)}` : ''}
      {run.startedAt ? ` · 开始 ${time(run.startedAt)}` : ' · 未记录开始时间'}
    </p>
    <div className="twb-ac-run-grid">
      <div>
        <strong>诊断</strong>
        {latestDiagnostic
          ? <p className={SEVERITY_TONE[latestDiagnostic.severity] ?? 'is-info'}>
            <span className="twb-ac-severity">{label(DIAGNOSTIC_LABEL, latestDiagnostic.severity)}</span>
            <code>{latestDiagnostic.code}</code> {redactEvidenceText(latestDiagnostic.message)}
            {run.diagnostics.length > 1 && <small className="twb-ac-muted"> 另有 {run.diagnostics.length - 1} 条</small>}
          </p>
          : <p className="twb-ac-muted">暂无诊断</p>}
      </div>
      <div>
        <strong>资源</strong>
        {run.resource
          ? <p className="twb-ac-muted">
            {label(RESOURCE_MODE_LABEL, run.resource.mode)} · {label(RESOURCE_STATUS_LABEL, run.resource.status)}<br />
            执行根 <code>{redactEvidenceText(run.resource.executionRoot || '未记录')}</code>{run.resource.port ? ` · 端口 ${run.resource.port}` : ''}
          </p>
          : <p className="twb-ac-muted">无隔离资源记录</p>}
      </div>
      <div>
        <strong>{run.current === false ? '分派事件' : '最近任务事件'}</strong>
        {latestEvent
          ? <p className="twb-ac-muted"><code>{latestEvent.type}</code> · {redactEvidenceText(latestEvent.message)}<br />{time(latestEvent.at)}</p>
          : <p className="twb-ac-muted">{run.current === false ? '未记录分派级事件' : '尚无事件'}</p>}
      </div>
      <div>
        <strong>最近汇报</strong>
        {run.latestReport
          ? <p className="twb-ac-muted">{label(REPORT_STATE_LABEL, run.latestReport.state)} · {redactEvidenceText(run.latestReport.summary)}
            {run.latestReport.unresolved.length > 0 && <><br />未解决：{run.latestReport.unresolved.map(redactEvidenceText).join('；')}</>}
          </p>
          : <p className="twb-ac-muted">尚无汇报</p>}
      </div>
    </div>
    <footer className="twb-ac-run-actions">
      {run.current !== false && run.actions.canCancel && (confirmRun === run.runId
        ? <div role="group" aria-label="确认取消运行"><p>将取消「{run.title || run.ticketId}」当前运行。已经产生的更改不会自动撤销。</p>
          <button type="button" disabled={!!busy} onClick={() => setConfirmRun('')}>保留运行</button>
          <button type="button" className="twb-danger" disabled={!!busy} onClick={() => { setConfirmRun(''); onAction(run, 'cancel') }}>确认取消运行</button></div>
        : <button type="button" className="twb-danger" disabled={!!busy} aria-busy={busy === cancelKey || undefined} onClick={() => setConfirmRun(run.runId)}><Square size={13} />{busy === cancelKey ? '取消中…' : '取消运行'}</button>)}
      {run.current !== false && run.actions.canResume && <button type="button" disabled={!!busy} aria-busy={busy === resumeKey || undefined} onClick={() => onAction(run, 'resume')}>{busy === resumeKey ? '恢复中…' : '恢复'}</button>}
      {run.current !== false && run.actions.canRetry && <button type="button" disabled={!!busy} aria-busy={busy === retryKey || undefined} onClick={() => onRetry(run)}><RotateCcw size={13} />{busy === retryKey ? '重试中…' : '新会话重试'}</button>}
      <button type="button" className="twb-ac-link" onClick={() => onOpenTicket(run.ticketId)}>完整记录</button>
    </footer>
  </article>
}
