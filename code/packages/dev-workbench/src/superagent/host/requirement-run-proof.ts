import { readSourceRevision, sameSourceRevision } from '../../shared/source-revision.ts'
import type { SourceRevision } from '../../shared/source-revision.ts'
import type { WorkbenchRun } from '../../shared/ports.ts'
import type { AssignmentRecord, EvalRecord, TicketRecord } from './schema.ts'
import type { AssignmentRequirementScope, RequirementVersionBinding } from '../shared/api.ts'
import { sameRequirementScope } from './requirement-bindings.ts'

/** The task's trusted before/after version receipt, exact source, and canonical requirement+AC proof must agree. */
export function formalRunVersionProof(locator:string,input:{ticket:TicketRecord;assignment?:AssignmentRecord;runs:readonly WorkbenchRun[];formalSource?:SourceRevision},acIds:readonly string[]):RequirementVersionBinding[]{
  const id=/^run:([A-Za-z0-9._-]+)$/.exec(locator)?.[1]
  const run=id?input.runs.find(row=>row.taskId===id&&row.projectId===input.ticket.projectId):undefined
  const assignment=input.assignment,execution=run?.requirementExecution
  if(!run||!assignment?.requirementScope||assignment.ticketId!==input.ticket.ticketId||run.status!=='completed'||!run.archiveComplete||!run.effectivePass||run.environmentOverride||!run.environment?.id||!(/^[a-f0-9]{64}$/).test(run.environment.revision)||!execution?.verified||execution.ticketId!==input.ticket.ticketId||execution.assignmentId!==assignment.assignmentId||!sameRequirementScope(assignment.requirementScope,execution.scope)||!sameSourceRevision(readSourceRevision(run.sourceRevision),readSourceRevision(input.formalSource)))return []
  return execution.scope.bindings.flatMap(binding=>{
    const covered=binding.acIds.filter(acId=>acIds.includes(acId)&&input.ticket.acceptance.some(ac=>ac.acId===acId)&&run.passedCases?.some(row=>row.requirementIds.includes(binding.requirementId)&&row.acceptanceCriteria.includes(acId)))
    return covered.length?[{...binding,acIds:covered}]:[]
  })
}

export interface PriorFormalEvidence { evaluation:EvalRecord; assignment:AssignmentRecord }
/** Reuse only independently recorded proof of the exact formal step in delivery.
 * Retain the original assignment/evaluation provenance, never claim a new run. */
export function formalRunProofForEvaluation(locator:string,input:{ticket:TicketRecord;assignment?:AssignmentRecord;runs:readonly WorkbenchRun[];formalSource?:SourceRevision;priorFormalEvidence?:PriorFormalEvidence},acIds:readonly string[]):{bindings:RequirementVersionBinding[];sourceAssignmentId?:string;sourceEvalId?:string}{
  const prior=input.priorFormalEvidence,owner=prior?.assignment,evalRecord=prior?.evaluation
  if(input.ticket.stage==='delivery'&&prior&&owner&&evalRecord&&input.assignment?.stage==='delivery'&&input.assignment.ticketId===input.ticket.ticketId&&acIds.length&&
    owner.assignmentId===evalRecord.assignmentId&&owner.ticketId===input.ticket.ticketId&&owner.stage==='testing'&&owner.status==='ENDED'&&owner.endReason==='COMPLETED'&&
    evalRecord.ticketId===input.ticket.ticketId&&evalRecord.stage==='testing'&&evalRecord.gate==='PASS'&&evalRecord.formalQuality?.source==='workbench-run'&&evalRecord.formalQuality.status==='passed'&&evalRecord.formalQuality.versionEvidenceComplete!==false&&
    sameRequirementScope(owner.requirementScope,input.assignment.requirementScope)&&sameSourceRevision(evalRecord.formalQuality.sourceRevision,input.formalSource)){
    const record=evalRecord.formalQuality.records.find(row=>row.locator===locator&&row.status==='passed'&&acIds.every(id=>row.acIds?.includes(id)))
    if(record){
      const actual=formalRunVersionProof(locator,{...input,assignment:owner},acIds)
      const bindings=actual.flatMap(binding=>{
        const recorded=record.requirementVersions?.find(row=>row.requirementId===binding.requirementId&&row.versionId===binding.versionId&&row.contentHash===binding.contentHash)
        const covered=binding.acIds.filter(id=>recorded?.acIds.includes(id))
        return covered.length?[{...binding,acIds:covered}]:[]
      })
      if(bindings.length||(!input.assignment.requirementScope?.bindings.length&&!owner.requirementScope?.bindings.length))return {bindings,sourceAssignmentId:owner.assignmentId,sourceEvalId:evalRecord.evalId}
    }
  }
  return {bindings:formalRunVersionProof(locator,input,acIds)}
}

/** PR proof is a source-specific subset of verified ACs, never a declaration of full feature acceptance. */
export function prRequirementVersionProofs(evaluations:readonly EvalRecord[],sourceCommit:string,currentScope:AssignmentRequirementScope|undefined):RequirementVersionBinding[]{
  if(!currentScope||!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sourceCommit))return []
  const verified=evaluations.filter(row=>row.gate==='PASS'&&row.formalQuality?.source==='workbench-run'&&row.formalQuality.status==='passed'&&row.formalQuality.sourceCommit===sourceCommit&&row.formalQuality.versionEvidenceComplete!==false).flatMap(row=>row.formalQuality?.records.filter(record=>record.status==='passed').flatMap(record=>record.requirementVersions??[])??[])
  return currentScope.bindings.flatMap(binding=>{
    const covered=binding.acIds.filter(acId=>verified.some(proof=>proof.requirementId===binding.requirementId&&proof.versionId===binding.versionId&&proof.contentHash===binding.contentHash&&proof.acIds.includes(acId)))
    return covered.length?[{...binding,acIds:covered}]:[]
  })
}
