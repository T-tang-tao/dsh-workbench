import React, { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Activity, Bot, Bug, CheckCircle2, Clock3, FileText, Gauge, ListChecks, Plus, RefreshCw, Search, Settings2, TriangleAlert } from 'lucide-react'
import type { AssetSummary, CockpitProjectRow, CockpitSummary, CockpitTodo, TaskView } from '../../shared/api.js'
import type { SectionId } from '../navigation.js'
import { Badge, Empty, Hint, Loading, Metric, Priority, Status, formatTime, statusTone, type ModuleProps, type Tone } from '../ui.js'
import { pendingTodos, TICKET_TODO_SOURCE } from './collab.js'
import { createAgentCenterStore } from './agentCenter/agentCenterStore.js'
import { CurrentProjectOverview } from './CurrentProjectOverview.js'
import { projectPendingCounts, runtimeOverviewCounts } from './agentCenter/runtime-canvas-model.js'

/** 运行中的任务状态。 */
const ACTIVE = new Set(['queued', 'starting', 'running', 'cancelling'])
/** 待办来源对应的子页。 */
export const TODO_SECTION: Record<string, SectionId> = { feedback: 'feedback', defect: 'defects', proposal: 'proposals', cases: 'cases', ticket: 'cockpit' }
/** 待办来源对应的列表视图。 */
export const TODO_VIEW: Record<string, string> = { feedback: 'feedback', defect: 'defects', proposal: 'proposals', cases: 'functional', ticket: 'cockpit' }
const TODO_STATUS: Record<string, string> = { pending: '待处理', open: '待处理', new: '新建', reopened: '重新打开', draft: '草稿', accepted: '已采纳', 'in-progress': '处理中', confirmed: '已确认' }

function todoStatus(value: string): string { return TODO_STATUS[value.trim().toLowerCase()] || value || '未知状态' }

/** REQ-006：去处理的可测交互与禁用态渲染契约。 */
export async function openTicketTodo(todo: CockpitTodo, deps: {
  accessible: (projectId: string) => boolean
  selectProject: (projectId: string) => Promise<unknown>
  open: (projectId: string, ticketId: string) => Promise<void>
  fail: (message: string) => void
}): Promise<void> {
  if (!deps.accessible(todo.projectId)) { deps.fail('该任务所属项目当前不可访问，可能已被移除或超出权限范围。'); return }
  await deps.selectProject(todo.projectId)
  if (!deps.accessible(todo.projectId)) { deps.fail("该任务所属项目已不可访问，请刷新后重试。"); return }
  await deps.open(todo.projectId, todo.id)
}

const assetActions: Record<CockpitTodo['source'], string> = {
  feedback: '查看问题', defect: '查看缺陷', proposal: '审阅方案', cases: '查看用例',
}

export function TicketTodoButton({ todo, accessible, onOpen }: {
  todo: CockpitTodo & { actionLabel?: string }
  accessible: boolean
  onOpen: () => void
}) {
  const action = String(todo.source) === TICKET_TODO_SOURCE ? todo.actionLabel || '查看任务' : assetActions[todo.source] || '查看来源'
  return <div className="twb-todo-action">
    <button type="button" disabled={!accessible} aria-label={`${action}：${todo.title || todo.id}`} onClick={onOpen}>{action}</button>
    {!accessible && <small>所属项目不可访问</small>}
  </div>
}

/** 来源缺失时显示「暂不可用」。 */
function Unknown({ title }: { title?: string }) { return <span className="twb-muted" title={title}>暂不可用</span> }

function metricTone(value: number | null | undefined, tone: Tone): Tone { return value === null || value === undefined ? 'gray' : value > 0 ? tone : 'gray' }

function progressCell(summary: AssetSummary | null, open: (destination: SectionId) => void, enabled: boolean): React.ReactNode {
  if (!summary) return <span className="twb-muted">项目数据读取失败，进度未知</span>
  const covered = Math.max(0, Math.min(summary.coveredRequirements, summary.requirements))
  return <div className="twb-project-digest" aria-label="项目摘要">
    <button type="button" disabled={!enabled} title="需求覆盖（基线口径，草稿不计入）" aria-label={`需求覆盖（基线口径，草稿不计入）：${summary.requirements ? covered + ' / ' + summary.requirements : '暂无基线'}`} onClick={() => open('requirements')}>
      <span>需求覆盖</span><strong>{summary.requirements ? covered + ' / ' + summary.requirements : '暂无基线'}</strong>
      {summary.requirements > 0 && <progress aria-label="基线需求覆盖（不含草稿）" value={covered} max={summary.requirements} />}
    </button>
    <button type="button" disabled={!enabled} onClick={() => open('cases')}>
      <span>功能用例</span><strong>{summary.functionalCases} 条</strong>
      <small>{summary.pendingReviews === undefined ? '评审状态未读取' : summary.pendingReviews + ' 条待评审'}</small>
    </button>
    <button type="button" disabled={!enabled} onClick={() => open('defects')}>
      <span>未关闭缺陷</span><strong>{summary.openDefects} 个</strong>
      {summary.highRiskUncovered > 0 && <small>{summary.highRiskUncovered} 条高风险需求未覆盖</small>}
    </button>
  </div>
}

