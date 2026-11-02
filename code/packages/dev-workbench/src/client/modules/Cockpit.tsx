import React, { useEffect, useMemo, useState } from 'react'
import { Bot, FolderKanban, Gauge, LayoutDashboard, Plus, RefreshCw, Search, Settings2, TriangleAlert } from 'lucide-react'
import type { AssetSummary, CockpitProjectRow, CockpitTodo, TaskView } from '../../shared/api.js'
import type { SectionId } from '../navigation.js'
import { Badge, Empty, Loading, Metric, Priority, Status, statusTone, type ModuleProps, type Tone } from '../ui.js'
import { Dashboard } from './Dashboard.js'

/** 运行中的任务状态。 */
const ACTIVE = new Set(['queued', 'starting', 'running', 'cancelling'])
/** 待办来源对应的子页。 */
export const TODO_SECTION: Record<string, SectionId> = { feedback: 'feedback', defect: 'defects', proposal: 'proposals', cases: 'cases' }
/** 待办来源对应的列表视图。 */
export const TODO_VIEW: Record<string, string> = { feedback: 'feedback', defect: 'defects', proposal: 'proposals', cases: 'functional' }
const TODO_STATUS: Record<string, string> = { pending: '待处理', open: '待处理', new: '新建', reopened: '重新打开', analyzing: '分析中', draft: '草稿', accepted: '已采纳', 'in-progress': '处理中', confirmed: '已确认' }

function todoStatus(value: string): string { return TODO_STATUS[value.trim().toLowerCase()] || value || '未知状态' }

/** 来源缺失时显示「暂不可用」。 */
function Unknown({ title }: { title?: string }) { return <span className="twb-muted" title={title}>暂不可用</span> }

function metricTone(value: number | null | undefined, tone: Tone): Tone { return value === null || value === undefined ? 'gray' : value > 0 ? tone : 'gray' }

function progressCell(summary: AssetSummary | null): React.ReactNode {
  if (!summary) return <span className="twb-muted">项目数据读取失败，进度未知</span>
  return <div className="twb-cockpit-progress">
    {/* 口径写在行内：草稿需求不进基线分母，否则「需求 0 条」会被读成需求没有落盘。 */}
    <span>需求 <b>{summary.requirements}</b> 条（基线口径，草稿不计入），已覆盖 <b>{summary.coveredRequirements}</b> 条</span>
    <span>功能用例 <b>{summary.functionalCases}</b> 条，待评审 {summary.pendingReviews === undefined ? <Unknown /> : <b>{summary.pendingReviews}</b>}</span>
    <span>高风险未覆盖 <b>{summary.highRiskUncovered}</b> 项，未关闭缺陷 <b>{summary.openDefects}</b> 个</span>
  </div>
}

function riskCell(project: CockpitProjectRow): React.ReactNode {
  if (!project.summary) {
    return project.errors.length
      ? <div className="twb-cockpit-errors">{project.errors.map((message, index) => <small className="twb-tone-amber" key={index}>{message}</small>)}</div>
      : <Unknown />
  }
  return <div className="twb-flags">
    {project.risks.length
      ? project.risks.map((risk, index) => <Badge key={index} tone="amber"><TriangleAlert size={12} />{risk}</Badge>)
      : <span className="twb-muted">无已知风险</span>}
    {/* 数据提示要能展开看到原文：只计数等于死数字，读屏和鼠标都拿不到内容。 */}
    {!!project.warnings.length && <details className="twb-asset-warnings"><summary title={project.warnings.join('；')}>{project.warnings.length} 条数据提示</summary>{project.warnings.map((message, index) => <p key={index}>{message}</p>)}</details>}
  </div>
}

