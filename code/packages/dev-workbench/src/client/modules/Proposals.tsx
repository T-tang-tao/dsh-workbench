import React, { useId, useEffect, useMemo, useRef, useState } from 'react'
import { Bot, FilePlus2, FilterX, ListChecks, Pencil, X } from 'lucide-react'
import type { ModuleRow, ProposalRow } from '../../shared/api.js'
import { keepWhileLoading } from '../devTasks.js'
import { proposalTask, splitIds, unknownIds, type ProposalKind } from '../proposalTasks.js'
import { matchesModule } from '../projections.js'
import { ModuleSelect } from './ModuleSelect.js'
import { ContinueWorkButton } from './ContinueWorkButton.js'
import { Badge, Empty, Field, Filters, Loading, Pagination, Source, distinct, useAnchorReveal, type ModuleProps, type Tone } from '../ui.js'

const STATUS_OPTIONS = [
  { value: 'draft', label: '草稿' },
  { value: 'accepted', label: '已采纳' },
  { value: 'implemented', label: '已实施' },
  { value: 'rejected', label: '已否决' },
] as const

const KIND_LABELS: Record<string, string> = { 'new-module': '新增模块', iterate: '迭代现有模块' }

/** 状态机：已实施/已否决是终态；回退等于推翻结论，必须新建方案并留下理由。 */
const STATUS_TRANSITIONS: Record<string, readonly string[]> = {
  draft: ['accepted', 'rejected'],
  accepted: ['implemented', 'rejected'],
  implemented: [],
  rejected: [],
}

function statusLabel(value: string): string {
  return STATUS_OPTIONS.find(item => item.value === value)?.label || value || '未填写'
}

function statusTone(value: string): Tone {
  if (value === 'implemented') return 'green'
  if (value === 'accepted') return 'blue'
  if (value === 'rejected') return 'gray'
  return 'amber'
}

function filterProposals(items: readonly ProposalRow[], filter: { query: string; module: string; status: string; priority: string }): ProposalRow[] {
  return items.filter(item => {
    if (filter.module && !matchesModule(item.module, filter.module)) return false
    if (filter.status && item.status !== filter.status) return false
    if (filter.priority && item.kind !== filter.priority) return false
    if (filter.query) {
      const haystack = `${item.id} ${item.title} ${item.description} ${item.plan}`.toLowerCase()
      if (!haystack.includes(filter.query.toLowerCase())) return false
    }
    return true
  })
}

export function Proposals({ store, state, onAgent, navigate }: ModuleProps) {
  const detailGroup = useId()
  useEffect(() => { void store.loadAssets() }, [store, state.filters.projectId])
  const filter = store.viewFilter('proposals')
  const busy = state.loading.includes('assets') || state.loading.includes('refresh')
  const lastAssets = useRef(state.assets)
  if (state.assets) lastAssets.current = state.assets
  const assets = keepWhileLoading(state.assets, lastAssets.current, busy)
  const items = assets?.proposals || []
  const modules = assets?.modules || []
  // 驾驶舱按稳定 ID 收敛后，列表把目标行滚到视口中央并短暂高亮；搜索框就是锚点，不新增状态。
  const anchor = useAnchorReveal<HTMLDivElement>(filter.query, !!assets)
  const filtered = useMemo(() => filterProposals(items, filter), [items, filter.query, filter.module, filter.status, filter.priority])
  const [offset, setOffset] = useState(0)
  useEffect(() => { setOffset(0) }, [filter.query, filter.module, filter.status, filter.priority, state.filters.projectId])
  const rows = filtered.slice(offset, offset + 30)
  const [formOpen, setFormOpen] = useState(false)
  // 待处理只算草稿：已采纳等待实施不是「待处理」，口径与状态筛选保持一致。
  const open = items.filter(item => item.status === 'draft').length
  const filterEmpty = items.length > 0 && !filtered.length
  return <section className="twb-card">
    <div className="twb-section-head"><div><h2><ListChecks size={18} />方案审阅</h2><p className="twb-muted">{items.length} 条方案 · {open} 条待评审{busy && <span role="status"> · 正在刷新…</span>}</p></div>
      <div className="twb-inline-actions">{items.length > 0 && !filterEmpty && <button className="twb-primary" onClick={() => setFormOpen(true)}><FilePlus2 size={15} />写方案</button>}</div>
    </div>
    <Filters filter={filter} onChange={patch => store.setViewFilter('proposals', patch)} modules={modules.map(row => row.id)} statuses={STATUS_OPTIONS.map(item => ({ value: item.value, label: item.label }))} placeholder="搜索方案标题、描述或实施计划" extra={<select aria-label="按方案类型筛选" value={filter.priority} onChange={event => store.setViewFilter('proposals', { priority: event.target.value })}><option value="">全部类型</option><option value="new-module">新增模块</option><option value="iterate">迭代现有模块</option></select>} />
    {!assets && busy ? <Loading /> : !rows.length ? <Empty title={items.length ? '当前筛选没有匹配方案' : '暂无技术方案'} action={items.length ? <button onClick={() => store.setViewFilter('proposals', { query: '', module: '', status: '', priority: '' })}><FilterX size={15} />清空筛选条件</button> : <button className="twb-primary" onClick={() => setFormOpen(true)}><FilePlus2 size={15} />写第一条方案</button>}>{items.length ? <p className="twb-muted">共 {items.length} 条方案，清空筛选条件可看到全部。</p> : undefined}</Empty> : <div className="twb-object-list" ref={anchor}>{rows.map(item => <ProposalItem key={item.id} item={item} detailGroup={detailGroup} onAgent={onAgent} api={store.api} workspaceRoot={state.workspace?.workspaceRoot} projectId={state.filters.projectId} navigate={navigate} onNotify={text => store.notify(text)} onCreated={workId => store.setViewFilter('work-center', { query: workId })} onUpdateStatus={(status) => store.updateProposalStatus(item.id, status)} onRevise={draft => store.reviseProposal(item.id, draft)} />)}</div>}
    <Pagination offset={offset} count={rows.length} total={filtered.length} limit={30} onChange={setOffset} />
    {formOpen && <ProposalForm modules={modules} requirements={(assets?.requirements || []).map(row => row.id)} feedback={(assets?.feedback || []).map(row => row.id)} onClose={() => setFormOpen(false)} onSubmit={async draft => { const saved = await store.createProposal(draft); if (saved) setFormOpen(false) }} onAgentSubmit={task => { onAgent(task); setFormOpen(false) }} />}
  </section>
}

