import { readCanvasPrefs, resolveCanvasResume, writeCanvasPrefs } from './agentCenterPrefs.js'
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Bot, FolderKanban, Plus, RefreshCw, Settings2 } from 'lucide-react'
import type { ModuleProps } from '../../ui.js'
import { Loading } from '../../ui.js'
import { errorText } from '../../api.js'
import {
  boardTicketOf, buildPod, isHistoryStatus, tasksOf, type AgentCenterView,
} from './agentCenterView.js'
import { createAgentCenterStore } from './agentCenterStore.js'
import { Banner } from './AgentCenterCommon.js'
import { RuntimeOverviewCanvas } from './RuntimeOverviewCanvas.js'
import { ProjectFleetCanvas } from './ProjectFleetCanvas.js'
import { openWorkDetail } from '../Home.js'
import { ProjectScenarioTeam } from './ProjectScenarioTeam.js'
import { AgentCenterRunCenter } from './AgentCenterRunCenter.js'
import { TicketDetailDrawer, type DrawerTab } from './TicketDetailDrawer.js'

/** 新建需求只把请求交给主控会话，由主控先澄清再建单；页面不自己造 Ticket。 */
const NEW_REQUIREMENT_REQUEST = '请先向我澄清目标、验收标准与涉及模块；确认后再建单。'
const OVERVIEW_POLL_MS = 15000
const PROJECT_POLL_MS = 3000

/**
 * Agent Center · 运行总览（agents 域第一页，默认页）。
 *
 * 三视图：总览 / 项目画布 / 运行中心，画布内活动/历史二态。进页面只读取总览，不自动进入项目画布，
 * 也不自动打开任何主控会话；轮询按视图区分，页面卸载统一清理（store.dispose + clearInterval）。
 */