function riskCell(project: CockpitProjectRow): React.ReactNode {
  return <div className="twb-flags">
    {!project.summary ? (project.errors.length
      ? <div className="twb-cockpit-errors">{project.errors.map((message, index) => <small className="twb-tone-amber" key={index}>{message}</small>)}</div>
      : <Unknown />) : project.risks.length
      ? project.risks.map((risk, index) => <Badge key={index} tone="amber"><TriangleAlert size={12} />{risk}</Badge>)
      : <span className="twb-muted">无已知风险</span>}
    {/* 数据提示要能展开看到原文：只计数等于死数字，读屏和鼠标都拿不到内容。 */}
    {!!project.warnings.length && <details className="twb-asset-warnings"><summary title={project.warnings.join('；')}>{project.warnings.length} 条数据提示</summary>{project.warnings.map((message, index) => <p key={index}>{message}</p>)}</details>}
  </div>
}

/** 角色只做默认过滤，不构成权限：任何角色都能打开全部记录。 */
export type Role = 'all' | 'product' | 'dev' | 'qa' | 'delivery'
export const ROLE_LABELS: Record<Role, string> = { all: '全部', product: '产品', dev: '研发', qa: '测试', delivery: '交付' }
const ROLE_SOURCES: Record<Role, readonly string[]> = { all: [], product: ['feedback'], dev: ['proposal'], qa: ['defect', 'cases'], delivery: [] }
const ROLE_KEY = 'dsh.workbench.cockpit.role'

export function isRole(value: string | null | undefined): value is Role { return value === 'all' || value === 'product' || value === 'dev' || value === 'qa' || value === 'delivery' }

/** 读上次选的角色；localStorage 不可用时退回「全部」，不影响页面。 */
export function readRole(): Role {
  try { const value = globalThis.localStorage?.getItem(ROLE_KEY); return isRole(value) ? value : 'all' } catch { return 'all' }
}

export function writeRole(role: Role): void {
  try { globalThis.localStorage?.setItem(ROLE_KEY, role) } catch { /* 无痕模式或禁用存储时只是不记住，不影响筛选 */ }
}

/** 按角色过滤待办来源；交付没有独立来源，返回空数组由页面说明原因。 */
export function todosForRole(todos: readonly CockpitTodo[], role: Role): readonly CockpitTodo[] {
  if (role === 'all') return todos
  const sources = ROLE_SOURCES[role]
  return todos.filter(todo => String(todo.source) === TICKET_TODO_SOURCE || sources.includes(todo.source))
}

/** 「我负责的」三张卡的取值口径：没有独立台账的指标不回退到别的角色数据。 */
function roleMetrics(summary: CockpitSummary | undefined, role: Role): { label: string; value: number | null | undefined; note: string; tone: Tone }[] {
  const value = (key: keyof CockpitSummary): number | null | undefined => summary?.[key] as number | null | undefined
  if (role === 'product') return [
    { label: '基线需求', value: value('requirements'), note: '草稿不计入', tone: 'blue' },
    { label: '待处理问题', value: value('openFeedback'), note: '等你判断或排期', tone: 'amber' },
    { label: '高风险未覆盖', value: value('highRiskUncovered'), note: '需要补需求或用例', tone: 'red' },
  ]
  if (role === 'dev') return [
    { label: '待处理方案', value: value('openProposals'), note: '等你评审或定稿', tone: 'amber' },
    { label: '未关闭缺陷', value: value('openDefects'), note: '影响开发范围', tone: 'red' },
    { label: '高风险未覆盖', value: value('highRiskUncovered'), note: '设计前就要对齐', tone: 'amber' },
  ]
  if (role === 'qa') return [
    { label: '待评审用例', value: value('pendingReviews'), note: '等你确认', tone: 'amber' },
    { label: '未关闭缺陷', value: value('openDefects'), note: '待回归或修复', tone: 'red' },
    { label: '高风险未覆盖', value: value('highRiskUncovered'), note: '用例缺口', tone: 'red' },
  ]
  if (role === 'delivery') return [
    { label: '未关闭缺陷', value: value('openDefects'), note: '上线前的回归风险', tone: 'red' },
    { label: '高风险未覆盖', value: value('highRiskUncovered'), note: '决定是否放行', tone: 'amber' },
    { label: '待处理事项', value: value('pending'), note: '含其他域未收口的事', tone: 'amber' },
  ]
  return [
    { label: '基线需求', value: value('requirements'), note: '草稿不计入', tone: 'blue' },
    { label: '功能用例', value: value('functionalCases'), note: '已落盘', tone: 'blue' },
    { label: '未关闭缺陷', value: value('openDefects'), note: '全部项目合计', tone: 'red' },
  ]
}

