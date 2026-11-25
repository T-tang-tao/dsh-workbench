import React from 'react'
import { Bot } from 'lucide-react'
import type { Autonomy } from '../../../superagent/shared/api.js'
import { AUTONOMY_LABEL, shortRoot } from './AgentCenterCommon.js'

/**
 * 项目画布上唯一的主控卡。
 *
 * 只展示 Host 真实返回的 orchestratorSessionId 与 autonomy；没有 sessionId 时按钮禁用并写明原因，
 * 不根据「有活动需求」之类的信号猜测主控在线或忙碌。
 */
export function ProjectOrchestratorCard({ projectName, projectRoot, sessionId, autonomy, onOpen }: {
  projectName: string
  projectRoot?: string
  sessionId?: string
  autonomy?: Autonomy
  onOpen: () => void
}): React.ReactElement {
  return <article className="twb-ac-orchestrator" aria-label="项目主控 Agent">
    <div className="twb-ac-orchestrator-head">
      <div>
        <span className="twb-ac-eyebrow">项目唯一的入口</span>
        <h2><Bot size={17} aria-hidden="true" />主控 Agent</h2>
      </div>
      <span className="twb-ac-muted">{shortRoot(projectRoot)}</span>
    </div>
    <p className="twb-ac-muted">主控负责澄清目标与拆分需求；Worker 会话从需求卡打开，两者不混用同一个会话入口。</p>
    {autonomy && <p className="twb-ac-muted">推进策略：{labelAutonomy(autonomy)}</p>}
    <div className="twb-ac-orchestrator-foot">
      <button type="button" className="twb-primary" disabled={!sessionId} title={sessionId ? undefined : 'Host 没有返回该项目的 orchestratorSessionId，无法打开主控会话。'} onClick={onOpen}>
        <Bot size={14} />打开主控会话
      </button>
      {sessionId
        ? <code title={sessionId}>会话 {shorten(sessionId)}</code>
        : <span className="twb-ac-muted">没有真实主控 sessionId，按钮不可用；这不代表主控没有在运行。</span>}
    </div>
    <p className="twb-ac-muted">项目 {projectName || '未命名项目'} · 一个项目只放一张主控卡。</p>
  </article>
}

function labelAutonomy(value: Autonomy): string {
  return AUTONOMY_LABEL[value] ?? value
}

function shorten(value: string): string {
  return value.length > 18 ? `${value.slice(0, 8)}…${value.slice(-6)}` : value
}
