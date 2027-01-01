import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type {
  AgentView, AttachContextInput, Autonomy, BoardView, NextAction, ProjectPolicy, StageName, TaskWorkflow,
  TicketStatus, WorkflowNode, WorkbenchContextItem, WorkspaceCapabilities, WorkScenarioDraft,
} from '../shared/api.ts'
import { dialogKeys, useDialogFocus } from '../../client/ui.js'
import type { PolicySaveResult, SuperagentStore } from './store.ts'
import { reopenOrchestrator, switchProject, type SuperagentServices } from './session.ts'
import { TechnicalAuditDialog } from './TechnicalAuditDialog.tsx'
import { ScenarioTicketDialog } from './ScenarioTicketDialog.tsx'
import { RequirementComposer } from './RequirementComposer.tsx'
import { TicketModal } from './TicketModal.tsx'
import { RunCenter } from './RunCenter.tsx'
import {
  KIND_LABEL, NODE_STATUS_LABEL, STAGE_LABEL, STATUS_LABEL, WAITING_ON_LABEL, advanceHint, clock, duration,
  ctaLabelForKind, statusClass, taskStatusPhrase, taskTypeLabel, time, failureText } from './labels.ts'
import { activeNodes, buildStageRail, isTerminalTaskStatus, recentItems, taskCardView, visibleTaskGroups, type StageSegment } from './model.ts'
import { clip } from './fold.ts'
import { buildFleetForest, fleetDetail } from './fleet/fleetForest.ts'
import { buildFleetFocus } from './fleet/focus.ts'
import { AgentGraph } from './fleet/AgentGraph.tsx'
import { AgentTeam } from './fleet/AgentTeam.tsx'
import { AgentInspector } from './fleet/AgentInspector.tsx'
import {
  AUTONOMY_OPTIONS, POLICY_DELIVERY_FLAGS, POLICY_FLAGS, POLICY_NUMBERS, POLICY_REVIEW_MODES, REVIEW_MODE_OPTIONS,
  RUNTIME_STATUS_LABEL, isPolicyDirty, nextPolicyDraft, nextQuickAutonomy, policySaveNotice, policySavePayload,
  reviewAgent, shouldClosePolicy, type PolicyFlag, type PolicyNumber, type PolicyReviewModeKey,
} from './policy.ts'
import { PulseEvents } from './fleet/PulseEvents.tsx'
import { PulseHeader } from './fleet/PulseHeader.tsx'
import { PulseTasks } from './fleet/PulseTasks.tsx'
import { DeliveryCards, NarrativeBar } from './collabView.tsx'
import { TaskResultSummary } from './TaskResultSummary.js'