function ProposalItem({ detailGroup, item, onAgent, api, workspaceRoot, projectId, navigate, onNotify, onCreated, onUpdateStatus, onRevise }: {
  detailGroup?: string
  item: ProposalRow
  onAgent: ModuleProps['onAgent']
  api: ModuleProps['store']['api']
  workspaceRoot?: string
  projectId: string
  navigate: ModuleProps['navigate']
  onNotify: (notice: string) => void
  onCreated?: (workId: string) => void
  onUpdateStatus: (status: string) => Promise<boolean>
  onRevise: (draft: { title?: string; description?: string; plan?: string; impact?: string; summary?: string }) => Promise<boolean>
}) {
  const kind = item.kind as ProposalKind | undefined
  const [updating, setUpdating] = useState(false)
  const [editing, setEditing] = useState(false)
  // 正文修订只在 draft/accepted 开放；module/kind/source 与状态不走这条通道。
  const editable = item.status === 'draft' || item.status === 'accepted'
  // 状态会改待办统计与开发任务投影：下拉只做「选择」，二次确认后才落盘，落盘后 15 秒内可撤销。
  const [pending, setPending] = useState('')
  const [undo, setUndo] = useState<{ from: string; to: string } | undefined>(undefined)
  // 只提供当前状态允许的流转；终态没有可选项时下拉禁用并说明原因。
  const allowed = [item.status, ...(STATUS_TRANSITIONS[item.status] || [])]
  const statusOptions = STATUS_OPTIONS.filter(option => allowed.includes(option.value))
  const statusLocked = statusOptions.length <= 1
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  const save = async (status: string): Promise<boolean> => {
    if (updating) return false
    setUpdating(true)
    try { return await onUpdateStatus(status) } finally { setUpdating(false) }
  }
  const apply = async () => {
    const from = item.status
    const target = pending
    setPending('')
    if (target === from) return
    if (!await save(target)) return
    setUndo({ from, to: target })
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setUndo(undefined), 15000)
  }
  const revert = async () => {
    const previous = undo
    if (!previous) return
    setUndo(undefined)
    if (timer.current) clearTimeout(timer.current)
    // 撤销失败（例如项目正忙）时状态没有回滚：把撤销入口放回去，用户可以直接重试。
    if (!await save(previous.from)) {
      setUndo(previous)
      timer.current = setTimeout(() => setUndo(undefined), 15000)
      return
    }
    onNotify(`已撤销状态变更，方案 ${item.id} 回到「${statusLabel(previous.from)}」。`)
  }
  return <details name={detailGroup} className="twb-object" data-anchor-id={item.id} tabIndex={-1}><summary><div className="twb-object-heading"><strong>{item.title || item.id}</strong><small>{item.module || '未分组'}{item.created ? ` · ${item.created}` : ''}{!!item.linkedRequirementIds.length ? ` · 需求 ${item.linkedRequirementIds.join('、')}` : ''}{!!item.linkedFeedbackIds.length ? ` · 反馈 ${item.linkedFeedbackIds.join('、')}` : ''}</small></div>
    <div className="twb-flags"><Badge tone={kind === 'new-module' ? 'purple' : 'blue'}>{KIND_LABELS[item.kind] || item.kind || '未定类型'}</Badge><Badge tone={statusTone(item.status)}>{statusLabel(item.status)}</Badge></div>
  </summary>
    <div className="twb-object-body">
      <p className="twb-preserve">{item.description || '未填写方案描述。'}</p><details className="twb-identity"><summary>方案信息</summary><code>{item.id}</code></details>
      {!!item.revisions?.length && <details className="twb-identity"><summary>修订记录（{item.revisions.length}）</summary>
        {item.revisions.map((revision, index) => <p key={index}><code>{revision.at}</code>{` · ${revision.fields.join('、')}`}{revision.summary ? ` · ${revision.summary}` : ''}</p>)}
      </details>}
      {item.plan && <><h4>实施计划</h4><p className="twb-preserve">{item.plan}</p></>}
      {item.impact && <><h4>影响范围</h4><p className="twb-preserve">{item.impact}</p></>}
      {!!item.linkedRequirementIds.length && <p className="twb-tone-blue">关联需求：{item.linkedRequirementIds.map(id => <code key={id}>{id}</code>)}</p>}
      {!!item.linkedFeedbackIds.length && <p className="twb-tone-blue">关联反馈：{item.linkedFeedbackIds.map(id => <code key={id}>{id}</code>)}</p>}
      <Source value={item.source} />
      <div className="twb-object-actions">
        <ContinueWorkButton api={api} workspaceRoot={workspaceRoot} projectId={projectId} sourceType="proposal" sourceId={item.id} sourceRevision={item.revision === undefined ? undefined : String(item.revision)} title={`继续处理方案：${item.title || item.id}`} goal={`基于方案 ${item.id} 推进实施：${item.title || item.description}`} description={[`方案：${item.description}`, `实施计划：${item.plan}`, `影响范围：${item.impact}`].join('\n')} navigate={navigate} notify={onNotify} onCreated={onCreated} />
        <select aria-label={`更新方案 ${item.id} 状态`} disabled={updating || statusLocked} title={statusLocked ? '已实施/已否决是终态：如需继续，请基于当前结论新建方案' : undefined} value={pending || item.status} onChange={event => setPending(event.target.value === item.status ? '' : event.target.value)}>{statusOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>{updating && <span role="status">正在保存…</span>}
        {!!pending && pending !== item.status && <>
          <span className="twb-muted">改为「{statusLabel(pending)}」会同步改写待办统计与开发任务投影</span>
          <button className="twb-primary" disabled={updating} onClick={() => { void apply() }}>确认更改</button>
          <button disabled={updating} onClick={() => setPending('')}>取消</button>
        </>}
        {!pending && undo && <>
          <span className="twb-muted" role="status">状态已改为「{statusLabel(undo.to)}」</span>
          <button disabled={updating} onClick={() => { void revert() }}>撤销</button>
        </>}
        <button className="twb-primary" disabled={updating} onClick={() => onAgent(proposalTask({ title: item.title, description: item.description, moduleId: item.module || undefined, kind, linkedRequirementIds: item.linkedRequirementIds, linkedFeedbackIds: item.linkedFeedbackIds }))}><Bot size={15} />交给 Agent 完善方案</button>
        {editable && <button disabled={updating} onClick={() => setEditing(true)}><Pencil size={15} />编辑正文</button>}
      </div>
    </div>
    {editing && <ProposalEditor item={item} onClose={() => setEditing(false)} onSubmit={async draft => { if (await onRevise(draft)) setEditing(false) }} />}
  </details>
}

