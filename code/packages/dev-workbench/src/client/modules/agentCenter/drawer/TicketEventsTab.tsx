import React, { useMemo, useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import type { TaskWorkflow, TicketDetailView } from '../../../../superagent/shared/api.js'
import { STAGE_LABEL, time } from '../../../../superagent/client/labels.js'
import { eventFeed } from '../agentCenterView.js'
import { Badge } from '../../../ui.js'
import { Block, EVENT_KIND_LABEL, label } from '../AgentCenterCommon.js'

const PAGE_SIZE = 50
const KINDS = ['all', 'message', 'report', 'delegation', 'approval'] as const
type KindFilter = typeof KINDS[number]

/**
 * 详情 Drawer · 事件：eventFeed 归一化后的事件流，时间倒序，类型筛选、展开全文、每页 50 条。
 * 结构化归属（Assignment / Session / Agent / 阶段）单独展示，不靠在正文里猜。
 */
export function TicketEventsTab({ task, detail }: { task: TaskWorkflow; detail: TicketDetailView }): React.ReactElement {
  const events = eventFeed(task, detail)
  const [kind, setKind] = useState<KindFilter>('all')
  const [page, setPage] = useState(0)
  const [expanded, setExpanded] = useState<string[]>([])
  const filtered = useMemo(() => kind === 'all' ? events : events.filter(event => event.kind === kind), [events, kind])
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const current = Math.min(page, pages - 1)
  const rows = filtered.slice(current * PAGE_SIZE, current * PAGE_SIZE + PAGE_SIZE)

  const toggle = (id: string): void => setExpanded(list => list.includes(id) ? list.filter(item => item !== id) : [...list, id])

  return <div className="twb-ac-tab-events">
    <Block title={`事件流（${filtered.length}）`} actions={<select aria-label="按事件类型筛选" value={kind} onChange={event => { setKind(event.target.value as KindFilter); setPage(0) }}>
      {KINDS.map(value => <option key={value} value={value}>{value === 'all' ? '全部类型' : label(EVENT_KIND_LABEL, value)}</option>)}
    </select>}>
      {rows.length === 0
        ? <p className="twb-ac-muted">{events.length === 0 ? '这条需求还没有事件。' : '当前类型没有事件；切回全部类型可看其它记录。'}</p>
        : <ol className="twb-ac-event-list">{rows.map(event => <li key={event.id}>
          <div className="twb-ac-event-head">
            <span className="twb-ac-muted">{time(event.at)}</span>
            <Badge tone="gray">{label(EVENT_KIND_LABEL, event.kind)}</Badge>
            <code>{event.typeLabel}</code>
            {event.actor && <span className="twb-ac-muted">执行者 {event.actor}</span>}
          </div>
          <p className="twb-ac-event-text">{expanded.includes(event.id) ? event.full : event.text}</p>
          <div className="twb-ac-event-foot">
            {event.full !== event.text && <button type="button" className="twb-ac-link" onClick={() => toggle(event.id)}>{expanded.includes(event.id) ? <><ChevronUp size={12} />收起</> : <><ChevronDown size={12} />展开全文</>}</button>}
            {event.sessionId && <span className="twb-ac-muted">会话 <code>{event.sessionId}</code></span>}
            {event.refs?.assignmentIds?.length ? <span className="twb-ac-muted">Assignment <code>{event.refs.assignmentIds.join(', ')}</code></span> : null}
            {event.refs?.agentIds?.length ? <span className="twb-ac-muted">Agent <code>{event.refs.agentIds.join(', ')}</code></span> : null}
            {event.refs?.stage ? <span className="twb-ac-muted">阶段 {STAGE_LABEL[event.refs.stage]}</span> : null}
          </div>
        </li>)}</ol>}
      {pages > 1 && <div className="twb-ac-pagination">
        <span>第 {current + 1} / {pages} 页，共 {filtered.length} 条</span>
        <div className="twb-ac-inline">
          <button type="button" disabled={current === 0} onClick={() => setPage(Math.max(0, current - 1))}>上一页</button>
          <button type="button" disabled={current >= pages - 1} onClick={() => setPage(Math.min(pages - 1, current + 1))}>下一页</button>
        </div>
      </div>}
    </Block>
  </div>
}
