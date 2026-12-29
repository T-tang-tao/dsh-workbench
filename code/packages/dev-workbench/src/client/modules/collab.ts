/** REQ-006 驾驶舱待决投影，只读；不新增后端接口。 */
import type { CockpitTodo } from '../../shared/api.js'
import type { TicketView } from '../../superagent/shared/api.ts'
import type { Work, WorkPage, WorkPageRequest } from '../../work/model.js'
import { workBelongsToProject } from '../../superagent/client/immersiveProjectScope.js'
import { isPendingTicket, waitingInfo } from '../../superagent/client/collab.ts'

export interface PendingTicketInput {
  ticketId: string
  projectId: string
  title: string
  status?: TicketView['status']
  waitingOn?: string
  pendingApprovals: number
  updatedAt: string
  revision?: number
  workIds?: string[]
  nextAction?: { kind: string; label: string; detail?: string }
}

export const WAITING_LABEL: Record<string, string> = {
  start: '等你启动', approval: '等你审批', review: '等你验收', human: '等你补充',
}
const WAITING_ACTION: Record<string, string> = {
  start: '查看启动条件', approval: '查看审批', review: '查看验收', human: '查看待补充项',
}

export const TICKET_TODO_SOURCE = 'ticket'
export const TIMEOUT_HOURS = 24

/** Deduplicate in the full scope, never by a workspace-wide largest revision. */
export function uniqueTicketInputs(inputs: readonly PendingTicketInput[]): PendingTicketInput[] {
  const groups = new Map<string, PendingTicketInput[]>()
  for (const item of inputs) {
    if (!item.projectId || !item.ticketId) continue
    const key = JSON.stringify([item.projectId,item.ticketId])
    groups.set(key,[...(groups.get(key) ?? []),item])
  }
  const output: PendingTicketInput[] = []
  const fingerprint = (item: PendingTicketInput) => JSON.stringify([item.title,item.status,item.waitingOn,item.pendingApprovals,item.updatedAt,item.revision,[...(item.workIds ?? [])].sort(),item.nextAction])
  for (const group of groups.values()) {
    const versioned = group.filter(item=>Number.isInteger(item.revision) && item.revision!>=0)
    const candidates = versioned.length ? versioned.filter(item=>item.revision===Math.max(...versioned.map(row=>row.revision!))) : group
    if (candidates.length === 1 || candidates.every(item=>fingerprint(item)===fingerprint(candidates[0]))) output.push(candidates[0])
    // The same revision with contradictory data is not an authority to act.
  }
  return output
}

export type ProjectRead = { status: 'loading' | 'ready' | 'partial' | 'error'; rows: PendingTicketInput[]; lastKnown: PendingTicketInput[]; error?: string }
export type ProjectReadState = { scope: string; generation: number; projects: Record<string, ProjectRead> }

export function beginProjectReads(previous: ProjectReadState | undefined, scope: string, ids: readonly string[], generation: number): ProjectReadState {
  const projects = Object.fromEntries([...new Set(ids)].map(id=> {
    const old = previous?.scope === scope ? previous.projects[id] : undefined
    return [id, { status:'loading' as const, rows:[], lastKnown:(old?.status==='ready'||old?.status==='partial') ? old.rows : old?.lastKnown ?? [] }]
  }))
  return { scope,generation,projects }
}

export function settleProjectRead(state: ProjectReadState, scope: string, generation: number, projectId: string,
  result: { rows: PendingTicketInput[] } | { error: string }): ProjectReadState {
  if (state.scope !== scope || state.generation !== generation || !Object.hasOwn(state.projects,projectId)) return state
  const previous = state.projects[projectId]
  const valid = 'rows' in result && Array.isArray(result.rows) && result.rows.every(row=>row.projectId===projectId && Boolean(row.ticketId))
  const normalized = valid ? uniqueTicketInputs(result.rows) : []
  const ambiguous = valid && normalized.length < new Set(result.rows.map(row=>row.ticketId)).size
  const next: ProjectRead = valid
    ? { status: ambiguous?'partial':'ready', rows:normalized,lastKnown:normalized,...(ambiguous?{error:'同一任务修订存在矛盾，需重新核实'}:{}) }
    : { status:'error',rows:[],lastKnown:previous.lastKnown,error:'error' in result ? result.error : '任务快照与当前项目不匹配' }
  return { ...state, projects:{...state.projects,[projectId]:next} }
}

