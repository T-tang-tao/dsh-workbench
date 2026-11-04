import React, { useEffect, useMemo, useState } from 'react'
import { Bot, FilterX, Github, MessageSquarePlus, X } from 'lucide-react'
import type { FeedbackRow, ModuleRow } from '../../shared/api.js'
import { requirementTask } from '../requirementTasks.js'
import { matchesModule } from '../projections.js'
import { ModuleSelect } from './ModuleSelect.js'
import { Badge, Empty, Field, Filters, Loading, Pagination, Priority, Source, dialogKeys, distinct, useAnchorReveal, useDialogFocus, type ModuleProps } from '../ui.js'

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

function filterFeedback(items: readonly FeedbackRow[], query: string, module: string, status: string, priority: string): FeedbackRow[] {
  return items.filter(item => {
    if (module && !matchesModule(item.module, module)) return false
    if (status && normalizeStatus(item.status) !== status) return false
    if (priority && item.severity !== priority) return false
    if (query) {
      const haystack = `${item.id} ${item.title} ${item.description}`.toLowerCase()
      if (!haystack.includes(query.toLowerCase())) return false
    }
    return true
  })
}

export function Feedback({ store, state, onAgent }: ModuleProps) {
  useEffect(() => { void store.loadAssets() }, [store, state.filters.projectId])
  const filter = store.viewFilter('feedback')
  // 驾驶舱按稳定 ID 收敛后，列表把目标行滚到视口中央并短暂高亮；搜索框就是锚点，不新增状态。
  const anchor = useAnchorReveal<HTMLDivElement>(filter.query, !!state.assets)
  const items = state.assets?.feedback || []
  const modules = state.assets?.modules || []
  const filtered = useMemo(() => filterFeedback(items, filter.query, filter.module, filter.status, filter.priority), [items, filter.query, filter.module, filter.status, filter.priority])
  const [offset, setOffset] = useState(0)
  useEffect(() => { setOffset(0) }, [filter.query, filter.module, filter.status, filter.priority, state.filters.projectId])
  const rows = filtered.slice(offset, offset + 30)
  const [formOpen, setFormOpen] = useState(false)
  return <section className="twb-card">
    <div className="twb-section-head"><div><h2><MessageSquarePlus size={18} />Issues</h2><p className="twb-muted">记录问题、痛点与改进建议。共 {items.length} 条 Issue</p></div>
      <div className="twb-inline-actions"><button onClick={() => setFormOpen(true)}><MessageSquarePlus size={15} />记录 Issue</button></div>
    </div>
    <div className="twb-issues-github" role="note">
      <div className="twb-issues-github-main"><Github size={20} /><div><strong>GitHub Issues</strong><span className="twb-issues-github-badge">未连接</span><p>未来可同步仓库 Issues，自动汇总到当前列表。本期仅提供入口占位，不会发起连接。</p></div></div>
      <button disabled aria-disabled="true" title="后续版本支持"><Github size={15} />连接 GitHub</button>
    </div>
    <Filters filter={filter} onChange={patch => store.setViewFilter('feedback', patch)} modules={modules.map(row => row.id)} priorities={distinct(items.map(item => item.severity))} statuses={STATUS_OPTIONS.map(item => ({ value: item.value, label: item.label }))} />
    {/* 空态分两种：真没有 Issue 才给「记录第一条 Issue」；筛选后为空给出清空筛选的动作，与提示文案一致。 */}
    {!state.assets && state.loading.includes('assets') ? <Loading /> : !rows.length ? <Empty title={items.length ? '当前筛选没有匹配 Issue' : '尚无 Issues'} action={items.length ? <button onClick={() => store.setViewFilter('feedback', { query: '', module: '', status: '', priority: '' })}><FilterX size={15} />清空筛选条件</button> : <button onClick={() => setFormOpen(true)}><MessageSquarePlus size={15} />记录第一条 Issue</button>}><p>{items.length ? '清空筛选条件查看全部 Issue。' : '记录问题、痛点或改进建议。'}</p></Empty> : <div className="twb-object-list" ref={anchor}>{rows.map(item => <FeedbackItem key={item.id} item={item} modules={state.assets?.modules || []} onAgent={onAgent} onUpdateStatus={(status, linkedRequirementId) => store.updateFeedbackStatus(item.id, status, linkedRequirementId)} />)}</div>}
    {!!filtered.length && <Pagination offset={offset} count={rows.length} total={filtered.length} limit={30} onChange={setOffset} />}
    {formOpen && <FeedbackForm modules={modules} onClose={() => setFormOpen(false)} onSubmit={async draft => { const saved = await store.createFeedback(draft); if (saved) setFormOpen(false) }} />}
  </section>
}

