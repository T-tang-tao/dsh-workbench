/**
 * §10 事件检查：把会话家族里产生的消息 / 汇报 / 委派 / 审批汇到同一条可筛选流。
 *
 * 升级现有 sa-recent 区块的内容；三个 sa-recent-actions 按钮仍由 BoardPanel 原样渲染
 * （硬约束：卡片上的按钮一个不删、一个不改绑），本组件不复制、不替换它们。
 * 全部只读：行展开只显示已有文本，参与者卡只做只读打开会话。
 */
import React, { useMemo, useState } from 'react'
import type { FleetEventKind, FleetEventItem, FleetProps } from './fleetForest.ts'
import { EVENT_VIRTUALIZE_AT, buildFleetEvents, fleetDetail } from './fleetForest.ts'
import { buildFleetFocus, focusMatchesEvent, focusSummary } from './focus.ts'
import { clock, statusClass } from '../labels.ts'
import { clip } from '../fold.ts'

const KIND_FILTERS: { key: 'all' | FleetEventKind; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'message', label: '消息' },
  { key: 'report', label: '汇报' },
  { key: 'delegation', label: '委派' },
  { key: 'approval', label: '审批' },
]

export type FleetEventCounts = Record<'all' | FleetEventKind, number>

/** 渲染级契约：筛选条显示审批计数，0 条时不可选。 */
export function EventFilterChips({ counts, active, onSelect }: {
  counts: FleetEventCounts
  active: 'all' | FleetEventKind
  onSelect: (key: 'all' | FleetEventKind) => void
}) {
  return <div className="fleet-status-chips" role="group" aria-label="事件类型筛选">
    {KIND_FILTERS.map(filter => (
      <button
        key={filter.key}
        className={`fleet-filter-chip ${active === filter.key ? 'active' : ''}`}
        aria-pressed={active === filter.key}
        disabled={filter.key === 'approval' && counts.approval === 0}
        onClick={() => onSelect(filter.key)}
      >
        {filter.label} {counts[filter.key]}
      </button>
    ))}
  </div>
}

/** 纯筛选：类型、搜索与聚焦取交集。 */
export function filterEventRows(rows: readonly FleetEventItem[], kind: 'all' | FleetEventKind, query: string, matchesFocus: (row: FleetEventItem) => boolean): FleetEventItem[] {
  const needle = query.trim().toLowerCase()
  return rows.filter(row => {
    if (kind !== 'all' && row.kind !== kind) return false
    if (needle && !`${row.typeLabel} ${row.full} ${row.actor ?? ''}`.toLowerCase().includes(needle)) return false
    return matchesFocus(row)
  })
}

/** 渲染级契约：筛选后页脚给出「已筛选 n/total」。 */
export function EventFooter({ filtered, total, hidden, clipped, isFiltered }: {
  filtered: number
  total: number
  hidden: number
  clipped: boolean
  isFiltered: boolean
}) {
  return <footer className="fleet-events-foot">
    {hidden > 0 && <span>还有 {hidden} 条未显示</span>}
    {clipped && <span>记录上限 200 条</span>}
    {isFiltered ? <span>已筛选 {filtered}/{total}</span> : null}
  </footer>
}

export function PulseEvents({ task, store, services, selectedNodeId, focus: focusProp, onFocus }: FleetProps) {
  const detail = fleetDetail(store)
  const rows = useMemo(() => buildFleetEvents(task, detail), [task, detail])
  const focus = useMemo(
    () => focusProp ?? buildFleetFocus(task, detail, selectedNodeId),
    [focusProp, task, detail, selectedNodeId],
  )
  const [kindFilter, setKindFilter] = useState<'all' | FleetEventKind>('all')
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<string | null>(null)

  const counts = useMemo(() => ({
    all: rows.length,
    message: rows.filter(row => row.kind === 'message').length,
    report: rows.filter(row => row.kind === 'report').length,
    delegation: rows.filter(row => row.kind === 'delegation').length,
    approval: rows.filter(row => row.kind === 'approval').length,
  }), [rows])

  const filtered = useMemo(
    () => filterEventRows(rows, kindFilter, query, row => focusMatchesEvent(focus, row)),
    [rows, kindFilter, query, focus],
  )

  const shown = filtered.slice(0, EVENT_VIRTUALIZE_AT)
  const hidden = filtered.length - shown.length
  const clipped = rows.length >= 200

  return (
    <div className="fleet-events">
      <header className="sa-section-head">
        <h3>事件检查</h3>
        <span>{filtered.length} 条记录</span>
      </header>
      <div className="fleet-events-controls">
        <EventFilterChips counts={counts} active={kindFilter} onSelect={setKindFilter} />
        <input
          className="sa-select fleet-events-search"
          placeholder="搜索记录"
          value={query}
          onChange={event => setQuery(event.target.value)}
          aria-label="搜索记录"
        />
      </div>
      {focus && (
        <button className="sa-text-btn" onClick={() => onFocus(null)}>
          聚焦：{focusSummary(focus)} · 清除聚焦，看全部事件
        </button>
      )}
      <ul className="fleet-event-list">
        {shown.length === 0 && <li className="sa-muted">没有匹配的记录。</li>}
        {shown.map(row => (
          <EventRow
            key={row.id}
            row={row}
            expanded={expanded === row.id}
            onToggle={() => setExpanded(expanded === row.id ? null : row.id)}
            onOpenConversation={services.openConversation}
          />
        ))}
      </ul>
      <EventFooter filtered={filtered.length} total={rows.length} hidden={hidden} clipped={clipped} isFiltered={kindFilter !== 'all' || !!query.trim()} />
    </div>
  )
}

function EventRow({ row, expanded, onToggle, onOpenConversation }: {
  row: FleetEventItem
  expanded: boolean
  onToggle: () => void
  onOpenConversation: (sessionId: string) => void
}) {
  const tone = row.kind === 'approval' ? statusClass('BLOCKED') : statusClass(row.kind === 'report' ? 'REVIEW' : row.kind === 'delegation' ? 'RUNNING' : 'muted')
  return (
    <li className={`fleet-event-row ${expanded ? 'expanded' : ''}`}>
      <button className="fleet-event-line" onClick={onToggle} aria-expanded={expanded}>
        <span className={`sa-dot ${tone}`} />
        <span className="fleet-event-seq">#{row.seq}</span>
        <time>{clock(row.at)}</time>
        <span className="fleet-event-kind">{row.typeLabel}</span>
        <span className="fleet-event-text">{row.text}</span>
      </button>
      {expanded && (
        <div className="fleet-event-detail">
          <div className="fleet-event-full">{row.full || clip(row.text, 400)}</div>
          {(row.actor || row.sessionId) && (
            <div className="fleet-event-participants">
              <span>参与者：</span>
              {row.actor && <span className="fleet-inspector-tag">{row.actor}</span>}
              {row.sessionId && (
                <button
                  className="sa-text-btn"
                  onClick={() => onOpenConversation(row.sessionId!)}
                  title="只读打开该 Agent 会话"
                >
                  打开会话
                </button>
              )}
            </div>
          )}
          <p className="sa-muted">来自会话日志序号 #{row.seq} · {clock(row.at)}</p>
        </div>
      )}
    </li>
  )
}