/** 全部项目范围：跨项目汇总。 */
function GlobalScope({ store, state, navigate, onEnter }: Pick<ModuleProps, 'store' | 'state' | 'navigate'> & { onEnter: (projectId: string) => void }) {
  const [query, setQuery] = useState('')
  // 没有快照时自动汇总；单项目范围不触发全项目读取。
  useEffect(() => { if (!store.getSnapshot().cockpit) void store.loadCockpit() }, [store])
  useEffect(() => { if (!store.getSnapshot().tasks) void store.loadTasks() }, [store])
  const cockpit = state.cockpit
  const summary = cockpit?.summary
  const projects = cockpit?.projects || []
  // 三处数字同源：后端 summary.projects 就是可访问项目数，projects 行与它一致。
  const projectCount = summary?.projects ?? projects.length
  const todos = cockpit?.todos || []
  const tasks = state.tasks
  const loading = state.loading.includes('cockpit')
  const taskLoading = state.loading.includes('tasks')
  const accessible = (projectId: string): boolean => !!state.workspace?.projects.some(project => project.id === projectId)
  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    if (!keyword) return projects
    return projects.filter(project => `${project.id} ${project.name} ${project.path}`.toLowerCase().includes(keyword))
  }, [projects, query])

  /** 打开待办对应的来源记录。 */
  const openTodo = (todo: CockpitTodo): void => {
    const section = TODO_SECTION[todo.source]
    const view = TODO_VIEW[todo.source]
    if (!section || !view) { store.fail(`暂不支持从驾驶舱打开来源为「${todo.sourceLabel || todo.source}」的事项。`); return }
    if (!accessible(todo.projectId)) { store.fail('该事项所属项目当前不可访问，可能已被移除或超出权限范围。'); return }
    void store.selectProject(todo.projectId).then(() => {
      if (todo.source === 'cases') { store.setCaseTab('functional'); store.setViewFilter(view, { query: '', module: '', status: 'pending-review', priority: '' }) }
      else store.setViewFilter(view, { query: todo.id, module: '', status: '', priority: '' })
      navigate(section)
    })
  }

  const reload = (): void => {
    if (loading) return
    void store.loadCockpit()
    if (!tasks || taskLoading === false) void store.loadTasks(true)
  }

  if (!cockpit) return <div className="twb-cockpit-global">
    {loading ? <Loading label="正在汇总可访问项目…" /> : <section className="twb-card"><Empty title="未能读取全局概览" action={<button onClick={() => { void store.loadCockpit() }}>重试汇总</button>}><p>{state.error ? '读取失败，请重试。' : '请先在项目配置中选择项目数据目录。'}</p></Empty></section>}
  </div>

  const running = tasks ? tasks.filter(task => ACTIVE.has(task.status)).length : null
  const completed = tasks ? tasks.filter(task => task.status === 'completed').length : null
  const failed = tasks ? tasks.filter(task => task.status === 'failed' || task.status === 'cleanup-failed' || task.status === 'interrupted').length : null
  const recent: readonly TaskView[] = tasks ? tasks.slice(0, 5) : []

  return <div className="twb-cockpit-global">
    <section className="twb-project-overview" aria-label="全局概览">
      <div className="twb-section-head">
        <h2><Gauge size={18} />全局概览</h2>
        <div className="twb-flags">
          <span className="twb-muted">数据更新 {cockpit.generatedAt} · 覆盖 {projectCount} 个可访问项目</span>
          <button disabled={loading} aria-busy={loading || undefined} onClick={reload}><RefreshCw size={14} className={loading ? 'twb-spin' : undefined} />{loading ? '正在汇总…' : '重新汇总'}</button>
        </div>
      </div>
      <section className="twb-overview" aria-label="全局指标">
        <Metric label="项目总数" value={projectCount} note="当前可访问项目" tone="blue" />
        <Metric label="待处理事项数" value={summary?.pending === null || summary?.pending === undefined ? <Unknown /> : summary.pending} note={summary?.pending === null || summary?.pending === undefined ? '未读取' : '待处理'} tone={metricTone(summary?.pending, 'amber')} />
        <Metric label="运行中 Agent 任务" value={running === null ? <Unknown /> : running} note={running === null ? '未读取' : '任务运行中'} tone={metricTone(running, 'blue')} />
      </section>
    </section>
    <section className="twb-card" aria-label="风险概览">
      <div className="twb-section-head"><div><h2><TriangleAlert size={17} />风险概览</h2></div></div>
      <section className="twb-overview twb-cockpit-risks">
        <Metric label="高风险需求未覆盖" value={summary?.highRiskUncovered === null || summary?.highRiskUncovered === undefined ? <Unknown /> : summary.highRiskUncovered} note="高风险、未覆盖" tone={metricTone(summary?.highRiskUncovered, 'red')} />
        <Metric label="未关闭缺陷" value={summary?.openDefects === null || summary?.openDefects === undefined ? <Unknown /> : summary.openDefects} note="待处理" tone={metricTone(summary?.openDefects, 'red')} />
        <Metric label="待评审功能用例" value={summary?.pendingReviews === null || summary?.pendingReviews === undefined ? <Unknown /> : summary.pendingReviews} note="待评审" tone={metricTone(summary?.pendingReviews, 'amber')} />
        <Metric label="打开的问题反馈" value={summary?.openFeedback === null || summary?.openFeedback === undefined ? <Unknown /> : summary.openFeedback} note="待处理或分析中" tone={metricTone(summary?.openFeedback, 'amber')} />
      </section>
    </section>

    {!!cockpit.errors.length && <div className="twb-alert" role="alert"><strong>部分项目无法读取</strong><span>{cockpit.errors.join('；')}</span><button aria-label="重新汇总" onClick={reload}>重试</button></div>}
    {!!cockpit.warnings.length && <details className="twb-asset-warnings"><summary>概览提示 ({cockpit.warnings.length})</summary>{cockpit.warnings.map((message, index) => <p key={index}>{message}</p>)}</details>}
    {!!cockpit.ignoredProjectIds.length && <details className="twb-asset-warnings"><summary>已跳过部分无法访问的项目</summary><code>{cockpit.ignoredProjectIds.join('、')}</code></details>}

    <section className="twb-card" aria-label="项目状态">
      <div className="twb-section-head">
        <div><h2><FolderKanban size={18} />项目状态 ({filtered.length})</h2></div>
        <label className="twb-search twb-cockpit-search"><Search size={15} /><input aria-label="搜索项目" placeholder="搜索项目名称或编号" value={query} onChange={event => setQuery(event.target.value)} /></label>
      </div>
      {!projects.length
        ? <Empty title="没有可展示的项目" action={<button disabled={!state.workspace?.configured} onClick={() => store.openProjectInit()}>新建项目</button>}><p>新建项目或接入已有项目后重新汇总。</p></Empty>
        : !filtered.length
          ? <Empty title="没有匹配的项目"><p>换个关键词试试，或清空搜索框查看全部项目。</p></Empty>
          : <div className="twb-table-scroll"><table><thead><tr><th>项目</th><th>关键进度</th><th>待处理</th><th>风险提示</th><th>操作</th></tr></thead><tbody>{filtered.map(project => <tr key={project.id}>
            <td><strong>{project.name || '未命名项目'}</strong><details className="twb-identity"><summary>项目信息</summary><code>{project.id}</code><code>{project.path}</code></details></td>
            <td>{progressCell(project.summary)}</td>
            <td>{project.pending === null ? <Unknown /> : project.pending}</td>
            <td>{riskCell(project)}</td>
            <td><div className="twb-inline-actions"><button aria-label={`只看此项目：${project.name || project.id}`} disabled={!accessible(project.id)} onClick={() => onEnter(project.id)}>只看此项目</button></div></td>
          </tr>)}</tbody></table></div>}
    </section>

    <section className="twb-card" aria-label="待处理事项">
      <div className="twb-section-head">
        <div><h2><TriangleAlert size={18} />待处理事项 ({todos.length})</h2></div>
      </div>
      {!todos.length
        ? <Empty title="目前没有待处理事项"><p>当前没有需要处理的问题反馈、缺陷、方案或待评审用例。</p></Empty>
        : <div className="twb-table-scroll"><table><thead><tr><th>事项</th><th>来源模块</th><th>所属项目</th><th>状态</th><th>优先级</th><th>更新时间</th><th>操作</th></tr></thead><tbody>{todos.map(todo => <tr key={`${todo.projectId}:${todo.id}`}>
          <td><button className="twb-link" onClick={() => openTodo(todo)}>{todo.title || '未命名事项'}</button><details className="twb-identity"><summary>事项信息</summary><code>{todo.id}</code>{todo.module && <code>{todo.module}</code>}</details></td>
          <td><Badge tone="gray">{todo.sourceLabel || todo.source}</Badge></td>
          <td><span>{todo.projectName || '未关联项目'}</span><details className="twb-identity"><summary>项目信息</summary><code>{todo.projectId}</code></details></td>
          <td><Badge tone={statusTone(todo.status)}>{todoStatus(todo.status)}</Badge></td>
          <td>{todo.priority ? <Priority value={todo.priority} /> : <span className="twb-muted">未填写优先级</span>}</td>
          <td>{todo.at ? <span className="twb-source">{todo.atLabel ? `${todo.atLabel} ` : ''}{todo.at}</span> : <span className="twb-muted">暂无更新时间</span>}</td>
          <td><div className="twb-inline-actions"><button aria-label={`打开记录：${todo.title || todo.id}`} disabled={!accessible(todo.projectId)} onClick={() => openTodo(todo)}>打开记录</button></div></td>
        </tr>)}</tbody></table></div>}
    </section>

    <section className="twb-card" aria-label="Agent 执行概况">
      <div className="twb-section-head">
        <div><h2><Bot size={18} />Agent 执行概况</h2></div>
        <div className="twb-flags">
          <button disabled={taskLoading} aria-busy={taskLoading || undefined} onClick={() => { void store.loadTasks(true) }}><RefreshCw size={14} className={taskLoading ? 'twb-spin' : undefined} />{taskLoading ? '正在读取…' : '刷新任务'}</button>
          <button onClick={() => navigate('agents')}>查看执行记录</button>
        </div>
      </div>
      {tasks === undefined
        ? <p className="twb-muted">{taskLoading ? '正在读取任务…' : '执行记录暂不可用，请重试。'}</p>
        : !tasks.length
          ? <Empty title="暂无 Agent 执行记录"><p>从「测试执行」启动任务后，可在这里查看进度。</p></Empty>
          : <>
            <div className="twb-overview twb-cockpit-agent-metrics">
              <Metric label="运行中" value={running} note="进行中的任务" tone={metricTone(running, 'blue')} />
              <Metric label="已完成" value={completed} note="结果以实际执行与产物为准" tone="green" />
              <Metric label="失败或中断" value={failed} note="需人工确认" tone={metricTone(failed, 'red')} />
            </div>
            <div className="twb-table-scroll"><table><thead><tr><th>任务</th><th>项目</th><th>状态</th><th>创建时间</th><th>操作</th></tr></thead><tbody>{recent.map(task => <tr key={task.taskId}>
              <td><strong>{task.suite || 'Agent 任务'}</strong><small className="twb-muted">{task.env}</small><details className="twb-identity"><summary>任务信息</summary><code>{task.taskId}</code><code>{task.runId}</code></details></td>
              <td>{state.workspace?.projects.find(project => project.id === task.projectId)?.name || projects.find(project => project.id === task.projectId)?.name || '未关联项目'}</td>
              <td><Status value={task.status} />{task.effectivePass && <span className="twb-muted"> · 有效通过</span>}</td>
              <td><span className="twb-source">{task.createdAt}</span></td>
              <td><button aria-label={`查看执行记录：${task.suite || task.taskId}`} onClick={() => navigate('agents')}>查看执行记录</button></td>
            </tr>)}</tbody></table></div>
            <p className="twb-hint">最近 {recent.length} 条。完整记录见「Agent 执行记录」。</p>
          </>}
    </section>
  </div>
}

