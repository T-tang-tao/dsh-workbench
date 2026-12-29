import { describe, expect, it } from 'vitest'
import { beginProjectReads, settleProjectRead, projectAttentionSnapshot, pendingTodos, unifiedAttentionTodos, readWorkAttentionPages, parsePlanAttentionTarget, planAttentionState } from '../../src/client/modules/collab.js'
import type { Work, WorkPage } from '../../src/work/model.js'
import type { PendingTicketInput } from '../../src/client/modules/collab.js'

const row=(projectId:string,ticketId:string,revision:number,status:PendingTicketInput['status']='REVIEW'):PendingTicketInput=>({
  projectId,ticketId,revision,title:ticketId,status,waitingOn:'review',pendingApprovals:0,updatedAt:'2026-12-28T01:00:00Z',
})
const now=Date.parse('2026-12-28T06:00:00Z'), names=(id:string)=>id
describe('scoped attention projection',()=>{
  it('retains fresh P when Q fails and cannot turn an unknown source into zero',()=>{
    let read=beginProjectReads(undefined,'scope',['P','Q'],1)
    read=settleProjectRead(read,'scope',1,'P',{rows:[row('P','A',20),row('P','B',2)]})
    read=settleProjectRead(read,'scope',1,'Q',{error:'offline'})
    expect(projectAttentionSnapshot(read)).toMatchObject({rows:[{ticketId:'A'},{ticketId:'B'}],unknown:['Q'],complete:false})
    read=beginProjectReads(read,'scope',['P','Q'],2)
    read=settleProjectRead(read,'scope',2,'P',{rows:[row('P','A',20),row('P','B',3,'COMPLETED')]})
    read=settleProjectRead(read,'scope',2,'Q',{error:'offline'})
    const result=projectAttentionSnapshot(read)
    expect(result.rows.find(t=>t.ticketId==='B')?.revision).toBe(3)
    expect(pendingTodos(result.rows,now,names).map(t=>t.id)).toEqual(['A'])
    expect(result.complete).toBe(false)
  })
  it('rejects stale generation and cross-project results, and retains only same-scope stale rows',()=>{
    let read=beginProjectReads(undefined,'scope',['P'],1)
    read=settleProjectRead(read,'scope',1,'P',{rows:[row('P','A',1)]})
    read=beginProjectReads(read,'scope',['P'],2)
    expect(settleProjectRead(read,'scope',1,'P',{rows:[row('P','A',99)]})).toBe(read)
    read=settleProjectRead(read,'scope',2,'P',{rows:[row('Q','secret',1)]})
    expect(projectAttentionSnapshot(read)).toMatchObject({rows:[],unknown:['P'],staleRows:[{ticketId:'A'}]})
    read=beginProjectReads(read,'other-scope',['P'],3)
    expect(projectAttentionSnapshot(read).staleRows).toEqual([])
  })
  it('deduplicates by project and ticket, uses latest per-ticket revision and rejects ambiguous equal-revision conflicts',()=>{
    const a=row('P','A',1), latest=row('P','A',2,'COMPLETED'), second=row('Q','A',1)
    expect(pendingTodos([a,a,latest,second],now,names).map(t=>[t.projectId,t.id])).toEqual([['Q','A']])
    expect(pendingTodos([a,{...a,status:'PAUSED'}],now,names)).toEqual([])
  })
})

