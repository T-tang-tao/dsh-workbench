import React, { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { SessionAreaProps } from '@deepseek-ai/dsh-client-ui-slots'
import type { ISessions, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import { value, type WorkbenchRemote } from '../../client/api.js'
import { WORK_STATUS_LABELS } from '../../client/ui.js'
import { STATUS_LABEL } from './labels.js'
import type { ProjectOption, SuperagentWorkspaceView, TicketView } from '../shared/api.js'
import { progressWorkState, scopedProjectId, workBelongsToProject } from './immersiveProjectScope.js'
import type { Work } from '../../work/model.js'
import { resolveWorkSession, visibleWorkConversation, type WorkSessionDetail } from './immersiveWorkSession.js'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotScopeTargetMap { session: SessionReference }
  interface SlotMap {
    'workbench.mode.progress': { kind: 'single'; scope: 'root'; owner: { manageWork: () => void; initializations: ReactNode } }
    'workbench.mode.session': { kind: 'single'; scope: 'session' }
  }
}

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap { workbenchMode: unknown }
}

type Props = {
  api: Pick<WorkbenchRemote, 'listWorkPage'>
  readWorkspace: () => Promise<SuperagentWorkspaceView>
  readTickets: (projectId: string) => Promise<TicketView[]>
  sessions: ISessions
  bindController: (workId: string, sessionId: string) => Promise<string>
  SessionProvider: (props: SessionAreaProps) => ReactNode
  renderConversation: () => ReactNode
  renderBoard: (sessionId: string, open: (id: string) => void, onSelectTask?: (ticketId: string) => void) => ReactNode
  preferredProject: () => string
  rememberProject: (id: string) => void
  preferredWork: () => string
  rememberWork: (workId: string) => void
  manageWork: () => void
  initializations?: ReactNode
}

export function WorkConversation({ sessionId, sessions, SessionProvider, renderConversation }: Pick<Props, 'sessions' | 'SessionProvider' | 'renderConversation'> & { sessionId: string }) {
  const [attempt, setAttempt] = useState(0)
  // 每次进入会话拥有独立生命周期身份。即使 A→B→A 的参数相同，A1 已释放、A2 尚未就绪，
  // 也不能重新将 A1 的引用交给宿主 SessionProvider。
  const scope = useMemo(() => ({ sessionId, sessions, attempt }), [sessionId, sessions, attempt])
  const [result, setResult] = useState<{ scope: typeof scope; reference?: SessionReference }>()
  useEffect(() => {
    const lifetime = new AbortController()
    let held: SessionReference | undefined
    const release = () => {
      const current = held
      held = undefined
      current?.release()
    }
    const fail = () => {
      if (lifetime.signal.aborted) return
      release()
      setResult({ scope })
    }
    try {
      held = scope.sessions.retain(scope.sessionId as SessionReference['sessionId'], { source: 'workbenchMode', facets: { conversation: true }, signal: lifetime.signal })
      const current = held
      void current.ready.then(() => {
        if (lifetime.signal.aborted) return
        if (current.sessionId !== scope.sessionId) { fail(); return }
        setResult({ scope, reference: current })
      }, fail)
    } catch {
      fail()
    }
    return () => { lifetime.abort(); release() }
  }, [scope])
  if (!result || result.scope !== scope) {
    return <p role="status">正在打开当前会话…</p>
  }
  if (!result.reference) return <div role="alert">这条会话暂时无法打开。<button type="button" onClick={() => setAttempt(n => n + 1)}>重试打开会话</button></div>
  return <SessionProvider session={result.reference} empty={() => <p>没有可显示的会话。</p>}>{renderConversation()}</SessionProvider>
}

/** A persisted SessionReference is not a current Host authorization. Bind first, never queue a prompt. */
function PreparedWorkConversation({ workId, sessionId, bindController, ...props }: Pick<Props, 'sessions' | 'SessionProvider' | 'renderConversation' | 'bindController'> & { workId: string; sessionId: string }) {
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  useEffect(() => {
    let active = true
    void Promise.resolve().then(() => bindController(workId, sessionId)).then(boundId => {
      if (boundId !== sessionId) throw new Error('Work control binding mismatch')
      if (active) setState('ready')
    }).catch(() => { if (active) setState('failed') })
    return () => { active = false }
  }, [workId, sessionId, bindController, attempt])
  if (state === 'failed') return <div role="alert">暂时无法恢复当前工作主控。<button type="button" onClick={() => { setState('loading'); setAttempt(value => value + 1) }}>重试恢复主控</button></div>
  if (state !== 'ready') return <p role="status">正在恢复当前工作主控…</p>
  return <WorkConversation sessionId={sessionId} {...props} />
}

