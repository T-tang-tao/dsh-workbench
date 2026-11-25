import React, { useLayoutEffect, useRef, useState } from 'react'
import { ArrowRight, Bot, ChevronRight, RefreshCw, Send, ShieldCheck } from 'lucide-react'
import { Empty, Loading } from '../../ui.js'
import type { TeamCanvasView, TeamGroupView, TeamMemberView } from './teamCanvasView.js'

/**
 * 团队画布：工作区级、只读，回答「谁是谁、怎么协作」。
 * 不渲染 Ticket、阶段进度、队列、人工验收或扩展 chips；这些分别属于运行画布和 Agent 档案。
 */
interface TeamEdge { key: string; kind: 'dispatch' | 'handoff' | 'review' | 'conditional' | 'bypass'; d: string; label?: string; lx?: number; ly?: number }

export function TeamCanvas({ view, selectedId, loading, error, onSelect, onRuntime, onRetry }: {
  view: TeamCanvasView
  selectedId?: string
  loading: boolean
  error?: string
  onSelect: (agentId: string) => void
  onRuntime: () => void
  onRetry: () => void
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState<TeamEdge[]>([])
  const groups = view.groups.filter(group => group.members.length > 0)
  const total = (view.orchestrator ? 1 : 0) + groups.reduce((sum, group) => sum + group.members.length, 0)
  useLayoutEffect(() => {
    const host = hostRef.current
    if (!host) return
    let frame = 0
    const measure = (): void => {
      const hostRect = host.getBoundingClientRect()
      const nodes = new Map<string, HTMLElement>()
      host.querySelectorAll<HTMLElement>('[data-team-agent]').forEach(node => {
        if (node.dataset.teamAgent) nodes.set(node.dataset.teamAgent, node)
      })
      const box = (id: string) => {
        const el = nodes.get(id)
        if (!el) return undefined
        const rect = el.getBoundingClientRect()
        return { left: rect.left - hostRect.left, right: rect.right - hostRect.left, top: rect.top - hostRect.top, bottom: rect.bottom - hostRect.top, cx: rect.left - hostRect.left + rect.width / 2, cy: rect.top - hostRect.top + rect.height / 2 }
      }
      const delivery = view.groups.find(group => group.id === 'delivery')?.members.map(member => member.agentId) ?? []
      const review = view.groups.find(group => group.id === 'review')?.members.map(member => member.agentId) ?? []
      const roots = view.orchestrator ? [view.orchestrator.agentId] : []
      const links: TeamEdge[] = []
      const add = (kind: TeamEdge['kind'], from: string, to: string, label?: string) => {
        const a = box(from)
        const b = box(to)
        if (!a || !b) return
        if (kind === 'bypass') {
          const y3 = Math.max(a.bottom, b.bottom) + 18
          const mid = (a.cx + b.cx) / 2
          links.push({ key: `${kind}:${from}>${to}`, kind, d: `M ${a.cx} ${a.bottom} C ${a.cx} ${y3}, ${b.cx} ${y3}, ${b.cx} ${b.bottom}`, ...(label ? { label, lx: mid, ly: y3 + 7 } : {}) })
          return
        }
        let x1: number, y1: number, x2: number, y2: number
        if (kind === 'handoff' || kind === 'conditional') {
          x1 = a.right; y1 = a.cy; x2 = b.left; y2 = b.cy
        } else if (kind === 'dispatch') {
          x1 = a.cx; y1 = a.bottom; x2 = b.cx; y2 = b.top
        } else {
          x1 = a.cx; y1 = a.top; x2 = b.cx; y2 = b.bottom
        }
        const midX = (x1 + x2) / 2
        const midY = (y1 + y2) / 2
        const horizontal = kind === 'handoff' || kind === 'conditional'
        const d = horizontal
          ? `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`
          : `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`
        links.push({ key: `${kind}:${from}>${to}`, kind, d, ...(label ? { label, lx: midX, ly: horizontal ? midY - 7 : midY } : {}) })
      }
      for (const to of delivery.filter(id => id !== 'agent-uiux')) {
        for (const from of roots) add('dispatch', from, to)
      }
      // 需求后由 SuperAgent 判定 UI 影响：需要时插入 UI/UX，再把批准基线交给方案/架构；不需要时 UI 不参与。
      add('conditional', 'agent-product', 'agent-uiux', '需要 UI')
      add('bypass', 'agent-product', 'agent-architect', '无需 UI')
      add('handoff', 'agent-uiux', 'agent-architect', '基线交接')
      add('handoff', 'agent-architect', 'agent-developer')
      add('handoff', 'agent-developer', 'agent-tester')
      if (review.includes('agent-requirement-reviewer')) add('review', 'agent-requirement-reviewer', 'agent-product')
      if (review.includes('agent-code-reviewer')) add('review', 'agent-code-reviewer', 'agent-developer')
      setEdges(current => current.length === links.length && current.every((edge, index) => edge.key === links[index].key && edge.d === links[index].d && edge.label === links[index].label) ? current : links)
    }
    const schedule = (): void => {
      if (frame) return
      frame = window.requestAnimationFrame(() => { frame = 0; measure() })
    }
    schedule()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule)
    if (observer) {
      observer.observe(host)
      host.querySelectorAll<HTMLElement>('[data-team-agent]').forEach(node => observer.observe(node))
    }
    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      observer?.disconnect()
    }
  }, [view])

  if (loading && total === 0) return <div className="twb-team-canvas"><Loading label="正在读取团队…" /></div>
  if (error && total === 0) {
    return <div className="twb-team-canvas">
      <Empty title="团队读取失败" action={<button onClick={onRetry}><RefreshCw size={14} />重试</button>}>
        <p>{error}。读取失败时不显示 0 或演示成员。</p>
      </Empty>
    </div>
  }
  if (total === 0) {
    return <div className="twb-team-canvas">
      <Empty title="还没有团队成员"><p>团队目录由 Host 提供；服务恢复后刷新即可。</p></Empty>
    </div>
  }

  return <div className="twb-team-canvas" ref={hostRef} aria-label="Agent 团队画布">
    <svg className="twb-team-edges" aria-hidden="true">{edges.map(edge => <path key={edge.key} className={`twb-team-edge is-${edge.kind}`} d={edge.d} />)}</svg>
    <div className="twb-team-edge-labels" aria-hidden="true">{edges.filter(edge => edge.label).map(edge => <span key={`label:${edge.key}`} style={{ left: edge.lx, top: edge.ly }}>{edge.label}</span>)}</div>
    {view.orchestrator && <div className="twb-team-orch-wrap">
      <TeamNode member={view.orchestrator} selected={selectedId === view.orchestrator.agentId} onSelect={onSelect} primary />
    </div>}
    <div className="twb-team-groups">
      {groups.map(group => <TeamGroup key={group.id} group={group} selectedId={selectedId} onSelect={onSelect} />)}
    </div>
    <div className="twb-team-legend" aria-hidden="true"><span><i className="is-dispatch" />派发 / 交接</span><span><i className="is-conditional" />条件设计</span><span><i className="is-bypass" />无需 UI</span><span><i className="is-review" />独立审核</span></div>
    <button type="button" className="twb-team-runtime" onClick={onRuntime}>
      <span className="twb-team-runtime-icon"><Send size={15} /></span>
      <span className="twb-team-runtime-main">
        <strong>任务与验收</strong>
        <small>任务进度、当前执行、人工门禁与验收结论在运行画布。</small>
      </span>
      <span className="twb-team-runtime-link">去运行总览<ArrowRight size={13} /></span>
    </button>
  </div>
}

