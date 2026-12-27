import React, { useId, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Bot, FilterX, Github, MessageSquarePlus, X } from 'lucide-react'
import type { FeedbackRow, IssuesMode, IssuesSyncView, ModuleRow } from '../../shared/api.js'
import { errorText, value } from '../api.js'
import { requirementTask } from '../requirementTasks.js'
import { filterFeedback, githubIssueUrl } from '../projections.js'
import { ModuleSelect } from './ModuleSelect.js'
import { Badge, Empty, Field, Filters, Loading, Pagination, Priority, SEVERITY_LABELS, Source, dialogKeys, useDraftClose, distinct, useAnchorReveal, useDialogFocus, type ModuleProps } from '../ui.js'

const STATUS_OPTIONS = [
  { value: 'open', label: '待处理' },
  { value: 'converted', label: '已转需求' },
  { value: 'closed', label: '已关闭' },
] as const

/** 旧台账的 analyzing 只读兼容为待处理；写入只允许三态。 */
function normalizeStatus(value: string): string {
  return value === 'analyzing' ? 'open' : value
}

function statusLabel(value: string): string {
  const current = normalizeStatus(value)
  return STATUS_OPTIONS.find(item => item.value === current)?.label || value || '未填写'
}

export function Feedback({ store, state, onAgent, navigate }: ModuleProps) {
  const detailGroup = useId()
  useEffect(() => { void store.loadAssets() }, [store, state.filters.projectId])
  const filter = store.viewFilter('feedback')
  // 驾驶舱按稳定 ID 收敛后，列表把目标行滚到视口中央并短暂高亮；搜索框就是锚点，不新增状态。
  const anchor = useAnchorReveal<HTMLDivElement>(filter.query, !!state.assets)
  const items = state.assets?.feedback || []
  const modules = state.assets?.modules || []
  const filtered = useMemo(() => filterFeedback(items, filter), [items, filter.query, filter.module, filter.status, filter.priority])
  const [offset, setOffset] = useState(0)
  useEffect(() => { setOffset(0) }, [filter.query, filter.module, filter.status, filter.priority, state.filters.projectId])
  const rows = filtered.slice(offset, offset + 30)
  const [formOpen, setFormOpen] = useState(false)
  return <section className="twb-card">
    <div className="twb-section-head"><div><h2><MessageSquarePlus size={18} />问题</h2><p className="twb-muted">共 {items.length} 条问题</p></div>
      <div className="twb-inline-actions">{items.length > 0 && <button className="twb-primary" onClick={() => setFormOpen(true)}><MessageSquarePlus size={15} />记录问题</button>}</div>
    </div>
    <Filters filter={filter} onChange={patch => store.setViewFilter('feedback', patch)} modules={modules.map(row => row.id)} priorities={distinct(items.map(item => item.severity)).map(value => ({ value, label: SEVERITY_LABELS[value.trim().toLowerCase()] || value }))} statuses={STATUS_OPTIONS.map(item => ({ value: item.value, label: item.label }))} />
    {/* 空态分两种：真没有问题才给「记录第一条问题」；筛选后为空给出清空筛选的动作，与提示文案一致。 */}
    {!state.assets && state.loading.includes('assets') ? <Loading /> : !rows.length ? <Empty title={items.length ? '当前筛选没有匹配问题' : '尚无问题'} action={items.length ? <button onClick={() => store.setViewFilter('feedback', { query: '', module: '', status: '', priority: '' })}><FilterX size={15} />清空筛选条件</button> : <button className="twb-primary" onClick={() => setFormOpen(true)}><MessageSquarePlus size={15} />记录第一条问题</button>}><p>{items.length ? '清空筛选条件查看全部问题。' : '记录问题、痛点或改进建议。'}</p></Empty> : <div className="twb-object-list" ref={anchor}>{rows.map(item => <FeedbackItem key={item.id} item={item} detailGroup={detailGroup} modules={state.assets?.modules || []} onAgent={onAgent} onUpdateStatus={(status, linkedRequirementId, expectedRevision) => store.updateFeedbackStatus(item.id, status, linkedRequirementId, expectedRevision)} onNotify={text => store.notify(text)} requirementLookupReady={Array.isArray(state.assets?.requirements)} onOpenRequirement={state.assets?.requirements?.some(row=>row.id===item.linkedRequirementId) ? () => { store.setViewFilter('requirements', { query: item.linkedRequirementId, module: '', status: '', priority: '', lifecycle: '' }); navigate('requirements') } : undefined} />)}</div>}
    {!!filtered.length && <Pagination offset={offset} count={rows.length} total={filtered.length} limit={30} onChange={setOffset} />}
    <GitHubIssues key={JSON.stringify([state.workspace?.workspaceRoot, state.filters.projectId, state.contextGeneration])} projectId={state.filters.projectId} workspaceRoot={state.workspace?.workspaceRoot} contextGeneration={state.contextGeneration} store={store} />
    {formOpen && <FeedbackForm modules={modules} onClose={() => setFormOpen(false)} onSubmit={async draft => { const saved = await store.createFeedback(draft); if (saved) setFormOpen(false) }} />}
  </section>
}

