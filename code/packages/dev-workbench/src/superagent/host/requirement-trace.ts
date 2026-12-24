import { isAbsolute, relative, resolve } from 'node:path'
import type { AssignmentRecord, DeliverableRecord, EvalRecord, TicketRecord } from './schema.ts'
import type { RequirementDeliveryTrace, RequirementTraceTicket } from '../shared/requirement-trace.ts'

interface Input {
  projectId: string
  projectRoot: string
  requirementId: string
  tickets: readonly TicketRecord[]
  evalsFor: (ticketId: string) => readonly EvalRecord[]
  deliverablesFor: (ticketId: string) => readonly DeliverableRecord[]
  assignmentsFor?: (ticketId:string)=>readonly AssignmentRecord[]
  cursor?: string
  limit?: number
}
const ref = /^[A-Za-z0-9._-]{1,160}$/
const sha = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i
function pullRequestUrl(url:string,number:number):string|undefined {
  const match=/^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/([1-9][0-9]*)$/.exec(url)
  return match&&match[0]===url&&Number(match[3])===number&&![match[1],match[2]].some(part=>part==='.'||part==='..')?url:undefined
}

/** Only confirmed, scoped ledger records may create trace links; a report claim never does. */
export function buildRequirementTrace(input: Input): RequirementDeliveryTrace {
  const {projectId,projectRoot,requirementId}=input
  if (!projectId.trim() || !requirementId.trim() || !isAbsolute(projectRoot)) throw new Error('projectId and requirementId required')
  const limit=input.limit??20
  if (!Number.isInteger(limit)||limit<1||limit>50) throw new Error('trace limit must be 1–50')
  const matches=input.tickets.filter(ticket=>ticket.projectId===projectId&&!!ticket.projectRoot&&isAbsolute(ticket.projectRoot)&&relative(resolve(projectRoot),resolve(ticket.projectRoot))===''&&(!ticket.creationReceipt||ticket.creationReceipt.complete)).flatMap(ticket=>{
    const evaluations=input.evalsFor(ticket.ticketId).filter(row=>row.ticketId===ticket.ticketId)
    const verified=evaluations.filter(row=>row.gate==='PASS'&&row.stage==='requirements').flatMap(row=>(row.verifiedRequirements??[])
      .filter(version=>version.requirementId===requirementId)
      .map(version=>({versionId:version.versionId,evalId:row.evalId,assignmentId:row.assignmentId,recordedAt:row.createdAt})))
    const assignmentVersions=(input.assignmentsFor?.(ticket.ticketId)??[]).filter(row=>row.ticketId===ticket.ticketId).flatMap(row=>(row.requirementScope?.bindings??[])
      .filter(binding=>binding.requirementId===requirementId)
      .map(binding=>({assignmentId:row.assignmentId,stage:row.stage,versionId:binding.versionId,contentHash:binding.contentHash,acIds:binding.acIds,recordedAt:row.createdAt})))
    const attached=ticket.links.some(link=>link.kind==='requirement'&&link.id===requirementId)||ticket.origin?.kind==='requirement'&&ticket.origin.id===requirementId||ticket.scenarioComposition?.source?.assetType==='requirement'&&ticket.scenarioComposition.source.assetId===requirementId
    return attached||verified.length||assignmentVersions.length?[{ticket,evaluations,verified,assignmentVersions}]:[]
  }).sort((a,b)=>a.ticket.ticketId.localeCompare(b.ticket.ticketId))
  const offset=input.cursor===undefined?0:matches.findIndex(row=>row.ticket.ticketId===input.cursor)+1
  if(input.cursor!==undefined&&!offset)throw new Error('invalid trace cursor')
  const tickets:RequirementTraceTicket[]=matches.slice(offset,offset+limit).map(({ticket,evaluations,verified,assignmentVersions})=>{
    const reported=[...new Set(input.deliverablesFor(ticket.ticketId).filter(row=>row.ticketId===ticket.ticketId&&row.assetKind==='requirement'&&row.assetId===requirementId&&row.assetVersionId).map(row=>row.assetVersionId!))]
    const runs:RequirementTraceTicket['runs']=ticket.links.filter(link=>link.kind==='run'&&ref.test(link.id)).map(link=>({reference:link.id,kind:'ticket-link',status:'unverified',acIds:[],versionBinding:'unknown'}))
    for(const evaluation of evaluations){
      const quality=evaluation.formalQuality
      if(quality?.source!=='workbench-run')continue
      for(const record of quality.records){
        const reference=record.locator.startsWith('run:')?record.locator.slice(4):''
        if(!ref.test(reference))continue
        const requirementVersion=record.status==='passed'?record.requirementVersions?.find(proof=>proof.requirementId===requirementId):undefined
        runs.push({reference,kind:'formal-task',status:record.status,acIds:record.acIds??[],evalId:evaluation.evalId,assignmentId:evaluation.assignmentId,recordedAt:evaluation.createdAt,sourceCommit:quality.sourceCommit&&sha.test(quality.sourceCommit)?quality.sourceCommit:undefined,versionBinding:requirementVersion?'verified':'unknown',...(requirementVersion?{requirementVersion}:{}),...(record.sourceAssignmentId&&record.sourceEvalId&&ref.test(record.sourceAssignmentId)&&ref.test(record.sourceEvalId)?{sourceAssignmentId:record.sourceAssignmentId,sourceEvalId:record.sourceEvalId}:{})})
      }
    }
    const pr=ticket.pullRequest
    const commit=(value:string|undefined)=>value&&sha.test(value)?value:undefined
    const createdRequirementVersion=pr?.createdRequirementVersions?.find(row=>row.requirementId===requirementId),mergedRequirementVersion=pr?.mergedRequirementVersions?.find(row=>row.requirementId===requirementId)
    const pullRequest=pr?{number:pr.number,url:pullRequestUrl(pr.url,pr.number),branch:pr.branch,base:pr.base,state:pr.state,mergeCommit:commit(pr.mergeCommit),createdSourceCommit:commit(pr.createdSourceCommit),createdBaseCommit:commit(pr.createdBaseCommit),mergedSourceCommit:commit(pr.mergedSourceCommit),mergedBaseCommit:commit(pr.mergedBaseCommit),mergedBy:pr.state==='MERGED'&&commit(pr.mergeCommit)?pr.mergedBy:undefined,versionBinding:createdRequirementVersion||mergedRequirementVersion?'verified' as const:'unknown' as const,...(createdRequirementVersion?{createdRequirementVersion}:{}),...(mergedRequirementVersion?{mergedRequirementVersion}:{})}:undefined
    return {ticketId:ticket.ticketId,title:ticket.title,status:ticket.status,verifiedVersions:verified,reportedVersions:reported,assignmentVersions,acceptance:ticket.acceptance.map(({acId,text,status})=>({acId,text,status})),runs,pullRequest}
  })
  return {projectId,requirementId,total:matches.length,tickets,...(offset+tickets.length<matches.length?{nextCursor:tickets.at(-1)?.ticketId}:{})}
}
