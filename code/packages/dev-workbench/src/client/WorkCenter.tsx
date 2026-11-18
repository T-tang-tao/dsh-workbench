import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Clock3, Plus, RefreshCw, Search, X } from 'lucide-react'
import type { PlanAggregate, Work, WorkPriority, WorkStatus, WorkTicketLink } from '../shared/api.js'
import type { LegacyPlanProjection } from '../work/legacy-plan-adapter.js'
import { errorText, value, type WorkbenchRemote } from './api.js'
import { Badge, Empty, Loading, formatTime, type Tone } from './ui.js'

const statusLabels: Record<WorkStatus, string> = {
  draft: '草稿',
  ready: '待开始',
  in_progress: '进行中',
  waiting_human: '待我处理',
  blocked: '已阻塞',
  completed: '已完成',
  canceled: '已取消',
  failed: '执行失败',
}
const priorityLabels: Record<WorkPriority, string> = {
  low: '低',
  normal: '普通',
  high: '高',
  urgent: '紧急',
}
const statusTones: Record<WorkStatus, Tone> = {
  draft: 'gray',
  ready: 'blue',
  in_progress: 'blue',
  waiting_human: 'amber',
  blocked: 'red',
  completed: 'green',
  canceled: 'gray',
  failed: 'red',
}
const priorityTones: Record<WorkPriority, Tone> = {
  low: 'gray',
  normal: 'blue',
  high: 'amber',
  urgent: 'red',
}
const statusOptions: WorkStatus[] = ['draft', 'ready', 'in_progress', 'waiting_human', 'blocked', 'completed', 'canceled', 'failed']
const priorityOptions: WorkPriority[] = ['urgent', 'high', 'normal', 'low']
const planStatusLabels: Record<PlanAggregate['plan']['status'], string> = {
  draft: '草稿', proposed: '待审核', accepted: '已接受', active: '进行中',
  completed: '已完成', superseded: '已被新版本替代', rejected: '已拒绝',
}
const stepStatusLabels: Record<PlanAggregate['steps'][number]['status'], string> = {
  pending: '待处理', ready: '可开始', assigned: '已分配', running: '执行中',
  waiting_human: '待人工处理', reviewing: '审核中', succeeded: '已成功',
  failed: '失败', blocked: '已阻塞', canceled: '已取消', skipped: '已跳过',
}
const transitionTargets: Record<WorkStatus, readonly WorkStatus[]> = {
  draft: ['ready', 'canceled'],
  ready: ['in_progress', 'canceled'],
  in_progress: ['waiting_human', 'blocked', 'canceled', 'failed'],
  waiting_human: ['in_progress', 'blocked', 'canceled'],
  blocked: ['in_progress', 'canceled'],
  completed: [],
  canceled: [],
  failed: ['ready'],
}
const transitionLabels: Record<WorkStatus, string> = {
  draft: '草稿',
  ready: '待开始',
  in_progress: '进行中',
  waiting_human: '待我处理',
  blocked: '已阻塞',
  completed: '已完成',
  canceled: '已取消',
  failed: '执行失败',
}
const transitionActionLabels: Partial<Record<WorkStatus, string>> = {
  ready: '确认目标并准备',
  in_progress: '开始 / 恢复推进',
  waiting_human: '转为待我处理',
  blocked: '标记阻塞',
  canceled: '取消 Work',
  failed: '标记不可恢复失败',
}

function idempotencyKey(): string {
  const random = globalThis.crypto?.randomUUID?.()
  return `work-center:${random || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`
}
function searchableText(work: Work): string {
  return [work.title, work.goal, work.description, work.workId, work.owner || '', ...work.labels, ...work.projectLinks.map(link => link.projectId)].join(' ').toLocaleLowerCase()
}
function WorkStatusBadge({ status }: { status: WorkStatus }) {
  return <Badge tone={statusTones[status]}>{statusLabels[status]}</Badge>
}
function WorkPriorityBadge({ priority }: { priority: WorkPriority }) {
  return <Badge tone={priorityTones[priority]}>{priorityLabels[priority]}优先级</Badge>
}

