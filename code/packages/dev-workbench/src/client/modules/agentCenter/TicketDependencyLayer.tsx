import React, { useLayoutEffect, useRef, useState } from 'react'
import { dependencyNeighborhood, type TicketDependency } from './agentCenterView.js'

/**
 * 跨需求依赖层：只在活动画布里画**可见 Pod 之间**的真实依赖。
 *
 * - 只接受 buildDependencies() 的结果；已完成/取消/缺失前置不画悬空线，由卡片锚点表达；
 * - 线画在卡片下层，pointer-events:none，不遮卡片与操作；
 * - 选中或悬停某张卡时，用 dependencyNeighborhood() 高亮上下游链路，其余降对比；
 * - 位置由 getBoundingClientRect 实测，ResizeObserver 在容器/卡片尺寸变化时重算。
 */
export function TicketDependencyLayer({ host, dependencies, visibleTicketIds, focusedId }: {
  host: React.RefObject<HTMLElement | null>
  dependencies: readonly TicketDependency[]
  visibleTicketIds: readonly string[]
  focusedId?: string
}): React.ReactElement | null {
  const visible = new Set(visibleTicketIds)
  const edges = dependencies.filter(edge => edge.target === 'activity' && visible.has(edge.from) && visible.has(edge.to))
  const edgeKey = edges.map(edge => `${edge.from}>${edge.to}`).join('|')
  const [lines, setLines] = useState<EdgeLine[]>([])
  const frame = useRef(0)

  useLayoutEffect(() => {
    const container = host.current
    if (!container || edges.length === 0) return
    const measure = (): void => {
      const containerRect = container.getBoundingClientRect()
      const cards = new Map<string, DOMRect>()
      for (const node of container.querySelectorAll<HTMLElement>('[data-ac-ticket]')) {
        const id = node.dataset.acTicket
        if (!id) continue
        cards.set(id, node.getBoundingClientRect())
      }
      const next: EdgeLine[] = []
      for (const edge of edges) {
        const from = cards.get(edge.from)
        const to = cards.get(edge.to)
        if (!from || !to) continue
        next.push({
          key: `${edge.from}>${edge.to}`,
          path: edgePath(
            from.left - containerRect.left + from.width / 2,
            from.top - containerRect.top + from.height / 2,
            to.left - containerRect.left + to.width / 2,
            to.top - containerRect.top + to.height / 2,
            from, to, containerRect,
          ),
        })
      }
      setLines(current => sameLines(current, next) ? current : next)
    }
    const schedule = (): void => {
      if (frame.current) return
      frame.current = window.requestAnimationFrame(() => { frame.current = 0; measure() })
    }
    schedule()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule)
    if (observer) {
      observer.observe(container)
      for (const node of container.querySelectorAll<HTMLElement>('[data-ac-ticket]')) observer.observe(node)
    }
    window.addEventListener('resize', schedule)
    return () => {
      if (frame.current) window.cancelAnimationFrame(frame.current)
      observer?.disconnect()
      window.removeEventListener('resize', schedule)
    }
  }, [host, edgeKey, edges.length])

  if (edges.length === 0) return null
  const chain = dependencyNeighborhood(edges, focusedId)
  return <svg className="twb-ac-dep-layer" aria-hidden="true" data-ac-dependency-layer="">
    {lines.map(line => {
      const highlighted = Boolean(focusedId) && chain.has(line.key.split('>')[0]) && chain.has(line.key.split('>')[1])
      const dim = Boolean(focusedId) && !highlighted
      return <path
        key={line.key}
        className={`twb-ac-dep-edge${highlighted ? ' is-highlighted' : ''}${dim ? ' is-dim' : ''}`}
        d={line.path}
      />
    })}
  </svg>
}

interface EdgeLine {
  key: string
  path: string
}

/** 同一列时从上卡底部连到下卡顶部；否则从侧边中点连到侧边中点。 */
function edgePath(fromX: number, fromY: number, toX: number, toY: number, from: DOMRect, to: DOMRect, root: DOMRect): string {
  if (Math.abs(fromX - toX) < 48) {
    const startY = from.bottom - root.top
    const endY = to.top - root.top
    const mid = (startY + endY) / 2
    return `M ${fromX} ${startY} C ${fromX} ${mid}, ${toX} ${mid}, ${toX} ${endY}`
  }
  const leftToRight = toX > fromX
  const startX = leftToRight ? from.right - root.left : from.left - root.left
  const endX = leftToRight ? to.left - root.left : to.right - root.left
  const mid = (startX + endX) / 2
  return `M ${startX} ${fromY} C ${mid} ${fromY}, ${mid} ${toY}, ${endX} ${toY}`
}

function sameLines(left: EdgeLine[], right: EdgeLine[]): boolean {
  if (left.length !== right.length) return false
  return left.every((line, index) => line.key === right[index].key && line.path === right[index].path)
}
