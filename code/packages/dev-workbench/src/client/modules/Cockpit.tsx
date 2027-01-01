import type { WorkPage } from '../../shared/api.js'
import { ProjectHome } from './ProjectHome.js'
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowRight, Bot, Bug, FileText, ListChecks, Plus, RefreshCw, Search, Settings2, TriangleAlert } from 'lucide-react'
import type { AssetSummary, CockpitProjectRow, CockpitSummary, CockpitTodo, TaskView } from '../../shared/api.js'
import type { SectionId } from '../navigation.js'
import { Badge, Empty, Loading, Metric, Priority, Status, formatTime, statusTone, type ModuleProps, type Tone } from '../ui.js'
import { beginProjectReads, settleProjectRead, projectAttentionSnapshot, pendingTodos, unifiedAttentionTodos, readWorkAttentionPages, planAttentionState, TICKET_TODO_SOURCE, type ProjectReadState, type AttentionTodo, type WorkAttentionPage } from './collab.js'
import { value, errorText } from '../api.js'
import { workBelongsToProject } from '../../superagent/client/immersiveProjectScope.js'
import { createAgentCenterStore } from './agentCenter/agentCenterStore.js'
import { CurrentProjectOverview } from './CurrentProjectOverview.js'
import { runtimeOverviewTasks, type OverviewTaskGroup, type OverviewTaskGroups, type OverviewTaskRow } from './agentCenter/runtime-canvas-model.js'

/** 运行中的任务状态。 */
const ACTIVE = new Set(['queued', 'starting', 'running', 'cancelling'])
/** 待办来源对应的子页。 */
export const TODO_SECTION: Record<string, SectionId> = { feedback: 'feedback', defect: 'defects', proposal: 'proposals', cases: 'cases', ticket: 'cockpit' }
/** 待办来源对应的列表视图。 */
export const TODO_VIEW: Record<string, string> = { feedback: 'feedback', defect: 'defects', proposal: 'proposals', cases: 'functional', ticket: 'cockpit' }
const TODO_STATUS: Record<string, string> = { pending: '待处理', open: '待处理', new: '新建', reopened: '重新打开', draft: '草稿', accepted: '已采纳', 'in-progress': '处理中', confirmed: '已确认' }

function todoStatus(value: string): string { return TODO_STATUS[value.trim().toLowerCase()] || value || '未知状态' }

/** REQ-006：去处理的可测交互与禁用态渲染契约。 */
export async function openTicketTodo(todo: Pick<CockpitTodo,'projectId'|'id'>, deps: {
  accessible: (projectId: string) => boolean
  selectProject: (projectId: string) => Promise<unknown>
  open: (projectId: string, ticketId: string) => Promise<void>
  fail: (message: string) => void
}): Promise<void> {
  if (!deps.accessible(todo.projectId)) { deps.fail('该任务所属项目当前不可访问，可能已被移除或超出权限范围。'); return }
  await deps.selectProject(todo.projectId)
  if (!deps.accessible(todo.projectId)) { deps.fail("该任务所属项目已不可访问，请刷新后重试。"); return }
  await deps.open(todo.projectId, todo.id)
}

const assetActions: Record<CockpitTodo['source'], string> = {
  feedback: '查看问题', defect: '查看缺陷', proposal: '审阅方案', cases: '查看用例',
}

export function TicketTodoButton({ todo, accessible, refreshing = false, onOpen }: {
  todo: AttentionTodo
  accessible: boolean
  refreshing?: boolean
  onOpen: () => void
}) {
  const action = todo.source === 'work' ? todo.actionLabel || '查看工作' : todo.source === TICKET_TODO_SOURCE ? todo.actionLabel || '查看任务' : assetActions[todo.source] || '查看来源'
  return <div className="twb-todo-action">
    <button type="button" disabled={!accessible} aria-disabled={refreshing || undefined} aria-label={`${action}：${todo.title || todo.id}`} onClick={() => { if (!refreshing) onOpen() }}>{action}</button>
    {!accessible && <small>所属项目不可访问</small>}
    {accessible && refreshing && <small>正在重新核对</small>}
  </div>
}

/** 来源缺失时显示「暂不可用」。 */
function Unknown({ title }: { title?: string }) { return <span className="twb-muted" title={title}>暂不可用</span> }

function metricTone(value: number | null | undefined, tone: Tone): Tone { return value === null || value === undefined ? 'gray' : value > 0 ? tone : 'gray' }

function progressCell(summary: AssetSummary | null, open: (destination: SectionId) => void, enabled: boolean): React.ReactNode {
  if (!summary) return <span className="twb-muted">项目数据读取失败，进度未知</span>
  const covered = Math.max(0, Math.min(summary.coveredRequirements, summary.requirements))
  return <div className="twb-project-digest" aria-label="项目摘要">
    <button type="button" disabled={!enabled} title="需求覆盖（基线口径，草稿不计入）" aria-label={`需求覆盖（基线口径，草稿不计入）：${summary.requirements ? covered + ' / ' + summary.requirements : '暂无基线'}`} onClick={() => open('requirements')}>
      <span>需求覆盖</span><strong>{summary.requirements ? covered + ' / ' + summary.requirements : '暂无基线'}</strong>
      {summary.requirements > 0 && <progress aria-label="基线需求覆盖（不含草稿）" value={covered} max={summary.requirements} />}
    </button>
    <button type="button" disabled={!enabled} onClick={() => open('cases')}>
      <span>功能用例</span><strong>{summary.functionalCases} 条</strong>
      <small>{summary.pendingReviews === undefined ? '评审状态未读取' : summary.pendingReviews + ' 条待评审'}</small>
    </button>
    <button type="button" disabled={!enabled} onClick={() => open('defects')}>
      <span>未关闭缺陷</span><strong>{summary.openDefects} 个</strong>
      {summary.highRiskUncovered > 0 && <small>{summary.highRiskUncovered} 条高风险需求未覆盖</small>}
    </button>
  </div>
}

function riskCell(project: CockpitProjectRow): React.ReactNode {
  return <div className="twb-flags">
    {!project.summary ? (project.errors.length
      ? <div className="twb-cockpit-errors">{project.errors.map((message, index) => <small className="twb-tone-amber" key={index}>{message}</small>)}</div>
      : <Unknown />) : project.risks.length
      ? project.risks.map((risk, index) => <Badge key={index} tone="amber"><TriangleAlert size={12} />{risk}</Badge>)
      : <span className="twb-muted">无已知风险</span>}
    {/* 数据提示要能展开看到原文：只计数等于死数字，读屏和鼠标都拿不到内容。 */}
    {!!project.warnings.length && <details className="twb-asset-warnings"><summary title={project.warnings.join('；')}>{project.warnings.length} 条数据提示</summary>{project.warnings.map((message, index) => <p key={index}>{message}</p>)}</details>}
  </div>
}

