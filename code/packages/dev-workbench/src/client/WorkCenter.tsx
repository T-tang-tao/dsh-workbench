import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Clock3, Plus, RefreshCw, Search, X } from 'lucide-react'
import type { Work, WorkPriority, WorkStatus } from '../shared/api.js'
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
      {detail && <WorkDetail work={detail} />}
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

function WorkDetail({ work }: { work: Work }) {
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
    {!!work.labels.length && <div className="twb-work-detail-labels"><strong>标签</strong>{work.labels.map(label => <Badge key={label} tone="gray">{label}</Badge>)}</div>}
    <div className="twb-work-detail-footnote">当前版本只展示 Work 自身数据。计划步骤、执行记录、成果和项目关联将在后续 Backlog 增量中接入。</div>
  </section>
}
