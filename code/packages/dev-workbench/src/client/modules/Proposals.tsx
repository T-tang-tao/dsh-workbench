import React, { useEffect, useMemo, useState } from 'react'
import { Bot, FilePlus2, ListChecks, X } from 'lucide-react'
import type { ModuleRow, ProposalRow } from '../../shared/api.js'
import { proposalTask, type ProposalKind } from '../proposalTasks.js'
import { matchesModule } from '../projections.js'
import { ModuleSelect } from './ModuleSelect.js'
import { Badge, Empty, Field, Filters, Loading, Pagination, Source, distinct, type ModuleProps, type Tone } from '../ui.js'

const STATUS_OPTIONS = [
  { value: 'draft', label: '草稿' },
  { value: 'accepted', label: '已采纳' },
  { value: 'implemented', label: '已实施' },
  { value: 'rejected', label: '已否决' },
] as const

const KIND_LABELS: Record<string, string> = { 'new-module': '新增模块', iterate: '迭代现有模块' }

function statusLabel(value: string): string {
  return STATUS_OPTIONS.find(item => item.value === value)?.label || value || '未登记'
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

export function Proposals({ store, state, onAgent }: ModuleProps) {
  useEffect(() => { void store.loadAssets() }, [store, state.filters.projectId])
  const filter = store.viewFilter('proposals')
  const items = state.assets?.proposals || []
  const modules = state.assets?.modules || []
  const filtered = useMemo(() => filterProposals(items, filter), [items, filter.query, filter.module, filter.status, filter.priority])
  const [offset, setOffset] = useState(0)
  useEffect(() => { setOffset(0) }, [filter.query, filter.module, filter.status, filter.priority, state.filters.projectId])
  const rows = filtered.slice(offset, offset + 30)
  const [formOpen, setFormOpen] = useState(false)
  const open = items.filter(item => item.status !== 'implemented' && item.status !== 'rejected').length
  return <section className="twb-card">
    <div className="twb-section-head"><div><h2><ListChecks size={18} />方案审阅</h2><p className="twb-muted">Agent 审阅需求或反馈，判定新增模块还是迭代现有模块，给出实施计划与影响范围。方案不进入覆盖率分母。{items.length} 条方案 · {open} 条待处理</p></div>
      <div className="twb-inline-actions"><button onClick={() => setFormOpen(true)}><FilePlus2 size={15} />写方案</button></div>
    </div>
    <div className="twb-asset-filters">
      <Filters filter={filter} onChange={patch => store.setViewFilter('proposals', patch)} modules={modules.map(row => row.id)} statuses={STATUS_OPTIONS.map(item => ({ value: item.value, label: item.label }))} placeholder="搜索方案标题、描述或实施计划" />
      <select aria-label="按方案类型筛选" value={filter.priority} onChange={event => store.setViewFilter('proposals', { priority: event.target.value })}><option value="">全部类型</option><option value="new-module">新增模块</option><option value="iterate">迭代现有模块</option></select>
    </div>
    {!state.assets && state.loading.includes('assets') ? <Loading /> : !rows.length ? <Empty title={items.length ? '当前筛选没有匹配方案' : '尚未登记方案'} action={<button onClick={() => setFormOpen(true)}><FilePlus2 size={15} />写第一条方案</button>}><p>针对需求或反馈发起方案审阅，Agent 先给草稿，确认后落盘为方案台账条目。</p></Empty> : <div className="twb-object-list">{rows.map(item => <ProposalItem key={item.id} item={item} onAgent={onAgent} onUpdateStatus={(status) => store.updateProposalStatus(item.id, status)} />)}</div>}
    <Pagination offset={offset} count={rows.length} total={filtered.length} limit={30} onChange={setOffset} />
    {formOpen && <ProposalForm modules={modules} onClose={() => setFormOpen(false)} onSubmit={async draft => { const saved = await store.createProposal(draft); if (saved) setFormOpen(false) }} onAgentSubmit={task => { onAgent(task); setFormOpen(false) }} />}
  </section>
}

function ProposalItem({ item, onAgent, onUpdateStatus }: { item: ProposalRow; onAgent: ModuleProps['onAgent']; onUpdateStatus: (status: string) => Promise<boolean> }) {
  const kind = item.kind as ProposalKind | undefined
  const [updating, setUpdating] = useState(false)
  const update = async (status: string) => { if (updating) return; setUpdating(true); try { await onUpdateStatus(status) } finally { setUpdating(false) } }
  return <details className="twb-object"><summary><div className="twb-object-heading"><code>{item.id}</code><strong>{item.title || item.id}</strong><small>{item.module || '未分组'}{item.created ? ` · ${item.created}` : ''}</small></div>
    <div className="twb-flags"><Badge tone={kind === 'new-module' ? 'purple' : 'blue'}>{KIND_LABELS[item.kind] || item.kind || '未定类型'}</Badge><Badge tone={statusTone(item.status)}>{statusLabel(item.status)}</Badge></div>
  </summary>
    <div className="twb-object-body">
      <p className="twb-preserve">{item.description || '未登记方案描述。'}</p>
      {item.plan && <><h4>实施计划</h4><p className="twb-preserve">{item.plan}</p></>}
      {item.impact && <><h4>影响范围</h4><p className="twb-preserve">{item.impact}</p></>}
      {!!item.linkedRequirementIds.length && <p className="twb-tone-blue">关联需求：{item.linkedRequirementIds.map(id => <code key={id}>{id}</code>)}</p>}
      {!!item.linkedFeedbackIds.length && <p className="twb-tone-blue">关联反馈：{item.linkedFeedbackIds.map(id => <code key={id}>{id}</code>)}</p>}
      <Source value={item.source} />
      <div className="twb-object-actions">
        <select aria-label={`更新方案 ${item.id} 状态`} disabled={updating} value={item.status} onChange={event => { void update(event.target.value) }}>{STATUS_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>{updating && <span role="status">正在保存…</span>}
        <button className="twb-primary" onClick={() => onAgent(proposalTask({ title: item.title, description: item.description, moduleId: item.module || undefined, kind, linkedRequirementIds: item.linkedRequirementIds, linkedFeedbackIds: item.linkedFeedbackIds }))}><Bot size={15} />交给 Agent 完善方案</button>
      </div>
    </div>
  </details>
}

function ProposalForm({ modules, onClose, onSubmit, onAgentSubmit }: {
  modules: readonly ModuleRow[]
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
  const ready = title.trim().length >= 4 && description.trim().length >= 10
  const split = (value: string) => value.split(/[,，\s]+/).map(item => item.trim()).filter(Boolean)
  const draft = () => ({ title: title.trim(), description: description.trim(), module: moduleId || undefined, kind, linkedRequirementIds: split(requirementIds), linkedFeedbackIds: split(feedbackIds) })
  const save = async () => { if (!ready || busy) return; setBusy(true); try { await onSubmit(draft()) } finally { setBusy(false) } }
  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}><div className="twb-project-dialog twb-req-form" role="dialog" aria-modal="true" aria-label="写方案">
    <div className="twb-project-heading"><div><h2><FilePlus2 size={18} />写方案</h2><p>必填标题与描述；类型、模块与关联 ID 可留空由 Agent 判断。只登记草稿，不修改 active 需求。</p></div><button aria-label="关闭方案录入" onClick={onClose}><X size={17} /></button></div>
    <div className="twb-req-fields">
      <Field title="方案标题（必填，至少 4 字）"><input autoFocus aria-label="方案标题" value={title} placeholder="一句话说清要解决什么" onChange={event => setTitle(event.target.value)} /></Field>
      <Field title="方案描述（必填，至少 10 字）"><textarea aria-label="方案描述" rows={4} value={description} placeholder="谁遇到什么问题、期望怎样、涉及哪些模块" onChange={event => setDescription(event.target.value)} /></Field>
      <div className="twb-form-grid">
        <Field title="方案类型"><select aria-label="方案类型" value={kind} onChange={event => setKind(event.target.value as ProposalKind)}><option value="iterate">迭代现有模块</option><option value="new-module">新增模块</option></select></Field>
        <Field title="所属模块"><ModuleSelect modules={modules} value={moduleId} onChange={setModuleId} ariaLabel="所属模块" emptyLabel="未分组 / 由 Agent 判断" /></Field>
      </div>
      <div className="twb-form-grid">
        <Field title="关联需求 ID（可选，逗号分隔）"><input aria-label="关联需求 ID" value={requirementIds} placeholder="DEV_WORKBENCH-REQ-001" onChange={event => setRequirementIds(event.target.value)} /></Field>
        <Field title="关联反馈 ID（可选，逗号分隔）"><input aria-label="关联反馈 ID" value={feedbackIds} placeholder="FB-20261023-001" onChange={event => setFeedbackIds(event.target.value)} /></Field>
      </div>
    </div>
    <div className="twb-project-actions"><button onClick={onClose}>取消</button><button disabled={!ready || busy} onClick={save}>{busy ? '正在保存…' : '保存草稿'}</button><button className="twb-primary" disabled={!ready || busy} onClick={() => onAgentSubmit(proposalTask(draft()))}><Bot size={15} />交给 Agent 审阅</button></div>
  </div></div>
}
