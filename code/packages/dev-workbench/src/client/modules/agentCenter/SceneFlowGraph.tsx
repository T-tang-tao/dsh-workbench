import React, { useLayoutEffect, useRef } from 'react'
import type { FlowTone } from './runtime-canvas-model.js'

export interface SceneFlowNode { id: string; title: string; detail?: string; status?: string; tone: FlowTone; expanded?: boolean; role?: 'delivery' | 'review' | 'conditional'; agent?: string }
export interface SceneFlowEdge { from: string; to: string; relation?: 'parent' }

export function SceneFlowGraph({ nodes, edges, focused, onFocus, team = false, label, compactStatus = false }: {
  nodes: readonly SceneFlowNode[]; edges: readonly SceneFlowEdge[]; focused?: string; onFocus: (id: string) => void; team?: boolean; label?: string; compactStatus?: boolean
}) {
  const viewportRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const viewport = viewportRef.current
    if (!viewport || !focused) return
    const reveal = () => {
      const selected = viewport.querySelector('[data-flow-selected]')
      if (!selected) return
      const window = viewport.getBoundingClientRect()
      const card = selected.getBoundingClientRect()
      if (card.right > window.left + viewport.clientWidth - 8) viewport.scrollLeft += card.right - window.left - viewport.clientWidth + 8
      else if (card.left < window.left + 8) viewport.scrollLeft += card.left - window.left - 8
      if (card.bottom > window.top + viewport.clientHeight - 8) viewport.scrollTop += card.bottom - window.top - viewport.clientHeight + 8
      else if (card.top < window.top + 8) viewport.scrollTop += card.top - window.top - 8
    }
    reveal()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(reveal)
    observer?.observe(viewport)
    return () => observer?.disconnect()
  }, [focused, nodes.length])
  if (!nodes.length) return <p className="twb-muted">暂无可核对的流程节点。</p>
  const ids = new Set(nodes.map(node => node.id))
  const links = edges.filter(edge => edge.from !== edge.to && ids.has(edge.from) && ids.has(edge.to))
  const columns = new Map(nodes.map(node => [node.id, 0]))
  // Upstream specifies a DAG. Avoid indexing forever if older data contains a cycle.
  for (let pass = 0; pass < Math.min(nodes.length - 1, 50); pass += 1) {
    const before = new Map(columns)
    let moved = false
    for (const link of links) {
      const next = (before.get(link.from) ?? 0) + 1
      if (next > (columns.get(link.to) ?? 0)) { columns.set(link.to, next); moved = true }
    }
    if (!moved) break
  }
  const cardWidth = team ? 222 : 172
  const cardHeight = team ? 112 : 68
  const counts = new Map<number, number>()
  const items = nodes.map(node => {
    const col = columns.get(node.id) ?? 0
    const row = counts.get(col) ?? 0
    counts.set(col, row + 1)
    return { ...node, x: 12 + col * (cardWidth + 48), y: 10 + row * (cardHeight + 26) }
  })
  const placed = new Map(items.map(item => [item.id, item]))
  const prerequisiteText = (id: string) => {
    const incoming = links.filter(edge => edge.to === id)
    const labels = (parents: boolean) => incoming.filter(edge => (edge.relation === 'parent') === parents).map(edge => placed.get(edge.from)?.title).join('、')
    const parent = labels(true)
    const prerequisites = labels(false)
    return [parent && '上一级 · ' + parent, prerequisites && '前置 · ' + prerequisites].filter(Boolean).join('；')
  }
  const width = Math.max(...items.map(item => item.x)) + cardWidth + 12
  const height = Math.max(...items.map(item => item.y)) + cardHeight + 15
  return <div ref={viewportRef} className={'twb-scene-flow-scroll' + (team ? ' twb-team-canvas twb-team-scene-scroll' : '')} aria-label={label ?? (team ? 'Agent 团队画布' : '流程画布')} tabIndex={0}>
    <div className="twb-scene-flow" style={{ width, height }}>
      <svg className={team ? 'twb-team-scene-edges' : undefined} width={width} height={height} aria-hidden="true">{links.map((edge, index) => {
        const from = placed.get(edge.from)!
        const to = placed.get(edge.to)!
        const x = from.x + cardWidth, y = from.y + cardHeight / 2, tx = to.x, ty = to.y + cardHeight / 2
        const middle = (x + tx) / 2
        return <path key={index} className={team && to.tone === 'reference' ? 'twb-team-edge is-' + (to.role === 'review' ? 'review' : to.role === 'conditional' ? 'conditional' : 'handoff') : 'twb-flow-edge is-' + to.tone} d={`M ${x} ${y} C ${middle} ${y}, ${middle} ${ty}, ${tx} ${ty}`} />
      })}</svg>
      {items.map(item => <button key={item.id} type="button" className={team ? 'twb-team-node twb-team-scene-node is-' + item.tone + (focused === item.id ? ' is-selected' : '') : 'twb-flow-node is-' + item.tone}
        style={{ left: item.x, top: item.y, width: cardWidth, height: cardHeight }} title={prerequisiteText(item.id) || undefined} data-flow-selected={focused === item.id ? '' : undefined}
        aria-label={[item.title, item.status, item.detail, item.agent, prerequisiteText(item.id)].filter(Boolean).join('，')}
        aria-expanded={item.expanded} aria-pressed={item.expanded === undefined ? focused === item.id : undefined} onClick={() => onFocus(item.id)}>
        {team ? <>
          <span className="twb-team-node-top"><span className={'twb-team-avatar is-' + (item.role === 'review' ? 'review' : item.role === 'conditional' ? 'cross' : 'delivery')}>{(item.agent || item.title).slice(0, 1)}</span>
            <strong className="twb-team-node-name">{item.title}</strong>
            {!compactStatus && item.status && <span className={'twb-team-status is-' + (item.role === 'review' ? 'amber' : item.role === 'conditional' ? 'purple' : 'blue')}>{item.status}</span>}</span>
          <span className="twb-team-node-role">{[compactStatus && item.status, item.agent, item.detail].filter(Boolean).join(' · ')}</span>
          <span className="twb-team-node-foot">{item.expanded === true ? '点击收起' : item.expanded === false ? '点击展开' : item.role ? '查看步骤详情' : ''}</span>
        </> : <><strong>{item.title}</strong><span>{[item.status, item.detail].filter(Boolean).join(' · ')}</span></>}
      </button>)}
    </div>
  </div>
}
