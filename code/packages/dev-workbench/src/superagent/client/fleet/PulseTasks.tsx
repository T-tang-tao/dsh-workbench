/**
 * §9 协作任务 Kanban：团队任务 + 子 Agent 委派同处一处。
 * 卡模型对齐 FleetTeamTask（owner / blockedBy / writeScopes / ready），
 * 状态过滤带计数、按 owner 分组、聚焦时沿 blockedBy BFS 点亮整条依赖链。
 * 所有数据只读派生，卡片「打开 / 定位 / 任务详情」均不写 Ticket 状态（A5）。
 */
import React, { useMemo, useState } from 'react'
import type { FleetProps, FleetWorkGroup, FleetWorkItem, WorkStatus } from './fleetForest.ts'
import {
  WORK_SEGMENT_MAX, buildFleetWorkItems, fleetDetail, pulseDependencyChainOf, pulseWorkGroupsOf,
  stableTaskNo,
} from './fleetForest.ts'
import type { FleetFocus } from './focus.ts'
import { buildFleetFocus, focusMatchesWorkItem, focusSummary } from './focus.ts'
import { clip, isLong } from '../fold.ts'

const STATUS_FILTERS: { key: 'all' | WorkStatus; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'in_progress', label: '进行中' },
  { key: 'pending', label: '待处理' },
  { key: 'completed', label: '已完成' },
]

export function PulseTasks({ task, store, selectedNodeId, focus: focusProp, onFocus }: FleetProps) {
  const detail = fleetDetail(store)
  const items = useMemo(() => buildFleetWorkItems(task, detail), [task, detail])
  const focus = useMemo(
    () => focusProp ?? buildFleetFocus(task, detail, selectedNodeId),
    [focusProp, task, detail, selectedNodeId],
  )
  const [statusFilter, setStatusFilter] = useState<'all' | WorkStatus>('all')
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<string | null>(null)
  const [raw, setRaw] = useState<Record<string, boolean>>({})

  const filtered = useMemo(() => items.filter(item => {
    if (statusFilter !== 'all' && item.status !== statusFilter) return false
    // 聚焦走显式映射（阶段 / Assignment / Agent），不再拿图形节点 ID 直接比 ownerId。
    if (!focusMatchesWorkItem(focus, item)) return false
    if (query.trim()) {
      const needle = query.trim().toLowerCase()
      const hay = `${item.subject} ${item.description} ${item.ownerName ?? ''}`.toLowerCase()
      if (!hay.includes(needle)) return false
    }
    return true
  }), [items, statusFilter, focus, query])

  const groups = useMemo(() => pulseWorkGroupsOf(filtered), [filtered])
  const chain = useMemo(() => pulseDependencyChainOf(items, expanded), [items, expanded])
  const counts = useMemo(() => ({
    all: items.length,
    in_progress: items.filter(item => item.status === 'in_progress').length,
    pending: items.filter(item => item.status === 'pending').length,
    completed: items.filter(item => item.status === 'completed').length,
  }), [items])

  return (
    <section className="fleet-section fleet-tasks" aria-label="协作任务">
      <header className="sa-section-head">
        <h3>协作任务</h3>
        <span>{filtered.length}/{items.length} 项</span>
      </header>
      <div className="fleet-tasks-controls">
        <div className="fleet-status-chips" role="group" aria-label="状态筛选">
          {STATUS_FILTERS.map(filter => (
            <button
              key={filter.key}
              className={`fleet-filter-chip ${statusFilter === filter.key ? 'active' : ''}`}
              aria-pressed={statusFilter === filter.key}
              onClick={() => setStatusFilter(filter.key)}
            >
              {filter.label} {counts[filter.key]}
            </button>
          ))}
        </div>
        <input
          className="sa-select fleet-tasks-search"
          placeholder="搜索任务"
          value={query}
          onChange={event => setQuery(event.target.value)}
          aria-label="搜索任务"
        />
      </div>
      {focus && (
        <button className="sa-text-btn" onClick={() => onFocus(null)}>
          聚焦：{focusSummary(focus)} · 清除聚焦，看全部任务
        </button>
      )}
      <div className="fleet-task-groups">
        {groups.length === 0 && <p className="sa-muted">没有匹配的任务。</p>}
        {groups.map(group => (
          <TaskGroup
            key={group.ownerId || 'unowned'}
            group={group}
            expanded={expanded}
            setExpanded={setExpanded}
            raw={raw}
            setRaw={setRaw}
            chain={chain}
            onFocus={onFocus}
          />
        ))}
      </div>
    </section>
  )
}

