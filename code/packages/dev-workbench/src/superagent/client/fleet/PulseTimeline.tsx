/**
 * §8 协作泳道：每 Agent 一条 lane，消息 / 委派 / 汇报 / 事件同一时间线。
 * 安静泳道一键收起、最早/最新跳转、任务数字 chip（同号跨 lane = 同一任务）。
 * 只读：数据源是 detail.events/messages/reports/approvals + task.edges，不写状态。
 */
import React, { useMemo, useState } from 'react'
import type { FleetForest, FleetLane, FleetProps, FleetTimelineItem } from './fleetForest.ts'
import { LANE_HEIGHT, POINT_PITCH, TASK_LANE_HEIGHT, buildFleetTimeline, fleetDetail, stableTaskNo } from './fleetForest.ts'
import { clock } from '../labels.ts'
import { clip } from '../fold.ts'

interface TimelineProps extends FleetProps {
  forest?: FleetForest
}

export function PulseTimeline({ task, store, selectedNodeId, onFocus, forest }: TimelineProps) {
  const detail = fleetDetail(store)
  const lanes = useMemo(() => buildFleetTimeline(task, detail, forest), [task, detail, forest])
  const [showQuiet, setShowQuiet] = useState(false)
  const [laneQuery, setLaneQuery] = useState('')
  const [taskFilter, setTaskFilter] = useState<string | null>(null)
  const [order, setOrder] = useState<'latest' | 'earliest'>('latest')

  const focusedLane = selectedNodeId
    ? lanes.find(lane => lane.laneId === selectedNodeId || lane.laneId.startsWith(`${selectedNodeId}#`))
    : undefined
  let visible = focusedLane ? [focusedLane] : lanes
  if (!showQuiet && lanes.length > 8) visible = visible.filter(lane => !lane.quiet)
  if (laneQuery.trim()) visible = visible.filter(lane => lane.name.toLowerCase().includes(laneQuery.trim().toLowerCase()))

  const allTaskIds = useMemo(() => {
    const set = new Set<string>()
    for (const lane of lanes) for (const item of lane.items) set.add(item.taskId)
    return [...set]
  }, [lanes])

  const pointOf = (item: FleetTimelineItem, index: number): React.CSSProperties => ({ left: index * POINT_PITCH })

  return (
    <section className="fleet-section fleet-timeline" aria-label="跨 Agent 协作时间线">
      <header className="sa-section-head">
        <h3>协作泳道</h3>
        <span>{visible.length} 条泳道</span>
      </header>
      <div className="fleet-timeline-controls">
        <input
          className="sa-select fleet-lane-search"
          placeholder="搜索泳道"
          value={laneQuery}
          onChange={event => setLaneQuery(event.target.value)}
          aria-label="搜索泳道"
        />
        {lanes.length > 8 && (
          <button className="sa-text-btn" onClick={() => setShowQuiet(value => !value)}>
            {showQuiet ? '收起安静泳道' : '展开安静泳道'}
          </button>
        )}
        <button className="sa-text-btn" onClick={() => setOrder(order === 'latest' ? 'earliest' : 'latest')}>
          {order === 'latest' ? '跳到最早' : '跳到最新'}
        </button>
        {taskFilter && (
          <button className="fleet-filter-chip" onClick={() => setTaskFilter(null)}>
            任务 {stableTaskNo(taskFilter)} ✕
          </button>
        )}
      </div>
      <div className="fleet-timeline-task-rail" style={{ height: TASK_LANE_HEIGHT }}>
        {allTaskIds.map(id => (
          <button
            key={id}
            className={`fleet-task-badge ${taskFilter === id ? 'active' : ''}`}
            onClick={() => setTaskFilter(taskFilter === id ? null : id)}
            title={id}
          >
            {stableTaskNo(id)}
          </button>
        ))}
      </div>
      <div className="fleet-timeline-lanes">
        {visible.length === 0 && <p className="sa-muted">没有匹配的泳道。</p>}
        {visible.map(lane => (
          <Lane
            key={lane.laneId}
            lane={lane}
            order={order}
            taskFilter={taskFilter}
            selected={selectedNodeId === lane.laneId}
            onFocus={onFocus}
            pointOf={pointOf}
          />
        ))}
      </div>
      {focusedLane && (
        <button className="sa-text-btn" onClick={() => onFocus(null)}>清除聚焦，看全部泳道</button>
      )}
    </section>
  )
}

function Lane({ lane, order, taskFilter, selected, onFocus, pointOf }: {
  lane: FleetLane
  order: 'latest' | 'earliest'
  taskFilter: string | null
  selected: boolean
  onFocus: (id: string | null) => void
  pointOf: (item: FleetTimelineItem, index: number) => React.CSSProperties
}) {
  const items = useMemo(() => {
    const list = taskFilter ? lane.items.filter(item => item.taskId === taskFilter) : lane.items
    return order === 'latest' ? [...list].reverse() : list
  }, [lane.items, taskFilter, order])
  return (
    <div className={`fleet-lane ${selected ? 'fleet-lane-focused' : ''} ${lane.quiet ? 'fleet-lane-quiet' : ''}`} style={{ height: LANE_HEIGHT }}>
      <button className="fleet-lane-label" onClick={() => onFocus(selected ? null : lane.laneId)}>
        <span className="fleet-lane-name">{lane.name}</span>
        <span className="fleet-lane-meta">{lane.model || '—'} · {lane.items.length} 条</span>
      </button>
      <div className="fleet-lane-track">
        <div className="fleet-lane-track-inner" style={{ width: Math.max(items.length * POINT_PITCH, POINT_PITCH) }}>
          {items.map((item, index) => (
            <span
              key={item.id}
              className={`fleet-point fleet-point-${item.kind} fleet-point-${item.tone}`}
              style={pointOf(item, index)}
              title={`${clock(item.at)} · ${item.label} · ${item.text}`}
            >
              {GLYPH[item.kind]}
            </span>
          ))}
          {items.length === 0 && <span className="sa-muted fleet-lane-empty">安静泳道</span>}
        </div>
      </div>
    </div>
  )
}

const GLYPH: Record<FleetTimelineItem['kind'], string> = {
  message: '•', delegation: '+', report: '✓', event: '·', approval: '!',
}

export function timelineClip(text: string): string { return clip(text, 120) }