export function WorkCenter({ api }: { api: WorkbenchRemote }) {
  const [works, setWorks] = useState<Work[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [listError, setListError] = useState('')
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<WorkStatus | ''>('')
  const [priorityFilter, setPriorityFilter] = useState<WorkPriority | ''>('')
  const [selectedId, setSelectedId] = useState('')
  const [detail, setDetail] = useState<Work | null>()
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState('')
  const [detailReload, setDetailReload] = useState(0)
  const [createOpen, setCreateOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState('')
  const [createTitle, setCreateTitle] = useState('')
  const [createGoal, setCreateGoal] = useState('')
  const [createDescription, setCreateDescription] = useState('')
  const [createPriority, setCreatePriority] = useState<WorkPriority>('normal')
  const [notice, setNotice] = useState('')
  const listRequest = useRef(0)
  const detailRequest = useRef(0)
  const loadedRef = useRef(false)

  const loadWorks = useCallback(async (silent = false) => {
    const request = ++listRequest.current
    if (silent && loadedRef.current) setRefreshing(true)
    else setLoading(true)
    setListError('')
    try {
      const result = await value(api.listWorks({ limit: 100 }))
      if (request !== listRequest.current) return
      setWorks(result)
      loadedRef.current = true
      setLoaded(true)
    } catch (error) {
      if (request === listRequest.current) setListError(errorText(error))
    } finally {
      if (request === listRequest.current) {
        setLoading(false)
        setRefreshing(false)
      }
    }
  }, [api])

  useEffect(() => {
    void loadWorks()
    return () => { listRequest.current++ }
  }, [loadWorks])

  useEffect(() => {
    if (!selectedId) {
      setDetail(undefined)
      setDetailError('')
      setDetailLoading(false)
      return
    }
    const request = ++detailRequest.current
    setDetail(undefined)
    setDetailError('')
    setDetailLoading(true)
    void value(api.getWork(selectedId)).then(result => {
      if (request === detailRequest.current) setDetail(result)
    }).catch(error => {
      if (request === detailRequest.current) setDetailError(errorText(error))
    }).finally(() => {
      if (request === detailRequest.current) setDetailLoading(false)
    })
    return () => { if (request === detailRequest.current) detailRequest.current++ }
  }, [api, selectedId, detailReload])

  const visibleWorks = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return works.filter(work =>
      (!needle || searchableText(work).includes(needle)) &&
      (!statusFilter || work.status === statusFilter) &&
      (!priorityFilter || work.priority === priorityFilter),
    )
  }, [works, query, statusFilter, priorityFilter])
  const hasFilters = !!(query.trim() || statusFilter || priorityFilter)

  const resetCreate = () => {
    setCreateTitle('')
    setCreateGoal('')
    setCreateDescription('')
    setCreatePriority('normal')
    setCreateError('')
  }
  const createWork = async () => {
    if (creating || !createTitle.trim() || !createGoal.trim()) return
    setCreating(true)
    setCreateError('')
    try {
      const result = await value(api.createWork({
        idempotencyKey: idempotencyKey(),
        title: createTitle.trim(),
        goal: createGoal.trim(),
        ...(createDescription.trim() ? { description: createDescription.trim() } : {}),
        priority: createPriority,
      }))
      setCreateOpen(false)
      resetCreate()
      setNotice(result.replayed ? '已恢复此前提交的创建请求。' : 'Work 已创建。')
      setSelectedId(result.work.workId)
      void loadWorks(true)
    } catch (error) {
      setCreateError(errorText(error))
    } finally {
      setCreating(false)
    }
  }

  if (selectedId) {
    return <div className="twb-work-center">
      <div className="twb-work-detail-toolbar">
        <button onClick={() => setSelectedId('')}><ArrowLeft size={14} />返回工作列表</button>
        <button disabled={detailLoading} onClick={() => setDetailReload(value => value + 1)}><RefreshCw size={14} className={detailLoading ? 'twb-spin' : ''} />刷新详情</button>
      </div>
      {detailLoading && !detail && <section className="twb-card"><Loading label="正在读取 Work 详情…" /></section>}
      {detailError && <div className="twb-alert" role="alert"><strong>详情读取失败</strong><span>{detailError}</span><button onClick={() => setDetailReload(value => value + 1)}>重试</button></div>}
      {!detailLoading && !detailError && detail === null && <section className="twb-card"><Empty title="没有找到这个 Work"><p>它可能已被移除，或当前账号无权查看。</p></Empty></section>}
      {detail && <WorkDetail
        api={api}
        work={detail}
        onTransition={async (to, reason) => {
          const updated = await value(api.transitionWork({
            workId: detail.workId,
            expectedRevision: detail.revision,
            to,
            reason,
          }))
          setDetail(updated)
          setWorks(current => current.map(work => work.workId === updated.workId ? updated : work))
          setNotice(`Work 状态已更新为「${statusLabels[updated.status]}」。`)
        }}
      />}
    </div>
  }

  return <div className="twb-work-center">
    <div className="twb-work-center-intro">
      <div>
        <h2>全部工作</h2>
        <p>跨项目管理 Work。没有关联项目的工作也会显示在这里。</p>
      </div>
      <div className="twb-work-center-actions">
        <button disabled={refreshing || loading} onClick={() => { void loadWorks(true) }}><RefreshCw size={14} className={refreshing ? 'twb-spin' : ''} />{refreshing ? '正在刷新…' : '刷新'}</button>
        <button className="twb-primary" onClick={() => { resetCreate(); setCreateOpen(true) }}><Plus size={14} />新建 Work</button>
      </div>
    </div>

    {notice && <div className="twb-notice" role="status"><span>{notice}</span><button aria-label="关闭提示" onClick={() => setNotice('')}><X size={14} /></button></div>}
    {listError && <div className="twb-alert" role="alert"><strong>工作列表读取失败</strong><span>{listError}</span><button disabled={loading || refreshing} onClick={() => { void loadWorks(true) }}>重试</button></div>}

    <section className="twb-card twb-work-list-card">
      <div className="twb-work-list-toolbar">
        <label className="twb-work-search"><Search size={15} /><input aria-label="搜索 Work" placeholder="搜索标题、目标或编号" value={query} onChange={event => setQuery(event.target.value)} /></label>
        <label className="twb-work-filter"><span>状态</span><select aria-label="按状态筛选" value={statusFilter} onChange={event => setStatusFilter(event.target.value as WorkStatus | '')}><option value="">全部状态</option>{statusOptions.map(status => <option key={status} value={status}>{statusLabels[status]}</option>)}</select></label>
        <label className="twb-work-filter"><span>优先级</span><select aria-label="按优先级筛选" value={priorityFilter} onChange={event => setPriorityFilter(event.target.value as WorkPriority | '')}><option value="">全部优先级</option>{priorityOptions.map(priority => <option key={priority} value={priority}>{priorityLabels[priority]}</option>)}</select></label>
        {hasFilters && <button className="twb-work-clear" onClick={() => { setQuery(''); setStatusFilter(''); setPriorityFilter('') }}>清除筛选</button>}
      </div>
      {loading && !loaded ? <Loading label="正在加载工作列表…" /> : !loaded && listError
        ? <Empty title="工作列表暂不可用"><p>连接工作服务失败。可以重试读取，不会清除已有输入或筛选条件。</p><button onClick={() => { void loadWorks(true) }}>重试</button></Empty>
        : visibleWorks.length === 0
        ? <Empty title={hasFilters ? '没有匹配的工作' : '还没有 Work'}>
            <p>{hasFilters ? '试着调整关键词或筛选条件。' : '从一个清晰的目标开始。新建后，Work 会保存在独立工作域中，不依赖某个项目。'}</p>
            {!hasFilters && <button className="twb-primary" onClick={() => { resetCreate(); setCreateOpen(true) }}><Plus size={14} />创建第一个 Work</button>}
            {hasFilters && <button onClick={() => { setQuery(''); setStatusFilter(''); setPriorityFilter('') }}>清除筛选条件</button>}
          </Empty>
        : <div className="twb-work-list" role="list" aria-label="Work 列表">
            {visibleWorks.map(work => <div key={work.workId} role="listitem"><button className="twb-work-row" onClick={() => setSelectedId(work.workId)} aria-label={`打开 Work：${work.title}`}>
              <span className="twb-work-row-main">
                <span className="twb-work-row-heading"><strong>{work.title}</strong><WorkStatusBadge status={work.status} /><WorkPriorityBadge priority={work.priority} /></span>
                <span className="twb-work-row-goal">{work.goal}</span>
                <span className="twb-work-row-meta">
                  <span>{work.projectLinks.length ? `关联项目：${work.projectLinks.map(link => link.projectId).join('、')}` : '未关联项目'}</span>
                  {work.owner && <span>负责人：{work.owner}</span>}
                  <span>更新于 {formatTime(work.updatedAt)}</span>
                </span>
              </span>
              <span className="twb-work-row-end"><small>{work.workId.slice(0, 8)}</small><ArrowRight size={16} /></span>
            </button></div>)}
          </div>}
      {loaded && <div className="twb-work-list-footer">显示 {visibleWorks.length} / {works.length} 项（最多读取最近 100 项）</div>}
    </section>

    {createOpen && <div className="twb-work-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !creating) setCreateOpen(false) }}>
      <form className="twb-work-dialog" role="dialog" aria-modal="true" aria-labelledby="twb-work-create-title" onSubmit={event => { event.preventDefault(); void createWork() }} onKeyDown={event => { if (event.key === 'Escape' && !creating) setCreateOpen(false) }}>
        <header><div><h2 id="twb-work-create-title">新建 Work</h2><p>先明确要达成的目标；项目关联和执行计划可在后续增量中扩展。</p></div><button type="button" aria-label="关闭新建窗口" disabled={creating} onClick={() => setCreateOpen(false)}><X size={17} /></button></header>
        <label className="twb-work-form-field"><span>工作标题 <i>必填</i></span><input autoFocus required maxLength={200} value={createTitle} disabled={creating} placeholder="例如：完成订单服务重构" onChange={event => setCreateTitle(event.target.value)} /></label>
        <label className="twb-work-form-field"><span>目标描述 <i>必填</i></span><textarea required maxLength={5000} rows={5} value={createGoal} disabled={creating} placeholder="描述预期结果、边界和完成标准。" onChange={event => setCreateGoal(event.target.value)} /></label>
        <label className="twb-work-form-field"><span>补充说明</span><textarea maxLength={10000} rows={3} value={createDescription} disabled={creating} placeholder="可选：背景、限制或相关信息。" onChange={event => setCreateDescription(event.target.value)} /></label>
        <label className="twb-work-form-field"><span>优先级</span><select value={createPriority} disabled={creating} onChange={event => setCreatePriority(event.target.value as WorkPriority)}>{priorityOptions.map(priority => <option key={priority} value={priority}>{priorityLabels[priority]}</option>)}</select></label>
        {createError && <div className="twb-alert" role="alert"><strong>创建失败</strong><span>{createError}</span></div>}
        <footer><button type="button" disabled={creating} onClick={() => setCreateOpen(false)}>取消</button><button type="submit" className="twb-primary" disabled={creating || !createTitle.trim() || !createGoal.trim()}>{creating ? '正在创建…' : '创建 Work'}</button></footer>
      </form>
    </div>}
  </div>
}

