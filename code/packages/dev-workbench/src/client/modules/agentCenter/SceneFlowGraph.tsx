import React from 'react'
import type { FlowTone } from './runtime-canvas-model.js'

export interface SceneFlowNode { id: string; title: string; detail?: string; status?: string; tone: FlowTone }
export interface SceneFlowEdge { from: string; to: string }

export function SceneFlowGraph({ nodes, edges, focused, onFocus }: {
  nodes: readonly SceneFlowNode[]; edges: readonly SceneFlowEdge[]; focused?: string; onFocus: (id: string) => void
}) {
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
  const counts = new Map<number, number>()
  const items = nodes.map(node => {
    const col = columns.get(node.id) ?? 0
    const row = counts.get(col) ?? 0
    counts.set(col, row + 1)
    return { ...node, x: 12 + col * 220, y: 10 + row * 94 }
  })
  const placed = new Map(items.map(item => [item.id, item]))
  const prerequisiteText = (id: string) => links.filter(edge => edge.to === id).map(edge => placed.get(edge.from)?.title).join('、')
  const width = Math.max(...items.map(item => item.x)) + 184
  const height = Math.max(...items.map(item => item.y)) + 83
  return <div className="twb-scene-flow-scroll" aria-label="流程画布" tabIndex={0}>
    <div className="twb-scene-flow" style={{ width, height }}>
      <svg width={width} height={height} aria-hidden="true">{links.map((edge, index) => {
        const from = placed.get(edge.from)!
        const to = placed.get(edge.to)!
        const x = from.x + 172, y = from.y + 34, tx = to.x, ty = to.y + 34
        const middle = (x + tx) / 2
        return <path key={index} className={'twb-flow-edge is-' + to.tone} d={`M ${x} ${y} C ${middle} ${y}, ${middle} ${ty}, ${tx} ${ty}`} />
      })}</svg>
      {items.map(item => <button key={item.id} type="button" className={'twb-flow-node is-' + item.tone}
        style={{ left: item.x, top: item.y }} title={prerequisiteText(item.id) ? '前置 · ' + prerequisiteText(item.id) : undefined}
        aria-label={[item.title, item.status, item.detail, prerequisiteText(item.id) && ('前置 · ' + prerequisiteText(item.id))].filter(Boolean).join('，')}
        aria-pressed={focused === item.id} onClick={() => onFocus(item.id)}>
        <strong>{item.title}</strong><span>{[item.status, item.detail].filter(Boolean).join(' · ')}</span>
      </button>)}
    </div>
  </div>
}
