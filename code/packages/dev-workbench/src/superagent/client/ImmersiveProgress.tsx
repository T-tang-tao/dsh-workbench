import React, { useEffect, useState, type ReactNode } from 'react'
import type { SessionAreaProps } from '@deepseek-ai/dsh-client-ui-slots'
import type { ISessions, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import { value, type WorkbenchRemote } from '../../client/api.js'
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
  api: Pick<WorkbenchRemote, 'listProjectWorks' | 'getWork'>
  readWorkspace: () => Promise<SuperagentWorkspaceView>
  readTickets: (projectId: string) => Promise<TicketView[]>
  sessions: ISessions
  bindController: (workId: string, sessionId: string) => Promise<string>
  SessionProvider: (props: SessionAreaProps) => ReactNode
  renderConversation: () => ReactNode
  renderBoard: (sessionId: string, open: (id: string) => void) => ReactNode
  preferredProject: () => string
  rememberProject: (id: string) => void
  preferredWork: () => string
  rememberWork: (workId: string) => void
  manageWork: () => void
  initializations?: ReactNode
}

export function WorkConversation({ sessionId, sessions, SessionProvider, renderConversation }: Pick<Props, 'sessions' | 'SessionProvider' | 'renderConversation'> & { sessionId: string }) {
  const [reference, setReference] = useState<SessionReference>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const lifetime = new AbortController()
    let held: SessionReference | undefined
    try {
      held = sessions.retain(sessionId as SessionReference['sessionId'], { source: 'workbenchMode', facets: { conversation: true }, signal: lifetime.signal })
      const current = held
      void current.ready.then(() => {
        if (!lifetime.signal.aborted) setReference(current)
      }, () => {
        if (!lifetime.signal.aborted) setFailed(true)
      })
    } catch {
      setFailed(true)
    }
    return () => { lifetime.abort(); held?.release() }
  }, [sessionId, sessions])
  if (!reference) return <p role={failed ? 'alert' : 'status'}>{failed ? '这条会话暂时无法打开。' : '正在打开当前会话…'}</p>
  return <SessionProvider session={reference} empty={() => <p>没有可显示的会话。</p>}>{renderConversation()}</SessionProvider>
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
  const [loadedList, setLoadedList] = useState<{ projectId: string; rows: Work[]; tickets: TicketView[] | null; error?: boolean }>()
  const visibleList = loadedList?.projectId === projectId ? loadedList : undefined
  const rows = visibleList?.rows ?? []
  const selected = rows.some(work => work.workId === workId) ? workId : ''
  const [detail, setDetail] = useState<{ workId: string; work: Work | null; failed: boolean }>()
  const [worker, setWorker] = useState<WorkSessionDetail | null>(null)
  const [draftChat, setDraftChat] = useState('')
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
    void Promise.all([
      value(props.api.listProjectWorks({ projectId, limit: 100 })),
      props.readTickets(projectId).catch(() => null),
    ]).then(([works, tickets]) => {
      if (active) setLoadedList({ projectId, rows: works.filter(work => workBelongsToProject(work, projectId)), tickets })
    }, () => { if (active) setLoadedList({ projectId, rows: [], tickets: null, error: true }) })
    return () => { active = false }
  }, [props.api, props.readTickets, projectId])
  useEffect(() => {
    if (!selected) return
    let active = true
    void value(props.api.getWork(selected)).then(work => {
      if (active) setDetail({ workId: selected, work: work && workBelongsToProject(work, projectId) ? work : null, failed: false })
    }, () => { if (active) setDetail({ workId: selected, work: null, failed: true }) })
    return () => { active = false }
  }, [props.api, projectId, selected])
  const current = detail?.workId === selected ? detail : undefined
  const controller = resolveWorkSession(selected, current?.work ?? null)
  const stateOf = (id: string) => progressWorkState(id, visibleList?.tickets ?? null)
  const isDraft = !!selected && stateOf(selected) === 'draft'
  const conversation = isDraft && draftChat !== selected ? null : visibleWorkConversation(selected, controller, worker)
  const viewingWorker = !!conversation && conversation !== controller
  // Paused work may resume; terminal history/archived work and Worker views must not acquire a new control grant.
  const controlWork = current?.work
  const paused = visibleList?.tickets?.some(ticket => ticket.status === 'PAUSED' && ticket.links.some(link => link.kind === 'work' && link.id === selected))
  const prepareController = !viewingWorker && !!controlWork && !controlWork.archivedAt
    && !['completed', 'canceled', 'failed'].includes(controlWork.status) && (stateOf(selected) !== 'history' || paused)
  const row = (work: Work) => <button className="twb-progress-work" key={work.workId} type="button" aria-current={selected === work.workId ? 'true' : undefined} onClick={() => select(work.workId)} title={work.title}><span>{work.title.split(/[。\n]/u, 1)[0]}</span></button>
  const select = (id: string) => {
    if (id === workId) return
    setDetail(undefined)
    setWorker(null)
    setDraftChat('')
    setWorkId(id)
    props.rememberWork(id)
  }
  return <section className="twb-progress" aria-label="项目推进">
    <aside className="twb-progress-list" aria-label="按项目查看工作">
      <header><h2>项目推进</h2><button type="button" onClick={props.manageWork}>管理工作</button></header>
      {props.initializations}
      {workspace && <select aria-label="当前项目" value={projectId} disabled={!workspace.projects.length} onChange={event => {
        props.rememberProject(event.target.value); setRequestedProject(event.target.value); setWorkId(''); setDetail(undefined); setWorker(null); setDraftChat(''); props.rememberWork('')
      }}>
        {!workspace.projects.length && <option value="">暂无项目</option>}
        {workspace.projects.map(project => <option value={project.id} key={project.id}>{project.name}</option>)}
      </select>}
      {workspaceError || visibleList?.error ? <p role="alert">无法读取当前项目的工作列表。</p> : !workspace || (projectId && !visibleList) ? <p role="status">正在读取项目工作…</p> : rows.length === 0 ? <p>当前项目暂无工作。</p> : null}
      {rows.filter(work => ['active','unknown'].includes(stateOf(work.workId))).map(row)}
      {(['draft','history'] as const).map(kind => {
        const group = rows.filter(work => stateOf(work.workId) === kind)
        return group.length > 0 && <details key={kind} open={group.some(work => work.workId === selected) || undefined}>
          <summary>{kind === 'draft' ? '未创建执行单' : '已结束或暂停'} ({group.length})</summary>{group.map(row)}
        </details>
      })}
    </aside>
    <div className="twb-progress-board" role="region" aria-label="当前工作流程">
      {isDraft && <p role="status">这是工作草稿，尚未创建执行单，也没有派工。
        {controller && draftChat !== selected && <button type="button" onClick={() => setDraftChat(selected)}>查看草稿对话</button>}
      </p>}
      {controller ? props.renderBoard(controller, sessionId => {
        if (isDraft) setDraftChat(selected)
        setWorker(sessionId === controller || !sessionId.startsWith('sa-worker-') ? null : { workId: selected, sessionId })
      }) : <p role={current?.failed ? 'alert' : 'status'}>{!selected ? '选择一条工作，查看它的运行流程与主控对话。' : !current ? '正在读取当前工作…' : current.failed || !current.work ? '无法读取这条工作。' : '这条工作还没有绑定主控。可通过「管理工作」主动交给主控。'}</p>}
    </div>
    {conversation && <aside className="twb-progress-chat" aria-label={viewingWorker ? '执行会话' : '当前工作主控对话'}>
      <header><h2>{viewingWorker ? '执行会话' : '主控对话'}</h2>{viewingWorker && <button type="button" onClick={() => setWorker(null)}>返回主控对话</button>}</header>
      <div className="sa-chat-tab">{prepareController ? <PreparedWorkConversation key={selected + ':' + conversation} workId={selected} sessionId={conversation} {...props} /> : <WorkConversation key={conversation} sessionId={conversation} {...props} />}</div>
    </aside>}
  </section>
}
