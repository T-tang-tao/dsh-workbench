import { createHash, randomUUID } from 'node:crypto'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'
import type { FeedbackWorkflowBinding, FeedbackWorkflowLookup, FeedbackWorkflowStage, FeedbackWorkflowStageView } from '../shared/api.ts'

const stage = z.object({draft:z.string(),draftRevision:z.number(),approvedRevision:z.number().nullable(),summary:z.string()})
export const feedbackWorkflowSchema = z.object({workspaceRoot:z.string(),projectId:z.string(),feedbackId:z.string(),sessionId:z.string(),workflowId:z.string().optional(),sessionIds:z.array(z.string()).optional(),requirementId:z.string().optional(),revision:z.number(),functionalCases:z.boolean(),stages:z.object({requirement:stage,proposal:stage,development:stage,functionalCases:stage.optional(),verification:stage})})
export const feedbackWorkflowDomain=defineDomain({name:'dev_workbench_feedback_workflows',version:1,tables:{workflows:domainTable(feedbackWorkflowSchema)}})
type StoredRecord=z.infer<typeof feedbackWorkflowSchema>
export type WorkflowRecord=Omit<StoredRecord,'workflowId'|'sessionIds'|'requirementId'|'stages'> & {workflowId:string;sessionIds:string[];requirementId:string;stages:StoredRecord['stages'] & {functionalCases:FeedbackWorkflowStageView}}
export interface WorkflowStore { entries():Iterable<[string,StoredRecord]>; put(key:string,value:StoredRecord):Promise<unknown> }
const key=(workspaceRoot:string,sessionId:string)=>JSON.stringify([workspaceRoot,sessionId])
const empty=():FeedbackWorkflowStageView=>({draft:'',draftRevision:0,approvedRevision:null,summary:''})
function normalize(id:string,record:StoredRecord):WorkflowRecord {
  return {...record,workflowId:record.workflowId??'legacy-'+createHash('sha256').update(id).digest('hex'),sessionIds:record.sessionIds??[record.sessionId],requirementId:record.requirementId??'',stages:{...record.stages,functionalCases:record.stages.functionalCases??empty()}}
}
export class FeedbackWorkflows {
  private queue:Promise<unknown>=Promise.resolve()
  constructor(private readonly store:WorkflowStore) {}
  private serial<T>(action:()=>Promise<T>):Promise<T> { const result=this.queue.then(action);this.queue=result.catch(()=>{});return result }
  private records():Array<[string,WorkflowRecord]> {return [...this.store.entries()].map(([id,item])=>[id,normalize(id,item)])}
  find(request:FeedbackWorkflowLookup):WorkflowRecord | undefined {
    if(!request.sessionId&&!request.workflowId&&!request.feedbackId&&!request.requirementId)throw new Error('Workflow lookup requires an identifier')
    if(!request.sessionId&&!request.projectId)throw new Error('Workflow lookup requires a project')
    const matches=this.records().map(([,item])=>item).filter(item=>item.workspaceRoot===request.workspaceRoot&&(!request.projectId||item.projectId===request.projectId)&&(!request.sessionId||item.sessionIds.includes(request.sessionId))&&(!request.workflowId||item.workflowId===request.workflowId)&&(!request.feedbackId||item.feedbackId===request.feedbackId)&&(!request.requirementId||item.requirementId===request.requirementId))
    if(matches.length>1)throw new Error('Ambiguous workflow binding')
    return matches[0]
  }
  get(workspaceRoot:string,sessionId:string):WorkflowRecord | undefined {return this.find({workspaceRoot,sessionId})}
  bind(binding:FeedbackWorkflowBinding):Promise<WorkflowRecord> {return this.serial(async()=>{
    if(!binding.sessionId?.trim()||!binding.projectId?.trim())throw new Error('Workflow binding requires project and session')
    const session=this.get(binding.workspaceRoot,binding.sessionId)
    const target=binding.workflowId?this.find({workspaceRoot:binding.workspaceRoot,projectId:binding.projectId,workflowId:binding.workflowId}):undefined
    if(binding.workflowId&&!target)throw new Error('Workflow binding not found')
    if(session&&target&&session.workflowId!==target.workflowId)throw new Error('Session already bound to another workflow')
    const old=target??session
    if(old){
      if(old.projectId!==binding.projectId||(binding.workflowId&&old.workflowId!==binding.workflowId)||(binding.feedbackId&&old.feedbackId&&old.feedbackId!==binding.feedbackId)||(binding.requirementId&&old.requirementId&&old.requirementId!==binding.requirementId))throw new Error('Session already bound to another feedback or workflow')
      const changed=!old.sessionIds.includes(binding.sessionId)||!!(binding.feedbackId&&!old.feedbackId)||!!(binding.requirementId&&!old.requirementId)
      if(!changed)return old
      if(!Number.isSafeInteger(binding.expectedRevision)||binding.expectedRevision!==old.revision)throw new Error('Workflow revision conflict')
      const record=structuredClone(old);if(!record.sessionIds.includes(binding.sessionId))record.sessionIds.push(binding.sessionId)
      if(binding.feedbackId)record.feedbackId=binding.feedbackId
      if(binding.requirementId)record.requirementId=binding.requirementId
      record.revision++
      const entry=this.records().find(([,item])=>item.workspaceRoot===old.workspaceRoot&&item.workflowId===old.workflowId)!
      await this.store.put(entry[0],record);return record
    }
    const record:WorkflowRecord={workspaceRoot:binding.workspaceRoot,projectId:binding.projectId,feedbackId:binding.feedbackId??'',requirementId:binding.requirementId??'',sessionId:binding.sessionId,sessionIds:[binding.sessionId],workflowId:randomUUID(),revision:1,functionalCases:false,stages:{requirement:empty(),proposal:empty(),development:empty(),functionalCases:empty(),verification:empty()}}
    await this.store.put(key(binding.workspaceRoot,binding.sessionId),record);return record
  })}
  change(binding:FeedbackWorkflowBinding,revision:number,apply:(record:WorkflowRecord)=>void):Promise<WorkflowRecord> {return this.serial(async()=>{
    const old=this.get(binding.workspaceRoot,binding.sessionId)
    if(!old||old.projectId!==binding.projectId||(binding.feedbackId!==undefined&&old.feedbackId!==binding.feedbackId)||(binding.requirementId!==undefined&&old.requirementId!==binding.requirementId)||(binding.workflowId&&old.workflowId!==binding.workflowId))throw new Error('Workflow binding not found')
    if(!Number.isSafeInteger(revision)||old.revision!==revision)throw new Error('Workflow revision conflict')
    const record=structuredClone(old);apply(record);record.revision++
    const entry=this.records().find(([,item])=>item.workspaceRoot===old.workspaceRoot&&item.workflowId===old.workflowId)!
    await this.store.put(entry[0],record);return record
  })}
}
export function updateStage(record:WorkflowRecord,name:FeedbackWorkflowStage,draft:string,summary:string):void {
  if(!Object.hasOwn(record.stages,name)||typeof draft!=='string'||typeof summary!=='string')throw new Error('Invalid workflow stage or content')
  const item=record.stages[name]
  if(item.draft!==draft){item.draft=draft;item.draftRevision++;item.approvedRevision=null}
  item.summary=summary
}