/** From either overview or My Work, select the exact owning project before opening the record. */
function openCockpitTodo(todo: CockpitTodo, {store,navigate,services}: Pick<ModuleProps,'store'|'navigate'|'services'>): void {
    const accessible = (projectId: string) => !!store.getSnapshot().workspace?.projects.some(project => project.id === projectId)
    const superagentProjects = services?.superagentProject
    if (String(todo.source) === TICKET_TODO_SOURCE) {
      if (!superagentProjects) { store.fail('任务服务暂不可用，无法打开看板。'); return }
      void openTicketTodo(todo, {
        accessible: id => !!store.getSnapshot().workspace?.projects.some(project => project.id === id),
        selectProject: id => store.selectProject(id),
        open: async (projectId, ticketId) => {
          if (store.getSnapshot().filters.projectId !== projectId) { store.fail('项目切换未完成，请重试。'); return }
          store.openAgentCenter(projectId, ticketId)
          navigate('agent-center')
        },
        fail: message => store.fail(message),
      })
      return
    }
    const section = TODO_SECTION[todo.source]
    const view = TODO_VIEW[todo.source]
    if (!section || !view) { store.fail(`暂不支持从待我决定打开来源为「${todo.sourceLabel || todo.source}」的事项。`); return }
    if (!accessible(todo.projectId)) { store.fail('该事项所属项目当前不可访问，可能已被移除或超出权限范围。'); return }
    void store.selectProject(todo.projectId).then(() => {
      const snapshot = store.getSnapshot()
      if (snapshot.filters.projectId !== todo.projectId || !snapshot.workspace?.projects.some(project => project.id === todo.projectId)) {
        store.fail('项目已变化或不可访问，请重新选择待办。')
        return
      }
      if (todo.source === 'cases') { store.setCaseTab('functional'); store.setViewFilter(view, { query: '', module: '', status: 'pending-review', priority: '' }) }
      else store.setViewFilter(view, { query: todo.id, module: '', status: '', priority: '' })
      navigate(section)
    })
}

