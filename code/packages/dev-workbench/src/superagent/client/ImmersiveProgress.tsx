import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { SessionAreaProps } from '@deepseek-ai/dsh-client-ui-slots'
import type { ISessions, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import { value, type WorkbenchRemote } from '../../client/api.js'
import { WORK_STATUS_LABELS } from '../../client/ui.js'
import { NODE_STATUS_LABEL, STATUS_LABEL } from './labels.js'
import type { ProjectOption, SuperagentWorkspaceView, TicketView } from '../shared/api.js'
import { progressWorkState, scopedProjectId, workBelongsToProject } from './immersiveProjectScope.js'
import type { Work } from '../../work/model.js'
import { resolveWorkSession, type WorkSessionDetail } from './immersiveWorkSession.js'
import { resolveWorkerEvidence, workSessionDirectory, type WorkerEvidenceSource, type WorkSessionDirectorySource, type DirectoryFilter } from './readonlyEvidence.js'
import { resolveAcceptanceEvidence } from './TaskResultSummary.js'
import { redactEvidenceText } from '../../shared/evidence-redaction.js'
import { workDisplayHeading } from '../../client/workTitle.js'
import type { SuperagentSnapshot } from './store.js'

const noBoardSubscribe = () => () => undefined
const noBoardSnapshot = (): SuperagentSnapshot | undefined => undefined

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotScopeTargetMap { session: SessionReference }
  interface SlotMap {
    'workbench.mode.progress': { kind: 'single'; scope: 'root'; owner: { manageWork: (workId?: string, projectId?: string) => void; openProjects: () => void; openWorkEntry: (projectId: string) => void; initialProjectId?: string; initialWorkId?: string; workspaceProjectId?: string; rememberWorkspaceProject?: (id: string) => void; consumeInitialProject: (id: string) => void; initializations: ReactNode } }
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
  renderBoard: (sessionId: string, open: (id: string, source?: WorkerEvidenceSource) => void, onSelectTask?: (ticketId: string) => void, inspect?: (source: WorkerEvidenceSource, acId: string) => void, directory?: (source?: WorkSessionDirectorySource) => void) => ReactNode
  preferredProject: () => string
  rememberProject: (id: string) => void
  preferredWork: () => string
  rememberWork: (workId: string) => void
  manageWork: (workId?: string, projectId?: string) => void
  openProjects: () => void
  openWorkEntry: (projectId: string) => void
  initialProjectId?: string
  initialWorkId?: string
  workspaceProjectId?: string
  rememberWorkspaceProject?: (id: string) => void
  consumeInitialProject?: (id: string) => void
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

function ReadonlyWorkerRecord({ source, controllerSessionId, sessionId }: { source: WorkerEvidenceSource; controllerSessionId: string; sessionId: string }) {
  const snapshot = useSyncExternalStore(source.subscribe, source.snapshot, source.snapshot)
  const evidence = resolveWorkerEvidence({ controllerSessionId, targetSessionId: sessionId, activeTicketId: source.activeTicketId, snapshot })
  if (!evidence) return <p role="status">当前执行记录已失效，请从当前任务重新打开。</p>
  return <div className="twb-progress-evidence">
    <h3>{evidence.ticketTitle}</h3>
    <dl>
      {evidence.role && <><dt>角色</dt><dd>{evidence.role}</dd></>}
      {evidence.agent && <><dt>执行者</dt><dd>{evidence.agent}</dd></>}
      {evidence.attempt !== undefined && <><dt>执行轮次</dt><dd>{evidence.attempt}</dd></>}
      <dt>状态</dt><dd>{evidence.status ? NODE_STATUS_LABEL[evidence.status] ?? STATUS_LABEL[evidence.status as keyof typeof STATUS_LABEL] ?? '待核实' : '未知'}</dd>
      {evidence.expectedOutput && <><dt>预期产出</dt><dd>{redactEvidenceText(evidence.expectedOutput)}</dd></>}
    </dl>
    {evidence.availability === 'unverified' ? <p role="status">尚无可核验的本次执行记录。</p> : !evidence.reports.length ? <p>本次执行尚未登记报告。</p> :
      evidence.reports.map(report => <article key={report.reportId}>
        <h4>执行报告</h4><p>{redactEvidenceText(report.summary)}</p>
        {report.receiptState && report.receiptState !== 'applied' && <p role="status">报告尚未完成入账核验。</p>}
        {report.evidence.length > 0 && <ul aria-label="验收证据">{report.evidence.map((item, i) => <li key={i}>{item.acId} · {redactEvidenceText(item.locator)}{item.note && <p>{redactEvidenceText(item.note)}</p>}</li>)}</ul>}
        {report.unresolved.length > 0 && <ul aria-label="未解决事项">{report.unresolved.map((item, i) => <li key={i}>{redactEvidenceText(item)}</li>)}</ul>}
        {(report.residualRisks?.length ?? 0) > 0 && <ul aria-label="残余风险">{report.residualRisks!.map(risk => <li key={risk.id}>{risk.id} · {redactEvidenceText(risk.statement)}（影响：{redactEvidenceText(risk.impact)}）</li>)}</ul>}
      </article>)}
  </div>
}

function ExecutionDirectory({ source, controllerSessionId }: { source: WorkSessionDirectorySource; controllerSessionId: string }) {
  const snapshot = useSyncExternalStore(source.subscribe, source.snapshot, source.snapshot)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<DirectoryFilter>('all')
  const [limit, setLimit] = useState(20)
  const entries = workSessionDirectory(controllerSessionId, snapshot, query, filter)
  const available = Boolean(snapshot.projectId && (snapshot.workflow ?? snapshot.board)?.project.id === snapshot.projectId)
  return <section className="twb-execution-directory" aria-label="执行记录目录">
    <h3>执行记录</h3>
    <input type="search" aria-label="搜索执行记录" placeholder="单号、角色、标题或会话" value={query} onChange={e=>{setQuery(e.target.value);setLimit(20)}}/>
    <select aria-label="筛选执行记录" value={filter} onChange={e=>{setFilter(e.target.value as DirectoryFilter);setLimit(20)}}>
      <option value="all">全部记录</option><option value="failed">失败或阻塞</option><option value="waiting">待答或待处理</option><option value="artifact">含登记产出</option><option value="history">历史记录</option>
    </select>
    {!available ? <p role="status">执行记录范围尚未核实。</p> : !entries.length ? <p>{query || filter !== 'all' ? '没有匹配的执行记录。' : '尚无可核验的执行记录。'}</p> :
      <ul>{entries.slice(0,limit).map(entry=><li key={entry.sessionId}><button type="button" onClick={()=>source.open(entry.ticketId,entry.sessionId)}>
        <strong>{entry.ticketTitle}</strong><span>{entry.role ?? entry.nodeTitle}{entry.attempt !== undefined ? ' · 第 '+entry.attempt+' 轮' : ''}</span>
        <small>{entry.ticketId} · {NODE_STATUS_LABEL[entry.status ?? ''] ?? STATUS_LABEL[entry.status as keyof typeof STATUS_LABEL] ?? '待核实'}</small>
      </button></li>)}</ul>}
    {entries.length>limit && <button type="button" onClick={()=>setLimit(n=>n+20)}>加载更多记录</button>}
  </section>
}

function AcceptanceRecord({ source, controllerSessionId, acId }: { source: WorkerEvidenceSource; controllerSessionId: string; acId: string }) {
  const snapshot = useSyncExternalStore(source.subscribe, source.snapshot, source.snapshot)
  const record = resolveAcceptanceEvidence({ controllerSessionId, activeTicketId: source.activeTicketId, acId, snapshot })
  if (!record) return <p role="status">当前依据已失效，请重新选择验收项。</p>
  return <div className="twb-progress-evidence" aria-label="验收依据">
    <h3>{record.acceptance.acId}</h3><p>{record.acceptance.text}</p>
    <p>执行单 {record.ticketId} · 版本 {record.revision}</p>
    {record.availability === 'unverified' ? <p role="status">当前版本的证据尚未核验。</p> :
      !record.acceptance.evidence.length ? <p>本次分派尚无已核验的关联证据。</p> :
      record.acceptance.evidence.map((item,i)=><article key={i}><h4>{redactEvidenceText(item.locator)}</h4>
        {item.note && <p>{redactEvidenceText(item.note)}</p>}<small>报告 {item.reportId} · {item.createdAt}</small></article>)}
  </div>
}

export function ImmersiveProgress(props: Props) {
  const [workId, setWorkId] = useState(() => {
    if (props.initialProjectId) return ''
    if (props.initialWorkId && props.workspaceProjectId) return props.initialWorkId
    return props.workspaceProjectId && props.workspaceProjectId !== props.preferredProject() ? '' : props.preferredWork()
  })
  const [mobileList, setMobileList] = useState(() => !workId)
  const [workspace, setWorkspace] = useState<{ projects: ProjectOption[]; selected?: string }>()
  const [requestedProject, setRequestedProject] = useState(() => props.initialProjectId || props.workspaceProjectId || props.preferredProject())
  const [workspaceError, setWorkspaceError] = useState(false)
  const [workspaceAttempt, setWorkspaceAttempt] = useState(0)
  const handoffMissing = !!workspace && !!props.initialProjectId && !workspace.projects.some(project => project.id === props.initialProjectId)
  const projectId = handoffMissing ? '' : scopedProjectId(workspace?.projects ?? [], requestedProject, workspace?.selected)
  const [query, setQuery] = useState('')
  const term = query.trim()
  const key = JSON.stringify([projectId, term])
  const [request, setRequest] = useState<{ cursor?: string }>({})
  const [loadedList, setLoadedList] = useState<{ key: string; rows: Work[]; cursor?: string; loading: boolean; error?: boolean }>()
  const visibleList = loadedList?.key === key ? loadedList : undefined
  const rows = visibleList?.rows ?? []
  const [ticketsView, setTicketsView] = useState<{ projectId: string; tickets: TicketView[] | null }>()
  const ticketsReady = ticketsView?.projectId === projectId
  const initialTickets = ticketsReady ? ticketsView.tickets : null
  const [detail, setDetail] = useState<{ projectId: string; workId: string; work?: Work }>()
  const current = detail?.projectId === projectId && detail.workId === workId ? detail : undefined
  const selected = current?.work ? workId : ''
  const [worker, setWorker] = useState<(WorkSessionDetail & { source?: WorkerEvidenceSource }) | null>(null)
  const [controllerRequest, setControllerRequest] = useState<WorkSessionDetail | null>(null)
  const [controllerScopeNotice, setControllerScopeNotice] = useState<WorkSessionDetail | null>(null)
  const [directorySource, setDirectorySource] = useState<{ workId: string; source: WorkSessionDirectorySource }>()
  // The scoped board receives Host updates after creating or advancing a Ticket.
  // Keep the selected Work projection on that same verified project snapshot;
  // the initial list is only the fallback before the board is mounted.
  const currentBoardSource = directorySource?.workId === selected ? directorySource.source : undefined
  const boardSnapshot = useSyncExternalStore(currentBoardSource?.subscribe ?? noBoardSubscribe, currentBoardSource?.snapshot ?? noBoardSnapshot, noBoardSnapshot)
  const boardTickets = boardSnapshot?.projectId === projectId && boardSnapshot.board?.project.id === projectId
    && !boardSnapshot.error && boardSnapshot.tickets.every(ticket => ticket.projectId === projectId) ? boardSnapshot.tickets : undefined
  const tickets = boardTickets ?? initialTickets
  const [selectedEvidence, setSelectedEvidence] = useState<{ workId: string; source: WorkerEvidenceSource; acId: string } | null>(null)
  const [retry, setRetry] = useState(0)
  const retryCurrent = () => { setDetail(undefined); setTicketsView(undefined); setWorker(null); setControllerRequest(null); setSelectedEvidence(null); setRetry(value => value + 1) }
  useEffect(() => {
    let active = true
    setWorkspaceError(false)
    void props.readWorkspace().then(result => {
      if (active) {
        setWorkspace({ projects: result.projects, selected: result.selectedProjectId })
        // Consume the initialization handoff once, only after the authoritative registry confirms it.
        if (props.initialProjectId) {
          if (result.projects.some(project => project.id === props.initialProjectId)) {
            props.rememberProject(props.initialProjectId)
            props.rememberWork('')
            props.consumeInitialProject?.(props.initialProjectId)
          }
        }
      }
    }, () => { if (active) setWorkspaceError(true) })
    return () => { active = false }
  }, [props.readWorkspace, workspaceAttempt])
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
    return states?.length ? '执行单：' + [...new Set(states)].join('、') : WORK_STATUS_LABELS[work.status]
  }
  const selectedState = current?.work && stateOf(current.work)
  const isDraft = selectedState === 'draft'
  const activeWorker = controller && worker?.workId === selected ? worker : null
  const activeController = controller && controllerRequest?.workId === selected && controllerRequest.sessionId === controller
  const scopeNotice = controller && controllerScopeNotice?.workId === selected && controllerScopeNotice.sessionId === controller
  const activeEvidence = controller && selectedEvidence?.workId === selected ? selectedEvidence : null
  const directory = controller && directorySource?.workId === selected ? directorySource.source : undefined
  const viewingWorker = Boolean(activeWorker)
  const conversation = activeWorker?.sessionId ?? (activeController ? controller : null)
  // Native conversation is write-capable. Only an explicit current, authorized
  // controller request may mount it; historical and Worker views use evidence.
  const controlWork = current?.work
  const paused = tickets?.some(ticket => ticket.status === 'PAUSED' && ticket.links.some(link => link.kind === 'work' && link.id === selected))
  const prepareController = !viewingWorker && !!activeController && !!controlWork && !controlWork.archivedAt
    && !['completed', 'canceled', 'failed'].includes(controlWork.status) && (selectedState !== 'history' || paused)
  const triggerRef = useRef<HTMLElement | null>(null)
  const surfaceRef = useRef<HTMLElement | null>(null)
  const rememberTrigger = () => { triggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null }
  const showController = () => {
    if (!selected || !controller) return
    rememberTrigger()
    setMobileList(false)
    setWorker(null)
    setSelectedEvidence(null)
    setControllerRequest({ workId: selected, sessionId: controller })
    setMobileChat(true)
  }
  const focusReturn = useRef<{ trigger: HTMLElement | null } | null>(null)
  const closeConversation = () => {
    focusReturn.current = { trigger: triggerRef.current }
    triggerRef.current = null
    setWorker(null); setControllerRequest(null); setSelectedEvidence(null); setMobileChat(false)
  }
  useLayoutEffect(() => {
    const request = focusReturn.current
    if (!request) return
    focusReturn.current = null
    const trigger = request.trigger
    if (trigger?.isConnected && trigger.getClientRects().length) trigger.focus()
    else {
      const row = surfaceRef.current?.querySelector<HTMLElement>('.twb-progress-work[aria-current="true"]')
      const mode = surfaceRef.current?.querySelector<HTMLElement>('.twb-progress-context button[aria-pressed="true"]')
      if (row?.getClientRects().length) row.focus()
      else if (mode?.getClientRects().length) mode.focus()
    }
  })
  const row = (work: Work) => <button className="twb-progress-work" key={work.workId} type="button" aria-current={selected === work.workId ? 'true' : undefined} onClick={() => select(work.workId)} title={work.title}><span>{work.title}</span><small>{labelOf(work)}</small></button>
  const select = (id: string) => {
    setMobileList(false)
    setMobileChat(false)
    if (id === workId) return
    setDetail(undefined)
    triggerRef.current = null
    setWorker(null)
    setControllerRequest(null)
    setControllerScopeNotice(null)
    setSelectedEvidence(null)
    setDirectorySource(undefined)
    setWorkId(id)
    props.rememberWork(id)
  }
  const [expanded, setExpanded] = useState(false)
  useEffect(() => { setExpanded(false) }, [projectId, selected, controller])
  const [mobileChat, setMobileChat] = useState(false)
  useEffect(() => { if (!controller) setMobileChat(false) }, [controller])
  const changeProject = (id: string) => {
    props.rememberProject(id); props.rememberWorkspaceProject?.(id); setRequestedProject(id); setQuery(''); setRequest({}); setWorkId(''); setDetail(undefined); setWorker(null); setControllerRequest(null); setControllerScopeNotice(null); setSelectedEvidence(null); setDirectorySource(undefined); setMobileList(true); setMobileChat(false); props.rememberWork('')
  }
  // Never interpret an unknown/missing scope or a filtered/partial list as a
  // verified empty queue. No unscoped query, model dispatch or stale retention.
  if (handoffMissing) return <section className="twb-progress twb-progress-entry" aria-label="项目推进"><section className="twb-progress-entry-main" role="status"><h2>新项目列表尚未同步</h2><p>初始化已经登记成功，正在等待项目列表刷新，暂不显示旧项目。</p><button type="button" className="twb-primary" onClick={() => setWorkspaceAttempt(value => value + 1)}>重新读取项目列表</button></section></section>
  const noProject = !!workspace && !projectId && !workspaceError
  const noWork = !!workspace && !!projectId && !workspaceError && !term && !!visibleList
    && !visibleList.loading && !visibleList.error && !visibleList.cursor && !rows.length && !current?.work
  if (workspace && (noProject || noWork)) {
    return <section ref={surfaceRef} className="twb-progress twb-progress-entry" aria-label="项目推进">
      <section className="twb-progress-entry-main" aria-label="项目推进起始页">
        <div className="twb-progress-entry-heading"><h1>项目推进</h1></div>
        {noWork && <label className="twb-progress-entry-project"><span>当前项目</span><select aria-label="当前项目" value={projectId} onChange={event => changeProject(event.target.value)}>
          {workspace.projects.map(project => <option value={project.id} key={project.id}>{project.name}</option>)}
        </select></label>}
        <h2>{noProject ? '还没有登记项目' : '当前项目还没有工作'}</h2>
        <p className="twb-progress-entry-copy">{noProject ? '先接入你的项目，就能在这里按工作查看目标、实际成果、验收依据和下一步。' : '从一个目标开始。创建工作后，这里会展示待你决定的事项、实际成果、验收依据和下一步。'}</p>
        <div className="twb-progress-entry-actions">
          {noProject ? <button type="button" className="twb-progress-entry-primary" onClick={props.openProjects}>新建或接入项目</button>
            : <button type="button" className="twb-progress-entry-primary" onClick={() => props.openWorkEntry(projectId)}>提出工作目标</button>}
          <button type="button" onClick={() => props.manageWork(undefined, projectId)}>查看全部工作</button>
        </div>
      </section>
      <aside className="twb-progress-list" aria-label="初始化历史">{props.initializations}</aside>
    </section>
  }
  return <section ref={surfaceRef} className="twb-progress" aria-label="项目推进" data-expanded={expanded && !!controller} data-pane={mobileList ? 'list' : mobileChat && controller ? 'chat' : 'board'}>
    <div className="twb-progress-context">
      {props.initialWorkId && <button type="button" onClick={props.openProjects}>← 返回项目总览</button>}
      <strong>{workspace?.projects.find(project => project.id === projectId)?.name || projectId || '未选择项目'}</strong>
      {selected && <span title={current?.work?.title || selected}>{current?.work ? workDisplayHeading(current.work.title, current.work.goal || current.work.title).title : rows.find(item => item.workId === selected)?.title || selected}</span>}
      {controller && <button type="button" className="twb-expand-chat" aria-pressed={expanded}
        onClick={() => setExpanded(value => !value)}>
        {expanded ? '恢复分栏' : viewingWorker ? '展开执行记录' : '展开证据与会话'}
      </button>}
      <div className="twb-switcher" role="group" aria-label="推进视图">
        <button type="button" className="twb-progress-list-switch" aria-pressed={mobileList} onClick={() => { setMobileList(true); setMobileChat(false) }}>工作列表</button>
        <button type="button" aria-pressed={!mobileList && !mobileChat} disabled={!workId} onClick={() => { setMobileList(false); setMobileChat(false) }}>流程看板</button>
        {controller && <button type="button" aria-pressed={!mobileList && mobileChat} onClick={() => { setMobileList(false); setMobileChat(true) }}>{viewingWorker ? '执行记录' : '证据与会话'}</button>}
      </div>
    </div>
    <aside className="twb-progress-list" aria-label="按项目查看工作">
      <header><h2>项目推进</h2><button type="button" onClick={() => props.manageWork(undefined, projectId)}>管理工作</button></header>
      {workspace && <select aria-label="当前项目" value={projectId} disabled={!workspace.projects.length} onChange={event => changeProject(event.target.value)}>
        {!workspace.projects.length && <option value="">暂无项目</option>}
        {workspace.projects.map(project => <option value={project.id} key={project.id}>{project.name}</option>)}
      </select>}
      {projectId && workspace?.projects.some(project => project.id === projectId) &&
        <button className="twb-progress-new-goal" type="button" onClick={() => props.openWorkEntry(projectId)}>＋ 提出工作目标</button>}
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
      {props.initializations}
    </aside>
    <div className="twb-progress-board" role="region" aria-label="当前工作流程">
      {isDraft && <p role="status">这是工作草稿，尚未创建执行单，也没有派工。</p>}
      {current && !current.work || ticketsReady && !tickets ? <p role="alert">{current && !current.work ? '工作详情读取失败。' : '执行状态读取失败。'}<button type="button" onClick={retryCurrent}>重试</button></p> : controller ? props.renderBoard(controller, (sessionId, source) => {
        if (!sessionId) return
        if (sessionId === controller) { showController(); return }
        rememberTrigger()
        setMobileList(false)
        setControllerRequest(null)
        setSelectedEvidence(null)
        setMobileChat(true)
        setWorker({ workId: selected, sessionId, source })
      }, () => {
        // A task/attempt switch must not expose the Work-level composer as
        // if it were a draft scoped to the newly selected ticket. Release
        // only the view reference; never mutate the native unsent draft.
        if (activeController && controller) setControllerScopeNotice({ workId: selected, sessionId: controller })
        setWorker(null)
        setSelectedEvidence(null)
        setControllerRequest(null)
        setMobileChat(false)
      }, (source, acId) => {
        rememberTrigger()
        setMobileList(false)
        setWorker(null)
        setControllerRequest(null)
        setSelectedEvidence({ workId: selected, source, acId })
        setMobileChat(true)
      }, source => {
        setDirectorySource(current => source ? { workId: selected, source } : current?.workId === selected ? undefined : current)
      }) : !selected || !current?.work || !ticketsReady ? <p role="status">{!workId ? '选择工作，查看流程与主控对话。' : '正在读取当前工作…'}</p>
        : <section className="twb-card"><p>{selectedState === 'history' ? '查看这项工作的已保存成果和验收记录。' : '未绑定主控。打开这项工作，核对目标后交给主控。'}</p><button type="button" className="twb-primary" onClick={() => props.manageWork(selected, projectId)}>打开当前工作详情</button></section>}
    </div>
    {controller && <aside className="twb-progress-chat" aria-label={viewingWorker ? '执行记录' : '当前工作证据与会话'} onKeyDown={event => {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing && (conversation || activeEvidence)) {
        event.preventDefault(); event.stopPropagation(); closeConversation()
      }
    }}>
      <header><h2>{viewingWorker ? '执行记录' : conversation ? '主控对话' : '工作证据'}</h2>{(conversation || activeEvidence) && <button type="button" onClick={closeConversation}>返回成果</button>}</header>
      {prepareController && conversation ? <div className="sa-chat-tab"><p className="twb-controller-scope-note">发送给当前工作的主控。发送前请核对草稿与引用。</p><PreparedWorkConversation key={selected + ':' + conversation} workId={selected} sessionId={conversation} {...props} /></div>
        : <section aria-label="只读工作记录" data-readonly-session={conversation ?? undefined}>
          {conversation ? <><p>{viewingWorker ? '执行会话仅供核对，不能在此发送消息。' : '历史工作只读，不能重新授权或发送消息。'}</p><p>会话编号：<code>{conversation}</code></p>{viewingWorker && activeWorker?.source && <ReadonlyWorkerRecord source={activeWorker.source} controllerSessionId={controller} sessionId={conversation} />}{viewingWorker && !activeWorker?.source && <p>尚无可核验的本次执行记录。</p>}</>
            : <>{scopeNotice && <p role="status">当前任务或执行批次已变更。未发送草稿属于原工作主控，请重新打开核对后再发送。</p>}{activeEvidence ? <AcceptanceRecord source={activeEvidence.source} controllerSessionId={controller} acId={activeEvidence.acId}/> : <p>选择验收项，查看对应依据。</p>}<button type="button" onClick={showController}>{selectedState === 'history' && !paused ? '查看历史主控记录' : '打开主控对话'}</button>{!activeEvidence && directory && <ExecutionDirectory source={directory} controllerSessionId={controller}/>}</>}
        </section>}
    </aside>}
  </section>
}
