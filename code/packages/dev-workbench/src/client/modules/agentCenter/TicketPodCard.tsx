import { scenarioRegistry } from '../../../scenarios/builtins.js'
import React from 'react'
import { Bot, GitBranch, MessageSquare, RefreshCw, TriangleAlert } from 'lucide-react'
import { STAGE_LABEL, STATUS_LABEL, clock } from '../../../superagent/client/labels.js'
import { ticketScenarioIds, type TicketDependency, type TicketPodView } from './agentCenterView.js'
import { Badge, type Tone } from '../../ui.js'
import { Progress, StatusTag, toneOf } from './AgentCenterCommon.js'
import { TicketPodGraph } from './TicketPodGraph.js'

/**
 * 活动画布里的需求 Pod 卡。六层信息，全部来自 TicketPodView：
 *   ① 身份（标题 / 编号 / 类型 / 状态）
 *   ② 状态句与等待原因（队列位次、等待对象）
 *   ③ 当前执行者 / 团队 / 阶段进度
 *   ④ 风险与人工事项（审批、阻塞、失败、上下文、状态待同步）
 *   ⑤ 依赖锚点（前置需求状态，不画悬空连线）
 *   ⑥ 真实工作流节点小画布 + 最近活动 / 更新时间
 * 卡片空白处打开详情；节点、会话、依赖等小按钮各自处理点击，不冒泡到卡片。
 */
