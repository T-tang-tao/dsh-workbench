import { scenarioRegistry } from '../../../../scenarios/builtins.js'
import React, { useEffect, useRef, useState } from 'react'
import { MessageSquare } from 'lucide-react'
import type { AssignmentView, TaskWorkflow, TicketDetailView } from '../../../../superagent/shared/api.js'
import { PLAN_ROLE_LABEL, PLAN_STATUS_LABEL, STAGE_LABEL, time } from '../../../../superagent/client/labels.js'
import { stageAttempts, type TicketPodView } from '../agentCenterView.js'
import { TicketPodGraph } from '../TicketPodGraph.js'
import { Badge } from '../../../ui.js'
import { assignmentEndLabel } from '../../../../superagent/shared/run-center-filters.js'
import { ASSIGNMENT_STATUS_LABEL, SESSION_STATUS_LABEL, Block, label, StatusTag } from '../AgentCenterCommon.js'

/**
 * 详情 Drawer · 执行流程：阶段轨道 + 完整需求节点图 + 逐阶段 Assignment/Session 记录。
 * 节点与阶段行互相定位：点图里的节点滚到对应阶段记录，点阶段行高亮图中节点。
 */
export function TicketWorkflowTab({ detail, task, pod, nodeFocusId, onOpenSession }: {
  detail: TicketDetailView
  task: TaskWorkflow
  pod: TicketPodView
  nodeFocusId?: string
  onOpenSession: (sessionId: string) => void
}): React.ReactElement {
  const [focus, setFocus] = useState<string | undefined>(nodeFocusId)
  const rows = useRef(new Map<string, HTMLElement>())
  const attempts = stageAttempts(task)
  const assignments = new Map(detail.assignments.filter(item => item.ticketId === detail.ticket.ticketId).map(item => [item.assignmentId, item]))
  const sessions = new Map(detail.sessions.filter(item => item.ticketId === detail.ticket.ticketId).map(item => [item.sessionId, item]))
  const boundSessions = (assignment: AssignmentView) => [...new Set(assignment.sessionIds ?? [])].flatMap(id => {
    const session = sessions.get(id)
    return session && session.assignmentId === assignment.assignmentId && session.agentId === assignment.agentId ? [session] : []
  })
  const activeAssignment = detail.ticket.activeAssignmentId ? assignments.get(detail.ticket.activeAssignmentId) : undefined
  const activeSession = activeAssignment && boundSessions(activeAssignment).find(session => session.sessionId === activeAssignment.currentSessionId)
  const actualActive = detail.ticket.status === 'IN_PROGRESS' && activeAssignment?.status === 'RUNNING' && activeSession?.status === 'RUNNING'
  const sessionCount = [...assignments.values()].reduce((count, assignment) => count + boundSessions(assignment).length, 0)

  useEffect(() => {
    setFocus(nodeFocusId)
    if (!nodeFocusId) return
    rows.current.get(nodeFocusId)?.scrollIntoView?.({ block: 'nearest' })
  }, [nodeFocusId])

  const focusNode = (nodeId: string): void => {
    setFocus(nodeId)
    rows.current.get(nodeId)?.scrollIntoView?.({ block: 'nearest' })
  }

  return <div className="twb-ac-tab-workflow">
    <Block title="任务实际阶段">
      <div className="twb-ac-rail" aria-label="任务实际阶段">
        {pod.stages.map(stage => <span key={stage.stage} className={`twb-ac-rail-seg is-${stage.state}${stage.current ? ' is-current' : ''}`}>
          <strong>{stage.label}</strong>
          <small>{stage.stateLabel}</small>
        </span>)}
      </div>
      {!pod.stages.length && <p className="twb-ac-muted">任务未记录阶段。</p>}
      <p className="twb-ac-muted">轨道只回答「走到哪、卡在哪」；谁在做由下方节点图与 Assignment 记录回答。</p>
    </Block>

    <Block title={`计划步骤（${detail.ticket.plan.length}）`}>
      {!detail.ticket.plan.length ? <p className="twb-ac-muted">未记录计划步骤。</p> : <ul className="twb-ac-attempt-list" aria-label="计划步骤记录">
        {detail.ticket.plan.map(step => <li key={step.id}>
          <code>{step.id}</code><strong>{step.title}</strong><span>{STAGE_LABEL[step.stage]} · {PLAN_ROLE_LABEL[step.role ?? ''] ?? '角色未上报'}</span>
          <span className="twb-ac-muted">计划记录：{PLAN_STATUS_LABEL[step.status ?? ''] ?? '未上报'}</span>
          {step.status === 'RUNNING' && (!actualActive || activeAssignment?.stepId !== step.id) && <span className="twb-ac-muted">当前无活动执行</span>}
        </li>)}
      </ul>}
    </Block>

    <Block title="需求节点图">
      <TicketPodGraph
        nodes={pod.graph.nodes}
        edges={pod.graph.edges}
        expanded
        focusNodeId={focus}
        emptyText="该需求还没有真实工作流节点；启动后会按实际执行生成。"
        onOpenNode={focusNode}
        onOpenSession={onOpenSession}
      />
      {!pod.graph.hasSession && <p className="twb-ac-muted">该需求还没有真实执行会话；节点不会显示「执行中」。</p>}
    </Block>

    <Block title="逐阶段执行记录">
      {attempts.length === 0
        ? <p className="twb-ac-muted">还没有阶段节点，因此没有 Assignment 记录。</p>
        : <div className="twb-ac-stage-attempts">
          {attempts.map(row => <article
            key={row.nodeId}
            ref={element => { if (element) rows.current.set(row.nodeId, element); else rows.current.delete(row.nodeId) }}
            className={`twb-ac-stage-row${focus === row.nodeId ? ' is-focused' : ''}`}
            aria-label={`阶段 ${row.stageLabel} 的执行记录`}
          >
            <header>
              <div>
                <strong>{row.stageLabel} · {row.nodeTitle}</strong>
                <p className="twb-ac-muted">阶段顺序 {STAGE_LABEL[row.stage]}</p>
              </div>
              <button type="button" className="twb-ac-link" onClick={() => focusNode(row.nodeId)}>定位节点</button>
            </header>
            {row.attempts.length === 0
              ? <p className="twb-ac-muted">该阶段还没有执行记录（没有 Assignment / Session）。</p>
              : <ul className="twb-ac-attempt-list">{row.attempts.map(attempt => {
                const assignment = assignments.get(attempt.assignmentId)
                const linkedSessions = assignment ? boundSessions(assignment) : []
                const missingSessions = assignment ? new Set(assignment.sessionIds ?? []).size - linkedSessions.length : 0
                const session = linkedSessions.find(item => item.sessionId === attempt.sessionId)
                const provenance = assignment?.scenarioExecution
                const confirmed = provenance && assignment && session && session.assignmentId === assignment.assignmentId
                  && session.scenarioExecution?.planFingerprint === provenance.planFingerprint
                  && session.scenarioExecution.stepId === provenance.stepId
                  && session.scenarioExecution.agentId === provenance.agentId
                  && session.scenarioExecution.preset === provenance.preset
                  && session.scenarioExecution.scenarioIds.join() === provenance.scenarioIds.join()
                return <li key={`${attempt.assignmentId}:${attempt.attempt}`}>
                <span className="twb-ac-attempt-no">第 {attempt.attempt} 次</span>
                <StatusTag status={assignment?.status} text={assignment ? label(ASSIGNMENT_STATUS_LABEL, assignment.status, assignment.status) : '分派记录未核对'} />
                {assignment?.status === 'ENDED' && <span>分派结束原因：{assignmentEndLabel(assignment.endReason)}</span>}
                <span>{PLAN_ROLE_LABEL[attempt.role ?? ''] ?? attempt.roleLabel}</span>
                <span>{attempt.agentName || attempt.agentId}</span>
                {provenance && <span className="twb-ac-muted">
                  {confirmed ? '执行场景' : '分派场景（会话未核对）'} · {provenance.scenarioIds.map(id => scenarioRegistry.get(id)?.label ?? id).join('、')} · {provenance.preset}
                </span>}
                <span className="twb-ac-muted">
                  {attempt.startedAt ? `开始 ${time(attempt.startedAt)}` : '未记录开始'}{attempt.endedAt ? ` · 结束 ${time(attempt.endedAt)}` : ''}
                </span>
                <code title={attempt.assignmentId}>{attempt.assignmentId}</code>
                {assignment?.stepId && <span className="twb-ac-muted">计划步骤 <code>{assignment.stepId}</code>{detail.ticket.plan.some(step => step.id === assignment.stepId) ? '' : '（计划未核对）'}</span>}
                {linkedSessions.length > 0 && <div style={{ flexBasis: '100%', minWidth: 0 }} aria-label="分派会话记录">
                  {linkedSessions.map(item => <p key={item.sessionId}><code>{item.sessionId}</code> · {label(SESSION_STATUS_LABEL, item.status, item.status)}</p>)}
                </div>}
                {missingSessions > 0 && <span className="twb-ac-muted">{missingSessions} 条会话记录未核对</span>}
                {session && <button type="button" className="twb-ac-link" onClick={() => onOpenSession(session.sessionId)}><MessageSquare size={12} />打开会话</button>}
              </li> })}</ul>}
            <Badge tone="gray">节点状态：{(() => { const node = pod.graph.nodes.find(item => item.nodeId === row.nodeId); if (!node) return '未记录'; return node.conflicts.length > 0 ? '状态待同步' : node.statusLabel })()}</Badge>
          </article>)}
        </div>}
      <p className="twb-ac-muted">Assignment 状态与结束原因分开记录；取消、中断或超时不等于通过。当前需求详情含 {assignments.size} 条 Assignment、{sessionCount} 个已核对会话。</p>
    </Block>

    <Block title="当前执行者">
      {pod.currentExecutor
        ? <p>{pod.currentExecutor.name} · {pod.currentExecutor.roleLabel}{pod.currentExecutor.stage ? ` · ${STAGE_LABEL[pod.currentExecutor.stage]}` : ''} · {label(ASSIGNMENT_STATUS_LABEL, pod.currentExecutor.status, pod.currentExecutor.status)}
          {pod.currentExecutor.sessionId && <button type="button" className="twb-ac-link" onClick={() => onOpenSession(pod.currentExecutor!.sessionId as string)}><MessageSquare size={12} />打开会话</button>}
        </p>
        : <p className="twb-ac-muted">当前没有 Worker 执行；没有活动 Assignment/Session 时不标执行中。</p>}
    </Block>
  </div>
}
