import React, { useEffect, useMemo, useSyncExternalStore } from 'react'
import { Bot, ExternalLink, History, RefreshCw, Square } from 'lucide-react'
import type { SessionListState, SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
import type { AgentServices } from '../agent.js'
import { Status, type ModuleProps } from '../ui.js'

const ACTIVE = new Set(['queued', 'starting', 'running', 'cancelling'])

/** 宿主会话行只有 cwd/updatedAt 等字段，没有 Agent Preset 与工作台来源；这里按工作区过滤后如实标注局限。 */
function useSessions(services?: AgentServices): readonly SessionSummary[] {
  const list = services?.sessions?.list
  const read = useMemo(() => ({
    getSnapshot: (): SessionListState | undefined => (list ? list.getSnapshot() : undefined),
    subscribe: (listener: () => void) => (list ? list.subscribe(listener) : () => {}),
  }), [list])
  const snapshot = useSyncExternalStore(read.subscribe, read.getSnapshot, read.getSnapshot)
  if (!snapshot) return []
  return snapshot.ids.map(id => snapshot.byId[id]).filter(Boolean)
}

export function AgentRecords({ store, state, navigate, services }: ModuleProps) {
  useEffect(() => { void store.loadTasks() }, [store])
  const sessions = useSessions(services)
  const workspaceRoot = state.workspace?.workspaceRoot || ''
  const recent = [...sessions]
    .filter(item => !workspaceRoot || !item.cwd || item.cwd === workspaceRoot)
    .sort((left, right) => right.updatedAt - left.updatedAt)
    .slice(0, 20)
  const tasks = state.tasks || []
  const running = tasks.filter(task => ACTIVE.has(task.status)).length
  const open = (sessionId: SessionSummary['id']): void => {
    try { services?.uiWorkspace.openSession(sessionId) }
    catch { store.fail('对话可能已结束，无法打开。') }
  }
  return <div className="twb-module">
    <section className="twb-card"><div className="twb-section-head"><div><h2><History size={18} />Agent 任务 ({tasks.length})</h2><p className="twb-muted">集中查看从工作台交给 Agent 的任务；取消或中断不代表通过，结果以实际执行和产物为准。</p></div><div className="twb-flags"><button disabled={state.loading.includes('tasks')} onClick={() => { void store.loadTasks(true) }}><RefreshCw size={14} className={state.loading.includes('tasks') ? 'twb-spin' : ''} />刷新</button></div></div>
      {!tasks.length ? <p className="twb-muted">{state.loading.includes('tasks') ? '正在加载任务…' : '当前项目还没有 Agent 任务。'}</p> : <div className="twb-table-scroll"><table><thead><tr><th>任务</th><th>项目</th><th>环境</th><th>套件</th><th>状态</th><th>创建时间</th><th>操作</th></tr></thead><tbody>{tasks.map(task => <tr key={task.taskId}>
        <td><strong>{task.suite || 'Agent 任务'}</strong><details className="twb-identity"><summary>任务信息</summary><code>{task.taskId}</code><code>{task.runId}</code></details></td>
        <td>{state.workspace?.projects.find(project => project.id === task.projectId)?.name || '未关联项目'}</td><td>{task.env || '——'}</td><td>{task.suite || '——'}</td>
        <td><Status value={task.status} />{task.effectivePass && <span className="twb-muted"> · 有效通过</span>}</td>
        <td><span className="twb-source">{task.createdAt}</span>{task.message && <small className="twb-muted">{task.message}</small>}</td>
        <td><div className="twb-inline-actions"><button disabled={!state.workspace?.projects.some(item => item.id === task.projectId)} onClick={() => { void store.selectProject(task.projectId).then(() => navigate('execution')) }}>查看运行</button>{ACTIVE.has(task.status) && <button className="twb-danger" disabled={state.loading.includes('stop')} onClick={() => { void store.stop(task.taskId) }}><Square size={13} />停止</button>}</div></td>
      </tr>)}</tbody></table></div>}
      {running > 0 && <p className="twb-muted">有 {running} 个任务正在处理。</p>}
      <p className="twb-muted">查看单次运行的日志与产物，请前往「测试执行 → 历史运行」。</p>
    </section>
    <section className="twb-card"><div className="twb-section-head"><div><h2><Bot size={18} />最近对话 ({recent.length})</h2><p className="twb-muted">当前项目中最近更新的对话。</p></div></div>
      {!recent.length ? <p className="twb-muted">当前项目还没有最近对话。</p> : <ul className="twb-plain-list">{recent.map(item => <li key={item.id}>
        <button className="twb-link" onClick={() => open(item.id)}>{item.displayTitle || item.title || '未命名对话'}</button>
        <span>{item.running ? '运行中' : item.blank ? '空白对话' : '空闲'}{item.origin === 'subagent' ? ' · 辅助对话' : ''}</span>
        <small className="twb-muted">{new Date(item.updatedAt).toLocaleString()}</small>
      </li>)}</ul>}
      <p className="twb-muted"><ExternalLink size={13} /> 对话详情、消息与产物在对话中查看。</p>
    </section>
  </div>
}
