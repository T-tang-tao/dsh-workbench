import { WorkScenarioConfirmation } from './WorkScenarioConfirmation.js'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Archive, ArrowLeft, ArrowRight, Clock3, ListTodo, MoreHorizontal, Plus, RefreshCw, RotateCcw, Search, Trash2, X } from 'lucide-react'
import type { Work, WorkCompletionGate, WorkPriority, WorkStatus, WorkTicketLink } from '../shared/api.js'
import { workArchiveBlockers, workDeletable, workDeleteBlockers } from '../shared/work-lifecycle.js'
import { errorText, value, type WorkbenchRemote } from './api.js'
import { readWorkCenterPrefs, writeWorkCenterPrefs, resolveWorkCenterOpenTarget, WORK_LIST_TARGET } from './workCenterPrefs.js'
import { workDisplayHeading } from './workTitle.js'
import { WorkCreateIntent } from './work-create-intent.js'
import { scenarioRegistry } from '../scenarios/builtins.js'
import { resolveScenarioHandoffTarget } from '../scenarios/asset-handoff.js'
import type { AgentServices } from './agent.js'
import { WorkPlanSection } from './WorkPlanSection.js'
import { parsePlanAttentionTarget, type PlanAttentionTarget } from './modules/collab.js'
import { WorkRunSection } from './WorkRunSection.js'
import { WorkArtifactSection } from './WorkArtifactSection.js'
import { WorkUiDesignSection } from './WorkUiDesignSection.js'
import { WORK_STATUS_LABELS, WORK_PRIORITY_LABELS, Status, Badge, Card, Empty, Hint, Loading, formatTime, statusName, dialogKeys, useDialogFocus, useDraftClose, WorkReasonDialog, type Tone } from './ui.js'
import { ticketStageLabel, ticketStatusLabel, ticketWaitingLabel } from '../shared/task-labels.js'

const statusLabels = WORK_STATUS_LABELS
const priorityLabels = WORK_PRIORITY_LABELS
const priorityTones: Record<WorkPriority, Tone> = {
  low: 'gray',
  normal: 'blue',
  high: 'amber',
  urgent: 'red',
}
const statusOptions: WorkStatus[] = ['draft', 'ready', 'in_progress', 'waiting_human', 'blocked', 'completed', 'canceled', 'failed']
const priorityOptions: WorkPriority[] = ['urgent', 'high', 'normal', 'low']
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
  canceled: '取消工作任务',
  failed: '标记不可恢复失败',
  completed: '完成工作任务',
}
const completionBlockerLabels: Record<string, string> = {
  PLAN_REQUIRED: '尚未创建计划',
  PLAN_INCOMPLETE: '最新计划尚未完成',
  STEPS_REQUIRED: '最新计划缺少执行步骤',
  PLAN_NOT_APPROVED: '最新计划未获有效批准',
  DECISION_PENDING: '计划仍有待处理决定',
  SKIP_NOT_AUTHORIZED: '跳过步骤缺少明确授权',
  STEP_INCOMPLETE: '必需步骤尚未验收',
  STEP_RUN_REQUIRED: '缺少最新且已验收的成功执行',
  TEST_EVIDENCE_REQUIRED: '缺少完整有效通过的正式测试归档',
  TEST_REPORT_REQUIRED: '缺少保留的测试结果证据',
  ARTIFACT_EVIDENCE_REQUIRED: '缺少步骤预期产物证据',
  ARTIFACT_NOT_ACCEPTED: '预期成果尚未全部验收',
  AGENT_REVIEW_REQUIRED: 'Agent 执行缺少报告或审核证据',
  EVIDENCE_REQUIRED: '缺少已验收执行的证据',
  ARTIFACT_DECISION_PENDING: '成果仍有待评审决定',
  ARTIFACT_PROMOTION_INCOMPLETE: '项目资产晋升尚未成功',
  'ui-baseline-required': '尚未接受所需的 UI 设计基线',
  STATUS_INVALID: '当前工作状态不可完成',
}
const originLabels: Record<string, string> = {
  'work-home': '工作入口',
  scenario: '研发场景',
  manual: '手动创建',
  requirement: '需求',
  defect: '缺陷',
  proposal: '方案',
  test_report: '测试报告',
}

interface ProjectLabel { id: string; name?: string }

function searchableText(work: Work): string {
  return [work.title, work.goal, work.description, work.workId, work.owner || '', ...work.labels, ...work.projectLinks.map(link => link.projectId)].join(' ').toLocaleLowerCase()
}
export function WorkStatusBadge({ status }: { status: WorkStatus }) {
  return <Status value={status} namespace="work" />
}
function WorkPriorityBadge({ priority }: { priority: WorkPriority }) {
  return <Badge tone={priorityTones[priority] ?? 'gray'}>{priorityLabels[priority] ?? '未知'}优先级</Badge>
}
function ArchivedBadge() {
  return <Badge tone="gray">已归档</Badge>
}
function projectText(work: Work, projects: readonly ProjectLabel[]): string {
  if (!work.projectLinks.length) return '未关联项目'
  const names = work.projectLinks.map(link => projects.find(project => project.id === link.projectId)?.name || link.projectId)
  return `关联项目：${names.join('、')}`
}
function originText(work: Work): string {
  if (work.origin.kind === 'scenario' && work.origin.entry) {
    const origin = scenarioRegistry.resolveOrigin(work.origin.entry)
    return '研发场景 · ' + (origin ? [origin.scenario.label, origin.card?.title].filter(Boolean).join(' / ') : work.origin.entry)
  }
  if (work.origin.kind === 'project_asset' && work.origin.sourceType) {
    const owner = scenarioRegistry.ownerOfAsset(work.origin.sourceType)
    const targetId = resolveScenarioHandoffTarget(work.origin.sourceRef?.assetType ?? work.origin.sourceType, work.origin.entry)
    const target = targetId ? scenarioRegistry.get(targetId) : undefined
    if (owner) return `${owner.label} · ${work.origin.sourceId ?? work.origin.sourceType}${target ? ' → ' + target.label : ''}`
  }
  const kind = originLabels[work.origin.kind] || work.origin.kind
  return work.origin.entry && work.origin.entry !== 'home' ? `${kind} · ${work.origin.entry}` : kind
}
function goalText(work: Work): string {
  return work.goal.trim() === work.title.trim() ? '' : work.goal
}

/** A linked Ticket is execution evidence, not an automatic Work lifecycle transition. */
export function workExecutionStatus(work: Work, links: readonly WorkTicketLink[]): WorkStatus {
  if (work.archivedAt || ['completed','canceled','waiting_human','blocked','failed'].includes(work.status)) return work.status
  const direct=links.filter(link=>link.workId===work.workId&&link.matchKind!=='shared_origin')
  const active=direct.filter(link=>link.open===true||(link.open!==false&&!['COMPLETED','FAILED','CANCELLED'].includes(link.status)))
  if(active.some(link=>link.status==='BLOCKED'))return 'blocked'
  if(active.some(link=>['PAUSED','REVIEW'].includes(link.status)||link.waitingOn==='human'||link.waitingOn==='review'))return 'waiting_human'
  if(active.some(link=>['ASSIGNED','IN_PROGRESS'].includes(link.status)))return 'in_progress'
  if(active.some(link=>['READY','PLANNING','CREATED'].includes(link.status)))return 'ready'
  if(!active.length&&direct.some(link=>['COMPLETED','FAILED','CANCELLED'].includes(link.status)))return 'waiting_human'
  return work.status
}
function ticketActivityText(links: readonly WorkTicketLink[]): string {
  const direct=links.filter(link=>link.matchKind!=='shared_origin')
  if(!direct.length)return ''
  if(direct.length===1)return `任务单：${ticketStatusLabel(direct[0].status)}`
  return `关联任务单 ${direct.length} 项`
}

