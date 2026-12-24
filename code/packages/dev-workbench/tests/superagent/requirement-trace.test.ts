import { describe, expect, it } from 'vitest'
import { resolve } from 'node:path'
import type { TicketRecord, EvalRecord, DeliverableRecord, AssignmentRecord } from '../../src/superagent/host/schema.ts'
import { buildRequirementTrace } from '../../src/superagent/host/requirement-trace.ts'
const ticket=(id:string,projectId='P',req='REQ-1'):TicketRecord=>({ticketId:id,projectId,projectRoot:resolve('fixture-project'),title:id,status:'BLOCKED',links:[{kind:'requirement',id:req,title:req},{kind:'run',id:'run-linked',title:'linked'}],acceptance:[{acId:'AC1',text:'criterion',status:'met'}],pullRequest:{number:7,url:'https://github.com/fixture/repo/pull/7',base:'release/v1',branch:'sa/'+id.toLowerCase(),state:'OPEN',createdAt:'x'}} as TicketRecord)
const evals: EvalRecord[]=[
  {evalId:'e1',ticketId:'T1',assignmentId:'a1',stage:'requirements',gate:'PASS',verifiedRequirements:[{requirementId:'REQ-1',versionId:'V1'}],createdAt:'2026-12-24T00:00:00Z'} as EvalRecord,
  {evalId:'e2',ticketId:'T1',assignmentId:'a2',stage:'requirements',gate:'FAIL',verifiedRequirements:[{requirementId:'REQ-1',versionId:'V2'}]} as EvalRecord,
  {evalId:'e3',ticketId:'T1',assignmentId:'a3',stage:'testing',gate:'PASS',formalQuality:{status:'passed',source:'workbench-run',sourceCommit:'a'.repeat(40),records:[{locator:'run:run-proof',status:'passed',acIds:['AC1']},{locator:'C:/secret/report.xml',status:'passed'}]},createdAt:'2026-12-24T00:01:00Z'} as EvalRecord,
]
const artifacts=[{ticketId:'T1',assetKind:'requirement',assetId:'REQ-1',assetVersionId:'V3',deliverableId:'claim',createdAt:'x'} as DeliverableRecord]
function build(tickets:TicketRecord[],cursor?:string,limit=20){
  return buildRequirementTrace({projectId:'P',projectRoot:resolve('fixture-project'),requirementId:'REQ-1',tickets,evalsFor:id=>id==='T1'?evals:[],deliverablesFor:id=>id==='T1'?artifacts:[],cursor,limit})
}
describe('authoritative requirement delivery trace',()=>{
  it('uses exact project and requirement IDs, distinguishes host-confirmed version from claims and does not infer run/version equality',()=>{
    const page=build([ticket('T1'),ticket('T2','OTHER'),ticket('T3','P','REQ-10'),{...ticket('T4'),projectRoot:resolve('other-workspace')}])
    expect(page.total).toBe(1);const row=page.tickets[0]
    expect(row.ticketId).toBe('T1')
    expect(row.verifiedVersions).toEqual([{versionId:'V1',evalId:'e1',assignmentId:'a1',recordedAt:'2026-12-24T00:00:00Z'}])
    expect(row.reportedVersions).toContain('V3');expect(row.reportedVersions).not.toContain('V2')
    expect(row.runs).toEqual(expect.arrayContaining([expect.objectContaining({reference:'run-linked',kind:'ticket-link',status:'unverified'}),expect.objectContaining({reference:'run-proof',kind:'formal-task',status:'passed',acIds:['AC1'],evalId:'e3'})]))
    expect(JSON.stringify(row)).not.toContain('C:/secret')
    expect(row.pullRequest?.number).toBe(7);expect(row.pullRequest?.url).toBe('https://github.com/fixture/repo/pull/7'); expect(row.pullRequest?.versionBinding).toBe('unknown')
    expect(row.acceptance[0].acId).toBe('AC1')
  })
  it('does not let uncommitted creation or a worker version claim manufacture a delivery link',()=>{
    const pending={...ticket('T1'),creationReceipt:{complete:false}} as TicketRecord
    expect(build([pending]).total).toBe(0)
    const foreignPr=ticket('T1');foreignPr.pullRequest={...foreignPr.pullRequest!,url:'https://external.invalid/fixture/repo/pull/7'};expect(build([foreignPr]).tickets[0].pullRequest?.url).toBeUndefined()
    const unlinked={...ticket('T1'),links:[],origin:undefined}
    const claimOnly=buildRequirementTrace({projectId:'P',projectRoot:resolve('fixture-project'),requirementId:'REQ-1',tickets:[unlinked],evalsFor:()=>[],deliverablesFor:()=>artifacts})
    expect(claimOnly.total).toBe(0)
    expect(build([unlinked]).tickets[0].verifiedVersions[0].versionId).toBe('V1')
    const sceneOnly={...ticket('T9'),links:[],scenarioComposition:{source:{assetType:'requirement',assetId:'REQ-1'}}} as TicketRecord
    expect(build([sceneOnly]).tickets[0].ticketId).toBe('T9')
  })
  it('exposes fixed assignment version evidence without treating an unbound run as version proof',()=>{
    const raw={...ticket('T1'),links:[],origin:undefined}
    const assignment={ticketId:'T1',assignmentId:'asg-bound',stage:'testing',createdAt:'2026-12-24',requirementScope:{bindings:[{requirementId:'REQ-1',versionId:'V2',contentHash:'b'.repeat(64),acIds:['AC1']}],unboundRequirementIds:[]}} as AssignmentRecord
    const result=buildRequirementTrace({projectId:'P',projectRoot:resolve('fixture-project'),requirementId:'REQ-1',tickets:[raw],evalsFor:()=>evals,deliverablesFor:()=>[],assignmentsFor:()=>[assignment,{...assignment,ticketId:'foreign',assignmentId:'forged'}]})
    expect(result.tickets[0].assignmentVersions).toEqual([{assignmentId:'asg-bound',stage:'testing',versionId:'V2',contentHash:'b'.repeat(64),acIds:['AC1'],recordedAt:'2026-12-24'}])
    expect(result.tickets[0].runs.every(run=>run.versionBinding==='unknown')).toBe(true)
    const binding=assignment.requirementScope!.bindings[0];const confirmed={...evals[2],formalQuality:{...evals[2].formalQuality!,records:[{locator:'run:verified',status:'passed',acIds:['AC1'],requirementVersions:[binding]}]}} as EvalRecord
    const proved=buildRequirementTrace({projectId:'P',projectRoot:resolve('fixture-project'),requirementId:'REQ-1',tickets:[{...raw,pullRequest:{...raw.pullRequest!,createdRequirementVersions:[binding]}}],evalsFor:()=>[confirmed],deliverablesFor:()=>[],assignmentsFor:()=>[assignment]})
    expect(proved.tickets[0].runs[0]).toMatchObject({versionBinding:'verified',requirementVersion:binding});expect(proved.tickets[0].pullRequest?.createdRequirementVersion).toEqual(binding)
  })
  it('lists all matching tickets in bounded stable pages and rejects missing cursors',()=>{
    const rows=Array.from({length:101},(_,i)=>ticket('T'+String(i).padStart(3,'0')))
    const first=build(rows,undefined,50);expect(first.total).toBe(101);expect(first.tickets).toHaveLength(50)
    const second=build(rows,first.nextCursor,50);const third=build(rows,second.nextCursor,50)
    expect(new Set([...first.tickets,...second.tickets,...third.tickets].map(x=>x.ticketId)).size).toBe(101)
    expect(third.nextCursor).toBeUndefined()
    expect(()=>build(rows,'missing',50)).toThrow(/cursor/)
  })
})

it('distinguishes a later verification from the original formal assignment and evaluation',()=>{
 const row=ticket('T1'),reused={evalId:'e-delivery',ticketId:'T1',assignmentId:'a-delivery',stage:'delivery',gate:'PASS',formalQuality:{status:'passed',source:'workbench-run',sourceCommit:'a'.repeat(40),records:[{locator:'run:run-proof',status:'passed',acIds:['AC1'],sourceAssignmentId:'a3',sourceEvalId:'e3',requirementVersions:[{requirementId:'REQ-1',versionId:'V1',contentHash:'b'.repeat(64),acIds:['AC1']}]}]},createdAt:'2026-12-24T00:02:00Z'} as EvalRecord
 const trace=buildRequirementTrace({projectId:'P',projectRoot:resolve('fixture-project'),requirementId:'REQ-1',tickets:[row],evalsFor:()=>[...evals,reused],deliverablesFor:()=>[]})
 expect(trace.tickets[0].runs.find(run=>run.evalId==='e-delivery')).toMatchObject({assignmentId:'a-delivery',sourceAssignmentId:'a3',sourceEvalId:'e3',reference:'run-proof',versionBinding:'verified'})
})