export function projectAttentionSnapshot(state: ProjectReadState) {
  const projects = Object.entries(state.projects)
  return {
    rows:projects.flatMap(([,row])=>(row.status==='ready'||row.status==='partial') ? row.rows : []),
    staleRows:projects.flatMap(([,row])=>['loading','error'].includes(row.status) ? row.lastKnown : []),
    unknown:projects.filter(([,row])=>row.status!=='ready').map(([id])=>id),
    errors:projects.filter(([,row])=>['error','partial'].includes(row.status)).map(([id,row])=>({id,error:row.error})),
    complete:projects.every(([,row])=>row.status==='ready'),
  }
}

/** 同一 Ticket 只产一条；worker/queue/none 不纳入。 */
export function pendingTodos(inputs: readonly PendingTicketInput[], now: number, projectName: (id: string) => string): Array<CockpitTodo & { actionLabel: string }> {
  return uniqueTicketInputs(inputs)
    // Older Host snapshots may say start even after the ticket was queued.
    // Only suppress that duplicate action; actual approvals remain actionable.
    .filter(item => !(item.waitingOn === 'queue' && item.nextAction?.kind === 'start' && item.pendingApprovals === 0))
    .filter(item => !['COMPLETED', 'CANCELLED'].includes(item.status ?? '') && (['review','approve','provide-context','start','resume','retry'].includes(item.nextAction?.kind ?? '') || isPendingTicket(
      { waitingOn: item.waitingOn as never, updatedAt: item.updatedAt } as never,
      item.pendingApprovals,
    )))
    .map(item => {
      const wait = waitingInfo({ updatedAt: item.updatedAt } as never, now)
      const actionKey = item.nextAction?.kind==='start'?'start':item.nextAction?.kind==='review'?'review':item.nextAction?.kind==='approve'?'approval':item.nextAction?.kind==='provide-context'?'human':item.waitingOn??''
      const label = item.status === 'PAUSED' || item.nextAction?.kind==='resume' ? '等你恢复' : item.pendingApprovals > 0 ? '等你审批' : item.nextAction?.kind==='retry' ? '异常待处理' : WAITING_LABEL[actionKey] ?? '等你处理'
      const waitText = wait.minutes === null ? '按最近更新时间：—'
        : wait.overdue ? `按最近更新时间：${wait.hours} 小时前` : `按最近更新时间：${wait.minutes} 分钟前`
      return {
        critical: item.pendingApprovals>0 || ['BLOCKED','FAILED'].includes(item.status??''),
        attentionVersion: Number.isInteger(item.revision) ? JSON.stringify([item.revision,item.status,item.waitingOn,item.pendingApprovals,item.nextAction?.kind]) : undefined,
        actionLabel: item.status === 'PAUSED' || item.nextAction?.kind==='resume' ? '查看恢复条件' : item.pendingApprovals > 0 ? '查看审批' : item.nextAction?.kind==='retry'?'查看重试条件':WAITING_ACTION[actionKey] ?? '查看任务',
        id: item.ticketId,
        title: item.title,
        source: TICKET_TODO_SOURCE,
        sourceLabel: '任务',
        projectId: item.projectId,
        projectName: projectName(item.projectId),
        module: `${label}${item.pendingApprovals > 0 ? ` · ${item.pendingApprovals} 项待审批` : ''}`,
        status: item.status ?? '',
        priority: '',
        at: item.updatedAt,
        atLabel: waitText,
        section: 'cockpit',
      } as unknown as CockpitTodo & { actionLabel: string }
    })
}

