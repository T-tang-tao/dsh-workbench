import { describe,expect,it } from 'vitest'
import { formalRunVersionProof, formalRunProofForEvaluation, prRequirementVersionProofs } from '../../src/superagent/host/requirement-run-proof.ts'
import type { AssignmentRecord, EvalRecord, TicketRecord } from '../../src/superagent/host/schema.ts'
import type { WorkbenchRun } from '../../src/shared/ports.ts'
const scope={bindings:[{requirementId:'REQ-1',versionId:'V1',contentHash:'a'.repeat(64),acIds:['AC1','AC2']}],unboundRequirementIds:['REQ-legacy']}
const assignment={assignmentId:'A1',ticketId:'T1',requirementScope:scope} as AssignmentRecord
const ticket={ticketId:'T1',projectId:'P',acceptance:[{acId:'AC1',text:'one',status:'pending'},{acId:'AC2',text:'two',status:'pending'}]} as TicketRecord
const source={root:'fixture',commit:'b'.repeat(40)}
const run={taskId:'RUN1',projectId:'P',status:'completed',archiveComplete:true,effectivePass:true,sourceRevision:source,environment:{id:'test',revision:'c'.repeat(64)},requirementExecution:{ticketId:'T1',assignmentId:'A1',scope,verified:true},passedCases:[{caseId:'C1',requirementIds:['REQ-1'],acceptanceCriteria:['AC1']},{caseId:'C2',requirementIds:['OTHER'],acceptanceCriteria:['AC2']}]} satisfies WorkbenchRun
function proof(candidate:WorkbenchRun=run,owner:AssignmentRecord=assignment){return formalRunVersionProof('run:RUN1',{ticket,assignment:owner,runs:[candidate],formalSource:source},['AC1','AC2'])}
describe('formal execution immutable version proof',()=>{
 it('proves only ACs for the exact requirement, actual verified task scope and unchanged source',()=>{
   expect(proof()).toEqual([{requirementId:'REQ-1',versionId:'V1',contentHash:'a'.repeat(64),acIds:['AC1']}])
 })
 it('does not promote manual, foreign, legacy, stale, wrong environment or absent archive records',()=>{
   for(const candidate of [{...run,requirementExecution:undefined},{...run,requirementExecution:{...run.requirementExecution,verified:false}},{...run,requirementExecution:{...run.requirementExecution,assignmentId:'OTHER'}},{...run,requirementExecution:{...run.requirementExecution,ticketId:'OTHER'}},{...run,projectId:'OTHER'},{...run,environment:undefined},{...run,environmentOverride:true},{...run,archiveComplete:false},{...run,sourceRevision:{...source,commit:'d'.repeat(40)}}])expect(proof(candidate)).toEqual([])
   expect(proof(run,{...assignment,requirementScope:undefined})).toEqual([])
   expect(proof(run,{...assignment,requirementScope:{...scope,bindings:[{...scope.bindings[0],versionId:'V2'}]}})).toEqual([])
 })
})

it('PR version evidence uses only passed evaluations of the exact source and matching active version; records covered ACs only',()=>{
 const evalRecord={evalId:'E1',ticketId:'T1',assignmentId:'A1',gate:'PASS',formalQuality:{source:'workbench-run',status:'passed',sourceCommit:source.commit,records:[{locator:'run:RUN1',status:'passed',acIds:['AC1'],requirementVersions:[{...scope.bindings[0],acIds:['AC1']}]}]}} as EvalRecord
 expect(prRequirementVersionProofs([evalRecord],source.commit,scope)).toEqual([{...scope.bindings[0],acIds:['AC1']}])
 expect(prRequirementVersionProofs([{...evalRecord,gate:'FAIL'}],source.commit,scope)).toEqual([])
 expect(prRequirementVersionProofs([evalRecord],'d'.repeat(40),scope)).toEqual([])
 expect(prRequirementVersionProofs([evalRecord],source.commit,{...scope,bindings:[{...scope.bindings[0],versionId:'V2'}]})).toEqual([])
 expect(prRequirementVersionProofs([evalRecord],source.commit,undefined)).toEqual([])
})

it('reuses an exact prior formal assignment only for delivery, without attributing it to the current assignment',()=>{
 const priorAssignment={...assignment,stage:'testing',status:'ENDED',endReason:'COMPLETED'} as AssignmentRecord
 const deliveryAssignment={...assignment,assignmentId:'A2',stage:'delivery'} as AssignmentRecord
 const deliveryTicket={...ticket,stage:'delivery'} as TicketRecord
 const priorEvaluation={evalId:'E1',ticketId:'T1',assignmentId:'A1',stage:'testing',gate:'PASS',formalQuality:{source:'workbench-run',status:'passed',sourceCommit:source.commit,sourceRevision:source,versionEvidenceComplete:true,records:[{locator:'run:RUN1',status:'passed',acIds:['AC1'],requirementVersions:[{...scope.bindings[0],acIds:['AC1']}]}]}} as EvalRecord
 const input={ticket:deliveryTicket,assignment:deliveryAssignment,runs:[run],formalSource:source,priorFormalEvidence:{evaluation:priorEvaluation,assignment:priorAssignment}}
 expect(formalRunProofForEvaluation('run:RUN1',input,['AC1'])).toEqual({bindings:[{...scope.bindings[0],acIds:['AC1']}],sourceAssignmentId:'A1',sourceEvalId:'E1'})
 expect(formalRunProofForEvaluation('run:RUN1',{...input,ticket:{...deliveryTicket,stage:'testing'}},['AC1'])).toEqual({bindings:[]})
 expect(formalRunProofForEvaluation('run:RUN1',{...input,assignment:{...deliveryAssignment,requirementScope:{...scope,bindings:[{...scope.bindings[0],versionId:'V2'}]}}},['AC1'])).toEqual({bindings:[]})
 expect(formalRunProofForEvaluation('run:RUN1',input,['AC1','AC2'])).toEqual({bindings:[]})
 expect(formalRunProofForEvaluation('run:RUN1',{...input,formalSource:{...source,commit:'d'.repeat(40)}},['AC1'])).toEqual({bindings:[]})
})