function FeedbackItem({ item, modules, onAgent, onUpdateStatus }: { item: FeedbackRow; modules: readonly ModuleRow[]; onAgent: ModuleProps['onAgent']; onUpdateStatus: (status: string, linkedRequirementId?: string) => Promise<boolean> }) {
  const status = normalizeStatus(item.status)
  const converted = status === 'converted'
  const canConvert = status === 'open' && !item.linkedRequirementId
  const [updating, setUpdating] = useState(false)
  // 状态不是勾选即生效：下拉只表达意向，点「保存状态」才写库，写库期间仍可取消。
  const [pendingStatus, setPendingStatus] = useState('')
  const pending = pendingStatus && pendingStatus !== status ? pendingStatus : ''
  const update = async (next: string) => { if (updating) return; setUpdating(true); try { const saved = await onUpdateStatus(next); if (saved) setPendingStatus('') } finally { setUpdating(false) } }
  return <details className="twb-object" data-anchor-id={item.id} tabIndex={-1}><summary><div className="twb-object-heading"><strong>{item.title || item.id}</strong><small>{item.module || '未分组'}{item.created ? ` · ${item.created}` : ''}</small></div>
    <div className="twb-flags"><Priority value={item.severity} fallback="未标严重度" /><Badge tone={converted ? 'blue' : status === 'closed' ? 'gray' : 'red'}>{statusLabel(item.status)}</Badge></div>
  </summary>
    <div className="twb-object-body">
      <p className="twb-preserve">{item.description || '未填写 Issue 描述。'}</p><details className="twb-identity"><summary>Issue 信息</summary><code>{item.id}</code></details>
      <Source value={item.source} />
      {item.linkedRequirementId && <p className="twb-tone-blue">已转需求：<code>{item.linkedRequirementId}</code></p>}
      <div className="twb-object-actions">
        <select aria-label={`选择 Issue ${item.id} 的新状态`} disabled={updating} value={pending || status} onChange={event => setPendingStatus(event.target.value)}>{STATUS_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>{pending && <><button className="twb-primary" disabled={updating} aria-label={`保存 Issue ${item.id} 状态`} onClick={() => { void update(pending) }}>保存状态</button><button disabled={updating} aria-label={`取消 Issue ${item.id} 状态修改`} onClick={() => setPendingStatus('')}>取消</button></>}{updating && <span role="status">正在保存…</span>}
        {canConvert && <button className="twb-primary" onClick={() => onAgent(requirementTask({
          mode: 'create',
          // 未分组 Issue 不猜模块：交给需求 Agent 时明确「模块未指定，先读模块索引并与用户确认归属」。
          moduleId: item.module || '',
          intent: item.description || item.title,
          risk: item.severity,
          source: `Issue ${item.id}: ${item.title}`,
          moduleOptions: modules.map(row => row.id),
          feedbackId: item.id,
          handoffMode: 'task',
          title: item.title || `Issue ${item.id} 转需求`,
        }))}><Bot size={15} />转为需求任务</button>}
      </div>
    </div>
  </details>
}

function FeedbackForm({ modules, onClose, onSubmit }: { modules: readonly ModuleRow[]; onClose: () => void; onSubmit: (draft: { title: string; description: string; module?: string; severity?: string; source?: string }) => Promise<void> }) {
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
  const submit = async () => { setAttempted(true); if (!ready || busy) return; setBusy(true); try { await onSubmit({ title: title.trim(), description: description.trim(), module: moduleId || undefined, severity, source: source.trim() || undefined }) } finally { setBusy(false) } }
  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}><div ref={element} tabIndex={-1} className="twb-project-dialog twb-req-form" role="dialog" aria-modal="true" aria-label="记录 Issue" onKeyDown={dialogKeys(element, onClose)}>
    <div className="twb-project-heading"><div><h2><MessageSquarePlus size={18} />记录 Issue</h2><p>标题和描述为必填项。</p></div><button aria-label="关闭 Issue 录入" onClick={onClose}><X size={17} /></button></div>
    <div className="twb-req-fields">
      <Field title="标题（必填，至少 4 字）"><input autoFocus aria-label="Issue 标题" aria-invalid={showTitleError || undefined} aria-describedby={showTitleError ? 'feedback-title-error' : undefined} value={title} placeholder="一句话说清哪里不好做" onChange={event => setTitle(event.target.value)} />{showTitleError && <p className="twb-tone-amber" role="alert" id="feedback-title-error">标题至少 4 个字，当前 {title.trim().length} 个字。</p>}</Field>
      <Field title="描述（必填，至少 10 字）"><textarea aria-label="Issue 描述" aria-invalid={showDescriptionError || undefined} aria-describedby={showDescriptionError ? 'feedback-description-error' : undefined} rows={5} value={description} placeholder="遇到什么问题、期望怎样、复现步骤" onChange={event => setDescription(event.target.value)} />{showDescriptionError && <p className="twb-tone-amber" role="alert" id="feedback-description-error">描述至少 10 个字，当前 {description.trim().length} 个字。</p>}</Field>
      <div className="twb-form-grid">
        <Field title="所属模块"><ModuleSelect modules={modules} value={moduleId} onChange={setModuleId} ariaLabel="所属模块" emptyLabel="未分组" /></Field>
        <Field title="严重程度"><select aria-label="严重程度" value={severity} onChange={event => setSeverity(event.target.value)}><option value="high">高</option><option value="medium">中</option><option value="low">低</option></select></Field>
      </div>
      <Field title="来源（可选）"><input aria-label="来源" value={source} placeholder="实测记录、页面路径、用户反馈时间" onChange={event => setSource(event.target.value)} /></Field>
    </div>
    <div className="twb-project-actions"><button onClick={onClose}>取消</button><button className="twb-primary" disabled={busy} onClick={submit}>{busy ? '正在保存…' : '保存 Issue'}</button></div>
  </div></div>
}
