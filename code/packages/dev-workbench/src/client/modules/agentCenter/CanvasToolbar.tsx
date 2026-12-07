import React from 'react'
import { RefreshCw, Search } from 'lucide-react'
import type { TaskWorkflow, TicketStatus } from '../../../superagent/shared/api.js'
import { STAGE_LABEL, STATUS_LABEL } from '../../../superagent/client/labels.js'
import {
  agentOptions, stageOptions, type ActivityFilter, type HistoryFilter, type HistoryStatus,
} from './agentCenterView.js'

export type CanvasSort = 'recent' | 'title'
export type CanvasLayout = 'state' | 'stage' | 'dependency'

const ACTIVITY_STATUS_OPTIONS: { value: TicketStatus; label: string }[] = ([
  'CREATED', 'PLANNING', 'READY', 'ASSIGNED', 'IN_PROGRESS', 'BLOCKED', 'PAUSED', 'REVIEW', 'FAILED',
] as TicketStatus[]).map(value => ({ value, label: STATUS_LABEL[value] }))

const HISTORY_STATUS_OPTIONS: { value: HistoryStatus; label: string }[] = [
  { value: 'COMPLETED', label: '已完成' },
  { value: 'CANCELLED', label: '已取消' },
  { value: 'FAILED', label: '失败' },
]

/**
 * 项目画布工具栏：活动 / 历史两态页签与各自独立的筛选。
 *
 * 活动态提供搜索、状态、阶段、Agent、只看待人工处理与本地排序；历史态提供搜索、结果状态与类型。
 * 两套筛选互不复用，切回活动画布时保留用户原来的活动筛选。
 */
export function CanvasToolbar({ mode, onMode, activityCount, historyTotal, historyCounts, historyTypes, tasks, activityFilter, onActivityFilter, historyFilter, onHistoryFilter, sort, onSort, layout, onLayout, onRefresh, loading }: {
  mode: 'activity' | 'history'
  onMode: (mode: 'activity' | 'history') => void
  activityCount: number
  historyTotal: number
  historyCounts: Record<HistoryStatus, number>
  historyTypes: string[]
  tasks: TaskWorkflow[]
  activityFilter: ActivityFilter
  onActivityFilter: (patch: Partial<ActivityFilter>) => void
  historyFilter: HistoryFilter
  onHistoryFilter: (patch: Partial<HistoryFilter>) => void
  sort: CanvasSort
  onSort: (sort: CanvasSort) => void
  layout: CanvasLayout
  onLayout: (layout: CanvasLayout) => void
  onRefresh: () => void
  loading: boolean
}): React.ReactElement {
  const agents = agentOptions(tasks)
  const stages = stageOptions()
  return <div className="twb-ac-canvas-toolbar">
    <div className="twb-ac-tabs" role="tablist" aria-label="活动需求或历史记录">
      <button type="button" role="tab" aria-selected={mode === 'activity'} className={mode === 'activity' ? 'is-active' : undefined} onClick={() => onMode('activity')}>活动需求 <span className="twb-ac-tab-count">{activityCount}</span></button>
      <button type="button" role="tab" aria-selected={mode === 'history'} className={mode === 'history' ? 'is-active' : undefined} onClick={() => onMode('history')}>历史记录 <span className="twb-ac-tab-count">{historyTotal}</span></button>
      <span className="twb-ac-muted twb-ac-history-counts">完成 {historyCounts.COMPLETED} · 取消 {historyCounts.CANCELLED} · 失败 {historyCounts.FAILED}</span>
    </div>

    <div className="twb-ac-toolbar" aria-label={mode === 'activity' ? '活动需求筛选' : '历史记录筛选'}>
      <label className="twb-ac-search">
        <Search size={15} aria-hidden="true" />
        <input
          aria-label="搜索需求"
          data-ac-search
          placeholder="搜索标题、编号或目标"
          value={mode === 'activity' ? activityFilter.query : historyFilter.query}
          onChange={event => mode === 'activity' ? onActivityFilter({ query: event.target.value }) : onHistoryFilter({ query: event.target.value })}
        />
      </label>
      {mode === 'activity'
        ? <>
          <select aria-label="按状态筛选" value={activityFilter.status} onChange={event => onActivityFilter({ status: event.target.value as ActivityFilter['status'] })}>
            <option value="">全部状态</option>
            {ACTIVITY_STATUS_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
          <select aria-label="按阶段筛选" value={activityFilter.stage} onChange={event => onActivityFilter({ stage: event.target.value as ActivityFilter['stage'] })}>
            <option value="">全部阶段</option>
            {stages.map(option => <option key={option.stage} value={option.stage}>{STAGE_LABEL[option.stage]}</option>)}
          </select>
          <select aria-label="按 Agent 筛选" value={activityFilter.agentId} onChange={event => onActivityFilter({ agentId: event.target.value })}>
            <option value="">全部 Agent</option>
            {agents.map(option => <option key={option.agentId} value={option.agentId}>{option.name}</option>)}
          </select>
          <label className="twb-ac-check">
            <input type="checkbox" checked={activityFilter.onlyMine} onChange={event => onActivityFilter({ onlyMine: event.target.checked })} />
            <span>只看待人工处理</span>
          </label>
          <select aria-label="活动需求排序" value={sort} onChange={event => onSort(event.target.value as CanvasSort)}>
            <option value="recent">最近更新</option>
            <option value="title">标题</option>
          </select>
          <select aria-label="活动布局" value={layout} onChange={event => onLayout(event.target.value as CanvasLayout)}>
            <option value="state">按状态分组</option>
            <option value="stage">按阶段分组</option>
            <option value="dependency">依赖视图</option>
          </select>
        </>
        : <>
          <div className="twb-ac-status-toggles" role="group" aria-label="按历史结果筛选">
            {HISTORY_STATUS_OPTIONS.map(option => <button
              type="button"
              key={option.value}
              aria-pressed={historyFilter.statuses.includes(option.value)}
              className={historyFilter.statuses.includes(option.value) ? 'is-active' : undefined}
              onClick={() => {
                const next = historyFilter.statuses.includes(option.value)
                  ? historyFilter.statuses.filter(item => item !== option.value)
                  : [...historyFilter.statuses, option.value]
                onHistoryFilter({ statuses: next })
              }}
            >{option.label} {historyCounts[option.value]}</button>)}
          </div>
          <select aria-label="按类型筛选历史记录" value={historyFilter.type} onChange={event => onHistoryFilter({ type: event.target.value })}>
            <option value="">全部类型</option>
            {historyTypes.map(type => <option key={type} value={type}>{type}</option>)}
          </select>
          <span className="twb-ac-muted">历史筛选只在历史态生效</span>
        </>}
    </div>

    <div className="twb-ac-toolbar-end">
      <button type="button" disabled={loading} aria-busy={loading || undefined} onClick={onRefresh}><RefreshCw size={14} className={loading ? 'twb-spin' : ''} />{loading ? '正在刷新…' : '刷新'}</button>
    </div>
  </div>
}
