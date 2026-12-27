import React, { useCallback, useEffect, useRef, useState } from 'react'
import { History, Plus, RefreshCw, Square } from 'lucide-react'
import type { ProjectInitRecord, TaskView } from '../../shared/api.js'
import type { AgentServices } from '../agent.js'
import { errorText, value } from '../api.js'
import { SuperagentExecutionRecords } from './agentCenter/SuperagentExecutionRecords.js'
import { Hint, Status, formatTime, statusName, type ModuleProps } from '../ui.js'

const ACTIVE = new Set(['queued', 'starting', 'running', 'cancelling'])
/** 初始化阶段的中文标签；未收录的阶段按原始值展示。 */
const INIT_STAGE_LABELS: Record<string, string> = {
  'validating-plan': '检查计划', 'preparing-staging': '准备暂存目录', 'acquiring-code': '获取代码',
  'creating-workspace': '创建项目目录', 'handling-git': '处理 Git', validating: '检查',
  publishing: '发布', registering: '登记并打开项目', completed: '完成', cancelled: '已取消',
}
type SessionTarget = Parameters<AgentServices['uiWorkspace']['openSession']>[0]

export function AgentRecords({ store, state, navigate, services }: ModuleProps) {
  // 任务账在这里自己读一次：store.loadTasks 失败只写全局错误条，区域内既看不到原因
  // 也没法重试。规格要求本区自己显示可读错误和「重试」，且失败时区内不出现数字。
  const [tasks, setTasks] = useState<TaskView[] | undefined>(undefined)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  // 停止是破坏性操作：先二次确认，请求中禁用并显示进度，返回后回读任务账核对是否真的不在运行。
  const [confirmStop, setConfirmStop] = useState('')
  const [stopping, setStopping] = useState('')
  const [stopError, setStopError] = useState<{ id: string; text: string }>()
  const generation = useRef(0)
  const load = useCallback(() => {
    const token = ++generation.current
    setLoading(true); setError('')
    void Promise.resolve().then(() => value(store.api.tasks()))
      .then(rows => { if (token === generation.current) setTasks(rows) })
      .catch(cause => { if (token === generation.current) { setTasks(undefined); setError(errorText(cause)) } })
      .finally(() => { if (token === generation.current) setLoading(false) })
  }, [store])
  useEffect(() => { load() }, [load])
  // 初始化任务账独立存储域：失败同样在本区显示原因和重试，不混入测试运行任务。
  const [inits, setInits] = useState<ProjectInitRecord[] | undefined>(undefined)
  const [initLoading, setInitLoading] = useState(false)
  const [initError, setInitError] = useState('')
  const initGeneration = useRef(0)
  const loadInits = useCallback(() => {
    const token = ++initGeneration.current
    setInitLoading(true); setInitError('')
    void Promise.resolve().then(() => value(store.api.projectInitRecords()))
      .then(rows => { if (token === initGeneration.current) setInits(rows) })
      .catch(cause => { if (token === initGeneration.current) { setInits(undefined); setInitError(errorText(cause)) } })
      .finally(() => { if (token === initGeneration.current) setInitLoading(false) })
  }, [store])
  useEffect(() => { loadInits() }, [loadInits])
  // 页面卸载后迟到的响应不再覆盖状态。
  useEffect(() => () => { generation.current++; initGeneration.current++ }, [])
  const [query, setQuery] = useState('')
  const search = query.trim().toLocaleLowerCase()
  const matches = (...fields: unknown[]) => fields.join(' ').toLocaleLowerCase().includes(search)
  const allTasks = tasks ?? state.tasks ?? []
  const rows = allTasks.filter(task => matches(task.taskId, task.projectId, task.env, task.suite, task.status, task.sessionId))
  const attempts = inits?.filter(record => matches(record.projectId, record.projectName, record.recordId, record.state))
  const busy = loading || state.loading.includes('tasks')
  const running = allTasks.filter(task => ACTIVE.has(task.status)).length
  /** 归档会话的记录由宿主过滤，这里只负责打开记录自带的会话；打不开也不改变记录本身。 */
  /** 任务消息可能是裸英文枚举（如 `completed`），先按状态表翻成中文，其余再走本地化与内部前缀剥离。 */
  const messageText = (raw: string): string => statusName(raw) || errorText(raw)
  const open = (sessionId: string): void => {
    try { services?.uiWorkspace.openSession(sessionId as SessionTarget) }
    catch { store.fail('无法打开该会话，它可能已被归档或删除。') }
  }
  /** 停止后必须回读任务账：接口返回成功不代表记录已不在运行中。 */
  const stop = async (task: TaskView): Promise<void> => {
    setStopping(task.taskId); setStopError(undefined)
    try {
      await store.stop(task.taskId)
      const latest = await value(store.api.tasks())
      setTasks(latest)
      const current = latest.find(row => row.taskId === task.taskId)
      if (current && ACTIVE.has(current.status)) setStopError({ id: task.taskId, text: `停止失败：任务仍处于「${statusName(current.status) || current.status}」，请刷新后重试。` })
      else setConfirmStop('')
    } catch (cause) {
      setStopError({ id: task.taskId, text: `停止失败：${errorText(cause)}` })
    } finally {
      setStopping('')
    }
  }
  return <div className="twb-module">
    <div className="twb-asset-filters">
      <input type="search" aria-label="检索各来源执行记录" placeholder="项目、任务、会话或编号" value={query} onChange={event => setQuery(event.target.value)} />
      {query && <button type="button" onClick={() => setQuery('')}>清空检索</button>}
    </div>
    {services?.agentCenter && <SuperagentExecutionRecords search={search} service={services.agentCenter} projectId={state.filters.projectId || ''} projectName={state.workspace?.projects.find(project => project.id === state.filters.projectId)?.name || ''} />}
    <section className="twb-card"><div className="twb-section-head"><div><h2><History size={18} />{services?.agentCenter ? (error || busy ? '正式测试 Agent 任务' : `正式测试 Agent 任务 (${rows.length})`) : (error || busy ? 'Agent 任务' : `Agent 任务 (${rows.length})`)}<Hint text="集中查看从工作台交给 Agent 的任务；取消或中断不代表通过，结果以实际执行和产物为准。查看单次运行的日志与产物请前往「测试执行 · 历史运行」；带会话记录的任务才会显示「打开会话」，会话归档后记录不再显示。" /></h2></div><div className="twb-flags"><button disabled={busy} onClick={load}><RefreshCw size={14} className={busy ? 'twb-spin' : ''} />刷新</button></div></div>
      {error ? <div className="twb-alert" role="alert"><strong>任务账读取失败</strong><p>{error}</p><button onClick={load}><RefreshCw size={14} />重试</button></div> : search && !rows.length && allTasks.length ? <p className="twb-muted">测试任务无匹配记录。</p> : !rows.length ? <div className="twb-empty-note"><p className="twb-muted">{busy ? '正在加载任务…' : !state.workspace?.configured ? '尚未配置项目数据目录。' : !state.workspace.projects.length ? '工作区尚未登记项目。' : !state.filters.projectId ? '还未选择项目。' : services?.agentCenter ? '当前没有正式测试 Agent 任务。' : '工作区尚无 Agent 任务记录。'}</p>{!busy && (!state.workspace?.configured ? <button onClick={() => navigate('config')}>去配置</button> : state.workspace.projects.length ? <button onClick={() => navigate('home')}>打开工作入口</button> : <button onClick={() => store.openProjectInit()}><Plus size={14} />新建 / 接入项目</button>)}</div> : <div className="twb-table-scroll"><table><thead><tr><th>任务</th><th>项目</th><th>环境</th><th>套件</th><th>状态</th><th>创建时间</th><th>操作</th></tr></thead><tbody>{rows.map(task => <tr key={task.taskId}>
        <td><strong>{task.suite || 'Agent 任务'}</strong><details className="twb-identity"><summary>任务信息</summary><code>{task.taskId}</code><code>{task.runId}</code></details></td>
        <td>{state.workspace?.projects.find(project => project.id === task.projectId)?.name || '未关联项目'}</td><td>{task.env || '——'}</td><td>{task.suite || '——'}</td>
        <td><Status value={task.status} />{task.effectivePass && <span className="twb-muted"> · 有效通过</span>}</td>
        <td><span className="twb-source">{formatTime(task.createdAt)}</span>{task.message && <small className="twb-muted">{messageText(task.message)}</small>}</td>
        <td><div className="twb-inline-actions">{task.sessionId && <button onClick={() => open(task.sessionId!)}>打开会话</button>}<button disabled={!state.workspace?.projects.some(item => item.id === task.projectId)} title={!state.workspace?.projects.some(item => item.id === task.projectId) ? '任务所属项目不在当前工作区，无法查看运行。' : undefined} onClick={() => { void store.selectProject(task.projectId).then(() => navigate('execution')) }}>查看运行</button>{ACTIVE.has(task.status) && (confirmStop === task.taskId ? <><button className="twb-danger" disabled={!!stopping} onClick={() => { void stop(task) }}>{stopping === task.taskId ? '正在停止…' : '确认停止'}</button><button disabled={!!stopping} onClick={() => { setConfirmStop(''); setStopError(undefined) }}>保留</button></> : <button className="twb-danger" disabled={!!stopping} onClick={() => { setConfirmStop(task.taskId); setStopError(undefined) }}>{stopping === task.taskId ? '正在停止…' : <><Square size={13} />停止</>}</button>)}</div>{stopError?.id === task.taskId && <p className="twb-muted" role="status">{stopError.text}</p>}</td>
      </tr>)}</tbody></table></div>}
      {!error && running > 0 && <p className="twb-muted">有 {running} 个任务正在处理。</p>}
    </section>
    <section className="twb-card" aria-label="初始化记录">
      <div className="twb-section-head"><div><h2><History size={18} />{initError || !inits ? '初始化记录' : `初始化记录 (${(inits ?? []).length})`}<Hint text="每次执行初始化尝试一条记录，与 Agent 任务分开存储；已中断表示宿主重启或心跳过期，不代表完成。" /></h2></div><div className="twb-flags"><button disabled={initLoading} onClick={loadInits}><RefreshCw size={14} className={initLoading ? 'twb-spin' : ''} />刷新</button></div></div>
      {initError
        ? <div className="twb-alert" role="alert"><strong>初始化记录读取失败</strong><p>{initError}</p><button onClick={loadInits}><RefreshCw size={14} />重试</button></div>
        : search && inits?.length && !attempts?.length ? <p className="twb-muted">初始化无匹配记录。</p> : !attempts?.length
          ? <p className="twb-muted">{initLoading ? '正在加载初始化记录…' : '还没有初始化记录。'}</p>
          : <div className="twb-table-scroll"><table><thead><tr><th>项目</th><th>尝试</th><th>状态</th><th>阶段</th><th>开始时间</th><th>结束时间</th><th>说明</th></tr></thead><tbody>{attempts.map(record => <tr key={record.recordId}>
            <td><strong>{record.projectName || record.projectId}</strong><details className="twb-identity"><summary>项目信息</summary><code>{record.projectId}</code><code>{record.projectRoot}</code></details></td>
            <td>第 {record.attempt} 次</td>
            <td><Status value={record.state} /></td>
            <td>{INIT_STAGE_LABELS[record.stage] || record.stage || '——'}</td>
            <td>{formatTime(record.startedAt)}</td>
            <td>{formatTime(record.finishedAt)}</td>
            <td>{record.error ? <span className="twb-danger">{record.error}</span> : <span className="twb-muted">——</span>}</td>
          </tr>)}</tbody></table></div>}
    </section>
  </div>
}
