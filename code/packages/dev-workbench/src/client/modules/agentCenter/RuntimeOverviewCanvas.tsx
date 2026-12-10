import React, { useEffect, useRef, useState } from 'react'
import type { BoardView, TaskWorkflow } from '../../../superagent/shared/api.js'
import { NODE_STATUS_LABEL, STATUS_LABEL } from '../../../superagent/client/labels.js'
import { type ProjectFleetSummary, timeLabel } from './agentCenterView.js'
import { runtimeBucket, runtimeNodeTone, type RuntimeBucket } from './runtime-canvas-model.js'
import { SceneFlowGraph } from './SceneFlowGraph.js'

const groups: [RuntimeBucket, string][] = [['running','正在运行'],['attention','需要处理'],['unknown','状态待同步'],['queued','等待执行'],['ready','未启动'],['ended','已结束']]
const shown = (task: TaskWorkflow) => task.nodes.filter(node => node.kind !== 'orchestrator')
const activeNode = (task: TaskWorkflow) => shown(task).find(node => runtimeNodeTone(node, true) === 'running')

export function RuntimeOverviewCanvas({ rows, stale, updatedAt, loadBoard, onTicket, onSession }: {
  rows: readonly ProjectFleetSummary[]
  stale: boolean
  updatedAt?: string
  loadBoard?: (projectId: string) => Promise<BoardView>
  onTicket: (project: string, ticket: string, node?: string) => void
  onSession: (sessionId: string) => void
}) {
  const [query, setQuery] = useState('')
  const [opened, setOpened] = useState<Record<string, boolean>>({})
  const [openedGroups, setOpenedGroups] = useState<Record<string, boolean>>({})
  const [selection, setSelection] = useState<{ project: string; ticket: string; node?: string }>()
  const [details, setDetails] = useState<Record<string, { signature: string; tasks?: TaskWorkflow[]; error?: string }>>({})
  const requests = useRef(new Map<string, string>())
  const source = rows.map(row => {
    const fresh = !stale && !row.stale && !row.error
    const id = row.project.id
    const board = row.board
    const signature = JSON.stringify([board?.revision, board?.updatedAt, board?.tickets.map(item => [item.ticket.ticketId, item.activeAgent?.sessionId])])
    const detail = details[id]?.signature === signature ? details[id] : undefined
    const tasks = new Map((board?.tasks ?? detail?.tasks ?? []).map(task => [task.ticket.ticketId, task]))
    const entries = (board?.tickets ?? []).map(summary => {
      const task = tasks.get(summary.ticket.ticketId)
      const current = task && activeNode(task)
      return { summary, task, current, bucket: runtimeBucket(summary.ticket, fresh && Boolean(current || summary.activeAgent?.sessionId)) }
    })
    const isOpen = opened[id] ?? entries.some(item => item.bucket === 'running' || item.bucket === 'attention')
    return { row, fresh, entries, signature, detail, isOpen }
  })
  const q = query.trim().toLocaleLowerCase()
  const filtered = source.filter(({ row, entries }) => !q || row.project.name.toLocaleLowerCase().includes(q) ||
    entries.some(({ summary }) => (summary.ticket.title + ' ' + summary.ticket.ticketId).toLocaleLowerCase().includes(q)))
  const counts = source.flatMap(item => item.entries)
  const selectedProject = source.find(({ row }) => row.project.id === selection?.project)
  const selectedTask = selectedProject?.entries.find(({ summary }) => summary.ticket.ticketId === selection?.ticket)?.task
  const selectedNode = selectedTask?.nodes.find(node => node.nodeId === selection?.node)
  useEffect(() => {
    if (!loadBoard) return
    const needed = source.filter(item => item.fresh && item.entries.length > 0 && (item.isOpen || selectedProject === item) && !item.row.board?.tasks &&
      !item.detail && requests.current.get(item.row.project.id) !== item.signature)
    // Sequential per render, bounded by the projects the user actually expands.
    const item = needed[0]
    if (!item) return
    const id = item.row.project.id
    requests.current.set(id, item.signature)
    const finish = (value: { tasks?: TaskWorkflow[]; error?: string }) => {
      if (requests.current.get(id) !== item.signature) return
      setDetails(current => ({ ...current, [id]: { signature: item.signature, ...value } }))
    }
    void loadBoard(id).then(board => {
      if (board.project.id !== id || board.revision !== item.row.board?.revision || board.updatedAt !== item.row.board?.updatedAt) {
        finish({ error: '项目状态已更新，请刷新总览。' })
      } else if (board.tasks) finish({ tasks: board.tasks })
      else finish({ error: '项目未返回流程节点。' })
    }, () => finish({ error: '流程节点读取失败，请重试。' }))
  }, [source, selectedProject, loadBoard])
  return <div className="twb-runtime-map">
    <div className="twb-runtime-map-toolbar">
      <label className="twb-search"><input data-ac-search aria-label="搜索项目或任务" placeholder="搜索项目或任务" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <span className="twb-muted">{stale ? '显示上次读到的状态' : '数据更新 ' + timeLabel(updatedAt)}</span>
    </div>
    <div className="twb-runtime-map-layout">
      <section aria-label="工作区运行路径">
        <div className="twb-runtime-root">
          <strong>工作区</strong>
          <span>{rows.length} 个项目 · {counts.filter(item => item.bucket === 'running').length} 项正在运行 · {counts.filter(item => item.bucket === 'attention').length} 项需要处理</span>
        </div>
        <ul className="twb-runtime-projects">{filtered.map(({ row, fresh, entries, detail, isOpen }) => {
          const id = row.project.id
          const running = entries.filter(item => item.bucket === 'running')
          const attention = entries.filter(item => item.bucket === 'attention')
          return <li key={id} className={running.length ? 'is-running' : undefined}>
            <button type="button" className="twb-runtime-project" aria-expanded={isOpen} onClick={() => setOpened(current => ({ ...current, [id]: !isOpen }))}>
              <strong>{row.project.name || id}</strong><span>{!fresh ? '状态待同步' : running.length + ' 项运行 · ' + attention.length + ' 项需处理'}</span>
              {running[0]?.current ? <small>{running[0].current.agentName || running[0].current.roleLabel} · {running[0].current.title}</small>
                : running[0]?.summary.activeAgent ? <small>{running[0].summary.activeAgent.name} · 正在执行</small> : attention[0] ? <small>{attention[0].task?.nextAction.label || STATUS_LABEL[attention[0].summary.ticket.status]}</small> : null}
            </button>
            {isOpen && <div className="twb-runtime-groups">
              {(row.error || !row.board) && <p role="status">{row.error || '项目状态暂未返回。'}</p>}
              {row.board && entries.length === 0 && <p className="twb-muted">这个项目暂无任务。</p>}
              {groups.map(([bucket, label]) => {
                const items = entries.filter(item => item.bucket === bucket)
                if (!items.length) return null
                const k = JSON.stringify([id, bucket])
                const expanded = openedGroups[k] ?? (bucket === 'running' || bucket === 'attention' || !!q)
                return <section key={bucket}>
                  <button className="twb-runtime-group" type="button" aria-expanded={expanded} onClick={() => setOpenedGroups(current => ({ ...current, [k]: !expanded }))}>{label} · {items.length}</button>
                  {expanded && <ul className="twb-runtime-tasks">{items.map(({ summary, task, current }) => {
                    const ticket = summary.ticket
                    const taskOpen = selection?.project === id && selection.ticket === ticket.ticketId
                    const nodes = (task ? shown(task) : []).map(node => {
                      const tone = runtimeNodeTone(node, fresh && bucket === 'running')
                      return { id: node.nodeId, title: node.title, detail: node.agentName || node.roleLabel,
                        status: tone === 'running' ? '正在执行' : tone === 'unknown' ? '状态待同步' : tone === 'pending' && node.status === 'RUNNING' ? '等待执行确认' : NODE_STATUS_LABEL[node.status] || node.status,
                        tone }
                    })
                    return <li key={ticket.ticketId} className={'is-' + bucket}>
                      <button type="button" className="twb-runtime-task" aria-expanded={taskOpen} onClick={() => setSelection(taskOpen ? undefined : { project: id, ticket: ticket.ticketId })}>
                        <strong>{ticket.title}</strong><span>{task?.flowLabel ? task.flowLabel + ' · ' : ''}{bucket === 'unknown' ? '状态待同步' : bucket === 'queued' && ticket.status === 'ASSIGNED' ? '已分派，等待执行' : STATUS_LABEL[ticket.status]}</span>
                        <small>{bucket === 'running' && current ? current.title : task?.nextAction.label || summary.lastEvent?.message || STATUS_LABEL[ticket.status]}</small>
                      </button>
                      {taskOpen && (task ? <SceneFlowGraph nodes={nodes} edges={task.edges.filter(edge => edge.kind === 'dispatch' || edge.kind === 'import')}
                        focused={selection.node} onFocus={node => setSelection({ project: id, ticket: ticket.ticketId, node })} /> : <div role="status">
                          {detail?.error || (!fresh ? '状态待同步' : '正在读取流程节点…')}
                          {detail?.error && <button type="button" onClick={() => { requests.current.delete(id); setDetails(current => { const next = { ...current }; delete next[id]; return next }) }}>重试</button>}
                        </div>)}
                    </li>
                  })}</ul>}
                </section>
              })}
            </div>}
          </li>
        })}</ul>
        {!filtered.length && <p className="twb-muted">{q ? '没有匹配的项目或任务。' : '暂无可访问的项目。'}</p>}
      </section>
      {selectedTask && selection && <aside className="twb-runtime-node-detail" aria-label="所选运行详情">
        <h3>{selectedNode?.title || selectedTask.ticket.title}</h3>
        <p>{selectedNode?.summary || selectedTask.currentStageLabel}</p>
        {selectedNode?.agentName && <p>负责 Agent · {selectedNode.agentName}</p>}
        <p>下一步 · {selectedTask.nextAction.label}</p>
        {!!selectedTask.pendingApprovals && <p>待审批 {selectedTask.pendingApprovals} 项</p>}
        {selectedTask.lastEvent && <p className="twb-muted">最近进展 · {selectedTask.lastEvent.message}</p>}
        <div className="twb-inline-actions">
          {selectedNode?.sessionId && <button type="button" onClick={() => onSession(selectedNode.sessionId!)}>查看关联会话</button>}
          <button type="button" onClick={() => onTicket(selection.project, selection.ticket, selection.node)}>打开任务详情</button>
        </div>
      </aside>}
    </div>
  </div>
}
