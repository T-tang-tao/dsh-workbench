import React, { useId, useEffect, useMemo, useState } from 'react'
import { Bot, Bug, Plus, RotateCcw, X } from 'lucide-react'
import type { DefectRow, FunctionalCase, ModuleRow } from '../../shared/api.js'
import { filterDefects } from '../projections.js'
import { ModuleSelect } from './ModuleSelect.js'
import { ContinueWorkButton } from './ContinueWorkButton.js'
import { DefectStatus, Priority, SEVERITY_LABELS, defectStatusLabel, dialogKeys, useDraftClose, distinct, Empty, Field, Filters, IdListField, Loading, Pagination, Source, useAnchorReveal, useDialogFocus, type ModuleProps } from '../ui.js'

/** 缺陷只能沿状态机前进一步；resolved 是历史兼容值，等价 fixed。 */
const NEXT_STATUS: Record<string, { value: string; label: string }> = {
  new: { value: 'open', label: '确认为待修复' },
  open: { value: 'fixed', label: '标记已修复' },
  fixed: { value: 'verified', label: '标记回归通过' },
  resolved: { value: 'verified', label: '标记回归通过' },
  verified: { value: 'closed', label: '关闭缺陷' },
}
/** 证据按换行或逗号拆分，空行忽略；与台账 evidence 数组一一对应。 */
function splitEvidence(value: string): string[] {
  return value.split(/[\n,，]+/).map(item => item.trim()).filter(Boolean)
}

export function Defects({ store, state, onAgent, navigate }: ModuleProps) {
  const detailGroup = useId()
  useEffect(() => { void store.loadAssets() }, [store, state.filters.projectId])
  const filter = store.viewFilter('defects'); const items = state.assets?.defects || []
  // 驾驶舱按稳定 ID 收敛后，列表把目标行滚到视口中央并短暂高亮；搜索框就是锚点，不新增状态。
  const anchor = useAnchorReveal<HTMLDivElement>(filter.query, !!state.assets)
  const filtered = useMemo(() => filterDefects(items, filter), [items, filter.query, filter.module, filter.status, filter.priority])
  const [offset, setOffset] = useState(0); useEffect(() => { setOffset(0) }, [filter.query, filter.module, filter.status, filter.priority, state.filters.projectId])
  const rows = filtered.slice(offset, offset + 30)
  const modules = state.assets?.modules || []
  const [formOpen, setFormOpen] = useState(false)
  const readProblems = state.assets?.errors?.filter(error => /defects?\.ya?ml|\bdefects?:|缺陷台账|缺陷记录/i.test(error)) ?? []
  const clearFilters = () => store.setViewFilter('defects', { query: '', module: '', status: '', priority: '' })
  return <section className="twb-card"><div className="twb-section-head"><div><h2><Bug size={18} />缺陷与回归</h2></div><div className="twb-inline-actions">{items.length > 0 && <button className="twb-primary" onClick={() => setFormOpen(true)}><Plus size={15} />登记缺陷</button>}<button onClick={() => onAgent({ objective: '审查项目未关闭缺陷，整理可复现证据与精确回归用例', expected: ['读取项目已登记缺陷，不虚构缺陷', '补齐期望、实际、证据及回归用例编号', '按明确环境执行回归并保留首次失败证据，基于真实结果更新状态'] })}><Bot size={15} />交给 Agent 梳理回归</button></div></div>
    <Filters filter={filter} onChange={patch => store.setViewFilter('defects', patch)} modules={distinct(items.map(item => item.module))} priorities={distinct(items.map(item => item.severity)).map(value => ({ value, label: SEVERITY_LABELS[value.trim().toLowerCase()] || value }))} statuses={distinct(items.map(item => item.status)).map(value => ({ value, label: defectStatusLabel(value) }))} />
    {!state.assets && state.loading.includes('assets') ? <Loading /> : !state.assets || (!rows.length && readProblems.length > 0) ? <Empty title="缺陷记录未能读取" action={<button onClick={() => { void store.loadAssets(true) }}>重新读取</button>}><p>{readProblems[0] || '请重试读取项目资产。'}</p></Empty> : !rows.length ? <Empty title={items.length ? '当前筛选没有匹配缺陷' : '尚未登记缺陷'} action={items.length ? <button onClick={clearFilters}>清空筛选条件</button> : <button className="twb-primary" onClick={() => setFormOpen(true)}><Plus size={15} />登记第一条缺陷</button>}><p>{items.length ? '清空筛选条件查看全部缺陷。' : '当前项目的缺陷台账为空，可从测试结果或实际复现登记。'}</p></Empty> : <div className="twb-object-list" ref={anchor}>{rows.map(item => <DefectItem key={item.id} item={item} detailGroup={detailGroup} collecting={state.loading.includes('collect')} cases={state.assets?.functionalCases || []} store={store} onAgent={onAgent} navigate={navigate} onUpdateStatus={(status, regressionCaseIds) => store.updateDefectStatus(item.id, status, regressionCaseIds)} />)}</div>}
    <Pagination offset={offset} count={rows.length} total={filtered.length} limit={30} onChange={setOffset} />
    {formOpen && <DefectForm modules={modules} onClose={() => setFormOpen(false)} onSubmit={async draft => { const saved = await store.createDefect(draft); if (saved) setFormOpen(false) }} />}
  </section>
}