/** 待我决定：先回答「现在要做什么」，再给正在跑的任务与角色指标。 */
function MyWork({ store, state, navigate, services }: Pick<ModuleProps, 'store' | 'state' | 'navigate' | 'services'>) {
  const [role, setRole] = useState<Role>(readRole)
  useEffect(() => { if (!store.getSnapshot().cockpit) void store.loadCockpit() }, [store])
  useEffect(() => { if (!store.getSnapshot().tasks) void store.loadTasks() }, [store])
  const cockpit = state.cockpit
  const summary = cockpit?.summary
  const projects = cockpit?.projects || []
  const tasks = state.tasks
  const loading = state.loading.includes('cockpit')
  const taskLoading = state.loading.includes('tasks')
  const [ticketRead, setTicketRead] = useState<{ key: string; status: 'loading' | 'ready' | 'error'; inputs: import('./collab.js').PendingTicketInput[] }>({ key: '', status: 'loading', inputs: [] })
  const [ticketRefresh, refreshTickets] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  const accessible = (projectId: string): boolean => !!state.workspace?.projects.some(project => project.id === projectId)
  const superagentProjects = services?.superagentProject
  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') setNow(Date.now()) }, 60000)
    return () => window.clearInterval(timer)
  }, [])
  const ticketReadKey = `${cockpit?.generatedAt ?? ''}:${projects.map(project => project.id).join('|')}:${ticketRefresh}`
  const ticketAvailable = !!superagentProjects?.workflow
  const ticketReady = projects.length === 0 || (ticketAvailable && ticketRead.key === ticketReadKey && ticketRead.status === 'ready')
  const ticketError = projects.length > 0 && ticketAvailable && ticketRead.key === ticketReadKey && ticketRead.status === 'error'
  const ticketLoading = !ticketReady && ticketAvailable && !ticketError
  useEffect(() => {
    if (!superagentProjects?.workflow || !cockpit || !projects.length) return
    let cancelled = false
    setTicketRead({ key: ticketReadKey, status: 'loading', inputs: [] })
    void Promise.all(projects.map(project => superagentProjects.workflow!(project.id)))
      .then(groups => {
        if (!cancelled) setTicketRead({ key: ticketReadKey, status: 'ready', inputs: groups.flat() })
      })
      .catch(() => { if (!cancelled) setTicketRead({ key: ticketReadKey, status: 'error', inputs: [] }) })
    return () => { cancelled = true }
  }, [ticketReadKey, superagentProjects])
  const ticketTodos = useMemo(() => pendingTodos(ticketReady && ticketRead.key === ticketReadKey ? ticketRead.inputs : [], now, id => projects.find(project => project.id === id)?.name || id), [ticketRead, ticketReadKey, ticketReady, now, projects])
  const mine = useMemo(() => [...todosForRole(cockpit?.todos || [], role), ...ticketTodos], [cockpit, role, ticketTodos])
  // 首页只给最靠前的五条：再多就变成第二张台账表，用户又要在列表里找重点。
  const [showAll, setShowAll] = useState(false)
  const groups = [
    { label: '需决策', rows: mine.filter(item => !['等你启动', '等你恢复'].includes(item.module || '') && !['FAILED', 'BLOCKED', 'PAUSED'].includes(item.status)) },
    { label: '待启动', rows: mine.filter(item => item.module === '等你启动' && !['FAILED', 'BLOCKED', 'PAUSED'].includes(item.status)) },
    { label: '异常与恢复', rows: mine.filter(item => item.module === '等你恢复' || ['FAILED', 'BLOCKED', 'PAUSED'].includes(item.status)) },
  ]
  const running = (tasks || []).filter(task => ACTIVE.has(task.status)).slice(0, 5)
  const projectName = (projectId: string): string => state.workspace?.projects.find(project => project.id === projectId)?.name || projects.find(project => project.id === projectId)?.name || projectId

  const openTodo = (todo: CockpitTodo) => openCockpitTodo(todo, { store, navigate, services })

  const reload = (): void => {
    if (loading) return
    const previousGeneratedAt = cockpit?.generatedAt
    void store.loadCockpit().then(() => {
      if (store.getSnapshot().cockpit?.generatedAt === previousGeneratedAt) refreshTickets(value => value + 1)
    })
    if (!tasks || taskLoading === false) void store.loadTasks(true)
  }

  return <div className="twb-module twb-cockpit">
    {/* 页头已经有标题与副标题，这里只放角色筛选与项目动作，避免同一屏出现两次「我的工作」。 */}
    <section className="twb-project-overview" aria-label="待我决定">
      <div className="twb-section-head">
        <label className="twb-inline-actions twb-cockpit-role-filter"><span>工作类别</span>
          <select aria-label="按工作类别筛选" value={role} onChange={event => { const next = event.target.value as Role; setRole(next); writeRole(next) }}>
            {(Object.keys(ROLE_LABELS) as Role[]).map(item => <option key={item} value={item}>{ROLE_LABELS[item]}</option>)}
          </select>
        </label>
        <div className="twb-flags">
          <button className="twb-primary" onClick={() => store.openProjectInit()}><Plus size={14} />新建 / 接入项目</button>
          <button onClick={() => navigate('config')}><Settings2 size={14} />项目设置</button>
        </div>
      </div>
    </section>

    {!cockpit
      ? <section className="twb-card">{loading ? <Loading label="正在汇总可访问项目…" /> : <Empty title="未能读取全局概览" action={<button onClick={() => { void store.loadCockpit() }}>重试汇总</button>}><p>{state.error ? '读取失败，请重试。' : '请先在项目配置中选择项目数据目录。'}</p></Empty>}</section>
      : <>
        {!!cockpit.errors.length && <div className="twb-alert" role="alert"><strong>部分项目无法读取</strong><span>{cockpit.errors.join('；')}</span><button aria-label="重新汇总" onClick={reload}>重试</button></div>}
        {ticketError && <div className="twb-alert" role="alert"><strong>任务快照读取失败，待决区暂不可信</strong><button aria-label="重试任务快照" onClick={reload}>重试</button></div>}
        {!!cockpit.warnings.length && <details className="twb-asset-warnings"><summary>概览提示 ({cockpit.warnings.length})</summary>{cockpit.warnings.map((message, index) => <p key={index}>{message}</p>)}</details>}
        {!!cockpit.ignoredProjectIds.length && <details className="twb-asset-warnings"><summary>已跳过部分无法访问的项目</summary><code>{cockpit.ignoredProjectIds.join('、')}</code></details>}

        <section className="twb-card" aria-label="等我决定">
          <div className="twb-section-head">
            <div><h2>待处理事项 <span className="twb-muted">({ticketReady ? mine.length : `已读取 ${mine.length}`})</span></h2></div>
            <div className="twb-flags"><span className="twb-muted">数据更新 {formatTime(cockpit.generatedAt)}</span><button disabled={loading} aria-busy={loading || undefined} onClick={reload}><RefreshCw size={14} className={loading ? 'twb-spin' : undefined} />{loading ? '正在汇总…' : '重新汇总'}</button></div>
          </div>
          {!ticketReady && !ticketError && <p className="twb-muted" role="status">{ticketLoading ? '正在读取任务单…' : '任务单服务暂不可用，仅显示已读取资产事项。'}</p>}
          {!ticketReady && !mine.length ? null : role === 'delivery' && !ticketTodos.length
            ? <Empty title="交付角色没有独立待办来源" action={<button onClick={() => navigate('projects')}>看项目总览的风险</button>}><p>上线前要看的未关闭缺陷与高风险未覆盖在「项目总览」的风险列；代码变更在「交付」域。</p></Empty>
            : !mine.length
              ? <Empty title={role === 'all' ? '目前没有待处理事项' : `没有属于「${ROLE_LABELS[role]}」的待处理事项`}><p>当前没有需要处理的问题、缺陷、方案或待评审用例。</p></Empty>
              : <>
                {groups.filter(group => group.rows.length).map(group => <section className="twb-todo-group" key={group.label}>
                <h3>{group.label} · {group.rows.length}</h3>
                <ul className="twb-action-list">{(showAll ? group.rows : group.rows.slice(0, 5)).map(todo => <li key={`${todo.projectId}:${todo.source}:${todo.id}`}>
                  <div className="twb-action-main">
                    <div className="twb-action-title"><strong>{todo.title || '未命名事项'}</strong><Badge tone="gray">{todo.sourceLabel || todo.source}</Badge>{todo.priority ? <Priority value={todo.priority} /> : null}</div>
                    <div className="twb-action-meta"><span>{projectName(todo.projectId)}</span>{todo.module && <span>{todo.module}</span>}<span>{String(todo.source) === TICKET_TODO_SOURCE ? <Status value={todo.status} namespace="ticket" /> : <Badge tone={statusTone(todo.status)}>{todoStatus(todo.status)}</Badge>}</span>{todo.at && <span className="twb-source">{todo.atLabel ? `${todo.atLabel} ` : ''}{todo.at}</span>}</div>
                  </div>
                  <TicketTodoButton todo={todo} accessible={accessible(todo.projectId)} onOpen={() => openTodo(todo)} />
                </li>)}</ul>
                </section>)}
                {groups.some(group => group.rows.length > 5) && <button type="button" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>{showAll ? '收起待办' : '展开全部待办'}</button>}
              </>}
        </section>

        <details className="twb-card twb-running-summary" aria-label="正在跑">
          <summary>正在跑 · {tasks === undefined ? '待确认' : running.length}</summary>
          <div className="twb-section-head">
            <div><h2><Bot size={18} />正在跑 ({running.length})</h2></div>
            <div className="twb-flags"><button disabled={taskLoading} aria-busy={taskLoading || undefined} onClick={() => { void store.loadTasks(true) }}><RefreshCw size={14} className={taskLoading ? 'twb-spin' : undefined} />{taskLoading ? '正在读取…' : '刷新任务'}</button><button onClick={() => navigate('records')}>全部执行记录</button></div>
          </div>
          {tasks === undefined
            ? <p className="twb-muted">{taskLoading ? '正在读取任务…' : '执行记录暂不可用，请重试。'}</p>
            : !running.length
              ? <Empty title="没有正在跑的 Agent 任务"><p>从「测试执行」或「工作任务」发起任务后，可在这里看进度。</p></Empty>
              : <div className="twb-table-scroll"><table><thead><tr><th>任务</th><th>项目</th><th>状态</th><th>操作</th></tr></thead><tbody>{running.map((task: TaskView) => <tr key={task.taskId}>
                <td><strong>{task.suite || 'Agent 任务'}</strong><small className="twb-muted">{task.env}</small></td>
                <td>{projectName(task.projectId)}</td>
                <td><Status value={task.status} namespace="execution" /></td>
                <td><button aria-label={`查看执行记录：${task.suite || task.taskId}`} onClick={() => navigate('records')}>查看</button></td>
              </tr>)}</tbody></table></div>}
        </details>

        <section className="twb-card" aria-label="我负责的">
          <div className="twb-section-head"><div><h2><Gauge size={18} />我负责的 · {ROLE_LABELS[role]}</h2></div></div>
          <section className="twb-overview">{roleMetrics(summary, role).map(item => <Metric key={item.label} label={item.label} value={item.value === null || item.value === undefined ? <Unknown /> : item.value} note={item.note} tone={metricTone(item.value, item.tone)} />)}</section>
        </section>
      </>}
  </div>
}

