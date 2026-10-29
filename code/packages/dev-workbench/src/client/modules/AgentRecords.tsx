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
    catch { store.fail('无法打开该会话，可能已被宿主回收。') }
  }
  return <div className="twb-module">
    <section className="twb-card"><div className="twb-section-head"><div><h2><History size={18} />工作台任务账 ({tasks.length})</h2><p className="twb-muted">工作台提交的受管任务，创建时间倒序，只含当前工作区；取消与中断不能视为通过，结论以归档证据为准。</p></div><div className="twb-flags"><button disabled={state.loading.includes('tasks')} onClick={() => { void store.loadTasks(true) }}><RefreshCw size={14} className={state.loading.includes('tasks') ? 'twb-spin' : ''} />刷新任务账</button></div></div>
      {!tasks.length ? <p className="twb-muted">{state.loading.includes('tasks') ? '正在读取任务账…' : '当前工作区还没有工作台提交的受管任务。'}</p> : <div className="twb-table-scroll"><table><thead><tr><th>任务</th><th>项目</th><th>环境</th><th>套件</th><th>状态</th><th>创建时间</th><th>操作</th></tr></thead><tbody>{tasks.map(task => <tr key={task.taskId}>
        <td><code>{task.taskId.slice(0, 8)}</code><small className="twb-muted">{task.runId}</small></td>
        <td>{task.projectId}</td><td>{task.env || '——'}</td><td>{task.suite || '——'}</td>
        <td><Status value={task.status} />{task.effectivePass && <span className="twb-muted"> · 有效通过</span>}</td>
        <td><span className="twb-source">{task.createdAt}</span>{task.message && <small className="twb-muted">{task.message}</small>}</td>
        <td><div className="twb-inline-actions"><button disabled={!state.workspace?.projects.some(item => item.id === task.projectId)} onClick={() => { void store.selectProject(task.projectId).then(() => navigate('execution')) }}>查看运行</button>{ACTIVE.has(task.status) && <button className="twb-danger" disabled={state.loading.includes('stop')} onClick={() => { void store.stop(task.taskId) }}><Square size={13} />停止</button>}</div></td>
      </tr>)}</tbody></table></div>}
      {running > 0 && <p className="twb-muted">有 {running} 个任务在运行：工作台同一时刻只执行一个受管任务，其余请求会排队或被拒绝。</p>}
      <p className="twb-muted">任务账与历史运行共用同一份证据目录；需要单次运行的日志与产物时，从「测试执行 → 历史运行」进入。</p>
    </section>
    <section className="twb-card"><div className="twb-section-head"><div><h2><Bot size={18} />宿主最近会话 ({recent.length})</h2><p className="twb-muted">按当前资产工作区过滤的宿主会话，最近更新优先；宿主会话列表不含 Agent Preset 与工作台来源标记。</p></div></div>
      {!recent.length ? <p className="twb-muted">当前工作区还没有可见的宿主会话。</p> : <ul className="twb-plain-list">{recent.map(item => <li key={item.id}>
        <button className="twb-link" onClick={() => open(item.id)}>{item.displayTitle || item.title || item.id.slice(0, 8)}</button>
        <span>{item.running ? '运行中' : item.blank ? '空会话' : '空闲'}{item.origin === 'subagent' ? ' · 子会话' : ''}</span>
        <small className="twb-muted">{new Date(item.updatedAt).toLocaleString()} · {item.cwd || '未记录工作目录'}</small>
      </li>)}</ul>}
      <p className="twb-muted"><ExternalLink size={13} /> 会话详情、消息与产物在 DSH 原生对话中查看。工作台派发 Agent 任务时不持久化会话 ID，因此无法用任务反查会话，也无法用会话反查是哪个任务。</p>
    </section>
  </div>
}