/** Right-side SuperAgent workspace: task list, current workflow and live context. */
export function SuperagentBoard({ store, services, sessionId, workId, readWorkProject, workDraftService, immersive = false, onSelectTask, onInspectAcceptance }: {
  store: SuperagentStore
  services: SuperagentServices
  sessionId: string
  immersive?: boolean
  workId?: string
  readWorkProject?: (sessionId: string) => Promise<string | undefined>
  workDraftService?: { scenarioDraft(workId: string): Promise<WorkScenarioDraft | null>; confirmScenarioDraft(workId: string, draftId: string): Promise<{ ticketId: string }> }
  onSelectTask?: (ticketId: string) => void
  onInspectAcceptance?: (ticketId: string, acId: string) => void
}) {
  const snap = useSyncExternalStore(store.subscribe, () => store.snapshot(), () => store.snapshot())
  const [modal, setModal] = useState<string>()
  type BoardDialog = {
    kind: 'context' | 'composer' | 'audit' | 'policy' | 'scenario'
    projectId: string
    ticketId?: string
    immersiveAtOpen: boolean
    isCurrentProject: () => boolean
  }
  const [dialog, setDialog] = useState<BoardDialog>()
  const dialogRef = useRef<BoardDialog | undefined>(undefined)
  useEffect(() => () => { dialogRef.current = undefined }, [])
  const [runCenterOpen, setRunCenterOpen] = useState(false)
  const showRunCenter = !immersive && runCenterOpen
  useEffect(() => { if (immersive) setRunCenterOpen(false) }, [immersive])
  const runCenterDialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = runCenterDialog.current
    if (!showRunCenter || !dialog || dialog.open) return
    dialog.showModal()
    return () => { if (dialog.open) dialog.close() }
  }, [showRunCenter])
  // §11 共享选中态：单一紧凑看板，一处选中收窄协作图 / 团队 / 通讯 / 任务四块。
  // 会话内内存态，不建 Context/Provider/总线，也不做双视图切换。
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  // 切换项目要重开主控会话，期间禁用选择器，避免连点切换互相打断。
  const [switching, setSwitching] = useState(false)

  const [boundRoute, setBoundRoute] = useState<{ workId: string; sessionId: string; projectId: string }>()
  const boundProject = boundRoute && boundRoute.workId === workId && boundRoute.sessionId === sessionId ? boundRoute.projectId : undefined
  const [workRouteState, setWorkRouteState] = useState<'loading' | 'unavailable' | 'ready'>('loading')
  const [retryNonce, setRetryNonce] = useState(0)
  const lastRetryNonce = useRef(0)
  const routeAnchor = useRef<{ workId: string; sessionId: string; projectId: string; workspaceRoot?: string; projectRoot?: string } | undefined>(undefined)
  useEffect(() => {
    let current = true
    const retry = retryNonce !== lastRetryNonce.current
    lastRetryNonce.current = retryNonce
    if (workId) { setBoundRoute(undefined); setWorkRouteState('loading') }
    void (async () => {
      try {
        await store.connect(retry)
        if (!current) return
        if (!workId) { await store.attachSession(sessionId); return }
        const projectId = await readWorkProject?.(sessionId)
        if (!current) return
        if (!projectId) { setWorkRouteState('unavailable'); return }
        const workspace = store.snapshot().workspace
        const workspaceRoot = workspace?.workspaceRoot || undefined
        const workspaceProject = workspace?.projects.find(item => item.id === projectId)
        const projectRoot = workspaceProject?.projectRoot || undefined
        const prior = routeAnchor.current
        const sameAnchor = Boolean(prior && prior.workId === workId && prior.sessionId === sessionId)
        if (
          sameAnchor
          && prior
          && (
            prior.projectId !== projectId
            || (Boolean(prior.workspaceRoot) && prior.workspaceRoot !== workspaceRoot)
            || (Boolean(prior.projectRoot) && prior.projectRoot !== projectRoot)
          )
        ) {
          setWorkRouteState('unavailable')
          return
        }
        if (retry || store.snapshot().projectId !== projectId) await store.selectProject(projectId)
        if (current) {
          routeAnchor.current = {
            workId,
            sessionId,
            projectId,
            workspaceRoot: (sameAnchor ? prior?.workspaceRoot : undefined) || workspaceRoot,
            projectRoot: (sameAnchor ? prior?.projectRoot : undefined) || projectRoot,
          }
          setBoundRoute({ workId, sessionId, projectId })
          setWorkRouteState('ready')
        }
      } catch {
        if (current && workId) setWorkRouteState('unavailable')
      }
    })()
    return () => { current = false }
  }, [store, sessionId, workId, readWorkProject, retryNonce])

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void store.refresh()
    }, 2000)
    return () => window.clearInterval(timer)
  }, [store])

  const activeScopeProjectId = workId ? boundProject : snap.projectId
  const scopeKey = `${workId ?? ''}:${sessionId}:${activeScopeProjectId ?? ''}`
  const [explicitSelection, setExplicitSelection] = useState<{ scopeKey: string; ticketId: string; synced: boolean }>()
  const workflow = snap.workflow
  const autonomy = workflow?.autonomy ?? snap.board?.autonomy ?? 'confirm'
  const projectTasks = workflow?.tasks ?? snap.board?.tasks ?? []
  const tasks = workId ? projectTasks.filter(item => item.ticket.links.some(link => link.kind === 'work' && link.id === workId)) : projectTasks
  const scopedExplicit = immersive && explicitSelection?.scopeKey === scopeKey ? explicitSelection : undefined
  const explicitStillPresent = Boolean(scopedExplicit && tasks.some(item => item.ticket.ticketId === scopedExplicit.ticketId))
  const remoteChangedAfterSync = Boolean(
    scopedExplicit?.synced
    && explicitStillPresent
    && snap.selectedTicketId
    && snap.selectedTicketId !== scopedExplicit.ticketId
    && tasks.some(item => item.ticket.ticketId === snap.selectedTicketId),
  )
  const explicitTicketId = scopedExplicit && !remoteChangedAfterSync ? scopedExplicit.ticketId : undefined
  const selectedId = explicitTicketId ?? snap.selectedTicketId ?? tasks[0]?.ticket.ticketId
  const task = explicitTicketId
    ? tasks.find(item => item.ticket.ticketId === explicitTicketId)
    : (tasks.find(item => item.ticket.ticketId === selectedId) ?? tasks[0])
  const invalidExplicitTask = Boolean(immersive && explicitTicketId && !task)
  const project = workflow?.project ?? snap.board?.project
    ?? snap.workspace?.projects.find(item => item.id === snap.projectId)
  const hasScopedBoard = Boolean(
    project
    && ((workflow?.project?.id === project.id && Array.isArray(workflow.tasks))
      || (snap.board?.project?.id === project.id && Array.isArray(snap.board.tasks))),
  )
  const boardReady = Boolean(project && (!workId || (workRouteState === 'ready' && project.id === boundProject)) && snap.projectId === project.id && (!immersive || hasScopedBoard))
  const onSelectTaskRef = useRef(onSelectTask)
  onSelectTaskRef.current = onSelectTask
  const lastObservedTaskRef = useRef<{ scopeKey: string; ticketId: string | undefined; workerKey?: string } | undefined>(undefined)
  const recent = task ? recentItems(task) : []
  const [traceOpen, setTraceOpen] = useState(true)
  const [recheckingReport, setRecheckingReport] = useState(false)
  const [recheckError, setRecheckError] = useState<{ ticketId: string; message: string }>()
  const [guideKey, setGuideKey] = useState(0)
  const mainRef = useRef<HTMLElement | null>(null)
  const activeTicketId = task?.ticket.ticketId
  const activeWorkerKey = JSON.stringify(
    (task?.nodes ?? [])
      .filter(node => node.kind !== 'orchestrator' && Boolean(node.sessionId))
      .map(node => node.sessionId as string)
      .sort(),
  )
  // 手动推进只有一个必要的切换入口；其他项目级操作留在独立看板。
  const canOpenDialog = (kind: BoardDialog['kind']) => !immersive || kind === 'context' || (kind === 'policy' && autonomy === 'manual')
  const openDialog = (kind: BoardDialog['kind'], projectId: string, ticketId?: string) => {
    if (!canOpenDialog(kind)) return
    if (store.snapshot().projectId !== projectId) return
    const next = { kind, projectId, ticketId, immersiveAtOpen: immersive, isCurrentProject: store.projectGuard() }
    dialogRef.current = next
    setDialog(next)
  }
  const openDrawer = () => openDialog('context', snap.projectId, activeTicketId)
  const closeDialog = () => {
    if (dialogRef.current !== dialog) return
    dialogRef.current = undefined
    setDialog(current => current === dialog ? undefined : current)
  }
  const currentDialog = () => Boolean(dialog && dialogRef.current === dialog && dialog.isCurrentProject())
  const activeDialog = dialog && dialog.projectId === snap.projectId && dialog.isCurrentProject()
    && canOpenDialog(dialog.kind)
    && (dialog.kind === 'context' || dialog.immersiveAtOpen === immersive)
    && (dialog.kind !== 'context' || dialog.ticketId === activeTicketId) ? dialog.kind : undefined
  useEffect(() => {
    if (dialog && !activeDialog && dialogRef.current === dialog) {
      dialogRef.current = undefined
      setDialog(current => current === dialog ? undefined : current)
    }
  }, [dialog, activeDialog])
  useEffect(() => {
    if (!scopedExplicit) return
    if (remoteChangedAfterSync) {
      setExplicitSelection(current => current === scopedExplicit ? undefined : current)
      return
    }
    if (!scopedExplicit.synced && snap.selectedTicketId === scopedExplicit.ticketId) {
      setExplicitSelection(current => current === scopedExplicit ? { ...current, synced: true } : current)
    }
  }, [scopedExplicit, remoteChangedAfterSync, snap.selectedTicketId])
  useLayoutEffect(() => {
    const previous = lastObservedTaskRef.current
    if (!immersive) {
      lastObservedTaskRef.current = undefined
      return
    }
    if (!boardReady) {
      if (previous) {
        lastObservedTaskRef.current = undefined
        setExplicitSelection(undefined)
        onSelectTaskRef.current?.('')
      }
      return
    }
    if (!previous || previous.scopeKey !== scopeKey) {
      if (previous) onSelectTaskRef.current?.('')
      lastObservedTaskRef.current = { scopeKey, ticketId: activeTicketId, workerKey: activeWorkerKey }
      return
    }
    if (previous.ticketId !== activeTicketId) {
      lastObservedTaskRef.current = { scopeKey, ticketId: activeTicketId, workerKey: activeWorkerKey }
      if (previous.ticketId !== undefined) {
        onSelectTaskRef.current?.(activeTicketId ?? '')
      }
      return
    }
    if (previous.workerKey === undefined) {
      lastObservedTaskRef.current = { scopeKey, ticketId: activeTicketId, workerKey: activeWorkerKey }
      return
    }
    if (previous.workerKey !== activeWorkerKey) {
      lastObservedTaskRef.current = { scopeKey, ticketId: activeTicketId, workerKey: activeWorkerKey }
      onSelectTaskRef.current?.(activeTicketId ?? '')
    }
  }, [immersive, boardReady, scopeKey, activeTicketId, activeWorkerKey])
  useEffect(() => {
    if (!workId || workRouteState !== 'ready' || project?.id !== boundProject || !activeTicketId || snap.selectedTicketId === activeTicketId) return
    if (scopedExplicit && !scopedExplicit.synced) return
    void store.select(activeTicketId)
  }, [workId, workRouteState, project?.id, boundProject, activeTicketId, snap.selectedTicketId, scopedExplicit, store])
  // 每次 Work、会话或项目身份切换都使用独立草稿作用域，不能复用同名草稿或晚到回执。
  const projectGeneration = store.selectionGeneration()
  const draftScope = useMemo(() => ({ workId, sessionId, boundProject, workRouteState, store, workDraftService,
    projectId: snap.projectId, workspaceRoot: snap.workspace?.workspaceRoot, projectGeneration }),
  [workId, sessionId, boundProject, workRouteState, store, workDraftService, snap.projectId, snap.workspace?.workspaceRoot, projectGeneration])
  const draftScopeRef = useRef<typeof draftScope | undefined>(undefined)
  const [draft, setDraft] = useState<{ scope: typeof draftScope; item: WorkScenarioDraft } | null>(null)
  const [draftClosed, setDraftClosed] = useState<string>()
  const [draftNotice, setDraftNotice] = useState('')
  const [draftBusy, setDraftBusy] = useState(false)
  const draftSubmitting = useRef<{ scope: typeof draftScope; draftId: string } | undefined>(undefined)
  const confirmedDraft = useRef<{ scope: typeof draftScope; draftId: string } | undefined>(undefined)
  useLayoutEffect(() => {
    draftScopeRef.current = draftScope
    draftSubmitting.current = undefined
    confirmedDraft.current = undefined
    setDraftBusy(false)
    setDraftNotice('')
    setDraftClosed(undefined)
    return () => { if (draftScopeRef.current === draftScope) draftScopeRef.current = undefined }
  }, [draftScope])
  useEffect(() => {
    if (!workId || !workDraftService || !boundProject || workRouteState !== 'ready' || snap.projectId !== boundProject) return
    let live = true
    let reading = false
    const sameProject = store.projectGuard()
    async function load() {
      if (!live || reading || document.visibilityState === 'hidden') return
      reading = true
      try {
        const item = await workDraftService!.scenarioDraft(workId!)
        const confirmed = confirmedDraft.current
        if (live && sameProject() && draftScopeRef.current === draftScope) {
          setDraft(item && item.projectId === boundProject
            && !(confirmed?.scope === draftScope && item.draftId === confirmed.draftId) ? { scope: draftScope, item } : null)
        }
      } catch {
        // A refresh failure should not replace an already displayed draft.
      } finally { reading = false }
    }
    void load()
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load() }, 2000)
    return () => { live = false; window.clearInterval(timer) }
  }, [draftScope])
  const visibleDraft = draft?.scope === draftScope && draft.item.projectId === boundProject ? draft.item : null
  const visibleDraftId = useRef<string | undefined>(undefined)
  useLayoutEffect(() => { visibleDraftId.current = visibleDraft?.draftId }, [visibleDraft?.draftId, draftScope])
  const showingDraft = !!visibleDraft && draftClosed !== visibleDraft.draftId
  async function confirmVisibleDraft() {
    if (!workId || !workDraftService || !visibleDraft || draftSubmitting.current || visibleDraft.preview.resolution === 'blocked') return
    const submission = { scope: draftScope, draftId: visibleDraft.draftId }
    draftSubmitting.current = submission
    const sameProject = store.projectGuard()
    const previousTicket = store.snapshot().selectedTicketId
    const current = () => sameProject() && draftScopeRef.current === draftScope && draftSubmitting.current === submission
      && (!visibleDraftId.current || visibleDraftId.current === submission.draftId)
    setDraftBusy(true)
    setDraftNotice('')
    try {
      const { ticketId } = await workDraftService.confirmScenarioDraft(workId, submission.draftId)
      if (!current()) return
      confirmedDraft.current = submission
      setDraft(null)
      await store.refresh()
      if (!current()) return
      if (store.snapshot().selectedTicketId === previousTicket) {
        if (immersive && boardReady && store.snapshot().projectId === boundProject) {
          setExplicitSelection({ scopeKey, ticketId, synced: false })
          lastObservedTaskRef.current = { scopeKey, ticketId }
          onSelectTaskRef.current?.(ticketId)
        }
        await store.select(ticketId)
      }
      if (current()) setDraftNotice('已建单，尚未启动。请查看任务的下一步。')
    } catch (error) {
      if (current()) setDraftNotice(error instanceof Error ? error.message : String(error))
    } finally {
      if (draftSubmitting.current === submission) {
        draftSubmitting.current = undefined
        if (draftScopeRef.current === draftScope) setDraftBusy(false)
      }
    }
  }

  // 切任务后回到顶部：上一张任务的滚动位置对下一张任务没有意义。
  // 协作图保持用户当前的开合选择，不在切任务时替他决定。
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 })
  }, [activeTicketId])

  // 切任务或切项目后，上一张卡/上一个项目的节点 ID 已经失效：清空聚焦，
  // 否则协作任务与通讯记录会带着一个永远匹配不上的旧焦点显示空列表。
  useEffect(() => {
    setSelectedNodeId(null)
  }, [activeTicketId, snap.projectId])

  

  if (!project || (workId && (workRouteState !== 'ready' || project.id !== boundProject)) || (immersive && !boardReady)) {
    return (
      <div className="sa-hub">
        <div className="sa-app-head">
          <span className="sa-mark">SA</span>
          <div><h2>SuperAgent</h2><p>智能任务编排</p></div>
        </div>
        <div className="sa-app-empty">
          <p>{workId && workRouteState === 'unavailable' ? '这条工作没有可确认的项目，请先在工作详情核对项目绑定。' : workId && (workRouteState !== 'ready' || project?.id !== boundProject) ? '正在进入这条工作所属的 SuperAgent 项目…' : snap.loading ? '正在读取工作台…' : snap.error ?? (immersive && !boardReady ? '当前工作台看板暂不可用。' : '没有读取到工作台项目。')}</p>
          <button className="sa-btn" onClick={() => { if (immersive && workId) setRetryNonce(n => n + 1); else void store.connect().then(() => store.refresh()) }}>重试</button>
        </div>
      </div>
    )
  }

  const liveBoardScopeReady = (): boolean => {
    if (!immersive) return true
    if (!boardReady || store.selectionGeneration() !== projectGeneration) return false
    if (lastObservedTaskRef.current?.scopeKey !== scopeKey) return false
    const liveSnapshot = store.snapshot()
    if (liveSnapshot.projectId !== project.id) return false
    const source = liveSnapshot.workflow ?? liveSnapshot.board
    return Boolean(source?.project?.id === project.id && Array.isArray(source.tasks) && source.tasks === projectTasks)
  }

  const selectImmersiveTask = (ticketId: string): void => {
    if (!immersive || !liveBoardScopeReady()) return
    setExplicitSelection({ scopeKey, ticketId, synced: snap.selectedTicketId === ticketId })
    lastObservedTaskRef.current = { scopeKey, ticketId }
    onSelectTaskRef.current?.(ticketId)
  }

  const openTask = (item: TaskWorkflow): void => {
    if (immersive) {
      if (!liveBoardScopeReady()) return
      const liveSnapshot = store.snapshot()
      const liveTasks = (liveSnapshot.workflow ?? liveSnapshot.board)?.tasks ?? []
      const liveItem = liveTasks.find(candidate => candidate.ticket.ticketId === item.ticket.ticketId)
      if (!liveItem || (workId && !liveItem.ticket.links.some(link => link.kind === 'work' && link.id === workId))) return
    }
    if (visibleDraft) setDraftClosed(visibleDraft.draftId)
    selectImmersiveTask(item.ticket.ticketId)
    void store.select(item.ticket.ticketId)
  }
  /**
   * 两类会话入口不能混：主控会话回答「谁在安排」，执行会话回答「谁在干活」。
   * 之前「打开主控会话」按钮实际优先跳到运行中的 Worker 会话，标签与行为不一致。
   */
  const controllerSession = immersive ? sessionId : workflow?.orchestratorSessionId
  const openOrchestrator = (): void => {
    if (immersive) {
      if (sessionId) services.openConversation(sessionId)
      return
    }
    if (controllerSession) void reopenOrchestrator(store, services, project.id, controllerSession)
  }
  const openWorkerConversation = (id: string, ticketId: string): void => {
    if (!immersive) {
      services.openConversation(id)
      return
    }
    if (!liveBoardScopeReady() || lastObservedTaskRef.current?.ticketId !== ticketId) return
    services.openConversation(id)
  }
  const openExecution = (item?: TaskWorkflow): void => {
    const targetTask = item ?? task ?? (immersive ? undefined : tasks[0])
    if (!targetTask) return
    const active = targetTask.nodes.find(node => node.sessionId && ['RUNNING', 'STARTING'].includes(node.status))
    const target = active?.sessionId ?? targetTask.nodes.find(node => node.sessionId)?.sessionId
    if (!target) return
    openWorkerConversation(target, targetTask.ticket.ticketId)
  }
  const health = snap.board?.health
  // 切换项目只列工作区已登记项目；当前项目不在列表里时也补进去，否则受控 select 的
  // value 会落到别的选项上。
  const projects = snap.workspace?.projects ?? []
  const projectOptions = projects.some(item => item.id === project.id) ? projects : [project, ...projects]
  const switchToProject = (nextProjectId: string): void => {
    if (immersive || nextProjectId === project.id || switching) return
    setSwitching(true)
    void switchProject(store, services, nextProjectId)
      .catch((reason: unknown) => {
        store.notify(`切换项目失败：${reason instanceof Error ? reason.message : String(reason)}`)
      })
      .finally(() => setSwitching(false))
  }
  const toggleAutonomy = (): void => {
    const next = nextQuickAutonomy(autonomy)
    if (!next) {
      if (immersive) openPolicy()
      else store.notify('当前是手动模式；请打开“团队运行设置”选择自动或确认推进。')
      return
    }
    void store.setAutonomy(next)
  }
  const openPolicy = (): void => {
    if (!canOpenDialog('policy')) return
    openDialog('policy', project.id)
    void store.loadPolicy()
  }
  /**
   * 执行一个下一步动作。返回失败文案时按钮附近要显示原因并退出处理中，
   * 成功或纯看动作返回 undefined。PAUSED 的「恢复任务」必须走恢复接口，不能走继续。
   */
  const act = (action: NextAction['kind']): Promise<string | undefined> => {
    if (!task) return Promise.resolve(undefined)
    if (action === 'provide-context') { openDrawer(); return Promise.resolve(undefined) }
    if (action === 'review' || action === 'approve') { setModal(task.ticket.ticketId); return Promise.resolve(undefined) }
    if (action === 'start-review') {
      const targetKind = task.nextAction.targetKind
      return targetKind
        ? store.startReview(task.ticket.ticketId, targetKind)
        : Promise.resolve('缺少审核目标类型，无法启动独立审核')
    }
    if (action === 'retry') return store.retry(task.ticket.ticketId, 'new-session')
    if (action === 'start' || action === 'continue' || action === 'resume') {
      return store.action(action, task.ticket.ticketId)
    }
    return Promise.resolve(undefined)
  }

  // 单一紧凑看板公共数据：谱系森林（按血缘分层），全部只读派生。
  const forest = task ? buildFleetForest(task) : undefined
  const resultNode = selectedNodeId ? forest?.byId.get(selectedNodeId)?.node : undefined
  const scopedEval = task ? fleetDetail(store, task.ticket.ticketId)?.eval : undefined
  const evalFailures = scopedEval?.checks.filter(check => !check.ok)
  const recheckEvalId = task?.ticket.status === 'BLOCKED' && (task.ticket.stage === 'development' || task.ticket.stage === 'testing')
    && scopedEval?.gate === 'INCOMPLETE' && evalFailures?.length === 1 && evalFailures[0].name === 'formal-test'
    ? scopedEval.evalId : undefined
  // 聚焦只换算一次，图形 / 协作任务 / 事件流共用同一份显式映射（报告 F1）。
  const focus = task ? buildFleetFocus(task, fleetDetail(store, task.ticket.ticketId), selectedNodeId) : undefined
  const fleetProps = task ? {
    task, store,
    services: { ...services, openConversation: (id: string) => openWorkerConversation(id, task.ticket.ticketId) },
    selectedNodeId, focus, onFocus: setSelectedNodeId,
    onOpenConversation: (id: string) => openWorkerConversation(id, task.ticket.ticketId),
    onOpenRecord: () => setModal(task.ticket.ticketId),
    onProvide: openDrawer,
  } : undefined
  const taskActions = task ? (<TaskActions
      task={task}
      act={act}
      hidePrimary={!immersive && traceOpen && Boolean(nextStageNode(task))}
      readOnlyExecution={immersive}
      onLocate={() => {
        const card = mainRef.current?.querySelector<HTMLElement>('.sa-node.next')
        // 减少动态效果模式下退回瞬时滚动，不强行播放平滑动画。
        const smooth = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        card?.scrollIntoView({ block: 'center', behavior: smooth ? 'smooth' : 'auto' })
        card?.querySelector<HTMLElement>('.sa-node-cta button')?.focus()
      }}
      onProvide={openDrawer}
      onOpenConversation={() => openExecution(task)}
      onOpenRecord={() => setModal(task.ticket.ticketId)}
    />) : null

  return (
    <div className="sa-hub" data-compact-work={immersive && tasks.length <= 1 && !visibleDraft ? true : undefined}>
      <header className="sa-app-head">
        <span className="sa-mark">SA</span>
        <div className="sa-app-title">
          <h2>SuperAgent</h2>
          <p><span className={`sa-live ${snap.realtime}`} />智能任务编排</p>
        </div>
        <div className="sa-app-tools">
          {tasks.length > 0 && (
            <select
              className="sa-select sa-task-select"
              value={task?.ticket.ticketId ?? ''}
              onChange={event => {
                const nextTicketId = event.target.value
                const item = tasks.find(candidate => candidate.ticket.ticketId === nextTicketId)
                if (item) openTask(item)
                else if (immersive && nextTicketId) {
                  selectImmersiveTask(nextTicketId)
                }
              }}
              aria-label="切换任务"
            >
              {!task && <option value="">请选择任务</option>}
              {tasks.map(item => (
                <option key={item.ticket.ticketId} value={item.ticket.ticketId}>
                  {taskTypeLabel(item)} · {item.ticket.title}
                </option>
              ))}
            </select>
          )}
          {!immersive && (
            <>
              <select
                className="sa-select sa-project-select"
                value={project.id}
                onChange={event => switchToProject(event.target.value)}
                aria-label="切换项目"
                title={switching ? '正在切换项目…' : `当前项目：${project.name}`}
                disabled={switching}
              >
                {projectOptions.map(item => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
              <button className="sa-btn" onClick={() => openDialog('audit', project.id)}>只读审计</button>
              {store.canCreateScenarioTicket() && <button className="sa-btn" onClick={() => openDialog('scenario', project.id)}>新建场景任务</button>}
              <button className="sa-btn sa-run-center-btn" onClick={() => setRunCenterOpen(true)} title="查看项目所有执行、日志事件、资源和恢复状态">运行中心</button>
              <button
                className="sa-btn sa-policy-head-btn"
                onClick={openPolicy}
                title="配置推进、审核、并发与团队限制"
                aria-label="打开团队运行设置"
              >
                <span aria-hidden="true">⚙</span>
                <span>运行设置</span>
              </button>
              <button className="sa-btn sa-write-btn" onClick={() => openDialog('composer', project.id)}>＋ 写需求</button>
            </>
          )}
          <button className="sa-icon-btn" onClick={() => void store.refresh()} title="刷新" aria-label="刷新任务">↻</button>
          <button className="sa-icon-btn" onClick={() => { try { window.localStorage.removeItem(GUIDE_KEY) } catch { /* 隐私模式忽略 */ } setGuideKey(key => key + 1) }} title="查看使用引导" aria-label="查看使用引导">?</button>
          <button className="sa-icon-btn" onClick={openOrchestrator} title="回到主控会话" aria-label="回到主控会话" disabled={!controllerSession}>◫</button>
        </div>
      </header>

      {snap.error && <p className="sa-app-error">{snap.error}</p>}
      {snap.notice && <p className="sa-app-notice">{snap.notice}</p>}
      {health && (health.effectsFailed > 0 || health.queue > 0) && (
        <p className="sa-app-notice">
          执行中 {health.workers}/{health.maxWorkers}
          {health.queue > 0 ? ` · ${health.queue} 个排队` : ''}
          {health.effectsPending > 0 ? ` · ${health.effectsPending} 条投递待重试` : ''}
          {health.effectsFailed > 0 ? ` · ${health.effectsFailed} 条投递失败` : ''}
        </p>
      )}

      <BoardGuide key={guideKey} onOpenSession={openOrchestrator} onCompose={immersive ? undefined : () => openDialog('composer', project.id)} />

      <div className="sa-app-body">
        <aside className="sa-side">
          <div className="sa-side-head">
            <h3>任务</h3>
            <span>{tasks.length + (visibleDraft ? 1 : 0)}</span>
          </div>
          {visibleDraft && <section className="sa-work-draft-side">
            <button className={"sa-taskcard " + (showingDraft ? 'selected' : '')} aria-current={showingDraft ? 'true' : undefined} onClick={() => { setDraftClosed(undefined); mainRef.current?.scrollTo({ top: 0 }) }}>
              <span className="sa-taskcard-main"><strong>{visibleDraft.title}</strong><span className="sa-taskcard-sub">{visibleDraft.preview.resolution === 'blocked' ? '草稿 · 需要调整' : '草稿 · 待确认'}</span></span>
            </button>
          </section>}
          {(!visibleDraft || tasks.length > 0) && <TaskList tasks={tasks} selected={showingDraft ? '' : task?.ticket.ticketId ?? ''} onSelect={openTask} />}
          <div className="sa-side-foot">
            <AutonomySwitch autonomy={autonomy} onToggle={toggleAutonomy} />
            {!immersive && <button className="sa-btn small sa-policy-btn" onClick={openPolicy} aria-label="打开团队运行设置">团队运行设置</button>}
          </div>
        </aside>

        <main className="sa-main" ref={mainRef}>
          {draftNotice && <p className="sa-app-notice" role="status">{draftNotice}</p>}
          {showingDraft && visibleDraft && <section className="sa-work-draft-preview" aria-label="任务草稿">
            <header>
              <div><p className="sa-muted">草稿 · {visibleDraft.preview.resolution === 'blocked' ? '需要调整' : '待确认'}</p><h3>{visibleDraft.title}</h3></div>
              <button className="sa-btn primary" disabled={draftBusy || visibleDraft.preview.resolution === 'blocked'} onClick={() => void confirmVisibleDraft()}>{draftBusy ? '正在建单…' : '确认并建单'}</button>
            </header>
            <p>{visibleDraft.goal}</p>
            <p className="sa-muted">执行项目：{project.name}。建单不会启动 Agent。</p>
            {visibleDraft.preview.diagnostics.filter(item => item.severity !== 'info').map((item, index) => <p key={index} className="sa-app-notice">{item.message}</p>)}
            <h4>工作流程与分工</h4>
            <ol className="sa-work-draft-steps">{visibleDraft.preview.steps?.map(step => {
              const instruction = visibleDraft.instructions.find(item => item.stepId === step.stepId)
              return <li key={step.stepId}>
                <strong>{step.title}</strong><span className="sa-muted">{STAGE_LABEL[step.stage]} · {step.agentId}</span>
                {!!instruction?.dependsOn?.length && <small>前置：{instruction.dependsOn.map(id => visibleDraft.preview.steps?.find(item => item.stepId === id)?.title ?? id).join('、')}</small>}
                {instruction?.text && <details><summary>查看执行说明</summary><p>{instruction.text}</p></details>}
              </li>
            })}</ol>
            <h4>验收条件</h4>
            {visibleDraft.acceptance.length ? <ul>{visibleDraft.acceptance.map((text, i) => <li key={i}>{text}</li>)}</ul> : <p className="sa-muted">尚未填写验收条件。</p>}
          </section>}
          {!showingDraft && !task && (
            <div className="sa-app-empty" role={invalidExplicitTask ? 'alert' : undefined}>
              <strong>{invalidExplicitTask ? '当前任务已不可用' : workId ? '这条工作还没有执行单' : '这个项目还没有任务'}</strong>
              <p>{invalidExplicitTask ? '所选任务已不在当前工作范围内，请刷新重试或从任务列表重新选择。' : '在左侧主控会话里说清目标，SuperAgent 会判断是直接回答、建单，还是拆成多个任务。'}</p>
              {!invalidExplicitTask && <p className="sa-muted">建单后，这里会显示当前状态、下一步和阶段轨道。</p>}
              {invalidExplicitTask
                ? <button className="sa-btn" onClick={() => void store.refresh()}>重试</button>
                : <button className="sa-btn" onClick={openOrchestrator} disabled={!controllerSession}>回到主控会话</button>}
            </div>
          )}

          {!showingDraft && task && (
            <>
              {/* 任务头：标题 → 状态句及阻塞原因 → 目标摘要 → 辅助信息 → 阶段轨道。
                  Ticket ID、类型/状态徽标、重试次数并入辅助信息行，降低视觉权重。 */}
              <section className="sa-task-head">
                <h1>{task.ticket.title}</h1>
                <p className="sa-task-phrase">{taskStatusPhrase(task)}</p>
                {task.ticket.blockedReason && <p className="sa-task-blocked">{failureText(task.ticket.blockedReason)}</p>}
                {recheckEvalId && <button className="sa-btn" type="button" disabled={recheckingReport} onClick={() => {
                  setRecheckingReport(true)
                  setRecheckError(undefined)
                  const ticketId = task.ticket.ticketId
                  void store.recheckDirectoryStepReport(ticketId, recheckEvalId)
                    .then(message => { if (message) setRecheckError({ ticketId, message }) })
                    .finally(() => setRecheckingReport(false))
                }}>{recheckingReport ? '正在复核…' : task.ticket.stage === 'testing' ? '复核已有测试准备报告' : '复核已有开发报告'}</button>}
                {recheckEvalId && recheckError?.ticketId === task.ticket.ticketId && <p className="sa-task-blocked" role="alert">{recheckError.message}</p>}
                <p className="sa-task-goal">{task.ticket.goal}</p>
                <div className="sa-task-meta">
                  <span className="sa-task-badges">
                    <span className={`sa-pill ${statusClass(task.ticket.status)}`}>{STATUS_LABEL[task.ticket.status]}</span>
                    <span className="sa-pill type">{taskTypeLabel(task)}</span>
                    {task.pendingApprovals > 0 && <span className="sa-pill warn">{task.pendingApprovals} 项待审批</span>}
                  </span>
                  <span className="sa-ticket-id">{task.ticket.ticketId}</span>
                  <span>{task.flowLabel}</span>
                  {task.ticket.waitingOn && task.ticket.waitingOn !== 'none' && (
                    <span>
                      {task.ticket.waitingOn === 'queue' && task.queuePosition
                        ? `队列第 ${task.queuePosition} 位 · 等待执行槽位`
                        : WAITING_ON_LABEL[task.ticket.waitingOn]}
                    </span>
                  )}
                  <span>第 {Math.min(task.progress.passed + 1, task.progress.total)}/{task.progress.total} 步 · {task.progress.percent}%</span>
                  {workId && task.ticket.origin?.kind === 'text' && !task.context.importedStages.some(item => item.stage === 'analysis') && <span title="本次对话只作为分析参考">已带入需求背景</span>}
                  <span>上下文{task.context.status === 'complete' ? '完整' : task.context.status === 'missing' ? '缺失' : '已过期'}</span>
                  {task.ticket.attempt > 0 && <span>第 {task.ticket.attempt} 次派工</span>}
                  <button className="sa-text-btn" onClick={() => setModal(task.ticket.ticketId)}>完整记录</button>
                </div>
                <StageRail
                  segments={buildStageRail(task)}
                  passed={task.progress.passed}
                  total={task.progress.total}
                  onOpen={node => {
                    if (!node.sessionId) return
                    openWorkerConversation(node.sessionId, task.ticket.ticketId)
                  }}
                  onSelect={() => setModal(task.ticket.ticketId)}
                />
              </section>
              {immersive && <TaskResultSummary task={task} detail={fleetDetail(store, task.ticket.ticketId)} onInspect={onInspectAcceptance ? acId => { if (liveBoardScopeReady() && lastObservedTaskRef.current?.ticketId === task.ticket.ticketId) onInspectAcceptance(task.ticket.ticketId, acId) } : undefined} />}
              {immersive && task.nextAction.kind !== 'none' && taskActions}

              <section className="sa-trace">
                <header className="sa-section-head">
                  <button
                    type="button"
                    className="sa-section-toggle"
                    onClick={() => setTraceOpen(open => !open)}
                    aria-expanded={traceOpen}
                  >
                    <span className="sa-section-title">Agent 协作图</span>
                    <span className="sa-section-hint">{traceOpen ? '收起' : '展开执行图'}</span>
                  </button>
                </header>
                {traceOpen && forest && fleetProps && (
                  /* 谱系网络紧凑化：保留 .sa-node.next / .sa-node-cta button 让 onLocate 照常定位。 */
                  <AgentGraph
                    {...fleetProps}
                    forest={forest}
                    showNodeActions={!immersive}
                    onOpen={node => {
                      if (!node.sessionId) return
                      openWorkerConversation(node.sessionId, task.ticket.ticketId)
                    }}
                    onSelect={() => setModal(task.ticket.ticketId)}
                    onAct={kind => act(kind)}
                    onProvide={openDrawer}
                  />
                )}

                {immersive && forest && fleetProps && resultNode && <AgentInspector forest={forest} {...fleetProps} node={resultNode} />}
                {!immersive && taskActions}

              </section>

              <ExecutionEvidence key={task.ticket.ticketId} collapsible={immersive}>
              {/* REQ-003：三时态叙事条，点行落到对应取证视图。 */}
              <NarrativeBar
                task={task}
                onOpenPlan={() => setModal(task.ticket.ticketId)}
                onOpenSession={() => openExecution(task)}
                onOpenDelivery={() => setModal(task.ticket.ticketId)}
              />

              {/* 单一紧凑看板：一行摘要条，无双视图切换。 */}
              {forest && fleetProps && <PulseHeader {...fleetProps} forest={forest} />}

              {/* REQ-005：PASSED 阶段交付卡，Ticket 级验收覆盖与阶段审核结论分列。 */}
              <DeliveryCards task={task} detail={fleetDetail(store, task.ticket.ticketId)} />

              {/* Agent 团队：成员卡 + 就地展开检视（收编原独立抽屉）。 */}
              {forest && fleetProps && <AgentTeam {...fleetProps} forest={forest} showInspector={!immersive} />}

              {/* 任务看板：协作任务 Kanban，紧凑化保留。 */}
              {fleetProps && <PulseTasks {...fleetProps} />}

<ContextStrip task={task} onProvide={openDrawer} onRefresh={() => void store.refreshContext(task.ticket.ticketId)} />

              <section className="sa-recent">
                <header className="sa-section-head">
                  <h3>通讯记录</h3>
                  <span>消息 · 汇报 · 委派</span>
                </header>
                {fleetProps ? (
                  /* 事件检查：合并消息 / 汇报 / 委派 / 审批；sa-recent-actions 三按钮仍由下方原样渲染。 */
                  <PulseEvents {...fleetProps} />
                ) : recent.length > 0 ? (
                  <ul className="sa-recent-list">
                    {recent.map(item => (
                      <li key={`${item.tone}:${item.text}`} className="sa-event">
                        <span className={`sa-dot ${item.tone}`} />
                        {item.at && <time>{clock(item.at)}</time>}
                        <span className="sa-event-text">{item.text}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="sa-muted">还没有执行事件。启动任务后，这里合并显示事件、汇报与审批。</p>
                )}
                <div className="sa-recent-actions">
                  <button className="sa-text-btn" onClick={openDrawer}>补充或调整上下文</button>
                  <button className="sa-text-btn" onClick={() => openExecution(task)}>{immersive ? '查看执行记录' : '查看执行会话'}</button>
                  <button className="sa-text-btn" onClick={() => setModal(task.ticket.ticketId)}>完整记录</button>
                </div>
              </section>
              </ExecutionEvidence>


            </>
          )}
        </main>
      </div>

      {showRunCenter && (
        <dialog ref={runCenterDialog} className="sa-run-center-overlay" aria-label="运行中心" onCancel={event => { event.preventDefault(); setRunCenterOpen(false) }}>
          <RunCenter store={store} onOpenRecord={ticketId => { setRunCenterOpen(false); setModal(ticketId) }} onClose={() => setRunCenterOpen(false)} />
        </dialog>
      )}
      {activeDialog === 'context' && task && <ContextDrawer store={store} task={task} onClose={closeDialog} />}
      {modal && <TicketModal store={store} services={immersive ? { ...services, openConversation: target => {
        if (!liveBoardScopeReady() || modal !== activeTicketId || !target) return
        setModal(undefined)
        openWorkerConversation(target, modal)
      } } : services} ticketId={modal} readOnlyExecution={immersive} onClose={() => setModal(undefined)} />}
      {activeDialog === 'policy' && (
        <PolicyDialog
          policy={snap.policy}
          loading={Boolean(snap.policyLoading)}
          loadError={snap.policyError}
          capabilities={snap.workspace?.capabilities ?? {
            roleModelOverride: false, orchestratorModelInheritance: false, autoPush: false, autoMerge: false, projectWorkerLimit: false,
          }}
          maxConcurrentWorkers={snap.workspace?.maxConcurrentWorkers ?? snap.board?.health?.maxWorkers ?? 1}
          health={snap.board?.health}
          agents={snap.workspace?.agents ?? []}
          onReload={() => void store.loadPolicy()}
          onSave={(patch, expectedRevision) => store.savePolicy(patch, expectedRevision)}
          onClose={closeDialog}
        />
      )}
      {activeDialog === 'audit' && <TechnicalAuditDialog key={project.id} projectId={project.id} store={store} onClose={closeDialog} onCreated={ticketId => {
        if (!currentDialog()) return
        closeDialog()
        selectImmersiveTask(ticketId)
        void store.select(ticketId)
        store.notify('只读审计已建单，确认后可从看板启动。')
      }} />}
      {activeDialog === 'scenario' && <ScenarioTicketDialog key={project.id} projectId={project.id} projectName={project.name} store={store} onClose={closeDialog} onCreated={ticketId => {
        if (!currentDialog()) return
        closeDialog()
        setModal(ticketId)
      }} />}
      {activeDialog === 'composer' && (
        <RequirementComposer
          store={store}
          services={services}
          onClose={closeDialog}
          onSent={() => {
            if (!currentDialog()) return
            closeDialog()
            store.notify('已把需求交给主控 Agent，接下来由它判断是否建单和如何下发。')
          }}
        />
      )}
    </div>
  )
}

/**
 * 段内证据正文默认只占三行：这块宽度下一行约 40 字，超过就折叠，
 * 避免一段长文把「下一步」挤出首屏。展开后仍受 clip 的 600 字上限保护。
 */
const SUMMARY_CLAMP_CHARS = 120

function NodeSummary({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const foldable = text.length > SUMMARY_CLAMP_CHARS
  return (
    <>
      <p
        className={`sa-step-node-summary ${foldable && !open ? 'clamped' : ''}`}
        title={open ? undefined : text}
      >
        {open ? text : clip(text)}
      </p>
      {foldable && (
        <button className="sa-text-btn sa-step-more" onClick={() => setOpen(value => !value)} aria-expanded={open}>
          {open ? '收起' : '展开全文'}
        </button>
      )}
    </>
  )
}

/** 阶段轨道：6 段固定顺序，点一段就地展开该阶段节点，不再单列纵向长树。 */
function StageRail({ segments, passed, total, onOpen, onSelect }: {
  segments: StageSegment[]
  passed: number
  total: number
  onOpen: (node: WorkflowNode) => void
  onSelect: () => void
}) {
  const current = segments.find(segment => segment.current)
  const [openStage, setOpenStage] = useState<StageName | 'none' | undefined>(undefined)
  const activeKey = openStage === 'none' ? undefined : openStage ?? current?.stage
  const detail = segments.find(segment => segment.stage === activeKey)
  const visibleNodes = detail ? activeNodes(detail.nodes) : []

  return (
    <div className="sa-steps">
      <p
        className="sa-sr-only"
        role="progressbar"
        aria-label="阶段进度"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={passed}
      />
      <ol className="sa-step-bar" aria-label="阶段轨道">
        {segments.map(segment => {
          const active = segment.stage === activeKey
          return (
            <li key={segment.stage} className={`sa-step ${segment.state} ${segment.current ? 'current' : ''} ${active ? 'open' : ''}`}>
              <button
                type="button"
                onClick={() => setOpenStage(active ? 'none' : segment.stage)}
                aria-expanded={active}
                title={`${segment.label} · ${segment.stateLabel}${segment.summary ? ` · ${segment.summary}` : ''}`}
              >
                <span className="sa-step-mark" aria-hidden />
                <span className="sa-step-label">{segment.label}</span>
                <span className="sa-step-state">{segment.stateLabel}</span>
              </button>
            </li>
          )
        })}
      </ol>
      {detail && (
        <div className="sa-step-detail">
          <header className="sa-step-detail-head">
            <strong>{detail.label}阶段 · {detail.stateLabel}</strong>
            {detail.summary && <span>{detail.summary}</span>}
          </header>
          {visibleNodes.length === 0 && <p className="sa-muted">这个阶段还没有执行记录。</p>}
          {visibleNodes.map(node => (
            <div className="sa-step-node" key={node.nodeId}>
              <div className="sa-step-node-head">
                <span className={`sa-dot ${statusClass(node.status)}`} />
                <strong>{node.roleLabel}</strong>
                <span>{node.imported ? '历史导入' : NODE_STATUS_LABEL[node.status] ?? node.status}</span>
                {node.attempt ? <span>第 {node.attempt} 次</span> : null}
                {node.metrics ? <span>{node.metrics.messages} 消息 · {node.metrics.toolCalls} 工具 · {duration(node.metrics.durationMs)}</span> : null}
              </div>
              {node.summary && <NodeSummary text={node.summary} />}
              {node.artifacts.length > 0 && (
                <div className="sa-step-chips">
                  {node.artifacts.map(artifact => (
                    <span key={`${artifact.kind}:${artifact.id}`} className="sa-chip" title={`${artifact.kind} · ${artifact.id}`}>
                      {KIND_LABEL[artifact.kind] ?? artifact.kind} · {artifact.title || artifact.id}
                    </span>
                  ))}
                </div>
              )}
              <div className="sa-step-actions">
                {node.canOpenSession && node.sessionId && <button className="sa-text-btn" onClick={() => onOpen(node)}>打开会话</button>}
                <button className="sa-text-btn" onClick={onSelect}>任务详情</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

const GUIDE_KEY = 'dsh.superagent.board.guide.v1'

/** 首次进入面板的三步引导条，可关闭；文案不替用户拍阶段。 */
function BoardGuide({ onOpenSession, onCompose }: { onOpenSession: () => void; onCompose?: () => void }) {
  const [hidden, setHidden] = useState<boolean>(() => {
    try { return window.localStorage.getItem(GUIDE_KEY) === 'hidden' } catch { return false }
  })
  const [copied, setCopied] = useState('')
  if (hidden) {
    return (
      <p className="sa-guide-line">
        <span>说目标 → 主控建单 → 你验收</span>
        <button className="sa-text-btn" onClick={() => setHidden(false)}>展开引导</button>
      </p>
    )
  }

  const dismiss = (): void => {
    setHidden(true)
    try { window.localStorage.setItem(GUIDE_KEY, 'hidden') } catch { /* 隐私模式忽略 */ }
  }

  const templates = [
    ...(onCompose ? [{ label: '写一条需求', text: '', compose: true }] : []),
    { label: '修一个缺陷', text: '帮我修一个缺陷：现象是…，期望是…，复现步骤…', compose: false },
    { label: '跑一轮验收', text: '帮我跑一轮验收：范围是…，重点是…', compose: false },
  ]

  const use = (text: string): void => {
    void navigator.clipboard?.writeText(text).then(
      () => setCopied('模板已复制，粘贴到主控会话即可'),
      () => setCopied('打开主控会话后按模板描述'),
    ).catch(() => setCopied('打开主控会话后按模板描述'))
    onOpenSession()
  }

  return (
    <section className="sa-guide" aria-label="使用引导">
      <ol className="sa-guide-steps">
        <li><strong>说目标</strong><span>在主控会话里描述问题、记录或需求</span></li>
        <li><strong>主控建单</strong><span>它判断直接回答、建单，还是拆成多任务</span></li>
        <li><strong>你验收</strong><span>阶段交付后你在轨道里就地验收</span></li>
      </ol>
      <div className="sa-guide-foot">
        <div className="sa-templates">
          {templates.map(template => (
            <button
              key={template.label}
              className={`sa-template ${template.compose ? 'primary' : ''}`}
              onClick={() => template.compose ? onCompose?.() : use(template.text)}
              title={template.compose ? '在弹窗里收集模块、目标、验收标准和引用上下文' : template.text}
            >
              {template.label}
            </button>
          ))}
        </div>
        {copied && <span className="sa-guide-copied">{copied}</span>}
        <button className="sa-text-btn" onClick={dismiss}>不再提示</button>
      </div>
    </section>
  )
}

function TaskList({ tasks, selected, onSelect }: {
  tasks: TaskWorkflow[]
  selected: string
  onSelect: (task: TaskWorkflow) => void
}) {
  const [query, setQuery] = useState('')
  const [doneOpen, setDoneOpen] = useState(false)
  const groups = visibleTaskGroups(tasks, query)
  const matchedCount = groups.reduce((sum, group) => sum + group.items.length, 0)

  return (
    <div className="sa-tasklist-wrap">
      <label className="sa-search">
        <input
          type="search"
          value={query}
          onChange={event => setQuery(event.target.value)}
          placeholder="搜索任务"
          aria-label="搜索任务"
        />
      </label>
      <nav className="sa-tasklist" aria-label="任务列表">
        {groups.map(group => {
          if (group.items.length === 0) return null
          // 已完成默认折叠，避免历史任务把待办挤下去。
          const collapsed = group.key === 'done' && !doneOpen
          return (
            <section className={`sa-taskgroup ${collapsed ? 'collapsed' : ''}`} key={group.key}>
              <header>
                {group.key === 'done' ? (
                  <button className="sa-group-toggle" onClick={() => setDoneOpen(open => !open)} aria-expanded={doneOpen}>
                    <h4>{group.label}</h4>
                    <span>{group.items.length}</span>
                    <em>{doneOpen ? '收起' : '展开'}</em>
                  </button>
                ) : (
                  <><h4>{group.label}</h4><span>{group.items.length}</span></>
                )}
              </header>
              {!collapsed && group.items.map(task => {
                const card = taskCardView(task)
                return (
                  <button
                    key={card.ticketId}
                    className={`sa-taskcard ${card.ticketId === selected ? 'selected' : ''}`}
                    data-status={group.key}
                    aria-current={card.ticketId === selected ? 'true' : undefined}
                    onClick={() => onSelect(task)}
                    title={`${card.ticketId} · ${card.title}`}
                  >
                    <span className={`sa-taskrail ${statusClass(task.ticket.status)}`} />
                    <span className="sa-taskcard-main">
                      <strong>{card.title}</strong>
                      <span className="sa-taskcard-sub">
                        <span className="sa-type-tag">{card.type}</span>
                        <time>{card.updated}</time>
                      </span>
                      {(card.action || card.stage) && (
                        <span className="sa-taskcard-next">
                          {card.action && <span className="sa-taskcard-action">{card.action}</span>}
                          {card.stage && <em>{card.stage}</em>}
                        </span>
                      )}
                    </span>
                  </button>
                )
              })}
            </section>
          )
        })}
        {matchedCount === 0 && (
          <p className="sa-muted sa-tasklist-empty">
            {tasks.length === 0 ? '还没有任务' : `没有匹配「${query.trim()}」的任务`}
          </p>
        )}
      </nav>
    </div>
  )
}

function AutonomySwitch({ autonomy, onToggle }: { autonomy: Autonomy; onToggle: () => void }) {
  const auto = autonomy === 'auto'
  const manual = autonomy === 'manual'
  return (
    <button
      className={`sa-autonomy ${auto ? 'auto' : ''} ${manual ? 'manual' : ''}`}
      onClick={onToggle}
      aria-pressed={auto}
      title={manual
        ? '手动模式下每一步由你发起；请在团队运行设置中切换推进方式'
        : auto ? '切回确认模式，关键动作仍由你发起' : '切换到自动模式，验收通过后自动推进'}
    >
      <span className="sa-switch"><span className="sa-knob" /></span>
      <span>
        <strong>{auto ? '自动执行' : manual ? '手动执行' : '需要我审核'}</strong>
        <em>{auto ? '验收通过自动推进，高风险仍停下' : manual ? '每一步由你发起' : '等待人工推进，关键动作由你发起'}</em>
      </span>
    </button>
  )
}

// 策略表单的字段清单、词表与纯函数统一放在 policy.ts：看板弹窗与工作台「Agent 中心 ·
// 团队与规则」页面共用同一份，字段集合由同一批常量驱动。这里 re-export 保持既有导出路径，
// 现有调用方（含 tests/superagent/policyView.test.ts）不需要改。
export {
  isPolicyDirty, nextPolicyDraft, nextQuickAutonomy, policySaveNotice, policySavePayload, shouldClosePolicy,
}

export function TeamRuntimeSummary({
  capabilities, maxConcurrentWorkers, health, agents, autonomy,
  requirementReviewMode, codeReviewMode,
}: {
  capabilities: WorkspaceCapabilities
  maxConcurrentWorkers: number
  health?: BoardView['health']
  agents: AgentView[]
  autonomy?: Autonomy
  requirementReviewMode?: ProjectPolicy['requirementReviewMode']
  codeReviewMode?: ProjectPolicy['codeReviewMode']
}) {
  const enabledAgents = agents.filter(agent => agent.enabled)
  const modeLabel = (mode: ProjectPolicy['requirementReviewMode'] | undefined, item: (typeof POLICY_REVIEW_MODES)[number]): string => {
    if (mode === 'manual') return '人工启动'
    if (mode !== 'automatic') return '未加载'
    return reviewAgent(item, agents) ? '自动派发' : '自动派发（不可用）'
  }
  return (
    <section className="sa-team-runtime" aria-label="团队运行摘要">
      <header>
        <div>
          <p className="sa-kicker">运行边界</p>
          <h4>团队运行摘要</h4>
        </div>
        <span className="sa-chip">{autonomy ? AUTONOMY_OPTIONS.find(item => item.value === autonomy)?.label : '当前配置'}</span>
      </header>
      <div className="sa-team-metrics">
        <div><strong>执行中 {health?.workers ?? 0} / {maxConcurrentWorkers}</strong><span>实际运行 / 全局上限</span></div>
        <div><strong>队列 {health?.queue ?? 0}</strong><span>等待执行槽位</span></div>
        <div><strong>需求审核：{modeLabel(requirementReviewMode, POLICY_REVIEW_MODES[0])}</strong><span>固定只读 Reviewer</span></div>
        <div><strong>代码审核：{modeLabel(codeReviewMode, POLICY_REVIEW_MODES[1])}</strong><span>固定只读 Reviewer</span></div>
        <div><strong>同项目写入未隔离</strong><span>并发时可能修改同一目录</span></div>
        <div><strong>工作树隔离未启用</strong><span>当前不能安全隔离并行写入</span></div>
      </div>
      <div className="sa-team-members">
        <div className="sa-team-members-head">
          <strong>{enabledAgents.length} 名成员</strong>
          <span>固定 Preset · Host 匹配</span>
        </div>
        <ul>
          {enabledAgents.map(agent => (
            <li key={agent.agentId}>
              <span className={`sa-dot ${agent.runtimeStatus === 'busy' ? 'active' : agent.runtimeStatus === 'available' ? 'ok' : ''}`} />
              <span><strong>{agent.name}</strong><code>{agent.preset}</code></span>
              <em>{RUNTIME_STATUS_LABEL[agent.runtimeStatus]}</em>
            </li>
          ))}
        </ul>
      </div>
      <p className="sa-team-capability-line">
        当前仅全局并发上限 {maxConcurrentWorkers} 生效；项目级并发限制未接入。{' · '}
        {capabilities.orchestratorModelInheritance ? '主控模型继承已接入' : '主控模型继承未接入'}
        {' · '}
        {capabilities.roleModelOverride ? '角色模型覆盖已接入' : '角色模型覆盖未接入'}
        {' · '}
        {capabilities.projectWorkerLimit ? '项目级并发限制已接入' : '项目级并发限制未接入'}
      </p>
    </section>
  )
}

export function PolicyDialog({
  policy, loading, loadError, capabilities, maxConcurrentWorkers, health, agents, onReload, onSave, onClose,
}: {
  policy?: ProjectPolicy
  loading: boolean
  loadError?: string
  capabilities: WorkspaceCapabilities
  maxConcurrentWorkers: number
  health?: BoardView['health']
  agents: AgentView[]
  onReload: () => void
  onSave: (patch: Partial<ProjectPolicy>, expectedRevision: number) => Promise<PolicySaveResult>
  onClose: () => void
}) {
  const [draft, setDraft] = useState<ProjectPolicy | Partial<ProjectPolicy> | undefined>(policy)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()
  const [saved, setSaved] = useState<{ revision?: number }>()
  const baselineRef = useRef(policy)

  useEffect(() => {
    const previous = baselineRef.current
    setDraft(current => nextPolicyDraft(current, previous, policy))
    baselineRef.current = policy
  }, [policy])

  const policyDialog = useDialogFocus<HTMLDivElement>()
  const dirty = isPolicyDirty(draft, policy)
  const unavailableReviews = draft
    ? POLICY_REVIEW_MODES.filter(item => draft[item.key] === 'automatic' && !reviewAgent(item, agents))
    : []
  const blocked = loading || Boolean(loadError) || !policy || !draft || unavailableReviews.length > 0
  const markEdited = (): void => { setSaved(undefined) }
  const patchFlag = (key: PolicyFlag, value: boolean): void => {
    markEdited()
    setDraft(prev => prev ? ({ ...prev, [key]: value }) : prev)
  }
  const patchReviewMode = (key: PolicyReviewModeKey, value: ProjectPolicy['requirementReviewMode']): void => {
    markEdited()
    setDraft(prev => prev ? ({ ...prev, [key]: value }) : prev)
  }
  const patchNumber = (key: PolicyNumber, value: number): void => {
    markEdited()
    setDraft(prev => prev ? ({ ...prev, [key]: value }) : prev)
  }
  const requestClose = (): void => {
    if (!saving && shouldClosePolicy(dirty, () => window.confirm('团队运行设置还有未保存修改，确定关闭？'))) onClose()
  }

  const save = async (): Promise<void> => {
    if (!policy || !draft || blocked) return
    const { patch, expectedRevision } = policySavePayload(draft, policy)
    if (Object.keys(patch).length === 0) return
    setSaving(true)
    setError(undefined)
    try {
      const result = await onSave(patch, expectedRevision)
      if (result.ok) {
        setSaved({ revision: result.revision })
        setError(undefined)
      } else setError(result.error || '保存失败，请检查策略取值后重试')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="sa-modal-backdrop" role="presentation" onMouseDown={requestClose}>
      <div ref={policyDialog} onKeyDown={dialogKeys(policyDialog, requestClose)} className="sa-modal sa-policy" role="dialog" aria-modal="true" aria-label="团队运行设置" onMouseDown={event => event.stopPropagation()}>
        <button className="sa-modal-close" onClick={requestClose} aria-label="关闭" disabled={saving}>×</button>
        <header className="sa-policy-head">
          <p className="sa-kicker">项目级运行边界</p>
          <h3>团队运行设置</h3>
          <p>控制本项目的推进、审核、重试与交付权限。审核节点始终保留，策略只决定何时派发固定只读 Reviewer。</p>
        </header>

        <TeamRuntimeSummary
          capabilities={capabilities}
          maxConcurrentWorkers={maxConcurrentWorkers}
          health={health}
          agents={agents}
          autonomy={draft?.autonomy}
          requirementReviewMode={draft?.requirementReviewMode}
          codeReviewMode={draft?.codeReviewMode}
        />

        {loading && <div className="sa-policy-state"><strong>正在读取项目策略</strong><span>读取完成前不能保存，避免用默认值覆盖项目配置。</span></div>}
        {!loading && loadError && (
          <div className="sa-policy-state error" role="alert">
            <strong>{loadError}</strong>
            <span>当前策略版本未知，已禁止保存。</span>
            <button className="sa-btn small" onClick={onReload}>重新读取</button>
          </div>
        )}

        {policy && draft ? (
          <div className="sa-policy-grid">
            <section className="sa-policy-group sa-policy-review-group">
              <header><h4>推进与审核</h4><span>决定谁推进、谁独立审核</span></header>
              <div className="sa-policy-options">
                {AUTONOMY_OPTIONS.map(option => (
                  <label key={option.value} className={`sa-policy-option ${draft.autonomy === option.value ? 'selected' : ''}`}>
                    <input
                      type="radio"
                      name="sa-policy-autonomy"
                      checked={draft.autonomy === option.value}
                      onChange={() => {
                        markEdited()
                        setDraft(prev => prev ? ({ ...prev, autonomy: option.value }) : prev)
                      }}
                    />
                    <span><strong>{option.label}</strong><em>{option.hint}</em></span>
                  </label>
                ))}
              </div>
              <div className="sa-policy-review-modes">
                {POLICY_REVIEW_MODES.map(item => {
                  // 审核节点只派发 Host 固定 Reviewer；这里必须按 Host 实际上报的
                  // agentId + preset + assignable 状态判断，不能把静态常量当成已绑定。
                  const reviewer = reviewAgent(item, agents)
                  return (
                  <fieldset key={item.key} className="sa-policy-review-mode">
                    <legend>
                      <strong>{item.label}</strong>
                      <code>{item.agentId} · {item.preset} · read-only</code>
                      <span className={`sa-policy-reviewer-binding ${reviewer ? 'bound' : 'unbound'}`}>
                        {reviewer ? `已绑定 · ${reviewer.name}` : '未绑定 · 请启用固定 Reviewer'}
                      </span>
                    </legend>
                    <div role="radiogroup" aria-label={`${item.label}派发方式`}>
                      {REVIEW_MODE_OPTIONS.map(option => (
                        <label key={option.value} className={draft[item.key] === option.value ? 'selected' : ''}>
                          <input
                            type="radio"
                            name={`sa-policy-${item.key}`}
                            checked={draft[item.key] === option.value}
                            onChange={() => patchReviewMode(item.key, option.value)}
                          />
                          <span><strong>{option.label}</strong><em>{option.hint}</em></span>
                        </label>
                      ))}
                    </div>
                    {draft[item.key] === 'automatic' && !reviewer && (
                      <p className="sa-policy-review-invalid" role="alert">
                        <strong>{item.label}自动派发当前不可生效</strong>
                        <span>请先启用固定 Reviewer 或改为人工启动，再保存设置。</span>
                      </p>
                    )}
                  </fieldset>
                  )
                })}
              </div>
              <p className="sa-policy-review-note">
                审核节点始终保留；人工启动只决定何时派发 Reviewer，不代表审核通过或最终验收。
              </p>
              <div className="sa-policy-flags">
                {POLICY_FLAGS.map(item => {
                  const value = Boolean(draft[item.key])
                  return (
                    <label key={item.key} className="sa-policy-flag">
                      <input type="checkbox" checked={value} onChange={event => patchFlag(item.key, event.target.checked)} />
                      <span><strong>{item.label}</strong><em>{item.hint}</em></span>
                    </label>
                  )
                })}
              </div>
            </section>

            <section className="sa-policy-group">
              <header><h4>模型路由</h4><span>当前只展示真实接入能力</span></header>
              <div className="sa-policy-route">
                <div className="sa-policy-route-target">
                  <strong>模型路由尚未接入</strong>
                  <span>目标顺序为 Agent 显式覆盖 → 跟随主控实际模型 → 团队固定模型。当前会话创建接口没有模型参数，不能提供可编辑下拉框。</span>
                </div>
                <div className="sa-policy-capabilities model">
                  <div><strong>{capabilities.orchestratorModelInheritance ? '主控模型继承已接入' : '主控模型继承未接入'}</strong><span>执行 Agent 不会隐式继承或切换主控会话模型。</span></div>
                  <div><strong>{capabilities.roleModelOverride ? '角色模型覆盖已接入' : '角色模型覆盖未接入'}</strong><span>没有会话级模型快照前，不提供按 Agent 选择模型的假开关。</span></div>
                </div>
              </div>
              <div className="sa-policy-agent-list">
                <div className="sa-policy-agent-list-head"><strong>运行成员</strong><span>{agents.filter(agent => agent.enabled).length} 名启用</span></div>
                {agents.length === 0 && <p className="sa-muted">Host 尚未上报运行成员。</p>}
                {agents.map(agent => (
                  <div key={agent.agentId} className="sa-policy-agent">
                    <span className={`sa-dot ${agent.runtimeStatus === 'busy' ? 'active' : agent.runtimeStatus === 'available' ? 'ok' : ''}`} />
                    <span><strong>{agent.name}</strong><code>{agent.preset}</code></span>
                    <em>{agent.enabled ? RUNTIME_STATUS_LABEL[agent.runtimeStatus] : '已停用'}</em>
                  </div>
                ))}
              </div>
            </section>

            <section className="sa-policy-group">
              <header><h4>运行上限</h4><span>限制失败成本、返工与会话时长</span></header>
              <div className="sa-policy-numbers">
                {POLICY_NUMBERS.map(item => (
                  <label key={item.key} className="sa-policy-number">
                    <span>{item.label}<em>{item.hint}</em></span>
                    <input
                      className="sa-input"
                      type="number"
                      min={item.min}
                      max={item.max}
                      value={Number(draft[item.key] ?? item.min)}
                      onChange={event => patchNumber(item.key, Number(event.target.value))}
                    />
                  </label>
                ))}
              </div>
            </section>

            <section className="sa-policy-group">
              <header><h4>并发与写入隔离</h4><span>只读展示 Host 当前强制边界</span></header>
              <div className="sa-policy-runtime-facts">
                <div><strong>执行中 {health?.workers ?? 0} / {maxConcurrentWorkers}</strong><span>实际运行 / 全局上限</span></div>
                <div><strong>队列 {health?.queue ?? 0}</strong><span>等待执行槽位</span></div>
                <div><strong>同项目写入未隔离</strong><span>并发时可能修改同一目录</span></div>
                <div><strong>工作树隔离未启用</strong><span>不能把任务分支当成独立工作目录</span></div>
              </div>
              <div className="sa-policy-concurrency-note">
                <strong>当前唯一硬限制是全局并发上限 {maxConcurrentWorkers}</strong>
                <span>项目级并发配额、同项目写锁与工作树隔离均未接入；写入隔离落地前不开放项目级并行写入。</span>
              </div>
            </section>

            <section className="sa-policy-group">
              <header><h4>代码交付权限</h4><span>提交、推送与合并分开授权</span></header>
              <div className="sa-policy-flags">
                {POLICY_DELIVERY_FLAGS.map(item => (
                  <label key={item.key} className="sa-policy-flag">
                    <input type="checkbox" checked={Boolean(draft[item.key])} onChange={event => patchFlag(item.key, event.target.checked)} />
                    <span><strong>{item.label}</strong><em>{item.hint}</em></span>
                  </label>
                ))}
              </div>
              <div className="sa-policy-capabilities">
                <div><strong>{capabilities.autoPush ? '自动推送已接入' : '自动推送未接入'}</strong><span>保存策略不会触发推送；仍需明确权限与人工操作。</span></div>
                <div><strong>{capabilities.autoMerge ? '自动合并已接入' : '自动合并未接入'}</strong><span>合并仍应由人工审批，不能由界面开关绕过。</span></div>
              </div>
            </section>
          </div>
        ) : (!loading && !loadError && (
          <div className="sa-policy-state"><strong>尚未读取到项目策略</strong><span>请重新读取后再修改，不能用空草稿覆盖项目设置。</span><button className="sa-btn small" onClick={onReload}>重新读取</button></div>
        ))}

        {error && <p className="sa-policy-error" role="alert">{error}</p>}
        {saved && <p className="sa-policy-saved" role="status">{policySaveNotice(saved)}</p>}
        <footer className="sa-modal-foot sa-policy-foot">
          <span className={dirty || unavailableReviews.length > 0 ? 'dirty' : ''}>
            {unavailableReviews.length > 0
              ? '存在不可生效配置，保存已阻止'
              : saved ? '已保存，可继续调整' : dirty ? '有未保存修改' : '策略已同步'}
          </span>
          <button className="sa-btn" onClick={requestClose} disabled={saving}>取消</button>
          <button className="sa-btn primary" onClick={() => void save()} disabled={saving || blocked || !dirty}>
            {saving ? '保存中…' : '保存设置'}
          </button>
        </footer>
      </div>
    </div>
  )
}

/**
 * 执行操作条：主推进按钮默认放进协作图里「下一步」那张卡片，
 * 图收起或图上没有可点的下一步时，这里顶上主按钮兜底，避免入口消失。
 * 其余动作（补充上下文 / 看执行会话 / 完整记录）始终留在这里。
 */
export function TaskActions({ task, act, hidePrimary, readOnlyExecution = false, onLocate, onProvide, onOpenConversation, onOpenRecord }: {
  task: TaskWorkflow
  act: (action: NextAction['kind']) => Promise<string | undefined>
  hidePrimary?: boolean
  readOnlyExecution?: boolean
  onLocate?: () => void
  onProvide: () => void
  onOpenConversation: () => void
  onOpenRecord: () => void
}) {
  const waiting = task.nextAction.kind === 'none' || task.nextAction.kind === 'wait'
  // 主推进按钮要自己管住 pending 与失败原因：只靠任务状态变化复位，接口报错或超时会让按钮永远「处理中」。
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState<string>()
  const run = async (action: NextAction['kind']): Promise<void> => {
    if (pending) return
    setFailed(undefined)
    setPending(true)
    try {
      const reason = await act(action)
      if (reason) setFailed(reason)
    } catch (error) {
      setFailed(error instanceof Error ? error.message : String(error))
    } finally {
      setPending(false)
    }
  }
  // 任务被推进后旧失败提示不再成立。
  useEffect(() => { setFailed(undefined) }, [task.ticket.status, task.ticket.updatedAt, task.nextAction.kind])
  return (
    <div className="sa-trace-actions">
      <div className="sa-next-main">
        <p className="sa-kicker">下一步</p>
        <strong>{task.nextAction.label}</strong>
        {hidePrimary && (
          <button type="button" className="sa-next-where" onClick={onLocate}>在上方协作图里点这一步的卡片执行 ▶</button>
        )}
      </div>
      <div className="sa-next-actions">
        {!hidePrimary && (!readOnlyExecution || !waiting) && (
          <button
            className={`sa-btn ${waiting ? '' : 'primary'}`}
            disabled={waiting || pending}
            onClick={() => void run(task.nextAction.kind)}
          >
            {pending ? '处理中…' : ctaLabelForKind(task.nextAction.kind, task.nextAction.label)}
          </button>
        )}
        {['BLOCKED', 'FAILED'].includes(task.ticket.status) && (!readOnlyExecution || task.nextAction.kind !== 'provide-context') && (
          <button className="sa-btn" onClick={onProvide}>补充上下文</button>
        )}
        {(!readOnlyExecution || task.nodes.some(node => Boolean(node.sessionId))) && <button className="sa-btn" onClick={onOpenConversation}>{readOnlyExecution ? '查看执行记录' : '看执行会话'}</button>}
        {!readOnlyExecution && <button className="sa-text-btn" onClick={onOpenRecord}>完整记录</button>}
      </div>
      {failed && (
        <p className="sa-next-error" role="alert">
          {failed}
          <button className="sa-text-btn" onClick={() => void run(task.nextAction.kind)}>重试</button>
        </p>
      )}
      <p className="sa-next-hint">{task.nextAction.detail ?? advanceHint(task)}</p>
    </div>
  )
}

function ContextStrip({ task, onProvide, onRefresh }: {
  task: TaskWorkflow
  onProvide: () => void
  onRefresh: () => void
}) {
  const context = task.context
  if (context.status === 'missing') {
    return (
      <section className="sa-context missing">
        <div>
          <strong>缺少上下文，无法继续</strong>
          <p>{context.missing.join('；') || '当前阶段需要已有需求或方案。'}</p>
        </div>
        <button className="sa-btn small primary" onClick={onProvide}>补充上下文</button>
      </section>
    )
  }
  if (context.status === 'stale') {
    return (
      <section className="sa-context stale">
        <div>
          <strong>上下文已过期</strong>
          <p>{context.stale.join('；')}</p>
        </div>
        <button className="sa-btn small" onClick={onRefresh}>重新导入并继续</button>
      </section>
    )
  }
  return (
    <section className="sa-context complete">
      <span className="sa-dot ok" />
      <span>上下文完整</span>
      {context.origin && <em>{KIND_LABEL[context.origin.kind] ?? context.origin.kind} · {context.origin.title}</em>}
      {context.importedStages.length > 0 && (
        <em title={context.importedStages.map(item => `${STAGE_LABEL[item.stage]}：${item.source.title}`).join('\n')}>
          已导入 {context.importedStages.length} 个阶段 · {context.importedStages.map(item => STAGE_LABEL[item.stage]).join('、')}
        </em>
      )}
      <button className="sa-text-btn" onClick={onProvide}>调整</button>
    </section>
  )
}

/** 下一步要做、但还没开始的阶段节点：图上要留一张可点的卡片，而不是只有一句「未开始」。 */
export function nextStageNode(task: TaskWorkflow): WorkflowNode | undefined {
  const kind = task.nextAction.kind
  if (kind === 'none' || kind === 'wait') return undefined
  return task.nodes.find(node => node.kind !== 'orchestrator'
    && !node.imported
    && node.stage === task.currentStage
    && !['PASSED', 'CANCELLED'].includes(node.status))
}

export function WorkflowTree({ task, onOpen, onSelect, onAct, onProvide }: {
  task: TaskWorkflow
  onOpen: (node: WorkflowNode) => void
  onSelect: () => void
  onAct: (action: NextAction['kind']) => Promise<string | undefined> | void
  onProvide: () => void
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [acting, setActing] = useState(false)
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const root = task.nodes.find(node => node.kind === 'orchestrator')
  const members = task.nodes.filter(node => node.kind !== 'orchestrator')
  const next = nextStageNode(task)
  // 没有执行记录的阶段默认不画：图只回答「谁真的在做、做到哪」，阶段计划由上面的步骤条表达。
  // 例外是下一步：把它画成一张「未开始」卡片，用户才能在图上直接开始这一步。
  const executed = members.filter(node => node.imported
    || Boolean(node.sessionId)
    || ['IN_PROGRESS', 'RUNNING', 'REVIEW', 'BLOCKED', 'FAILED', 'PASSED', 'COMPLETED'].includes(node.status)
    || (node.attempt ?? 0) > 0
    || (node.metrics?.messages ?? 0) > 0)
  const visible = next && !executed.includes(next)
    ? members.filter(node => executed.includes(node) || node === next)
    : executed
  const hiddenCount = members.length - visible.length
  const runNext = async (): Promise<void> => {
    if (acting) return
    const kind = task.nextAction.kind
    // 只看不写的动作（验收、补充上下文）只是打开面板，不必进 pending。
    if (kind === 'provide-context') { onProvide(); return }
    if (kind === 'review' || kind === 'approve') { onAct(kind); return }
    setActing(true)
    // 动作自己会返回失败文案；不管成败都在这里退出处理中，不能只等 task.updatedAt 变化。
    try { await onAct(kind) } finally { setActing(false) }
  }
  useEffect(() => { setActing(false) }, [task.ticket.status, task.ticket.updatedAt, task.nextAction.kind])
  const [containerWidth, setContainerWidth] = useState(0)
  useEffect(() => {
    const el = scrollRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(entries => {
      const next = entries[0]?.contentRect.width ?? 0
      setContainerWidth(current => (Math.abs(current - next) > 1 ? next : current))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const GAP = 14
  const PAD = 16
  const MEMBER_TOP = 218
  const available = containerWidth > 0 ? containerWidth : 560
  const CARD_W = Math.max(
    148,
    Math.min(196, Math.floor((available - PAD * 2 - GAP * Math.max(0, visible.length - 1)) / Math.max(1, visible.length))),
  )
  const MAIN_W = Math.min(320, Math.max(240, available - PAD * 2))
  const rowWidth = Math.max(0, visible.length * (CARD_W + GAP) - GAP)
  const canvasWidth = Math.max(available, PAD * 2 + rowWidth)
  // 成员行以画布中线为轴居中：少节点时不会全挤在左侧，多节点时两侧留白相等。
  const rowLeft = Math.max(PAD, Math.round((canvasWidth - rowWidth) / 2))
  const mainBottom = 24 + 126
  const expanded = expandedId !== null

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollLeft = Math.max(0, (el.scrollWidth - el.clientWidth) / 2)
  }, [task.ticket.ticketId, visible.length, containerWidth])

  return (
    <div className="sa-graph" ref={scrollRef} aria-label="Agent 协作关系图">
      <div className={`sa-graph-canvas ${expanded ? 'expanded' : ''}`} style={{ width: canvasWidth }}>
        {visible.length > 0 && (
          <svg className="sa-graph-edges" width={canvasWidth} height={expanded ? 680 : 560} aria-hidden>
            <defs>
              <marker id="sa-arrow-blue" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="#4a90e2" />
              </marker>
              <marker id="sa-arrow-gray" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="#b0b8c4" />
              </marker>
            </defs>
            {visible.map((node, index) => {
              const targetX = rowLeft + index * (CARD_W + GAP) + CARD_W / 2
              const pendingNext = next === node
              const archived = node.imported || node.status === 'CANCELLED' || pendingNext
              const color = archived ? '#b0b8c4' : '#4a90e2'
              return (
                <path
                  key={`edge:${node.nodeId}`}
                  d={`M ${canvasWidth / 2} ${mainBottom} C ${canvasWidth / 2} ${mainBottom + 72}, ${targetX} ${MEMBER_TOP - 72}, ${targetX} ${MEMBER_TOP}`}
                  fill="none"
                  stroke={color}
                  strokeWidth="1.5"
                  strokeDasharray="5 4"
                  markerEnd={archived ? 'url(#sa-arrow-gray)' : 'url(#sa-arrow-blue)'}
                />
              )
            })}
          </svg>
        )}
        {root && (
          <article
            className={`sa-node-main ${statusClass(root.status)}`}
            style={{ left: (canvasWidth - MAIN_W) / 2, top: 24, width: MAIN_W }}
          >
            <header>
              <span className="sa-role orchestrator">{root.roleLabel || '主控 Agent'}</span>
              <span className="sa-node-kind">调度与管理</span>
            </header>
            <p className="sa-node-title">{root.title || '主控 Agent'}</p>
            <p className="sa-node-sub">{task.flowLabel} · {task.currentStageLabel} · {task.progress.passed}/{task.progress.total} 步</p>
            <div className={`sa-wf-bar ${statusClass(root.status)}`}>
              <span className={`sa-dot ${statusClass(root.status)}`} />
              <span className="sa-wf-bar-state">{NODE_STATUS_LABEL[root.status] ?? '运行中'}</span>
              {root.metrics && <span className="sa-wf-bar-activity">{root.metrics.messages} 消息 · {root.metrics.toolCalls} 工具</span>}
            </div>
          </article>
        )}
        {visible.map((node, index) => {
          const status = statusClass(node.status)
          const pendingNext = next === node
          const current = !isTerminalTaskStatus(task.ticket.status) && !pendingNext && !node.imported && node.stage === task.currentStage && node.status !== 'PASSED'
          const stateText = node.imported ? '历史导入' : NODE_STATUS_LABEL[node.status] ?? node.status
          const activity = node.metrics
            ? `${node.metrics.messages} 消息 · ${node.metrics.toolCalls} 工具`
            : node.agentName ?? ''
          const open = expandedId === node.nodeId
          const archived = node.imported || node.status === 'CANCELLED'
          const edge = task.edges.find(item => item.to === node.nodeId && item.kind !== 'report')
          // 连线标签写动作短语，不写「分派/汇报」两个字让人猜是谁对谁。
          const linkLabel = pendingNext
            ? '下一步'
            : archived
              ? '导入'
              : edge
                ? `分派给 ${node.roleLabel}`
                : '汇报'
          return (
            <React.Fragment key={node.nodeId}>
              {linkLabel && (
                <span
                  className={`sa-graph-edge-label ${archived ? 'archived' : ''} ${pendingNext ? 'next' : ''}`}
                  style={{ left: rowLeft + index * (CARD_W + GAP) + CARD_W / 2, top: MEMBER_TOP - 44 }}
                >
                  {linkLabel}
                </span>
              )}
              <article
                className={`sa-node ${status} ${archived ? 'archived' : ''} ${current ? 'current' : ''} ${pendingNext ? 'next' : ''} ${open ? 'expanded' : ''}`}
                style={{ left: rowLeft + index * (CARD_W + GAP), top: MEMBER_TOP, width: CARD_W }}
              >
                <header>
                  <button
                    type="button"
                    className="sa-node-toggle"
                    aria-expanded={open}
                    aria-controls={`sa-node-detail-${node.nodeId}`}
                    onClick={() => setExpandedId(open ? null : node.nodeId)}
                  >
                    <span className={`sa-role ${node.role}`}>{node.roleLabel}</span>
                    <span className="sa-node-step">{node.imported ? '导' : index + 1}</span>
                    <span className="sa-node-caret">{open ? '▴' : '▾'}</span>
                  </button>
                </header>
                <p className="sa-node-title" title={node.title}>{node.title || node.roleLabel}</p>
                <p className="sa-node-sub">{node.summary || (node.imported ? '已导入历史上下文。' : pendingNext ? '这一步还没开始。' : '执行中。')}</p>
                {pendingNext && (
                  <div className="sa-node-cta">
                    <button className="sa-btn primary" onClick={() => void runNext()} disabled={acting} title={task.nextAction.detail ?? undefined}>
                      {acting ? '处理中…' : ctaLabelForKind(task.nextAction.kind, task.nextAction.label)}
                    </button>
                  </div>
                )}
                {open && (
                  <div className="sa-node-detail" id={`sa-node-detail-${node.nodeId}`}>
                    {node.attempt ? <div>第 {node.attempt} 次执行</div> : null}
                    {node.metrics ? <div>{node.metrics.messages} 条消息 · {node.metrics.toolCalls} 次工具 · {duration(node.metrics.durationMs)}</div> : null}
                    {node.artifacts.map(artifact => (
                      <span key={`${artifact.kind}:${artifact.id}`} className="sa-chip">
                        {KIND_LABEL[artifact.kind] ?? artifact.kind} · {artifact.title || artifact.id}
                      </span>
                    ))}
                    <div className="sa-node-actions">
                      {node.canOpenSession && node.sessionId && <button className="sa-text-btn" onClick={() => onOpen(node)}>打开会话</button>}
                      {current && <button className="sa-text-btn" onClick={onSelect}>任务详情</button>}
                    </div>
                  </div>
                )}
                <div className={`sa-wf-bar ${status}`}>
                  <span className={`sa-dot ${status}`} />
                  <span className="sa-wf-bar-state">{stateText}</span>
                  {activity && <span className="sa-wf-bar-activity" title={activity}>{activity}</span>}
                </div>
              </article>
            </React.Fragment>
          )
        })}
        {visible.length === 0 && (
          <div className="sa-graph-empty">
            <strong>还没有 Agent 执行记录</strong>
            <span>启动任务后，这里显示主控与实际执行节点的协作关系，下一步会作为一张可点的卡片出现。</span>
          </div>
        )}
        <div className="sa-graph-hint">
          {hiddenCount > 0 ? `已隐藏 ${hiddenCount} 个后续阶段 · ` : ''}
          已执行的 Agent + 下一步卡片 · 并行分支以主控为中轴左右对称
          {visible.length > 3 ? ' · 横向滚动查看' : ''}
        </div>
      </div>
    </div>
  )
}

function ContextDrawer({ store, task, onClose }: {
  store: SuperagentStore
  task: TaskWorkflow
  onClose: () => void
}) {
  const snap = useSyncExternalStore(store.subscribe, () => store.snapshot())
  const [tab, setTab] = useState<'asset' | 'text'>('asset')
  const [picked, setPicked] = useState<WorkbenchContextItem>()
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  // 开发交付说明：当前缺「开发交付」时默认勾选，避免用户挂了文本却因未勾选而 missing 不变。
  const [asDevelopment, setAsDevelopment] = useState(() => task.context.missing.includes('开发交付'))
  const [busy, setBusy] = useState(false)

  useEffect(() => { void store.loadContext(true) }, [store])
  const [saveError, setSaveError] = useState('')
  const drawer = useDialogFocus<HTMLElement>()
  const requestClose = () => { if (!busy) onClose() }

  const items = snap.contextItems ?? []
  const submit = async (): Promise<void> => {
    if (busy) return
    let input: AttachContextInput | undefined
    if (tab === 'text') {
      if (!body.trim()) return
      input = {
        ticketId: task.ticket.ticketId,
        source: { kind: 'text', id: `text-${Date.now().toString(36)}`, title: title.trim() || '粘贴的上下文' },
        text: body.trim(),
        summary: body.trim().slice(0, 480),
        ...(asDevelopment ? { stage: 'development' as const } : {}),
      }
    } else if (picked) {
      input = {
        ticketId: task.ticket.ticketId,
        source: {
          kind: picked.kind, id: picked.id, title: picked.title, moduleId: picked.moduleId,
          revision: picked.revision, updatedAt: picked.updatedAt,
        },
        summary: picked.summary,
      }
    }
    if (!input) return
    const payload = input
    await save(() => store.attachContext(payload))
  }

  const save = async (action: () => Promise<boolean>) => {
    setBusy(true)
    setSaveError('')
    const ok = await action()
    setBusy(false)
    if (ok) onClose()
    else setSaveError(store.snapshot().error || '无法确认上下文保存结果，请刷新任务后核对')
  }

  return (
    <div className="sa-drawer-backdrop" role="presentation" onMouseDown={requestClose}>
      <aside ref={drawer} onKeyDown={dialogKeys(drawer, requestClose)} className="sa-drawer" role="dialog" aria-modal="true" aria-label="补充上下文" onMouseDown={event => event.stopPropagation()}>
        <header>
          <div>
            <p className="sa-kicker">{task.ticket.ticketId}</p>
            <h3>补充上下文</h3>
          </div>
          <button className="sa-modal-close" disabled={busy} onClick={requestClose} aria-label="关闭">×</button>
        </header>
        <p className="sa-sub">
          {task.context.status === 'complete'
            ? '当前上下文已完整。如需更正来源或补充说明，可继续追加。'
            : `缺少：${task.context.missing.join('；') || '当前阶段需要上下文'}`}
        </p>

        <nav className="sa-tabs">
          <button className={tab === 'asset' ? 'active' : ''} onClick={() => setTab('asset')}>已有资产</button>
          <button className={tab === 'text' ? 'active' : ''} onClick={() => setTab('text')}>粘贴文本</button>
        </nav>

        {tab === 'asset' && (
          <div className="sa-drawer-list">
            {snap.contextLoading && <p className="sa-muted">读取工作台资产…</p>}
            {snap.contextError && <p className="sa-app-error" role="alert">{snap.contextError}
              <button type="button" className="sa-btn" onClick={() => void store.loadContext(true)}>重新读取资产</button>
            </p>}
            {!snap.contextLoading && !snap.contextError && items.length === 0 && <p className="sa-muted">工作台没有可导入的需求或方案。</p>}
            {items.map(item => (
              <button
                key={`${item.kind}:${item.id}`}
                className={`sa-drawer-item ${picked?.id === item.id && picked.kind === item.kind ? 'selected' : ''}`}
                onClick={() => setPicked(item)}
              >
                <span className="sa-chip">{KIND_LABEL[item.kind] ?? item.kind}</span>
                <strong>{item.title}</strong>
                <em>{item.id}{item.updatedAt ? ` · ${time(item.updatedAt)}` : ''}</em>
                <p>{item.summary}</p>
              </button>
            ))}
          </div>
        )}

        {tab === 'text' && (
          <div className="sa-drawer-text">
            <label className="sa-field"><span>标题</span><input value={title} onChange={event => setTitle(event.target.value)} placeholder={asDevelopment ? '例如：开发交付说明' : '例如：需求补充说明'} /></label>
            <label className="sa-field"><span>正文</span><textarea rows={7} value={body} onChange={event => setBody(event.target.value)} placeholder={asDevelopment ? '粘贴代码变更摘要、交付范围、验证结果或 diff 说明' : '粘贴需求、方案、会议记录或约束条件'} /></label>
            <label className="sa-check"><input type="checkbox" checked={asDevelopment} onChange={event => setAsDevelopment(event.target.checked)} />作为「开发交付」上下文挂入（解除开发交付恒缺）</label>
          </div>
        )}

        {task.context.importedStages.length > 0 && (
          <section className="sa-drawer-history">
            <h4>已导入的历史步骤</h4>
            {task.context.importedStages.map(item => (
              <p key={`${item.stage}:${item.source.kind}:${item.source.id}`}>
                <span className="sa-chip">{STAGE_LABEL[item.stage]}</span> {item.source.title}
              </p>
            ))}
          </section>
        )}

        {saveError && <p className="sa-app-error" role="alert">{saveError}</p>}
        <footer>
          <button className="sa-btn" disabled={busy} onClick={requestClose}>取消</button>
          {(task.context.stale.length > 0 || (task.context.status === 'complete' && task.ticket.status === 'BLOCKED')) && (
            <button className="sa-btn" disabled={busy} onClick={() => {
              void save(() => store.refreshContext(task.ticket.ticketId))
            }}>重新导入并继续</button>
          )}
          <button className="sa-btn primary" disabled={busy || (tab === 'asset' ? !picked : !body.trim())} onClick={() => void submit()}>
            {busy ? '补充中…' : task.context.status === 'complete' ? '保存上下文' : '补充并继续'}
          </button>
        </footer>
      </aside>
    </div>
  )
}

function ExecutionEvidence({ collapsible, children }: { collapsible: boolean; children: React.ReactNode }) {
  if (!collapsible) return <>{children}</>
  return <details className="sa-progress-evidence">
    <summary><strong>执行记录与交付</strong><span>Agent、产物、通讯与上下文</span></summary>
    <div className="sa-progress-evidence-body">{children}</div>
  </details>
}
