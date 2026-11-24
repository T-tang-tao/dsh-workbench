import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Bot, ChevronDown, ChevronRight, LayoutGrid, List, RefreshCw } from 'lucide-react'
import type { AgentCenterBoard } from '../agentCenter.js'
import {
  FLEET_BUCKET_LABEL, FLEET_HINT, FLEET_PROJECT_LIMIT, fleetGraph, fleetProjects, fleetTotals,
  type FleetProjectView, type FleetTaskView,
} from '../fleetView.js'
import { AUTONOMY_OPTIONS } from '../../superagent/client/policy.js'
import { Card, Empty, Hint, Loading, formatTime, type ModuleProps } from '../ui.js'
import { FleetCanvas } from './FleetCanvas.js'

/**
 * 全局看板（Agent 中心 · 工作区级页面，只读）。
 *
 * 把每个项目的 SuperAgent 看板汇到一页：项目摘要 + 任务卡 + 选中任务的阶段协作图。
 * 不提供启动/审核/重试/验收——驱动 Ticket 的动作只在项目看板里做，这里只负责汇总与跳转。
 */

type Loadable =
  | { status: 'absent'; rows?: AgentCenterBoard[] }
  | { status: 'loading'; rows?: AgentCenterBoard[] }
  | { status: 'ready'; rows: AgentCenterBoard[] }
  | { status: 'error'; rows?: AgentCenterBoard[]; error: string }

const autonomyLabel = (value: string | undefined): string =>
  AUTONOMY_OPTIONS.find(option => option.value === value)?.label ?? (value || '未设置')

const bucketTone = (bucket: FleetTaskView['bucket']): string =>
  bucket === 'review' ? 'warn' : bucket === 'running' ? 'active' : bucket === 'blocked' ? 'bad' : 'ok'