const MODE_OPTIONS: readonly { value: IssuesMode; label: string }[] = [
  { value: 'off', label: '关闭' },
  { value: 'manual', label: '手动（只点按钮）' },
  { value: 'auto', label: '自动（按间隔）' },
]

function stamp(value: string): string {
  if (!value) return '从未同步'
  const time = new Date(value)
  return Number.isNaN(time.getTime()) ? value : time.toLocaleString('zh-CN', { hour12: false })
}

/** 「立即同步」只在同步开启且没有其他动作进行时可用；关闭时按钮禁用，原因写在 title 里。 */
export function issuesSyncDisabled(mode: IssuesMode, busy: '' | 'load' | 'save' | 'sync', blockedReason?: string): boolean {
  return !!busy || mode === 'off' || !!blockedReason
}

/**
 * GitHub Issues 同步设置默认折叠，保存状态和结果按项目显示。
 * 只允许用当前项目已保存的设置同步；失败原因直接展示。
 */
function GitHubIssues({ projectId, workspaceRoot, contextGeneration, store }: {
  projectId: string; workspaceRoot?: string; contextGeneration: number; store: ModuleProps['store']
}) {
  const mounted = useRef(false)
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const current = () => {
    if (!mounted.current) return false
    const snapshot = store.getSnapshot()
    return snapshot.filters.projectId === projectId && snapshot.workspace?.workspaceRoot === workspaceRoot
      && snapshot.contextGeneration === contextGeneration
  }
  const [view, setView] = useState<IssuesSyncView>()
  const [attempt, setAttempt] = useState(0)
  const [mode, setMode] = useState<IssuesMode>('off')
  const [interval, setInterval] = useState('30')
  const [repository, setRepository] = useState('')
  const [labels, setLabels] = useState('')
  const [busy, setBusy] = useState<'' | 'load' | 'save' | 'sync'>('')
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  // 保存设置与立即同步共用同一个错误块：标题按最近一次动作区分，避免把校验失败说成同步失败。
  const [lastAction, setLastAction] = useState<'save' | 'sync'>('sync')
  const [notice, setNotice] = useState('')
  useEffect(() => {
    if (!projectId) { setView(undefined); return }
    let live = true
    setView(undefined); setLoadError(''); setActionError(''); setNotice(''); setBusy('load')
    void Promise.resolve().then(() => live && current() ? value(store.api.issuesSettings(projectId)) : undefined).then(result => {
      if (!live || !current() || !result) return
      setView(result); setMode(result.settings.mode); setInterval(String(result.settings.intervalMinutes))
      setRepository(result.settings.repository); setLabels(result.settings.labels.join(', '))
    }).catch(failure => { if (live && current()) setLoadError(errorText(failure)) }).finally(() => { if (live && current()) setBusy('') })
    return () => { live = false }
  }, [projectId, store, attempt])
  const minutes = Number(interval)
  const validInterval = Number.isInteger(minutes) && minutes >= 5 && minutes <= 1440
  const draftRepository = repository.trim()
  const draftLabels = labels.split(',').map(label => label.trim()).filter(Boolean)
  const hasUnsavedSettings = !!view && (mode !== view.settings.mode
    || minutes !== view.settings.intervalMinutes || draftRepository !== view.settings.repository
    || JSON.stringify(draftLabels) !== JSON.stringify(view.settings.labels))
  const syncBlockedReason = !view ? '尚未读取已保存的同步设置'
    : mode === 'off' ? '同步已关闭：请先选择手动或自动'
    : hasUnsavedSettings ? '请先保存修改，再同步 GitHub Issues。'
    : undefined
  const save = async () => {
    if (busy || !view || !current()) return
    setLastAction('save'); setNotice('')
    if (!validInterval) { setActionError('自动同步间隔必须是 5–1440 之间的整数分钟。'); return }
    setBusy('save'); setActionError('')
    try {
      const next = await value(store.api.setIssuesSettings({ projectId, mode, intervalMinutes: minutes, labels: draftLabels, repository: draftRepository }))
      if (!current()) return
      setView(next); setMode(next.settings.mode); setInterval(String(next.settings.intervalMinutes))
      setRepository(next.settings.repository); setLabels(next.settings.labels.join(', ')); setNotice('设置已保存。')
    } catch (failure) {
      if (current()) {
        // 保存可能已在 Host 生效，只是回执丢失；旧 view 不能继续作为同步授权依据。
        setView(undefined); setLoadError('保存结果尚未确认，请重新读取已保存设置后再同步。')
        setActionError(errorText(failure))
      }
    } finally { if (current()) setBusy('') }
  }
  const sync = async () => {
    if (busy || syncBlockedReason || !current()) return
    setBusy('sync'); setLastAction('sync'); setActionError(''); setNotice('')
    try {
      const next = await value(store.api.syncIssues(projectId))
      if (!current()) return
      setView(next)
      // 失败要显示：lastError 由 Host 原样记录，导入计数只代表真实写入。
      if (next.lastError) setActionError(next.lastError)
      else setNotice(`同步完成：导入 ${next.imported} 条，跳过 ${next.skipped} 条（已导入过）。`)
      if (next.imported > 0) void store.loadAssets(true)
    } catch (failure) { if (current()) setActionError(errorText(failure)) } finally { if (current()) setBusy('') }
  }
  // 折叠行要能看出当前同步模式，但设置还没读回来时不能把「关闭」当成事实。
  const modeName = !view ? (loadError ? '设置未读取' : '设置读取中') : view.settings.mode === 'auto' ? '自动 · 每 ' + view.settings.intervalMinutes + ' 分钟' : view.settings.mode === 'manual' ? '手动' : '关闭'
  const repositoryHint = !view ? '留空时用项目仓库信息推导 owner/repo。' : view.repositorySource === 'missing'
    ? '未从项目仓库推导出 GitHub 仓库，请填写 owner/repo 后再同步。'
    : view.repositorySource === 'derived' ? '已按项目仓库自动推导，可改为其他仓库。' : '仓库来自项目设置。'
  return <details className="twb-issues-github">
    <summary className="twb-issues-github-main"><Github size={20} /><div><strong>GitHub Issues 同步设置</strong><span className="twb-issues-github-badge">{modeName}</span>
      <p>默认折叠；展开后可改同步模式、保存设置或立即同步。</p></div></summary>
    <p className="twb-muted">按设置读取仓库的 open Issues 并导入下方列表，不接 webhook、不自动建单、不自动转需求或推进需求状态。已导入的按 <code>github:owner/repo#编号</code> 去重，最多保留最近 500 条。</p>
    {busy === 'load' ? <p className="twb-muted">正在读取同步设置…</p> : <>
      <div className="twb-issues-github-form">
        <Field title="同步模式"><select aria-label="GitHub Issues 同步模式" value={mode} disabled={!view || !!busy} onChange={event => setMode(event.target.value as IssuesMode)}>{MODE_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></Field>
        <Field title="自动间隔（分钟，5–1440）"><input aria-label="自动同步间隔（分钟）" type="number" min={5} max={1440} step={1} value={interval} disabled={!view || !!busy || mode !== 'auto'} onChange={event => setInterval(event.target.value)} /></Field>
        <Field title="仓库（owner/repo）"><input aria-label="GitHub 仓库" value={repository} placeholder="例如：your-org/your-repo" disabled={!view || !!busy} onChange={event => setRepository(event.target.value)} /><small className="twb-muted">{repositoryHint}</small></Field>
        <Field title="label 过滤（逗号分隔，可选）"><input aria-label="label 过滤" value={labels} placeholder="bug, enhancement" disabled={!view || !!busy} onChange={event => setLabels(event.target.value)} /></Field>
      </div>
      <div className="twb-issues-github-actions">
        <button className="twb-primary" disabled={!view || !!busy} onClick={() => { void save() }}>{busy === 'save' ? '正在保存…' : '保存设置'}</button>
        <button disabled={issuesSyncDisabled(mode, busy, syncBlockedReason)} title={syncBlockedReason} onClick={() => { void sync() }}><Github size={15} />{busy === 'sync' ? '正在同步…' : '立即同步'}</button>
      </div>
      {view && <p className="twb-issues-github-meta">上次同步：{stamp(view.lastSyncAt || '')} · 最近一次导入 {view.imported} 条 · 跳过 {view.skipped} 条</p>}
      {mode === 'auto' && <p className="twb-issues-github-meta">自动模式：每 {validInterval ? minutes : '?'} 分钟检查一次，失败记录原因并在下个间隔重试。</p>}
      {view?.lastError && view.lastError !== actionError && <div className="twb-alert" role="alert"><strong>上次同步失败</strong><p>{view.lastError}</p></div>}
      {hasUnsavedSettings && <p className="twb-muted" role="status">有未保存的更改。请先保存，再立即同步。</p>}
      {loadError && <p className="twb-tone-amber" role="alert">{loadError} <button type="button" disabled={!!busy} onClick={() => setAttempt(n => n + 1)}>重新读取设置</button></p>}
      {actionError && <div className="twb-alert" role="alert"><strong>{lastAction === 'save' ? (view ? '设置未保存' : '设置保存结果未确认') : '同步未完成'}</strong><p>{actionError}</p></div>}
      {notice && <p className="twb-tone-green" role="status">{notice}</p>}
    </>}
  </details>
}

function FeedbackItem({ detailGroup, item, modules, onAgent, onUpdateStatus, onNotify, onOpenRequirement, requirementLookupReady }: { detailGroup?: string; item: FeedbackRow; modules: readonly ModuleRow[]; onAgent: ModuleProps['onAgent']; onUpdateStatus: (status: string, linkedRequirementId?: string, expectedRevision?: number) => Promise<boolean>; onNotify: (notice: string) => void; onOpenRequirement?: () => void; requirementLookupReady: boolean }) {
  const issueUrl=githubIssueUrl(item.externalKey)
  const status = normalizeStatus(item.status)
  const converted = status === 'converted'
  const canConvert = status === 'open' && !item.linkedRequirementId
  const [updating, setUpdating] = useState(false)
  // 状态不是勾选即生效：下拉只表达意向，点「保存状态」才写库，写库期间仍可取消。
  const [pendingStatus, setPendingStatus] = useState('')
  const [pendingRevision, setPendingRevision] = useState<number>()
  // 转需求必须落到一条可追溯的需求：没有关联需求编号时不允许保存成 converted。
  const [linked, setLinked] = useState(item.linkedRequirementId || '')
  const pending = pendingStatus && pendingStatus !== status ? pendingStatus : ''
  const missingRequirement = pending === 'converted' && !linked.trim()
  const update = async (next: string) => { if (updating) return; setUpdating(true); try { const saved = await onUpdateStatus(next, next === 'converted' ? linked.trim() : undefined, pendingRevision); if (saved) { setPendingStatus(''); onNotify(`问题 ${item.id} 状态已改为「${statusLabel(next)}」。`) } } finally { setUpdating(false) } }
  return <details name={detailGroup} className="twb-object" data-anchor-id={item.id} tabIndex={-1}><summary><div className="twb-object-heading"><strong>{item.title || item.id}</strong><small>{item.module || '未分组'}{item.created ? ` · ${item.created}` : ''}</small></div>
    <div className="twb-flags"><Priority value={item.severity} fallback="未标严重度" /><Badge tone={converted ? 'blue' : status === 'closed' ? 'gray' : 'red'}>{statusLabel(item.status)}</Badge></div>
  </summary>
    <div className="twb-object-body">
      <div className="twb-feedback-link"><p className="twb-preserve">{item.description || '未填写问题描述。'}</p><details className="twb-identity"><summary>问题信息</summary><code>{item.id}</code></details>
      <Source value={item.source} />
      {item.externalKey&&<p>外部 Issue：{issueUrl?<a href={issueUrl} target="_blank" rel="noreferrer noopener">{item.externalKey}</a>:<code>{item.externalKey}</code>}</p>}
      {item.linkedRequirementId && <p className="twb-tone-blue">已转需求：{onOpenRequirement?<button type="button" onClick={onOpenRequirement}>{item.linkedRequirementId}</button>:<><code>{item.linkedRequirementId}</code><small>{requirementLookupReady ? '（当前项目未找到对应需求）' : '（需求清单未就绪）'}</small></>}</p>}
      </div>
      <div className="twb-object-actions">
        <select aria-label={`选择问题 ${item.id} 的新状态`} disabled={updating} value={pending || status} onChange={event => { setPendingRevision(item.revision); setPendingStatus(event.target.value) }}>{STATUS_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>{pending === 'converted' && <input aria-label={`问题 ${item.id} 关联需求编号`} aria-invalid={missingRequirement || undefined} value={linked} placeholder="关联需求编号，例如 DEMO_SHOP-ORDERS-001" onChange={event => setLinked(event.target.value)} />}{pending && <><button className="twb-primary" disabled={updating || missingRequirement} aria-label={`保存问题 ${item.id} 状态`} onClick={() => { void update(pending) }}>保存状态</button><button disabled={updating} aria-label={`取消问题 ${item.id} 状态修改`} onClick={() => setPendingStatus('')}>取消</button></>}{missingRequirement && <span className="twb-tone-amber" role="alert">标记「已转需求」前请填写关联需求编号。</span>}{updating && <span role="status">正在保存…</span>}
        {canConvert && <button className="twb-primary" onClick={() => onAgent(requirementTask({
          mode: 'create',
          // 未分组问题不猜模块：交给需求 Agent 时明确「模块未指定，先读模块索引并与用户确认归属」。
          moduleId: item.module || '',
          intent: item.description || item.title,
          risk: item.severity,
          source: `问题 ${item.id}: ${item.title}`,
          moduleOptions: modules.map(row => row.id),
          feedbackId: item.id,
          handoffMode: 'task',
          title: item.title || `问题 ${item.id} 转需求`,
        }))}><Bot size={15} />交给主控转需求</button>}
      </div>
    </div>
  </details>
}

export function FeedbackForm({ modules, fixedSource, onClose, onSubmit }: { modules: readonly ModuleRow[]; fixedSource?: string; onClose: () => void; onSubmit: (draft: { title: string; description: string; module?: string; severity?: string; source?: string }) => Promise<void> }) {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [moduleId, setModuleId] = useState('')
  const [severity, setSeverity] = useState('medium')
  const element = useDialogFocus<HTMLDivElement>()
  const [source, setSource] = useState('')
  const [busy, setBusy] = useState(false)
  // 校验不靠「按钮灰掉」：点保存后再给内联提示，避免用户看不出为什么点不动。
  const [attempted, setAttempted] = useState(false)
  const titleTooShort = title.trim().length < 4
  const descriptionTooShort = description.trim().length < 10
  const ready = !titleTooShort && !descriptionTooShort
  const showTitleError = attempted && titleTooShort
  const showDescriptionError = attempted && descriptionTooShort
  const submit = async () => { setAttempted(true); if (!ready || busy) return; setBusy(true); try { await onSubmit({ title: title.trim(), description: description.trim(), module: moduleId || undefined, severity, source: fixedSource ?? (source.trim() || undefined) }) } finally { setBusy(false) } }
  const { close, markChanged, confirmPrompt } = useDraftClose(onClose, busy)
  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) close() }}><div ref={element} onChangeCapture={markChanged} tabIndex={-1} className="twb-project-dialog twb-req-form" role="dialog" aria-modal="true" aria-label="记录问题" onKeyDown={dialogKeys(element, close)}>
    <div className="twb-project-heading"><div><h2><MessageSquarePlus size={18} />记录问题</h2><p>标题和描述为必填项。</p></div><button aria-label="关闭问题录入" onClick={close}><X size={17} /></button></div>
    <div className="twb-req-fields">
      <Field title="标题（必填，至少 4 字）"><input autoFocus aria-label="问题标题" aria-invalid={showTitleError || undefined} aria-describedby={showTitleError ? 'feedback-title-error' : undefined} value={title} placeholder="一句话说清哪里不好做" onChange={event => setTitle(event.target.value)} />{showTitleError && <p className="twb-tone-amber" role="alert" id="feedback-title-error">标题至少 4 个字，当前 {title.trim().length} 个字。</p>}</Field>
      <Field title="描述（必填，至少 10 字）"><textarea aria-label="问题描述" aria-invalid={showDescriptionError || undefined} aria-describedby={showDescriptionError ? 'feedback-description-error' : undefined} rows={5} value={description} placeholder="遇到什么问题、期望怎样、复现步骤" onChange={event => setDescription(event.target.value)} />{showDescriptionError && <p className="twb-tone-amber" role="alert" id="feedback-description-error">描述至少 10 个字，当前 {description.trim().length} 个字。</p>}</Field>
      <div className="twb-form-grid">
        <Field title="所属模块"><ModuleSelect modules={modules} value={moduleId} onChange={setModuleId} ariaLabel="所属模块" emptyLabel="未分组" /></Field>
        <Field title="严重程度"><select aria-label="严重程度" value={severity} onChange={event => setSeverity(event.target.value)}><option value="high">高</option><option value="medium">中</option><option value="low">低</option></select></Field>
      </div>
      {fixedSource
        ? <Field title="版本来源"><input aria-label="版本来源" value={fixedSource} readOnly /></Field>
        : <Field title="来源（可选）"><input aria-label="来源" value={source} placeholder="实测记录、页面路径、用户反馈时间" onChange={event => setSource(event.target.value)} /></Field>}
    </div>
    {confirmPrompt}
    <div className="twb-project-actions"><button onClick={close}>取消</button><button className="twb-primary" disabled={busy} onClick={submit}>{busy ? '正在保存…' : '保存问题'}</button></div>
  </div></div>
}
