import React, { useId, useEffect, useMemo, useState } from 'react'
import { Bot, Code, FileInput, FilePlus2, FilterX, FolderPlus, Link2, ListChecks, ListPlus, PanelLeftClose, PanelLeftOpen, ShieldCheck } from 'lucide-react'
import type { ReleasePlanView, RequirementChange, RequirementRow, ReviewStatus } from '../../shared/api.js'
import { continueRequirementTask } from '../requirementTasks.js'
import { filterRequirements, linkedFeedback } from '../projections.js'
import { releaseStatusLabel } from '../release-model.js'
import { releaseOwners } from '../release-association.js'
import { RequirementForm, type RequirementFormInitial, requirementActivationDocGate } from './RequirementForm.js'
import { RequirementVersionDialog } from './RequirementVersionDialog.js'
import { productDocsView } from '../store.js'

import { ProductReview } from './ProductReview.js'
import { ContinueWorkButton } from './ContinueWorkButton.js'
import { value } from '../api.js'
import { governanceModules } from './ModuleSelect.js'
import { ModuleTree } from './ModuleTree.js'
import { ModuleManageDialog } from './ModuleManageDialog.js'
import { BatchRequirementDialog } from './BatchRequirementDialog.js'
import { RequirementIntakeDialog } from './RequirementIntakeDialog.js'
import { Badge, Priority, SEVERITY_LABELS, distinct, Empty, Filters, Loading, Pagination, Source, useAnchorReveal, type ModuleProps } from '../ui.js'

