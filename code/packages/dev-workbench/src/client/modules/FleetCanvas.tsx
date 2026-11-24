import React, { useLayoutEffect, useRef, useState } from 'react'
import type { FleetGraphView, FleetTaskView } from '../fleetView.js'

/**
 * 任务协作图（自上而下）：任务卡居中置顶，六个阶段节点折行居中排在下方，
 * 连线从任务卡底部扇形连到各阶段卡顶部。
 *
 * 布局交给 flex（浏览器决定换行与居中），连线用 `getBoundingClientRect` 量出真实坐标再画，
 * `ResizeObserver` 在尺寸变化时重算——与看板 `AgentGraph` 同一套做法，但样式用 `twb-*`，
 * 不依赖 SuperAgent 的 `sa-*` 令牌作用域。
 */

export interface FleetCanvasProps {
  graph: FleetGraphView
  task: FleetTaskView
  selectedStage?: string
  onSelectStage: (stage: string) => void
  onOpenSession: (sessionId: string) => void
  onOpenBoard: () => void
}

interface EdgeLink {
  to: string
  x1: number
  y1: number
  x2: number
  y2: number
  state: string
}

export function FleetCanvas({ graph, task, selectedStage, onSelectStage, onOpenSession, onOpenBoard }: FleetCanvasProps) {
  const canvas = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const cards = useRef(new Map<string, HTMLElement>())
  const [edges, setEdges] = useState<EdgeLink[]>([])

  const stageIds = graph.stages.map(stage => stage.stage).join('|')

  useLayoutEffect(() => {
    const root = canvas.current
    const top = head.current
    if (!root || !top) return
    let frame = 0
    const measure = (): void => {
      const rootRect = root.getBoundingClientRect()
      const headRect = top.getBoundingClientRect()
      const x1 = headRect.left - rootRect.left + headRect.width / 2
      const y1 = headRect.bottom - rootRect.top
      const next: EdgeLink[] = []
      for (const stage of graph.stages) {
        const node = cards.current.get(stage.stage)
        if (!node) continue
        const rect = node.getBoundingClientRect()
        next.push({
          to: stage.stage,
          x1,
          y1,
          x2: rect.left - rootRect.left + rect.width / 2,
          y2: rect.top - rootRect.top,
          state: stage.state,
        })
      }
      setEdges(current => {
        const same = current.length === next.length && current.every((edge, index) => (
          edge.to === next[index].to
          && Math.abs(edge.x1 - next[index].x1) < 0.5 && Math.abs(edge.y1 - next[index].y1) < 0.5
          && Math.abs(edge.x2 - next[index].x2) < 0.5 && Math.abs(edge.y2 - next[index].y2) < 0.5
          && edge.state === next[index].state
        ))
        return same ? current : next
      })
    }
    const schedule = (): void => {
      if (frame) return
      frame = window.requestAnimationFrame(() => { frame = 0; measure() })
    }
    schedule()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule)
    observer?.observe(root)
    if (head.current) observer?.observe(head.current)
    for (const node of cards.current.values()) observer?.observe(node)
    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      observer?.disconnect()
    }
  }, [graph, stageIds])

  const tone = (state: string): string => state

  return <div className="twb-fleet-canvas" ref={canvas} role="group" aria-label={`${task.title} 的阶段协作图`}>
    <svg className="twb-fleet-edges" aria-hidden="true">
      {edges.map(edge => {
        const mid = (edge.y1 + edge.y2) / 2
        return <path
          key={edge.to}
          className={`twb-fleet-edge is-${tone(edge.state)}${selectedStage && selectedStage !== edge.to ? ' is-dim' : ''}`}
          d={`M ${edge.x1} ${edge.y1} C ${edge.x1} ${mid}, ${edge.x2} ${mid}, ${edge.x2} ${edge.y2}`}
        />
      })}
    </svg>
    <div className="twb-fleet-head" ref={head}>
      <div className="twb-fleet-card twb-fleet-task">
        <div className="twb-fleet-card-head">
          <strong>{task.title}</strong>
          <span className={`twb-fleet-state is-${task.status === 'REVIEW' ? 'warn' : task.bucket === 'blocked' ? 'bad' : task.bucket === 'done' ? 'ok' : 'active'}`}>
            {task.pendingApprovals > 0 ? `待审批 ${task.pendingApprovals}` : task.bucket === 'review' ? '待你处理' : task.bucket === 'running' ? '进行中' : task.bucket === 'blocked' ? '阻塞' : '已结束'}
          </span>
        </div>
        <p className="twb-fleet-card-meta">
          {task.type}{task.stage ? ` · ${task.stage}阶段` : ''} · {task.progress.passed}/{task.progress.total} 阶段 · 参与 {task.participants}
        </p>
        {task.requirement && <p className="twb-fleet-card-req">需求 {task.requirement.id} · {task.requirement.title}</p>}
        {task.blockedReason && <p className="twb-fleet-card-blocked">阻塞：{task.blockedReason}</p>}
        <div className="twb-fleet-card-actions">
          <button onClick={onOpenBoard}>打开该项目看板</button>
          {task.sessionId && <button onClick={() => onOpenSession(task.sessionId!)}>打开会话</button>}
        </div>
      </div>
    </div>
    <div className="twb-fleet-stages">
      {graph.stages.map((stage, index) => <button
        key={stage.stage}
        ref={node => { if (node) cards.current.set(stage.stage, node); else cards.current.delete(stage.stage) }}
        type="button"
        className={`twb-fleet-card twb-fleet-stage is-${stage.state}${selectedStage === stage.stage ? ' is-selected' : ''}`}
        aria-pressed={selectedStage === stage.stage}
        onClick={() => onSelectStage(stage.stage)}
      >
        <span className="twb-fleet-stage-head">
          <span className={`twb-fleet-step is-${stage.state}`} aria-hidden="true">{index + 1}</span>
          <span className="twb-fleet-stage-title">{stage.label}</span>
          <span className={`twb-fleet-state is-${stage.state}`}>{stage.stateLabel}</span>
        </span>
        <span className="twb-fleet-stage-agents">{stage.agents.length > 0 ? stage.agents.join(' · ') : '未派发 Agent'}</span>
        <span className="twb-fleet-stage-summary">{stage.summary || `${stage.artifacts} 个产物`}</span>
      </button>)}
    </div>
    {!graph.hasSession && <p className="twb-muted">该任务还没有执行会话；启动后阶段卡会显示实际执行的 Agent。</p>}
  </div>
}
