import React, { useState } from 'react'
import type { BoardView, BoardTicketView } from '../../superagent/shared/api.js'
import { Status, formatTime } from '../ui.js'
import { projectAcceptanceMetrics } from './project-overview-metrics.js'

const buckets = [
  { key: 'accepted', label: '已验收' },
  { key: 'eligible', label: '纳入验收' },
  { key: 'pending', label: '待验收' },
  { key: 'blocked', label: '阻塞 / 失败' },
  { key: 'otherReview', label: '其他待评审' },
] as const
type Bucket = typeof buckets[number]['key']

/** Keyed by exact project at the call site; filter state cannot leak between projects. */
export function CurrentProjectOverview({ projectId, name, board, checkedAt, loading, readError, onOpen }: {
  projectId: string; name: string; board?: BoardView; checkedAt?: string; loading: boolean; readError: boolean
  onOpen: (ticketId: string) => void
}) {
  const [choice, setBucket] = useState<Bucket>()
  const metrics = !loading && !readError ? projectAcceptanceMetrics(board, projectId) : null
  const bucket = choice ?? (metrics?.blocked.length ? 'blocked' : metrics?.pending.length ? 'pending' : metrics?.otherReview.length ? 'otherReview' : 'eligible')
  const current = metrics?.[bucket]
  const next = metrics?.next
  const open = (row: BoardTicketView) => { if (row.ticket.projectId === projectId) onOpen(row.ticket.ticketId) }
  return <section className="twb-card twb-project-current" aria-label="当前项目总览">
    <div className="twb-section-head"><div><h2>当前项目：{name || projectId}</h2><details className="twb-muted"><summary>项目资料</summary>负责人：未设置　·　目标交付日：未设置</details></div>
      <span className="twb-muted">{metrics && board ? board.updatedAt ? '任务更新 ' + formatTime(board.updatedAt) : checkedAt ? '数据读取 ' + formatTime(checkedAt) : '任务更新时间未记录' : '任务数据未确认'}</span>
    </div>
    {!metrics ? <p role={readError ? 'alert' : 'status'} className="twb-muted">{readError ? '任务数据读取失败，暂不可用' : loading ? '正在读取项目任务…' : '暂无完整可核对的任务数据'}</p> : <>
      <div className="twb-project-next">
        <strong>下一项动作</strong>
        {next ? <><span>{next.ticket.title}：{next.nextAction?.label || next.ticket.nextAction?.label || next.ticket.blockedReason || '查看任务详情'}</span><button onClick={() => open(next)}>查看任务</button></> : <span className="twb-muted">当前没有待人工处理的任务</span>}
      </div>
      <details className="twb-muted"><summary>验收口径</summary><p>Agent 中心含验收标准的非取消任务单；仅完成且全部标准达标计入已验收，不含尚未建单的工作。待验收为交付阶段待评审（不含排队）；阻塞与失败合计。</p></details>
      <div className="twb-project-metrics">
        {buckets.map(item => <button key={item.key} type="button" aria-pressed={bucket === item.key} onClick={() => setBucket(item.key)}><span>{item.label}</span><strong>{metrics[item.key].length}</strong></button>)}
      </div>
      {metrics.eligible.length > 0 && <div className="twb-acceptance-track"><progress aria-label="项目验收进度" max={metrics.eligible.length} value={metrics.accepted.length} /><span>已验收 / 纳入验收：{metrics.accepted.length} / {metrics.eligible.length}</span></div>}
      <h3>{buckets.find(item => item.key === bucket)?.label}明细</h3>
      {!current?.length ? <p className="twb-muted">当前分类暂无任务，可切换上方分类查看。</p> : <ul className="twb-review-rows">
        {current.map(row => {
          const { ticket } = row
          const total = ticket.acceptance.length
          const met = ticket.acceptance.filter(ac => ac.status === 'met').length
          return <li key={ticket.ticketId}>
            <button type="button" aria-label={'查看任务：'+(ticket.title || ticket.ticketId)} onClick={() => open(row)}>
              <span className="twb-review-title"><strong>{ticket.title || ticket.ticketId}</strong>
                <small>{ticket.ticketId} · {total ? `验收标准 ${met} / ${total} 项达标` : '未设置标准'}</small>
              </span>
              <Status value={ticket.status} namespace="ticket" />
              <span aria-hidden="true">›</span>
            </button>
          </li>
        })}
      </ul>}
    </>}
  </section>
}
