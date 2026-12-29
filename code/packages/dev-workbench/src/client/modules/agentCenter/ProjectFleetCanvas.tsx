import { scenarioRegistry } from '../../../scenarios/builtins.js'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Bot, FolderKanban, Plus, RefreshCw } from 'lucide-react'
import { time } from '../../../superagent/client/labels.js'
import type { BoardView, ProjectOption, ProjectWorkflow } from '../../../superagent/shared/api.js'
import {
  EMPTY_ACTIVITY_FILTER, EMPTY_HISTORY_FILTER, activityBucket, activityCounts, activityGroups, activityStageGroups, filterActivityTasks,
  buildDependencies, historyCounts, historyRows, orchestratorSessionOf, scenarioTaskScope, tasksOf, ticketScenarioIds, updatedAtOf,
  type ActivityFilter, type HistoryFilter, type HistoryRow,
} from './agentCenterView.js'
import { Banner, EmptyBlock, LoadingBlock, shortRoot } from './AgentCenterCommon.js'
import { ProjectOrchestratorCard } from './ProjectOrchestratorCard.js'
import { CanvasToolbar, type CanvasLayout, type CanvasSort } from './CanvasToolbar.js'
import { ActivityGroups } from './ActivityGroups.js'
import { StageGroups } from './StageGroups.js'
import { DependencyGroups } from './DependencyGroups.js'
import { TicketDependencyLayer } from './TicketDependencyLayer.js'
import { TicketHistory } from './TicketHistory.js'
import { readCanvasPrefs, writeCanvasPrefs } from './agentCenterPrefs.js'

/**
 * 项目画布：一个项目一份索引，主控卡唯一，活动需求按真实状态分组，历史记录独立列出。
 *
 * 数据只来自 workflow/board；读取失败保留旧快照并显式标注，失败不会被写成 0。
 * 成功完成/已取消只进历史；FAILED 在解决前留在「待处理与异常」。
 */