export type AttentionTodo = Omit<CockpitTodo,'source'> & {
  source: CockpitTodo['source'] | 'ticket' | 'work'
  actionLabel?: string
  /** Read-only identity of the actual actionable version, not the polling time. */
  attentionVersion?: string
  deferKey?: string
  critical?: boolean
  dueAt?: string
  workRevision?: number
  ticketIds?: string[]
  planIds?: string[]
  planTarget?: PlanAttentionTarget
  artifactDecisionIds?: string[]
  reasons?: string[]
}
export type PlanAttentionTarget = {workId:string;workRevision:number;planId:string;planRevision:number}
export function parsePlanAttentionTarget(value:string|undefined):PlanAttentionTarget|undefined {
  if(!value)return undefined
  try{
    const row=JSON.parse(value)
    return typeof row.workId==='string'&&Boolean(row.workId)&&typeof row.planId==='string'&&Boolean(row.planId)&&
      Number.isInteger(row.workRevision)&&row.workRevision>0&&Number.isInteger(row.planRevision)&&row.planRevision>0?
      {workId:row.workId,workRevision:row.workRevision,planId:row.planId,planRevision:row.planRevision}:undefined
  }catch{return undefined}
}
export function planAttentionState(work:Work,target:PlanAttentionTarget):'current'|'stale'|'foreign' {
  if(work.workId!==target.workId)return 'foreign'
  return work.revision===target.workRevision&&!work.archivedAt&&(work.plans??[]).filter(plan=>plan.planId===target.planId&&
    plan.workId===work.workId&&plan.revision===target.planRevision&&plan.status==='proposed').length===1?'current':'stale'
}

export type ScopedWork = { projectId: string; work: Work }
export type WorkAttentionPage = { items: Work[]; complete: boolean; error?: string }

/** Bounded per-project pagination, no per-row requests. Partial source stays visibly incomplete. */
export async function readWorkAttentionPages(projectId:string,read:(request:WorkPageRequest)=>Promise<WorkPage>,maxPages=5):Promise<WorkAttentionPage> {
  const items:Work[]=[]
  const ids=new Set<string>(),cursors=new Set<string>()
  let cursor:string|undefined, total:number|undefined
  for(let pageNo=0;pageNo<maxPages;pageNo++){
    try{
      const page=await read({projectId,limit:100,cursor,includeArchived:false})
      if(!Array.isArray(page.items)||!Number.isInteger(page.total)||page.total<0||
          page.items.some(item=>!item.workId||!Array.isArray(item.projectLinks)||!item.projectLinks.some(link=>link.projectId===projectId)))
        return {items,complete:false,error:'工作列表回执与项目范围不匹配'}
      if(total!==undefined&&page.total!==total)return {items,complete:false,error:'工作列表在分页期间变化'}
      total=page.total
      for(const item of page.items){
        if(ids.has(item.workId))return {items,complete:false,error:'工作分页存在重复记录'}
        ids.add(item.workId)
        if(workBelongsToProject(item,projectId))items.push(item)
      }
      if(!page.hasMore)return {items,complete:ids.size===total,error:ids.size===total?undefined:'工作列表范围未完整读取'}
      if(!page.nextCursor||cursors.has(page.nextCursor))return {items,complete:false,error:'工作列表游标未推进'}
      cursor=page.nextCursor;cursors.add(cursor)
    }catch(error){return {items,complete:false,error:error instanceof Error?error.message:String(error)}}
  }
  return {items,complete:false,error:'工作列表超出本次读取范围'}
}