type DefectLinks = DefectRow & { runId?: string; discoveredIn?: string }

export function DefectItem({ detailGroup, item, collecting, cases, store, onAgent, navigate, onUpdateStatus }: { detailGroup?: string; item: DefectRow; collecting: boolean; cases: readonly FunctionalCase[]; store: ModuleProps['store']; onAgent: ModuleProps['onAgent']; navigate: ModuleProps['navigate']; onUpdateStatus: (status: string, regressionCaseIds?: string[]) => Promise<boolean> }) {
  const [updating, setUpdating] = useState(false)
  // 状态不是勾选即生效：下拉只表达意向，点「保存状态」才写库，与反馈页的确认/取消模式一致。
  const [pendingStatus, setPendingStatus] = useState('')
  const [regressionIds, setRegressionIds] = useState<string[]>(item.regressionCaseIds)
  const [regressionError, setRegressionError] = useState('')
  const [pickerOpen, setPickerOpen] = useState(false)
  // 台账回读后按最新 regressionCaseIds 收敛本地选择，避免页面显示与刚保存的结果不一致。
  const savedRegression = item.regressionCaseIds.join('\u0000')
  useEffect(() => { setRegressionIds(item.regressionCaseIds) }, [savedRegression])
  const next = NEXT_STATUS[item.status.trim().toLowerCase()]
  const pending = pendingStatus && pendingStatus !== item.status ? pendingStatus : ''
  const closed = item.status.trim().toLowerCase() === 'closed'
  // 运行 ID 由 Python 写协议存进 discovered_in；读侧投影若还没带上，就如实显示「未关联」而不是编造。
  const links = item as DefectLinks
  const runId = (links.runId || links.discoveredIn || '').trim()
  const save = async () => {
    if (updating || !pending) return
    if (pending === 'closed' && !regressionIds.length) { setRegressionError('关闭缺陷前必须填写回归用例。'); return }
    setRegressionError(''); setUpdating(true)
    try {
      const saved = await onUpdateStatus(pending, pending === 'closed' ? regressionIds : undefined)
      if (saved) { store.notify(`缺陷状态已更新为「${defectStatusLabel(pending)}」。`); setPendingStatus(''); setRegressionError('') }
    } finally { setUpdating(false) }
  }
  return <details name={detailGroup} className="twb-object" data-anchor-id={item.id} tabIndex={-1}><summary><div className="twb-object-heading"><strong>{item.title || item.id}</strong><small>{item.module || '未分组'}</small></div><div className="twb-flags"><Priority value={item.severity} /><DefectStatus value={item.status} /></div></summary><div className="twb-object-body"><details className="twb-identity"><summary>缺陷信息</summary><code>{item.id}</code><p>关联需求：{item.requirementIds?.length ? item.requirementIds.join('、') : '未关联'}</p><p>关联运行：{runId || '未关联'}</p>{!item.requirementIds?.length && <p className="twb-muted">要做的事可在「问题」页交给主控转需求后回填。</p>}</details><div className="twb-comparison"><div><h3>期望结果</h3><p className="twb-preserve">{item.expected || '未填写'}</p></div><div><h3>实际结果</h3><p className="twb-preserve">{item.actual || '未填写'}</p></div></div><Source value={item.source} /><h3>证据</h3>{item.evidence.length ? item.evidence.map((value, index) => <code className="twb-source" key={index}>{value}</code>) : <p className="twb-muted">尚未记录证据来源。</p>}<h3>关联用例</h3><p>{item.caseIds.join('、') || '暂无关联用例'}</p><h3>回归用例</h3><p>{regressionIds.length ? `${regressionIds.join('、')}（已选择 ${regressionIds.length} 条回归用例）` : '尚未关联回归用例。'}</p>
    <div className="twb-object-actions">
      <select aria-label={`选择缺陷 ${item.id} 的新状态`} disabled={updating || !next} value={pending || item.status} onChange={event => setPendingStatus(event.target.value)}><option value={item.status}>{defectStatusLabel(item.status)}</option>{next && <option value={next.value}>{next.label}</option>}</select>
      {pending && <><button className="twb-primary" disabled={updating} aria-label={`保存缺陷 ${item.id} 状态`} onClick={() => { void save() }}>保存状态</button><button disabled={updating} aria-label={`取消缺陷 ${item.id} 状态修改`} onClick={() => { setPendingStatus(''); setRegressionError('') }}>取消</button></>}
      {updating && <span role="status">正在保存…</span>}
      {!next && item.status !== 'closed' && <span className="twb-muted">当前状态无法从页面推进，请先订正台账。</span>}
      {pending === 'closed' && <IdListField title="回归用例（关闭前必填）" values={regressionIds} onChange={ids => { setRegressionIds(ids); setRegressionError('') }} />}
      {regressionError && <p className="twb-tone-amber" role="alert">{regressionError}</p>}
    </div>
    <div className="twb-object-actions"><ContinueWorkButton api={store.api} workspaceRoot={store.getSnapshot().workspace?.workspaceRoot} projectId={store.getSnapshot().filters.projectId} sourceType="defect" sourceId={item.id} sourceRevision={item.revision === undefined ? undefined : String(item.revision)} title={`继续处理缺陷：${item.title || item.id}`} goal={`修复并验证缺陷 ${item.id}：${item.title || item.expected}`} description={[`期望：${item.expected}`, `实际：${item.actual}`, `证据：${item.evidence.join('；')}`].join('\n')} navigate={navigate} onCreated={workId => store.setViewFilter('work-center', { query: workId })} notify={message => store.notify(message)} /><button aria-label="准备精确回归" disabled={closed || !cases.length || collecting} title={closed ? '缺陷已关闭，无需再准备回归。' : !cases.length ? '当前项目没有可用的功能用例，无法选择回归用例。' : undefined} onClick={() => setPickerOpen(true)}><RotateCcw size={15} />准备精确回归</button><button className="twb-primary" onClick={() => onAgent({ objective: `分析并推进缺陷 ${item.id} 的修复验证与回归`, caseIds: [...new Set([...item.caseIds, ...item.regressionCaseIds])], sources: [item.source, ...item.evidence], expected: ['复现或审查缺陷期望与实际，判断原因并保留证据', '完善精确回归设计及自动化，用共享工具执行', '根据实际证据更新原缺陷记录，未验证不能关闭'] })}><Bot size={15} />交给 Agent 分析回归</button></div>
    {pickerOpen && <RegressionPicker itemId={item.id} cases={cases} selected={regressionIds} onClose={() => setPickerOpen(false)} onConfirm={ids => { setRegressionIds(ids); setRegressionError(''); setPickerOpen(false) }} />}</div></details>
}