export function FleetBoard({ services }: ModuleProps) {
  const service = services?.agentCenter
  const [state, setState] = useState<Loadable>(() => service ? { status: 'loading' } : { status: 'absent' })
  const [query, setQuery] = useState('')
  const [view, setView] = useState<'canvas' | 'list'>('canvas')
  const [expandedProject, setExpandedProject] = useState<string>()
  const [selectedTask, setSelectedTask] = useState<{ projectId: string; ticketId: string }>()
  const [selectedStage, setSelectedStage] = useState<string>()
  const generation = useRef(0)
  const loaded = useRef(false)

  const load = useCallback(() => {
    if (!service) { setState({ status: 'absent' }); return }
    const token = ++generation.current
    setState(current => ({ status: 'loading', ...(current.rows ? { rows: current.rows } : {}) }))
    void service.boards()
      .then(rows => {
        if (token !== generation.current) return
        setState({ status: 'ready', rows })
        // 首次进入自动展开「有待你处理任务」的第一个项目，并选中它的第一条待办。
        if (!loaded.current) {
          loaded.current = true
          const projects = fleetProjects(rows)
          const target = projects.find(project => !project.error && project.totals.review > 0) ?? projects.find(project => !project.error)
          if (target) {
            setExpandedProject(target.projectId)
            const first = target.tasks.find(task => task.bucket === 'review') ?? target.tasks[0]
            if (first) setSelectedTask({ projectId: target.projectId, ticketId: first.ticketId })
          }
        }
      })
      .catch((error: unknown) => {
        if (token !== generation.current) return
        setState(current => ({
          status: 'error',
          ...(current.rows ? { rows: current.rows } : {}),
          error: error instanceof Error ? error.message : String(error),
        }))
      })
  }, [service])

  useEffect(() => { load() }, [load])
  useEffect(() => () => { generation.current++ }, [])

  const projects = useMemo(() => (state.rows ? fleetProjects(state.rows, query) : []), [state.rows, query])
  const totals = useMemo(() => (state.rows ? fleetTotals(state.rows) : undefined), [state.rows])
  const busy = state.status === 'loading'

  const openBoard = useCallback((projectId: string, ticketId: string) => {
    const project = services?.superagentProject
    if (!project) return
    void project.open(projectId, ticketId).catch(() => undefined)
  }, [services])

  const openSession = useCallback((sessionId: string) => {
    try { services?.uiWorkspace.openSession(sessionId as never) } catch { /* 会话已归档时保持页面可用 */ }
  }, [services])

  if (state.status === 'absent') {
    return <div className="twb-module"><section className="twb-card" aria-label="全局看板">
      <div className="twb-section-head"><div><h2><Bot size={18} />全局看板<Hint text={FLEET_HINT} /></h2></div></div>
      <div className="twb-alert" role="status">
        <AlertTriangle size={15} />
        <span>SuperAgent 服务未加载，无法汇总各项目看板；工作首页、工作任务与项目空间不受影响。</span>
        <button onClick={() => { void services?.openSuperagent?.() }}><Bot size={14} />打开 SuperAgent 看板</button>
      </div>
    </section></div>
  }

  return <div className="twb-module">
    <Card title={<><Bot size={18} />全局看板</>} hint={FLEET_HINT}
      actions={<div className="twb-inline-actions">
        <button aria-pressed={view === 'canvas'} onClick={() => setView('canvas')}><LayoutGrid size={14} />画布</button>
        <button aria-pressed={view === 'list'} onClick={() => setView('list')}><List size={14} />列表</button>
        <button aria-busy={busy || undefined} disabled={busy} onClick={load} aria-label="重新读取全部项目看板">
          <RefreshCw size={14} className={busy ? 'twb-spin' : ''} />{busy ? '正在读取…' : '刷新'}
        </button>
      </div>}>
      <p className="twb-muted">工作区级 · 只读汇总；启动、审核、重试与验收仍在项目看板里操作。</p>
      {totals && <div className="twb-metrics twb-fleet-metrics" aria-label="全局合计">
        <div className="twb-metric twb-metric-gray"><span>项目</span><strong>{totals.projects}</strong><p>{totals.failedProjects > 0 ? `${totals.failedProjects} 个暂不可用` : '全部可读'}</p></div>
        <div className="twb-metric twb-metric-gray"><span>任务</span><strong>{totals.tasks}</strong><p>看板里的全部 Ticket</p></div>
        <div className="twb-metric twb-metric-blue"><span>运行中</span><strong>{totals.running}</strong><p>执行中的 Worker</p></div>
        <div className="twb-metric twb-metric-amber"><span>待你处理</span><strong>{totals.review}</strong><p>待验收 / 已暂停</p></div>
        <div className="twb-metric twb-metric-red"><span>阻塞</span><strong>{totals.blocked}</strong><p>需要人工解除</p></div>
        <div className="twb-metric twb-metric-purple"><span>待审批</span><strong>{totals.pendingApprovals}</strong><p>审批请求合计</p></div>
      </div>}
      <div className="twb-asset-filters">
        <label className="twb-search"><span className="twb-sr-only">搜索项目或任务</span>
          <input aria-label="搜索项目、任务或需求编号" value={query} placeholder="搜索项目、任务或需求编号" onChange={event => setQuery(event.target.value)} />
        </label>
        <button onClick={() => setExpandedProject(undefined)} disabled={!expandedProject}>全部折叠</button>
      </div>
      {state.status === 'error' && <div className="twb-alert" role="alert">
        <strong>看板汇总失败</strong><span>{state.error}</span><button onClick={load}>重试</button>
      </div>}
      {busy && projects.length === 0 && <Loading label="正在读取全部项目看板…" />}
      {!busy && projects.length === 0 && <Empty title="还没有可汇总的项目看板"
        action={<button onClick={load}><RefreshCw size={14} />重新读取</button>}>
        <p>先在项目空间登记项目，并在 SuperAgent 里创建任务；单个项目读取失败会显示在对应区块，不影响其它项目。</p>
      </Empty>}
      {view === 'list' && projects.length > 0 && <FleetList projects={projects} onOpenBoard={openBoard} />}
      {view === 'canvas' && projects.map(project => <FleetProjectBlock
        key={project.projectId}
        project={project}
        expanded={expandedProject === project.projectId}
        selectedTask={selectedTask?.projectId === project.projectId ? selectedTask.ticketId : undefined}
        selectedStage={selectedStage}
        onToggle={() => {
          setExpandedProject(current => current === project.projectId ? undefined : project.projectId)
          setSelectedStage(undefined)
        }}
        onSelectTask={ticketId => {
          setSelectedTask({ projectId: project.projectId, ticketId })
          setSelectedStage(undefined)
        }}
        onSelectStage={setSelectedStage}
        onOpenBoard={openBoard}
        onOpenSession={openSession}
      />)}
    </Card>
  </div>
}