function TaskGroup({ group, expanded, setExpanded, raw, setRaw, chain, onFocus }: {
  group: FleetWorkGroup
  expanded: string | null
  setExpanded: (id: string | null) => void
  raw: Record<string, boolean>
  setRaw: (next: Record<string, boolean>) => void
  chain: Set<string>
  onFocus: (id: string | null) => void
}) {
  const [segment, setSegment] = useState(0)
  const shown = group.items.slice(segment * WORK_SEGMENT_MAX, (segment + 1) * WORK_SEGMENT_MAX)
  const pages = Math.ceil(group.items.length / WORK_SEGMENT_MAX)
  return (
    <div className="fleet-task-group">
      <div className="fleet-task-group-head">
        <button className="fleet-owner-btn" onClick={() => group.ownerId && onFocus(group.ownerId)}>
          {group.ownerName}
        </button>
        <span>{group.items.length} 项</span>
      </div>
      <div className="fleet-task-cards">
        {shown.map(item => (
          <TaskCard
            key={item.id}
            item={item}
            expanded={expanded === item.id}
            inChain={chain.has(item.id)}
            raw={Boolean(raw[item.id])}
            onExpand={() => setExpanded(expanded === item.id ? null : item.id)}
            onToggleRaw={() => setRaw({ ...raw, [item.id]: !raw[item.id] })}
            onFocus={onFocus}
            chain={chain}
          />
        ))}
      </div>
      {pages > 1 && (
        <div className="fleet-task-pager">
          <button className="sa-text-btn" disabled={segment === 0} onClick={() => setSegment(segment - 1)}>上一组</button>
          <span>{segment + 1}/{pages}</span>
          <button className="sa-text-btn" disabled={segment >= pages - 1} onClick={() => setSegment(segment + 1)}>下一组</button>
        </div>
      )}
    </div>
  )
}

function TaskCard({ item, expanded, inChain, raw, onExpand, onToggleRaw, onFocus, chain }: {
  item: FleetWorkItem
  expanded: boolean
  inChain: boolean
  raw: boolean
  onExpand: () => void
  onToggleRaw: () => void
  onFocus: (id: string | null) => void
  chain: Set<string>
}) {
  const classes = ['fleet-task-card', `fleet-task-${item.status}`]
  if (expanded) classes.push('expanded')
  if (inChain) classes.push('in-chain')
  return (
    <article className={classes.join(' ')}>
      <div className="fleet-task-card-top">
        <span className={`sa-dot ${item.status === 'completed' ? 'ok' : item.status === 'in_progress' ? 'active' : 'muted'}`} />
        <button className="fleet-task-subject" onClick={onExpand} aria-expanded={expanded}>
          {clip(item.subject, 48)}
        </button>
        <span className="fleet-task-no">{stableTaskNo(item.id)}</span>
      </div>
      <p className="fleet-task-desc">{clip(item.description, 90)}</p>
      <div className="fleet-task-tags">
        <span className="fleet-inspector-tag">{item.statusLabel}</span>
        {item.kind !== 'ticket' && item.stage && <span className="fleet-inspector-tag">{item.stage}</span>}
        {item.ready && <span className="fleet-inspector-tag ok">可开始</span>}
        {item.blockedBy.length > 0 && (
          <span className="fleet-inspector-tag warn">依赖 {item.blockedBy.length}</span>
        )}
      </div>
      {expanded && (
        <div className="fleet-task-detail">
          <div className="fleet-task-detail-bar">
            <button className="sa-text-btn" onClick={() => onFocus(item.ownerId ?? null)}>归属：{item.ownerName ?? '未认领'}</button>
            <button className="sa-text-btn" onClick={onToggleRaw} disabled={!isLong(item.description)}>
              {raw ? '渲染视图' : '原文'}
            </button>
          </div>
          <div className="fleet-task-brief">{raw ? item.description : clip(item.description, 400)}</div>
          {item.blockedBy.length > 0 && (
            <div className="fleet-task-deps">
              前置依赖：
              {item.blockedBy.map(dep => (
                <button key={dep} className={`fleet-filter-chip ${chain.has(dep) ? 'active' : ''}`} onClick={() => onFocus(null)}>
                  {stableTaskNo(dep)}
                </button>
              ))}
            </div>
          )}
          {item.writeScopes.length > 0 && (
            <p className="sa-muted">写入范围（近似）：{item.writeScopes.map(scope => clip(scope, 40)).join('、')}</p>
          )}
          {item.finalReport && <p className="sa-muted">最终回报：{item.finalReport}</p>}
        </div>
      )}
    </article>
  )
}