function ProposalEditor({ item, onClose, onSubmit }: {
  item: ProposalRow
  onClose: () => void
  onSubmit: (draft: { title?: string; description?: string; plan?: string; impact?: string; summary?: string }) => Promise<void>
}) {
  const [title, setTitle] = useState(item.title)
  const [description, setDescription] = useState(item.description)
  const [plan, setPlan] = useState(item.plan || '')
  const [impact, setImpact] = useState(item.impact || '')
  const [summary, setSummary] = useState('')
  const [busy, setBusy] = useState(false)
  const element = useRef<HTMLDivElement>(null)
  const returnTo = useRef<HTMLElement | null>(typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null))
  useEffect(() => () => { returnTo.current?.focus() }, [])
  // 只提交实际变化的字段：后端对「无变化」请求直接拒绝，空修订不落盘。
  const draft = () => {
    const next: { title?: string; description?: string; plan?: string; impact?: string; summary?: string } = {}
    if (title.trim() !== item.title) next.title = title.trim()
    if (description.trim() !== item.description) next.description = description.trim()
    if (plan.trim() !== (item.plan || '')) next.plan = plan.trim()
    if (impact.trim() !== (item.impact || '')) next.impact = impact.trim()
    if (summary.trim()) next.summary = summary.trim()
    return next
  }
  const ready = title.trim().length > 0 && description.trim().length > 0
  const changed = !!(draft().title || draft().description || draft().plan !== undefined || draft().impact !== undefined)
  const save = async () => { if (!ready || !changed || busy) return; setBusy(true); try { await onSubmit(draft()) } finally { setBusy(false) } }
  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}><div ref={element} className="twb-project-dialog twb-req-form twb-proposal-revise-dialog" role="dialog" aria-modal="true" aria-label="编辑方案正文" onKeyDown={event => {
    if (event.key === 'Escape' && !busy) { event.stopPropagation(); onClose() }
    if (event.key !== 'Tab') return
    const focusable = element.current?.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled), input:not(:disabled), textarea:not(:disabled)')
    const first = focusable?.[0]
    const last = focusable?.[focusable.length - 1]
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
    if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
  }}>
    <div className="twb-project-heading"><div><h2><Pencil size={18} />编辑方案正文</h2><p className="twb-muted">修订会追加修订记录并刷新更新时间；模块、类型与依据来源不可改，变化请新建方案。</p></div><button aria-label="关闭方案修订" onClick={onClose}><X size={17} /></button></div>
    <div className="twb-req-fields twb-project-dialog-body">
      <Field title="方案标题（必填，最多 80 字）"><input autoFocus aria-label="方案标题" maxLength={80} value={title} onChange={event => setTitle(event.target.value)} /></Field>
      <Field title="方案描述（必填）"><textarea aria-label="方案描述" rows={4} value={description} onChange={event => setDescription(event.target.value)} /></Field>
      <Field title="实施计划"><textarea aria-label="实施计划" rows={5} value={plan} onChange={event => setPlan(event.target.value)} /></Field>
      <Field title="影响范围"><textarea aria-label="影响范围" rows={4} value={impact} onChange={event => setImpact(event.target.value)} /></Field>
      <Field title="修订说明（可选，说明为什么改）"><input aria-label="修订说明" value={summary} placeholder="例如：补齐实施步骤、修正影响范围" onChange={event => setSummary(event.target.value)} /></Field>
    </div>
    <div className="twb-project-actions">{!ready && <span className="twb-muted" role="status">方案标题与描述不能为空。</span>}{ready && !changed && <span className="twb-muted" role="status">没有检测到正文变化。</span>}<button onClick={onClose}>取消</button><button className="twb-primary" disabled={!ready || !changed || busy} onClick={save}>{busy ? '正在保存…' : '保存修订'}</button></div>
  </div></div>
}