/** Work-scoped attention is a view, not a second ledger or approval interface. */
export function unifiedAttentionTodos(inputs:readonly PendingTicketInput[],works:readonly ScopedWork[],now:number,projectName:(id:string)=>string):AttentionTodo[]{
  const eligible = new Map<string,ScopedWork>()
  const conflicts=new Set<string>()
  for(const entry of works){
    const {projectId,work}=entry
    if(!workBelongsToProject(work,projectId)||work.archivedAt||['completed','canceled'].includes(work.status))continue
    const key=JSON.stringify([projectId,work.workId])
    if(eligible.has(key))conflicts.add(key)
    else eligible.set(key,entry)
  }
  for(const key of conflicts)eligible.delete(key)
  const merged=new Map<string,{tickets:AttentionTodo[]; taskIds:string[]}>()
  const latest=uniqueTicketInputs(inputs)
  const byTicket=new Map(latest.map(item=>[JSON.stringify([item.projectId,item.ticketId]),item]))
  const output:AttentionTodo[]=[]
  for(const todo of pendingTodos(latest,now,projectName)){
    const task=byTicket.get(JSON.stringify([todo.projectId,todo.id]))
    const workIds=[...new Set(task?.workIds??[])]
    const key=workIds.length===1?JSON.stringify([todo.projectId,workIds[0]]):''
    if(!key||!eligible.has(key)){output.push({...todo,source:'ticket'});continue}
    const current=merged.get(key)??{tickets:[],taskIds:[]}
    current.tickets.push({...todo,source:'ticket'});current.taskIds.push(todo.id);merged.set(key,current)
  }
  for(const [key,{projectId,work}] of eligible){
    const ticket=merged.get(key)??{tickets:[],taskIds:[]}
    const plans=(work.plans??[]).filter(plan=>plan.workId===work.workId&&plan.status==='proposed')
    const decisions=(work.artifactDecisions??[]).filter(decision=>decision.workId===work.workId&&decision.status==='pending'&&decision.decisionType==='artifact_review'&&
      (work.artifacts??[]).filter(artifact=>artifact.workId===work.workId&&artifact.artifactId===decision.artifactId&&
        artifact.revision===decision.artifactRevision&&artifact.latestVersion===decision.artifactVersion&&['submitted','under_review'].includes(artifact.status)).length===1)
    const reasons=[...new Set(ticket.tickets.map(item=>item.module).filter(Boolean))]
    if(plans.length)reasons.push(plans.map(plan=>'计划 v'+plan.version+' 待审核').join('、'))
    if(decisions.length)reasons.push(decisions.length+' 项成果待核对')
    if(work.status==='waiting_human')reasons.push('工作待人工处理')
    else if(work.status==='blocked'||work.status==='failed')reasons.push('工作'+(work.status==='blocked'?'阻塞':'失败'))
    else if(work.status==='ready'&&!ticket.taskIds.length&&!plans.length)reasons.push('等你启动')
    if(!reasons.length)continue
    const recovery=['blocked','failed'].includes(work.status)||ticket.tickets.some(item=>['FAILED','BLOCKED','PAUSED'].includes(item.status))
    const onlyStart=reasons.every(reason=>reason==='等你启动')
    const dueTime=work.dueAt?Date.parse(work.dueAt):NaN
    const critical=recovery||ticket.tickets.some(item=>item.critical)||['high','urgent'].includes(work.priority)||(Number.isFinite(dueTime)&&dueTime<=now+24*60*60*1000)
    const attentionVersion = Number.isInteger(work.revision) ? JSON.stringify([work.revision,work.status,work.priority,work.dueAt??null,critical, ticket.tickets.map(item=>[item.id,item.attentionVersion]).sort(),plans.map(plan=>[plan.planId,plan.revision]).sort(),decisions.map(item=>[item.decisionId,item.artifactRevision,item.artifactVersion]).sort()]) : undefined
    // Only an unstarted, independently ready Work with no actual deadline,
    // high risk, linked request or pending review is eligible for local deferral.
    const deferKey = onlyStart&&work.status==='ready'&&!latest.some(item=>item.projectId===projectId&&item.workIds?.includes(work.workId))&&!plans.length&&!decisions.length&&!work.dueAt&&['low','normal'].includes(work.priority)&&attentionVersion ? JSON.stringify([projectId,work.workId,attentionVersion]) : undefined
    output.push({id:work.workId,title:work.title,projectId,projectName:projectName(projectId),source:'work',sourceLabel:'工作',
      module:recovery?'异常与恢复':onlyStart?'等你启动':reasons[0],status:work.status,priority:'',at:work.updatedAt,atLabel:'工作更新',section:'work-center',
      attentionVersion,deferKey,critical,dueAt:work.dueAt,actionLabel:plans.length&&!ticket.taskIds.length&&!decisions.length?'查看工作计划':'查看工作',workRevision:work.revision,
      ticketIds:ticket.taskIds,planIds:[...new Set(plans.map(plan=>plan.planId))],planTarget:plans.length===1?{workId:work.workId,workRevision:work.revision,planId:plans[0].planId,planRevision:plans[0].revision}:undefined,artifactDecisionIds:[...new Set(decisions.map(item=>item.decisionId))],reasons:[...new Set(reasons)]})
  }
  return output
}
