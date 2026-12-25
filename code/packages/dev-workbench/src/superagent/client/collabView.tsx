/** REQ-003/005 看板投影组件：只读，不新增请求。 */
import React, { useEffect, useRef, useState } from 'react'
import type { TaskWorkflow, TicketDetailView } from '../shared/api.ts'
import { PLAN_ROLE_LABEL, REVIEW_RESULT_LABEL, duration, STAGE_LABEL } from './labels.ts'
import { acceptanceCount, coverageText, deliveryCardsOf, narrativeOf, throttleStatusText } from './collab.ts'

export function NarrativeBar({ task, onOpenPlan, onOpenSession, onOpenDelivery, now: nowProp, throttleState }: {
  task: TaskWorkflow
  onOpenPlan: () => void
  onOpenSession: () => void
  onOpenDelivery: () => void
  /** 测试可注入时钟与节流状态；生产路径只用本地 1 秒 tick 与组件内 ref。 */
  now?: number
  throttleState?: { text: string; changedAt: number }
}) {
  const [clockNow, setClockNow] = useState(() => Date.now())
  const terminal = ['COMPLETED', 'FAILED', 'CANCELLED'].includes(task.ticket.status)
  useEffect(() => {
    if (terminal) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') setClockNow(Date.now())
    }, 1000)
    return () => window.clearInterval(timer)
  }, [terminal])
  const now = nowProp ?? clockNow
  const view = narrativeOf(task, now)
  const doing = view.doing.actor ?? '主控'
  const last = view.doing.lastEvent ? ` · ${view.doing.lastEvent}` : ''
  const text = `${doing}${last}`
  const elapsed = duration(view.doing.elapsedMs)
  const terminalText = view.terminal === 'COMPLETED' ? '任务已完成' : view.terminal === 'FAILED' ? '任务已失败' : '任务已取消'
  const phrase = useRef({ text: '', changedAt: now - 1000 })
  const source = throttleState ?? phrase.current
  const throttled = throttleStatusText(source.text, text, now, source.changedAt)
  if (!throttleState) phrase.current = throttled
  const count = acceptanceCount(task.ticket.acceptance)
  return (
    <section className="sa-narrative" aria-label="任务三时态叙事">
      <button className="sa-narrative-row" onClick={onOpenPlan}>
        <span className="sa-narrative-label">将做</span>
        {view.upcoming.length
          ? <span>{view.upcoming.map(step => `${step.title}（${PLAN_ROLE_LABEL[step.role ?? 'execute']} · ${step.agentId}）`).join(' → ')}</span>
          : <span className="sa-muted">{view.terminal ? (view.terminal === 'COMPLETED' ? '没有待办步骤' : '任务已结束，计划保留于记录') : '主控尚未排出计划'}</span>}
      </button>
      <button className="sa-narrative-row" onClick={onOpenSession}>
        <span className="sa-narrative-label">在做</span>
        {view.terminal ? <span className="sa-muted">{terminalText} · 执行记录已保留</span> : <span>{throttled.text} · {elapsed}</span>}
      </button>
      <button className="sa-narrative-row" onClick={onOpenDelivery}>
        <span className="sa-narrative-label">已做</span>
        {view.done
          ? <span>{STAGE_LABEL[view.done.stage as keyof typeof STAGE_LABEL] ?? view.done.stage} · 验收覆盖 {view.done.coverage}（任务级） · {view.done.decision ? String(view.done.decision) : '暂无决策'}</span>
          : <span className="sa-muted">尚无已完成阶段</span>}
      </button>
      <span className="sa-narrative-count">任务级验收 {count.met}/{count.total}</span>
    </section>
  )
}

export function DeliveryCards({ task, detail, defaultOpenAll }: { task: TaskWorkflow; detail?: TicketDetailView; defaultOpenAll?: boolean }) {
  const [open, setOpen] = useState<Record<string, boolean>>(() => defaultOpenAll
    ? Object.fromEntries(deliveryCardsOf(task, detail).map(card => [card.stage, true]))
    : {})
  const cards = deliveryCardsOf(task, detail)
  if (!cards.length) return null
  return (
    <section className="sa-delivery-cards" aria-label="阶段交付卡">
      <header className="sa-section-head"><h3>阶段交付</h3><span>{cards.length} 张卡</span></header>
      {cards.map(card => {
        const expanded = open[card.stage] ?? false
        return (
          <article key={card.stage} className={`sa-delivery-card ${expanded ? 'expanded' : ''}`}>
            <button className="sa-delivery-head" onClick={() => setOpen(current => ({ ...current, [card.stage]: !expanded }))} aria-expanded={expanded}>
              <strong>{STAGE_LABEL[card.stage as keyof typeof STAGE_LABEL] ?? card.stage}</strong>
              <span>覆盖 {coverageText(card.coverage)}（任务级） · 达标 {card.coverage.met} / 未达标 {card.coverage.unmet} / 待定 {card.coverage.pending}</span>
              <span>{card.review ? REVIEW_RESULT_LABEL[card.review.result] ?? card.review.result : '无审核结论'}</span>
            </button>
            {expanded && (
              <div className="sa-delivery-body">
                <p>执行：{card.executor ?? '未记录'} · 审核：{card.reviewer ?? '未记录'} · 最近分派耗时：{card.duration ?? '—'} ms · 第 {card.attempt ?? '—'} 轮 · 消息 {card.messages ?? 0} · 工具调用 {card.toolCalls ?? 0}</p>
                {card.artifacts.length ? <ul data-testid="artifacts">{card.artifacts.map(item => <li key={`${item.kind}:${item.id}`}>{item.title}</li>)}</ul> : <p className="sa-muted">本阶段无产出条目</p>}
                {card.acceptance.length ? <ul data-testid="acceptance">{card.acceptance.map(item => <li key={item.acId}>{item.acId} · {item.text} · {item.status}</li>)}</ul> : <p className="sa-muted">未填写验收标准</p>}
                {card.review ? <p>{card.review.summary}</p> : <p className="sa-muted">无审核结论</p>}
                {card.integrationCoverage && <p>汇总审核覆盖 {card.integrationCoverage}</p>}
                {card.coverage.total === 0 && <p className="sa-muted">未填写验收标准</p>}
              </div>
            )}
          </article>
        )
      })}
    </section>
  )
}
