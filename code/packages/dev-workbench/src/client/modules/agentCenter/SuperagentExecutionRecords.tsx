import React, { useEffect, useRef, useState } from 'react'
import { History, RefreshCw } from 'lucide-react'
import type { AgentCenterService } from '../../../superagent/client/agentCenter.js'
import type { RunCenterRunView, RunCenterView, TicketDetailView } from '../../../superagent/shared/api.js'
import { STAGE_LABEL, STATUS_LABEL } from '../../../superagent/client/labels.js'
import { SESSION_STATUS_LABEL } from './AgentCenterCommon.js'
import { errorText } from '../../api.js'
import { formatTime } from '../../ui.js'

export function recordedTickets(view: RunCenterView, projectId: string) {
  if (view.project.id !== projectId || view.runs.some(run => run.projectId !== projectId)) throw new Error('执行记录项目不匹配')
  const groups = new Map<string, RunCenterRunView[]>()
  for (const run of view.runs) {
    if (!run.assignmentId) continue // tickets never dispatched are not execution records
    const rows = groups.get(run.ticketId) ?? []
    if (!rows.some(row => row.assignmentId === run.assignmentId)) rows.push(run)
    groups.set(run.ticketId, rows)
  }
  return [...groups.entries()].map(([ticketId, runs]) => ({ ticketId, runs }))
}

export function recordedSessions(detail: TicketDetailView, projectId: string, ticketId: string) {
  if (detail.ticket.projectId !== projectId || detail.ticket.ticketId !== ticketId) throw new Error('执行会话任务不匹配')
  const assignments = new Map(detail.assignments.filter(row => row.ticketId === ticketId).map(row => [row.assignmentId, row]))
  const matches = detail.sessions.filter(row => row.ticketId === ticketId && assignments.has(row.assignmentId))
  if (matches.length !== detail.sessions.length) throw new Error('执行会话存在越界或缺失分派')
  return [...new Map(matches.map(row => [row.sessionId, row])).values()].sort((a,b)=>b.startedAt.localeCompare(a.startedAt)).map(session => ({ session, assignment: assignments.get(session.assignmentId)! }))
}

export function SuperagentExecutionRecords({ service, projectId, projectName, search = '' }: { search?: string; service: AgentCenterService; projectId: string; projectName: string }) {
  const [snapshot, setSnapshot] = useState<{ scope: string; groups?: ReturnType<typeof recordedTickets>; error?: string }>()
  const [detail, setDetail] = useState<{ scope: string; ticketId: string; rows?: ReturnType<typeof recordedSessions>; error?: string }>()
  const listGeneration = useRef(0), detailGeneration = useRef(0)
  const load = () => {
    const token = ++listGeneration.current
    ++detailGeneration.current; setDetail(undefined); setSnapshot({ scope: projectId })
    if (!projectId) return
    void Promise.resolve().then(() => service.runCenter(projectId)).then(view => recordedTickets(view, projectId)).then(groups => {
      if (token === listGeneration.current) setSnapshot({ scope: projectId, groups })
    }).catch(cause => { if (token === listGeneration.current) setSnapshot({ scope: projectId, error: errorText(cause) }) })
  }
  useEffect(() => { load(); return () => { ++listGeneration.current; ++detailGeneration.current } }, [service, projectId])
  const open = (ticketId: string) => {
    const token = ++detailGeneration.current
    setDetail({ scope: projectId, ticketId })
    void Promise.resolve().then(() => service.ticket(ticketId)).then(value => recordedSessions(value, projectId, ticketId)).then(rows => {
      if (token === detailGeneration.current) setDetail({ scope: projectId, ticketId, rows })
    }).catch(cause => { if (token === detailGeneration.current) setDetail({ scope: projectId, ticketId, error: errorText(cause) }) })
  }
  const source = snapshot?.scope === projectId ? snapshot : undefined
  const current = source && { ...source, groups: source.groups?.filter(group =>
    [projectName, projectId, group.ticketId, ...group.runs.flatMap(run => [run.title, run.runId, run.sessionId, run.ticketStatus])].join(' ').toLocaleLowerCase().includes(search)) }
  const active = detail?.scope === projectId && current?.groups?.some(row => row.ticketId === detail.ticketId) ? detail : undefined
  return <section className="twb-card" aria-label="SuperAgent 执行记录">
    <div className="twb-section-head"><div><h2><History size={18} />SuperAgent 执行记录</h2><p className="twb-muted">{projectName || projectId || '当前未选择项目'} · 真实派工与会话历史</p></div><button disabled={!projectId || (!!current && !current.groups && !current.error)} onClick={load}><RefreshCw size={14} />刷新</button></div>
    {!projectId ? <p className="twb-muted">请选择项目查看执行记录。</p> : current?.error ? <div role="alert" className="twb-alert"><strong>SuperAgent 执行记录读取失败</strong><p>{current.error}</p><button onClick={load}>重试</button></div> : !current?.groups ? <p role="status">正在读取 SuperAgent 执行记录…</p> : !current.groups.length ? <p className="twb-muted">当前项目尚无 SuperAgent 派工记录。</p> : <>
      <p>{current.groups.length} 项已派工任务 · {current.groups.reduce((count, row) => count + row.runs.length, 0)} 条分派记录</p>
      <div className="twb-table-scroll"><table><thead><tr><th>任务</th><th>当前状态</th><th>分派记录</th><th>操作</th></tr></thead><tbody>{current.groups.map(group => <tr key={group.ticketId}><td><strong>{group.runs[0].title}</strong><details className="twb-identity"><summary>任务 ID</summary><code>{group.ticketId}</code></details></td><td>{STATUS_LABEL[group.runs[0].ticketStatus] ?? group.runs[0].ticketStatus}</td><td>{group.runs.length} 条</td><td><button onClick={() => open(group.ticketId)}>查看全部会话</button></td></tr>)}</tbody></table></div>
    </>}
    {active && <div><h3>执行会话 · {active.ticketId}</h3>{active.error ? <div role="alert" className="twb-alert"><p>{active.error}</p><button onClick={() => open(active.ticketId)}>重试</button></div> : !active.rows ? <p role="status">正在读取执行会话…</p> : !active.rows.length ? <p className="twb-muted">暂无已记录会话。</p> : <div className="twb-table-scroll"><table><thead><tr><th>阶段 / Agent</th><th>状态</th><th>工具结果证据</th><th>时间</th><th>会话</th></tr></thead><tbody>{active.rows.map(({session,assignment}) => <tr key={session.sessionId}><td>{STAGE_LABEL[assignment.stage] ?? assignment.stage}<br/><span className="twb-muted">{session.agentId} · {session.preset}</span></td><td>{SESSION_STATUS_LABEL[session.status] ?? session.status}</td><td>{session.toolEvidence ? `${session.toolEvidence.length} 条 · ${session.toolEvidence.filter(item=>item.outcome==='error').length} 条错误` : '未记录'}</td><td>{formatTime(session.startedAt)}{session.endedAt && <><br/>{formatTime(session.endedAt)}</>}</td><td><details className="twb-identity"><summary>会话 ID</summary><code>{session.sessionId}</code></details></td></tr>)}</tbody></table></div>}</div>}
  </section>
}