const work=(id:string,projectId:string,options:Partial<Work>={}):Work=>({workId:id,title:'Work '+id,status:'in_progress',priority:'normal',revision:7,updatedAt:'2026-12-28T01:00:00Z',projectLinks:[{projectId,isPrimary:true}],plans:[],artifacts:[],artifactDecisions:[],...options} as unknown as Work)
it('does not report a queued Work as waiting for a duplicate start, but keeps real approvals',()=>{
  const W=work('W','P',{status:'draft'})
  const queued={...row('P','QUEUED',2,'READY'),waitingOn:'queue',nextAction:{kind:'start',label:'开始分析'},workIds:['W']}
  expect(unifiedAttentionTodos([queued],[{projectId:'P',work:W}],now,names)).toEqual([])
  expect(unifiedAttentionTodos([{...queued,pendingApprovals:1}],[{projectId:'P',work:W}],now,names)).toMatchObject([{source:'work',id:'W',module:'等你审批 · 1 项待审批'}])
})
it('combines several actual tickets, a proposed plan and current artifact review into one exact Work row',()=>{
  const W=work('W','P',{plans:[{planId:'Plan',workId:'W',revision:2,version:1,status:'proposed'}] as never,
    artifacts:[{artifactId:'Artifact',workId:'W',revision:3,latestVersion:2,status:'submitted'}] as never,
    artifactDecisions:[{decisionId:'Decision',workId:'W',artifactId:'Artifact',artifactRevision:3,artifactVersion:2,status:'pending',decisionType:'artifact_review'}] as never})
  const tasks=[{...row('P','A',1),workIds:['W']},{...row('P','B',2),workIds:['W']},{...row('Q','A',1),workIds:['W']},row('P','legacy',1)]
  const result=unifiedAttentionTodos(tasks,[{projectId:'P',work:W}],now,names)
  expect(result.filter(item=>item.source==='work')).toMatchObject([{id:'W',projectId:'P',workRevision:7,ticketIds:['A','B'],planIds:['Plan'],artifactDecisionIds:['Decision']}])
  expect(result.filter(item=>item.source==='ticket').map(item=>[item.projectId,item.id])).toEqual([['Q','A'],['P','legacy']])
})
it('never fabricates a Work owner or a stale artifact approval; non-draft standalone Work remains visible',()=>{
  const W=work('W','P',{status:'blocked',artifactDecisions:[{decisionId:'stale',workId:'W',artifactId:'old',artifactRevision:1,artifactVersion:1,status:'pending',decisionType:'artifact_review'}] as never})
  const other=work('other','Q',{status:'completed'})
  const result=unifiedAttentionTodos([{...row('P','ambiguous',1),workIds:['W','other']}],[{projectId:'P',work:W},{projectId:'P',work:other}],now,names)
  expect(result).toMatchObject([{source:'ticket',id:'ambiguous'},{source:'work',id:'W',artifactDecisionIds:[],status:'blocked'}])
})
it('reads bounded paginated Work projections without per-row requests and marks cursor errors/foreign owners unknown',async()=>{
  const requests:string[]=[]
  const result=await readWorkAttentionPages('P',async req=>{
    requests.push(req.cursor??'first')
    return {items:[work(req.cursor?'W2':'W1','P')],total:2,hasMore:!req.cursor,nextCursor:req.cursor?undefined:'two'} as WorkPage
  })
  expect(requests).toEqual(['first','two'])
  expect(result).toMatchObject({complete:true,items:[{workId:'W1'},{workId:'W2'}]})
  const stuck=await readWorkAttentionPages('P',async()=>({items:[work('W1','P')],total:2,hasMore:true,nextCursor:'same'}),2)
  expect(stuck.complete).toBe(false)
  const foreign=await readWorkAttentionPages('P',async()=>({items:[work('W','Q')],total:1,hasMore:false}))
  expect(foreign).toMatchObject({complete:false,items:[]})
})

it('encodes a precise proposed plan target, rejects a stale or foreign Work revision before focus',()=>{
  const W=work('W','P',{plans:[{workId:'W',planId:'Plan',version:1,revision:2,status:'proposed'}] as never})
  const todo=unifiedAttentionTodos([],[{projectId:'P',work:W}],now,names)[0]
  expect(todo.planTarget).toEqual({workId:'W',workRevision:7,planId:'Plan',planRevision:2})
  const target=parsePlanAttentionTarget(JSON.stringify(todo.planTarget))!
  expect(planAttentionState(W,target)).toBe('current')
  expect(planAttentionState({...W,revision:8},target)).toBe('stale')
  expect(planAttentionState({...W,workId:'other'},target)).toBe('foreign')
  expect(parsePlanAttentionTarget('{"workId":"W","workRevision":7,"planId":"Plan"}')).toBeUndefined()
})

it('keeps other verified rows but marks conflicting same-revision snapshots partial',()=>{
 const a=row('P','A',2), b=row('P','B',1)
 let read=beginProjectReads(undefined,'scope',['P'],1)
 read=settleProjectRead(read,'scope',1,'P',{rows:[a,{...a,status:'PAUSED'},b]})
 expect(projectAttentionSnapshot(read)).toMatchObject({complete:false,unknown:['P'],rows:[{ticketId:'B'}]})
})

it('allows local deferral only for exact unstarted noncritical Work; revised or actual deadlines cannot retain the key',()=>{
 const ready=work('W','P',{status:'ready',priority:'normal'})
 const project=(value:Work,rows:PendingTicketInput[]=[])=>unifiedAttentionTodos(rows,[{projectId:'P',work:value}],now,names)[0]
 const first=project(ready)
 expect(first.deferKey).toBeTruthy()
 expect(project({...ready,revision:8}).deferKey).not.toEqual(first.deferKey)
 expect(project({...ready,priority:'urgent'}).deferKey).toBeUndefined()
 expect(project({...ready,dueAt:'2026-12-28T01:00:00Z'})).toMatchObject({critical:true,dueAt:'2026-12-28T01:00:00Z'})
 expect(project({...ready,dueAt:'2026-12-28T01:00:00Z'}).deferKey).toBeUndefined()
 expect(project({...ready,status:'blocked'}).deferKey).toBeUndefined()
 expect(project(ready,[{...row('P','A',1,'IN_PROGRESS'),waitingOn:'none',workIds:['W']}]).deferKey).toBeUndefined()
 expect(project({...ready,plans:[{planId:'p',workId:'W',version:1,revision:1,status:'proposed'}] as never}).deferKey).toBeUndefined()
})
