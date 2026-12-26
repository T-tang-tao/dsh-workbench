import { redactEvidenceText } from '../../../shared/evidence-redaction.js'
import React, { useEffect, useRef, useState } from 'react'
import type { BoardView, TaskWorkflow } from '../../../superagent/shared/api.js'
import { NODE_STATUS_LABEL, STATUS_LABEL } from '../../../superagent/client/labels.js'
import { type ProjectFleetSummary, timeLabel } from './agentCenterView.js'
import { runtimeTaskBucket, runtimeNodeTone, type RuntimeBucket, type FlowTone } from './runtime-canvas-model.js'
import { SceneFlowGraph, type SceneFlowNode, type SceneFlowEdge } from './SceneFlowGraph.js'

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
      return { summary, task, current, bucket: runtimeTaskBucket(summary, task, fresh) }
    })
    const isOpen = opened[id] ?? entries.some(item => item.bucket === 'running' || item.bucket === 'attention' || item.bucket === 'unknown')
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
    const needed = source.filter(item => item.fresh && item.entries.length > 0 && (item.isOpen || !!q || selectedProject === item) && !item.row.board?.tasks &&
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
  }, [source, selectedProject, loadBoard, q])
  const graphNodes: SceneFlowNode[] = []
  const graphEdges: SceneFlowEdge[] = []
  const incomingActions = new Map<string, () => void>()
  const add = (node: SceneFlowNode, parent?: string, action?: () => void) => {
    graphNodes.push(node)
    if (parent) graphEdges.push({ from: parent, to: node.id, relation: 'parent' })
    if (action) incomingActions.set(node.id, action)
  }
  const key = (...parts: string[]) => JSON.stringify(parts)
  const selectedKey = selection ? key(selection.project, selection.ticket, ...(selection.node ? [selection.node] : [])) : undefined
  const root = key('workspace')
  const bucketTone = (bucket: RuntimeBucket): FlowTone => bucket === 'ended' ? 'done' : bucket === 'ready' || bucket === 'queued' ? 'pending' : bucket
  add({ id: root, title: '工作区', detail: `${rows.length} 个项目 · ${counts.filter(item => item.bucket === 'running').length} 项正在运行 · ${counts.filter(item => item.bucket === 'attention').length} 项需要处理`, tone: 'reference' })
  for (const { row, fresh, entries, detail, isOpen } of filtered) {
    const id = row.project.id
    const projectKey = key('project', id)
    const running = entries.filter(item => item.bucket === 'running')
    const attention = entries.filter(item => item.bucket === 'attention')
    const onlyMatch = q && !row.project.name.toLocaleLowerCase().includes(q)
    const visible = onlyMatch ? entries.filter(({ summary }) => (summary.ticket.title + ' ' + summary.ticket.ticketId).toLocaleLowerCase().includes(q)) : entries
    const expandedProject = opened[id] ?? (isOpen || !!q)
    const current = running[0]?.current
    add({ id: projectKey, title: row.project.name || id, tone: !fresh ? 'unknown' : running.length ? 'running' : attention.length ? 'attention' : 'reference',
      status: fresh ? `${running.length} 项运行 · ${attention.length} 项需处理` : '状态待同步',
      detail: current ? `${current.agentName || current.roleLabel} · ${current.title}` : running[0]?.summary.activeAgent?.name,
      expanded: expandedProject }, root, () => setOpened(previous => ({ ...previous, [id]: !expandedProject })))
    if (!expandedProject) continue
    if (row.error || !row.board || !entries.length) {
      add({ id: key(id, 'message'), title: row.error || (row.board ? '这个项目暂无任务。' : '项目状态暂未返回。'), tone: fresh ? 'reference' : 'unknown' }, projectKey)
      continue
    }
    for (const [bucket, label] of groups) {
      const items = visible.filter(item => item.bucket === bucket)
      if (!items.length) continue
      const groupKey = key(id, 'group', bucket)
      const expanded = openedGroups[groupKey] ?? (bucket === 'running' || bucket === 'attention' || bucket === 'unknown' || !!q)
      add({ id: groupKey, title: label, status: items.length + ' 项', tone: bucketTone(bucket), expanded }, projectKey,
        () => setOpenedGroups(previous => ({ ...previous, [groupKey]: !expanded })))
      if (!expanded) continue
      for (const { summary, task, current: active } of items) {
        const ticket = summary.ticket
        const ticketKey = key(id, ticket.ticketId)
        const taskOpen = selection?.project === id && selection.ticket === ticket.ticketId
        const status = bucket === 'unknown' ? '状态待同步' : bucket === 'queued' && ticket.status === 'ASSIGNED' ? '已分派，等待执行' : STATUS_LABEL[ticket.status]
        add({ id: ticketKey, title: ticket.title, status: task?.flowLabel ? task.flowLabel + ' · ' + status : status,
          tone: bucketTone(bucket), detail: active?.title || task?.nextAction.label || (summary.lastEvent ? redactEvidenceText(summary.lastEvent.message) : undefined), expanded: taskOpen }, groupKey,
        () => setSelection(taskOpen ? undefined : { project: id, ticket: ticket.ticketId }))
        if (!taskOpen) continue
        if (!task) {
          add({ id: key(id, ticket.ticketId, 'loading'), title: detail?.error || (!fresh ? '状态待同步' : '正在读取流程节点…'),
            detail: detail?.error ? '点击重试' : undefined, tone: 'unknown' }, ticketKey, detail?.error ? () => {
              requests.current.delete(id)
              setDetails(previous => { const next = { ...previous }; delete next[id]; return next })
            } : undefined)
          continue
        }
        const nodes = shown(task)
        const ids = new Set(nodes.map(node => node.nodeId))
        const edges = task.edges.filter(edge => ['dispatch', 'import'].includes(edge.kind) && ids.has(edge.from) && ids.has(edge.to) && edge.from !== edge.to)
        for (const node of nodes) {
          const nodeKey = key(id, ticket.ticketId, node.nodeId)
          const tone = runtimeNodeTone(node, fresh && bucket === 'running')
          const caption = tone === 'running' ? '正在执行' : tone === 'unknown' ? '状态待同步' : tone === 'pending' && node.status === 'RUNNING' ? '等待执行确认' : NODE_STATUS_LABEL[node.status] || node.status
          add({ id: nodeKey, title: node.title, detail: node.agentName || node.roleLabel, status: caption, tone },
            edges.some(edge => edge.to === node.nodeId) ? undefined : ticketKey, () => setSelection({ project: id, ticket: ticket.ticketId, node: node.nodeId }))
        }
        if (!nodes.length) add({ id: key(id, ticket.ticketId, 'empty'), title: '暂无可核对的流程节点。', tone: 'reference' }, ticketKey)
        for (const edge of edges) graphEdges.push({ from: key(id, ticket.ticketId, edge.from), to: key(id, ticket.ticketId, edge.to) })
      }
    }
  }
  return <div className="twb-runtime-map">
    <div className="twb-runtime-map-toolbar">
      <label className="twb-search"><input data-ac-search aria-label="搜索项目或任务" placeholder="搜索项目或任务" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <span className="twb-muted">{stale ? '显示上次读到的状态' : '数据更新 ' + timeLabel(updatedAt)}</span>
    </div>
    <div className="twb-runtime-map-layout">
      <section aria-label="工作区运行路径">
        <SceneFlowGraph team compactStatus label="运行总览画布" nodes={graphNodes} edges={graphEdges} focused={selectedKey} onFocus={id => incomingActions.get(id)?.()} />
        {!filtered.length && <p className="twb-muted">{q ? '没有匹配的项目或任务。' : '暂无可访问的项目。'}</p>}
      </section>
      {selectedTask && selection && <aside className="twb-runtime-node-detail" aria-label="所选运行详情">
        <h3>{selectedNode?.title || selectedTask.ticket.title}</h3>
        <p>{selectedNode?.summary || selectedTask.currentStageLabel}</p>
        {selectedNode?.agentName && <p>负责 Agent · {selectedNode.agentName}</p>}
        <p>下一步 · {selectedTask.nextAction.label}</p>
        {!!selectedTask.pendingApprovals && <p>待审批 {selectedTask.pendingApprovals} 项</p>}
        {selectedTask.lastEvent && <p className="twb-muted">最近进展 · {redactEvidenceText(selectedTask.lastEvent.message)}</p>}
        <div className="twb-inline-actions">
          {selectedNode?.sessionId && <button type="button" onClick={() => onSession(selectedNode.sessionId!)}>查看关联会话</button>}
          <button type="button" onClick={() => onTicket(selection.project, selection.ticket, selection.node)}>打开任务详情</button>
        </div>
      </aside>}
    </div>
  </div>
}