/** 角色只做默认过滤，不构成权限：任何角色都能打开全部记录。 */
export type Role = 'all' | 'product' | 'dev' | 'qa' | 'delivery'
export const ROLE_LABELS: Record<Role, string> = { all: '全部', product: '产品', dev: '研发', qa: '测试', delivery: '交付' }
const ROLE_SOURCES: Record<Role, readonly string[]> = { all: [], product: ['feedback'], dev: ['proposal'], qa: ['defect', 'cases'], delivery: [] }
const ROLE_KEY = 'dsh.workbench.cockpit.role'

export function isRole(value: string | null | undefined): value is Role { return value === 'all' || value === 'product' || value === 'dev' || value === 'qa' || value === 'delivery' }

/** 读上次选的角色；localStorage 不可用时退回「全部」，不影响页面。 */
export function readRole(): Role {
  try { const value = globalThis.localStorage?.getItem(ROLE_KEY); return isRole(value) ? value : 'all' } catch { return 'all' }
}

export function writeRole(role: Role): void {
  try { globalThis.localStorage?.setItem(ROLE_KEY, role) } catch { /* 无痕模式或禁用存储时只是不记住，不影响筛选 */ }
}

/** 按角色过滤待办来源；交付没有独立来源，返回空数组由页面说明原因。 */
export function todosForRole(todos: readonly CockpitTodo[], role: Role): readonly CockpitTodo[] {
  if (role === 'all') return todos
  const sources = ROLE_SOURCES[role]
  return todos.filter(todo => String(todo.source) === TICKET_TODO_SOURCE || sources.includes(todo.source))
}

/** 「我负责的」三张卡的取值口径：没有独立台账的指标不回退到别的角色数据。 */
function roleMetrics(summary: CockpitSummary | undefined, role: Role): { label: string; value: number | null | undefined; note: string; tone: Tone }[] {
  const value = (key: keyof CockpitSummary): number | null | undefined => summary?.[key] as number | null | undefined
  if (role === 'product') return [
    { label: '基线需求', value: value('requirements'), note: '草稿不计入', tone: 'blue' },
    { label: '待处理问题', value: value('openFeedback'), note: '等你判断或排期', tone: 'amber' },
    { label: '高风险未覆盖', value: value('highRiskUncovered'), note: '需要补需求或用例', tone: 'red' },
  ]
  if (role === 'dev') return [
    { label: '待处理方案', value: value('openProposals'), note: '等你评审或定稿', tone: 'amber' },
    { label: '未关闭缺陷', value: value('openDefects'), note: '影响开发范围', tone: 'red' },
    { label: '高风险未覆盖', value: value('highRiskUncovered'), note: '设计前就要对齐', tone: 'amber' },
  ]
  if (role === 'qa') return [
    { label: '待评审用例', value: value('pendingReviews'), note: '等你确认', tone: 'amber' },
    { label: '未关闭缺陷', value: value('openDefects'), note: '待回归或修复', tone: 'red' },
    { label: '高风险未覆盖', value: value('highRiskUncovered'), note: '用例缺口', tone: 'red' },
  ]
  if (role === 'delivery') return [
    { label: '未关闭缺陷', value: value('openDefects'), note: '上线前的回归风险', tone: 'red' },
    { label: '高风险未覆盖', value: value('highRiskUncovered'), note: '决定是否放行', tone: 'amber' },
    { label: '待处理事项', value: value('pending'), note: '含其他域未收口的事', tone: 'amber' },
  ]
  return [
    { label: '基线需求', value: value('requirements'), note: '草稿不计入', tone: 'blue' },
    { label: '功能用例', value: value('functionalCases'), note: '已落盘', tone: 'blue' },
    { label: '未关闭缺陷', value: value('openDefects'), note: '全部项目合计', tone: 'red' },
  ]
}

/** From either overview or My Work, select the exact owning project before opening the record. */
function openCockpitTodo(todo: AttentionTodo, {store,navigate,services}: Pick<ModuleProps,'store'|'navigate'|'services'>): void {
    const accessible = (projectId: string) => !!store.getSnapshot().workspace?.projects.some(project => project.id === projectId)
    const superagentProjects = services?.superagentProject
    if (todo.source === 'work') {
      if (!accessible(todo.projectId)) { store.fail('该工作所属项目当前不可访问。'); return }
      const workspaceRoot=store.getSnapshot().workspace?.workspaceRoot
      const owningPath=store.getSnapshot().workspace?.projects.find(project=>project.id===todo.projectId)?.path
      void (async()=>{
        try{
          await store.selectProject(todo.projectId)
          const same=()=>store.getSnapshot().filters.projectId===todo.projectId&&accessible(todo.projectId)&&store.getSnapshot().workspace?.workspaceRoot===workspaceRoot&&store.getSnapshot().workspace?.projects.find(project=>project.id===todo.projectId)?.path===owningPath
          if(!same()){store.fail('项目已变化，请重新选择待办。');return}
          const work=await value(store.api.getWork(todo.id))
          if(!same()||!work||work.workId!==todo.id||!workBelongsToProject(work,todo.projectId)){store.fail('工作归属已变化，请重新汇总。');return}
          if(work.revision!==todo.workRevision){store.fail('工作版本已更新，请重新汇总后核对。');return}
          if(todo.planTarget&&planAttentionState(work,todo.planTarget)!=='current'){store.fail('计划版本已更新，请重新汇总后核对。');return}
          store.setViewFilter('work-center',{query:work.workId,module:todo.planTarget?JSON.stringify(todo.planTarget):''})
          navigate('work-center')
        }catch(error){store.fail(errorText(error))}
      })()
      return
    }
    if (String(todo.source) === TICKET_TODO_SOURCE) {
      if (!superagentProjects) { store.fail('任务服务暂不可用，无法打开看板。'); return }
      void openTicketTodo(todo, {
        accessible: id => !!store.getSnapshot().workspace?.projects.some(project => project.id === id),
        selectProject: id => store.selectProject(id),
        open: async (projectId, ticketId) => {
          if (store.getSnapshot().filters.projectId !== projectId) { store.fail('项目切换未完成，请重试。'); return }
          store.openAgentCenter(projectId, ticketId)
          navigate('agent-center')
        },
        fail: message => store.fail(message),
      })
      return
    }
    const section = TODO_SECTION[todo.source]
    const view = TODO_VIEW[todo.source]
    if (!section || !view) { store.fail(`暂不支持从待我决定打开来源为「${todo.sourceLabel || todo.source}」的事项。`); return }
    if (!accessible(todo.projectId)) { store.fail('该事项所属项目当前不可访问，可能已被移除或超出权限范围。'); return }
    void store.selectProject(todo.projectId).then(() => {
      const snapshot = store.getSnapshot()
      if (snapshot.filters.projectId !== todo.projectId || !snapshot.workspace?.projects.some(project => project.id === todo.projectId)) {
        store.fail('项目已变化或不可访问，请重新选择待办。')
        return
      }
      if (todo.source === 'cases') { store.setCaseTab('functional'); store.setViewFilter(view, { query: '', module: '', status: 'pending-review', priority: '' }) }
      else store.setViewFilter(view, { query: todo.id, module: '', status: '', priority: '' })
      navigate(section)
    })
}

