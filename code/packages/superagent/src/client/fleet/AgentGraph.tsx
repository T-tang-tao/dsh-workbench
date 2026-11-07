/**
 * §7 Agent 协作网络（单一紧凑看板）。
 *
 * 数据上 buildTaskWorkflow 给的是 stage→stage 链式边，若照直画成谱系树会变成
 * 「每层一张卡、竖着叠 N 层」的长条。这里压平成两层：主控卡居中置顶，其余阶段 /
 * 重试卡用 flex wrap 自适应排成居中的多列网格，连线统一从主控底部扇形展开。
 *
 * 布局交给浏览器（flex）而不是用固定卡片高度算绝对坐标：卡片内容可高可矮，
 * flex 保证行与行不重叠、自动居中换行、窄面板折成整齐行、无横向滚动条。
 * 连线则用 useLayoutEffect 量出卡片相对画布的真实坐标再画，永远对准卡片。
 *
 * 关键：仍然渲染 `.sa-node.next` 与 `.sa-node-cta button`，让 TaskActions.onLocate
 * 照常定位、聚焦主按钮；CTA 沿用 WorkflowTree 的 runNext 语义。
 */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { NextActionKind, WorkflowNode } from '../../shared/api.ts'
import type { FleetForest, FleetNode, FleetProps } from './fleetForest.ts'
import { neighborhoodOf } from './fleetForest.ts'
import { NODE_STATUS_LABEL, STAGE_LABEL, clock, duration, statusClass } from '../labels.ts'
import { clip } from '../fold.ts'

interface GraphProps extends FleetProps {
  forest: FleetForest
  onOpen: (node: WorkflowNode) => void
  onSelect: () => void
  onAct: (action: NextActionKind) => void
  onProvide: () => void
}

const CARD_W = 172
const CARD_H = 128
const HUES = ['var(--sa-accent)', 'var(--sa-ok)', 'var(--sa-warn)', 'var(--sa-line-strong)']

/** 与 BoardPanel.tsx 私有 ctaLabel 同语义（那边不导出，这里就地复刻文案）。 */
function ctaLabel(task: GraphProps['task']): string {
  const kind = task.nextAction.kind
  if (kind === 'review' || kind === 'approve') return '去验收'
  if (kind === 'retry') return '重试'
  if (kind === 'provide-context') return '补充上下文'
  return task.nextAction.label
}

interface Member extends FleetNode { hue: string }
interface Link {
  id: string
  x1: number; y1: number
  x2: number; y2: number
  hue: string
  live: boolean
  imported: boolean
  retry: boolean
}

