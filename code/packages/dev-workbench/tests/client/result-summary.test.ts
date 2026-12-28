import { describe, expect, it } from 'vitest'
import { buildTaskResultSummary, resolveAcceptanceEvidence } from '../../src/superagent/client/TaskResultSummary.js'
import type { SuperagentSnapshot } from '../../src/superagent/client/store.js'
import type { TaskWorkflow, TicketDetailView } from '../../src/superagent/shared/api.js'

const ticket = { ticketId:'T1',projectId:'P',projectRoot:'/project',revision:7,activeAssignmentId:'A1',latestEvalId:'E1',
  acceptance:[{acId:'AC-1',text:'Build passes',status:'met'},{acId:'AC-2',text:'Test report',status:'pending'}] }
const task = {ticket,nodes:[{kind:'stage',stage:'development',agentName:'Developer',agentId:'DEV'}],currentStage:'development',nextAction:{kind:'review',label:'Review'}} as unknown as TaskWorkflow
const report={ticketId:'T1',assignmentId:'A1',sessionId:'S1',reportId:'R1',receiptState:'applied',evidence:[{acId:'AC-1',kind:'test',locator:'proof.txt',note:'pass'}],unresolved:['missing test']}
const detail={ticket,assignments:[{assignmentId:'A1',ticketId:'T1',stage:'development',agentId:'DEV',sessionIds:['S1']}],
  sessions:[{sessionId:'S1',assignmentId:'A1',ticketId:'T1'}],reports:[report,{...report,reportId:'R2',assignmentId:'A0',evidence:[{acId:'AC-2',locator:'old.txt'}]}],
  deliverables:[{deliverableId:'D1',ticketId:'T1',assignmentId:'A1',sourceReportId:'R1',sourceSessionId:'S1',name:'Artifact',version:1}],
  eval:{evalId:'E1',ticketId:'T1',assignmentId:'A1',gate:'INCOMPLETE',checks:[{name:'formal-test',ok:false,detail:'not verified'}]},
  passBlocker:'Missing evidence'} as unknown as TicketDetailView

describe('result-first summary scope',()=>{
  it('shows current AC evidence, actual registered artifacts and actionable blockers without old report substitution',()=>{
    const result=buildTaskResultSummary(task,detail)
    expect(result).toMatchObject({availability:'verified',acceptance:[{acId:'AC-1',evidence:[{locator:'proof.txt'}]},{acId:'AC-2',evidence:[]}],deliverables:[{name:'Artifact'}],failures:[{detail:'not verified'}],blocker:'Missing evidence',owner:'Developer'})
    expect(JSON.stringify(result)).not.toContain('old.txt')
  })
  it('shows unknown rather than a false completed/empty result if current detail is absent or stale',()=>{
    for(const input of [undefined,{...detail,ticket:{...detail.ticket,revision:6}},{...detail,ticket:{...detail.ticket,projectId:'Q'}}]) {
      const result=buildTaskResultSummary(task,input)
      expect(result).toMatchObject({availability:'unverified',deliverables:[],failures:[],acceptance:[{acId:'AC-1',evidence:[]},{acId:'AC-2',evidence:[]}]})
      expect(result.blocker).toBeUndefined()
    }
  })
  it('rejects wrong eval and unapplied report and does not certify unproven deliverable ownership',()=>{
    const result=buildTaskResultSummary(task,{...detail,eval:{...detail.eval!,assignmentId:'A0'},reports:[{...detail.reports[0],receiptState:'pending'}]})
    expect(result.failures).toEqual([])
    expect(result.acceptance[0].evidence).toEqual([])
    expect(result.deliverables).toEqual([])
    expect(result.evaluation).toBe('unknown')
  })
})

it('resolves a clicked acceptance row only inside the exact current Work and Ticket',()=>{
  const workId='1f2947de-9650-4a40-af45-97e30b62b12c'
  const linked={...task,ticket:{...task.ticket,links:[{kind:'work',id:workId}]}}
  const snapshot={projectId:'P',selectedTicketId:'T1',workflow:{project:{id:'P'},tasks:[linked]},detail} as unknown as SuperagentSnapshot
  const input={controllerSessionId:'sa-work-'+workId,activeTicketId:'T1',acId:'AC-1',snapshot}
  expect(resolveAcceptanceEvidence(input)).toMatchObject({ticketId:'T1',revision:7,acceptance:{acId:'AC-1',evidence:[{locator:'proof.txt',reportId:'R1'}]}})
  expect(resolveAcceptanceEvidence({...input,snapshot:{...snapshot,selectedTicketId:'T2'}})).toBeUndefined()
  expect(resolveAcceptanceEvidence({...input,controllerSessionId:'sa-work-2f2947de-9650-4a40-af45-97e30b62b12c'})).toBeUndefined()
  expect(resolveAcceptanceEvidence({...input,acId:'missing'})).toBeUndefined()
})
