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
]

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
  }), [rows])

  const filtered = useMemo(() => rows.filter(row => {
    if (kindFilter !== 'all' && row.kind !== kindFilter) return false
    if (query.trim()) {
      const needle = query.trim().toLowerCase()
      if (!`${row.typeLabel} ${row.full} ${row.actor ?? ''}`.toLowerCase().includes(needle)) return false
    }
    // 一处选中收窄事件流：按结构化归属（Assignment / Session / Agent / 阶段）匹配，
    // 不再用「正文包含节点 ID」这种会误伤又漏判的启发式。
    if (!focusMatchesEvent(focus, row)) return false
    return true
  }), [rows, kindFilter, query, focus])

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
        <div className="fleet-status-chips" role="group" aria-label="事件类型筛选">
          {KIND_FILTERS.map(filter => (
            <button
              key={filter.key}
              className={`fleet-filter-chip ${kindFilter === filter.key ? 'active' : ''}`}
              aria-pressed={kindFilter === filter.key}
              onClick={() => setKindFilter(filter.key)}
            >
              {filter.label} {counts[filter.key]}
            </button>
          ))}
        </div>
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
      <footer className="fleet-events-foot">
        {hidden > 0 && <span>还有 {hidden} 条未显示</span>}
        {clipped && <span>记录上限 200 条</span>}
        {kindFilter !== 'all' || query.trim() ? <span>已筛选 {filtered.length}/{rows.length}</span> : null}
      </footer>
    </div>
  )
}

function EventRow({ row, expanded, onToggle, onOpenConversation }: {
  row: FleetEventItem
  expanded: boolean
  onToggle: () => void
  onOpenConversation: (sessionId: string) => void
}) {
  const tone = statusClass(row.kind === 'report' ? 'REVIEW' : row.kind === 'delegation' ? 'RUNNING' : 'muted')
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
