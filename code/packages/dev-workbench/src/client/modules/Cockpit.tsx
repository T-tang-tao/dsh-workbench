import React, { useEffect, useMemo, useState } from 'react'
import { Bot, FolderKanban, LayoutDashboard, RefreshCw, Search, TriangleAlert } from 'lucide-react'
import type { AssetSummary, CockpitProjectRow, CockpitTodo, TaskView } from '../../shared/api.js'
import type { SectionId } from '../navigation.js'
import { Badge, Empty, Loading, Metric, Priority, Status, statusTone, type ModuleProps, type Tone } from '../ui.js'

/** 与 runtime/dev_workbench/cockpit.py 的待办谓词保持一致：这些状态才算「运行中」。 */
const ACTIVE = new Set(['queued', 'starting', 'running', 'cancelling'])
/** 待办来源 → 目标子页。key 必须与 runtime/dev_workbench/cockpit.py 的 SOURCE_LABELS 取值（feedback/defect/proposal/cases）一致。 */
export const TODO_SECTION: Record<string, SectionId> = { feedback: 'feedback', defect: 'defects', proposal: 'proposals', cases: 'cases' }
/** 列表页的筛选视图 key，与各模块自身使用的 viewFilter 名称一致（缺陷页是 defects，用例页是 functional）。 */
export const TODO_VIEW: Record<string, string> = { feedback: 'feedback', defect: 'defects', proposal: 'proposals', cases: 'functional' }
const TODO_STATUS: Record<string, string> = { pending: '待处理', open: '待处理', new: '新建', reopened: '重新打开', analyzing: '分析中', draft: '草稿', accepted: '已采纳', 'in-progress': '处理中', confirmed: '已确认' }

function todoStatus(value: string): string { return TODO_STATUS[value.trim().toLowerCase()] || value || '未登记状态' }

/** 未知口径显示「暂不可用」，与真实 0 严格区分；未知不参与任何加法。 */
function Unknown({ title }: { title?: string }) { return <span className="twb-muted" title={title}>暂不可用</span> }

function metricTone(value: number | null | undefined, tone: Tone): Tone { return value === null || value === undefined ? 'gray' : value > 0 ? tone : 'gray' }

function progressCell(summary: AssetSummary | null): React.ReactNode {
  if (!summary) return <span className="twb-muted">资产读取失败，进度未知</span>
  return <div className="twb-cockpit-progress">
    <span>需求 <b>{summary.requirements}</b> 条，已覆盖 <b>{summary.coveredRequirements}</b> 条</span>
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
    {!!project.warnings.length && <small className="twb-muted">{project.warnings.length} 条资产提示</small>}
  </div>
}

/**
 * 工作驾驶舱：工作区级只读汇总。所有数字来自 runtime cockpit operation，未知口径显示「暂不可用」，
 * 只有真实接入的数据才出现；本页不写任何业务台账，只做展示与跳转，跳转前先设置项目上下文。
 */
