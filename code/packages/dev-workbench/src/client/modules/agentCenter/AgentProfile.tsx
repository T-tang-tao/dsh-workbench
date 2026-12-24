import React, { useEffect, useState } from 'react'
import { ArrowRight, Bot, ExternalLink, ShieldCheck, X } from 'lucide-react'
import { RUNTIME_STATUS_LABEL } from '../../agentCenter.js'
import type { TeamMemberView } from './teamCanvasView.js'

/**
 * Agent 档案：身份与协作优先，扩展是同一份档案里的导航页。
 * 扩展数据尚未接入 Host 投影时显式显示「未上报」，不伪造工具/Skills/插件。
 */
export function AgentProfile({ member, onClose, onRuntime, onOpenExtensions }: {
  member: TeamMemberView
  onClose: () => void
  onRuntime: () => void
  onOpenExtensions: () => void
}) {
  const [tab, setTab] = useState<'overview' | 'extensions'>('overview')
  useEffect(() => setTab('overview'), [member.agentId])

  return <aside className="twb-team-profile" aria-label={`${member.displayName} 档案`}>
    <header className="twb-team-profile-head">
      <div className="twb-team-profile-title">
        <span className={`twb-team-avatar is-${member.agentId === 'agent-orchestrator' ? 'orchestrator' : member.group}`}>{member.agentId === 'agent-orchestrator' ? <Bot size={16} /> : member.group === 'review' ? <ShieldCheck size={15} /> : member.displayName.slice(0, 1)}</span>
        <div>
          <h2>{member.displayName} <span className={`twb-team-status is-${member.statusTone}`}>{member.statusLabel}</span></h2>
          <p>{member.agentId === 'agent-orchestrator' ? '主控' : member.agentId === 'agent-uiux' ? '条件设计' : member.group === 'review' ? '独立审核' : '交付链'} · <code>{member.agent.preset}</code> · 工作区级</p>
        </div>
      </div>
      <button type="button" className="twb-team-profile-close" aria-label="关闭 Agent 档案" onClick={onClose}><X size={15} /></button>
    </header>

    <nav className="twb-team-profile-nav" role="tablist" aria-label="Agent 档案导航">
      <button type="button" role="tab" aria-selected={tab === 'overview'} className={tab === 'overview' ? 'is-active' : undefined} onClick={() => setTab('overview')}>概览</button>
      <button type="button" role="tab" aria-selected={tab === 'extensions'} className={tab === 'extensions' ? 'is-active' : undefined} onClick={() => setTab('extensions')}>扩展</button>
    </nav>

    <div className="twb-team-profile-body">
      {tab === 'overview' ? <Overview member={member} onRuntime={onRuntime} /> : <Extensions member={member} onOpenExtensions={onOpenExtensions} />}
    </div>

    <footer className="twb-team-profile-foot">
      <span>任务与验收在运行画布。</span>
      <button type="button" onClick={onRuntime}>运行总览<ArrowRight size={13} /></button>
    </footer>
  </aside>
}

function Overview({ member, onRuntime }: { member: TeamMemberView; onRuntime: () => void }) {
  const agent = member.agent
  return <>
    <section className="twb-team-profile-block">
      <h3>是什么</h3>
      <p>{member.description}</p>
      <p className="twb-muted">{member.role}</p>
    </section>

    <section className="twb-team-profile-block">
      <h3>怎么协作</h3>
      {member.collaboration.length > 0
        ? <dl className="twb-team-collab">{member.collaboration.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
        : <p className="twb-muted">协作关系未上报。</p>}
    </section>

    <section className="twb-team-profile-block">
      <h3>边界</h3>
      <p className="twb-team-boundary">{member.boundary}</p>
    </section>

    <section className="twb-team-profile-block">
      <h3>最近参与</h3>
      <p className="twb-muted">Host 尚未提供 Agent 活动投影；不把运行数据拼进团队画布。</p>
      <button type="button" className="twb-link" onClick={onRuntime}>在运行画布查看任务<ArrowRight size={12} /></button>
    </section>

    <section className="twb-team-profile-block">
      <h3>配置</h3>
      <dl className="twb-team-config">
        <div><dt>Preset</dt><dd><code>{agent.preset}</code></dd></div>
        <div><dt>可派发</dt><dd>{agent.enabled && agent.assignable ? '是' : '否'}</dd></div>
        <div><dt>启用</dt><dd>{agent.enabled ? '已启用' : '已停用'}</dd></div>
        <div><dt>运行状态</dt><dd>{RUNTIME_STATUS_LABEL[agent.runtimeStatus]}</dd></div>
      </dl>
    </section>
  </>
}

function statusLabel(status: 'available' | 'unknown' | 'unavailable'): string {
  return status === 'available' ? '可用' : status === 'unavailable' ? '不可用' : '未上报'
}

function Extensions({ member, onOpenExtensions }: { member: TeamMemberView; onOpenExtensions: () => void }) {
  const ext = member.extensions
  if (!ext) {
    return <section className="twb-team-profile-block">
      <h3>扩展 <span className="twb-team-ext-note">Skills · 插件 · 工具</span></h3>
      <div className="twb-team-ext-empty">
        <span className="twb-team-ext-icon"><ExternalLink size={15} /></span>
        <strong>扩展数据未接入</strong>
        <p>Host 尚未提供 Agent → 扩展 的只读投影；这里不显示 0，也不使用演示数据。</p>
        <div className="twb-team-ext-groups">{['Skills', '插件', '工具'].map(group => <span key={group}>{group}<em>未上报</em></span>)}</div>
        <button type="button" onClick={onOpenExtensions}>打开扩展<ArrowRight size={12} /></button>
      </div>
    </section>
  }
  const groups = [
    { label: 'Skills', items: ext.skills, coverage: ext.coverage.skills },
    { label: '插件', items: ext.plugins, coverage: ext.coverage.plugins },
    { label: '工具', items: ext.tools, coverage: ext.coverage.tools },
  ]
  return <section className="twb-team-profile-block">
    <h3>扩展 <span className="twb-team-ext-note">包声明 + Skills 目录 · 只读</span></h3>
    <p className="twb-profile-note">来自 preset 包声明与 Skills 目录；条目状态仅表示运行时可用性。注册、项目授权未上报；实际调用在执行记录查看。</p>
    <div className="twb-team-ext-sections">
      {groups.map(group => <div className="twb-team-ext-block" key={group.label}>
        <div className="twb-team-ext-head"><span>{group.label}</span><b>{group.items.length || (group.coverage === 'unknown' ? '未上报' : 0)}</b>{group.coverage === 'unknown' && <em>未上报</em>}</div>
        {group.items.length > 0
          ? <div className="twb-team-ext-list">{group.items.map(item => <div className="twb-team-ext-row" key={item.id}>
            <span>{item.name}</span>
            <span className={`twb-team-ext-status is-${item.status}`}>{statusLabel(item.status)}</span>
          </div>)}</div>
          : <p className="twb-team-ext-none">{group.coverage === 'unknown' ? '未上报' : '无'}</p>}
      </div>)}
    </div>
    <button type="button" className="twb-team-ext-open" onClick={onOpenExtensions}>打开扩展<ArrowRight size={12} /></button>
  </section>
}