function TeamGroup({ group, selectedId, onSelect }: { group: TeamGroupView; selectedId?: string; onSelect: (agentId: string) => void }) {
  const chain = group.id === 'delivery'
  return <section className="twb-team-group" aria-label={group.label}>
    <div className="twb-team-group-head">
      <h3>{group.label}</h3>
      <span>{group.note}</span>
      <em>{group.members.length}</em>
    </div>
    <div className={chain ? 'twb-team-chain' : 'twb-team-grid'}>
      {group.members.map((member, index) => <React.Fragment key={member.agentId}>
        {chain && index > 0 && <ChevronRight className="twb-team-arrow" size={15} aria-hidden="true" />}
        <TeamNode member={member} selected={selectedId === member.agentId} onSelect={onSelect} />
      </React.Fragment>)}
    </div>
  </section>
}

function TeamNode({ member, selected, onSelect, primary }: { member: TeamMemberView; selected: boolean; onSelect: (agentId: string) => void; primary?: boolean }) {
  const icon = member.agentId === 'agent-orchestrator' ? <Bot size={16} /> : member.group === 'review' ? <ShieldCheck size={15} /> : null
  return <button type="button" data-team-agent={member.agentId} className={`twb-team-node${selected ? ' is-selected' : ''}`} aria-pressed={selected} onClick={() => onSelect(member.agentId)}>
    <span className="twb-team-node-top">
      <span className={`twb-team-avatar is-${member.agentId === 'agent-orchestrator' ? 'orchestrator' : member.group}`}>{icon ?? member.displayName.slice(0, 1)}</span>
      <span className="twb-team-node-name">{member.displayName}</span>
      <span className={`twb-team-status is-${member.statusTone}`}>{member.statusLabel}</span>
    </span>
    <span className="twb-team-node-role">{member.role}</span>
    {member.tags.length > 0 && <span className="twb-team-tags">{member.tags.map(tag => <span key={tag}>{tag}</span>)}</span>}
    <span className="twb-team-node-foot">{primary ? '工作区唯一入口 · 查看档案' : '查看档案'}</span>
  </button>
}