export function Cockpit({ store, state, navigate }: ModuleProps) {
  const [query, setQuery] = useState('')
  // 只在没有快照时自动汇总：切走再回来不重复触发约 1 秒的全项目读取，显式刷新由页面按钮提供。
  useEffect(() => { if (!store.getSnapshot().cockpit) void store.loadCockpit() }, [store])
  useEffect(() => { if (!store.getSnapshot().tasks) void store.loadTasks() }, [store])
  const cockpit = state.cockpit
  const summary = cockpit?.summary
  const projects = cockpit?.projects || []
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

  /** 进入项目概览：必须先 selectProject 设置项目上下文，再切换子页。 */
  const enterProject = (projectId: string, section: SectionId = 'overview'): void => {
    if (!accessible(projectId)) { store.fail(`项目 ${projectId} 当前不在工作区可访问范围内，无法进入；请确认它未被移除或超出权限范围。`); return }
    void store.selectProject(projectId).then(() => navigate(section))
  }

  /** 待办深链：来源页只支持列表筛选，因此先把筛选条件收敛到该条记录，再切到对应子页。 */
  const openTodo = (todo: CockpitTodo): void => {
    const section = TODO_SECTION[todo.source]
    const view = TODO_VIEW[todo.source]
    if (!section || !view) { store.fail(`暂不支持从驾驶舱打开来源为「${todo.sourceLabel || todo.source}」的事项。`); return }
    if (!accessible(todo.projectId)) { store.fail(`事项 ${todo.id} 所属项目 ${todo.projectName} 当前不可访问，可能已被移除或超出权限范围。`); return }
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

  if (!cockpit) return <div className="twb-module twb-cockpit">
    {loading ? <Loading label="正在汇总全部可访问项目…" /> : <section className="twb-card"><Empty title="未能读取工作驾驶舱数据" action={<button onClick={() => { void store.loadCockpit() }}>重试汇总</button>}><p>{state.error ? '宿主返回了错误，详见页面顶部提示；也可以直接重试汇总。' : '工作区汇总尚未读取成功。工作区未配置时请先在「项目配置」中选择含 DEV_WORKSPACE.yaml 的资产工作区。'}</p></Empty></section>}
  </div>

  const running = tasks ? tasks.filter(task => ACTIVE.has(task.status)).length : null
  const completed = tasks ? tasks.filter(task => task.status === 'completed').length : null
  const failed = tasks ? tasks.filter(task => task.status === 'failed' || task.status === 'cleanup-failed' || task.status === 'interrupted').length : null
  const recent: readonly TaskView[] = tasks ? tasks.slice(0, 5) : []

  return <div className="twb-module twb-cockpit">
    <section className="twb-project-overview" aria-label="全局概览">
      <div className="twb-section-head">
        <h2><LayoutDashboard size={18} />全局概览</h2>
        <div className="twb-flags">
          <span className="twb-muted">数据更新 {cockpit.generatedAt} · 覆盖 {projects.length} 个可访问项目</span>
          <button disabled={loading} onClick={reload}><RefreshCw size={14} className={loading ? 'twb-spin' : undefined} />{loading ? '正在汇总…' : '重新汇总'}</button>
        </div>
      </div>
      <section className="twb-overview" aria-label="全局指标">
        <Metric label="项目总数" value={projects.length} note="当前工作区内已登记并启用的项目" tone="blue" />
        <Metric label="活跃项目数" value={summary?.activeProjects === null || summary?.activeProjects === undefined ? <Unknown /> : summary.activeProjects} note={summary?.activeProjects === null || summary?.activeProjects === undefined ? '项目清单暂无生命周期字段，未虚构统计' : '来自项目清单的生命周期状态'} />
        <Metric label="待处理事项数" value={summary?.pending === null || summary?.pending === undefined ? <Unknown /> : summary.pending} note={summary?.pending === null || summary?.pending === undefined ? '存在项目读取失败，合计不可用' : '跨项目未完成事项合计，与下方列表一致'} tone={metricTone(summary?.pending, 'amber')} />
        <Metric label="运行中 Agent 任务" value={running === null ? <Unknown /> : running} note={running === null ? '任务账尚未读取' : `任务账共 ${tasks?.length || 0} 条，只含当前工作区`} tone={metricTone(running, 'blue')} />
      </section>
      <section className="twb-overview twb-cockpit-risks" aria-label="风险概览">
        <Metric label="高风险需求未覆盖" value={summary?.highRiskUncovered === null || summary?.highRiskUncovered === undefined ? <Unknown /> : summary.highRiskUncovered} note="高风险需求与其未覆盖验收标准之和" tone={metricTone(summary?.highRiskUncovered, 'red')} />
        <Metric label="未关闭缺陷" value={summary?.openDefects === null || summary?.openDefects === undefined ? <Unknown /> : summary.openDefects} note="各项目缺陷台账中未关闭的条目" tone={metricTone(summary?.openDefects, 'red')} />
        <Metric label="待评审功能用例" value={summary?.pendingReviews === null || summary?.pendingReviews === undefined ? <Unknown /> : summary.pendingReviews} note="功能用例尚未经工程师评审" tone={metricTone(summary?.pendingReviews, 'amber')} />
        <Metric label="打开的问题反馈" value={summary?.openFeedback === null || summary?.openFeedback === undefined ? <Unknown /> : summary.openFeedback} note="待处理或分析中的反馈" tone={metricTone(summary?.openFeedback, 'amber')} />
      </section>
    </section>

    {!!cockpit.errors.length && <div className="twb-alert" role="alert"><strong>部分项目无法读取</strong><span>{cockpit.errors.join('；')}</span><button aria-label="重新汇总" onClick={reload}>重试</button></div>}
    {!!cockpit.warnings.length && <details className="twb-asset-warnings"><summary>驾驶舱提示 ({cockpit.warnings.length})</summary>{cockpit.warnings.map((message, index) => <p key={index}>{message}</p>)}</details>}
    {!!cockpit.ignoredProjectIds.length && <p className="twb-hint" role="status">已跳过未登记项目：{cockpit.ignoredProjectIds.join('、')}</p>}

    <section className="twb-card" aria-label="项目状态">
      <div className="twb-section-head">
        <div><h2><FolderKanban size={18} />项目状态 ({filtered.length})</h2><p className="twb-muted">点击「进入项目」按当前项目上下文打开该项目概览；驾驶舱不提供多选混合计算。</p></div>
        <label className="twb-search twb-cockpit-search"><Search size={15} /><input aria-label="搜索项目" placeholder="搜索项目名称或 ID" value={query} onChange={event => setQuery(event.target.value)} /></label>
      </div>
      {!projects.length
        ? <Empty title="没有可展示的项目" action={<button disabled={!state.workspace?.configured} onClick={() => store.openProjectDialog('create')}>新建项目</button>}><p>当前工作区没有已登记且启用的项目。可以在工作区中创建项目，或接入已有项目后重新汇总。</p></Empty>
        : !filtered.length
          ? <Empty title="没有匹配的项目"><p>换个关键词试试，或清空搜索框查看全部项目。</p></Empty>
          : <div className="twb-table-scroll"><table><thead><tr><th>项目</th><th>项目状态</th><th>关键进度</th><th>待处理</th><th>风险提示</th><th>操作</th></tr></thead><tbody>{filtered.map(project => <tr key={project.id}>
            <td><strong>{project.name || project.id}</strong><code>{project.id}</code><small className="twb-muted">{project.path}</small></td>
            <td><Unknown title="TEST_PROJECT.yaml 没有生命周期或归档字段" /><small className="twb-muted">项目清单未提供状态字段</small></td>
            <td>{progressCell(project.summary)}</td>
            <td>{project.pending === null ? <Unknown /> : project.pending}</td>
            <td>{riskCell(project)}</td>
            <td><div className="twb-inline-actions"><button disabled={!accessible(project.id)} onClick={() => enterProject(project.id)}>进入项目</button></div></td>
          </tr>)}</tbody></table></div>}
    </section>

    <section className="twb-card" aria-label="待处理事项">
      <div className="twb-section-head">
        <div><h2><TriangleAlert size={18} />待处理事项 ({todos.length})</h2><p className="twb-muted">只汇总各模块已有台账中的可识别待办，点击后进入来源记录；记录已删除或权限变更时目标列表会显示空状态。</p></div>
      </div>
      {!todos.length
        ? <Empty title="目前没有待处理事项"><p>当前工作区内没有需要处理的问题反馈、缺陷、方案或待评审用例。</p></Empty>
        : <div className="twb-table-scroll"><table><thead><tr><th>事项</th><th>来源模块</th><th>所属项目</th><th>状态</th><th>优先级</th><th>更新时间</th><th>操作</th></tr></thead><tbody>{todos.map(todo => <tr key={`${todo.projectId}:${todo.id}`}>
          <td><button className="twb-link" onClick={() => openTodo(todo)}>{todo.title || todo.id}</button><code>{todo.id}</code>{todo.module && <small className="twb-muted">模块 · {todo.module}</small>}</td>
          <td><Badge tone="gray">{todo.sourceLabel || todo.source}</Badge></td>
          <td>{todo.projectName || todo.projectId}<code>{todo.projectId}</code></td>
          <td><Badge tone={statusTone(todo.status)}>{todoStatus(todo.status)}</Badge></td>
          <td>{todo.priority ? <Priority value={todo.priority} /> : <span className="twb-muted">来源未登记</span>}</td>
          <td>{todo.at ? <span className="twb-source">{todo.atLabel ? `${todo.atLabel} ` : ''}{todo.at}</span> : <span className="twb-muted">来源未提供时间</span>}</td>
          <td><div className="twb-inline-actions"><button disabled={!accessible(todo.projectId)} onClick={() => openTodo(todo)}>打开记录</button></div></td>
        </tr>)}</tbody></table></div>}
    </section>

    <section className="twb-card" aria-label="Agent 执行概况">
      <div className="twb-section-head">
        <div><h2><Bot size={18} />Agent 执行概况</h2><p className="twb-muted">数据来自工作台任务账，只含当前工作区；完成不等于有效通过，结论以归档证据为准。</p></div>
        <div className="twb-flags">
          <button disabled={taskLoading} onClick={() => { void store.loadTasks(true) }}><RefreshCw size={14} className={taskLoading ? 'twb-spin' : undefined} />刷新任务账</button>
          <button onClick={() => navigate('agents')}>查看执行记录</button>
        </div>
      </div>
      {tasks === undefined
        ? <p className="twb-muted">{taskLoading ? '正在读取任务账…' : '任务账暂不可用：尚未读取成功，可点击「刷新任务账」重试。'}</p>
        : !tasks.length
          ? <Empty title="暂无 Agent 执行记录"><p>工作台还没有提交过受管任务；需要执行时从「测试管理 → 测试执行」启动，完成后回到这里查看概况。</p></Empty>
          : <>
            <div className="twb-overview twb-cockpit-agent-metrics">
              <Metric label="运行中" value={running} note="排队、启动中、运行中与取消中的任务" tone={metricTone(running, 'blue')} />
              <Metric label="已完成" value={completed} note="任务账状态为 completed，仍需核对有效通过" tone="green" />
              <Metric label="失败或中断" value={failed} note="失败、清理失败与已中断，需人工确认" tone={metricTone(failed, 'red')} />
            </div>
            <div className="twb-table-scroll"><table><thead><tr><th>任务</th><th>项目</th><th>状态</th><th>创建时间</th><th>操作</th></tr></thead><tbody>{recent.map(task => <tr key={task.taskId}>
              <td><code>{task.taskId.slice(0, 8)}</code><small className="twb-muted">{task.runId}</small></td>
              <td>{task.projectId}</td>
              <td><Status value={task.status} />{task.effectivePass && <span className="twb-muted"> · 有效通过</span>}</td>
              <td><span className="twb-source">{task.createdAt}</span></td>
              <td><button onClick={() => navigate('agents')}>查看执行记录</button></td>
            </tr>)}</tbody></table></div>
            <p className="twb-hint">仅展示最近 {recent.length} 条；完整任务账、宿主会话与证据在「Agent 执行记录」与「测试执行 → 历史运行」。</p>
          </>}
    </section>
  </div>
}