function FleetProjectBlock({ project, expanded, selectedTask, selectedStage, onToggle, onSelectTask, onSelectStage, onOpenBoard, onOpenSession }: {
  project: FleetProjectView
  expanded: boolean
  selectedTask?: string
  selectedStage?: string
  onToggle: () => void
  onSelectTask: (ticketId: string) => void
  onSelectStage: (stage: string) => void
  onOpenBoard: (projectId: string, ticketId: string) => void
  onOpenSession: (sessionId: string) => void
}) {
  const task = project.tasks.find(item => item.ticketId === selectedTask)
  return <section className="twb-fleet-project" aria-label={`${project.projectName} 看板`}>
    <button type="button" className="twb-fleet-project-head" aria-expanded={expanded} onClick={onToggle}>
      {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
      <strong>{project.projectName}</strong>
      {project.error
        ? <span className="twb-fleet-badge is-bad">暂不可用</span>
        : <span className="twb-fleet-badge">{project.totals.tasks} 任务 · 待你 {project.totals.review} · 运行 {project.totals.running} · 阻塞 {project.totals.blocked}</span>}
      <span className="twb-muted">{autonomyLabel(project.autonomy)}{project.health ? ` · 执行中 ${project.health.workers}/${project.health.maxWorkers} · 队列 ${project.health.queue}` : ''}{project.updatedAt ? ` · 更新 ${formatTime(project.updatedAt)}` : ''}</span>
    </button>
    {expanded && (project.error
      ? <div className="twb-alert" role="alert"><AlertTriangle size={15} /><span>该项目看板读取失败：{project.error}</span></div>
      : <>
        <div className="twb-fleet-tasks">
          {project.tasks.map(item => <button
            key={item.ticketId}
            type="button"
            className={`twb-fleet-card twb-fleet-ticket is-${bucketTone(item.bucket)}${selectedTask === item.ticketId ? ' is-selected' : ''}`}
            aria-pressed={selectedTask === item.ticketId}
            onClick={() => onSelectTask(item.ticketId)}
          >
            <span className="twb-fleet-ticket-title">{item.title}</span>
            <span className="twb-fleet-ticket-meta">{item.type}{item.stage ? ` · ${item.stage}` : ''} · {item.progress.passed}/{item.progress.total}</span>
            <span className="twb-fleet-ticket-foot">
              <span className={`twb-fleet-state is-${bucketTone(item.bucket)}`}>{FLEET_BUCKET_LABEL[item.bucket]}</span>
              {item.pendingApprovals > 0 && <span className="twb-fleet-badge is-warn">待审批 {item.pendingApprovals}</span>}
              {item.requirement && <span className="twb-fleet-req">{item.requirement.id}</span>}
              <span className="twb-muted">{item.updatedLabel}</span>
            </span>
          </button>)}
          {project.tasks.length === 0 && <p className="twb-fleet-empty">该项目还没有 SuperAgent 任务；在看板里建单后会出现在这里。</p>}
          {project.hiddenTasks > 0 && <p className="twb-muted">还有 {project.hiddenTasks} 个任务未显示，去项目看板查看全部。</p>}
        </div>
        {task && <FleetCanvas
          graph={task.graph}
          task={task}
          selectedStage={selectedStage}
          onSelectStage={onSelectStage}
          onOpenSession={onOpenSession}
          onOpenBoard={() => onOpenBoard(project.projectId, task.ticketId)}
        />}
      </>)}
  </section>
}

export function FleetList({ projects, onOpenBoard }: {
  projects: FleetProjectView[]
  onOpenBoard: (projectId: string, ticketId: string) => void
}) {
  return <div className="twb-table-scroll"><table>
    <thead><tr><th>项目</th><th>任务</th><th>类型</th><th>阶段</th><th>状态</th><th>进度</th><th>参与</th><th>待审批</th><th>需求</th><th>更新时间</th><th>操作</th></tr></thead>
    <tbody>{projects.map(project => project.error
      ? <tr key={project.projectId}><td>{project.projectName}</td><td colSpan={10}><span className="twb-fleet-badge is-bad">暂不可用：{project.error}</span></td></tr>
      : project.tasks.map(task => <tr key={`${project.projectId}:${task.ticketId}`}>
        <td>{project.projectName}</td>
        <td>{task.title}</td>
        <td>{task.type}</td>
        <td>{task.stage || '——'}</td>
        <td><span className={`twb-fleet-state is-${bucketTone(task.bucket)}`}>{FLEET_BUCKET_LABEL[task.bucket]}</span></td>
        <td>{task.progress.passed}/{task.progress.total}</td>
        <td>{task.participants}</td>
        <td>{task.pendingApprovals || '——'}</td>
        <td>{task.requirement?.id || '——'}</td>
        <td>{task.updatedLabel}</td>
        <td><button onClick={() => onOpenBoard(project.projectId, task.ticketId)}>打开看板</button></td>
      </tr>))}</tbody>
  </table></div>
}
