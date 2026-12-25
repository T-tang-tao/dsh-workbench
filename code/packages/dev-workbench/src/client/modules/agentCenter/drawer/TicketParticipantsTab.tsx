import React from 'react'
import { MessageSquare, Users } from 'lucide-react'
import { PLAN_ROLE_LABEL, STAGE_LABEL } from '../../../../superagent/client/labels.js'
import type { TicketPodView } from '../agentCenterView.js'
import { Badge } from '../../../ui.js'
import { Block, label } from '../AgentCenterCommon.js'

/**
 * 详情 Drawer · 成员：只列真实跑过的参与者（来自 attempts），区分当前/历史。
 * 没有真实 sessionId 时不渲染「打开会话」，也不伪造在线状态。
 */
export function TicketParticipantsTab({ pod, onOpenSession }: {
  pod: TicketPodView
  onOpenSession: (sessionId: string) => void
}): React.ReactElement {
  const current = pod.participants.filter(item => item.current)
  const history = pod.participants.filter(item => !item.current)
  const renderList = (items: TicketPodView['participants'], emptyText: string): React.ReactNode => items.length === 0
    ? <p className="twb-ac-muted">{emptyText}</p>
    : <ul className="twb-ac-participants">{items.map(item => <li key={item.agentId} className="twb-ac-participant">
      <div className="twb-ac-participant-head">
        <Users size={14} aria-hidden="true" />
        <strong>{item.name}</strong>
        {item.current && <Badge tone="blue">当前执行</Badge>}
        <code title={item.agentId}>{item.agentId}</code>
      </div>
      <p className="twb-ac-muted">
        角色：{item.roles.length ? item.roles.map(role => label(PLAN_ROLE_LABEL, role, role)).join(' / ') : '未记录'}
        {' · '}阶段：{item.stages.length ? item.stages.map(stage => STAGE_LABEL[stage]).join(' / ') : '未记录'}
        {' · '}分派 {item.attempts} 次 · 已核对会话 {item.sessionIds.length} 个
      </p>
      {item.sessionIds.length > 0
        ? <div className="twb-ac-inline">{item.sessionIds.map(sessionId => <button type="button" key={sessionId} className="twb-ac-link" onClick={() => onOpenSession(sessionId)}><MessageSquare size={12} />打开会话 <code>{sessionId}</code></button>)}</div>
        : <p className="twb-ac-muted">没有真实 Session 记录，不提供打开会话入口。</p>}
    </li>)}</ul>

  return <div className="twb-ac-tab-participants">
    <Block title={`当前执行者（${current.length}）`}>
      {current.length > 0 ? renderList(current, '') : <p className="twb-ac-muted">当前没有 Worker 执行：没有活动 Assignment/Session。</p>}
    </Block>
    <Block title={`历史参与者（${history.length}）`}>
      {renderList(history, '还没有历史参与记录；参与者只来自真实 attempts。')}
    </Block>
    <p className="twb-ac-muted">成员列表不按计划角色推导：只有实际跑过 Assignment 的 Agent 才会出现。</p>
  </div>
}