export function AgentCenterHome({ store: workbench, state, navigate, services }: ModuleProps): React.ReactElement {
  const service = services?.agentCenter
  const store = useMemo(() => createAgentCenterStore(service), [service])
  const getSnapshot = useCallback(() => store.snapshot(), [store])
  const snapshot = useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot)

  const [view, setView] = useState<AgentCenterView>('overview')
  const [mode, setMode] = useState<'activity' | 'history'>('activity')
  const [tab, setTab] = useState<DrawerTab>('overview')
  const [nodeFocus, setNodeFocus] = useState<string>()
  const [readOnly, setReadOnly] = useState(false)
  const [hidden, setHidden] = useState<string[]>([])
  const resumeEpoch = useRef(0)
  useEffect(() => { void store.connect(); return () => store.dispose() }, [store])

  // 工作空间的项目分区「打开项目看板」等入口通过 store 一次性交接项目/需求；消费后直接进入画布并打开详情。
  useEffect(() => {
    const target = workbench.consumeAgentCenterTarget()
    if (!target) return
    const epoch = ++resumeEpoch.current
    setView('canvas')
    setMode('activity')
    setTab('overview')
    setNodeFocus(undefined)
    setReadOnly(false)
    void store.openProject(target.projectId).then(() => {
      if (epoch === resumeEpoch.current && target.ticketId && store.snapshot().projectId === target.projectId) void store.selectTicket(target.ticketId)
    })
  }, [workbench, store])

  // 快捷键：`/` 聚焦当前视图的搜索框；输入控件内不拦截，避免二次跳焦。
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target
      if (target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable="true"]')) return
      const input = document.querySelector<HTMLInputElement>('[data-ac-search]')
      if (!input) return
      event.preventDefault()
      input.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // 轮询：总览 15s 重读一次；画布 3s 重读项目快照；运行中心额外重读运行中心。页面不可见时跳过。
  useEffect(() => {
    if (view === 'scenarios') return
    const period = view === 'overview' ? OVERVIEW_POLL_MS : PROJECT_POLL_MS
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
      if (view === 'overview') { void store.loadOverview(); return }
      if (!snapshot.projectId) return
      void store.refreshProject()
      if (view === 'run-center') void store.loadRunCenter()
    }, period)
    return () => window.clearInterval(timer)
  }, [store, view, snapshot.projectId])

  // 首次进入运行中心（含画布继承项目后切过去）时补一次读取；已有数据时不重复打 Host。
  useEffect(() => {
    if (view !== 'run-center' || !snapshot.projectId) return
    if (snapshot.runCenter || snapshot.runCenterLoading || snapshot.runCenterError) return
    void store.loadRunCenter()
  }, [view, snapshot.projectId, snapshot.runCenter, snapshot.runCenterLoading, snapshot.runCenterError, store])

  const workspaceRoot = state.workspace?.workspaceRoot ?? ''
  const projectId = snapshot.projectId
  const project = snapshot.workflow?.project ?? snapshot.board?.project
    ?? snapshot.workspace?.projects.find(item => item.id === projectId)
  const projectName = project?.name ?? projectId ?? ''
  const projectRoot = project?.projectRoot ?? ''
  const tasks = tasksOf(snapshot.workflow, snapshot.board)
  const detailTicketId = snapshot.detailTicketId
  const detailTask = detailTicketId ? tasks.find(task => task.ticket.ticketId === detailTicketId) : undefined
  useEffect(() => {
    if (view !== 'canvas' || !workspaceRoot || !projectId || !detailTicketId || snapshot.detailLoading || snapshot.detailError
      || snapshot.detail?.ticket.ticketId !== detailTicketId || snapshot.detail.ticket.projectId !== projectId) return
    writeCanvasPrefs(projectId, { mode, selection: { ticketId: detailTicketId, tab, ...(nodeFocus ? { nodeId: nodeFocus } : {}) } }, workspaceRoot)
  }, [view, workspaceRoot, projectId, detailTicketId, snapshot.detail, snapshot.detailLoading, snapshot.detailError, mode, tab, nodeFocus])
  const detailPod = detailTask ? buildPod(detailTask, boardTicketOf(snapshot.board, detailTask.ticket.ticketId)) : undefined
  const drawerOpen = Boolean(detailTicketId)
  const workbenchProjectId = state.filters.projectId || state.project?.project.id

  const isVisible = (message?: string): boolean => Boolean(message) && !hidden.includes(message as string)
  const dismiss = (message: string): void => setHidden(current => current.includes(message) ? current : [...current, message])

  // 消息消失后同步清理「已关闭」标记：同一条提示再次出现时仍能显示，而不是被永久隐藏。
  useEffect(() => {
    const live = [snapshot.overviewError, snapshot.projectError, snapshot.runCenterError, snapshot.actionError, snapshot.notice]
    setHidden(current => current.filter(item => live.includes(item)))
  }, [snapshot.overviewError, snapshot.projectError, snapshot.runCenterError, snapshot.actionError, snapshot.notice])

  const openWorkerSession = useCallback((sessionId: string) => {
    if (!sessionId) return
    try { services?.uiWorkspace.openSession(sessionId as never) }
    catch { workbench.fail('无法打开该会话，它可能已被归档或删除。') }
  }, [services, workbench])

  const openOrchestrator = useCallback((target?: string, request?: string) => {
    if (!target) return
    void store.openOrchestrator(target, request)
  }, [store])

  const openPolicy = useCallback(() => {
    if (!projectId) return
    void workbench.selectProject(projectId)
      .then(() => {
        if (workbench.getSnapshot().project?.project.id !== projectId) throw new Error('未能切换到所选项目，请重试。')
        navigate('policy')
      })
      .catch(cause => workbench.fail(errorText(cause)))
  }, [workbench, navigate, projectId])

  const openTicket = useCallback((ticketId: string, nodeId?: string) => {
    if (!ticketId) return
    resumeEpoch.current += 1
    setNodeFocus(nodeId)
    // 打开：默认总览；点节点直接进执行流程。抽屉已打开时切换 Ticket 保留当前 Tab。
    if (nodeId) setTab('workflow')
    else if (!snapshot.detailTicketId) setTab('overview')
    setReadOnly(false)
    void store.selectTicket(ticketId)
  }, [store, snapshot.detailTicketId])

  const openHistoryTicket = useCallback((ticketId: string) => {
    if (!ticketId) return
    resumeEpoch.current += 1
    setNodeFocus(undefined)
    if (!snapshot.detailTicketId) setTab('overview')
    setReadOnly(true)
    void store.selectTicket(ticketId)
  }, [store, snapshot.detailTicketId])

  const openRunTicket = useCallback((ticketId: string) => {
    if (!ticketId) return
    resumeEpoch.current += 1
    // 运行中心点需求：回到项目画布的需求上下文，再打开执行流程。
    setView('canvas')
    setMode('activity')
    setTab('workflow')
    setNodeFocus(undefined)
    setReadOnly(false)
    void store.selectTicket(ticketId)
  }, [store])

  const openDependency = useCallback((ticketId: string) => {
    const target = tasks.find(task => task.ticket.ticketId === ticketId)
    if (!target) { store.notify('依赖的需求不在当前项目快照中，可能已被移除。', 'error'); return }
    resumeEpoch.current += 1
    setNodeFocus(undefined)
    if (!snapshot.detailTicketId) setTab('overview')
    setReadOnly(isHistoryStatus(target.ticket.status))
    void store.selectTicket(ticketId)
  }, [tasks, store, snapshot.detailTicketId])

  const restoreCanvas = useCallback(async (target: string) => {
    const epoch = ++resumeEpoch.current
    const prefs = readCanvasPrefs(target, workspaceRoot)
    setMode(prefs.mode === 'history' ? 'history' : 'activity')
    setReadOnly(false); setNodeFocus(undefined); setTab('overview')
    store.closeDetail()
    await store.openProject(target)
    const fresh = store.snapshot()
    if (resumeEpoch.current !== epoch || fresh.projectId !== target || fresh.projectError) return
    const resume = resolveCanvasResume(target, workspaceRoot, fresh.board)
    if (!resume) return
    setTab(resume.tab); setNodeFocus(resume.nodeId); setReadOnly(resume.readOnly)
    if (resume.readOnly) setMode('history')
    await store.selectTicket(resume.ticketId)
  }, [store, workspaceRoot])

  const openProject = useCallback((target: string) => {
    if (!target) return
    setView('canvas')
    void restoreCanvas(target)
  }, [restoreCanvas])

  const switchView = useCallback((next: AgentCenterView) => {
    if (next === 'overview') { resumeEpoch.current += 1; store.closeDetail(); setView('overview'); return }
    if (!snapshot.projectId) return
    if (next !== 'canvas') resumeEpoch.current += 1
    setView(next)
    if (next === 'canvas') {
      if (view !== 'canvas') void restoreCanvas(snapshot.projectId)
      else if (!snapshot.board) void store.openProject(snapshot.projectId)
    } else if (next === 'run-center') {
      void store.loadRunCenter()
    } else {
      store.closeDetail()
    }
  }, [snapshot.projectId, snapshot.workflow, snapshot.board, store, view, restoreCanvas])

  const selectRunProject = useCallback((target: string) => {
    if (!target) return
    if (snapshot.projectId === target) { void store.loadRunCenter(); return }
    resumeEpoch.current += 1
    void store.openProject(target).then(() => { if (store.snapshot().projectId === target) void store.loadRunCenter() })
  }, [snapshot.projectId, store])

  // 画布内的项目切换器：保持活动态、清空当前选中 Ticket 与节点焦点，再读新项目。
  const switchCanvasProject = useCallback((target: string) => {
    if (!target || target === snapshot.projectId) return
    if (view === 'canvas') { void restoreCanvas(target); return }
    resumeEpoch.current += 1
    store.closeDetail()
    setReadOnly(false)
    setNodeFocus(undefined)
    setMode(readCanvasPrefs(target, workspaceRoot).mode === 'history' ? 'history' : 'activity')
    void store.openProject(target)
  }, [snapshot.projectId, store, workspaceRoot, view, restoreCanvas])

  const closeDetail = useCallback(() => {
    resumeEpoch.current += 1
    setNodeFocus(undefined)
    if (workspaceRoot && snapshot.projectId) writeCanvasPrefs(snapshot.projectId, { selection: null }, workspaceRoot)
    store.closeDetail()
  }, [store, workspaceRoot, snapshot.projectId])

  if (!service) {
    return <div className="twb-module twb-ac-page">
      <section className="twb-card">
        <div className="twb-section-head"><div><h2><Bot size={18} />Agent Center 运行总览</h2></div></div>
        <div className="twb-alert" role="status">
          <span>SuperAgent 服务未加载，运行总览无法读取任何项目状态；工作空间与其它 Agent 中心页面不受影响。</span>
          <button type="button" onClick={() => { void services?.openSuperagent?.() }}><Bot size={14} />打开 SuperAgent 看板</button>
        </div>
        <p className="twb-muted">服务恢复后刷新页面即可；本页不会显示 0 或演示数据。</p>
      </section>
    </div>
  }

  if (snapshot.overviewLoading && !snapshot.workspace) {
    return <div className="twb-module twb-ac-page"><Loading label="正在读取工作区与项目运行状态…" /></div>
  }
  // 首屏还没完成第一次总览读取时不要先闪一下「没有项目」；错误或已有快照则直接渲染真实状态。
  if (!snapshot.workspace && !snapshot.overviewError && !snapshot.overviewUpdatedAt) {
    return <div className="twb-module twb-ac-page"><Loading label="正在连接 Agent Center…" /></div>
  }

  const healthRows = snapshot.summaries.map(row => {
    const unknown = !!(snapshot.overviewStale || row.error || row.stale || !row.board)
    const problems = row.board?.tickets.filter(item => ['FAILED', 'BLOCKED', 'PAUSED'].includes(item.ticket.status)).length ?? 0
    return { project: row.project, unknown, problems }
  }).sort((a, b) => Number(b.unknown) - Number(a.unknown) || b.problems - a.problems)
  const drawer = drawerOpen ? <TicketDetailDrawer
    detail={snapshot.detail}
    detailLoading={snapshot.detailLoading}
    detailError={snapshot.detailError}
    task={detailTask}
    pod={detailPod}
    tab={tab}
    onTab={setTab}
    onClose={closeDetail}
    nodeFocusId={nodeFocus}
    isHistory={readOnly || Boolean(detailTask && (detailTask.ticket.status === 'COMPLETED' || detailTask.ticket.status === 'CANCELLED'))}
    busy={snapshot.actionBusy}
    actionError={snapshot.actionError}
    onOpenSession={openWorkerSession}
    onOpenWork={id => openWorkDetail(workbench, navigate, id)}
    onToolAudit={service?.toolAudit}
    onAction={kind => { if (detailTicketId) void store.action(detailTicketId, kind) }}
    onRetry={retryMode => { if (detailTicketId) void store.retry(detailTicketId, retryMode) }}
    onConfirmHandoff={service?.confirmVersionHandoff ? input => { if (detailTicketId === input.ticketId) void store.confirmVersionHandoff(input) } : undefined}
    onStartReview={target => { if (detailTicketId) void store.startReview(detailTicketId, target) }}
    pendingDecision={snapshot.detail && service?.pendingDecision?.(snapshot.detail)}
    onDecide={(decision, note, replay) => { if (snapshot.detail) void store.decide(snapshot.detail, decision, note, replay) }}
    onApprove={(approvalId, approve, scope) => { if (detailTicketId) void store.approve(detailTicketId, approvalId, approve, scope) }}
    onRefresh={() => { if (detailTicketId) void store.selectTicket(detailTicketId) }}
    onReadOnlyHistory={() => { setView('canvas'); setMode('history'); setReadOnly(true); closeDetail() }}
    onClearActionError={() => store.clearActionError()}
  /> : null

  return <div className={`twb-module twb-ac-page${drawerOpen ? ' twb-ac-with-drawer' : ''}`}>
    <header className="twb-ac-head">
      <div className="twb-ac-head-main">
        <nav className="twb-ac-crumbs" aria-label="当前位置">
          {view === 'overview'
            ? <span aria-current="page">总览</span>
            : <><button type="button" onClick={() => switchView('overview')}>总览</button><span aria-hidden="true">/</span><span>{projectName || '项目未选择'}</span>{view === 'scenarios' && <><span aria-hidden="true">/</span><span aria-current="page">场景与团队</span></>}{view === 'run-center' && <><span aria-hidden="true">/</span><span aria-current="page">运行中心</span></>}</>}
        </nav>
        <div className="twb-ac-viewswitch" role="group" aria-label="Agent Center 视图">
          <button type="button" aria-pressed={view === 'overview'} className={view === 'overview' ? 'is-active' : undefined} onClick={() => switchView('overview')}>总览</button>
          <button type="button" aria-pressed={view === 'scenarios'} className={view === 'scenarios' ? 'is-active' : undefined} disabled={!projectId} onClick={() => switchView('scenarios')}>场景与团队</button>
          <button type="button" aria-pressed={view === 'canvas'} className={view === 'canvas' ? 'is-active' : undefined} disabled={!projectId} title={projectId ? undefined : '先从总览选择一个项目'} onClick={() => switchView('canvas')}>项目画布</button>
          <button type="button" aria-pressed={view === 'run-center'} className={view === 'run-center' ? 'is-active' : undefined} disabled={!projectId} title={projectId ? undefined : '先从总览选择一个项目'} onClick={() => switchView('run-center')}>运行中心</button>
        </div>
      </div>
      <div className="twb-ac-head-actions">
        <label className="twb-ac-project-switch"><span>项目</span>
          <select aria-label="Agent 中心项目" value={view === 'overview' ? '' : projectId ?? ''} disabled={!snapshot.workspace?.projects.length}
            onChange={event => { const target = event.target.value; if (!snapshot.workspace?.projects.some(item => item.id === target)) return; if (view === 'overview') openProject(target); else switchCanvasProject(target) }}>
            {view === 'overview' ? <option value="" disabled>{snapshot.workspace?.projects.length ? '选择项目进入画布' : '暂无可访问项目'}</option>
              : !(snapshot.workspace?.projects ?? []).some(item => item.id === projectId) && <option value={projectId ?? ''}>{projectName || '请选择项目'}</option>}
            {snapshot.workspace?.projects.map(item => <option key={item.id} value={item.id}>{item.name || item.id}</option>)}
          </select>
        </label>
        {view === 'overview' && <>
          <button type="button" disabled={!workbenchProjectId} title={workbenchProjectId ? undefined : '当前没有工作面项目；先进入工作空间选择项目。'} onClick={() => openOrchestrator(workbenchProjectId)}><Bot size={14} />打开主控会话</button>
          <button type="button" disabled={snapshot.overviewLoading} aria-busy={snapshot.overviewLoading || undefined} onClick={() => { void store.loadOverview() }}><RefreshCw size={14} className={snapshot.overviewLoading ? 'twb-spin' : ''} />{snapshot.overviewLoading ? '正在刷新…' : '刷新'}</button>
        </>}
        {view === 'canvas' && <>
          <button type="button" onClick={() => openOrchestrator(projectId)}><Bot size={14} />打开主控会话</button>
          <button type="button" className="twb-primary" onClick={() => openOrchestrator(projectId, NEW_REQUIREMENT_REQUEST)}><Plus size={14} />＋新建需求</button>
          <details className="twb-ac-menu">
            <summary className="twb-ac-menu-trigger"><FolderKanban size={14} />Agent 目录</summary>
            <div className="twb-ac-menu-pop">
              <button type="button" onClick={openPolicy}>Agent 团队 · 团队与规则</button>
              <button type="button" onClick={() => navigate('capabilities')}>扩展</button>
              <button type="button" onClick={() => navigate('records')}>执行记录</button>
            </div>
          </details>
          <button type="button" onClick={openPolicy}><Settings2 size={14} />运行设置</button>
          <button type="button" disabled={snapshot.projectLoading} aria-busy={snapshot.projectLoading || undefined} onClick={() => { void store.refreshProject(true) }}><RefreshCw size={14} className={snapshot.projectLoading ? 'twb-spin' : ''} />{snapshot.projectLoading ? '正在刷新…' : '刷新'}</button>
        </>}
      </div>
    </header>

    {isVisible(snapshot.projectError) && view !== 'canvas' && <Banner tone="error" title="项目数据读取失败" detail={snapshot.projectError} retry="重试" onRetry={() => { void store.refreshProject(true) }} busy={snapshot.projectLoading} onDismiss={() => dismiss(snapshot.projectError as string)} />}
    {isVisible(snapshot.runCenterError) && view !== 'run-center' && <Banner tone="error" title="运行中心读取失败" detail={snapshot.runCenterError} retry="重试" onRetry={() => { void store.loadRunCenter() }} busy={snapshot.runCenterLoading} onDismiss={() => dismiss(snapshot.runCenterError as string)} />}
    {isVisible(snapshot.actionError) && <Banner tone="error" title="操作未完成" detail={snapshot.actionError} onDismiss={() => store.clearActionError()} />}
    {isVisible(snapshot.notice) && <Banner tone="info" title="操作已完成" detail={snapshot.notice} onDismiss={() => dismiss(snapshot.notice as string)} />}

    {view === 'overview' && healthRows.length > 0 && <section className="twb-card twb-health-list" aria-label="项目运行状态">
      <div className="twb-section-head"><h2>项目运行状态</h2><span className="twb-muted">优先显示数据待核对、阻塞、失败和暂停的项目</span></div>
      <div>{healthRows.map(({ project, unknown, problems }) => <button key={project.id} type="button" onClick={() => openProject(project.id)}>
        <strong>{project.name || project.id}</strong><span>{unknown ? '状态待核对' : problems ? problems + ' 项需要关注' : '暂无异常任务'}</span><span>进入画布</span>
      </button>)}</div>
    </section>}
    {view === 'overview' && <RuntimeOverviewCanvas rows={snapshot.summaries} stale={snapshot.overviewStale}
      updatedAt={snapshot.overviewUpdatedAt} loadBoard={service ? projectId => service.board(projectId, false) : undefined} onSession={openWorkerSession}
      onTicket={(projectId, ticketId, nodeId) => { void store.openProject(projectId).then(() => {
        if (store.snapshot().projectId === projectId) openTicket(ticketId, nodeId)
      }) }} />}
    {view === 'overview' && isVisible(snapshot.overviewError) && <Banner tone="error" title="运行总览读取失败" detail={snapshot.overviewError} retry="重试" onRetry={() => { void store.loadOverview() }} busy={snapshot.overviewLoading} />}
    {view === 'scenarios' && projectId && <ProjectScenarioTeam key={JSON.stringify([workspaceRoot, projectId])}
      api={workbench.api} service={service} workspaceRoot={workspaceRoot} projectId={projectId}
      available={!!workspaceRoot && !!state.workspace?.configured && (!state.runtime || state.runtime.state === 'ready')}
      onRules={openPolicy} />}
    {view === 'canvas' && <ProjectFleetCanvas hideProjectPicker
      workspaceRoot={workspaceRoot}
      projectId={projectId ?? ''}
      projectName={projectName}
      projectRoot={projectRoot}
      projects={snapshot.workspace?.projects ?? []}
      onSelectProject={switchCanvasProject}
      workflow={snapshot.workflow}
      board={snapshot.board}
      loading={snapshot.projectLoading}
      error={snapshot.projectError}
      stale={snapshot.projectStale}
      selectedTicketId={detailTicketId}
      mode={mode}
      onMode={next => { setMode(next); if (projectId) writeCanvasPrefs(projectId, { mode: next }, workspaceRoot) }}
      onSelect={openTicket}
      onSelectHistory={openHistoryTicket}
      onOpenWorkerSession={openWorkerSession}
      onOpenOrchestrator={() => openOrchestrator(projectId)}
      onNewRequirement={() => openOrchestrator(projectId, NEW_REQUIREMENT_REQUEST)}
      onAgentDirectory={openPolicy}
      onRunSettings={openPolicy}
      onRefresh={() => { void store.refreshProject(true) }}
      onBackOverview={() => setView('overview')}
      onStart={ticketId => { void store.action(ticketId, 'start') }}
      onOpenDependency={openDependency}
      busy={snapshot.actionBusy}
    />}
    {view === 'run-center' && <AgentCenterRunCenter hideProjectPicker
      projects={snapshot.workspace?.projects ?? []}
      projectId={projectId}
      projectName={projectName}
      view={snapshot.runCenter}
      loading={snapshot.runCenterLoading || (!snapshot.runCenter && !snapshot.runCenterError)}
      error={snapshot.runCenterError}
      actionError={snapshot.actionError}
      busy={snapshot.actionBusy}
      onSelectProject={selectRunProject}
      onRefresh={() => { void store.loadRunCenter() }}
      onAction={(run, kind) => { void store.action(run.ticketId, kind).then(() => store.loadRunCenter()) }}
      onRetry={run => { void store.retry(run.ticketId, 'new-session').then(() => store.loadRunCenter()) }}
      onRetryStop={store.supportsStopRetry() ? input=>store.retryStop(input) : undefined}
      onOpenTicket={ticketId => openRunTicket(ticketId)}
      onDismissActionError={() => store.clearActionError()}
    />}

    {drawer}
  </div>
}