export function Requirements(props: ModuleProps) {
  const detailGroup = useId()
  const { store, state, onAgent, navigate } = props
  useEffect(() => { void store.loadAssets(); void store.loadAutomation(); void store.loadReleases() }, [store, state.filters.projectId])
  const filter = store.viewFilter('requirements'); const items = state.assets?.requirements || []
  // 模块导航包含已声明但尚无需求的模块。
  const declared = state.assets?.modules || []
  // 只出现在用例 module 字段里、台账未声明且无任何需求/功能用例/实现用例的模块不是治理模块，不进导航与筛选（见 governanceModules）。
  const treeModules = useMemo(() => governanceModules(declared), [declared])
  const modules = useMemo(() => treeModules.length ? treeModules.map(row => row.id) : distinct([...items.map(item => item.module), ...(state.assets?.functionalCases.map(item => item.module) || []), ...(state.project?.cases.map(item => item.module) || [])]), [treeModules, items, state.assets?.functionalCases, state.project?.cases])
  // 模块树显示模块内的全部需求数量。
  const moduleCounts = useMemo(() => items.reduce<Record<string, number>>((counts, item) => { if (item.module) counts[item.module] = (counts[item.module] || 0) + 1; return counts }, {}), [items])
  // 依赖整个 filter 对象：setViewFilter 每次都换新对象，新增筛选维度（如 lifecycle）不必再改这里，也不会漏依赖。
  const filtered = useMemo(() => filterRequirements(items, filter), [items, filter])
  const { owners: releaseByRequirement, conflicts: releaseConflicts } = useMemo(() => releaseOwners(state.releases), [state.releases])
  const releasesReady = Boolean(state.releases)
  // 生命周期（草稿 / 基线）与覆盖率是两件事，本页各自一个筛选器；生命周期放进 ViewFilter，阶段卡能直接把用户带到待评审的草稿。
  const [offset, setOffset] = useState(0)
  useEffect(() => { setOffset(0) }, [filter.query, filter.module, filter.status, filter.priority, filter.lifecycle, state.filters.projectId])
  const rows = filtered.slice(offset, offset + 30)
  // 需求任务沿用当前模块范围与既有需求 ID。
  const [form, setForm] = useState<RequirementFormInitial>()
  const [moduleDialog, setModuleDialog] = useState(false)
  const [batchDialog, setBatchDialog] = useState(false)
  const [intakeOpen, setIntakeOpen] = useState(false)
  const [versionRequirement, setVersionRequirement] = useState<RequirementRow>()
  const [traceInitiallyOpen,setTraceInitiallyOpen]=useState(false)
  const [treeCollapsed, setTreeCollapsed] = useState(false)
  const anchor = useAnchorReveal<HTMLDivElement>(filter.query, !!state.assets)
  const activationDocGate = versionRequirement ? requirementActivationDocGate(versionRequirement.module || '', productDocsView(state)) : undefined
  const writeRequirement = () => setForm({ mode: 'create', moduleId: filter.module || '' })
  const total = items.length
  const filterDialog = React.useRef<HTMLDialogElement>(null)
  const filters = <Filters filter={filter} onChange={patch => store.setViewFilter('requirements', patch)} modules={modules} priorities={distinct(items.map(item => item.risk)).map(value => ({ value, label: SEVERITY_LABELS[value.trim().toLowerCase()] || value }))} statuses={[{ value: 'gap', label: '存在覆盖缺口' }, { value: 'covered', label: '需求与验收标准已关联' }]} statusLabel="覆盖情况" extra={<select aria-label="按生命周期筛选" value={filter.lifecycle || ''} onChange={event => store.setViewFilter('requirements', { lifecycle: event.target.value })}><option value="">全部生命周期</option><option value="draft">草稿（待评审启用）</option><option value="active">基线（已启用）</option><option value="other">其他状态</option></select>} />
  return <div className={`twb-module-tree twb-requirements twb-split${treeModules.length ? ' has-tree' : ''}${treeCollapsed ? ' twb-module-tree-collapsed' : ''}`}><div className="twb-tree-panel"><div className="twb-tree-title"><span>业务模块</span><button className="twb-tree-collapse" aria-label={treeCollapsed ? '展开模块导航' : '折叠模块导航'} onClick={() => setTreeCollapsed(value => !value)}>{treeCollapsed ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}</button></div>{!treeCollapsed && <><button className={`twb-tree-all${!filter.module ? ' active' : ''}`} onClick={() => store.setViewFilter('requirements', { module: '' })}>全部模块<span>{total} 条需求</span></button><ModuleTree modules={treeModules} counts={moduleCounts} selected={filter.module} onSelect={module => store.setViewFilter('requirements', { module: filter.module === module ? '' : module })} /></>}</div><section className="twb-card">
    <div className="twb-section-head"><div><h2><ListChecks size={18} />需求</h2><p className="twb-muted">{items.length} 条需求 · {treeModules.length} 个模块 · 待评审草稿 {items.filter(item => item.status === 'draft').length} 条</p></div><div className="twb-inline-actions"><button className="twb-primary" onClick={writeRequirement}><FilePlus2 size={15} />写需求</button><button onClick={() => setIntakeOpen(true)}><FileInput size={15} />导入需求文档</button><details className="twb-more"><summary aria-label="更多需求操作">更多</summary><div className="twb-more-menu"><button onClick={() => setModuleDialog(true)}><FolderPlus size={15} />模块管理</button><button onClick={() => setBatchDialog(true)}><ListPlus size={15} />批量写需求</button><button onClick={() => onAgent({ objective: '按功能模块补齐当前项目需求、功能用例与自动化用例的追踪关系', expected: ['检查需求与验收标准编号，保留原始来源', '补齐功能用例的前置、步骤、期望与需求关联', '明确自动化关联、实现缺口和待人工评审项'] })}><Bot size={15} />补齐项目追踪</button></div></details></div></div>
    <div className="twb-req-filters">
      <div className="twb-req-inline">{filters}</div>
      <button type="button" className="twb-req-filter-trigger" aria-haspopup="dialog" onClick={() => filterDialog.current?.showModal()}>
        筛选 · {[filter.query, filter.module, filter.priority, filter.status, filter.lifecycle].filter(Boolean).length}
      </button>
      <dialog ref={filterDialog} aria-label="筛选需求" className="twb-agent-dialog twb-filter-dialog">
        <h2>筛选需求</h2>
        {filters}
        <div className="twb-inline-actions">
          <button type="button" onClick={() => store.setViewFilter('requirements', { query: '', module: '', status: '', priority: '', lifecycle: '' })}>清空</button>
          <button type="button" className="twb-primary" onClick={() => filterDialog.current?.close()}>查看 {filtered.length} 条需求</button>
        </div>
      </dialog>
    </div>
    {!state.assets && state.loading.includes('assets') ? <Loading /> : !rows.length ? <Empty title={items.length ? '当前筛选没有匹配需求' : '项目尚无需求'} action={items.length ? <button onClick={() => store.setViewFilter('requirements', { query: '', module: '', status: '', priority: '', lifecycle: '' })}><FilterX size={15} />清空筛选条件</button> : undefined}><p>{items.length ? '清空筛选条件查看全部需求。' : '直接写第一条需求，或从已有文档导入。'}</p></Empty> : <div className="twb-object-list" ref={anchor}>{rows.map(item => <Requirement key={`${state.filters.projectId}:${item.id}`} requirement={item} detailGroup={detailGroup} {...props} release={releaseByRequirement.get(item.id)} releaseConflict={releaseConflicts.has(item.id)} releasesReady={releasesReady} onEdit={setForm} onVersions={item=>{setTraceInitiallyOpen(false);setVersionRequirement(item)}} onTrace={item=>{setTraceInitiallyOpen(true);setVersionRequirement(item)}} />)}</div>}
    <RequirementHistory changes={state.assets?.changes || []} />
    <Pagination offset={offset} count={rows.length} total={filtered.length} limit={30} onChange={setOffset} />
  </section>
    {form && <RequirementForm state={state} store={store} onAgent={onAgent} initial={form} onClose={() => setForm(undefined)} />}
    {moduleDialog && <ModuleManageDialog modules={treeModules} requirements={items} onAgent={onAgent} onClose={() => setModuleDialog(false)} />}
    {batchDialog && <BatchRequirementDialog modules={treeModules} requirements={items} onAgent={onAgent} onClose={() => setBatchDialog(false)} />}
    {intakeOpen && <RequirementIntakeDialog onAgent={onAgent} onClose={() => setIntakeOpen(false)} />}
    {versionRequirement && <RequirementVersionDialog store={store} projectId={state.filters.projectId} requirement={versionRequirement} docGate={activationDocGate} traceInitiallyOpen={traceInitiallyOpen} onOpenTicket={ticketId=>{store.openAgentCenter(state.filters.projectId,ticketId);setVersionRequirement(undefined);navigate('agent-center')}} onOpenDocs={() => { setVersionRequirement(undefined); navigate('docs') }} onClose={() => setVersionRequirement(undefined)} onRefine={() => { const target = versionRequirement; setVersionRequirement(undefined); setForm({ mode: 'refine', moduleId: target.module || '', moduleIsNew: false, intent: target.title || target.id, risk: target.risk, source: target.source, requirementIds: [target.id] }) }} />}
  </div>
}