function boundedAttentionRead<T>(read:()=>Promise<T>):Promise<T> {
  let timer:ReturnType<typeof setTimeout>|undefined
  return Promise.race([Promise.resolve().then(read),new Promise<T>((_,reject)=>{timer=setTimeout(()=>reject(new Error('读取超时，请重试')),10000)})]).finally(()=>clearTimeout(timer))
}
function distinctAttentionRows(rows:readonly AttentionTodo[]):AttentionTodo[]{
  return Array.from(new Map(rows.map(todo=>[JSON.stringify([todo.projectId,todo.source,todo.id]),todo])).values())
}

/** Both overview and My Work use one read/aggregation contract; only mounted page polls. */
function useUnifiedAttention(store: ModuleProps['store'],state: ModuleProps['state'],services?: ModuleProps['services'], focus?:{id:string;name:string;path:string}, firstPage?:()=>Promise<WorkPage>) {
  const cockpit=state.cockpit
  const projects=focus?[{...focus,pending:cockpit?.projects.find(row=>row.id===focus.id)?.pending}]:cockpit?.projects??[]
  const [ticketRead, setTicketRead] = useState<ProjectReadState>()
  const [workRead,setWorkRead]=useState<{scope:string;generation:number;projects:Record<string,{status:'loading'|'ready';data?:WorkAttentionPage;lastKnown?:WorkAttentionPage}>}>()
  const [ticketRefresh, refreshTickets] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  const superagentProjects = services?.superagentProject
  const generation = useRef(0)
  const pendingReads = useRef(0)
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== 'visible') return
      setNow(Date.now())
      if (!pendingReads.current) refreshTickets(value=>value+1)
    }
    const timer = window.setInterval(refresh, 30000)
    document.addEventListener('visibilitychange',refresh)
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange',refresh) }
  }, [])
  const scope = JSON.stringify([state.workspace?.workspaceRoot ?? '', projects.map(project=>[project.id,project.path]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])))])
  const ticketReadKey = JSON.stringify([scope,focus?'focused':cockpit?.generatedAt ?? '',ticketRefresh])
  const ticketAvailable = !!superagentProjects?.workflow
  const workAvailable = typeof store.api?.listWorkPage === 'function'
  const workProjects = workAvailable && workRead?.scope===scope ? workRead.projects : {}
  const workUnknown = projects.filter(project=>workProjects[project.id]?.status!=='ready'||!workProjects[project.id]?.data?.complete).map(project=>project.id)
  const workLoading = workAvailable && projects.some(project=>workProjects[project.id]?.status!=='ready')
  const workReady = !projects.length || (workAvailable && workUnknown.length===0)
  const scopedWorks = Object.entries(workProjects).flatMap(([projectId,item])=>item.status==='ready'?(item.data?.items??[]).map(work=>({projectId,work})):[])

  const read = ticketRead?.scope === scope && ticketAvailable ? ticketRead : beginProjectReads(undefined,scope,projects.map(project=>project.id),0)
  const projection = projectAttentionSnapshot(read)
  const ticketReady = projects.length === 0 || (ticketAvailable && projection.complete)
  const ticketError = ticketAvailable && projection.errors.length > 0
  const ticketLoading = !ticketReady && ticketAvailable && Object.values(read.projects).some(item=>item.status==='loading')
  useEffect(() => {
    if ((!ticketAvailable && !workAvailable) || (!cockpit && !focus) || !projects.length) return
    const current = ++generation.current
    const ids = projects.map(project=>project.id)
    let cancelled = false
    pendingReads.current = ids.length*((ticketAvailable?1:0)+(workAvailable?1:0))
    if(ticketAvailable)setTicketRead(previous=>beginProjectReads(previous,scope,ids,current))
    if(workAvailable)setWorkRead(previous=>({scope,generation:current,projects:Object.fromEntries(ids.map(id=>{
      const old=previous?.scope===scope?previous.projects[id]:undefined
      return [id,{status:'loading' as const,lastKnown:old?.data??old?.lastKnown}]
    }))}))
    for (const projectId of ids) {
      if(ticketAvailable)void boundedAttentionRead(()=>superagentProjects!.workflow!(projectId)).then(rows=>{
        if (!cancelled) setTicketRead(previous=>previous ? settleProjectRead(previous,scope,current,projectId,{rows}) : previous)
      }, error=>{
        if (!cancelled) setTicketRead(previous=>previous ? settleProjectRead(previous,scope,current,projectId,{error:error instanceof Error ? error.message : String(error)}) : previous)
      }).finally(()=>{if(!cancelled) pendingReads.current=Math.max(0,pendingReads.current-1)})
      if(workAvailable)void readWorkAttentionPages(projectId,request=>!request.cursor && firstPage ? firstPage() : boundedAttentionRead(()=>value(store.api.listWorkPage(request)))).then(data=>{
        if(!cancelled)setWorkRead(previous=>previous?.scope===scope&&previous.generation===current?
          {...previous,projects:{...previous.projects,[projectId]:{status:'ready',data,lastKnown:data.complete?data:previous.projects[projectId]?.lastKnown}}}:previous)
      }).finally(()=>{if(!cancelled)pendingReads.current=Math.max(0,pendingReads.current-1)})
    }
    return () => { cancelled=true; pendingReads.current=0 }
  }, [ticketReadKey,superagentProjects,workAvailable,store])
  const ticketTodos = useMemo(() => unifiedAttentionTodos(projection.rows,scopedWorks,now,id=>projects.find(project=>project.id===id)?.name||id),[ticketRead,workRead,scope,ticketAvailable,workAvailable,now,projects])
  const refreshingIds = new Set(projects.filter(project=>(ticketAvailable&&read.projects[project.id]?.status==='loading')||(workAvailable&&workProjects[project.id]?.status==='loading')).map(project=>project.id))
  const displayTickets = Object.entries(read.projects).flatMap(([id,item])=>refreshingIds.has(id)&&item.lastKnown.length?item.lastKnown: ['ready','partial'].includes(item.status)?item.rows:[])
  const displayWorks = Object.entries(workProjects).flatMap(([projectId,item])=>{
    const page=refreshingIds.has(projectId)?item.lastKnown??item.data:item.status==='ready'?item.data:undefined
    return (page?.items??[]).map(work=>({projectId,work}))
  })
  const displayTicketTodos = unifiedAttentionTodos(displayTickets,displayWorks,now,id=>projects.find(project=>project.id===id)?.name||id)

  const attentionReady=ticketReady&&workReady&&Boolean(cockpit&&!cockpit.errors.length&&!cockpit.ignoredProjectIds.length&&projects.every(project=>Number.isInteger(project.pending)))
  const staleTicketTodos = pendingTodos(projection.staleRows,now,id=>projects.find(project=>project.id===id)?.name || id)
  const knownProjectIds=projects.filter(project=>ticketAvailable&&read.projects[project.id]?.status==='ready'&&workAvailable&&workProjects[project.id]?.status==='ready'&&workProjects[project.id]?.data?.complete).map(project=>project.id)
  return { scope,displayTicketTodos,refreshingIds,ticketTodos,staleTicketTodos,attentionReady,ticketReady,ticketError,ticketLoading,ticketAvailable,projection,workReady,workAvailable,workLoading,workUnknown,knownProjectIds,refreshTickets }
}

