import { describe,expect,it } from 'vitest'
import { captureRequirementScope, sameRequirementScope, requirementVersionBinding, requirementScopeStatus } from '../../src/superagent/host/requirement-bindings.ts'
import type { TicketRecord } from '../../src/superagent/host/schema.ts'
const ticket={projectId:'P',projectRoot:'fixture',stage:'development',links:[{kind:'requirement',id:'REQ-2',title:'x'},{kind:'run',id:'REQ-999',title:'not a requirement'},{kind:'requirement',id:'REQ-1',title:'x'}],origin:{kind:'requirement',id:'REQ-1',title:'x'},scenarioComposition:{source:{assetType:'requirement',assetId:'REQ-3'}}} as TicketRecord
const version=(id:string,versionId:string,status='active')=>({requirementId:id,requirementVersionId:versionId,status,contentHash:'a'.repeat(64),content:{acceptanceCriteria:[{acId:id+'-AC2',text:'Second'},{acId:id+'-AC1',text:'First'}]}})
describe('immutable requirement scope at assignment dispatch',()=>{
 it('captures explicit linked, origin and scenario source requirement versions once; legacy has a separate unbound ID',async()=>{
  const seen:string[]=[];const scope=await captureRequirementScope(ticket,async id=>{seen.push(id);return id==='REQ-3'?undefined:requirementVersionBinding(id,version(id,'V1'))})
  expect(seen).toEqual(['REQ-1','REQ-2','REQ-3']);expect(scope?.unboundRequirementIds).toEqual(['REQ-3'])
  expect(scope?.bindings).toEqual(['REQ-1','REQ-2'].map(id=>({requirementId:id,versionId:'V1',contentHash:'a'.repeat(64),acIds:[id+'-AC1',id+'-AC2']})))
 })
 it('does not infer a binding from a draft, a mismatching ID or malformed hash/ACs',()=>{
  expect(()=>requirementVersionBinding('REQ-1',version('REQ-1','V1','draft'))).toThrow()
  expect(()=>requirementVersionBinding('REQ-1',version('REQ-2','V1'))).toThrow()
  expect(()=>requirementVersionBinding('REQ-1',{...version('REQ-1','V1'),contentHash:'not-a-hash'})).toThrow()
  const v=version('REQ-1','V1');v.content.acceptanceCriteria.push(v.content.acceptanceCriteria[0]);expect(()=>requirementVersionBinding('REQ-1',v)).toThrow()
 })
 it('does not permit retry to silently adopt a later version or turn unknown into verified',async()=>{
  const first=await captureRequirementScope(ticket,async id=>id==='REQ-3'?undefined:requirementVersionBinding(id,version(id,'V1')))
  const second=await captureRequirementScope(ticket,async id=>requirementVersionBinding(id,version(id,'V2')))
  expect(sameRequirementScope(first,first)).toBe(true);expect(sameRequirementScope(first,second)).toBe(false);expect(sameRequirementScope(first,undefined)).toBe(false)
  expect(requirementScopeStatus(first,first)).toBe('legacy-unbound');expect(requirementScopeStatus(first,second)).toBe('changed');expect(requirementScopeStatus(first,undefined)).toBe('unavailable');expect(requirementScopeStatus(undefined,undefined)).toBe('unverified');expect(requirementScopeStatus(second,second)).toBe('current')
  await expect(captureRequirementScope(ticket,async()=>{throw new Error('ledger unavailable')})).rejects.toThrow('ledger unavailable')
 })
 it('does not force bindings for intake/new requirements or fabricate legacy adapter proof',async()=>{
  expect(await captureRequirementScope({...ticket,stage:'requirements'},async()=>{throw new Error('unexpected')})).toBeUndefined()
  expect(await captureRequirementScope(ticket,undefined)).toBeUndefined()
 })
})