function ProposalForm({ modules, requirements, feedback, onClose, onSubmit, onAgentSubmit }: {
  modules: readonly ModuleRow[]
  requirements: readonly string[]
  feedback: readonly string[]
  onClose: () => void
  onSubmit: (draft: { title: string; description: string; module?: string; kind?: string; linkedRequirementIds?: string[]; linkedFeedbackIds?: string[] }) => Promise<void>
  onAgentSubmit: (task: ReturnType<typeof proposalTask>) => void
}) {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [moduleId, setModuleId] = useState('')
  const [kind, setKind] = useState<ProposalKind>('iterate')
  const [requirementIds, setRequirementIds] = useState('')
  const [feedbackIds, setFeedbackIds] = useState('')
  const [busy, setBusy] = useState(false)
  // 自绘弹窗也要兜住键盘：Tab 在弹窗内循环，Esc 关闭并把焦点还原到触发按钮。
  const element = useRef<HTMLDivElement>(null)
  const returnTo = useRef<HTMLElement | null>(typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null))
  useEffect(() => () => { returnTo.current?.focus() }, [])
  const split = splitIds
  // 关联需求/反馈必须真实存在：自由文本落库会破坏可追溯性，也会让方案依据出现凭空的「反馈 X」。
  // 新项目仍可保存不带关联的草稿；填了编号就必须在本项目台账中存在。
  const unknownRequirements = unknownIds(requirementIds, requirements)
  const unknownFeedback = unknownIds(feedbackIds, feedback)
  const ready = title.trim().length >= 4 && description.trim().length >= 10 && !unknownRequirements.length && !unknownFeedback.length
  const draft = () => ({ title: title.trim(), description: description.trim(), module: moduleId || undefined, kind, linkedRequirementIds: split(requirementIds), linkedFeedbackIds: split(feedbackIds) })
  const save = async () => { if (!ready || busy) return; setBusy(true); try { await onSubmit(draft()) } finally { setBusy(false) } }
  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}><div ref={element} className="twb-project-dialog twb-req-form" role="dialog" aria-modal="true" aria-label="写方案" onKeyDown={event => {
    if (event.key === 'Escape' && !busy) { event.stopPropagation(); onClose() }
    if (event.key !== 'Tab') return
    const focusable = element.current?.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled), input:not(:disabled), textarea:not(:disabled)')
    const first = focusable?.[0]
    const last = focusable?.[focusable.length - 1]
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
    if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
  }}>
    <div className="twb-project-heading"><div><h2><FilePlus2 size={18} />写方案</h2></div><button aria-label="关闭方案录入" onClick={onClose}><X size={17} /></button></div>
    <div className="twb-req-fields">
      <Field title="方案标题（必填，至少 4 字，最多 80 字）"><input autoFocus aria-label="方案标题" maxLength={80} aria-invalid={!!title.trim() && title.trim().length < 4} value={title} placeholder="一句话说清要解决什么" onChange={event => setTitle(event.target.value)} /></Field>
      <Field title="方案描述（必填，至少 10 字）"><textarea aria-label="方案描述" aria-invalid={!!description.trim() && description.trim().length < 10} rows={4} value={description} placeholder="谁遇到什么问题、期望怎样、涉及哪些模块" onChange={event => setDescription(event.target.value)} /></Field>
      <div className="twb-form-grid">
        <Field title="方案类型"><select aria-label="方案类型" value={kind} onChange={event => setKind(event.target.value as ProposalKind)}><option value="iterate">迭代现有模块</option><option value="new-module">新增模块</option></select></Field>
        <Field title="所属模块"><ModuleSelect modules={modules} value={moduleId} onChange={setModuleId} ariaLabel="所属模块" emptyLabel="未分组 / 由 Agent 判断" /></Field>
      </div>
      <div className="twb-form-grid">
        <Field title="关联需求编号（可选，逗号分隔，必须是台账里已有的需求）"><input aria-label="关联需求编号" aria-invalid={!!unknownRequirements.length || undefined} value={requirementIds} placeholder="例如：REQ-001" onChange={event => setRequirementIds(event.target.value)} />{!!unknownRequirements.length && <small className="twb-tone-amber" role="alert">{`关联需求不存在：${unknownRequirements.join('、')}`}</small>}</Field>
        <Field title="关联反馈编号（可选，逗号分隔，必须是台账里已有的反馈）"><input aria-label="关联反馈编号" aria-invalid={!!unknownFeedback.length || undefined} value={feedbackIds} placeholder="例如：FB-001" onChange={event => setFeedbackIds(event.target.value)} />{!!unknownFeedback.length && <small className="twb-tone-amber" role="alert">{`关联反馈不存在：${unknownFeedback.join('、')}`}</small>}</Field>
      </div>
    </div>
    <div className="twb-project-actions">{!ready && <span className="twb-muted" role="status">{title.trim().length < 4 ? '还差方案标题：至少 4 个字。' : description.trim().length < 10 ? '还差方案描述：至少 10 个字。' : unknownRequirements.length ? '请先修正关联需求编号。' : '请先修正关联反馈编号。'}</span>}<button onClick={onClose}>取消</button><button disabled={!ready || busy} onClick={save}>{busy ? '正在保存…' : '保存草稿'}</button><button className="twb-primary" disabled={!ready || busy} onClick={() => onAgentSubmit(proposalTask(draft()))}><Bot size={15} />交给 Agent 审阅</button></div>
  </div></div>
}