/** 待我决定：先回答「现在要做什么」，再给正在跑的任务与角色指标。 */
function MyWork({ store, state, navigate, services }: Pick<ModuleProps, 'store' | 'state' | 'navigate' | 'services'>) {
  const [role, setRole] = useState<Role>(readRole)
  useEffect(() => { if (!store.getSnapshot().cockpit) void store.loadCockpit() }, [store])
  useEffect(() => { if (!store.getSnapshot().tasks) void store.loadTasks() }, [store])
  const cockpit = state.cockpit
  const summary = cockpit?.summary
  const projects = cockpit?.projects || []
  const tasks = state.tasks
  const loading = state.loading.includes('cockpit')
  const taskLoading = state.loading.includes('tasks')
  const accessible = (projectId: string): boolean => !!state.workspace?.projects.some(project => project.id === projectId)
  const {scope,displayTicketTodos,refreshingIds,ticketTodos,staleTicketTodos,attentionReady,ticketReady,ticketError,ticketLoading,ticketAvailable,projection,workReady,workAvailable,workLoading,workUnknown,knownProjectIds,refreshTickets}=useUnifiedAttention(store,state,services)
  const mine = distinctAttentionRows([...todosForRole(cockpit?.todos || [], role), ...displayTicketTodos.filter(todo=>accessible(todo.projectId))])
  const [deferred,setDeferred]=useState<{scope:string;keys:Set<string>}>({scope:'',keys:new Set()})
  const isDeferred=(todo:AttentionTodo)=>Boolean(todo.deferKey&&deferred.scope===scope&&deferred.keys.has(todo.deferKey))
  const deferredRows=mine.filter(isDeferred)
  const activeMine=mine.filter(todo=>!isDeferred(todo))
  const deferTodo=(todo:AttentionTodo)=>{if(todo.deferKey&&knownProjectIds.includes(todo.projectId)&&!refreshingIds.has(todo.projectId)&&accessible(todo.projectId))setDeferred(previous=>({scope,keys:new Set([...(previous.scope===scope?previous.keys:[]),todo.deferKey!])}))}
  const restoreTodo=(todo:AttentionTodo)=>setDeferred(previous=>({scope,keys:new Set([...previous.keys].filter(key=>key!==todo.deferKey))}))
  const seen=useRef<{scope:string;projects:Map<string,Set<string>>}|undefined>(undefined)
  const knownKey=JSON.stringify([...knownProjectIds].sort())
  const [attentionUpdate,setAttentionUpdate]=useState<{scope:string;count:number}>()
  useEffect(()=>{
    // Independently verified projects can notify even if a neighbor is down.
    if(seen.current?.scope!==scope){
      seen.current={scope,projects:new Map()};setAttentionUpdate(undefined)
      setDeferred({scope,keys:new Set()})
    }
    const known=JSON.parse(knownKey) as string[]
    let addedCount=0
    for(const projectId of known){
      const versions=new Set(ticketTodos.flatMap(todo=>todo.projectId===projectId&&todo.attentionVersion?[JSON.stringify([todo.source,todo.id,todo.attentionVersion])]:[]))
      const previous=seen.current.projects.get(projectId)
      if(!previous){seen.current.projects.set(projectId,versions);continue}
      const added=[...versions].filter(key=>!previous.has(key))
      addedCount+=added.length;added.forEach(key=>previous.add(key))
      while(previous.size>4096)previous.delete(previous.values().next().value!)
    }
    if(addedCount)setAttentionUpdate({scope,count:addedCount})
    // Unknown reads never authorize a new deferral. Known changed requests
    // invalidate it; a return to the original version requires a new choice.
    const liveKeys=new Set(ticketTodos.flatMap(todo=>todo.deferKey?[todo.deferKey]:[]))
    setDeferred(previous=>{
      if(previous.scope!==scope)return previous
      const keys=new Set([...previous.keys].filter(key=>!known.includes(JSON.parse(key)[0])||liveKeys.has(key)))
      return keys.size===previous.keys.size?previous:{scope,keys}
    })
  },[knownKey,ticketTodos,scope])
  // 首页只给最靠前的五条：再多就变成第二张台账表，用户又要在列表里找重点。
  const [showAll, setShowAll] = useState(false)
  const groups = [
    { label: '需决策', rows: activeMine.filter(item => !['等你启动', '等你恢复','异常与恢复'].includes(item.module || '') && !['FAILED', 'BLOCKED', 'PAUSED'].includes(item.status)) },
    { label: '待启动', rows: activeMine.filter(item => item.module === '等你启动' && !['FAILED', 'BLOCKED', 'PAUSED'].includes(item.status)) },
    { label: '异常与恢复', rows: activeMine.filter(item => ['等你恢复','异常与恢复'].includes(item.module) || ['FAILED', 'BLOCKED', 'PAUSED'].includes(item.status)) },
  ]
  const runningAll = (tasks || []).filter(task => ACTIVE.has(task.status))
  const running = runningAll.slice(0,5)
  const projectName = (projectId: string): string => state.workspace?.projects.find(project => project.id === projectId)?.name || projects.find(project => project.id === projectId)?.name || projectId

  const openTodo = (todo: AttentionTodo) => openCockpitTodo(todo, { store, navigate, services })

  const reload = (): void => {
    if (loading) return
    const previousGeneratedAt = cockpit?.generatedAt
    void store.loadCockpit().then(() => {
      if (store.getSnapshot().cockpit?.generatedAt === previousGeneratedAt) refreshTickets(value => value + 1)
    })
    if (!tasks || taskLoading === false) void store.loadTasks(true)
  }

  return <div className="twb-module twb-cockpit">
    {/* 页头已经有标题与副标题，这里只放角色筛选与项目动作，避免同一屏出现两次「我的工作」。 */}
    <section className="twb-project-overview" aria-label="待我决定">
      <div className="twb-section-head">
        <label className="twb-inline-actions twb-cockpit-role-filter"><span>工作类别</span>
          <select aria-label="按工作类别筛选" value={role} onChange={event => { const next = event.target.value as Role; setRole(next); writeRole(next) }}>
            {(Object.keys(ROLE_LABELS) as Role[]).map(item => <option key={item} value={item}>{ROLE_LABELS[item]}</option>)}
          </select>
        </label>
        <details className="twb-more"><summary>更多</summary><div className="twb-more-menu"><button onClick={() => store.openProjectInit()}><Plus size={14} />新建 / 接入项目</button><button onClick={() => navigate('config')}><Settings2 size={14} />项目设置</button></div></details>
      </div>
    </section>

    {!cockpit
      ? <section className="twb-card">{loading ? <Loading label="正在汇总可访问项目…" /> : <Empty title="未能读取全局概览" action={<button onClick={() => { void store.loadCockpit() }}>重试汇总</button>}><p>{state.error ? '读取失败，请重试。' : '请先在项目配置中选择项目数据目录。'}</p></Empty>}</section>
      : <>
        {!!cockpit.errors.length && <div className="twb-alert" role="alert"><strong>部分项目无法读取</strong><span>{cockpit.errors.join('；')}</span><button aria-label="重新汇总" onClick={reload}>重试</button></div>}
        {ticketError && <div className="twb-alert" role="alert"><strong>部分任务快照读取失败</strong><span>{projection.errors.map(item=>projectName(item.id)).join('、')}：状态待同步；其他项目仍可处理。</span><button aria-label="重试任务快照" onClick={reload}>重试</button></div>}
        {!!cockpit.warnings.length && <details className="twb-asset-warnings"><summary>概览提示 ({cockpit.warnings.length})</summary>{cockpit.warnings.map((message, index) => <p key={index}>{message}</p>)}</details>}
        {!!cockpit.ignoredProjectIds.length && <details className="twb-asset-warnings"><summary>已跳过部分无法访问的项目</summary><code>{cockpit.ignoredProjectIds.join('、')}</code></details>}

        <section className="twb-card" aria-label="等我决定">
          <div className="twb-section-head">
            <div><h2>待处理事项 <span className="twb-muted">({attentionReady ? mine.length : `已读取 ${mine.length}`})</span></h2></div>
            <div className="twb-flags"><span className="twb-muted">数据更新 {formatTime(cockpit.generatedAt)}</span><button disabled={loading} aria-busy={loading || undefined} onClick={reload}><RefreshCw size={14} className={loading ? 'twb-spin' : undefined} />{loading ? '正在汇总…' : '重新汇总'}</button></div>
          </div>
          {attentionUpdate?.scope===scope && <p className="twb-muted" role="status" data-attention-update>{attentionUpdate.count} 项待处理事项新增或版本发生变化。</p>}
          {!ticketReady && (ticketLoading || !ticketAvailable) && <p className="twb-muted" role="status">{ticketLoading ? '正在读取任务单…' : '任务单服务暂不可用，仅显示已读取资产事项。'}</p>}
          {!workReady && <p className="twb-muted" role="status">{!workAvailable?'工作计划服务暂不可用。':workLoading?'正在读取工作与计划…':`工作与计划部分未核实：${workUnknown.map(projectName).join('、')}`}</p>}
          {staleTicketTodos.length > 0 && <details className="twb-asset-warnings"><summary>上次已读取、当前待同步（{staleTicketTodos.length}）</summary>{staleTicketTodos.map(item=><p key={JSON.stringify([item.projectId,item.id])}>{projectName(item.projectId)} · {item.title} · 需重新核实</p>)}</details>}
          {!attentionReady && !mine.length ? null : role === 'delivery' && !mine.length
            ? <Empty title="交付角色没有独立待办来源" action={<button onClick={() => navigate('projects')}>看项目总览的风险</button>}><p>上线前要看的未关闭缺陷与高风险未覆盖在「项目总览」的风险列；代码变更在「交付」域。</p></Empty>
            : !mine.length
              ? <Empty title={role === 'all' ? '目前没有待处理事项' : `没有属于「${ROLE_LABELS[role]}」的待处理事项`}><p>当前没有需要处理的问题、缺陷、方案或待评审用例。</p></Empty>
              : <>
                {groups.filter(group => group.rows.length).map(group => <section className="twb-todo-group" key={group.label}>
                <h3>{group.label} · {group.rows.length}</h3>
                <ul className="twb-action-list">{(showAll ? group.rows : group.rows.filter((todo,index)=>index<5||todo.critical||['P0','P1','urgent','high'].includes(todo.priority))).map(todo => <li key={`${todo.projectId}:${todo.source}:${todo.id}`}>
                  <div className="twb-action-main">
                    <div className="twb-action-title"><strong>{todo.title || '未命名事项'}</strong><Badge tone="gray">{todo.sourceLabel || todo.source}</Badge>{todo.priority ? <Priority value={todo.priority} /> : null}</div>
                    <div className="twb-action-meta"><span>{projectName(todo.projectId)}</span>{todo.source==='work' && todo.reasons?.length ? <span>{todo.reasons.join(' · ')}</span> : todo.module && <span>{todo.module}</span>}<span>{todo.source === 'work' ? <Status value={todo.status} namespace="work" /> : todo.source === TICKET_TODO_SOURCE ? <Status value={todo.status} namespace="ticket" /> : <Badge tone={statusTone(todo.status)}>{todoStatus(todo.status)}</Badge>}</span>{todo.dueAt && <span className="twb-source">截止：{formatTime(todo.dueAt)}</span>}{todo.at && <span className="twb-source">{todo.atLabel ? `${todo.atLabel} ` : ''}{todo.at}</span>}</div>
                  </div>
                  <div className="twb-attention-actions"><TicketTodoButton todo={todo} accessible={accessible(todo.projectId)} refreshing={refreshingIds.has(todo.projectId)&&['ticket','work'].includes(todo.source)} onOpen={() => openTodo(todo)} />
                  {todo.deferKey && knownProjectIds.includes(todo.projectId) && !refreshingIds.has(todo.projectId) && <button type="button" aria-label={`稍后处理：${todo.title}`} onClick={()=>deferTodo(todo)}>稍后</button>}</div>
                </li>)}</ul>
                </section>)}
                {deferredRows.length>0 && <details className="twb-deferred-attention"><summary>稍后处理 ({deferredRows.length}) · 本次页面</summary><ul className="twb-action-list">{deferredRows.map(todo=><li key={todo.deferKey}><strong>{todo.title}</strong><button type="button" onClick={()=>restoreTodo(todo)}>恢复显示</button></li>)}</ul></details>}
                {groups.some(group => group.rows.some((todo,index)=>index>=5&&!todo.critical&&!['P0','P1','urgent','high'].includes(todo.priority))) && <button type="button" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>{showAll ? '收起待办' : '展开全部待办'}</button>}
              </>}
        </section>

        <details className="twb-card twb-running-summary" aria-label="正在跑">
          <summary>正在跑 · {tasks === undefined ? '待确认' : runningAll.length}</summary>
          <div className="twb-section-head">
            <div><h2><Bot size={18} />正在跑 ({runningAll.length})</h2></div>
            <div className="twb-flags"><button disabled={taskLoading} aria-busy={taskLoading || undefined} onClick={() => { void store.loadTasks(true) }}><RefreshCw size={14} className={taskLoading ? 'twb-spin' : undefined} />{taskLoading ? '正在读取…' : '刷新任务'}</button><button onClick={() => navigate('records')}>全部执行记录</button></div>
          </div>
          {tasks === undefined
            ? <p className="twb-muted">{taskLoading ? '正在读取任务…' : '执行记录暂不可用，请重试。'}</p>
            : !running.length
              ? <Empty title="没有正在跑的 Agent 任务"><p>从「测试执行」或「工作任务」发起任务后，可在这里看进度。</p></Empty>
              : <div className="twb-table-scroll"><table><thead><tr><th>任务</th><th>项目</th><th>状态</th><th>操作</th></tr></thead><tbody>{running.map((task: TaskView) => <tr key={task.taskId}>
                <td><strong>{task.suite || 'Agent 任务'}</strong><small className="twb-muted">{task.env}</small></td>
                <td>{projectName(task.projectId)}</td>
                <td><Status value={task.status} namespace="execution" /></td>
                <td><button aria-label={`查看执行记录：${task.suite || task.taskId}`} onClick={() => navigate('records')}>查看</button></td>
              </tr>)}</tbody></table></div>}
        </details>

        <details className="twb-card twb-role-summary" aria-label="我负责的"><summary>我负责的 · {ROLE_LABELS[role]}</summary>
          <section className="twb-overview">{roleMetrics(summary, role).map(item => <Metric key={item.label} label={item.label} value={item.value === null || item.value === undefined ? <Unknown /> : item.value} note={item.note} tone={metricTone(item.value, item.tone)} />)}</section>
        </details>
      </>}
  </div>
}