export function ProjectFleetCanvas({ projectId, workspaceRoot, projectName, projectRoot, projects, onSelectProject, hideProjectPicker, workflow, board, loading, error, stale, selectedTicketId, mode, onMode, onSelect, onSelectHistory, onOpenWorkerSession, onOpenOrchestrator, onNewRequirement, onAgentDirectory, onRunSettings, onRefresh, onBackOverview, onStart, onOpenDependency, busy }: {
  projectId: string
  workspaceRoot?: string
  projectName: string
  projectRoot: string
  projects: ProjectOption[]
  onSelectProject: (projectId: string) => void
  hideProjectPicker?: boolean
  workflow?: ProjectWorkflow
  board?: BoardView
  loading: boolean
  error?: string
  stale: boolean
  selectedTicketId?: string
  mode: 'activity' | 'history'
  onMode: (mode: 'activity' | 'history') => void
  onSelect: (ticketId: string, nodeId?: string) => void
  onSelectHistory: (ticketId: string) => void
  onOpenWorkerSession: (sessionId: string) => void
  onOpenOrchestrator: () => void
  onNewRequirement: () => void
  onAgentDirectory: () => void
  onRunSettings: () => void
  onRefresh: () => void
  onBackOverview: () => void
  onStart: (ticketId: string) => void
  onOpenDependency: (ticketId: string) => void
  busy?: string
}): React.ReactElement {
  const prefsKey = JSON.stringify([workspaceRoot, projectId])
  const initialPrefs = readCanvasPrefs(projectId, workspaceRoot)
  const [filter, setFilter] = useState<ActivityFilter>(() => initialPrefs.activityFilter ?? EMPTY_ACTIVITY_FILTER)
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>(() => initialPrefs.historyFilter ?? EMPTY_HISTORY_FILTER)
  const [sort, setSort] = useState<CanvasSort>(() => initialPrefs.sort ?? 'recent')
  const [layout, setLayout] = useState<CanvasLayout>(() => initialPrefs.layout ?? 'state')
  const [hoveredTicketId, setHoveredTicketId] = useState<string>()
  const groupsHost = useRef<HTMLDivElement>(null)
  const prefsProject = useRef(prefsKey)

  // 切项目时加载该项目的视图偏好；同一项目内的筛选/排序/布局变化写回 localStorage（不写业务状态）。
  useEffect(() => {
    if (prefsProject.current === prefsKey) {
      writeCanvasPrefs(projectId, { sort, layout, activityFilter: filter, historyFilter }, workspaceRoot)
      return
    }
    prefsProject.current = prefsKey
    const prefs = readCanvasPrefs(projectId, workspaceRoot)
    setFilter(prefs.activityFilter ?? EMPTY_ACTIVITY_FILTER)
    setHistoryFilter(prefs.historyFilter ?? EMPTY_HISTORY_FILTER)
    setSort(prefs.sort ?? 'recent')
    setLayout(prefs.layout ?? 'state')
  }, [prefsKey, projectId, workspaceRoot, sort, layout, filter, historyFilter])

  const [scenarioSelection, setScenarioSelection] = useState({ projectId, scope: '' })
  const scope = scenarioSelection.projectId === projectId ? scenarioSelection.scope : ''
  const allTasks = tasksOf(workflow, board)
  const dependencies = useMemo(() => buildDependencies(allTasks), [allTasks])
  const tasks = useMemo(() => scenarioTaskScope(allTasks, scope, dependencies), [allTasks, scope, dependencies])
  const scenarioIds = [...new Set(allTasks.flatMap(task => ticketScenarioIds(task.ticket)))].sort()
  const counts = activityCounts(tasks)
  const history = historyCounts(tasks)
  const activityTotal = counts.attention + counts.running + counts.queued + counts.paused + counts.ready + counts.planning + counts.unknown
  const historyTotal = history.COMPLETED + history.CANCELLED + history.FAILED
  const groups = useMemo(() => activityGroups(tasks, filter), [tasks, filter])
  const stageGroups = useMemo(() => activityStageGroups(tasks, filter), [tasks, filter])
  const allHistoryRows = useMemo(() => historyRows(tasks), [tasks])
  const historyTypes = useMemo(() => [...new Set(allHistoryRows.map(row => row.typeLabel))].sort(), [allHistoryRows])
  const rows = useMemo(() => historyRows(tasks, historyFilter), [tasks, historyFilter])
  const dependencyTicketIds = useMemo(() => {
    const activityIds = new Set(tasks.filter(task => activityBucket(task.ticket) !== 'history').map(task => task.ticket.ticketId))
    return new Set(dependencies.flatMap(edge => [edge.from, edge.to]).filter(id => activityIds.has(id)))
  }, [dependencies, tasks])
  const visibleIds = useMemo(
    () => layout === 'stage'
      ? stageGroups.flatMap(group => group.items.map(task => task.ticket.ticketId))
      : layout === 'dependency'
        ? [...dependencyTicketIds]
        : groups.flatMap(group => group.items.map(task => task.ticket.ticketId)),
    [layout, groups, stageGroups, dependencyTicketIds],
  )
  const focusedTicketId = hoveredTicketId ?? selectedTicketId
  const recentDeliveries = useMemo(() => allHistoryRows.filter(row => row.status === 'COMPLETED').slice(0, 3), [allHistoryRows])
  const worker = board?.health ? `${board.health.occupiedWorkers ?? board.health.workers} / ${board.health.maxWorkers}` : undefined
  const updatedAt = updatedAtOf(workflow, board)
  const hasData = tasks.length > 0 || Boolean(workflow) || Boolean(board)

  const identity = <section className="twb-ac-project-bar" aria-label="项目身份">
    <div className="twb-ac-project-bar-main">
      <h2>{projectName || '未命名项目'}</h2>
      <p className="twb-ac-muted" title={projectRoot || undefined}>{shortRoot(projectRoot)} · 更新于 {updatedAt ? time(updatedAt) : '未记录'}{stale ? ' · 显示的是上次成功读取的快照' : ''}</p>
    </div>
    <div className="twb-ac-project-bar-side">
      {!hideProjectPicker && <label className="twb-ac-project-switch">
        <span>项目</span>
        <select aria-label="项目画布项目" value={projectId} disabled={!projects.length} onChange={event => onSelectProject(event.target.value)}>
          {!projects.some(item => item.id === projectId) && <option value={projectId}>{projectName || projectId || '当前项目'}</option>}
          {projects.map(item => <option key={item.id} value={item.id}>{item.name || item.id}</option>)}
        </select>
      </label>}
      <div className="twb-ac-ident-counts" aria-label="需求计数">
        <span>活动 <strong>{activityTotal}</strong></span>
        <span>执行中 <strong>{counts.running}</strong></span>
        <span>排队 <strong>{counts.queued}</strong></span>
        <span>待人工 <strong>{filterActivityTasks(tasks, { ...EMPTY_ACTIVITY_FILTER, onlyMine: true }).length}</strong></span>
        {counts.unknown > 0 && <span>待核实 <strong>{counts.unknown}</strong></span>}
        <span>阻塞 <strong>{board ? board.stats.blocked : '未知'}</strong></span>
        <span>完成 <strong>{history.COMPLETED}</strong></span>
        <span className="twb-ac-worker">Worker <strong>{worker ?? '未上报'}</strong>{worker ? <small>{board?.health?.occupiedWorkers === undefined ? '运行中 / 上限' : '全局槽位占用'}{board?.health?.occupiedWorkers !== undefined && board.health.occupiedWorkers > board.health.workers ? ' · 待回收' : ''}</small> : null}</span>
      </div>
    </div>
  </section>

  const orchestrator = <ProjectOrchestratorCard
    projectName={projectName}
    projectRoot={projectRoot}
    sessionId={orchestratorSessionOf(workflow, board)}
    autonomy={workflow?.autonomy ?? board?.autonomy}
    onOpen={onOpenOrchestrator}
  />

  if (!hasData) {
    if (loading) return <div className="twb-ac-canvas">{identity}{orchestrator}<LoadingBlock text="正在读取项目工作流与看板…" /></div>
    if (error) return <div className="twb-ac-canvas">{identity}{orchestrator}
      <Banner tone="error" title="项目运行数据读取失败" detail={error} retry="重新读取" onRetry={onRefresh} busy={loading} />
      <EmptyBlock
        title="暂时读不到这个项目"
        detail="读取失败时不显示 0。可重试，或返回总览查看其它项目。"
        action={<><button type="button" onClick={onBackOverview}><ArrowLeft size={14} />返回总览</button><button type="button" onClick={onRefresh} disabled={loading}><RefreshCw size={14} />重试</button></>}
      />
    </div>
    return <div className="twb-ac-canvas">{identity}{orchestrator}
      <EmptyBlock
        title="还没有需求"
        detail="让主控先澄清目标与验收标准，确认后再建单；你也可以直接新建需求。"
        action={<><button type="button" className="twb-primary" onClick={onOpenOrchestrator}><Bot size={14} />打开主控会话</button><button type="button" onClick={onNewRequirement}><Plus size={14} />＋新建需求</button></>}
      />
    </div>
  }

  return <div className="twb-ac-canvas">
    {identity}
    {orchestrator}
    {error && <Banner tone="warning" title="最近一次刷新失败" detail={`${error}；下面是上次成功读取的快照。`} retry="重试" onRetry={onRefresh} busy={loading} />}
    <label className="twb-ac-project-switch">
      <span>任务场景</span>
      <select aria-label="项目任务场景" value={scope} onChange={event => setScenarioSelection({ projectId, scope: event.target.value })}>
        <option value="">整体组合</option>
        <option value=":cross">跨场景任务与依赖</option>
        {scenarioIds.map(id => <option key={id} value={id}>{scenarioRegistry.get(id)?.label ?? id}</option>)}
        <option value=":unrecorded">场景未记录</option>
      </select>
    </label>
    <CanvasToolbar
      mode={mode}
      onMode={onMode}
      activityCount={activityTotal}
      historyTotal={historyTotal}
      historyCounts={history}
      historyTypes={historyTypes}
      tasks={tasks}
      activityFilter={filter}
      onActivityFilter={patch => setFilter(current => ({ ...current, ...patch }))}
      historyFilter={historyFilter}
      onHistoryFilter={patch => setHistoryFilter(current => ({ ...current, ...patch }))}
      sort={sort}
      onSort={setSort}
      layout={layout}
      onLayout={setLayout}
      onRefresh={onRefresh}
      loading={loading}
    />
    {mode === 'activity'
      ? activityTotal === 0
        ? <EmptyBlock
          title={scope ? '该场景范围内没有活动任务' : '当前没有进行中的需求'}
          detail={`已完成 ${history.COMPLETED} 个、已取消 ${history.CANCELLED} 个、失败 ${history.FAILED} 个；失败在解决前会留在活动画布的待处理组。`}
          action={<>{scope && <button type="button" onClick={() => setScenarioSelection({ projectId, scope: '' })}>查看整体组合</button>}<button type="button" className="twb-primary" onClick={() => onMode('history')}><FolderKanban size={14} />查看历史记录</button><button type="button" onClick={onNewRequirement}><Plus size={14} />＋新建需求</button></>}
        />
        : groups.length === 0
          ? <EmptyBlock
            title="没有匹配的活动需求"
            detail="当前搜索或筛选把所有活动需求都排除了。"
            action={<button type="button" onClick={() => setFilter(EMPTY_ACTIVITY_FILTER)}>清空活动筛选</button>}
          />
          : <div
            className="twb-ac-groups-wrap"
            ref={groupsHost}
            onMouseOver={event => {
              const card = (event.target as HTMLElement).closest<HTMLElement>('[data-ac-ticket]')
              if (card?.dataset.acTicket) setHoveredTicketId(card.dataset.acTicket)
            }}
            onMouseLeave={() => setHoveredTicketId(undefined)}
          >
            <TicketDependencyLayer
              host={groupsHost}
              dependencies={dependencies}
              visibleTicketIds={visibleIds}
              focusedId={focusedTicketId}
            />
            {layout === 'stage'
              ? <StageGroups
                groups={stageGroups}
                board={board}
                selectedTicketId={selectedTicketId}
                sort={sort}
                dependencies={dependencies}
                onSelect={onSelect}
                onOpenNode={(ticketId, nodeId) => onSelect(ticketId, nodeId)}
                onOpenSession={onOpenWorkerSession}
                onOpenOrchestrator={onOpenOrchestrator}
                onOpenDependency={onOpenDependency}
                onRefresh={onRefresh}
              />
              : layout === 'dependency'
                ? <DependencyGroups
                  tasks={tasks}
                  board={board}
                  dependencies={dependencies}
                  selectedTicketId={selectedTicketId}
                  sort={sort}
                  onSelect={onSelect}
                  onOpenNode={(ticketId, nodeId) => onSelect(ticketId, nodeId)}
                  onOpenSession={onOpenWorkerSession}
                  onOpenOrchestrator={onOpenOrchestrator}
                  onOpenDependency={onOpenDependency}
                  onRefresh={onRefresh}
                />
                : <ActivityGroups
                groups={groups}
                board={board}
                selectedTicketId={selectedTicketId}
                sort={sort}
                dependencies={dependencies}
                onSelect={onSelect}
                onOpenNode={(ticketId, nodeId) => onSelect(ticketId, nodeId)}
                onOpenSession={onOpenWorkerSession}
                onOpenOrchestrator={onOpenOrchestrator}
                onOpenDependency={onOpenDependency}
                onStart={onStart}
                onRefresh={onRefresh}
                busy={busy}
              />}
          </div>
      : <TicketHistory
        rows={rows}
        filter={historyFilter}
        counts={history}
        selectedTicketId={selectedTicketId}
        onFilter={setHistoryFilter}
        onSelect={(row: HistoryRow) => onSelectHistory(row.ticketId)}
        onBack={() => onMode('activity')}
      />}
    {mode === 'activity' && recentDeliveries.length > 0 && <section className="twb-ac-recent" aria-label="最近交付">
      <header><h3>最近交付</h3><span className="twb-ac-muted">只读摘要，不占活动画布</span></header>
      <div className="twb-ac-recent-list">
        {recentDeliveries.map(row => <button type="button" key={row.ticketId} onClick={() => onSelectHistory(row.ticketId)}>
          <strong>{row.title || row.ticketId}</strong>
          <span className="twb-ac-muted">{row.resultLabel} · {row.stageLabel} · {time(row.time ?? row.updatedAt)}</span>
        </button>)}
      </div>
    </section>}
    <footer className="twb-ac-canvas-foot">
      <span className="twb-ac-muted">活动筛选只作用于当前画布；返回总览不会清空项目快照与筛选。</span>
      <div className="twb-ac-inline">
        <button type="button" onClick={onAgentDirectory}>Agent 目录</button>
        <button type="button" onClick={onRunSettings}>运行设置</button>
        <button type="button" onClick={onBackOverview}><ArrowLeft size={14} />返回总览</button>
      </div>
    </footer>
  </div>
}
