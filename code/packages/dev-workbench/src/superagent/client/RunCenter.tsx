import { redactEvidenceText } from '../../shared/evidence-redaction.js'
import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { EventView, RunCenterRunView, RunCenterWorkflowKind, WorkflowDurationSample } from '../shared/api.ts'
import type { SuperagentStore } from './store.ts'
import { WorkerSlotStatus } from './WorkerSlotStatus.tsx'
import { historicalRunLabel, matchesRunFilter } from '../shared/run-center-filters.ts'
import { duration, STAGE_LABEL, statusClass, STATUS_LABEL, time } from './labels.ts'

const ROUTE_LABEL: Record<RunCenterWorkflowKind, string> = {
  'quick-fix': '小修',
  feature: '功能',
  'full-project': '完整项目',
  specialized: '专项',
}

function rate(passed: number, observed: number): string {
  return observed ? `${passed}/${observed}` : '—'
}

function durationSample(sample: WorkflowDurationSample): string {
  return `${sample.medianMs === undefined ? '—' : duration(sample.medianMs)}（有效样本 ${sample.sampleCount}）`
}

function tone(severity: string): string {
  return severity === 'error' ? 'bad' : severity === 'warning' ? 'warn' : 'info'
}

export function RunCenter({ store, onOpenRecord, onClose }: { store: SuperagentStore; onOpenRecord: (ticketId: string) => void; onClose: () => void }) {
  const snap = useSyncExternalStore(store.subscribe, () => store.snapshot())
  const [filter, setFilter] = useState<'all' | 'active' | 'attention' | 'terminal'>('all')
  const [busy, setBusy] = useState('')
  const [benchmarkNotice, setBenchmarkNotice] = useState('')

  useEffect(() => { void store.loadRunCenter() }, [store, snap.projectId])

  const view = snap.runCenter
  const runs = useMemo(() => {
    if (!view) return []
    return view.runs.filter(item => matchesRunFilter(item, filter))
  }, [filter, view])

  const reload = async (): Promise<void> => { await store.loadRunCenter() }
  const action = async (item: RunCenterRunView, kind: 'cancel' | 'resume' | 'retry'): Promise<void> => {
    if (item.current === false) return
    setBusy(`${item.runId}:${kind}`)
    try {
      const result = kind === 'retry'
        ? await store.retry(item.ticketId, 'new-session')
        : await store.action(kind, item.ticketId)
      if (result) store.notify(result)
      await reload()
    } finally { setBusy('') }
  }

  if (!view) return (
    <section className="sa-run-center">
      {snap.error ? <><p className="sa-app-error" role="alert">{snap.error}</p><button className="sa-btn" onClick={() => void reload()}>重试</button></> : <p className="sa-muted">正在读取运行中心…</p>}
      <button className="sa-btn" onClick={onClose}>关闭</button>
    </section>
  )

  const metrics = view.workflowMetrics ?? []
  async function copyBenchmarkSnapshot(): Promise<void> {
    if (!view) return
    // Export metrics only. No requirements, model text, file paths, notes, or environment.
    const snapshot = {
      schemaVersion: 1, capturedAt: view.updatedAt,
      runs: view.runs.map(run => ({
        ticketId: run.ticketId, ticketStatus: run.ticketStatus, ...(run.current === undefined ? {} : { current: run.current }),
        ...(run.assignmentId ? { assignmentId: run.assignmentId, assignmentStatus: run.assignmentStatus } : {}),
        ...(run.assignmentEndReason ? { assignmentEndReason: run.assignmentEndReason } : {}),
        ...(run.sessionId ? { sessionId: run.sessionId } : {}),
        ...(run.assignmentStatus === 'ENDED' && run.durationMs !== undefined ? { durationMs: run.durationMs } : {}),
      })),
    }
    try {
      await navigator.clipboard.writeText(JSON.stringify(snapshot, null, 2))
      setBenchmarkNotice('基准快照已复制。只含状态、标识和耗时。')
    } catch {
      setBenchmarkNotice('无法复制基准快照，请确认剪贴板权限。')
    }
  }
  return (
    <section className="sa-run-center" aria-label="运行中心">
      <header className="sa-run-center-head">
        <div><p className="sa-eyebrow">执行中心</p><h1>{view.project.name} · 执行中心</h1><p className="sa-sub">统一查看执行状态、日志事件、隔离资源和恢复动作；正文仍由原始执行系统持有。</p></div>
        <button className="sa-btn" onClick={() => void reload()}>刷新</button>
        <button className="sa-btn" onClick={onClose}>关闭</button>
      </header>
      <div className="sa-run-summary" aria-label="运行统计">
        <button className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}><strong>{view.summary.total}</strong><span>全部</span></button>
        <button className={filter === 'active' ? 'active' : ''} onClick={() => setFilter('active')}><strong>{view.summary.active}</strong><span>执行中</span></button>
        <button className={filter === 'attention' ? 'active' : ''} onClick={() => setFilter('attention')}><strong>{view.summary.attention}</strong><span>需处理</span></button>
        <button className={filter === 'terminal' ? 'active' : ''} onClick={() => setFilter('terminal')}><strong>{view.summary.terminal}</strong><span>已结束</span></button>
        <span className="sa-run-summary-resource">隔离租约 {view.summary.leasedResources}</span>
      </div>
      {view.globalSlots && <WorkerSlotStatus slots={view.globalSlots} onRetry={store.supportsStopRetry() ? input=>store.retryStop(input) : undefined} />}
      {metrics.length > 0 && <details className="sa-run-events">
        <summary>研发指标（按任务类型）</summary>
        <button className="sa-btn" onClick={() => void copyBenchmarkSnapshot()}>复制基准快照</button>
        {benchmarkNotice && <p className="sa-meta" role="status">{benchmarkNotice}</p>}
        <p className="sa-muted">完成与结束按 Ticket 计；交付用时从建单到完成，有效时间样本少于 3 个时不显示中位数。首次验收按执行阶段计，首审按审核目标计；返工仅统计独立审核明确要求修改。</p>
        <ul className="sa-events">{metrics.map(row => <li key={row.kind}>
          {ROUTE_LABEL[row.kind]} · 共 {row.totalTickets} 张 · 完成 {row.completedTickets} / 结束 {row.terminalTickets} ·
          交付用时中位数 {row.medianLeadTimeMs === undefined ? '—' : duration(row.medianLeadTimeMs)}（有效样本 {row.elapsedSampleCount}）
          {row.assessments && <div className="sa-meta">
            当前阻塞 {row.assessments.openBlockedTickets} 张 · 执行阶段首次验收 {rate(row.assessments.firstExecutionEval.passed, row.assessments.firstExecutionEval.observed)} ·
            首审通过：需求 {rate(row.assessments.firstReview.requirement.passed, row.assessments.firstReview.requirement.observed)}／
            代码 {rate(row.assessments.firstReview.code.passed, row.assessments.firstReview.code.observed)}／
            汇总 {rate(row.assessments.firstReview.integration.passed, row.assessments.firstReview.integration.observed)} ·
            要求返工 {rate(row.assessments.requestedReworkTickets, row.assessments.reviewedTickets)} 张 ·
            执行周期中位数 {row.assessments.medianCycleTimeMs === undefined ? '—' : duration(row.assessments.medianCycleTimeMs)}（有效样本 {row.assessments.cycleSampleCount}）
            {row.assessments.queueWait && <> · 排队用时 {durationSample(row.assessments.queueWait)}</>}
            {row.assessments.dispatchLatency && <> · 派发用时 {durationSample(row.assessments.dispatchLatency)}</>}
            {row.assessments.stageDwell?.length ? <div>阶段停留 {row.assessments.stageDwell.map(item =>
              `${STAGE_LABEL[item.stage]} ${durationSample(item)}`).join('／')}</div> : null}
          </div>}
        </li>)}</ul>
      </details>}
      {snap.error && <p className="sa-app-error">{snap.error}</p>}
      {runs.length === 0 && <p className="sa-empty">当前筛选没有运行记录。空列表与读取失败分开显示；可切换筛选或刷新。</p>}
      <div className="sa-run-list">
        {runs.map(item => <RunCenterRow key={item.runId} item={item} busy={busy} onAction={action} onOpenRecord={onOpenRecord} />)}
      </div>
      <RunCenterProjectEvents key={view.project.id} events={view.events} />
    </section>
  )
}

