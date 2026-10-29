import React, { useEffect, useMemo, useState } from 'react'
import { Bot, FilePlus2, FolderPlus, Link2, ListChecks, ListPlus, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import type { RequirementChange, RequirementRow } from '../../shared/api.js'
import { filterRequirements, requirementCoverage } from '../projections.js'
import { RequirementForm, type RequirementFormInitial } from './RequirementForm.js'
import { proposalTask } from '../proposalTasks.js'
import { ModuleTree } from './ModuleTree.js'
import { ModuleManageDialog } from './ModuleManageDialog.js'
import { BatchRequirementDialog } from './BatchRequirementDialog.js'
import { Badge, Priority, distinct, Empty, Filters, Loading, Pagination, Source, type ModuleProps } from '../ui.js'

export function Requirements(props: ModuleProps) {
  const { store, state, onAgent } = props
  useEffect(() => { void store.loadAssets(); void store.loadAutomation() }, [store, state.filters.projectId])
  const filter = store.viewFilter('requirements'); const items = state.assets?.requirements || []
  // 模块导航以已声明模块为准：后端 AssetView.modules 已包含零需求模块，
  // 只用需求/用例的 module 会让新声明但还没写需求的模块在页面上无处可点。
  const declared = state.assets?.modules || []
  const modules = declared.length ? declared.map(row => row.id) : distinct([...items.map(item => item.module), ...(state.assets?.functionalCases.map(item => item.module) || []), ...(state.project?.cases.map(item => item.module) || [])])
  // 模块树计数按模块内全部需求（含 draft）；覆盖率分母仍由审计按 active 计算。
  const moduleCounts = useMemo(() => items.reduce<Record<string, number>>((counts, item) => { if (item.module) counts[item.module] = (counts[item.module] || 0) + 1; return counts }, {}), [items])
  const filtered = useMemo(() => filterRequirements(items, filter), [items, filter.query, filter.module, filter.status, filter.priority])
  const [offset, setOffset] = useState(0)
  useEffect(() => { setOffset(0) }, [filter.query, filter.module, filter.status, filter.priority, state.filters.projectId])
  const rows = filtered.slice(offset, offset + 30)
  // Requirement handoff: the page owns module scope and the existing ID list so the
  // requirement Agent cannot collide with registered IDs or edit an active baseline.
  const [form, setForm] = useState<RequirementFormInitial>()
  const [moduleDialog, setModuleDialog] = useState(false)
  const [batchDialog, setBatchDialog] = useState(false)
  const [treeCollapsed, setTreeCollapsed] = useState(false)
  const writeRequirement = () => setForm({ mode: 'create', moduleId: filter.module || '' })
  const total = items.length
  return <div className={`twb-module-tree${treeCollapsed ? ' twb-module-tree-collapsed' : ''}`}><div className="twb-tree-panel"><div className="twb-tree-title"><span>业务模块</span><button className="twb-tree-collapse" aria-label={treeCollapsed ? '展开模块导航' : '折叠模块导航'} onClick={() => setTreeCollapsed(value => !value)}>{treeCollapsed ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}</button></div>{!treeCollapsed && <><button className={`twb-tree-all${!filter.module ? ' active' : ''}`} onClick={() => store.setViewFilter('requirements', { module: '' })}>全部模块<span>{total}</span></button><ModuleTree modules={declared} counts={moduleCounts} selected={filter.module} onSelect={module => store.setViewFilter('requirements', { module: filter.module === module ? '' : module })} /></>}</div><section className="twb-card">
    <div className="twb-section-head"><div><h2><ListChecks size={18} />项目管理 · 需求</h2><p className="twb-muted">需求 → 功能用例 → 自动化用例 · {items.length} 条需求</p></div><div className="twb-inline-actions"><button onClick={() => setModuleDialog(true)}><FolderPlus size={15} />模块管理</button><button onClick={() => setBatchDialog(true)}><ListPlus size={15} />批量写需求</button><button onClick={writeRequirement}><FilePlus2 size={15} />写需求</button><button onClick={() => onAgent({ objective: '按功能模块补齐当前项目需求、功能用例与自动化用例的追踪关系', expected: ['检查需求与 AC 稳定 ID，保留原始来源', '补齐功能用例的前置、步骤、期望与需求关联', '明确自动化关联、实现缺口和待人工评审项'] })}><Bot size={15} />补齐项目追踪</button></div></div>
    <Filters filter={filter} onChange={patch => store.setViewFilter('requirements', patch)} modules={modules} priorities={distinct(items.map(item => item.risk))} statuses={[{ value: 'gap', label: '存在覆盖缺口' }, { value: 'covered', label: '需求与 AC 已关联' }]} />
    {!state.assets && state.loading.includes('assets') ? <Loading /> : !rows.length ? <Empty title={items.length ? '当前筛选没有匹配需求' : '项目尚无可识别需求资产'} action={<button onClick={writeRequirement}><FilePlus2 size={15} />写需求</button>}><p>从外部工作区读取功能需求和用例关联；也可以直接写第一条需求。</p></Empty> : <div className="twb-object-list">{rows.map(item => <Requirement key={item.id} requirement={item} {...props} onEdit={setForm} />)}</div>}
    <RequirementHistory changes={state.assets?.changes || []} />
    <Pagination offset={offset} count={rows.length} total={filtered.length} limit={30} onChange={setOffset} />
  </section>
    {form && <RequirementForm state={state} onAgent={onAgent} initial={form} onClose={() => setForm(undefined)} />}
    {moduleDialog && <ModuleManageDialog modules={declared} requirements={items} onAgent={onAgent} onClose={() => setModuleDialog(false)} />}
    {batchDialog && <BatchRequirementDialog modules={declared} requirements={items} onAgent={onAgent} onClose={() => setBatchDialog(false)} />}
  </div>
}

function Requirement({ requirement: item, store, state, navigate, onAgent, onEdit }: ModuleProps & { requirement: RequirementRow; onEdit: (initial: RequirementFormInitial) => void }) {
  const coverage = requirementCoverage(item)
  const linkedIds = [...new Set([...item.caseIds, ...item.acceptanceCriteria.flatMap(ac => ac.caseIds)])]
  const functional = (state.assets?.functionalCases || []).filter(test => (test.requirementIds || []).includes(item.id) || linkedIds.includes(test.caseId))
  const apiCases = state.automation?.apiCases || []; const scenarios = state.automation?.scenarios || []
  const autoCases = state.project?.cases || []
  const automationFor = (functionalId: string, explicitIds: string[]) => [...new Set([...explicitIds, ...apiCases.filter(test => test.functionalCaseIds.includes(functionalId)).map(test => test.caseId), ...scenarios.filter(test => test.functionalCaseIds.includes(functionalId)).map(test => test.caseId)])]
  const directIds = [...new Set([...linkedIds.filter(id => !functional.some(test => test.caseId === id)), ...functional.flatMap(test => automationFor(test.caseId, test.automationCaseIds || [])), ...apiCases.filter(test => test.requirementIds.includes(item.id)).map(test => test.caseId), ...scenarios.filter(test => test.requirementIds.includes(item.id)).map(test => test.caseId)])]
  // Prefer the newer API/scenario assets when stable IDs collide with a legacy pytest case.
  const allAutomation = [...apiCases.map(test => ({ ...test, implemented: true, kind: '接口 CASE' })), ...scenarios.map(test => ({ ...test, implemented: true, kind: '业务场景' })), ...autoCases.map(test => ({ ...test, kind: 'Python' }))]
  const renderAutomation = (caseIds: string[]) => !caseIds.length ? <p className="twb-tone-amber">未映射自动化用例</p> : caseIds.map(id => { const test = allAutomation.find(candidate => candidate.caseId === id); return <p key={id}><code>{id}</code> {test ? <>{test.title} <small>{test.kind} · <Badge tone={test.implemented ? 'blue' : 'amber'}>{test.implemented ? '已有实现，执行待核验' : '待实现'}</Badge></small></> : <span className="twb-tone-amber">已关联 ID，自动化资产缺失</span>}</p> })
  return <details className="twb-object"><summary><div className="twb-object-heading"><code>{item.id}</code><strong>{item.title || item.id}</strong><small>{item.module || '未分组'}{item.updatedAt ? ` · 更新于 ${item.updatedAt}` : ''}</small></div><div className="twb-flags"><Priority value={item.risk} fallback="未标风险" /><span className={`twb-badge ${coverage.complete ? 'twb-tone-blue' : 'twb-tone-amber'}`}>{coverage.complete ? '已关联' : '待补齐'}</span><span className="twb-muted">AC {coverage.coveredCriteria}/{coverage.criteria}</span></div></summary>
    <div className="twb-object-body"><p className="twb-preserve">{item.description || '未登记需求描述。'}</p><Source value={item.source} />
      <h3>验收标准</h3>{item.acceptanceCriteria.length ? <div className="twb-ac-list">{item.acceptanceCriteria.map(ac => <div key={ac.id}><code>{ac.id}</code><span>{ac.text || '未登记验收内容'}</span><small className={ac.caseIds.length ? 'twb-tone-blue' : 'twb-tone-amber'}>{ac.caseIds.length ? ac.caseIds.join('、') : '尚无关联用例'}</small></div>)}</div> : <p className="twb-muted">该需求尚未登记验收标准。</p>}
      <h3><Link2 size={15} />功能用例 · 自动化用例</h3>{functional.length ? <div className="twb-trace-list">{functional.map(test => <div className="twb-trace-row" key={test.caseId}><div><code>{test.caseId}</code><strong>{test.title}</strong><p className="twb-preserve">{test.steps || '未登记测试步骤'}</p><small>期望：{test.expected || '未登记验证期望'}</small><span className={`twb-badge ${test.reviewed ? 'twb-tone-blue' : 'twb-tone-amber'}`}>{test.reviewed ? '已评审' : '待评审'}</span></div><div>{renderAutomation(automationFor(test.caseId, test.automationCaseIds || []))}</div></div>)}</div> : <p className="twb-tone-amber">未映射功能用例</p>}
      {!!directIds.length && <><h3>需求关联的自动化 ID</h3>{renderAutomation(directIds)}</>}
      <div className="twb-object-actions"><button disabled={!directIds.length || state.loading.includes('collect')} onClick={() => { void store.selectCaseIds(directIds).then(accepted => { if (accepted) navigate('execution') }) }}>准备关联用例执行</button><button aria-label={`方案审阅 ${item.id}`} onClick={() => onAgent(proposalTask({ title: item.title || item.id, description: item.description || item.title || item.id, moduleId: item.module || undefined, linkedRequirementIds: [item.id] }))}><ListChecks size={15} />方案审阅</button><button aria-label={`${item.status === 'active' ? '发起变更' : '完善此需求'} ${item.id}`} onClick={() => onEdit({ mode: item.status === 'active' ? 'review' : 'refine', moduleId: item.module || '', moduleIsNew: false, intent: item.status === 'active' ? `为 ${item.id} 准备评审材料，列出变更建议与影响范围` : (item.title || item.id), risk: item.risk, source: item.source, requirementIds: [item.id] })}><FilePlus2 size={15} />{item.status === 'active' ? '发起变更' : '完善此需求'}</button><button className="twb-primary" onClick={() => onAgent({ objective: `完善需求 ${item.id} 的测试设计与覆盖`, requirementIds: [item.id], caseIds: [...new Set([...linkedIds, ...functional.map(test => test.caseId)])], sources: [item.source], expected: ['逐条审查 AC，补齐正向、边界、异常和恢复场景；不要代替工程师确认评审状态', '将前置、操作步骤、验证期望写入功能用例并关联准确需求/AC ID', '仅为已经由工程师评审的功能用例建立或更新自动化资产；之后交工程师审阅自动化实现，并由工程师手动启动测试'] })}><Bot size={15} />让 Agent 补齐此需求</button></div>
    </div>
  </details>
}
/** 变更流水：只展示事实（谁在什么时候做了什么），评审结论仍在模块 README。 */
function RequirementHistory({ changes }: { changes: readonly RequirementChange[] }) {
  if (!changes.length) return null
  const ordered = [...changes].sort((left, right) => right.date.localeCompare(left.date))
  return <details className="twb-req-history"><summary>最近变更（{ordered.length}）</summary><div className="twb-req-history-list">{ordered.slice(0, 30).map((row, index) => <div className="twb-req-history-row" key={`${row.requirementId}:${row.date}:${index}`}><span>{row.date}</span><code>{row.requirementId}</code><span>{ACTION_LABELS[row.action] || row.action || '未登记动作'}</span><span>{row.summary || '未登记摘要'}{row.actor ? ` · ${row.actor}` : ''}</span></div>)}</div></details>
}
const ACTION_LABELS: Record<string, string> = { created: '新建', updated: '修改', reviewed: '评审', activated: '转 active', returned: '退回 draft' }