const OVERVIEW_TASK_GROUPS = [
  { key: 'running', label: '进行中', action: '查看进行中任务单' },
  { key: 'queued', label: '排队中', action: '查看排队任务单' },
  { key: 'completed', label: '已完成', action: '查看已完成任务单' },
] as const

function OverviewTaskPanel({ groups, loading, projectName, onOpen, onAll }: {
  groups: OverviewTaskGroups | null; loading: boolean; projectName: (id: string) => string
  onOpen: (row: OverviewTaskRow) => void; onAll: () => void
}) {
  const [choice, setChoice] = useState<OverviewTaskGroup>()
  const selected = choice ?? OVERVIEW_TASK_GROUPS.find(item => groups?.[item.key].length)?.key ?? 'running'
  const rows = groups?.[selected] ?? []
  return <section className="twb-card twb-overview-task-panel" aria-label="概览任务单">
    <div className="twb-section-head"><h2>任务单</h2><button type="button" aria-label="查看运行总览" onClick={onAll}>全部任务单 <ArrowRight size={14} aria-hidden /></button></div>
    <div className="twb-prototype-overview-metrics" aria-label="全局指标" role="group">
      {OVERVIEW_TASK_GROUPS.map(item => <button key={item.key} type="button" aria-label={item.action} aria-pressed={selected === item.key} onClick={() => setChoice(item.key)}><span>{item.label}</span><strong>{groups ? groups[item.key].length : <Unknown title={item.key === 'completed' ? '任务单完成状态暂不可用' : '运行状态暂不可用'} />}</strong></button>)}
    </div>
    {!groups ? <p className="twb-muted twb-overview-task-empty" role="status">{loading ? '正在读取任务单…' : '运行状态暂不可用，请刷新重试。'}</p>
      : rows.length ? <ul className="twb-overview-task-rows">{rows.slice(0,5).map(row => {
        const { ticket, progress, activeAgent, queuePosition } = row.item
        const title = ticket.title || ticket.ticketId
        return <li key={JSON.stringify([row.projectId,ticket.ticketId])}><button type="button" data-overview-ticket={ticket.ticketId} aria-label={`查看任务：${title}`} aria-disabled={loading || undefined} onClick={() => { if (!loading) onOpen(row) }}>
          <span className="twb-overview-task-main"><strong>{title}</strong><small>{projectName(row.projectId)}{selected === 'running' && activeAgent?.name ? ` · ${activeAgent.name}` : ''}</small></span>
          <span className="twb-overview-task-meta">{selected === 'queued' && queuePosition !== undefined ? `排队第 ${queuePosition} 位` : selected === 'running' && progress?.total > 0 ? `${progress.passed}/${progress.total} 项通过` : formatTime(ticket.completedAt || ticket.updatedAt)}</span><ArrowRight size={15} aria-hidden />
        </button></li>
      })}</ul> : <p className="twb-muted twb-overview-task-empty">{selected === 'completed' ? '暂无已完成任务单' : selected === 'queued' ? '没有排队任务单' : '没有进行中的任务单'}</p>}
    {rows.length > 5 && <p className="twb-muted twb-overview-task-empty">显示最近 5 条，共 {rows.length} 条</p>}
  </section>
}