function WorkDetail({ api, work, onTransition }: { api: WorkbenchRemote; work: Work; onTransition: (to: WorkStatus, reason: string) => Promise<void> }) {
  const [target, setTarget] = useState<WorkStatus | ''>('')
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [transitionError, setTransitionError] = useState('')
  const [ticketLinks, setTicketLinks] = useState<WorkTicketLink[]>([])
  const [ticketLinksLoading, setTicketLinksLoading] = useState(false)
  const [ticketLinksError, setTicketLinksError] = useState('')
  const [legacyPlans, setLegacyPlans] = useState<LegacyPlanProjection[]>([])
  const [legacyPlansError, setLegacyPlansError] = useState('')
  const [planAggregates, setPlanAggregates] = useState<PlanAggregate[]>([])
  const [plansLoading, setPlansLoading] = useState(false)
  const [plansError, setPlansError] = useState('')
  const [planGoal, setPlanGoal] = useState(work.goal)
  const [planAcceptance, setPlanAcceptance] = useState('')
  const [planCreating, setPlanCreating] = useState(false)
  const [planBusy, setPlanBusy] = useState('')
  const [planError, setPlanError] = useState('')
  const [stepDrafts, setStepDrafts] = useState<Record<string, { title: string; objective: string; acceptance: string; dependsOn: string[]; authorizationProfile: string }>>({})
  const [planEdits, setPlanEdits] = useState<Record<string, { goal: string; acceptance: string }>>({})
  const [stepEdits, setStepEdits] = useState<Record<string, { title: string; objective: string; acceptance: string; dependsOn: string[]; authorizationProfile: string }>>({})
  const [editingSteps, setEditingSteps] = useState<Record<string, boolean>>({})
  const [policyRevisions, setPolicyRevisions] = useState<Record<string, string>>({})
  const [runtimeDispositions, setRuntimeDispositions] = useState<Record<string, 'continue_active_runs' | 'stop_and_replan'>>({})
  const refreshPlans = async () => {
    setPlansLoading(true)
    setPlansError('')
    try { setPlanAggregates(await value(api.listWorkPlans(work.workId))) }
    catch (error) { setPlansError(errorText(error)) }
    finally { setPlansLoading(false) }
  }
  const updateAggregate = (aggregate: PlanAggregate) => setPlanAggregates(current => {
    const next = current.filter(item => item.plan.planId !== aggregate.plan.planId)
    next.push(aggregate)
    return next.sort((a, b) => b.plan.version - a.plan.version)
  })
  useEffect(() => {
    let current = true
    setLegacyPlansError('')
    void value(api.listWorkLegacyPlans(work.workId)).then(result => {
      if (current) setLegacyPlans(result)
    }).catch(error => {
      if (current) setLegacyPlansError(errorText(error))
    })
    return () => { current = false }
  }, [api, work.workId])
  useEffect(() => {
    let current = true
    setPlansLoading(true)
    setPlansError('')
    void value(api.listWorkPlans(work.workId)).then(result => {
      if (current) setPlanAggregates(result)
    }).catch(error => {
      if (current) setPlansError(errorText(error))
    }).finally(() => {
      if (current) setPlansLoading(false)
    })
    return () => { current = false }
  }, [api, work.workId])
  const createPlan = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const acceptanceCriteria = planAcceptance.split("\n").map(item => item.trim()).filter(Boolean)
    if (!planGoal.trim() || !acceptanceCriteria.length || planCreating) return
    setPlanCreating(true)
    setPlanError('')
    try {
      const aggregate = await value(api.createWorkPlan({ workId: work.workId, expectedWorkRevision: work.revision, goalSnapshot: planGoal.trim(), acceptanceCriteria }))
      updateAggregate(aggregate)
      setPlanAcceptance('')
    } catch (error) { setPlanError(errorText(error)) }
    finally { setPlanCreating(false) }
  }
  const createStep = async (aggregate: PlanAggregate) => {
    const draft = stepDrafts[aggregate.plan.planId]
    if (!draft?.title.trim() || !draft.objective.trim() || !draft.acceptance.trim() || !draft.authorizationProfile.trim()) return
    setPlanBusy(aggregate.plan.planId)
    setPlanError('')
    try {
      const result = await value(api.createPlanStep({
        planId: aggregate.plan.planId,
        expectedPlanRevision: aggregate.plan.revision,
        title: draft.title.trim(),
        objective: draft.objective.trim(),
        order: aggregate.steps.length + 1,
        dependsOn: draft.dependsOn,
        acceptanceCriteria: draft.acceptance.split("\n").map(item => item.trim()).filter(Boolean),
        authorizationProfile: draft.authorizationProfile.trim(),
        reason: '补充 Plan Step',
      }))
      updateAggregate(result)
      setStepDrafts(current => ({ ...current, [aggregate.plan.planId]: { title: '', objective: '', acceptance: '', dependsOn: [], authorizationProfile: '' } }))
    } catch (error) { setPlanError(errorText(error)) }
    finally { setPlanBusy('') }
  }
  const transitionPlan = async (aggregate: PlanAggregate, to: 'proposed' | 'accepted' | 'active' | 'completed' | 'superseded' | 'rejected') => {
    setPlanBusy(aggregate.plan.planId)
    setPlanError('')
    try {
      const decisionType = to === 'superseded' ? 'plan_change' : 'plan_acceptance'
      const decisionStatus = to === 'rejected' ? 'rejected' : 'approved'
      const decision = ['accepted', 'superseded', 'rejected'].includes(to) ? aggregate.decisions.find(item => item.status === decisionStatus && item.decisionType === decisionType && item.planVersion === aggregate.plan.version && item.targetRevision === aggregate.plan.revision) : undefined
      const policyRevision = ['accepted', 'superseded', 'rejected'].includes(to) ? Number(policyRevisions[aggregate.plan.planId]) : undefined
      const result = await value(api.transitionWorkPlan({
        planId: aggregate.plan.planId,
        expectedRevision: aggregate.plan.revision,
        to,
        reason: to === 'proposed' ? '提交计划审核' : to === 'accepted' ? '审核通过并接受计划' : to === 'active' ? '启动已接受的计划' : to === 'superseded' ? '依据批准的变更决策废弃旧版本' : to === 'rejected' ? '审核拒绝此计划' : '所有步骤已满足完成条件',
        ...(decision && policyRevision ? { decisionId: decision.decisionId, policyRevision } : {}),
        ...(to === 'superseded' && aggregate.steps.some(step => ['assigned', 'running', 'waiting_human', 'reviewing'].includes(step.status)) ? { runtimeDisposition: runtimeDispositions[aggregate.plan.planId] ?? 'continue_active_runs' } : {}),
      }))
      updateAggregate(result)
    } catch (error) { setPlanError(errorText(error)) }
    finally { setPlanBusy('') }
  }
  const requestPlanDecision = async (aggregate: PlanAggregate, decisionType: 'plan_acceptance' | 'plan_change') => {
    const policyRevision = Number(policyRevisions[aggregate.plan.planId])
    if (!Number.isInteger(policyRevision) || policyRevision < 1) {
      setPlanError('请先填写当前策略版本号。')
      return
    }
    setPlanBusy(aggregate.plan.planId)
    setPlanError('')
    try {
      updateAggregate(await value(api.createPlanDecision({
        planId: aggregate.plan.planId,
        expectedPlanRevision: aggregate.plan.revision,
        decisionType,
        rationale: decisionType === 'plan_acceptance' ? '请求人工审核并接受此计划' : '请求审核是否应创建后续 Plan 版本',
        policyRevision,
      })))
    } catch (error) { setPlanError(errorText(error)) }
    finally { setPlanBusy('') }
  }
  const resolveDecision = async (aggregate: PlanAggregate, decisionId: string, outcome: 'approved' | 'rejected') => {
    setPlanBusy(aggregate.plan.planId)
    setPlanError('')
    try {
      updateAggregate(await value(api.resolvePlanDecision({
        planId: aggregate.plan.planId,
        expectedPlanRevision: aggregate.plan.revision,
        decisionId,
        outcome,
        decidedBy: 'user',
      })))
    } catch (error) { setPlanError(errorText(error)) }
    finally { setPlanBusy('') }
  }
  const savePlanEdit = async (aggregate: PlanAggregate) => {
    const draft = planEdits[aggregate.plan.planId]
    if (!draft?.goal.trim() || !draft.acceptance.trim()) return
    setPlanBusy(aggregate.plan.planId)
    setPlanError('')
    try {
      updateAggregate(await value(api.updateWorkPlan({
        planId: aggregate.plan.planId,
        expectedRevision: aggregate.plan.revision,
        goalSnapshot: draft.goal.trim(),
        acceptanceCriteria: draft.acceptance.split("\n").map(item => item.trim()).filter(Boolean),
        reason: '更新 Plan 目标与验收条件',
      })))
    } catch (error) { setPlanError(errorText(error)) }
    finally { setPlanBusy('') }
  }
  const saveStepEdit = async (aggregate: PlanAggregate, stepId: string, expectedRevision: number) => {
    const draft = stepEdits[stepId]
    if (!draft?.title.trim() || !draft.objective.trim() || !draft.acceptance.trim() || !draft.authorizationProfile.trim()) return
    setPlanBusy(aggregate.plan.planId)
    setPlanError('')
    try {
      updateAggregate(await value(api.updatePlanStep({
        stepId,
        expectedPlanRevision: aggregate.plan.revision,
        expectedRevision,
        title: draft.title.trim(),
        objective: draft.objective.trim(),
        acceptanceCriteria: draft.acceptance.split("\n").map(item => item.trim()).filter(Boolean),
        dependsOn: draft.dependsOn,
        authorizationProfile: draft.authorizationProfile.trim(),
        reason: '更新 Step 内容与依赖',
      })))
      setEditingSteps(current => ({ ...current, [stepId]: false }))
    } catch (error) { setPlanError(errorText(error)) }
    finally { setPlanBusy('') }
  }
  const transitionStep = async (aggregate: PlanAggregate, stepId: string, expectedRevision: number) => {
    setPlanBusy(aggregate.plan.planId)
    setPlanError('')
    try {
      updateAggregate(await value(api.transitionPlanStep({
        stepId,
        expectedPlanRevision: aggregate.plan.revision,
        expectedRevision,
        to: 'ready',
        reason: '依赖已满足，标记为可开始',
      })))
    } catch (error) { setPlanError(errorText(error)) }
    finally { setPlanBusy('') }
  }
  useEffect(() => {
    let current = true
    setTicketLinksLoading(true)
    setTicketLinksError('')
    void value(api.listWorkTicketLinks(work.workId)).then(result => {
      if (current) setTicketLinks(result)
    }).catch(error => {
      if (current) setTicketLinksError(errorText(error))
    }).finally(() => {
      if (current) setTicketLinksLoading(false)
    })
    return () => { current = false }
  }, [api, work.workId])
  const actions = transitionTargets[work.status]
  const submitTransition = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!target || !reason.trim() || saving) return
    setSaving(true)
    setTransitionError('')
    try {
      await onTransition(target, reason.trim())
      setTarget('')
      setReason('')
    } catch (error) {
      setTransitionError(errorText(error))
    } finally {
      setSaving(false)
    }
  }
  return <section className="twb-card twb-work-detail">
    <div className="twb-work-detail-heading">
      <div><div className="twb-work-row-heading"><WorkStatusBadge status={work.status} /><WorkPriorityBadge priority={work.priority} /></div><h2>{work.title}</h2><p>{work.goal}</p></div>
      <small>修订版本 {work.revision}</small>
    </div>
    {work.description && <div className="twb-work-detail-description"><h3>补充说明</h3><p>{work.description}</p></div>}
    <dl className="twb-work-detail-grid">
      <div><dt>Work ID</dt><dd><code>{work.workId}</code></dd></div>
      <div><dt>负责人</dt><dd>{work.owner || '暂未指定'}</dd></div>
      <div><dt>创建人</dt><dd>{work.createdBy}</dd></div>
      <div><dt>关联项目</dt><dd>{work.projectLinks.length ? work.projectLinks.map(link => link.projectId).join('、') : '未关联项目'}</dd></div>
      <div><dt>创建时间</dt><dd><Clock3 size={13} />{formatTime(work.createdAt)}</dd></div>
      <div><dt>最近更新</dt><dd><Clock3 size={13} />{formatTime(work.updatedAt)}</dd></div>
      <div><dt>来源</dt><dd>{work.origin.kind}{work.origin.entry ? ` · ${work.origin.entry}` : ''}</dd></div>
      {work.dueAt && <div><dt>期望完成</dt><dd>{formatTime(work.dueAt)}</dd></div>}
    </dl>
    <section className="twb-work-detail-description">
      <h3>旧 Ticket 关联（只读投影）</h3>
      {ticketLinksLoading ? <p className="twb-muted">正在读取旧 Ticket 关联…</p>
        : ticketLinksError ? <p className="twb-tone-amber" role="status">旧 Ticket 关联暂不可读取：{ticketLinksError}</p>
        : ticketLinks.length ? <div className="twb-object-list">{ticketLinks.map(link => <div className="twb-object" key={link.ticketId}>
          <div className="twb-object-heading"><strong>{link.title || link.ticketId}</strong><small>{link.projectId} · {link.ticketId}</small></div>
          <div className="twb-flags"><Badge tone="gray">只读投影</Badge><Badge tone="blue">{link.status}</Badge><Badge tone="gray">{link.stage}</Badge></div>
          <p className="twb-muted">Ticket 修订 {link.ticketRevision} · {link.matchKind === 'ticket_source' ? '直接 Ticket 来源' : '共享来源资产匹配'} · 最近更新 {formatTime(link.updatedAt)}</p>
        </div>)}</div>
        : <p className="twb-muted">当前没有可确认的旧 Ticket 关联。仅按 Ticket ID 或相同来源资产精确匹配，不按标题或项目相同推断。</p>}
    </section>
    <section className="twb-work-detail-description">
      <div className="twb-work-history-heading"><h3>旧 Ticket 计划（只读兼容）</h3><span>{legacyPlans.length} 个</span></div>
      {legacyPlansError ? <p className="twb-tone-amber" role="status">旧 Ticket 计划暂不可读取：{legacyPlansError}</p>
        : legacyPlans.length ? legacyPlans.map(item => <article className="twb-object" key={item.legacyPlanId}>
          <div className="twb-object-heading"><strong>{item.title}</strong><div className="twb-flags"><Badge tone="gray">只读</Badge><Badge tone="gray">{item.ticketStatus}</Badge></div></div>
          <p>{item.currentStage} · Ticket {item.ticketId} · 修订 {item.ticketRevision}</p>
          {item.steps.map(step => <div key={step.legacyStepId} className="twb-object"><strong>{step.order}. {step.title}</strong><p>{step.instruction}</p><small>{step.stage} · {step.status ?? '未提供状态'} · Agent {step.agentId}</small></div>)}
        </article>) : <p className="twb-muted">当前没有可关联的旧 Ticket 计划。</p>}
    </section>
    <section className="twb-work-detail-description">
      <div className="twb-work-history-heading"><h3>计划与步骤（Plan / Step）</h3><span>{planAggregates.length} 个版本</span></div>
      <p className="twb-muted">这是 Work 自有的版本化计划；旧 Ticket 计划仅作为只读兼容视图，不会覆盖这里的数据。</p>
      {plansLoading ? <p className="twb-muted">正在读取计划…</p> : plansError ? <div className="twb-alert" role="alert"><span>{plansError}</span><button type="button" onClick={() => { void refreshPlans() }}>重试</button></div> : null}
      {planError && <div className="twb-alert" role="alert"><span>{planError}</span><button type="button" onClick={() => setPlanError('')}>关闭</button></div>}
      {!planAggregates.some(item => ['draft', 'proposed', 'accepted', 'active'].includes(item.plan.status)) && <form className="twb-work-form" onSubmit={createPlan}>
        <label className="twb-work-form-field"><span>新计划目标</span><textarea rows={2} value={planGoal} onChange={event => setPlanGoal(event.target.value)} maxLength={5000} required /></label>
        <label className="twb-work-form-field"><span>验收条件（每行一条）</span><textarea rows={3} value={planAcceptance} onChange={event => setPlanAcceptance(event.target.value)} placeholder="例如：实现完成并通过本机验证" required /></label>
        <button type="submit" className="twb-primary" disabled={planCreating || !planGoal.trim() || !planAcceptance.trim()}>{planCreating ? '正在创建…' : '创建 Plan'}</button>
      </form>}
      {planAggregates.some(item => ['draft', 'proposed', 'accepted', 'active'].includes(item.plan.status)) && <p className="twb-muted">当前已有未结束的 Plan。若需更改已接受/激活计划，请先申请变更审核并创建后续版本。</p>}
      {planAggregates.map(aggregate => {
        const plan = aggregate.plan
        const busy = planBusy === plan.planId
        const approvedDecision = aggregate.decisions.find(item => item.status === 'approved' && item.decisionType === 'plan_acceptance' && item.planVersion === plan.version && item.targetRevision === plan.revision)
        const pendingDecision = aggregate.decisions.find(item => item.status === 'pending' && ['plan_acceptance', 'plan_change'].includes(item.decisionType) && item.planVersion === plan.version && item.targetRevision === plan.revision)
        const approvedChangeDecision = aggregate.decisions.find(item => item.status === 'approved' && item.decisionType === 'plan_change' && item.planVersion === plan.version && item.targetRevision === plan.revision)
        const rejectedDecision = aggregate.decisions.find(item => item.status === 'rejected' && item.decisionType === 'plan_acceptance' && item.planVersion === plan.version && item.targetRevision === plan.revision)
        const draft = stepDrafts[plan.planId] ?? { title: '', objective: '', acceptance: '', dependsOn: [], authorizationProfile: '' }
        const planEdit = planEdits[plan.planId] ?? { goal: plan.goalSnapshot, acceptance: plan.acceptanceCriteria.join("\n") }
        return <article className="twb-object" key={plan.planId}>
          <div className="twb-object-heading"><strong>Plan v{plan.version}</strong><div className="twb-flags"><Badge tone={plan.status === 'active' ? 'blue' : plan.status === 'completed' ? 'green' : 'gray'}>{planStatusLabels[plan.status]}</Badge><Badge tone="gray">修订 {plan.revision}</Badge></div></div>
          <p>{plan.goalSnapshot}</p>
          {['draft', 'proposed'].includes(plan.status) && <form className="twb-work-form" onSubmit={event => { event.preventDefault(); void savePlanEdit(aggregate) }}>
            <strong>编辑计划</strong>
            <label className="twb-work-form-field"><span>计划目标</span><textarea rows={2} value={planEdit.goal} onChange={event => setPlanEdits(current => ({ ...current, [plan.planId]: { ...planEdit, goal: event.target.value } }))} required /></label>
            <label className="twb-work-form-field"><span>验收条件（每行一条）</span><textarea rows={2} value={planEdit.acceptance} onChange={event => setPlanEdits(current => ({ ...current, [plan.planId]: { ...planEdit, acceptance: event.target.value } }))} required /></label>
            <button type="submit" disabled={busy || !planEdit.goal.trim() || !planEdit.acceptance.trim()}>{busy ? '保存中…' : '保存计划修改'}</button>
          </form>}
          <div className="twb-work-transition-actions">
            {plan.status === 'draft' && <><button disabled={busy} onClick={() => { void transitionPlan(aggregate, 'proposed') }}>提交审核</button><button disabled={busy} onClick={() => { void transitionPlan(aggregate, 'rejected') }}>废弃草案</button></>}
            {plan.status === 'proposed' && !pendingDecision && !approvedDecision && <button disabled={busy} onClick={() => { void requestPlanDecision(aggregate, 'plan_acceptance') }}>申请接受审核</button>}
            {(plan.status === 'accepted' || plan.status === 'active') && !pendingDecision && !approvedChangeDecision && <button disabled={busy} onClick={() => { void requestPlanDecision(aggregate, 'plan_change') }}>申请变更审核</button>}
            {pendingDecision && <><span className="twb-muted">待审核：{pendingDecision.rationale}</span><button disabled={busy} onClick={() => { void resolveDecision(aggregate, pendingDecision.decisionId, 'approved') }}>批准</button><button disabled={busy} onClick={() => { void resolveDecision(aggregate, pendingDecision.decisionId, 'rejected') }}>拒绝</button></>}
            {(plan.status === 'proposed' || plan.status === 'accepted' || plan.status === 'active') && <label className="twb-work-filter"><span>策略版本</span><input type="number" min={1} value={policyRevisions[plan.planId] ?? ''} placeholder="必填" onChange={event => setPolicyRevisions(current => ({ ...current, [plan.planId]: event.target.value }))} /></label>}
            {(plan.status === 'accepted' || plan.status === 'active') && aggregate.steps.some(step => ['assigned', 'running', 'waiting_human', 'reviewing'].includes(step.status)) && <label className="twb-work-filter"><span>运行中步骤处置</span><select value={runtimeDispositions[plan.planId] ?? 'continue_active_runs'} onChange={event => setRuntimeDispositions(current => ({ ...current, [plan.planId]: event.target.value as 'continue_active_runs' | 'stop_and_replan' }))}><option value="continue_active_runs">允许现有执行继续</option><option value="stop_and_replan">停止并重新规划</option></select></label>}
            {plan.status === 'proposed' && approvedDecision && <button className="twb-primary" disabled={busy || !policyRevisions[plan.planId]} onClick={() => { void transitionPlan(aggregate, 'accepted') }}>接受已批准计划</button>}
            {plan.status === 'proposed' && rejectedDecision && <button className="twb-danger" disabled={busy || !policyRevisions[plan.planId]} onClick={() => { void transitionPlan(aggregate, 'rejected') }}>确认拒绝计划</button>}
            {(plan.status === 'accepted' || plan.status === 'active') && approvedChangeDecision && <button className="twb-danger" disabled={busy || !policyRevisions[plan.planId]} onClick={() => { void transitionPlan(aggregate, 'superseded') }}>批准变更并废弃此版本</button>}
            {plan.status === 'accepted' && <button className="twb-primary" disabled={busy} onClick={() => { void transitionPlan(aggregate, 'active') }}>激活计划</button>}
            {plan.status === 'active' && aggregate.steps.length > 0 && aggregate.steps.every(step => ['succeeded', 'skipped'].includes(step.status)) && <button disabled={busy} onClick={() => { void transitionPlan(aggregate, 'completed') }}>完成计划</button>}
          </div>
          <div className="twb-work-history-heading"><strong>验收条件</strong><span>{plan.acceptanceCriteria.length} 条</span></div>
          <ul>{plan.acceptanceCriteria.map((item, index) => <li key={index}>{item}</li>)}</ul>
          <div className="twb-work-history-heading"><strong>Steps</strong><span>{aggregate.steps.length} 个</span></div>
          {aggregate.steps.length ? <div className="twb-object-list">{aggregate.steps.slice().sort((a, b) => a.order - b.order).map(step => {
            const depsReady = step.dependsOn.every(id => aggregate.steps.some(item => item.stepId === id && ['succeeded', 'skipped'].includes(item.status)))
            return <div className="twb-object" key={step.stepId}>
              <div className="twb-object-heading"><strong>{step.order}. {step.title}</strong><div className="twb-flags"><Badge tone={step.status === 'succeeded' ? 'green' : step.status === 'blocked' ? 'red' : 'gray'}>{stepStatusLabels[step.status]}</Badge><Badge tone="gray">r{step.revision}</Badge></div></div>
              {editingSteps[step.stepId] ? <form className="twb-work-form" onSubmit={event => { event.preventDefault(); void saveStepEdit(aggregate, step.stepId, step.revision) }}>
                {(() => {
                  const edit = stepEdits[step.stepId] ?? { title: step.title, objective: step.objective, acceptance: step.acceptanceCriteria.join("\n"), dependsOn: step.dependsOn, authorizationProfile: step.authorizationProfile }
                  return <>
                    <label className="twb-work-form-field"><span>步骤名称</span><input value={edit.title} onChange={event => setStepEdits(current => ({ ...current, [step.stepId]: { ...edit, title: event.target.value } }))} required /></label>
                    <label className="twb-work-form-field"><span>步骤目标</span><textarea rows={2} value={edit.objective} onChange={event => setStepEdits(current => ({ ...current, [step.stepId]: { ...edit, objective: event.target.value } }))} required /></label>
                    <label className="twb-work-form-field"><span>验收条件（每行一条）</span><textarea rows={2} value={edit.acceptance} onChange={event => setStepEdits(current => ({ ...current, [step.stepId]: { ...edit, acceptance: event.target.value } }))} required /></label>
                    <label className="twb-work-form-field"><span>授权 Profile ID</span><input value={edit.authorizationProfile} onChange={event => setStepEdits(current => ({ ...current, [step.stepId]: { ...edit, authorizationProfile: event.target.value } }))} placeholder="填写已配置的授权 Profile ID" required /></label>
                    <label className="twb-work-form-field"><span>前置依赖</span><select multiple value={edit.dependsOn} onChange={event => setStepEdits(current => ({ ...current, [step.stepId]: { ...edit, dependsOn: Array.from(event.target.selectedOptions, option => option.value) } }))}>{aggregate.steps.filter(item => item.stepId !== step.stepId).map(item => <option key={item.stepId} value={item.stepId}>{item.order}. {item.title}</option>)}</select></label>
                    <button type="submit" disabled={busy || !edit.title.trim() || !edit.objective.trim() || !edit.acceptance.trim() || !edit.authorizationProfile.trim()}>保存步骤修改</button>
                    <button type="button" disabled={busy} onClick={() => setEditingSteps(current => ({ ...current, [step.stepId]: false }))}>取消</button>
                  </>
                })()}
              </form> : <>
                <p>{step.objective}</p>
                {step.dependsOn.length > 0 && <p className="twb-muted">依赖：{step.dependsOn.map(id => aggregate.steps.find(item => item.stepId === id)?.title ?? id).join('、')}</p>}
                <p className="twb-muted">验收：{step.acceptanceCriteria.join('；')} · 权限：{step.authorizationProfile}</p>
                {!!step.statusHistory.length && <p className="twb-muted">最近状态变更：{step.statusHistory[step.statusHistory.length - 1].reason}</p>
                {['draft', 'proposed'].includes(plan.status) && ['pending', 'ready'].includes(step.status) && <button disabled={busy} onClick={() => setEditingSteps(current => ({ ...current, [step.stepId]: true }))}>编辑步骤</button>}
                {step.status === 'pending' && <button disabled={busy || !depsReady} title={!depsReady ? '依赖步骤尚未成功或跳过' : ''} onClick={() => { void transitionStep(aggregate, step.stepId, step.revision) }}>标记为可开始</button>}
              </>}
            </div>
          })}</div> : <p className="twb-muted">尚未添加步骤。</p>}
          {['draft', 'proposed'].includes(plan.status) && <form className="twb-work-form" onSubmit={event => { event.preventDefault(); void createStep(aggregate) }}>
            <strong>添加 Step</strong>
            <label className="twb-work-form-field"><span>步骤名称</span><input value={draft.title} onChange={event => setStepDrafts(current => ({ ...current, [plan.planId]: { ...draft, title: event.target.value } }))} required /></label>
            <label className="twb-work-form-field"><span>步骤目标</span><textarea rows={2} value={draft.objective} onChange={event => setStepDrafts(current => ({ ...current, [plan.planId]: { ...draft, objective: event.target.value } }))} required /></label>
            <label className="twb-work-form-field"><span>授权 Profile ID</span><input value={draft.authorizationProfile} onChange={event => setStepDrafts(current => ({ ...current, [plan.planId]: { ...draft, authorizationProfile: event.target.value } }))} placeholder="填写已配置的授权 Profile ID" required /></label>
            <label className="twb-work-form-field"><span>步骤验收条件（每行一条）</span><textarea rows={2} value={draft.acceptance} onChange={event => setStepDrafts(current => ({ ...current, [plan.planId]: { ...draft, acceptance: event.target.value } }))} required /></label>
            {aggregate.steps.length > 0 && <label className="twb-work-form-field"><span>前置依赖（可多选）</span><select multiple value={draft.dependsOn} onChange={event => setStepDrafts(current => ({ ...current, [plan.planId]: { ...draft, dependsOn: Array.from(event.target.selectedOptions, option => option.value) } }))}>{aggregate.steps.map(item => <option key={item.stepId} value={item.stepId}>{item.order}. {item.title}</option>)}</select></label>}
            <button type="submit" disabled={busy || !draft.title.trim() || !draft.objective.trim() || !draft.acceptance.trim() || !draft.authorizationProfile.trim()}>{busy ? '保存中…' : '添加步骤'}</button>
          </form>}
        </article>
      })}
      {!plansLoading && !plansError && planAggregates.length === 0 && <p className="twb-muted">还没有正式 Plan。可以从当前 Work 目标创建第一个计划。</p>}
    </section>
    {!!work.labels.length && <div className="twb-work-detail-labels"><strong>标签</strong>{work.labels.map(label => <Badge key={label} tone="gray">{label}</Badge>)}</div>}
    <section className="twb-work-lifecycle">
      <div className="twb-work-lifecycle-heading"><div><h3>状态操作</h3><p>所有状态变更都必须填写原因，并保留版本记录。</p></div><Badge tone={statusTones[work.status]}>{statusLabels[work.status]}</Badge></div>
      {actions.length
        ? <div className="twb-work-transition-actions">{actions.map(next => <button key={next} className={next === 'canceled' || next === 'failed' ? 'twb-danger' : next === 'ready' || next === 'in_progress' ? 'twb-primary' : ''} onClick={() => { setTarget(next); setReason(''); setTransitionError('') }}>{transitionActionLabels[next] || `转为${transitionLabels[next]}`}</button>)}</div>
        : <p className="twb-work-no-actions">{work.status === 'completed' ? '此 Work 已完成，状态不可再次修改。' : work.status === 'canceled' ? '此 Work 已取消，状态不可再次修改。' : '当前状态没有可执行的状态动作。'}</p>}
      {work.status === 'in_progress' && <p className="twb-work-gate-note">「标记完成」暂不可用：当前尚未接入 Plan / Step / Artifact / Decision 完成门禁，不能仅凭人工点击或 Agent 回复确认完成。</p>}
      {target && <div className="twb-work-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !saving) setTarget('') }}>
        <form className="twb-work-dialog twb-work-transition-dialog" role="dialog" aria-modal="true" aria-labelledby="twb-work-transition-title" onSubmit={submitTransition} onKeyDown={event => { if (event.key === 'Escape' && !saving) setTarget('') }}>
          <header><div><h2 id="twb-work-transition-title">{transitionActionLabels[target] || `转为${transitionLabels[target]}`}</h2><p>状态变更会写入 Work 历史，不能通过覆盖记录撤销。</p></div><button type="button" aria-label="关闭状态操作" disabled={saving} onClick={() => setTarget('')}><X size={17} /></button></header>
          <div className="twb-work-transition-change"><span>{statusLabels[work.status]}</span><ArrowRight size={15} /><WorkStatusBadge status={target} /></div>
          <label className="twb-work-form-field"><span>变更原因 <i>必填</i></span><textarea required minLength={1} maxLength={1000} rows={4} autoFocus value={reason} disabled={saving} placeholder={target === 'blocked' ? '说明阻塞原因，以及需要什么条件才能解除。' : target === 'waiting_human' ? '说明需要你补充的信息或作出的决定。' : target === 'canceled' ? '说明取消原因。' : '说明为什么可以进行这次状态变更。'} onChange={event => setReason(event.target.value)} /></label>
          {transitionError && <div className="twb-alert" role="alert"><strong>状态变更失败</strong><span>{transitionError}</span><button type="button" onClick={() => setTransitionError('')}>关闭</button></div>}
          <footer><button type="button" disabled={saving} onClick={() => setTarget('')}>取消</button><button type="submit" className="twb-primary" disabled={saving || !reason.trim()}>{saving ? '正在保存…' : '确认变更'}</button></footer>
        </form>
      </div>}
    </section>
    <section className="twb-work-history">
      <div className="twb-work-history-heading"><h3>状态历史</h3><span>{work.statusHistory.length} 条记录</span></div>
      <ol>{[...work.statusHistory].reverse().map(entry => <li key={entry.eventId}>
        <div className="twb-work-history-route">{entry.from ? statusLabels[entry.from] : '创建'}<ArrowRight size={13} /><WorkStatusBadge status={entry.to} /></div>
        <p>{entry.reason}</p>
        <small>{formatTime(entry.changedAt)} · {entry.changedBy} · v{entry.revision}</small>
      </li>)}</ol>
    </section>
    <div className="twb-work-detail-footnote">Work 状态只由本身生命周期管理，不镜像 Ticket、Session 或测试 Run。完成状态必须通过后续计划与成果门禁。</div>
  </section>
}
