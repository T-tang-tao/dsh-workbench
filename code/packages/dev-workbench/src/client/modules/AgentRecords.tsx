import React, { useEffect } from 'react'
import { History, RefreshCw, Square } from 'lucide-react'
import type { AgentServices } from '../agent.js'
import { Status, type ModuleProps } from '../ui.js'

const ACTIVE = new Set(['queued', 'starting', 'running', 'cancelling'])
type SessionTarget = Parameters<AgentServices['uiWorkspace']['openSession']>[0]

export function AgentRecords({ store, state, navigate, services }: ModuleProps) {
  useEffect(() => { void store.loadTasks() }, [store])
  const tasks = state.tasks || []
  const running = tasks.filter(task => ACTIVE.has(task.status)).length
  /** 归档会话的记录由宿主过滤，这里只负责打开记录自带的会话；打不开也不改变记录本身。 */
  const open = (sessionId: string): void => {
    try { services?.uiWorkspace.openSession(sessionId as SessionTarget) }
    catch { store.fail('无法打开该会话，它可能已被归档或删除。') }
  }
  return <div className="twb-module">
    <section className="twb-card"><div className="twb-section-head"><div><h2><History size={18} />Agent 任务 ({tasks.length})</h2><p className="twb-muted">集中查看从工作台交给 Agent 的任务；取消或中断不代表通过，结果以实际执行和产物为准。</p></div><div className="twb-flags"><button disabled={state.loading.includes('tasks')} onClick={() => { void store.loadTasks(true) }}><RefreshCw size={14} className={state.loading.includes('tasks') ? 'twb-spin' : ''} />刷新</button></div></div>
      {!tasks.length ? <p className="twb-muted">{state.loading.includes('tasks') ? '正在加载任务…' : '当前项目还没有 Agent 任务。'}</p> : <div className="twb-table-scroll"><table><thead><tr><th>任务</th><th>项目</th><th>环境</th><th>套件</th><th>状态</th><th>创建时间</th><th>操作</th></tr></thead><tbody>{tasks.map(task => <tr key={task.taskId}>
        <td><strong>{task.suite || 'Agent 任务'}</strong><details className="twb-identity"><summary>任务信息</summary><code>{task.taskId}</code><code>{task.runId}</code></details></td>
        <td>{state.workspace?.projects.find(project => project.id === task.projectId)?.name || '未关联项目'}</td><td>{task.env || '——'}</td><td>{task.suite || '——'}</td>
        <td><Status value={task.status} />{task.effectivePass && <span className="twb-muted"> · 有效通过</span>}</td>
        <td><span className="twb-source">{task.createdAt}</span>{task.message && <small className="twb-muted">{task.message}</small>}</td>
        <td><div className="twb-inline-actions">{task.sessionId && <button onClick={() => open(task.sessionId!)}>打开会话</button>}<button disabled={!state.workspace?.projects.some(item => item.id === task.projectId)} onClick={() => { void store.selectProject(task.projectId).then(() => navigate('execution')) }}>查看运行</button>{ACTIVE.has(task.status) && <button className="twb-danger" disabled={state.loading.includes('stop')} onClick={() => { void store.stop(task.taskId) }}><Square size={13} />停止</button>}</div></td>
      </tr>)}</tbody></table></div>}
      {running > 0 && <p className="twb-muted">有 {running} 个任务正在处理。</p>}
      <p className="twb-muted">查看单次运行的日志与产物，请前往「测试执行 → 历史运行」；会话归档后它的记录不再显示，恢复归档即恢复。</p>
    </section>
  </div>
}