/** 项目总览：跨项目汇总。单项目细节从这一页下钻到项目档案。 */
export function ProjectOverview({ store, state, navigate, services, singleProject, openGoal, testing = false, releaseEnabled = false }: ModuleProps & { releaseEnabled?:boolean; openGoal?: (projectId:string,workId:string)=>void; singleProject?: boolean; testing?: boolean }) {
  const allProjects = singleProject && state.viewFilters?.['project-scope']?.query === 'all'
  const setAllProjects = (all:boolean) => { if(singleProject) store.setViewFilter('project-scope',{query:all?'all':''}) }
  const [query, setQuery] = useState('')
  useEffect(() => { if (!store.getSnapshot().cockpit) void store.loadCockpit() }, [store])
  const agentService = services?.agentCenter
  const workspaceRoot = state.workspace?.workspaceRoot
  const focus = singleProject && !allProjects ? state.workspace?.projects.find(row=>row.id===state.filters.projectId) : undefined
  const scopeKey = JSON.stringify([workspaceRoot,focus?.id,focus?.path])
  // 只合并同时在途的首屏读取，刷新和重试仍取最新结果。
  const firstPage = useMemo(()=>{
    if (!focus) return undefined
    let pending:Promise<WorkPage>|undefined
    return () => pending ??= boundedAttentionRead(()=>value(store.api.listWorkPage({
      projectId:focus.id,limit:100,includeArchived:false,
    }))).finally(()=>{ pending=undefined })
  },[scopeKey,store])
  const runtimeStore = useMemo(() => createAgentCenterStore(focus && agentService?.board ? {
    ...agentService,
    boards:async()=>{
      const board=await boundedAttentionRead(()=>agentService.board(focus.id,true))
      return [{project:focus,board,tasks:board.tasks??[]}]
    },
  } : agentService), [agentService, scopeKey,focus?.name])
  const getRuntime = useCallback(() => runtimeStore.snapshot(), [runtimeStore])
  const runtime = useSyncExternalStore(runtimeStore.subscribe, getRuntime, getRuntime)
  useEffect(() => {
    if (!workspaceRoot || !agentService) return
    void runtimeStore.connect()
    const refresh=()=>{ if(document.visibilityState==='visible') void runtimeStore.loadOverview() }
    const interval = setInterval(refresh, 15000)
    document.addEventListener('visibilitychange',refresh)
    return () => { clearInterval(interval); document.removeEventListener('visibilitychange',refresh); runtimeStore.dispose() }
  }, [workspaceRoot, agentService, runtimeStore])
  const cockpit = state.cockpit
  const projects = cockpit?.projects || []
  const loading = state.loading.includes('cockpit')
  const knownProjects = projects.filter(row => state.workspace?.projects.some(project => project.id === row.id))
  const readTasks = () => {
    const snapshot = runtimeStore.snapshot()
    if(focus) return snapshot.overviewUpdatedAt && !snapshot.overviewError && !snapshot.overviewStale ? runtimeOverviewTasks(snapshot.summaries,[focus.id]) : null
    return cockpit && !cockpit.errors.length && !cockpit.ignoredProjectIds.length && knownProjects.length === projects.length &&
      (!projects.length || (snapshot.overviewUpdatedAt && !snapshot.overviewError && !snapshot.overviewStale))
      ? runtimeOverviewTasks(snapshot.summaries, knownProjects.map(row => row.id)) : null
  }
  const taskGroups = readTasks()
  const attention=useUnifiedAttention(store,state,services,focus,firstPage)
  const overviewTodos:AttentionTodo[] = useMemo(() => {
    return distinctAttentionRows([...(cockpit?.todos??[]),...attention.ticketTodos])
  },[cockpit,attention.ticketTodos])
  const pendingByProject=new Map(projects.map(project=>[project.id,!Number.isInteger(project.pending)||!attention.knownProjectIds.includes(project.id)?null:overviewTodos.filter(todo=>todo.projectId===project.id).length]))
  const pending={byProject:pendingByProject,total:!attention.attentionReady||[...pendingByProject.values()].some(count=>count===null)?null:[...pendingByProject.values()].reduce<number>((sum,count)=>sum+(count??0),0)}
  const accessible = (projectId: string): boolean => !!state.workspace?.projects.some(project => project.id === projectId)
  const current = projects.find(project => project.id === state.filters.projectId && accessible(project.id))
    ?? (focus ? {...focus,summary:null,pending:null,risks:[],errors:[],warnings:[]} : undefined)
  const runtimeRow = current && runtime.summaries.find(row => row.project.id === current.id)
  const currentReadError = Boolean(runtime.overviewError || runtime.overviewStale || runtimeRow?.error || runtimeRow?.stale)
  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    if (!keyword) return projects
    return projects.filter(project => `${project.id} ${project.name} ${project.path}`.toLowerCase().includes(keyword))
  }, [projects, query])

  /** 进入项目：先切项目上下文，再落到产品生命线；项目不可访问时不切，避免上下文错位。 */
  const enterProject = (projectId: string, destination: SectionId = 'overview'): void => {
    if (!accessible(projectId)) { store.fail('该项目当前不可访问，可能已被移除或超出权限范围。'); return }
    const enter = (): void => { if (store.getSnapshot().project?.project.id === projectId) navigate(destination) }
    if (store.getSnapshot().filters.projectId === projectId) { enter(); return }
    void store.selectProject(projectId).then(enter)
  }
  const openOverviewTask = (row: OverviewTaskRow): void => {
    const id = row.item.ticket.ticketId
    const projectId = row.projectId
    const currentGroups = readTasks()
    if (runtimeStore.snapshot().overviewLoading || !currentGroups || !Object.values(currentGroups).some(rows => rows.some(item => item.projectId === projectId && item.item.ticket.ticketId === id))) {
      store.fail('任务状态已变化，请刷新后重试。'); return
    }
    const origin = store.getSnapshot().workspace
    const projectPath = origin?.projects.find(project => project.id === projectId)?.path
    const sameScope = () => store.getSnapshot().workspace?.workspaceRoot === origin?.workspaceRoot && store.getSnapshot().workspace?.projects.some(project => project.id === projectId && project.path === projectPath) === true
    void openTicketTodo({ projectId, id }, {
      accessible: () => sameScope(), selectProject: key => store.selectProject(key),
      open: async (key, ticketId) => {
        if (!sameScope() || store.getSnapshot().filters.projectId !== key) { store.fail('项目已变化，请重新选择任务。'); return }
        store.openAgentCenter(key, ticketId); navigate('agent-center')
      }, fail: message => store.fail(message),
    }).catch(error => store.fail(errorText(error)))
  }
  const reload = (): void => {
    if (!loading) void store.loadCockpit()
    if (workspaceRoot && agentService) void runtimeStore.loadOverview()
    attention.refreshTickets(value=>value+1)
  }

  if (singleProject && current && !allProjects) {
    const running = taskGroups?.running.filter(row=>row.projectId===current.id)
    return <ProjectHome key={scopeKey} firstPage={firstPage} store={store} state={state} navigate={navigate} project={current}
      releaseEnabled={releaseEnabled} openGoal={openGoal} testing={testing} todos={overviewTodos.filter(t=>t.projectId===current.id)}
      onTodo={todo=>openCockpitTodo(todo,{store,navigate,services})}
      activity={running?.length ? running.map(row=><button className="v11-row" key={row.item.ticket.ticketId} onClick={()=>openOverviewTask(row)}>{row.item.ticket.title}</button>) : <p>{running?'暂无执行中任务':'动态暂不可用'}</p>}/>
  }
  if (!cockpit) return <div className="twb-module twb-cockpit">{loading ? <Loading label="正在汇总可访问项目…" /> : <section className="twb-card"><Empty title="未能读取全局概览" action={<button onClick={() => { void store.loadCockpit() }}>重试汇总</button>}><p>{state.error ? '读取失败，请重试。' : '请先在项目配置中选择项目数据目录。'}</p></Empty></section>}</div>

  return <div className="twb-module twb-cockpit">
    <section className="twb-prototype-overview" aria-label="项目总览">
      <div className="twb-prototype-overview-toolbar" aria-label="项目总览操作">
        {projects.length > 0 && <div className="twb-inline-actions"><button className="twb-primary" onClick={() => store.openProjectInit()}>新建项目</button><button onClick={() => store.openProjectAttach()}>接入已有项目</button></div>}
        <div className="twb-overview-refresh"><span className="twb-muted">数据更新 {formatTime(cockpit.generatedAt)}</span><button disabled={loading} aria-busy={loading || undefined} onClick={reload} aria-label="重新汇总"><RefreshCw size={14} className={loading ? 'twb-spin' : undefined} />{loading ? '正在汇总…' : '刷新'}</button>
          <details className="twb-more"><summary>更多</summary><div className="twb-more-menu"><button onClick={() => navigate('home')}>回工作入口</button></div></details>
        </div>
      </div>
    </section>

    <div className="twb-overview-focus">
    <section className="twb-card twb-prototype-overview-pending" aria-label="待我决定预览">
      <div className="twb-section-head"><h2>待我决定 <span className="twb-overview-count">{pending.total === null ? <Unknown title="工作或任务待处理状态暂不可用" /> : pending.total}</span></h2><button type="button" aria-label="查看待办" onClick={() => navigate('cockpit')}>查看全部待办</button></div>
      {pending.total === null && <p className="twb-muted" role="status">只显示已读取的事项，完整待办数量暂不可用。</p>}
      {!overviewTodos.length ? null : <ul className="twb-prototype-todo-list">{overviewTodos.slice(0,5).map(todo => <li key={`${todo.projectId}:${todo.source}:${todo.id}`}><span className="twb-prototype-todo-icon">{todo.source === 'defect' ? <Bug size={18} aria-hidden /> : todo.source === 'cases' ? <ListChecks size={18} aria-hidden /> : todo.source === 'work' || String(todo.source) === TICKET_TODO_SOURCE ? <Bot size={18} aria-hidden /> : <FileText size={18} aria-hidden />}</span><div className="twb-prototype-todo-main"><strong>{todo.title || '未命名事项'}</strong><span>{todo.projectName || projects.find(project=>project.id===todo.projectId)?.name || todo.projectId} · {todo.sourceLabel || todo.source}{todo.module ? ` · ${todo.module}` : ''}</span></div><span className="twb-prototype-todo-status">{todo.source==='work'?<Status value={todo.status} namespace="work"/>:todo.source===TICKET_TODO_SOURCE?<Status value={todo.status} namespace="ticket"/>:todoStatus(todo.status)}</span><TicketTodoButton todo={todo} accessible={accessible(todo.projectId)} onOpen={() => openCockpitTodo(todo,{store,navigate,services})}/></li>)}</ul>}
    </section>

    <OverviewTaskPanel groups={taskGroups} loading={runtime.overviewLoading} projectName={id => projects.find(project => project.id === id)?.name || id} onOpen={openOverviewTask} onAll={() => navigate('agent-center')} />
    </div>

    {!!cockpit.errors.length && <div className="twb-alert" role="alert"><strong>部分项目无法读取</strong><span>{cockpit.errors.join('；')}</span></div>}
    {!!cockpit.warnings.length && <details className="twb-asset-warnings"><summary>概览提示 ({cockpit.warnings.length})</summary>{cockpit.warnings.map((message, index) => <p key={index}>{message}</p>)}</details>}

    <section className="twb-card" aria-label="项目状态">
      <div className="twb-section-head">
        <div><h2>全部项目 ({query.trim() ? `${filtered.length}/${projects.length}` : projects.length})</h2></div>
        <label className="twb-search twb-cockpit-search"><Search size={15} /><input aria-label="搜索项目" placeholder="搜索项目名称或编号" value={query} onChange={event => setQuery(event.target.value)} /></label>
      </div>
      {!projects.length
        ? <Empty title="没有可展示的项目" action={<><button disabled={!state.workspace?.configured} onClick={() => store.openProjectInit()}>新建项目</button><button disabled={!state.workspace?.configured} onClick={() => store.openProjectAttach()}>接入已有项目</button></>}><p>新建项目或接入已有项目后重新汇总。</p></Empty>
        : !filtered.length
          ? <Empty title="没有匹配的项目"><p>换个关键词试试，或清空搜索框查看全部项目。</p></Empty>
          : <div className="twb-table-scroll twb-project-status-table"><table><thead><tr><th>项目</th><th className="twb-project-digest-column">关键进度</th><th>待处理</th><th>风险提示</th><th>操作</th></tr></thead><tbody>{filtered.map(project => <tr key={project.id}>
            <td><strong>{project.name || '未命名项目'}</strong><details className="twb-identity"><summary>项目信息</summary><code>{project.id}</code><code>{project.path}</code></details></td>
            <td><span className="twb-project-status-label" aria-hidden="true">关键进度</span>{progressCell(project.summary, destination => enterProject(project.id, destination), accessible(project.id))}</td>
            <td><span className="twb-project-status-label" aria-hidden="true">待处理</span>{pending.byProject.get(project.id) ?? <Unknown title="资产或任务单待处理状态暂不可用" />}</td>
            <td><span className="twb-project-status-label" aria-hidden="true">风险提示</span>{riskCell(project.id === state.filters.projectId && state.assets?.warnings.length
              ? { ...project, warnings: [...new Set([...project.warnings, ...state.assets.warnings])] }
              : project)}</td>
            <td><div className="twb-inline-actions"><button aria-label={`进入项目：${project.name || project.id}`} disabled={!accessible(project.id)} onClick={() => {setAllProjects(false);enterProject(project.id, singleProject ? 'projects' : 'overview')}}>进入项目</button></div></td>
          </tr>)}</tbody></table></div>}
    </section>
    {current && <details className="twb-acceptance" key={current.id}>
      <summary>查看当前项目验收与证据 · {current.name || current.id}</summary>
    {current && <CurrentProjectOverview key={current.id} projectId={current.id} name={current.name}
      board={runtime.overviewUpdatedAt && !currentReadError ? runtimeRow?.board : undefined}
      checkedAt={runtime.overviewUpdatedAt} loading={runtime.overviewLoading} readError={currentReadError} onOpen={ticketId => {
        if (store.getSnapshot().filters.projectId !== current.id || !store.getSnapshot().workspace?.projects.some(project => project.id === current.id)) return
        store.openAgentCenter(current.id, ticketId)
        navigate('agent-center')
      }} />}
    </details>}
  </div>
}

/** 待我决定：先给「现在要做什么」，项目细节从项目总览下钻。 */
export function Cockpit(props: ModuleProps) {
  return <MyWork store={props.store} state={props.state} navigate={props.navigate} services={props.services} />
}
