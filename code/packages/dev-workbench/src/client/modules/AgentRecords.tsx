import React, { useCallback, useEffect, useRef, useState } from 'react'
import { History, Plus, RefreshCw, Square } from 'lucide-react'
import type { TaskView } from '../../shared/api.js'
import type { AgentServices } from '../agent.js'
import { errorText, value } from '../api.js'
import { Status, formatTime, statusName, type ModuleProps } from '../ui.js'

const ACTIVE = new Set(['queued', 'starting', 'running', 'cancelling'])
type SessionTarget = Parameters<AgentServices['uiWorkspace']['openSession']>[0]

export function AgentRecords({ store, state, navigate, services }: ModuleProps) {
  // 任务账在这里自己读一次：store.loadTasks 失败只写全局错误条，区域内既看不到原因
  // 也没法重试。规格要求本区自己显示可读错误和「重试」，且失败时区内不出现数字。
  const [tasks, setTasks] = useState<TaskView[] | undefined>(undefined)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const generation = useRef(0)
  const load = useCallback(() => {
    const token = ++generation.current
    setLoading(true); setError('')
    void value(store.api.tasks())
      .then(rows => { if (token === generation.current) setTasks(rows) })
      .catch(cause => { if (token === generation.current) { setTasks(undefined); setError(errorText(cause)) } })
      .finally(() => { if (token === generation.current) setLoading(false) })
  }, [store])
  useEffect(() => { load() }, [load])
  // 页面卸载后迟到的响应不再覆盖状态。
  useEffect(() => () => { generation.current++ }, [])
  const rows = tasks ?? state.tasks ?? []
  const busy = loading || state.loading.includes('tasks')
  const running = rows.filter(task => ACTIVE.has(task.status)).length
  /** 归档会话的记录由宿主过滤，这里只负责打开记录自带的会话；打不开也不改变记录本身。 */
  /** 任务消息可能是裸英文枚举（如 `completed`），先按状态表翻成中文，其余再走本地化与内部前缀剥离。 */
  const messageText = (raw: string): string => statusName(raw) || errorText(raw)
  const open = (sessionId: string): void => {
    try { services?.uiWorkspace.openSession(sessionId as SessionTarget) }
    catch { store.fail('无法打开该会话，它可能已被归档或删除。') }
  }
  return <div className="twb-module">
    <section className="twb-card"><div className="twb-section-head"><div><h2><History size={18} />{error ? 'Agent 任务' : `Agent 任务 (${rows.length})`}</h2><p className="twb-muted">集中查看从工作台交给 Agent 的任务；取消或中断不代表通过，结果以实际执行和产物为准。</p></div><div className="twb-flags"><button disabled={busy} onClick={load}><RefreshCw size={14} className={busy ? 'twb-spin' : ''} />刷新</button></div></div>
      {error ? <div className="twb-alert" role="alert"><strong>任务账读取失败</strong><p>{error}</p><button onClick={load}><RefreshCw size={14} />重试</button></div> : !rows.length ? <div className="twb-empty-note"><p className="twb-muted">{busy ? '正在加载任务…' : '当前项目还没有 Agent 任务。'}</p>{!busy && <button onClick={() => store.openProjectInit()}><Plus size={14} />新建 / 接入项目</button>}</div> : <div className="twb-table-scroll"><table><thead><tr><th>任务</th><th>项目</th><th>环境</th><th>套件</th><th>状态</th><th>创建时间</th><th>操作</th></tr></thead><tbody>{rows.map(task => <tr key={task.taskId}>
        <td><strong>{task.suite || 'Agent 任务'}</strong><details className="twb-identity"><summary>任务信息</summary><code>{task.taskId}</code><code>{task.runId}</code></details></td>
        <td>{state.workspace?.projects.find(project => project.id === task.projectId)?.name || '未关联项目'}</td><td>{task.env || '——'}</td><td>{task.suite || '——'}</td>
        <td><Status value={task.status} />{task.effectivePass && <span className="twb-muted"> · 有效通过</span>}</td>
        <td><span className="twb-source">{formatTime(task.createdAt)}</span>{task.message && <small className="twb-muted">{messageText(task.message)}</small>}</td>
        <td><div className="twb-inline-actions">{task.sessionId && <button onClick={() => open(task.sessionId!)}>打开会话</button>}<button disabled={!state.workspace?.projects.some(item => item.id === task.projectId)} title={!state.workspace?.projects.some(item => item.id === task.projectId) ? '任务所属项目不在当前工作区，无法查看运行。' : undefined} onClick={() => { void store.selectProject(task.projectId).then(() => navigate('execution')) }}>查看运行</button>{ACTIVE.has(task.status) && <button className="twb-danger" disabled={state.loading.includes('stop')} onClick={() => { void store.stop(task.taskId) }}><Square size={13} />停止</button>}</div></td>
      </tr>)}</tbody></table></div>}
      {!error && running > 0 && <p className="twb-muted">有 {running} 个任务正在处理。</p>}
      {!error && <p className="twb-muted">查看单次运行的日志与产物，请前往「测试执行 → 历史运行」；带会话记录的任务才会显示「打开会话」并跳转对应 DSH 会话；会话归档后它的记录不再显示，恢复归档即恢复。</p>}
    </section>
  </div>
}