export function AgentGraph(props: GraphProps) {
  const { task, forest, selectedNodeId, onFocus, onOpen, onSelect, onAct, onProvide } = props
  const [hovered, setHovered] = useState<string | null>(null)
  const [acting, setActing] = useState(false)
  const canvasRef = useRef<HTMLDivElement>(null)
  const rootRef = useRef<HTMLElement | null>(null)
  const cardRefs = useRef<Map<string, HTMLElement>>(new Map())
  const [links, setLinks] = useState<Link[]>([])

  const layout = useMemo(() => {
    const leader = forest.roots.find(item => item.node.kind === 'orchestrator') ?? forest.roots[0]
    const members: Member[] = forest.flat
      .filter(item => item.nodeId !== leader?.nodeId)
      .map((item, index) => ({ ...item, hue: HUES[(index + 1) % HUES.length] }))
    return { leader, members }
  }, [forest])

  // 卡片由 flex 排版，坐标由浏览器决定；这里量出真实位置再画扇形连线。
  // 依赖只放「哪些卡片 + 内容版本」，ResizeObserver 捕捉尺寸/字体变化；
  // 测量结果与上次相同就不 setState，避免「测量→重渲染→再测量」死循环。
  const memberIds = layout.members.map(m => m.nodeId).join('|')
  useLayoutEffect(() => {
    const canvas = canvasRef.current
    const root = rootRef.current
    if (!canvas || !root) return
    const measure = (): void => {
      const cr = canvas.getBoundingClientRect()
      const rr = root.getBoundingClientRect()
      const x1 = rr.left - cr.left + rr.width / 2
      const y1 = rr.bottom - cr.top
      const next: Link[] = []
      for (const m of layout.members) {
        const el = cardRefs.current.get(m.nodeId)
        if (!el) continue
        const mr = el.getBoundingClientRect()
        next.push({
          id: m.nodeId,
          x1, y1,
          x2: mr.left - cr.left + mr.width / 2,
          y2: mr.top - cr.top,
          hue: m.hue,
          live: m.live,
          imported: m.imported || m.edgeKind === 'import',
          retry: Boolean(m.retryOf),
        })
      }
      setLinks(prev => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(canvas)
    ro.observe(root)
    for (const el of cardRefs.current.values()) ro.observe(el)
    return () => ro.disconnect()
  }, [memberIds, task.updatedAt])

  const focusId = hovered ?? selectedNodeId
  const chain = useMemo(() => neighborhoodOf(forest, focusId), [forest, focusId])
  const chainDuration = useMemo(() => {
    if (!focusId) return 0
    let total = 0
    for (const id of chain) total += forest.byId.get(id)?.node.metrics?.durationMs ?? 0
    return total
  }, [focusId, chain, forest])

  const runNext = (): void => {
    const kind = task.nextAction.kind
    if (kind === 'provide-context') { onProvide(); return }
    if (kind === 'review' || kind === 'approve') { onAct(kind); return }
    setActing(true)
    onAct(kind)
  }
  useEffect(() => { setActing(false) }, [task.updatedAt])

  const pct = task.progress.total > 0
    ? Math.round((task.progress.passed / task.progress.total) * 100)
    : 0

  const renderCard = (item: FleetNode, isRoot: boolean): React.ReactNode => {
    const tone = statusClass(item.node.status)
    const isNext = item.next
    const selected = selectedNodeId === item.nodeId
    const inChain = chain.size > 0 && chain.has(item.nodeId)
    const dimmed = chain.size > 0 && !inChain
    const classes = ['sa-node', 'fleet-node', tone]
    if (item.imported) classes.push('archived')
    if (isNext) classes.push('next')
    if (selected) classes.push('fleet-selected')
    if (inChain) classes.push('fleet-in-chain')
    if (dimmed) classes.push('fleet-dimmed')
    const metrics = item.node.metrics
    return (
      <article
        key={item.nodeId}
        ref={el => {
          if (isRoot) rootRef.current = el
          if (el) cardRefs.current.set(item.nodeId, el)
          else cardRefs.current.delete(item.nodeId)
        }}
        className={classes.join(' ')}
        style={{ width: CARD_W, minHeight: CARD_H }}
        role="button"
        tabIndex={0}
        aria-pressed={selected}
        aria-label={`${item.node.roleLabel}${item.node.stage ? ` · ${STAGE_LABEL[item.node.stage]}` : ''}`}
        onMouseEnter={() => setHovered(item.nodeId)}
        onMouseLeave={() => setHovered(null)}
        onFocus={() => setHovered(item.nodeId)}
        onBlur={() => setHovered(null)}
        onClick={() => onFocus(selected ? null : item.nodeId)}
        onKeyDown={event => {
          if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onFocus(selected ? null : item.nodeId) }
          if (event.key === 'Escape') onFocus(null)
        }}
      >
        <span className={`fleet-state-dot ${tone}`} aria-hidden="true" />
        <div className="fleet-node-top">
          <span className="fleet-node-role">{item.node.roleLabel}</span>
          {item.node.attempt ? <span className="fleet-node-attempt">第 {item.node.attempt} 次</span> : null}
          {item.imported ? <span className="fleet-node-badge">导</span> : null}
          {item.retryOf ? <span className="fleet-node-badge">重试</span> : null}
        </div>
        <div className="sa-node-title">{clip(item.node.title, 36)}</div>
        <div className="sa-node-sub">{clip(item.node.summary, 48) || (NODE_STATUS_LABEL[item.node.status] ?? item.node.status)}</div>
        <div className="fleet-node-metrics">
          <span>{metrics?.messages ?? 0} 消息</span>
          <span>{metrics?.toolCalls ?? 0} 工具</span>
          <span>{duration(metrics?.durationMs)}</span>
        </div>
        <div className="fleet-progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: `${pct}%` }} />
        </div>
        {isNext && (
          <div className="sa-node-cta">
            <button className="sa-btn primary" onClick={event => { event.stopPropagation(); runNext() }} disabled={acting}>
              {acting ? '处理中…' : ctaLabel(task)}
            </button>
          </div>
        )}
        <div className="fleet-node-actions">
          {item.node.canOpenSession && item.node.sessionId && (
            <button className="sa-text-btn" onClick={event => { event.stopPropagation(); onOpen(item.node) }}>打开会话</button>
          )}
          <button className="sa-text-btn" onClick={event => { event.stopPropagation(); onSelect() }}>任务详情</button>
        </div>
        {item.hasReport && <span className="fleet-node-report" title="已汇报">✓ 已汇报</span>}
        <div className="sa-wf-bar" />
      </article>
    )
  }

  return (
    <div className="fleet-graph-scroll" aria-label="Agent 协作关系图">
      <div className="fleet-graph-canvas" ref={canvasRef}>
        <svg className="fleet-graph-edges" aria-hidden="true">
          {links.map(link => {
            const mid = (link.y1 + link.y2) / 2
            const classes = ['fleet-edge']
            if (link.live) classes.push('fleet-edge-live')
            if (link.imported) classes.push('fleet-edge-imported')
            if (link.retry) classes.push('fleet-edge-retry')
            if (chain.has(link.id)) classes.push('fleet-edge-in-chain')
            return (
              <path
                key={`link-${link.id}`}
                className={classes.join(' ')}
                d={`M ${link.x1} ${link.y1} C ${link.x1} ${mid}, ${link.x2} ${mid}, ${link.x2} ${link.y2}`}
                style={{ stroke: link.hue }}
              />
            )
          })}
        </svg>
        {layout.leader && <div className="fleet-graph-root">{renderCard(layout.leader, true)}</div>}
        {layout.members.length > 0 && (
          <div className="fleet-graph-members">
            {layout.members.map(item => renderCard(item, false))}
          </div>
        )}
        {!layout.leader && layout.members.length === 0 && (
          <p className="sa-muted fleet-graph-empty">还没有执行记录。启动任务后，这里显示 Agent 谱系。</p>
        )}
      </div>
      {chainDuration > 0 && (
        <div className="fleet-chain-bar" role="status">
          已点亮 {chain.size} 个节点 · 累计 {duration(chainDuration)}
          {metricsAt(forest, focusId) ? ` · 最近 ${clock(metricsAt(forest, focusId))}` : ''}
        </div>
      )}
    </div>
  )
}

function metricsAt(forest: FleetForest, id: string | null): string | undefined {
  if (!id) return undefined
  return forest.byId.get(id)?.node.metrics?.lastActivityAt
}