function Requirement({ detailGroup, requirement: item, store, state, onAgent, navigate, release, releaseConflict, releasesReady, onEdit, onVersions, onTrace }: ModuleProps & { detailGroup?: string; requirement: RequirementRow; release?: ReleasePlanView; releaseConflict?: boolean; releasesReady: boolean; onEdit: (initial: RequirementFormInitial) => void; onVersions: (requirement: RequirementRow) => void; onTrace: (requirement: RequirementRow) => void }) {
  const [open, setOpen] = useState(false)
  const [reviewStatus, setReviewStatus] = useState<ReviewStatus>()
  const [moreOpen, setMoreOpen] = useState(false)
  const projectId = state.filters.projectId
  const startReviewed = async (action: () => void) => {
    setReviewStatus(undefined)
    try {
      const status = await value(store.api.reviewStatus({ projectId, requirementId: item.id }))
      if (store.getSnapshot().filters.projectId !== projectId) return
      setReviewStatus(status)
      if (status.confirmed) action()
      else store.notify('需求或产品文档已变化，请重新审阅确认。', 'warning')
    } catch (error) { store.fail(error) }
  }
  const linkedIds = [...new Set([...item.caseIds, ...item.acceptanceCriteria.flatMap(ac => ac.caseIds)])]
  const functional = (state.assets?.functionalCases || []).filter(test => (test.requirementIds || []).includes(item.id) || linkedIds.includes(test.caseId))
  const apiCases = state.automation?.apiCases || []; const scenarios = state.automation?.scenarios || []
  const autoCases = state.project?.cases || []
  const automationFor = (functionalId: string, explicitIds: string[]) => [...new Set([...explicitIds, ...apiCases.filter(test => test.functionalCaseIds.includes(functionalId)).map(test => test.caseId), ...scenarios.filter(test => test.functionalCaseIds.includes(functionalId)).map(test => test.caseId)])]
  const directIds = [...new Set([...linkedIds.filter(id => !functional.some(test => test.caseId === id)), ...functional.flatMap(test => automationFor(test.caseId, test.automationCaseIds || [])), ...apiCases.filter(test => test.requirementIds.includes(item.id)).map(test => test.caseId), ...scenarios.filter(test => test.requirementIds.includes(item.id)).map(test => test.caseId)])]
  // Prefer the newer API/scenario assets when stable IDs collide with a legacy pytest case.
  const allAutomation = [...apiCases.map(test => ({ ...test, implemented: true, kind: '单接口用例' })), ...scenarios.map(test => ({ ...test, implemented: true, kind: '业务场景' })), ...autoCases.map(test => ({ ...test, kind: 'Python' }))]
  const renderAutomation = (caseIds: string[]) => !caseIds.length ? <p className="twb-tone-amber">未映射自动化用例</p> : caseIds.map(id => { const test = allAutomation.find(candidate => candidate.caseId === id); return <p key={id}>{test ? <><strong>{test.title}</strong> <code>{id}</code> <small>{test.kind} · <Badge tone={test.implemented ? 'blue' : 'amber'}>{test.implemented ? '已有实现，执行待核验' : '待实现'}</Badge></small></> : <span className="twb-tone-amber">已关联，尚未关联自动化用例 <code>{id}</code></span>}</p> })
  // 行内只留三个入口，其余三项收进「更多」；禁用原因按「未启用 → 文档未确认 → 项目未加载 → 不需要开发」取第一条，菜单顶部只说一次。
  const moreReason = item.status !== 'active' ? '需求未激活：目标版本完成人工审批且通过启用预检后才能开发或设计功能用例。' : !reviewStatus?.confirmed ? '请先审阅并确认当前需求的产品文档。' : !state.project ? '项目配置尚未加载。' : ''
  return <details name={detailGroup} className="twb-object" data-anchor-id={item.id} tabIndex={-1} onToggle={event => { if (event.target === event.currentTarget) { setOpen(event.currentTarget.open); if (!event.currentTarget.open) setReviewStatus(undefined) } }}><summary><div className="twb-object-heading"><strong>{item.title || item.id}</strong><small>{item.module || '未分组'}{item.updatedAt ? ` · 更新于 ${item.updatedAt}` : ''}</small></div><div className="twb-flags">{releaseConflict ? <Badge tone="red">版本冲突</Badge> : release ? <Badge tone="blue">版本 · {release.name}</Badge> : <span className="twb-muted">{releasesReady ? '未关联版本' : '版本待确认'}</span>}<Badge tone={item.status === 'active' ? 'blue' : item.status === 'draft' ? 'amber' : 'gray'}>{LIFECYCLE_LABELS[item.status] || item.status || '草稿'}</Badge><Priority value={item.risk} fallback="未标风险" /><span className={`twb-badge ${functional.length ? 'twb-tone-blue' : 'twb-tone-amber'}`}>{functional.length ? '已关联' : '待补齐'}</span><span className="twb-muted">功能用例 {functional.length} 条</span></div></summary>
    <div className="twb-object-body"><p className="twb-preserve">{item.description || '未填写需求描述。'}</p><details className="twb-identity">
        <summary>需求信息</summary>
        <code>{item.id}</code>
        <p className="twb-muted">版本：{releaseConflict ? '版本冲突，需要人工清理' : release ? `${release.name}（${release.releaseId}，${releaseStatusLabel(release.status)}）` : releasesReady ? '未关联版本' : '版本待确认'}</p>
      </details><Source value={item.source} />
      <div className="twb-inline-actions"><button type="button" onClick={() => { store.setViewFilter('ui-design-assets', { query: item.id, status: 'requirement' }); navigate('ui-design-assets') }}>查看关联设计</button></div>
      {linkedFeedback(state.assets?.feedback||[],item.id).length>0&&<><h3>来源反馈</h3><div className="twb-inline-actions">{linkedFeedback(state.assets?.feedback||[],item.id).map(row=><button type="button" key={row.id} onClick={()=>{store.setViewFilter('feedback',{query:row.id,module:'',status:'',priority:''});navigate('feedback')}}>{row.externalKey||row.id} · {row.title}</button>)}</div></>}
      <div className="twb-inline-actions"><button type="button" aria-label={`查看交付追溯 ${item.id}`} onClick={()=>onTrace(item)}><Link2 size={15} />查看交付追溯</button></div>
      <h3>验收标准</h3>{item.acceptanceCriteria.length ? <div className="twb-ac-list">{item.acceptanceCriteria.map(ac => <div key={ac.id}><span>{ac.text || '未填写验收内容'}</span><code>{ac.id}</code><small className={ac.caseIds.length ? 'twb-tone-blue' : 'twb-tone-amber'}>{(ac.caseIds.join('、')+(ac.functionalCaseIds?.length?' 草稿：'+ac.functionalCaseIds.join('、'):'')).trim()||'尚无关联用例'}</small></div>)}</div> : <p className="twb-muted">该需求尚未填写验收标准。</p>}
      <h3><Link2 size={15} />功能用例 · 自动化用例</h3>{functional.length ? <div className="twb-trace-list">{functional.map(test => <div className="twb-trace-row" key={test.caseId}><div><strong>{test.title}</strong><code>{test.caseId}</code><p className="twb-preserve">{test.steps || '未填写测试步骤'}</p><small>期望：{test.expected || '未填写验证期望'}</small><span className={`twb-badge ${test.reviewed ? 'twb-tone-blue' : 'twb-tone-amber'}`}>{test.reviewed ? '已评审' : '待评审'}</span></div><div>{renderAutomation(automationFor(test.caseId, test.automationCaseIds || []))}</div></div>)}</div> : <p className="twb-tone-amber">未映射功能用例</p>}
      {!!directIds.length && <><h3>关联的自动化用例</h3>{renderAutomation(directIds)}</>}
      {open && item.status === 'active' && <ProductReview key={`${projectId}:${item.id}`} store={store} projectId={projectId} requirementId={item.id} onStatus={setReviewStatus} />}
      <div className="twb-object-actions"><ContinueWorkButton api={store.api} workspaceRoot={state.workspace?.workspaceRoot} projectId={projectId} sourceType="requirement" sourceId={item.id} sourceRevision={item.revision === undefined ? undefined : String(item.revision)} title={`继续处理需求：${item.title || item.id}`} goal={`基于需求 ${item.id} 推进工作，目标：${item.title || item.id}`} description={item.description || ''} navigate={navigate} onCreated={workId => store.setViewFilter('work-center', { query: workId })} notify={message => store.notify(message)} /><button className={item.status === 'active' ? undefined : 'twb-primary'} aria-label={`${item.status === 'active' ? '重新评审' : '评审并启用'} ${item.id}`} onClick={() => onVersions(item)}><ShieldCheck size={15} />{item.status === 'active' ? '重新评审' : '评审并启用'}</button><details className="twb-more" open={moreOpen} onToggle={event => { if (event.target === event.currentTarget) setMoreOpen(event.currentTarget.open) }}><summary aria-label={`更多操作 ${item.id}`} aria-expanded={moreOpen}>更多</summary><div className="twb-more-menu">{moreReason && <p className="twb-more-reason" role="status">{moreReason}</p>}<button aria-label={`Agent 评审需求 ${item.id}`} onClick={() => onAgent({ preset: 'requirement-engineer', objective: `评审需求 ${item.id} 的正文、验收标准及边界，报告问题和修改建议，不自行启用`, requirementIds: [item.id], sources: [item.source], expected: ['输出需求评审结论，等待人工确认'] })}><ListChecks size={15} />Agent 评审需求</button><button aria-label={`需求开发 ${item.id}`} disabled={item.status !== 'active' || !reviewStatus?.confirmed || !state.project} title={item.status !== 'active' ? '需求未激活：目标版本完成人工审批且通过启用预检后才能开发' : !reviewStatus?.confirmed ? '请先审阅并确认当前需求的产品文档' : !state.project ? '项目配置尚未加载' : undefined} onClick={() => { void startReviewed(() => onAgent({ preset: 'development-engineer', objective: `为需求 ${item.id} 制定开发计划并在确认后开发`, moduleId: item.module, requirementIds: [item.id], sources: item.source ? [item.source] : [], expected: ['分析需求和代码，制定包含技术方案、开发步骤、风险和单元测试的计划', '计划确认后归档，等待明确开工指令，再实施和验证'] })) }}><Code size={15} />需求开发</button><button aria-label={`设计功能用例 ${item.id}`} disabled={item.status !== 'active' || !reviewStatus?.confirmed} title={item.status !== 'active' ? '需求未激活：目标版本完成人工审批且通过启用预检后才能设计功能用例' : !reviewStatus?.confirmed ? '请先审阅并确认当前需求的产品文档' : undefined} onClick={() => { void startReviewed(() => onAgent({ objective: `设计需求 ${item.id} 的功能用例`, requirementIds: [item.id], caseIds: [...new Set([...linkedIds, ...functional.map(test => test.caseId)])], sources: [item.source], expected: ['逐条审查验收标准，补齐正向、边界、异常和恢复场景；不要代替工程师确认评审状态', '将前置、操作步骤、验证期望写入功能用例并关联准确需求和验收标准编号', '本次只设计可供人工阅读和评审的功能用例，不创建自动化用例，不启动正式测试'] })) }}><Bot size={15} />设计功能用例</button><button aria-label={`${item.status === 'active' ? '发起变更' : '完善此需求'} ${item.id}`}  onClick={() => onEdit({ mode: item.status === 'active' ? 'review' : 'refine', moduleId: item.module || '', moduleIsNew: false, intent: item.status === 'active' ? `为 ${item.id} 准备评审材料，列出变更建议与影响范围` : (item.title || item.id), risk: item.risk, source: item.source, requirementIds: [item.id] })}><FilePlus2 size={15} />{item.status === 'active' ? '发起变更' : '完善此需求'}</button><button aria-label={`版本记录 ${item.id}`} onClick={() => onVersions(item)}><ShieldCheck size={15} />版本记录</button><button aria-label={`交给主控推进 ${item.id}`} title="打开主控先分析该需求的下一步，你确认后才建单并下发" onClick={() => onAgent(continueRequirementTask(item))}><Bot size={15} />交给主控推进</button></div></details></div>
    </div>
  </details>
}
/** 最近的需求变更记录。 */
function RequirementHistory({ changes }: { changes: readonly RequirementChange[] }) {
  if (!changes.length) return null
  const ordered = [...changes].sort((left, right) => right.date.localeCompare(left.date))
  return <details className="twb-req-history"><summary>最近变更（{ordered.length}）</summary><div className="twb-req-history-list">{ordered.slice(0, 30).map((row, index) => <div className="twb-req-history-row" key={`${row.requirementId}:${row.date}:${index}`}><span>{row.date}</span><code>{row.requirementId}</code><span>{ACTION_LABELS[row.action] || row.action || '暂无动作'}</span><span>{row.summary || '暂无摘要'}{row.actor ? ` · ${row.actor}` : ''}</span></div>)}</div></details>
}
const ACTION_LABELS: Record<string, string> = { created: '新建', updated: '修改', reviewed: '评审', activated: '启用', returned: '退回草稿' }
/** 需求状态展示名：draft / active 是页面可操作的两态，其余状态原样展示。 */
const LIFECYCLE_LABELS: Record<string, string> = { draft: '草稿', active: '基线', pending: '待定', blocked: '阻塞', deferred: '暂缓' }
