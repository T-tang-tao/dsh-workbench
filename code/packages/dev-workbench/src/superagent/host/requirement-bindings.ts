import type { AssignmentRequirementScope, RequirementVersionBinding } from '../shared/api.ts'
import type { TicketRecord } from './schema.ts'

const BINDING_STAGES=new Set(['design','development','testing','delivery'])
const FULL_HASH=/^[a-f0-9]{64}$/

/** Only host-loaded active-version receipts may yield immutable bindings. */
export function requirementVersionBinding(requirementId:string,value:unknown):RequirementVersionBinding {
  const version=value as {requirementId?:unknown;requirementVersionId?:unknown;status?:unknown;contentHash?:unknown;content?:{acceptanceCriteria?:unknown}}|undefined
  if(!version||version.requirementId!==requirementId||version.status!=='active'||typeof version.requirementVersionId!=='string'||!version.requirementVersionId.trim()||typeof version.contentHash!=='string'||!FULL_HASH.test(version.contentHash)||!Array.isArray(version.content?.acceptanceCriteria))throw new Error(`需求 ${requirementId} 生效版本无法核验`)
  const acIds=version.content.acceptanceCriteria.map(row=>row?.acId)
  if(acIds.some(id=>typeof id!=='string'||!id.trim())||new Set(acIds).size!==acIds.length)throw new Error(`需求 ${requirementId} 验收标准身份无法核验`)
  return {requirementId,versionId:version.requirementVersionId,contentHash:version.contentHash,acIds:[...acIds].sort()}
}

export function explicitRequirementIds(ticket:TicketRecord):string[]{
  return [...new Set([
    ...ticket.links.filter(link=>link.kind==='requirement').map(link=>link.id),
    ...(ticket.origin?.kind==='requirement'?[ticket.origin.id]:[]),
    ...(ticket.scenarioComposition?.source?.assetType==='requirement'?[ticket.scenarioComposition.source.assetId]:[]),
  ].filter(id=>!!id?.trim()))].sort()
}

/** Undefined means legacy adapter or a stage that does not consume a frozen requirement. */
export async function captureRequirementScope(ticket:TicketRecord,lookup:((id:string)=>Promise<RequirementVersionBinding|undefined>)|undefined):Promise<AssignmentRequirementScope|undefined>{
  if(!BINDING_STAGES.has(ticket.stage)||!lookup)return undefined
  const ids=explicitRequirementIds(ticket);if(!ids.length)return undefined
  if(ids.length>100)throw new Error('任务关联需求超过 100 项；请拆分执行范围')
  const bindings:RequirementVersionBinding[]=[],unboundRequirementIds:string[]=[]
  for(const id of ids){
    const binding=await lookup(id)
    if(!binding){unboundRequirementIds.push(id);continue}
    if(binding.requirementId!==id)throw new Error(`需求 ${id} 版本回执范围不一致`)
    bindings.push({...binding,acIds:[...binding.acIds]})
  }
  return {bindings,unboundRequirementIds}
}
export function sameRequirementScope(left:AssignmentRequirementScope|undefined,right:AssignmentRequirementScope|undefined):boolean{
  if(!left||!right)return left===right
  return JSON.stringify(left)===JSON.stringify(right)
}

export function requirementScopeStatus(expected:AssignmentRequirementScope|undefined,current:AssignmentRequirementScope|undefined):'current'|'legacy-unbound'|'unverified'|'changed'|'unavailable'{
  if(!expected)return 'unverified'
  if(!current)return 'unavailable'
  if(!sameRequirementScope(expected,current))return 'changed'
  return expected.unboundRequirementIds.length?'legacy-unbound':'current'
}