/** 项目总览：跨项目汇总。单项目细节从这一页下钻到项目档案。 */
export function ProjectOverview({ store, state, navigate, services }: ModuleProps) {
  const [query, setQuery] = useState('')
  useEffect(() => { if (!store.getSnapshot().cockpit) void store.loadCockpit() }, [store])
  const agentService = services?.agentCenter
  const workspaceRoot = state.workspace?.workspaceRoot
  const runtimeStore = useMemo(() => createAgentCenterStore(agentService), [agentService, workspaceRoot])
  const getRuntime = useCallback(() => runtimeStore.snapshot(), [runtimeStore])
  const runtime = useSyncExternalStore(runtimeStore.subscribe, getRuntime, getRuntime)
  useEffect(() => {
    if (!workspaceRoot || !agentService) return
    void runtimeStore.connect()
    const interval = setInterval(() => { void runtimeStore.loadOverview() }, 15000)
    return () => { clearInterval(interval); runtimeStore.dispose() }
  }, [workspaceRoot, agentService, runtimeStore])
  const cockpit = state.cockpit
  const summary = cockpit?.summary
  const projects = cockpit?.projects || []
  const loading = state.loading.includes('cockpit')
  const counts = cockpit && runtime.overviewUpdatedAt && !runtime.overviewError && !runtime.overviewStale
    ? runtimeOverviewCounts(runtime.summaries, projects.map(row => row.id)) : null
  const pending = projectPendingCounts(runtime.summaries, projects, Boolean(runtime.overviewUpdatedAt && !runtime.overviewError && !runtime.overviewStale))
  const freshRuntime = Boolean(runtime.overviewUpdatedAt && !runtime.overviewError && !runtime.overviewStale)
  const running = projects.length === 0 ? 0 : counts?.running ?? null
  const transitioning = counts?.queued ?? 0
  const completed = projects.length === 0 ? 0 : counts === null ? null : new Set(runtime.summaries.flatMap(row =>
    projects.some(project => project.id === row.project.id) && row.board && !row.error && !row.stale
      ? row.board.tickets.filter(item => item.ticket.projectId === row.project.id && item.ticket.status === 'COMPLETED').map(item => `${row.project.id}:${item.ticket.ticketId}`)
      : [])).size
  const overviewTodos = useMemo(() => {
    const assets = cockpit?.todos ?? []
    const tickets = freshRuntime ? pendingTodos(runtime.summaries.flatMap(row =>
      projects.some(project => project.id === row.project.id) && row.board && !row.error && !row.stale
        ? row.board.tickets.filter(item => item.ticket.projectId === row.project.id).map(({ticket,pendingApprovals}) => ({ticketId:ticket.ticketId,projectId:ticket.projectId,title:ticket.title,status:ticket.status,waitingOn:ticket.waitingOn,pendingApprovals,updatedAt:ticket.updatedAt}))
        : []),Date.now(),id=>projects.find(project=>project.id===id)?.name || id) : []
    return Array.from(new Map([...assets,...tickets].map(todo=>[`${todo.projectId}:${todo.source}:${todo.id}`,todo])).values())
  },[cockpit,projects,runtime.summaries,freshRuntime])
  const accessible = (projectId: string): boolean => !!state.workspace?.projects.some(project => project.id === projectId)
  const current = projects.find(project => project.id === state.filters.projectId && accessible(project.id))
  const runtimeRow = current && runtime.summaries.find(row => row.project.id === current.id)
  const currentReadError = Boolean(runtime.overviewError || runtime.overviewStale || runtimeRow?.error || runtimeRow?.stale)
  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    if (!keyword) return projects
    return projects.filter(project => `${project.id} ${project.name} ${project.path}`.toLowerCase().includes(keyword))
  }, [projects, query])

  /** 进入项目：先切项目上下文，再落到产品生命线；项目不可访问时不切，避免上下文错位。 */
  const enterProject = (projectId: string, destination: SectionId = 'overview'): void => {
    if (!accessible(projectId)) { store.fail('该项目当前不可访问，可能已被移除或超出权限范围。'); return }
    const enter = (): void => { if (store.getSnapshot().project?.project.id === projectId) navigate(destination) }
    if (store.getSnapshot().filters.projectId === projectId) { enter(); return }
    void store.selectProject(projectId).then(enter)
  }
  const reload = (): void => {
    if (!loading) void store.loadCockpit()
    if (workspaceRoot && agentService) void runtimeStore.loadOverview()
  }

  if (!cockpit) return <div className="twb-module twb-cockpit">{loading ? <Loading label="正在汇总可访问项目…" /> : <section className="twb-card"><Empty title="未能读取全局概览" action={<button onClick={() => { void store.loadCockpit() }}>重试汇总</button>}><p>{state.error ? '读取失败，请重试。' : '请先在项目配置中选择项目数据目录。'}</p></Empty></section>}</div>

  return <div className="twb-module twb-cockpit">
    <section className="twb-prototype-overview" aria-label="项目总览">
      <div className="twb-prototype-overview-toolbar" aria-label="项目总览操作">
        <span className="twb-muted">全部项目 · {summary?.projects ?? projects.length} 个项目</span>
        <div className="twb-overview-refresh"><span className="twb-muted">数据更新 {formatTime(cockpit.generatedAt)}</span><button disabled={loading} aria-busy={loading || undefined} onClick={reload} aria-label="重新汇总"><RefreshCw size={14} className={loading ? 'twb-spin' : undefined} />{loading ? '正在汇总…' : '刷新'}</button>
          <details className="twb-more"><summary>更多</summary><div className="twb-more-menu"><button onClick={() => navigate('home')}>回工作入口</button><button onClick={() => store.openProjectInit()}>新建项目</button><button onClick={() => store.openProjectAttach()}>接入已有项目</button></div></details>
        </div>
      </div>
      <section className="twb-prototype-overview-metrics" aria-label="全局指标">
        <button type="button" className="twb-prototype-stat" aria-label="查看待办" onClick={() => navigate('cockpit')}><span className="twb-prototype-stat-icon"><Clock3 size={19} aria-hidden /></span><span className="twb-prototype-stat-body"><span>待我决定</span><strong>{pending.total === null ? <Unknown title="任务单待处理状态暂不可用" /> : pending.total}</strong><small>{pending.total === null ? (runtime.overviewLoading ? '正在汇总资产和任务单' : '资产或任务单待处理状态暂不可用') : '资产事项与待处理任务单'}</small></span></button>
        <button type="button" className="twb-prototype-stat" aria-label="查看运行总览" onClick={() => navigate('agent-center')}><span className="twb-prototype-stat-icon"><Activity size={19} aria-hidden /></span><span className="twb-prototype-stat-body"><span>进行中</span><strong>{running === null ? (runtime.overviewLoading ? '读取中…' : <Unknown title="未能读取完整的 Agent 运行总览。" />) : running}</strong><small>{running === null ? (runtime.overviewLoading ? '正在读取运行总览' : '运行状态暂不可用') : transitioning ? `另有 ${transitioning} 项等待执行` : '与 Agent 中心运行总览一致'}</small></span></button>
        <div className="twb-prototype-stat" role="group" aria-label="已完成任务单"><span className="twb-prototype-stat-icon"><CheckCircle2 size={19} aria-hidden /></span><span className="twb-prototype-stat-body"><span>已完成任务单</span><strong>{completed === null ? <Unknown title="任务单完成状态暂不可用" /> : completed}</strong><small>仅统计已完成，不含取消</small></span></div>
      </section>
    </section>

    <section className="twb-card twb-prototype-overview-pending" aria-label="待我决定预览">
      <div className="twb-section-head"><h2>待我决定</h2><button type="button" onClick={() => navigate('cockpit')}>查看全部待办</button></div>
      {pending.total === null && <p className="twb-muted" role="status">只显示已读取的事项，完整待办数量暂不可用。</p>}
      {!overviewTodos.length ? (pending.total === 0 ? <Empty title="目前没有待处理事项" /> : <p className="twb-muted">暂无可展示的已读取事项</p>) : <ul className="twb-prototype-todo-list">{overviewTodos.slice(0,5).map(todo => <li key={`${todo.projectId}:${todo.source}:${todo.id}`}><span className="twb-prototype-todo-icon">{todo.source === 'defect' ? <Bug size={18} aria-hidden /> : todo.source === 'cases' ? <ListChecks size={18} aria-hidden /> : String(todo.source) === TICKET_TODO_SOURCE ? <Bot size={18} aria-hidden /> : <FileText size={18} aria-hidden />}</span><div className="twb-prototype-todo-main"><strong>{todo.title || '未命名事项'}</strong><span>{todo.projectName || projects.find(project=>project.id===todo.projectId)?.name || todo.projectId} · {todo.sourceLabel || todo.source}{todo.module ? ` · ${todo.module}` : ''}</span></div><span className="twb-prototype-todo-status">{todoStatus(todo.status)}</span><TicketTodoButton todo={todo} accessible={accessible(todo.projectId)} onOpen={() => openCockpitTodo(todo,{store,navigate,services})}/></li>)}</ul>}
    </section>

    {!!cockpit.errors.length && <div className="twb-alert" role="alert"><strong>部分项目无法读取</strong><span>{cockpit.errors.join('；')}</span><button aria-label="重新汇总" onClick={reload}>重试</button></div>}
    {!!cockpit.warnings.length && <details className="twb-asset-warnings"><summary>概览提示 ({cockpit.warnings.length})</summary>{cockpit.warnings.map((message, index) => <p key={index}>{message}</p>)}</details>}

    <section className="twb-card" aria-label="项目状态">
      <div className="twb-section-head">
        <div><h2>项目状态 ({filtered.length})<Hint text="点项目名旁的「项目信息」可查看项目路径与编号。" /></h2></div>
        <label className="twb-search twb-cockpit-search"><Search size={15} /><input aria-label="搜索项目" placeholder="搜索项目名称或编号" value={query} onChange={event => setQuery(event.target.value)} /></label>
      </div>
      {!projects.length
        ? <Empty title="没有可展示的项目" action={<><button disabled={!state.workspace?.configured} onClick={() => store.openProjectInit()}>新建项目</button><button disabled={!state.workspace?.configured} onClick={() => store.openProjectAttach()}>接入已有项目</button></>}><p>新建项目或接入已有项目后重新汇总。</p></Empty>
        : !filtered.length
          ? <Empty title="没有匹配的项目"><p>换个关键词试试，或清空搜索框查看全部项目。</p></Empty>
          : <div className="twb-table-scroll"><table><thead><tr><th>项目</th><th className="twb-project-digest-column">关键进度</th><th>待处理</th><th>风险提示</th><th>操作</th></tr></thead><tbody>{filtered.map(project => <tr key={project.id}>
            <td><strong>{project.name || '未命名项目'}</strong><details className="twb-identity"><summary>项目信息</summary><code>{project.id}</code><code>{project.path}</code></details></td>
            <td>{progressCell(project.summary, destination => enterProject(project.id, destination), accessible(project.id))}</td>
            <td>{pending.byProject.get(project.id) ?? <Unknown title="资产或任务单待处理状态暂不可用" />}</td>
            <td>{riskCell(project.id === state.filters.projectId && state.assets?.warnings.length
              ? { ...project, warnings: [...new Set([...project.warnings, ...state.assets.warnings])] }
              : project)}</td>
            <td><div className="twb-inline-actions"><button aria-label={`进入项目：${project.name || project.id}`} disabled={!accessible(project.id)} onClick={() => enterProject(project.id)}>进入项目</button></div></td>
          </tr>)}</tbody></table></div>}
    </section>
    {current && <details className="twb-acceptance" key={current.id}>
      <summary>查看当前项目验收与证据 · {current.name || current.id}</summary>
    {current && <CurrentProjectOverview key={current.id} projectId={current.id} name={current.name}
      board={runtime.overviewUpdatedAt && !currentReadError ? runtimeRow?.board : undefined}
      checkedAt={runtime.overviewUpdatedAt} loading={runtime.overviewLoading} readError={currentReadError} onOpen={ticketId => {
        if (store.getSnapshot().filters.projectId !== current.id || !store.getSnapshot().workspace?.projects.some(project => project.id === current.id)) return
        store.openAgentCenter(current.id, ticketId)
        navigate('agent-center')
      }} />}
    </details>}
  </div>
}

/** 待我决定：先给「现在要做什么」，项目细节从项目总览下钻。 */
export function Cockpit(props: ModuleProps) {
  return <MyWork store={props.store} state={props.state} navigate={props.navigate} services={props.services} />
}