const PROJECT_EVENTS_PAGE_SIZE = 50

function RunCenterProjectEvents({ events }: { events: EventView[] }) {
  const [type, setType] = useState('')
  const [page, setPage] = useState(0)
  const types = useMemo(() => Array.from(new Set(events.map(event => event.type))).sort(), [events])
  const filteredEvents = useMemo(() => type ? events.filter(event => event.type === type) : events, [events, type])
  const lastPage = Math.max(0, Math.ceil(filteredEvents.length / PROJECT_EVENTS_PAGE_SIZE) - 1)
  const currentPage = Math.min(page, lastPage)
  const start = currentPage * PROJECT_EVENTS_PAGE_SIZE
  const visibleEvents = filteredEvents.slice(start, start + PROJECT_EVENTS_PAGE_SIZE)

  return (
    <details className="sa-run-events sa-project-events">
      <summary>项目事件（{events.length}）</summary>
      {events.length === 0 && !type ? <p className="sa-muted">尚无项目事件。</p> : <>
        <label className="sa-project-event-filter">
          事件类型
          <select className="sa-select" value={type} onChange={event => {
            setType(event.target.value)
            setPage(0)
          }}>
            <option value="">全部类型</option>
            {type && !types.includes(type) && <option value={type}>{type}</option>}
            {types.map(item => <option key={item} value={item}>{item}</option>)}
          </select>
        </label>
        {visibleEvents.length ? <ul className="sa-events">
          {visibleEvents.map(event => <li key={event.eventId}>
            <span>{time(event.at)}</span><code>{event.type}</code><div>{redactEvidenceText(event.message)}</div>
          </li>)}
        </ul> : <p className="sa-muted" role="status">当前类型没有项目事件。</p>}
        {filteredEvents.length > 0 && <div className="sa-project-event-pages" role="group" aria-label="项目事件分页">
          <div className="sa-meta" role="status">第 {start + 1}–{start + visibleEvents.length} 条，共 {filteredEvents.length} 条</div>
          {lastPage > 0 && <>
            <button type="button" className="sa-btn small" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>上一页</button>
            <button type="button" className="sa-btn small" disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)}>下一页</button>
          </>}
        </div>}
      </>}
    </details>
  )
}

