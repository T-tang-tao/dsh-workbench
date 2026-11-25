import React from 'react'
import { ArrowLeft, History } from 'lucide-react'
import { time } from '../../../superagent/client/labels.js'
import {
  EMPTY_HISTORY_FILTER, type HistoryFilter, type HistoryRow, type HistoryStatus,
} from './agentCenterView.js'
import { EmptyBlock, StatusTag } from './AgentCenterCommon.js'

const RESULT_LABEL: Record<HistoryStatus, string> = { COMPLETED: '已完成', CANCELLED: '已取消', FAILED: '失败' }

/**
 * 历史记录独立列表：不渲染 Pod、不画 Agent 图。
 * 点击一行打开只读详情；返回活动画布只切态，不清项目快照与活动筛选。
 */
export function TicketHistory({ rows, filter, counts, onFilter, onSelect, onBack, selectedTicketId }: {
  rows: HistoryRow[]
  filter: HistoryFilter
  counts: Record<HistoryStatus, number>
  onFilter: (filter: HistoryFilter) => void
  onSelect: (row: HistoryRow) => void
  onBack: () => void
  selectedTicketId?: string
}): React.ReactElement {
  const total = counts.COMPLETED + counts.CANCELLED + counts.FAILED
  const filtering = Boolean(filter.query.trim() || filter.statuses.length || filter.type)
  return <section className="twb-ac-history" aria-label="历史记录">
    <div className="twb-ac-history-head">
      <div>
        <h3><History size={16} aria-hidden="true" />历史记录 {rows.length}</h3>
        <p className="twb-ac-muted">共 {total} 条：完成 {counts.COMPLETED} · 取消 {counts.CANCELLED} · 失败 {counts.FAILED}；失败在解决前仍留在活动画布的「待处理与异常」。</p>
      </div>
      <button type="button" onClick={onBack}><ArrowLeft size={14} />返回活动画布</button>
    </div>
    {!rows.length
      ? filtering
        ? <EmptyBlock
          title="没有匹配的历史记录"
          detail="换一个关键词或清除结果状态筛选后重试。"
          action={<button type="button" onClick={() => onFilter(EMPTY_HISTORY_FILTER)}>清空历史筛选</button>}
        />
        : <EmptyBlock title="还没有历史记录" detail="需求完成、取消或失败后会进入这里，执行记录仍可追溯。" />
      : <div className="twb-ac-history-list">
        {rows.map(row => <button
          type="button"
          key={row.ticketId}
          className={`twb-ac-history-row${selectedTicketId === row.ticketId ? ' is-selected' : ''}`}
          aria-pressed={selectedTicketId === row.ticketId}
          aria-label={`查看历史需求：${row.title || row.ticketId}`}
          onClick={() => onSelect(row)}
        >
          <span className="twb-ac-history-title">
            <strong>{row.title || '未命名需求'}</strong>
            <small><code>{row.ticketId}</code> · {row.typeLabel}</small>
          </span>
          <StatusTag status={row.status} text={row.resultLabel || RESULT_LABEL[row.status]} />
          <span className="twb-ac-history-stage">最后阶段：{row.stageLabel}</span>
          <span className="twb-ac-history-time">{row.time ? time(row.time) : time(row.updatedAt)}</span>
          {row.blockedReason && <span className="twb-ac-history-reason" title={row.blockedReason}>原因：{row.blockedReason}</span>}
          <span className="twb-ac-history-detail">查看详情</span>
        </button>)}
      </div>}
  </section>
}
