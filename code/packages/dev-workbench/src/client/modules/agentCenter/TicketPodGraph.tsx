import React, { useLayoutEffect, useRef, useState } from 'react'
import { MessageSquare } from 'lucide-react'
import type { PodEdgeView, PodNodeView } from './agentCenterView.js'
import { Badge } from '../../ui.js'
import { toneOf } from './AgentCenterCommon.js'

/**
 * 卡内需求小画布：只画该 Ticket 的真实 workflow 节点与边，orchestrator 节点已在投影层过滤。
 *
 * 布局交给 flex 折行（容器窄时不产生横向滚动），连线用 getBoundingClientRect 实测坐标后画贝塞尔，
 * ResizeObserver 在容器或节点尺寸变化时重算；与已删除的 FleetCanvas 同一套测量手法。
 * 节点没有任何真实 Assignment/Session 时不标执行中，冲突由投影层给出「状态待同步」。
 */
export function TicketPodGraph({ nodes, edges, focusNodeId, expanded = false, emptyText, onOpenNode, onOpenSession }: {
  nodes: PodNodeView[]
  edges: PodEdgeView[]
  focusNodeId?: string
  expanded?: boolean
  emptyText?: string
  onOpenNode?: (nodeId: string) => void
  onOpenSession?: (sessionId: string) => void
}): React.ReactElement {
  const root = useRef<HTMLDivElement>(null)
  const cards = useRef(new Map<string, HTMLElement>())
  const [lines, setLines] = useState<EdgeLine[]>([])
  const graphKey = nodes.map(node => node.nodeId).join('|') + ':' + edges.map(edge => `${edge.from}>${edge.to}`).join('|')

  useLayoutEffect(() => {
    const container = root.current
    if (!container) return
    let frame = 0
    const measure = (): void => {
      const rootRect = container.getBoundingClientRect()
      const next: EdgeLine[] = []
      for (const edge of edges) {
        const from = cards.current.get(edge.from)
        const to = cards.current.get(edge.to)
        if (!from || !to) continue
        const fromRect = from.getBoundingClientRect()
        const toRect = to.getBoundingClientRect()
        next.push({
          key: `${edge.from}>${edge.to}`,
          kind: edge.kind,
          x1: fromRect.left - rootRect.left + fromRect.width / 2,
          y1: fromRect.bottom - rootRect.top,
          x2: toRect.left - rootRect.left + toRect.width / 2,
          y2: toRect.top - rootRect.top,
        })
      }
      setLines(current => sameLines(current, next) ? current : next)
    }
    const schedule = (): void => {
      if (frame) return
      frame = window.requestAnimationFrame(() => { frame = 0; measure() })
    }
    schedule()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule)
    if (observer) {
      observer.observe(container)
      for (const node of cards.current.values()) observer.observe(node)
    }
    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      observer?.disconnect()
    }
  }, [graphKey, expanded])

  if (nodes.length === 0) {
    return <p className="twb-ac-muted twb-ac-graph-empty">{emptyText ?? '该需求还没有真实的工作流节点；启动后会按实际执行生成。'}</p>
  }

  return <div className={`twb-ac-graph${expanded ? ' twb-ac-graph-expanded' : ''}`} ref={root} role="group" aria-label="需求工作流节点">
    <svg className="twb-ac-graph-edges" aria-hidden="true">
      {lines.map(line => {
        const mid = (line.y1 + line.y2) / 2
        return <path key={line.key} className={`twb-ac-graph-edge is-${line.kind}`} d={`M ${line.x1} ${line.y1} C ${line.x1} ${mid}, ${line.x2} ${mid}, ${line.x2} ${line.y2}`} />
      })}
    </svg>
    <div className="twb-ac-graph-nodes">
      {nodes.map(node => {
        const selected = focusNodeId === node.nodeId
        const tone = toneOf(node.status)
        const abnormal = tone === 'red' || tone === 'amber'
        const hasFlags = node.next || node.imported
        return <div
          key={node.nodeId}
          ref={element => { if (element) cards.current.set(node.nodeId, element); else cards.current.delete(node.nodeId) }}
          className={`twb-ac-node${selected ? ' is-focused' : ''}${node.live ? ' is-live' : ''}`}
          role="button"
          tabIndex={0}
          aria-pressed={selected}
          aria-label={`查看节点：${node.title}`}
          onClick={event => { event.stopPropagation(); onOpenNode?.(node.nodeId) }}
          onKeyDown={event => {
            if (event.target !== event.currentTarget) return
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); onOpenNode?.(node.nodeId) }
          }}
        >
          <div className="twb-ac-node-head">
            <strong>{node.title}</strong>
            {node.conflicts.length > 0
              ? <Badge tone="amber">状态待同步</Badge>
              : abnormal
                ? <Badge tone={tone}>{node.statusLabel}</Badge>
                : <span className="twb-ac-muted">{node.statusLabel}</span>}
          </div>
          <p className="twb-ac-node-meta">
            {node.roleLabel}
            {node.stageLabel ? ` · ${node.stageLabel}` : ''}
            {node.attempt ? ` · 第 ${node.attempt} 次尝试` : ''}
            {node.retryCount > 0 ? ` · 重试 ${node.retryCount} 次` : ''}
          </p>
          <p className="twb-ac-node-meta">Agent {node.agentName || '未派发'}</p>
          {hasFlags && <p className="twb-ac-node-flags">
            {node.next && <span className="twb-ac-chip">下一步</span>}
            {node.imported && <span className="twb-ac-chip">历史导入</span>}
          </p>}
          {node.canOpenSession && node.sessionId && onOpenSession && <button
            type="button"
            className="twb-ac-node-session"
            onClick={event => { event.stopPropagation(); onOpenSession(node.sessionId as string) }}
            onKeyDown={event => event.stopPropagation()}
          ><MessageSquare size={12} aria-hidden="true" />打开会话</button>}
        </div>
      })}
    </div>
  </div>
}

interface EdgeLine {
  key: string
  kind: PodEdgeView['kind']
  x1: number
  y1: number
  x2: number
  y2: number
}

function sameLines(left: EdgeLine[], right: EdgeLine[]): boolean {
  if (left.length !== right.length) return false
  return left.every((line, index) => {
    const other = right[index]
    return line.key === other.key
      && line.kind === other.kind
      && Math.abs(line.x1 - other.x1) < 0.5 && Math.abs(line.y1 - other.y1) < 0.5
      && Math.abs(line.x2 - other.x2) < 0.5 && Math.abs(line.y2 - other.y2) < 0.5
  })
}