function RunCenterRow({ item, busy, onAction, onOpenRecord }: { item: RunCenterRunView; busy: string; onAction: (item: RunCenterRunView, kind: 'cancel' | 'resume' | 'retry') => Promise<void>; onOpenRecord: (ticketId: string) => void }) {
  const latest = item.diagnostics[0]
  return (
    <article className="sa-run-row">
      <header>
        <div><button className="sa-link" onClick={() => onOpenRecord(item.ticketId)}>{item.title}</button><p className="sa-meta"><code>{item.runId}</code> · 任务单 <code>{item.ticketId}</code> · {STAGE_LABEL[item.stage as keyof typeof STAGE_LABEL] ?? item.stage}{item.assignmentId ? ` · 分派 ${item.assignmentId}` : ''}{item.sessionId ? ` · 会话 ${item.sessionId}` : ''}</p></div>
        <span className={`sa-pill ${statusClass(item.current === false ? item.assignmentEndReason ?? item.assignmentStatus ?? '' : item.ticketStatus)}`}>{item.current === false ? `历史执行 · ${historicalRunLabel(item)}` : STATUS_LABEL[item.ticketStatus] ?? item.ticketStatus}</span>
      </header>
      <div className="sa-run-row-grid">
        <div><strong>诊断</strong>{latest ? <p className={`sa-run-diagnostic ${tone(latest.severity)}`}>{latest.code} · {latest.message}</p> : <p className="sa-muted">暂无诊断</p>}<p className="sa-meta">耗时 {item.durationMs === undefined ? '—' : duration(item.durationMs)} · {item.startedAt ? time(item.startedAt) : '未启动'}</p></div>
        <div><strong>资源</strong>{item.resource ? <p className="sa-meta">{item.resource.mode} · {item.resource.status} · <code>{item.resource.executionRoot}</code>{item.resource.port ? ` · 端口 ${item.resource.port}` : ''}</p> : <p className="sa-muted">无隔离资源记录</p>}<p className="sa-meta">data <code>{item.resource?.dataRoot ?? '—'}</code> · report <code>{item.resource?.reportRoot ?? '—'}</code></p>{item.resource?.retainedOutputs && <p className="sa-meta">已保留运行产出：{item.resource.retainedOutputs.roots.map(root => `${root.kind === 'data' ? '数据' : '报告'} ${root.files} 文件`).join(' · ')}；清单 <code>{item.resource.retainedOutputs.manifestSha256}</code></p>}</div>
        <div><strong>{item.current === false ? '分派事件' : '最近任务事件'}</strong>{item.events[0] ? <p className="sa-meta"><code>{item.events[0].type}</code> · {item.events[0].message}</p> : <p className="sa-muted">{item.current === false ? '未记录分派级事件' : '尚无事件'}</p>}{item.current !== false && <p className="sa-meta">等待：{item.waitingOn ?? 'none'}</p>}</div>
      </div>
      {item.latestReport && <p className="sa-run-report">汇报：{item.latestReport.state} · {item.latestReport.summary}{item.latestReport.unresolved.length ? ` · 未解决：${item.latestReport.unresolved.join('；')}` : ''}</p>}
      <footer className="sa-run-actions">
        {item.current !== false && item.actions.canCancel && <button className="sa-btn small danger" disabled={busy === `${item.runId}:cancel`} onClick={() => void onAction(item, 'cancel')}>{busy === `${item.runId}:cancel` ? '取消中…' : '取消'}</button>}
        {item.current !== false && item.actions.canResume && <button className="sa-btn small" disabled={busy === `${item.runId}:resume`} onClick={() => void onAction(item, 'resume')}>{busy === `${item.runId}:resume` ? '恢复中…' : '恢复'}</button>}
        {item.current !== false && item.actions.canRetry && <button className="sa-btn small" disabled={busy === `${item.runId}:retry`} onClick={() => void onAction(item, 'retry')}>{busy === `${item.runId}:retry` ? '重试中…' : '新会话重试'}</button>}
        <button className="sa-text-btn" onClick={() => onOpenRecord(item.ticketId)}>完整记录</button>
      </footer>
    </article>
  )
}