export function TicketPodCard({ pod, selected, onSelect, onOpenNode, onOpenSession, onOpenOrchestrator, dependencies, onOpenDependency, onRefresh }: {
  pod: TicketPodView
  selected: boolean
  onSelect: () => void
  onOpenNode: (nodeId: string) => void
  onOpenSession: (sessionId: string) => void
  onOpenOrchestrator?: () => void
  dependencies?: TicketDependency[]
  onOpenDependency?: (ticketId: string) => void
  onRefresh?: () => void
}): React.ReactElement {
  const ticket = pod.ticket
  const scenes = ticketScenarioIds(ticket)
  const executor = pod.currentExecutor
  const deps = (dependencies ?? []).filter(edge => edge.to === ticket.ticketId)
  const teamText = pod.participants.length
    ? `${pod.participants.slice(0, 3).map(item => item.name).join('、')}${pod.participants.length > 3 ? ` 等 ${pod.participants.length} 人` : ''}`
    : '还没有真实参与记录'
  return <article
    className={`twb-ac-pod${selected ? ' is-selected' : ''}`}
    data-ac-ticket={ticket.ticketId}
    onClick={event => {
      if (!(event.target as HTMLElement).closest('button, a, input, select, textarea, summary')) onSelect()
    }}
  >
    {/* ① 身份 */}
    <header className="twb-ac-pod-head">
      <div className="twb-ac-pod-title">
        <button type="button" className="twb-ac-link twb-ac-pod-open" aria-current={selected || undefined} onClick={onSelect}>
          <strong>{ticket.title || '未命名需求'}</strong>
        </button>
        <span className="twb-ac-muted"><code>{ticket.ticketId}</code>{pod.typeLabel ? ` · ${pod.typeLabel}` : ''}</span>
        <span className="twb-ac-muted">{scenes.length ? scenes.map(id => scenarioRegistry.get(id)?.label ?? id).join('、') : '场景未记录'}</span>
      </div>
      <StatusTag status={pod.bucket === 'unknown' ? undefined : ticket.status} text={pod.statusLabel} />
    </header>

    {/* ② 状态句与等待 */}
    <p className="twb-ac-pod-phrase">{pod.statusPhrase}</p>
    <p className="twb-ac-pod-waiting">
      {pod.waitingLabel ? <span>等待：{pod.waitingLabel}</span> : null}
      {pod.queuePosition !== undefined ? <span>队列第 {pod.queuePosition} 位</span> : null}
      {pod.pendingApprovals > 0 ? <span>待审批 {pod.pendingApprovals} 项</span> : null}
      {!pod.waitingLabel && pod.queuePosition === undefined && pod.pendingApprovals === 0 ? <span>当前没有等待项</span> : null}
    </p>

    {/* ③ 执行者 / 团队 / 进度 */}
    <section className="twb-ac-pod-exec" aria-label="执行情况">
      <div className="twb-ac-pod-exec-row">
        {executor
          ? <span className="twb-ac-pod-executor">
            <Bot size={13} aria-hidden="true" />
            <strong>{executor.name}</strong>
            <span>{executor.roleLabel}{executor.stage ? ` · ${STAGE_LABEL[executor.stage]}` : ''}</span>
            {executor.sessionId && <button type="button" className="twb-ac-link" onClick={event => { event.stopPropagation(); onOpenSession(executor.sessionId as string) }} onKeyDown={event => event.stopPropagation()}><MessageSquare size={12} />打开会话</button>}
          </span>
          : <span className="twb-ac-pod-executor twb-ac-muted">当前没有 Worker 执行；没有活动 Assignment/Session 时不标执行中。</span>}
      </div>
      <div className="twb-ac-pod-exec-row">
        <span className="twb-ac-muted">团队：{teamText}</span>
        <span className="twb-ac-muted">参与 {pod.participants.length} 人</span>
      </div>
      <div className="twb-ac-minirail" aria-label="阶段进度">
        {pod.stages.map(stage => <span key={stage.stage} className={`twb-ac-miniseg is-${stage.state}`} title={`${stage.label} · ${stage.stateLabel}`} aria-label={`${stage.label}：${stage.stateLabel}`}>{stage.label}</span>)}
      </div>
      <Progress passed={pod.progress.passed} total={pod.progress.total} percent={pod.progress.percent} />
    </section>

    {/* ④ 风险与人工事项 */}
    <section className="twb-ac-pod-risk" aria-label="风险与人工事项">
      {pod.attention.length > 0
        ? pod.attention.map((item, index) => <p key={`${item.text}:${index}`} className={`twb-ac-attention is-${item.tone}`}><TriangleAlert size={12} aria-hidden="true" />{item.text}</p>)
        : <p className="twb-ac-muted">当前无待处理事项。</p>}
      {pod.conflicts.length > 0 && <div className="twb-ac-pod-conflict" role="status">
        <div>{pod.conflicts.map((item, index) => <p key={`${item}:${index}`}>{item}</p>)}</div>
        {onRefresh && <button type="button" className="twb-ac-link" onClick={event => { event.stopPropagation(); onRefresh() }} onKeyDown={event => event.stopPropagation()}><RefreshCw size={12} />刷新复核</button>}
      </div>}
    </section>

    {/* ⑤ 依赖锚点 */}
    <section className="twb-ac-deps" aria-label="前置需求">
      {pod.dependencyIds.length === 0
        ? <span className="twb-ac-muted">没有前置依赖</span>
        : <>
          <span className="twb-ac-deps-label"><GitBranch size={13} aria-hidden="true" />依赖 {pod.dependencyIds.length} 项</span>
          {deps.length > 0
            ? deps.map(edge => {
              const info = dependencyInfo(edge)
              return <button
                type="button"
                key={`${edge.from}:${edge.kind}`}
                className="twb-ac-dep"
                title={edge.targetTitle ? `${edge.from} ${edge.targetTitle}` : edge.from}
                onClick={event => { event.stopPropagation(); onOpenDependency?.(edge.from) }}
                onKeyDown={event => event.stopPropagation()}
              >
                <code>{edge.from}</code>
                <Badge tone={info.tone}>{info.text}</Badge>
              </button>
            })
            : pod.dependencyIds.map(id => <button type="button" key={id} className="twb-ac-dep" onClick={event => { event.stopPropagation(); onOpenDependency?.(id) }} onKeyDown={event => event.stopPropagation()}><code>{id}</code><Badge tone="gray">状态未知</Badge></button>)}
        </>}
    </section>

    {/* ⑥ 节点图 + 最近活动 */}
    <TicketPodGraph nodes={pod.graph.nodes} edges={pod.graph.edges} expanded={false} onOpenNode={onOpenNode} onOpenSession={onOpenSession} />
    <footer className="twb-ac-pod-foot">
      <span className="twb-ac-muted">{lastActivityText(pod)} · 更新于 {pod.updatedLabel}</span>
      {onOpenOrchestrator && <button type="button" className="twb-ac-link" onClick={event => { event.stopPropagation(); onOpenOrchestrator() }} onKeyDown={event => event.stopPropagation()}><Bot size={12} />主控会话</button>}
    </footer>
  </article>
}

function dependencyInfo(edge: TicketDependency): { text: string; tone: Tone } {
  if (edge.target === 'missing') return { text: '缺失', tone: 'gray' }
  if (edge.target === 'history-completed') return { text: '已完成', tone: 'green' }
  if (edge.target === 'history-other') return edge.targetStatus === 'FAILED' ? { text: '失败', tone: 'red' } : { text: '已取消', tone: 'gray' }
  const status = edge.targetStatus
  return { text: status ? STATUS_LABEL[status] : '进行中', tone: toneOf(status) }
}

/** 最近活动只有真实 lastEvent 时才显示；时间用 clock 到秒，和事件流同口径。 */
function lastActivityText(pod: TicketPodView): string {
  if (!pod.lastActivity) return '最近活动未记录'
  return `最近 ${clock(pod.lastActivity.at)} · ${pod.lastActivity.message}`
}