export function workListGroups(works: readonly Work[], executionLinks: readonly WorkTicketLink[] = []) {
  const showUnstarted = !works.some(work => ['waiting_human', 'blocked', 'failed', 'in_progress'].includes(workExecutionStatus(work,executionLinks)))
  return [
    { label: '待处理', statuses: ['waiting_human', 'blocked', 'failed'], expanded: true },
    { label: '进行中', statuses: ['in_progress'], expanded: true },
    { label: '未开始', statuses: ['draft', 'ready'], expanded: showUnstarted },
    { label: '已结束', statuses: ['completed', 'canceled'], expanded: false },
    { label: '状态待核实', statuses: [], expanded: true },
  ].map(group => ({ ...group, works: works.filter(work => group.label === '状态待核实' ? !statusOptions.includes(workExecutionStatus(work,executionLinks)) : group.statuses.includes(workExecutionStatus(work,executionLinks))) }))
    .filter(group => group.works.length > 0)
}

export function WorkCenter({ api, services, projects = [], initialWorkId, initialPlanTarget, onInitialWorkOpened, workspaceRoot = '' }: { api: WorkbenchRemote; services?: AgentServices; projects?: readonly ProjectLabel[]; initialWorkId?: string; initialPlanTarget?: string; onInitialWorkOpened?: () => void; workspaceRoot?: string }) {
  const [remembered] = useState(() => readWorkCenterPrefs(workspaceRoot))
  const [works, setWorks] = useState<Work[]>([])
  const [executionLinks, setExecutionLinks] = useState<WorkTicketLink[]>([])
  const [executionLinksUnknown, setExecutionLinksUnknown] = useState(false)
  const [totalWorks, setTotalWorks] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [listFailure, setListFailure] = useState<{ filterKey: string; message: string }>()
  const [loadedFilterKey, setLoadedFilterKey] = useState('')
  const [actionError, setActionError] = useState('')
  const [query, setQuery] = useState(remembered.query)
  const [statusFilter, setStatusFilter] = useState<WorkStatus | ''>(remembered.statusFilter)
  const [priorityFilter, setPriorityFilter] = useState<WorkPriority | ''>(remembered.priorityFilter)
  const [showArchived, setShowArchived] = useState(remembered.showArchived)
  const filterKey = JSON.stringify([query.trim(), statusFilter, priorityFilter, showArchived])
  const listError = listFailure?.filterKey === filterKey ? listFailure.message : ''
  // 250ms 防抖期间也不能把上一个查询的空结果当成当前筛选结果。
  const filterPending = loadedFilterKey !== filterKey && !listError
  const [selectedId, setSelectedId] = useState(() => resolveWorkCenterOpenTarget(initialWorkId, remembered.selectedId))
  const [planFocus,setPlanFocus]=useState(()=>parsePlanAttentionTarget(initialPlanTarget))
  useEffect(() => {
    writeWorkCenterPrefs(workspaceRoot, { selectedId, query, statusFilter, priorityFilter, showArchived })
  }, [workspaceRoot, selectedId, query, statusFilter, priorityFilter, showArchived])
  useEffect(() => {
    if (!initialWorkId) return
    setSelectedId(resolveWorkCenterOpenTarget(initialWorkId, ''))
    setPlanFocus(initialWorkId === WORK_LIST_TARGET ? undefined : parsePlanAttentionTarget(initialPlanTarget))
    onInitialWorkOpened?.()
  }, [initialWorkId, initialPlanTarget, onInitialWorkOpened])
  useEffect(()=>setPlanFocus(current=>current?.workId===selectedId?current:undefined),[selectedId])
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
  const [busyWorkId, setBusyWorkId] = useState('')
  const [archiveTarget, setArchiveTarget] = useState<Work>()
  const [archiveReason, setArchiveReason] = useState('')
  const [archiveBusy, setArchiveBusy] = useState(false)
  const [archiveError, setArchiveError] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<Work>()
  const [deleteConfirmed, setDeleteConfirmed] = useState(false)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const createDialog = useDialogFocus<HTMLFormElement>(createOpen)
  const archiveDialog = useDialogFocus<HTMLFormElement>(!!archiveTarget)
  const deleteDialog = useDialogFocus<HTMLFormElement>(!!deleteTarget)
  const createIntent = useRef<WorkCreateIntent | null>(null)
  if (!createIntent.current) createIntent.current = new WorkCreateIntent()
  const listRequest = useRef(0)
  const cursorRef = useRef('')
  const detailRequest = useRef(0)
  const loadedRef = useRef(false)
  const selected = selectedId || ''
  const selectedRef = useRef(selected)
  selectedRef.current = selected

  // 搜索、状态与优先级全部交给服务端：列表超过一页时，旧记录也能被搜到。
  const loadWorks = useCallback(async (silent = false, append = false) => {
    const request = ++listRequest.current
    if (append) setLoadingMore(true)
    else if (silent && loadedRef.current) setRefreshing(true)
    else setLoading(true)
    if (!append) setListFailure(undefined)
    try {
      const page = await value(api.listWorkPage({
        limit: 100,
        includeExecutionLinks: true,
        ...(showArchived ? { includeArchived: true } : {}),
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(priorityFilter ? { priority: priorityFilter } : {}),
        ...(query.trim() ? { query: query.trim() } : {}),
        ...(append && cursorRef.current ? { cursor: cursorRef.current } : {}),
      }))
      if (request !== listRequest.current) return
      setWorks(current => append
        ? [...current, ...page.items.filter(item => !current.some(existing => existing.workId === item.workId))]
        : page.items)
      const itemIds = new Set(page.items.map(item=>item.workId))
      const links = (page.executionLinks ?? []).filter(link=>itemIds.has(link.workId)&&link.matchKind!=='shared_origin')
      setExecutionLinks(current=>append?[...current.filter(link=>!itemIds.has(link.workId)),...links]:links)
      setExecutionLinksUnknown(current=>Boolean(page.executionLinksUnavailable||!page.executionLinks||(append&&current)))
      cursorRef.current = page.nextCursor ?? ''
      setHasMore(page.hasMore)
      setTotalWorks(page.total)
      setLoadedFilterKey(filterKey)
      loadedRef.current = true
      setLoaded(true)
    } catch (error) {
      if (request === listRequest.current) setListFailure({ filterKey, message: errorText(error) })
    } finally {
      if (request === listRequest.current) {
        setLoading(false)
        setRefreshing(false)
        setLoadingMore(false)
      }
    }
  }, [api, filterKey, showArchived, statusFilter, priorityFilter, query])
  const latestLoadWorks = useRef(loadWorks)
  latestLoadWorks.current = loadWorks

  useEffect(() => {
    // 输入筛选时延迟 250ms 再请求，避免每个按键都打一次服务端。
    const timer = setTimeout(() => { void loadWorks() }, 250)
    return () => { clearTimeout(timer); listRequest.current++ }
  }, [loadWorks])

  useEffect(() => {
    if (!selected) {
      setDetail(undefined)
      setDetailError('')
      setDetailLoading(false)
      return
    }
    const request = ++detailRequest.current
    setDetail(undefined)
    setDetailError('')
    setDetailLoading(true)
    void value(api.getWork(selected)).then(result => {
      if (request !== detailRequest.current) return
      if (result && result.workId !== selected) throw new Error('返回的工作任务与当前选择不一致')
      setDetail(current => current?.workId === selected && result && current.revision > result.revision ? current : result)
    }).catch(error => {
      if (request === detailRequest.current) setDetailError(errorText(error))
    }).finally(() => {
      if (request === detailRequest.current) setDetailLoading(false)
    })
    return () => { if (request === detailRequest.current) detailRequest.current++ }
  }, [api, selected, detailReload, showArchived])

  const visibleWorks = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return works.filter(work =>
      (!needle || searchableText(work).includes(needle)) &&
      (!statusFilter || work.status === statusFilter) &&
      (!priorityFilter || work.priority === priorityFilter),
    )
  }, [works, query, statusFilter, priorityFilter])
  const hasFilters = !!(query.trim() || statusFilter || priorityFilter || showArchived)
  const workGroups = workListGroups(visibleWorks,executionLinks)
  const activeWorks = works.filter(work => ['in_progress','waiting_human','blocked'].includes(workExecutionStatus(work, executionLinks))).length
  const draftWorks = works.filter(work => workExecutionStatus(work,executionLinks) === 'draft').length
  const describeWorks = totalWorks > 0
    ? `共 ${totalWorks} 个工作任务 · 已加载进行中/待处理 ${activeWorks} · 无执行草稿 ${draftWorks}${hasFilters ? ` · 匹配 ${totalWorks} 个` : ''}${showArchived ? ' · 含已归档' : ''}`
    : ''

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
    const payload = {
      title: createTitle.trim(),
      goal: createGoal.trim(),
      ...(createDescription.trim() ? { description: createDescription.trim() } : {}),
      priority: createPriority,
    }
    // 同一份内容的失败重试复用同一幂等键：服务端可能已落库，只是响应丢了。
    const idempotencyKey = createIntent.current!.keyFor(payload)
    try {
      const result = await value(api.createWork({ idempotencyKey, ...payload }))
      createIntent.current!.clear()
      setCreateOpen(false)
      resetCreate()
      setNotice(result.replayed ? '已恢复此前提交的创建请求。' : '工作任务已创建。')
      setSelectedId(result.work.workId)
      void loadWorks(true)
    } catch (error) {
      setCreateError(`${errorText(error)}（本次内容直接重试不会重复创建；修改内容会按新任务提交）`)
    } finally {
      setCreating(false)
    }
  }

  const replaceWork = (updated: Work) => {
    setWorks(current => current.map(item => item.workId === updated.workId ? updated : item))
  }
  const removeWork = (workId: string) => {
    setWorks(current => current.filter(item => item.workId !== workId))
  }

  const requestArchive = (work: Work) => {
    setActionError('')
    setArchiveError('')
    setArchiveReason('从工作任务列表归档')
    setArchiveTarget(work)
  }
  const submitArchive = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!archiveTarget || archiveBusy) return
    setArchiveBusy(true)
    setArchiveError('')
    try {
      const updated = await value(api.archiveWork({
        workId: archiveTarget.workId,
        expectedRevision: archiveTarget.revision,
        ...(archiveReason.trim() ? { reason: archiveReason.trim() } : {}),
      }))
      if (updated.workId !== archiveTarget.workId) throw new Error('返回工作任务与提交对象不一致')
      setArchiveTarget(undefined)
      setNotice(`已归档「${updated.title}」。可在「显示已归档」中恢复。`)
      if (selectedRef.current === updated.workId) setDetail(current => current?.workId === updated.workId && current.revision > updated.revision ? current : updated)
      void latestLoadWorks.current(true)
    } catch (error) {
      setArchiveError(errorText(error))
    } finally {
      setArchiveBusy(false)
    }
  }

  const restoreWork = async (work: Work) => {
    if (busyWorkId) return
    setActionError('')
    setBusyWorkId(work.workId)
    try {
      const updated = await value(api.restoreWork({ workId: work.workId, expectedRevision: work.revision }))
      if (updated.workId !== work.workId) throw new Error('返回工作任务与提交对象不一致')
      setNotice(`已恢复「${updated.title}」。`)
      if (selectedRef.current === updated.workId) setDetail(current => current?.workId === updated.workId && current.revision > updated.revision ? current : updated)
      void latestLoadWorks.current(true)
    } catch (error) {
      setActionError(errorText(error))
    } finally {
      setBusyWorkId('')
    }
  }

  const requestDelete = (work: Work) => {
    setActionError('')
    setDeleteError('')
    setDeleteConfirmed(false)
    setDeleteTarget(work)
  }
  const submitDelete = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!deleteTarget || deleteBusy || !deleteConfirmed) return
    setDeleteBusy(true)
    setDeleteError('')
    try {
      const result = await value(api.deleteWork({ workId: deleteTarget.workId, expectedRevision: deleteTarget.revision, reason: '用户从工作任务删除' }))
      const title = deleteTarget.title
      setDeleteTarget(undefined)
      removeWork(deleteTarget.workId)
      if (selectedRef.current === deleteTarget.workId) setSelectedId('')
      void latestLoadWorks.current(true)
      setNotice(result.deleted ? `已删除工作任务「${title}」。` : '该工作任务已不存在，已从列表移除。')
    } catch (error) {
      setDeleteError(errorText(error))
    } finally {
      setDeleteBusy(false)
    }
  }

  const listRoot = useRef<HTMLDivElement>(null)
  const returnWork = useRef('')
  useEffect(() => {
    if (selected || !returnWork.current || !listRoot.current) return
    const row = Array.from(listRoot.current.querySelectorAll<HTMLButtonElement>('[data-work-row]'))
      .find(node => node.dataset.workRow === returnWork.current)
    if (!row && loading) return
    returnWork.current = ''
    ;(row ?? listRoot.current.querySelector<HTMLInputElement>('input'))?.focus()
  }, [selected, loading])

  const closeDetail = () => {
    returnWork.current = selected
    setSelectedId('')
    setDetail(undefined)
    setDetailError('')
  }

  const createClose = useDraftClose(
    () => setCreateOpen(false),
    creating,
    { dirty: Boolean(createTitle.trim() || createGoal.trim() || createDescription.trim()), active: createOpen },
  )
  const dismissCreate = createClose.close
  const dialogs = <>
    {createOpen && <div className="twb-work-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) dismissCreate() }}>
      <form className="twb-work-dialog" ref={createDialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="twb-work-create-title" onSubmit={event => { event.preventDefault(); void createWork() }} onKeyDown={dialogKeys(createDialog, dismissCreate)}>
        <header><div><h2 id="twb-work-create-title">新建工作任务<Hint text="先写清目标和完成标准，创建后可以补计划和关联项目。" /></h2></div><button type="button" aria-label="关闭新建窗口" disabled={creating} onClick={dismissCreate}><X size={17} /></button></header>
        <label className="twb-work-form-field"><span>工作标题 <i>必填</i></span><input data-dialog-initial-focus required maxLength={200} value={createTitle} disabled={creating} placeholder="例如：完成订单服务重构" onChange={event => setCreateTitle(event.target.value)} /></label>
        <label className="twb-work-form-field"><span>目标描述 <i>必填</i></span><textarea required maxLength={5000} rows={5} value={createGoal} disabled={creating} placeholder="描述预期结果、边界和完成标准。" onChange={event => setCreateGoal(event.target.value)} /></label>
        <label className="twb-work-form-field"><span>补充说明</span><textarea maxLength={10000} rows={3} value={createDescription} disabled={creating} placeholder="可选：背景、限制或相关信息。" onChange={event => setCreateDescription(event.target.value)} /></label>
        <label className="twb-work-form-field"><span>优先级</span><select value={createPriority} disabled={creating} onChange={event => setCreatePriority(event.target.value as WorkPriority)}>{priorityOptions.map(priority => <option key={priority} value={priority}>{priorityLabels[priority]}</option>)}</select></label>
        {createError && <div className="twb-alert" role="alert"><strong>创建失败</strong><span>{createError}</span></div>}
        {createClose.confirmPrompt}
        <footer><button type="button" disabled={creating} onClick={dismissCreate}>取消</button><button type="submit" className="twb-primary" disabled={creating || !createTitle.trim() || !createGoal.trim()}>{creating ? '正在创建…' : '创建工作任务'}</button></footer>
      </form>
    </div>}
    {archiveTarget && <div className="twb-work-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !archiveBusy) setArchiveTarget(undefined) }}>
      <form className="twb-work-dialog" ref={archiveDialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="twb-work-archive-title" onSubmit={submitArchive} onKeyDown={dialogKeys(archiveDialog, () => { if (!archiveBusy) setArchiveTarget(undefined) })}>
        <header><div><h2 id="twb-work-archive-title">归档工作任务</h2><p>{archiveTarget.title}</p></div><button type="button" aria-label="关闭归档窗口" disabled={archiveBusy} onClick={() => setArchiveTarget(undefined)}><X size={17} /></button></header>
        <p className="twb-work-dialog-note">归档后不会出现在默认列表；计划、执行记录和成果都会保留，可随时恢复。</p>
        <label className="twb-work-form-field"><span>归档原因</span><textarea maxLength={500} rows={3} value={archiveReason} disabled={archiveBusy} onChange={event => setArchiveReason(event.target.value)} placeholder="可选：说明为什么归档。" /></label>
        {archiveError && <div className="twb-alert" role="alert"><strong>归档失败</strong><span>{archiveError}</span></div>}
        <footer><button type="button" disabled={archiveBusy} onClick={() => setArchiveTarget(undefined)}>取消</button><button type="submit" className="twb-primary" disabled={archiveBusy}>{archiveBusy ? '正在归档…' : '确认归档'}</button></footer>
      </form>
    </div>}
    {deleteTarget && <div className="twb-work-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !deleteBusy) setDeleteTarget(undefined) }}>
      <form className="twb-work-dialog" ref={deleteDialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="twb-work-delete-title" onSubmit={submitDelete} onKeyDown={dialogKeys(deleteDialog, () => { if (!deleteBusy) setDeleteTarget(undefined) })}>
        <header><div><h2 id="twb-work-delete-title">删除工作任务</h2><p>{deleteTarget.title}</p></div><button type="button" aria-label="关闭删除窗口" disabled={deleteBusy} onClick={() => setDeleteTarget(undefined)}><X size={17} /></button></header>
        <p className="twb-work-dialog-note">将永久删除这个工作任务及其项目关联记录，删除后不能恢复。</p>
        <dl className="twb-work-delete-summary">
          <div><dt>任务编号</dt><dd><code>{deleteTarget.workId}</code></dd></div>
          <div><dt>状态</dt><dd><WorkStatusBadge status={deleteTarget.status} /></dd></div>
          <div><dt>执行证据</dt><dd>{deleteTarget.plans.length} 个计划 · {deleteTarget.runs.length} 条执行记录 · {deleteTarget.artifacts.length} 项成果</dd></div>
        </dl>
        {(() => {
          const blockers = workDeleteBlockers(deleteTarget)
          return blockers.length
            ? <div className="twb-alert" role="alert"><strong>不能删除</strong>{blockers.map(blocker => <p key={blocker}>{blocker}</p>)}</div>
            : <label className="twb-work-delete-confirm"><input type="checkbox" checked={deleteConfirmed} disabled={deleteBusy} onChange={event => setDeleteConfirmed(event.target.checked)} />我了解删除后不可恢复</label>
        })()}
        {deleteError && <div className="twb-alert" role="alert"><strong>删除失败</strong><span>{deleteError}</span></div>}
        <footer><button type="button" disabled={deleteBusy} onClick={() => setDeleteTarget(undefined)}>取消</button><button type="submit" className="twb-danger" disabled={deleteBusy || !deleteConfirmed || workDeleteBlockers(deleteTarget).length > 0}>{deleteBusy ? '正在删除…' : '永久删除'}</button></footer>
      </form>
    </div>}
  </>

  if (selected) {
    const detailWork = detail?.workId === selected ? detail : undefined
    const deletable = detailWork ? workDeletable(detailWork) : false
    const deleteReason = detailWork ? workDeleteBlockers(detailWork)[0] : ''
    return <div className="twb-work-center twb-work-split">
      {visibleWorks.length > 0 && <nav className="twb-work-switch" aria-label="当前筛选的工作任务">
        <h3>工作任务 · {visibleWorks.length}</h3>
        {visibleWorks.map(item => <button key={item.workId} type="button" aria-current={item.workId === selected ? 'true' : undefined}
          disabled={!!busyWorkId} onClick={() => setSelectedId(item.workId)}>
          <span>{item.title}</span><WorkStatusBadge status={item.status} />
        </button>)}
      </nav>}
      <div className="twb-work-center twb-work-content">
      <div className="twb-work-detail-toolbar">
        <div className="twb-inline-actions">
          <button onClick={closeDetail}><ArrowLeft size={14} />返回工作列表</button>
          <button disabled={detailLoading} onClick={() => setDetailReload(value => value + 1)}><RefreshCw size={14} className={detailLoading ? 'twb-spin' : ''} />刷新详情</button>
        </div>
        {detailWork && <div className="twb-inline-actions">
          {detailWork.archivedAt
            ? <button className="twb-primary" disabled={!!busyWorkId} onClick={() => void restoreWork(detailWork)}><RotateCcw size={14} />恢复工作任务</button>
            : <button disabled={!!busyWorkId || workArchiveBlockers(detailWork).length > 0} title={workArchiveBlockers(detailWork)[0]} onClick={() => requestArchive(detailWork)}><Archive size={14} />归档</button>}
          <button className="twb-danger" disabled={!!busyWorkId || !deletable} title={deletable ? undefined : deleteReason} onClick={() => requestDelete(detailWork)}><Trash2 size={14} />删除</button>
        </div>}
      </div>
      {notice && <div className="twb-notice" role="status"><span>{notice}</span><button aria-label="关闭提示" onClick={() => setNotice('')}><X size={14} /></button></div>}
      {actionError && <div className="twb-alert" role="alert"><strong>操作未完成</strong><span>{actionError}</span><button onClick={() => setActionError('')}>关闭</button></div>}
      {detailLoading && !detail && <section className="twb-card"><Loading label="正在读取工作任务详情…" /></section>}
      {detailError && <div className="twb-alert" role="alert"><strong>详情读取失败</strong><span>{detailError}</span><button onClick={() => setDetailReload(value => value + 1)}>重试</button></div>}
      {!detailLoading && !detailError && detail === null && <section className="twb-card"><Empty title="没有找到这个工作任务"><p>它可能已被移除，或当前账号无权查看。</p></Empty></section>}
      {detailWork && <WorkDetail
        key={detailWork.workId}
        refreshToken={detailReload}
        api={api}
        services={services}
        work={detailWork}
        planFocus={planFocus?.workId===detailWork.workId?planFocus:undefined}
        projects={projects}
        onWorkUpdated={updated => {
          if (updated.workId !== detailWork.workId) return
          if (selectedRef.current === updated.workId) setDetail(updated)
          replaceWork(updated)
        }}
        onTransition={async (to, reason) => {
          const updated = await value(api.transitionWork({
            workId: detailWork.workId,
            expectedRevision: detailWork.revision,
            to,
            reason,
          }))
          if (updated.workId !== detailWork.workId) throw new Error('返回工作任务与当前选择不一致')
          replaceWork(updated)
          if (selectedRef.current === updated.workId) {
            setDetail(updated)
            setNotice(`任务状态已更新为「${statusLabels[updated.status] ?? '未知状态'}」。`)
          }
        }}
      />}
      {dialogs}
      </div>
    </div>
  }

  return <div ref={listRoot} className="twb-work-center">
    {notice && <div className="twb-notice" role="status"><span>{notice}</span><button aria-label="关闭提示" onClick={() => setNotice('')}><X size={14} /></button></div>}
    {listError && <div className="twb-alert" role="alert"><strong>工作列表读取失败</strong><span>{listError}</span><button disabled={loading || refreshing} onClick={() => { void loadWorks(true) }}>重试</button></div>}
    {actionError && <div className="twb-alert" role="alert"><strong>操作未完成</strong><span>{actionError}</span><button onClick={() => setActionError('')}>关闭</button></div>}

    <Card
      label="全部工作"
      className="twb-work-list-card"
      title={<><ListTodo size={18} />全部工作</>}
      description={!filterPending && describeWorks ? <p className="twb-muted">{describeWorks}</p> : undefined}
      body={false}
      actions={<div className="twb-inline-actions">
        <button disabled={refreshing || loading} onClick={() => { void loadWorks(true) }}><RefreshCw size={14} className={refreshing ? 'twb-spin' : ''} />{refreshing ? '正在刷新…' : '刷新'}</button>
        {(hasFilters || visibleWorks.length > 0 || !!listError) && <button className="twb-primary" onClick={() => { resetCreate(); setCreateOpen(true) }}><Plus size={14} />新建工作任务</button>}
      </div>}
    >
      <div className="twb-work-list-toolbar">
        <div className="twb-work-filter twb-work-search-field">
          <span>搜索</span>
          <div className="twb-work-search">
            <Search size={15} aria-hidden="true" />
            <input aria-label="搜索工作任务" placeholder="搜索标题、目标或编号" value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') setQuery('') }} />
            {query && <button type="button" className="twb-work-search-clear" aria-label="清空搜索" onClick={() => setQuery('')}><X size={14} /></button>}
          </div>
        </div>
        <label className="twb-work-filter"><span>工作记录状态</span><select aria-label="按工作记录状态筛选" value={statusFilter} onChange={event => setStatusFilter(event.target.value as WorkStatus | '')}><option value="">全部状态</option>{statusOptions.map(status => <option key={status} value={status}>{statusLabels[status]}</option>)}</select></label>
        <details className="twb-work-advanced"><summary>高级筛选（{Number(!!priorityFilter) + Number(showArchived)}）</summary>
        <label className="twb-work-filter"><span>优先级</span><select aria-label="按优先级筛选" value={priorityFilter} onChange={event => setPriorityFilter(event.target.value as WorkPriority | '')}><option value="">全部优先级</option>{priorityOptions.map(priority => <option key={priority} value={priority}>{priorityLabels[priority]}</option>)}</select></label>
        <label className="twb-work-archived-toggle"><input type="checkbox" checked={showArchived} onChange={event => setShowArchived(event.target.checked)} />显示已归档</label>
        </details>
        {hasFilters && <button className="twb-work-clear" onClick={() => { setQuery(''); setStatusFilter(''); setPriorityFilter(''); setShowArchived(false) }}>清除筛选</button>}
      </div>
      {filterPending || (loading && !loaded) ? <Loading label="正在加载工作列表…" /> : loadedFilterKey !== filterKey && listError
        ? <Empty title="工作列表暂不可用"><p>连接工作服务失败。可以重试读取，不会清除已有输入或筛选条件。</p></Empty>
        : visibleWorks.length === 0
        ? <Empty
            title={hasFilters ? '没有匹配的工作' : '还没有工作任务'}
            action={hasFilters
              ? <button onClick={() => { setQuery(''); setStatusFilter(''); setPriorityFilter(''); setShowArchived(false) }}>清除筛选条件</button>
              : <button className="twb-primary" onClick={() => { resetCreate(); setCreateOpen(true) }}><Plus size={14} />创建第一个工作任务</button>}
          >
            <p>{hasFilters ? '试着调整关键词或筛选条件。' : '从一个清晰的目标开始。新建后，工作任务会保存在独立工作域中，不依赖某个项目。'}</p>
          </Empty>
        : <div className="twb-work-state-groups" aria-label="按状态分组的工作任务">
            {executionLinksUnknown && <p role="status" className="twb-muted">部分关联任务单状态暂不可读取；未核实不等于未执行。</p>}
            {workGroups.map(group => <details key={group.label} open={group.expanded || !!statusFilter || !!query.trim()}>
              <summary>{group.label} · {group.works.length}</summary>
              <div className="twb-work-list" role="list" aria-label={group.label}>
              {group.works.map(work => <WorkRow
              key={work.workId}
              work={work}
              executionLinks={executionLinks.filter(link=>link.workId===work.workId)}
              projects={projects}
              busy={busyWorkId === work.workId}
              onOpen={() => setSelectedId(work.workId)}
              onArchive={() => requestArchive(work)}
              onRestore={() => { void restoreWork(work) }}
              onDelete={() => requestDelete(work)}
              />)}
              </div>
            </details>)}
          </div>}
      {loadedFilterKey === filterKey && (hasMore || works.length < totalWorks) && <div className="twb-work-list-footer">
        <span>已显示 {visibleWorks.length} / {totalWorks} 个工作任务</span>
        {hasMore && <button disabled={loadingMore} onClick={() => void loadWorks(true, true)}>{loadingMore ? '正在加载…' : '加载更多'}</button>}
      </div>}
    </Card>
    {dialogs}
  </div>
}

export function WorkRow({ work, projects, busy, onOpen, onArchive, onRestore, onDelete, executionLinks = [] }: { executionLinks?: readonly WorkTicketLink[]; work: Work; projects: readonly ProjectLabel[]; busy: boolean; onOpen: () => void; onArchive: () => void; onRestore: () => void; onDelete: () => void }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const archived = !!work.archivedAt
  const archiveBlockers = workArchiveBlockers(work)
  const deleteBlockers = workDeleteBlockers(work)
  const goal = goalText(work)
  const closeMenu = () => setMenuOpen(false)
  return <div className="twb-work-row-wrap" role="listitem">
    <button data-work-row={work.workId} className="twb-work-row" onClick={onOpen} aria-label={`打开工作任务：${work.title}`}>
      <span className="twb-work-row-main">
        <span className="twb-work-row-heading"><strong>{work.title}</strong>{ticketActivityText(executionLinks)&&<span className="twb-muted">工作记录</span>}<WorkStatusBadge status={work.status} />{ticketActivityText(executionLinks)&&<Badge tone="amber">{ticketActivityText(executionLinks)}</Badge>}{work.mainControl && <Badge tone="blue">已交给主控</Badge>}{work.priority !== 'normal' && <WorkPriorityBadge priority={work.priority} />}{archived && <ArchivedBadge />}</span>
        {goal && <span className="twb-work-row-goal">{goal}</span>}
        <span className="twb-work-row-meta">
          <span>{projectText(work, projects)}</span>
          <span>{originText(work)}</span>
          {work.owner && <span>负责人：{work.owner}</span>}
          <span>更新于 {formatTime(work.updatedAt)}</span>
        </span>
      </span>
      <span className="twb-work-row-end"><ArrowRight size={16} /></span>
    </button>
    <details className="twb-more twb-work-row-menu" open={menuOpen} onToggle={event => { if (event.target === event.currentTarget) setMenuOpen(event.currentTarget.open) }}>
      <summary aria-label={`更多操作：${work.title}`} aria-expanded={menuOpen}><MoreHorizontal size={16} /></summary>
      <div className="twb-more-menu">
        {archived
          ? <button disabled={busy} onClick={() => { closeMenu(); onRestore() }}><RotateCcw size={15} />恢复</button>
          : <button disabled={busy || archiveBlockers.length > 0} title={archiveBlockers[0]} onClick={() => { closeMenu(); onArchive() }}><Archive size={15} />归档</button>}
        <button className="twb-danger" disabled={busy || deleteBlockers.length > 0} title={deleteBlockers[0]} onClick={() => { closeMenu(); onDelete() }}><Trash2 size={15} />删除</button>
        {deleteBlockers.length > 0 && <p className="twb-more-reason">{deleteBlockers[0]}</p>}
      </div>
    </details>
  </div>
}

function WorkSourceRevision({ api, work, projects }: {
  api: WorkbenchRemote; work: Work; projects: readonly ProjectLabel[]
}) {
  const { sourceRef: ref, sourceRevision: saved, sourceType, sourceId } = work.origin
  const projectId = ref?.projectId
  const assetId = ref?.assetId
  const field = ref?.assetType === 'requirement' ? 'requirements'
    : ref?.assetType === 'proposal' ? 'proposals' : ref?.assetType === 'defect' ? 'defects' : undefined
  const visible = !!projectId && projects.some(p => p.id === projectId)
    && work.projectLinks.some(link => link.projectId === projectId)
    && (!sourceType || sourceType === ref?.assetType) && (!sourceId || sourceId === assetId)
  const [current, setCurrent] = useState<string | null>()
  useEffect(() => {
    if (!visible || !field || !projectId || !assetId || !saved) return
    let active = true
    const check = async () => {
      try {
        const assets = await value(api.assets(projectId))
        const rows = assets.projectId === projectId ? assets[field].filter(row => row.id === assetId) : []
        const revision = rows.length === 1 ? rows[0].revision : undefined
        if (active) setCurrent(typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 0 ? String(revision) : null)
      } catch {
        if (active) setCurrent(null)
      }
    }
    void check()
    return () => { active = false }
  }, [api, visible, field, projectId, assetId, saved])
  const message = !saved ? '未记录来源修订'
    : !visible || !field || current === null ? '来源修订未核实 · 续接时 ' + saved
    : current === undefined ? '正在核对来源修订…'
    : current === saved ? '来源快照修订一致 · ' + saved
    : '来源已过期 · 修订 ' + saved + ' → ' + current + '，请从最新资产重新发起。'
  return <p className="twb-work-source-revision" role="status">{originText(work)} · {message}</p>
}

export function WorkDetail({ api, services, work, projects, onTransition, onWorkUpdated, refreshToken, planFocus }: { planFocus?: PlanAttentionTarget; refreshToken: number; api: WorkbenchRemote; services?: AgentServices; work: Work; projects: readonly ProjectLabel[]; onTransition: (to: WorkStatus, reason: string) => Promise<void>; onWorkUpdated: (work: Work) => void }) {
  const [target, setTarget] = useState<WorkStatus | ''>('')
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [transitionError, setTransitionError] = useState('')
  const [ticketLinks, setTicketLinks] = useState<WorkTicketLink[]>([])
  const [ticketLinksLoading, setTicketLinksLoading] = useState(false)
  const [ticketLinksError, setTicketLinksError] = useState('')
  const [controlBusy, setControlBusy] = useState(false)
  const [controlError, setControlError] = useState('')
  const [ticketRefresh, setTicketRefresh] = useState(0)
  const [completionGate, setCompletionGate] = useState<WorkCompletionGate>()
  const [completionError, setCompletionError] = useState('')
  const [completionLoading, setCompletionLoading] = useState(true)
  const [completionReload, setCompletionReload] = useState(0)
  const checkCompletion = () => {
    setCompletionGate(undefined); setCompletionError(''); setCompletionLoading(true)
    setCompletionReload(current => current + 1)
  }
  const readOnly = !!work.archivedAt
  useEffect(() => {
    let current = true
    setTicketLinksLoading(true)
    setTicketLinksError('')
    void value(api.listWorkTicketLinks(work.workId)).then(result => {
      if (!current) return
      if (result.some(link => link.workId !== work.workId)) throw new Error('返回的关联任务不属于当前工作')
      setTicketLinks(result)
    }).catch(error => {
      if (current) setTicketLinksError(errorText(error))
    }).finally(() => {
      if (current) setTicketLinksLoading(false)
    })
    return () => { current = false }
  }, [api, work.workId, work.revision, ticketRefresh, refreshToken])
  useEffect(() => {
    let current = true
    setCompletionGate(undefined); setCompletionError('')
    if (readOnly || work.status !== 'in_progress') { setCompletionLoading(false); return }
    setCompletionLoading(true)
    void value(api.getWorkCompletionGate(work.workId)).then(result => {
      if (!current) return
      if (result.workId !== work.workId || result.workRevision !== work.revision) {
        throw new Error('完成条件对应的工作修订不一致，请刷新详情后重试。')
      }
      setCompletionGate(result)
    }).catch(error => {
      if (current) setCompletionError(errorText(error))
    }).finally(() => { if (current) setCompletionLoading(false) })
    return () => { current = false }
  }, [api, work.workId, work.revision, work.status, readOnly, completionReload, refreshToken])
  const eligible = !readOnly && work.status === 'in_progress' && !completionLoading &&
    completionGate?.workId === work.workId && completionGate.workRevision === work.revision &&
    completionGate.canComplete === true && completionGate.blockers.length === 0
  const [area, setArea] = useState('计划')
  const explanation = ['blocked', 'waiting_human', 'failed'].includes(work.status) ? work.statusHistory.at(-1)?.reason : ''
  const next = readOnly ? '恢复工作任务后可继续操作。' : ({
    draft: !work.mainControl && services?.superagentWorkControl ? '交给主控制定计划，核对后再开始工作。' : '确认工作目标和计划后再开始。', ready: '确认执行范围后开始工作。',
    waiting_human: '补充所需信息后恢复执行。', blocked: '先解除阻塞，再恢复执行。',
    failed: '检查运行记录与失败原因，再准备重试。', canceled: '已取消，可查阅历史记录。',
    completed: '已完成，可查看成果和验收记录。',
    in_progress: eligible ? '完成条件已满足，请确认完成。' : '检查计划步骤和成果证据，满足条件后确认完成。',
  })[work.status]
  const actions = transitionTargets[work.status] ?? []
  const heading = workDisplayHeading(work.title, work.goal)
  const goal = heading.goal
  const openControl = async (): Promise<void> => {
    if (!services?.superagentWorkControl || controlBusy) return
    setControlBusy(true)
    setControlError('')
    try {
      await services.superagentWorkControl.open(work.workId)
      const updated = await value(api.getWork(work.workId))
      if (updated?.workId === work.workId) onWorkUpdated(updated)
      else if (updated) throw new Error('主控返回的工作任务与当前任务不一致')
    } catch (error) {
      setControlError(errorText(error))
    } finally {
      setControlBusy(false)
    }
  }
  const openTicket = async (link: WorkTicketLink): Promise<void> => {
    if (!services?.superagentProject) { setControlError('任务单服务未加载，暂时无法打开任务单。'); return }
    try {
      await services.superagentProject.open(link.projectId, link.ticketId)
    } catch (error) {
      setControlError(errorText(error))
    }
  }
  const submitTransition = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!target || !reason.trim() || saving || (target === 'completed' && !eligible)) return
    setSaving(true)
    setTransitionError('')
    try {
      await onTransition(target, reason.trim())
      setTarget('')
      setReason('')
    } catch (error) {
      setTransitionError(errorText(error))
      if (target === 'completed') checkCompletion()
    } finally {
      setSaving(false)
    }
  }
  return <section className="twb-card twb-work-detail">
    <div className="twb-work-detail-heading">
      <div>
        <div className="twb-work-row-heading">{ticketActivityText(ticketLinks)&&<span className="twb-muted">工作记录</span>}<WorkStatusBadge status={work.status} />{ticketActivityText(ticketLinks)&&<Badge tone="amber">{ticketActivityText(ticketLinks)}</Badge>}{(work.priority !== 'normal' || readOnly) && <WorkPriorityBadge priority={work.priority} />}{readOnly && <ArchivedBadge />}</div>
        <h2 title={heading.title !== work.title ? work.title : undefined}>{heading.title}</h2>
        {goal && <p>{goal}</p>}
      </div>
      <div className="twb-inline-actions">
        <button
          className="twb-primary"
          disabled={readOnly || controlBusy || !services?.superagentWorkControl}
          title={!services?.superagentWorkControl ? '智能任务模块未加载，暂时无法打开主控' : undefined}
          onClick={() => { void openControl() }}
        >{controlBusy ? '正在打开主控…' : work.mainControl ? '打开主控' : '交给主控'}</button>
      </div>
    </div>
    <div className="twb-work-next" role="status">
      {explanation && <p><strong>{statusLabels[work.status]}原因</strong> {explanation}</p>}
      <p><strong>下一步</strong> {next}</p>
      {!readOnly && !services?.superagentWorkControl && <small>智能任务模块未加载，暂时无法打开主控。</small>}
    </div>
    {!readOnly && work.mainControl && services?.superagentWorkControl?.scenarioDraft && services.superagentWorkControl.confirmScenarioDraft &&
      <WorkScenarioConfirmation key={work.workId} workId={work.workId} service={services.superagentWorkControl}
        onCreated={() => setTicketRefresh(value => value + 1)} />}
    {controlError && <div className="twb-alert" role="alert"><strong>主控操作未完成</strong><span>{controlError}</span><button onClick={() => setControlError('')}>关闭</button></div>}
    {readOnly && <div className="twb-work-archived-note" role="status">
      <strong>已归档</strong>
      <span>默认列表不显示 · 归档人 {work.archivedBy || 'user'} · {formatTime(work.archivedAt)}{work.archiveReason ? ` · ${work.archiveReason}` : ''}。恢复后可继续操作。</span>
    </div>}
    {work.description && <div className="twb-work-detail-description"><h3>补充说明</h3><p>{work.description}</p></div>}
    <dl className="twb-work-detail-grid">
      <div><dt>负责人</dt><dd>{work.owner || '暂未指定'}</dd></div>
      <div><dt>关联项目</dt><dd>{projectText(work, projects).replace(/^关联项目：/, '')}</dd></div>
      <div><dt>创建时间</dt><dd><Clock3 size={13} />{formatTime(work.createdAt)}</dd></div>
      <div><dt>最近更新</dt><dd><Clock3 size={13} />{formatTime(work.updatedAt)}</dd></div>
      {work.dueAt && <div><dt>期望完成</dt><dd>{formatTime(work.dueAt)}</dd></div>}
    </dl>
    {work.origin.kind === 'project_asset' && <WorkSourceRevision
      key={JSON.stringify([work.workId, work.origin, refreshToken, projects.map(p => p.id), work.projectLinks.map(p => p.projectId)])}
      api={api} work={work} projects={projects}
    />}
    <details className="twb-identity twb-work-identity"><summary>技术信息</summary><dl className="twb-work-detail-meta">
      <div><dt>任务编号</dt><dd><code>{work.workId}</code></dd></div>
      <div><dt>创建人</dt><dd>{work.createdBy}</dd></div>
      <div><dt>修订版本</dt><dd>{work.revision}</dd></div>
      <div><dt>来源</dt><dd>{originText(work)}</dd></div>
      {work.mainControl && <div><dt>主控会话</dt><dd><code>{work.mainControl.sessionId}</code></dd></div>}
      {work.mainControl && <div><dt>主控绑定</dt><dd>{formatTime(work.mainControl.boundAt)}</dd></div>}
    </dl></details>
    <section className="twb-work-detail-description">
      <h3>关联任务单</h3>
      {ticketLinksLoading ? <p className="twb-muted">正在读取任务单关联…</p>
        : ticketLinksError ? <p className="twb-tone-amber" role="status">任务单关联暂不可读取：{ticketLinksError}</p>
        : ticketLinks.length
          ? <div className="twb-object-list">{ticketLinks.map(link => <div className="twb-object" key={link.ticketId}>
            <div className="twb-object-heading"><strong>{link.title || link.ticketId}</strong><small>{link.projectId} · {link.ticketId}</small></div>
            <div className="twb-flags">
              <Badge tone="blue">{ticketStatusLabel(link.status)}</Badge>
              <Badge tone="gray">{ticketStageLabel(link.stage)}</Badge>
              {link.waitingOn && <Badge tone="amber">{ticketWaitingLabel(link.waitingOn)}</Badge>}
            </div>
            <p className="twb-muted">任务单修订 {link.ticketRevision} · {link.matchKind === 'ticket_source' ? '由任务单发起' : link.matchKind === 'work_link' ? '任务单关联到本工作任务' : '共享来源资产匹配'} · 最近更新 {formatTime(link.updatedAt)}</p>
            <button onClick={() => { void openTicket(link) }} disabled={!services?.superagentProject}>打开任务单</button>
          </div>)}</div>
          : <p className="twb-muted">尚未关联任务单。从主控建单后会自动关联。</p>}
    </section>
    {!!work.labels.length && <div className="twb-work-detail-labels"><strong>标签</strong>{work.labels.map(label => <Badge key={label} tone="gray">{label}</Badge>)}</div>}
    {!readOnly && <section className="twb-work-lifecycle">
      <div className="twb-work-lifecycle-heading"><div><h3>手动调整状态</h3><p>状态变更需要填写原因；完成和取消后不能回退。</p></div></div>
      {actions.length
        ? <div className="twb-work-transition-actions">{actions.map(next => <button key={next} className={next === 'canceled' || next === 'failed' ? 'twb-danger' : (next === 'ready' || next === 'in_progress') && !(work.status === 'draft' && !work.mainControl && services?.superagentWorkControl) ? 'twb-primary' : ''} onClick={() => { setTarget(next); setReason(''); setTransitionError('') }}>{transitionActionLabels[next] || `转为${transitionLabels[next]}`}</button>)}</div>
        : <p className="twb-work-no-actions">{work.status === 'completed' ? '此工作任务已完成，状态不可再次修改。' : work.status === 'canceled' ? '此工作任务已取消，状态不可再次修改。' : '当前状态没有可执行的状态动作。'}</p>}
      {work.status === 'in_progress' && <div className="twb-work-gate-note">
        <p>完成需通过计划、步骤及证据门禁，执行成功不等于工作完成。</p>
        {completionLoading ? <p role="status">正在检查完成条件…</p>
          : completionError ? <p role="alert">完成条件读取失败：{completionError}</p>
          : eligible ? <p role="status">当前修订满足完成条件，可确认完成。</p>
          : completionGate?.workRevision === work.revision && completionGate.blockers.length
            ? <ul>{completionGate.blockers.map((item, i) => <li key={i}>{item.stepId && work.steps.find(step => step.stepId === item.stepId)?.title ? `${work.steps.find(step => step.stepId === item.stepId)?.title}：` : ''}{completionBlockerLabels[item.code.replace(/^WORK_COMPLETION_/, '')] || errorText(item.message)}</li>)}</ul>
            : <p role="status">完成条件暂不可用，不能确认完成。</p>}
        <div className="twb-inline-actions">
          <button type="button" disabled={completionLoading || saving} onClick={checkCompletion}>重新检查完成条件</button>
          <button type="button" className="twb-primary" disabled={!eligible || saving} onClick={() => { setTarget('completed'); setReason(''); setTransitionError('') }}>完成工作任务</button>
        </div>
      </div>}
      {target && <WorkReasonDialog className="twb-work-transition-dialog" titleId="twb-work-transition-title"
        title={transitionActionLabels[target] || '转为' + transitionLabels[target]} reason={reason} saving={saving} blocked={target === 'completed' && !eligible}
        placeholder={target === 'blocked' ? '说明阻塞原因，以及需要什么条件才能解除。' : target === 'waiting_human' ? '说明需要你补充的信息或作出的决定。' : target === 'canceled' ? '说明取消原因。' : '说明为什么可以进行这次状态变更。'}
        error={transitionError} onReason={setReason} onClose={() => setTarget('')} onSubmit={submitTransition} onClearError={() => setTransitionError('')}><div className="twb-work-transition-change"><span>{statusLabels[work.status]}</span><ArrowRight size={15} /><WorkStatusBadge status={target} /></div></WorkReasonDialog>}
    </section>}
    <div role="group" aria-label="工作详情分区" className="twb-switcher">
      {['计划', '运行', '成果', '设计'].map(label => <button type="button" key={label}
        aria-pressed={area === label} onClick={() => setArea(label)}>{label}</button>)}
    </div>
    <div hidden={area !== '计划'} aria-label="计划" role="region">
    <WorkPlanSection api={api} work={work} focusTarget={planFocus} readOnly={readOnly} onWorkUpdated={onWorkUpdated} refreshToken={refreshToken + ticketRefresh} />
    </div>
    <div hidden={area !== '运行'} aria-label="运行" role="region">
    {ticketActivityText(ticketLinks)&&<p className="twb-muted" role="status">工作记录状态与关联任务单执行状态分别保留。任务单执行记录请打开上方关联任务单或在 Agent 中心 · 执行记录查看；下方仅是本 Work 自身的执行账。</p>}
    <WorkRunSection api={api} work={work} readOnly={readOnly} onWorkUpdated={onWorkUpdated} />
    </div>
    <div hidden={area !== '成果'} aria-label="成果" role="region">
    <WorkArtifactSection api={api} work={work} readOnly={readOnly} onWorkUpdated={onWorkUpdated} />
    </div>
    <div hidden={area !== '设计'} aria-label="设计" role="region">
    <WorkUiDesignSection api={api} work={work} readOnly={readOnly} onWorkUpdated={onWorkUpdated} />
    </div>
    <details className="twb-work-history">
      <summary className="twb-work-history-heading"><h3>状态历史</h3><span>{work.statusHistory.length} 条记录</span></summary>
      <ol>{[...work.statusHistory].reverse().map(entry => <li key={entry.eventId}>
        <div className="twb-work-history-route">{entry.from ? statusLabels[entry.from] : '创建'}<ArrowRight size={13} /><WorkStatusBadge status={entry.to} /></div>
        <p>{entry.reason}</p>
        <small>{formatTime(entry.changedAt)} · {entry.changedBy} · v{entry.revision}</small>
      </li>)}</ol>
    </details>
  </section>
}