export function ImmersiveProgress(props: Props) {
  const [workId, setWorkId] = useState(props.preferredWork)
  const [workspace, setWorkspace] = useState<{ projects: ProjectOption[]; selected?: string }>()
  const [requestedProject, setRequestedProject] = useState(props.preferredProject)
  const [workspaceError, setWorkspaceError] = useState(false)
  const projectId = scopedProjectId(workspace?.projects ?? [], requestedProject, workspace?.selected)
  const [query, setQuery] = useState('')
  const term = query.trim()
  const key = JSON.stringify([projectId, term])
  const [request, setRequest] = useState<{ cursor?: string }>({})
  const [loadedList, setLoadedList] = useState<{ key: string; rows: Work[]; cursor?: string; loading: boolean; error?: boolean }>()
  const visibleList = loadedList?.key === key ? loadedList : undefined
  const rows = visibleList?.rows ?? []
  const [ticketsView, setTicketsView] = useState<{ projectId: string; tickets: TicketView[] | null }>()
  const ticketsReady = ticketsView?.projectId === projectId
  const tickets = ticketsReady ? ticketsView.tickets : null
  const [detail, setDetail] = useState<{ projectId: string; workId: string; work?: Work }>()
  const current = detail?.projectId === projectId && detail.workId === workId ? detail : undefined
  const selected = current?.work ? workId : ''
  const [worker, setWorker] = useState<WorkSessionDetail | null>(null)
  const [draftChat, setDraftChat] = useState('')
  const [retry, setRetry] = useState(0)
  const retryCurrent = () => { setDetail(undefined); setTicketsView(undefined); setRetry(value => value + 1) }
  useEffect(() => {
    let active = true
    void props.readWorkspace().then(result => {
      if (active) setWorkspace({ projects: result.projects, selected: result.selectedProjectId })
    }, () => { if (active) setWorkspaceError(true) })
    return () => { active = false }
  }, [props.readWorkspace])
  useEffect(() => {
    if (!projectId) return
    let active = true
    void props.readTickets(projectId).then(tickets => {
      if (active) setTicketsView({ projectId, tickets })
    }, () => { if (active) setTicketsView({ projectId, tickets: null }) })
    return () => { active = false }
  }, [props.readTickets, projectId, retry])

  useEffect(() => {
    if (!projectId) return
    let active = true
    const cursor = request.cursor
    const initial = { key, rows: [] as Work[], loading: true }
    setLoadedList(previous => cursor && previous?.key === key ? { ...previous, loading: true, error: false } : initial)
    const timer = setTimeout(async () => {
      try {
        const page = await value(props.api.listWorkPage({ projectId, limit: 100, queryMode: 'title-id', query: term || undefined, cursor }))
        if (!active) return
        if (page.hasMore && (!page.nextCursor || page.nextCursor === cursor)) throw Error('cursor')
        const valid = page.items.filter(work => workBelongsToProject(work, projectId))
        setLoadedList(previous => ({
          key, rows: [...new Map([...(cursor && previous?.key === key ? previous.rows : []), ...valid].map(work => [work.workId, work])).values()],
          cursor: page.hasMore ? page.nextCursor : undefined, loading: false,
        }))
      } catch {
        if (active) setLoadedList(previous => ({ ...previous!, loading: false, error: true }))
      }
    }, term && !cursor ? 200 : 0)
    return () => { active = false; clearTimeout(timer) }
  }, [props.api, projectId, term, key, request])

  // The exact project-authorized WorkPage item is the same public Work projection
  // as getWork. A query is not an instruction to switch the selected Work.
  useEffect(() => {
    if (!projectId || !workId) return
    let active = true
    const finish = (work?: Work) => { if (active) setDetail({ projectId, workId, work }) }
    void value(props.api.listWorkPage({ projectId, limit: 100, queryMode: 'title-id', query: workId })).then(page => {
      finish(page.items.find(work => work.workId === workId && workBelongsToProject(work, projectId)))
    }, () => finish())
    return () => { active = false }
  }, [props.api, projectId, workId, retry])
  const controller = tickets ? resolveWorkSession(selected, current?.work ?? null) : null
  const stateOf = (work: Work) => progressWorkState(work.workId, tickets, work.status)
  const labelOf = (work: Work) => {
    const states = tickets?.filter(ticket => ticket.links.some(link => link.kind === 'work' && link.id === work.workId)).map(ticket => STATUS_LABEL[ticket.status] || '未知')
    return WORK_STATUS_LABELS[work.status] + (states?.length ? ' · 执行单：' + [...new Set(states)].join('、') : '')
  }
  const selectedState = current?.work && stateOf(current.work)
  const isDraft = selectedState === 'draft'
  const conversation = isDraft && draftChat !== selected ? null : visibleWorkConversation(selected, controller, worker)
  const viewingWorker = !!conversation && conversation !== controller
  // Paused work may resume; terminal history/archived work and Worker views must not acquire a new control grant.
  const controlWork = current?.work
  const paused = tickets?.some(ticket => ticket.status === 'PAUSED' && ticket.links.some(link => link.kind === 'work' && link.id === selected))
  const prepareController = !viewingWorker && !!controlWork && !controlWork.archivedAt
    && !['completed', 'canceled', 'failed'].includes(controlWork.status) && (selectedState !== 'history' || paused)
  const row = (work: Work) => <button className="twb-progress-work" key={work.workId} type="button" aria-current={selected === work.workId ? 'true' : undefined} onClick={() => select(work.workId)} title={work.title}><span>{work.title}</span><small>{labelOf(work)}</small></button>
  const select = (id: string) => {
    if (id === workId) return
    setDetail(undefined)
    setWorker(null)
    setDraftChat('')
    setWorkId(id)
    props.rememberWork(id)
  }
  const [mobileChat, setMobileChat] = useState(false)
  useEffect(() => { if (!conversation) setMobileChat(false) }, [conversation])
  return <section className="twb-progress" aria-label="项目推进" data-pane={mobileChat && conversation ? 'chat' : 'board'}>
    <div className="twb-progress-context">
      <strong>{workspace?.projects.find(project => project.id === projectId)?.name || projectId || '未选择项目'}</strong>
      {selected && <span>{rows.find(item => item.workId === selected)?.title || selected}</span>}
      {conversation && <><code>{conversation}</code>
        <div className="twb-switcher" role="group" aria-label="推进视图">
          <button type="button" aria-pressed={!mobileChat} onClick={() => setMobileChat(false)}>流程看板</button>
          <button type="button" aria-pressed={mobileChat} onClick={() => setMobileChat(true)}>{viewingWorker ? '执行会话' : '主控对话'}</button>
        </div></>}
    </div>
    <aside className="twb-progress-list" aria-label="按项目查看工作">
      <header><h2>项目推进</h2><button type="button" onClick={props.manageWork}>管理工作</button></header>
      {props.initializations}
      {workspace && <select aria-label="当前项目" value={projectId} disabled={!workspace.projects.length} onChange={event => {
        props.rememberProject(event.target.value); setRequestedProject(event.target.value); setQuery(''); setRequest({}); setWorkId(''); setDetail(undefined); setWorker(null); setDraftChat(''); props.rememberWork('')
      }}>
        {!workspace.projects.length && <option value="">暂无项目</option>}
        {workspace.projects.map(project => <option value={project.id} key={project.id}>{project.name}</option>)}
      </select>}
      {projectId && <input type="search" className="twb-progress-search" aria-label="搜索工作" placeholder="按标题或编号搜索" value={query} onChange={event => { setQuery(event.target.value); setRequest({}) }} />}
      {workspaceError ? <p role="alert">无法读取项目列表。</p> : visibleList?.error ? <div role="alert">工作列表读取失败。<button type="button" onClick={() => setRequest({ cursor: request.cursor })}>重试</button></div>
        : !workspace || (projectId && (!visibleList || visibleList.loading && !rows.length)) ? <p role="status">正在读取项目工作。</p>
        : rows.length === 0 && !visibleList?.cursor ? <p>{term ? '没有匹配的工作。' : '当前项目暂无工作。'}</p> : null}
      {rows.filter(work => stateOf(work) === 'active').map(row)}
      {(['unknown','draft','history'] as const).map(kind => {
        const group = rows.filter(work => stateOf(work) === kind)
        return group.length > 0 && <details key={kind} open={kind === 'unknown' || group.some(work => work.workId === selected) || undefined}>
          <summary>{kind === 'unknown' ? '状态未知' : kind === 'draft' ? '未创建执行单' : '已结束或暂停'} ({group.length})</summary>{group.map(row)}
        </details>
      })}
      {visibleList?.cursor && <button type="button" className="twb-progress-more" disabled={visibleList.loading} onClick={() => setRequest({ cursor: visibleList.cursor })}>{visibleList.loading ? '正在加载…' : '加载更多'}</button>}
    </aside>
    <div className="twb-progress-board" role="region" aria-label="当前工作流程">
      {isDraft && <p role="status">这是工作草稿，尚未创建执行单，也没有派工。
        {controller && draftChat !== selected && <button type="button" onClick={() => { setDraftChat(selected); setMobileChat(true) }}>查看草稿对话</button>}
      </p>}
      {current && !current.work || ticketsReady && !tickets ? <p role="alert">{current && !current.work ? '工作详情读取失败。' : '执行状态读取失败。'}<button type="button" onClick={retryCurrent}>重试</button></p> : controller ? props.renderBoard(controller, sessionId => {
        if (!sessionId) return
        if (isDraft) setDraftChat(selected)
        setMobileChat(true)
        setWorker(sessionId === controller ? null : { workId: selected, sessionId })
      }, () => {
        setWorker(null)
      }) : <p role="status">{!workId ? '选择工作，查看流程与主控对话。' : !current || !ticketsReady ? '正在读取当前工作…' : selectedState === 'history' ? '历史工作，可在「管理工作」查看结果。' : '未绑定主控，可在「管理工作」中交给主控。'}</p>}
    </div>
    {conversation && <aside className="twb-progress-chat" aria-label={viewingWorker ? '执行会话' : '当前工作主控对话'}>
      <header><h2>{viewingWorker ? '执行会话' : '主控对话'}</h2>{viewingWorker && <button type="button" onClick={() => setWorker(null)}>返回主控对话</button>}</header>
      <div className="sa-chat-tab">{prepareController ? <PreparedWorkConversation key={selected + ':' + conversation} workId={selected} sessionId={conversation} {...props} /> : <WorkConversation key={conversation} sessionId={conversation} {...props} />}</div>
    </aside>}
  </section>
}