/** 回归用例选择面板：列出项目功能用例，勾选后再写进「回归用例」输入，供关闭缺陷前确认。 */
export function RegressionPicker({ itemId, cases, selected, onClose, onConfirm }: { itemId: string; cases: readonly FunctionalCase[]; selected: readonly string[]; onClose: () => void; onConfirm: (ids: string[]) => void }) {
  const [search, setSearch] = useState('')
  const matching = cases.filter(row => [row.caseId, row.title].join(' ').toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
  const [ids, setIds] = useState<string[]>([...selected])
  const element = useDialogFocus<HTMLDivElement>()
  const toggle = (caseId: string) => setIds(prev => prev.includes(caseId) ? prev.filter(value => value !== caseId) : [...prev, caseId])
  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}><div ref={element} tabIndex={-1} className="twb-project-dialog twb-req-form" role="dialog" aria-modal="true" aria-label={`为缺陷 ${itemId} 选择回归用例`} onKeyDown={dialogKeys(element, onClose)}>
    <div className="twb-project-heading"><div><h2><RotateCcw size={18} />准备精确回归</h2><p>勾选关闭缺陷前需要复核的功能用例。</p></div><button aria-label="关闭回归用例选择" onClick={onClose}><X size={17} /></button></div>
    <p role="status">缺陷 {itemId} · 已选择 {ids.length} 条回归用例 · 当前显示 {matching.length} / {cases.length}</p>
    <input type="search" aria-label="筛选回归用例" placeholder="按编号或标题筛选" value={search} onChange={event => setSearch(event.target.value)} />
    <div className="twb-req-fields">{matching.map(item => <label className="twb-check" key={item.caseId}><input type="checkbox" checked={ids.includes(item.caseId)} onChange={() => toggle(item.caseId)} />{item.title || item.caseId}<code>{item.caseId}</code></label>)}</div>
    <div className="twb-project-actions"><button onClick={onClose}>取消</button><button className="twb-primary" onClick={() => onConfirm(ids)}>确定选择</button></div>
  </div></div>
}