/** 工作驾驶舱：以「总览范围」在跨项目汇总与单项目总览之间切换。 */
export function Cockpit({ store, state, navigate }: ModuleProps) {
  const projects = state.workspace?.projects || []
  const [scope, setScope] = useState('all')
  // 项目被移除或工作区切换后，失效的范围回到全部项目。
  useEffect(() => {
    if (scope === 'all') return
    if (!projects.some(project => project.id === scope)) setScope('all')
  }, [projects, scope])
  const current = scope === 'all' || projects.some(project => project.id === scope) ? scope : 'all'
  const active = projects.find(project => project.id === current)
  /** 切换总览范围：选中项目时同步设置全局项目上下文。 */
  const choose = (value: string): void => {
    if (value === current) return
    if (value === 'all') { setScope('all'); return }
    if (!projects.some(project => project.id === value)) { store.fail('该项目当前不可访问，可能已被移除或超出权限范围。'); return }
    setScope(value)
    if (store.getSnapshot().filters.projectId !== value) void store.selectProject(value)
  }
  return <div className="twb-module twb-cockpit">
    <section className="twb-project-overview twb-cockpit-scope" aria-label="总览范围">
      <div className="twb-section-head">
        <div>
          <h2><LayoutDashboard size={18} />总览范围</h2>
          <p className="twb-muted">{current === 'all' ? `跨项目汇总 ${projects.length} 个可访问项目` : `只看 ${active?.name || active?.id}，其他页面同步切到该项目`}</p>
        </div>
        <div className="twb-flags">
          <button className="twb-primary" onClick={() => store.openProjectInit()}><Plus size={14} />新建 / 接入项目</button>
          <button onClick={() => navigate('config')}><Settings2 size={14} />项目设置</button>
          <label className="twb-project-select"><span>范围</span><select aria-label="总览范围" value={current} disabled={!projects.length} onChange={event => choose(event.target.value)}>
            <option value="all">全部项目（{projects.length}）</option>
            {projects.map(project => <option key={project.id} value={project.id}>{project.name || project.id}</option>)}
          </select></label>
        </div>
      </div>
    </section>
    {current === 'all'
      ? <GlobalScope store={store} state={state} navigate={navigate} onEnter={choose} />
      : <Dashboard store={store} state={state} navigate={navigate} />}
  </div>
}
