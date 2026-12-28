import { navigationTabTarget } from '../../navigation.js'
import { scenarioRegistry } from '../../../scenarios/builtins.js'
import React, { useEffect, useId, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type {
  Decision, RetryMode, ReviewTargetKind, TaskWorkflow, TicketDetailView, SessionToolAuditView, VersionHandoffInput,
} from '../../../superagent/shared/api.js'
import { participantsOf, type TicketPodView } from './agentCenterView.js'
import { Banner, EmptyBlock, LoadingBlock, StatusTag } from './AgentCenterCommon.js'
import { STATUS_LABEL } from '../../../superagent/client/labels.js'
import { Badge, trapDialogTab } from '../../ui.js'
import { TicketOverviewTab } from './drawer/TicketOverviewTab.js'
import { TicketWorkflowTab } from './drawer/TicketWorkflowTab.js'
import { TicketParticipantsTab } from './drawer/TicketParticipantsTab.js'
import { TicketArtifactsTab } from './drawer/TicketArtifactsTab.js'
import { TicketEventsTab } from './drawer/TicketEventsTab.js'

export type DrawerTab = 'overview' | 'workflow' | 'participants' | 'artifacts' | 'events'

const TABS: { id: DrawerTab; label: string }[] = [
  { id: 'overview', label: '总览' },
  { id: 'workflow', label: '执行流程' },
  { id: 'participants', label: '成员' },
  { id: 'artifacts', label: '交付物' },
  { id: 'events', label: '事件' },
]

/**
 * 右侧需求详情 Drawer（桌面 420px 固定，窄屏覆盖/全屏）。
 *
 * 容器复用：切换 Ticket 不卸载，只换内容并保留当前 Tab；关闭只清选中（由页面 closeDetail 负责）。
 * 打开时焦点进入关闭按钮，关闭后还原到触发卡片；Esc 关闭；历史记录只读。
 */
export function TicketDetailDrawer({ detail, task, pod, tab, onTab, onClose, nodeFocusId, isHistory, busy, actionError, detailLoading, detailError, onOpenSession, onOpenWork, onToolAudit, onAction, onRetry, onConfirmHandoff, onStartReview, pendingDecision, onDecide, onApprove, onRefresh, onReadOnlyHistory, onClearActionError }: {
  detail?: TicketDetailView
  task?: TaskWorkflow
  pod?: TicketPodView
  tab: DrawerTab
  onTab: (tab: DrawerTab) => void
  onClose: () => void
  nodeFocusId?: string
  isHistory: boolean
  busy?: string
  actionError?: string
  detailLoading?: boolean
  detailError?: string
  onOpenWork?: (id: string) => void
  onToolAudit?: (ticketId: string, sessionId: string) => Promise<SessionToolAuditView>
  onOpenSession: (sessionId: string) => void
  onAction: (kind: 'start' | 'continue' | 'pause' | 'resume' | 'cancel') => void
  onRetry: (mode: RetryMode) => void
  onConfirmHandoff?: (input: VersionHandoffInput) => void
  onStartReview: (target: ReviewTargetKind) => void
  pendingDecision?: import('../../../superagent/client/human-decision.ts').PendingTicketDecision
  onDecide: (decision: Decision, note: string, replay?: boolean) => void
  onApprove: (approvalId: string, approve: boolean, scope: 'once' | 'session' | 'ticket') => void
  onRefresh: () => void
  onReadOnlyHistory: () => void
  onClearActionError?: () => void
}): React.ReactElement {
  const drawerRef = useRef<HTMLElement>(null)
  const [overlay, setOverlay] = useState(false)
  const overlayRef = useRef(false)
  const closeRef = useRef<HTMLButtonElement>(null)
  const returnTo = useRef<HTMLElement | null>(null)
  const closeHandler = useRef(onClose)
  closeHandler.current = onClose
  const ticketId = pod?.ticket.ticketId ?? detail?.ticket.ticketId ?? task?.ticket.ticketId
  const ticketIdRef = useRef(ticketId)
  ticketIdRef.current = ticketId
  const title = pod?.ticket.title ?? detail?.ticket.title ?? '需求详情'
  const panelId = useId()
  useEffect(() => {
    const drawer = drawerRef.current
    const page = drawer?.closest<HTMLElement>('.twb-page')
    if (!drawer) return
    let initialized = false
    const update = () => {
      const layout = page?.querySelector<HTMLElement>('.twb-ac-with-drawer')
      const next = layout ? parseFloat(getComputedStyle(layout).paddingRight) < 1 : window.innerWidth <= 1100
      if (initialized && next && !overlayRef.current && !drawer.contains(document.activeElement)) closeRef.current?.focus()
      initialized = true
      overlayRef.current = next
      setOverlay(next)
    }
    update()
    window.addEventListener('resize', update)
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update)
    if (page) observer?.observe(page)
    return () => { window.removeEventListener('resize', update); observer?.disconnect() }
  }, [])


  // 打开：记住触发元素、焦点进关闭按钮；Esc 关闭；卸载时把焦点还给触发元素（或当前选中卡片）。
  useEffect(() => {
    returnTo.current = typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null)
    closeRef.current?.focus()
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented) return
      const drawer = drawerRef.current
      const nearest = event.target instanceof Element ? event.target.closest('[role="dialog"]') : null
      if (nearest && nearest !== drawer) return
      if (event.key === 'Tab' && overlayRef.current && drawer) { trapDialogTab(drawer, event); return }
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      closeHandler.current()
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      const target = returnTo.current
      if (target && document.contains(target)) target.focus?.({ preventScroll: true })
      else {
        const id = ticketIdRef.current
        const selector = id ? `[data-ac-ticket="${id}"]` : '[data-ac-ticket]'
        document.querySelector<HTMLElement>(selector + ' .twb-ac-pod-open')?.focus({ preventScroll: true })
      }
    }
  }, [])

  const showTab = tab === 'overview' || tab === 'workflow' || tab === 'participants' || tab === 'artifacts' || tab === 'events'

  const body = (): React.ReactNode => {
    if (!detail) {
      if (detailLoading) return <LoadingBlock text="正在读取需求详情…" />
      if (detailError) return <Banner tone="error" title="需求详情读取失败" detail={detailError} retry="重试" onRetry={onRefresh} busy={detailLoading} />
      return <EmptyBlock title="没有读取到这条需求" detail="可能已被移除，或读取请求尚未返回。" action={<button type="button" onClick={onRefresh}>重试</button>} />
    }
    if (!task || !pod) {
      return <div className="twb-ac-drawer-fallback">
        <div className="twb-ac-inline">
          <StatusTag status={detail.ticket.status} text={STATUS_LABEL[detail.ticket.status]} />
          <span>阶段 {detail.ticket.stage}</span>
          <code>{detail.ticket.ticketId}</code>
        </div>
        <p className="twb-ac-muted">工作流快照暂不可用，先显示需求基础记录与产物；读取成功后即可查看执行流程与成员。</p>
        {tab === 'artifacts' ? <TicketArtifactsTab detail={detail} onOpenWork={onOpenWork} onToolAudit={onToolAudit} /> : <Banner tone="warning" title="执行流程暂不可用" detail="项目工作流快照未读取成功；重试后恢复。" retry="重新读取" onRetry={onRefresh} />}
      </div>
    }
    if (!showTab) return null
    if (detail.ticket.ticketId !== task.ticket.ticketId || detail.ticket.projectId !== task.ticket.projectId) return detailLoading ? <LoadingBlock text="正在切换需求…" /> : <Banner tone="error" title="任务详情与当前选择不一致" detail="已隐藏不属于当前任务的记录；请原位重试。" retry="重试" onRetry={onRefresh} />
    const detailPod = { ...pod, participants: participantsOf(task, detail) }
    switch (tab) {
      case 'overview':
        return <TicketOverviewTab
          detail={detail}
          task={task}
          pod={detailPod}
          isHistory={isHistory || Boolean(detailError)}
          busy={busy}
          actionError={actionError}
          onOpenSession={onOpenSession}
          onAction={onAction}
          onRetry={onRetry}
          onConfirmHandoff={onConfirmHandoff}
          onStartReview={onStartReview}
          pendingDecision={pendingDecision}
          onDecide={onDecide}
          onApprove={onApprove}
          onRefresh={onRefresh}
          onOpenArtifacts={() => onTab('artifacts')}
          onClearActionError={onClearActionError}
        />
      case 'workflow':
        return <>
          <section aria-label="任务绑定的场景">
            {detail.ticket.scenarioComposition ? <>
              <h3>任务绑定的场景</h3>
              <p>{detail.ticket.scenarioComposition.requiredScenarioIds.map(id => scenarioRegistry.get(id)?.label ?? id).join('、')}</p>
              <p className="twb-ac-muted">建单配置 · 工作区版本 {detail.ticket.scenarioComposition.workspaceRevision} · 项目版本 {detail.ticket.scenarioComposition.projectRevision}</p>
            </> : <p className="twb-ac-muted">此任务未记录场景组合。</p>}
          </section>
          <TicketWorkflowTab detail={detail} task={task} pod={pod} nodeFocusId={nodeFocusId} onOpenSession={onOpenSession} />
        </>
      case 'participants':
        return <TicketParticipantsTab pod={detailPod} onOpenSession={onOpenSession} />
      case 'artifacts':
        return <TicketArtifactsTab detail={detail} onOpenWork={onOpenWork} onToolAudit={onToolAudit} />
      case 'events':
        return <TicketEventsTab task={task} detail={detail} />
      default:
        return null
    }
  }

  return <>{overlay && <div className="twb-ac-drawer-shade" aria-hidden="true" onMouseDown={onClose} />}
    <aside ref={drawerRef} tabIndex={-1} className="twb-ac-drawer" role="dialog" aria-modal={overlay || undefined} aria-label={`${title} 的需求详情`}>
    <header className="twb-ac-drawer-head">
      <div>
        <span className="twb-ac-eyebrow">需求详情</span>
        <h2>{title}</h2>
        <p className="twb-ac-muted">
          {ticketId && <code>{ticketId}</code>}
          {pod && <>{ticketId ? ' · ' : ''}{pod.typeLabel}</>}
          {pod && <> · {pod.statusLabel}</>}
          {isHistory && <Badge tone="gray">只读</Badge>}
        </p>
      </div>
      <button type="button" ref={closeRef} className="twb-ac-drawer-close" aria-label="关闭需求详情" onClick={onClose}><X size={16} /></button>
    </header>
    <div className="twb-ac-drawer-tabs" role="tablist" aria-label="需求详情分区">
      {TABS.map(item => <button
        type="button"
        key={item.id}
        role="tab"
        id={panelId + '-' + item.id}
        tabIndex={tab === item.id ? 0 : -1}
        aria-selected={tab === item.id}
        aria-controls={panelId}
        className={tab === item.id ? 'is-active' : undefined}
        onClick={() => onTab(item.id)}
        onKeyDown={event => {
          const next = navigationTabTarget(TABS, item.id, event.key)
          if (!next) return
          event.preventDefault()
          onTab(next.id)
          event.currentTarget.ownerDocument.getElementById(panelId + '-' + next.id)?.focus()
        }}
      >{item.label}</button>)}
    </div>
    <div className="twb-ac-drawer-body" id={panelId} role="tabpanel" aria-labelledby={panelId + '-' + tab} tabIndex={0}>
      {isHistory && <Banner tone="info" title="历史记录（只读）" detail="历史需求只保留查看入口；启动、暂停、验收、审批等写操作已隐藏。" onDismiss={undefined} />}
      {isHistory && <div className="twb-ac-inline"><button type="button" onClick={onReadOnlyHistory} className="twb-ac-link">返回历史记录列表</button></div>}
      {detail && detailError && <Banner tone="error" title="详情刷新失败，显示上一次成功快照" detail={detailError} retry="原位重试" onRetry={onRefresh} busy={detailLoading} />}
      {body()}
    </div>
  </aside></>
}