export function DefectForm({ modules, onClose, onSubmit }: { modules: readonly ModuleRow[]; onClose: () => void; onSubmit: (draft: { title: string; severity: string; expected: string; actual: string; moduleId?: string; evidence?: string[]; caseIds?: string[]; requirementIds?: string[]; runId?: string }) => Promise<void> }) {
  const [title, setTitle] = useState('')
  const [moduleId, setModuleId] = useState('')
  const [severity, setSeverity] = useState('medium')
  const [expected, setExpected] = useState('')
  const [actual, setActual] = useState('')
  const [evidence, setEvidence] = useState('')
  // 关联运行/用例/需求决定复盘时能否回放到原始证据，登记时能填就填，不强制。
  const [runId, setRunId] = useState('')
  const [caseIds, setCaseIds] = useState<string[]>([])
  const [requirementIds, setRequirementIds] = useState<string[]>([])
  const element = useDialogFocus<HTMLDivElement>()
  const [busy, setBusy] = useState(false)
  // 校验不靠「按钮灰掉」：点保存后再给内联提示，与反馈表单一致。
  const [attempted, setAttempted] = useState(false)
  const titleTooShort = title.trim().length < 4
  const expectedMissing = !expected.trim()
  const actualMissing = !actual.trim()
  const ready = !titleTooShort && !expectedMissing && !actualMissing
  const submit = async () => { setAttempted(true); if (!ready || busy) return; setBusy(true); try { await onSubmit({ title: title.trim(), severity, expected: expected.trim(), actual: actual.trim(), moduleId: moduleId || undefined, evidence: splitEvidence(evidence), caseIds, requirementIds, runId: runId.trim() || undefined }) } finally { setBusy(false) } }
  const { close, markChanged, confirmPrompt } = useDraftClose(onClose, busy)
  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) close() }}><div ref={element} onChangeCapture={markChanged} tabIndex={-1} className="twb-project-dialog twb-req-form" role="dialog" aria-modal="true" aria-label="登记缺陷" onKeyDown={dialogKeys(element, close)}>
    <div className="twb-project-heading"><div><h2><Bug size={18} />登记缺陷</h2><p>标题、严重程度、期望与实际为必填项。</p></div><button aria-label="关闭缺陷录入" onClick={close}><X size={17} /></button></div>
    <div className="twb-req-fields">
      <Field title="标题（必填，至少 4 字）"><input autoFocus aria-label="缺陷标题" aria-invalid={attempted && titleTooShort || undefined} aria-describedby={attempted && titleTooShort ? 'defect-title-error' : undefined} value={title} placeholder="一句话说清哪里不符合预期" onChange={event => setTitle(event.target.value)} />{attempted && titleTooShort && <p className="twb-tone-amber" role="alert" id="defect-title-error">标题至少 4 个字，当前 {title.trim().length} 个字。</p>}</Field>
      <div className="twb-form-grid">
        <Field title="所属模块"><ModuleSelect modules={modules} value={moduleId} onChange={setModuleId} ariaLabel="所属模块" emptyLabel="未分组" /></Field>
        <Field title="严重程度"><select aria-label="严重程度" value={severity} onChange={event => setSeverity(event.target.value)}><option value="high">高</option><option value="medium">中</option><option value="low">低</option></select></Field>
      </div>
      <Field title="期望结果（必填）"><textarea aria-label="期望结果" aria-invalid={attempted && expectedMissing || undefined} aria-describedby={attempted && expectedMissing ? 'defect-expected-error' : undefined} rows={3} value={expected} placeholder="按需求或设计应该看到什么" onChange={event => setExpected(event.target.value)} />{attempted && expectedMissing && <p className="twb-tone-amber" role="alert" id="defect-expected-error">请填写期望结果。</p>}</Field>
      <Field title="实际结果（必填）"><textarea aria-label="实际结果" aria-invalid={attempted && actualMissing || undefined} aria-describedby={attempted && actualMissing ? 'defect-actual-error' : undefined} rows={3} value={actual} placeholder="实际观察到了什么现象" onChange={event => setActual(event.target.value)} />{attempted && actualMissing && <p className="twb-tone-amber" role="alert" id="defect-actual-error">请填写实际结果。</p>}</Field>
      <Field title="证据（可选，每行一条）"><textarea aria-label="证据" rows={2} value={evidence} placeholder="日志路径、截图或报告位置" onChange={event => setEvidence(event.target.value)} /></Field>
      <Field title="关联运行编号（可选）"><input aria-label="关联运行编号" value={runId} placeholder="发现该缺陷的正式运行 ID" onChange={event => setRunId(event.target.value)} /></Field>
      <div className="twb-form-grid"><IdListField title="关联功能用例编号（可选）" values={caseIds} onChange={setCaseIds} /><IdListField title="关联需求编号（可选）" values={requirementIds} onChange={setRequirementIds} /></div>
    </div>
    {confirmPrompt}
    <div className="twb-project-actions"><button onClick={close}>取消</button><button className="twb-primary" disabled={busy} onClick={submit}>{busy ? '正在保存…' : '保存缺陷'}</button></div>
  </div></div>
}
