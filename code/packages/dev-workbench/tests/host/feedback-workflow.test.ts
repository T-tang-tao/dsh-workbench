import { describe, expect, it } from 'vitest'
import { FeedbackWorkflows, updateStage } from '../../src/host/feedback-workflow.ts'
import type { WorkflowRecord } from '../../src/host/feedback-workflow.ts'
import { TestWorkbench } from '../../src/host/index.ts'
import { withCallerSession } from '../../src/host/call-session.ts'
import { workspaceIdentity } from '../../src/host/project-operations.ts'

const binding={workspaceRoot:'workspace',projectId:'project',feedbackId:'feedback',sessionId:'session'}
function setup(){
  const data=new Map<string,WorkflowRecord>()
  const store={entries:()=>data.entries(),put:async(key:string,value:WorkflowRecord)=>{data.set(key,structuredClone(value))}}
  return {data,store,service:new FeedbackWorkflows(store)}
}
describe('workflow host security and projections',()=>{
  it('verifies asset links and recovers a feedback workflow from its requirement',async()=>{
    const {service}=setup();const workspaceRoot=workspaceIdentity('workspace')
    const asset={errors:[],feedback:[{id:'f',linkedRequirementId:'r'}],requirements:[{id:'r'},{id:'other'}],proposals:[]}
    let reads=0
    const target=Object.assign(Object.create(TestWorkbench.prototype),{initialization:Promise.resolve(),workflows:service,snapshot:()=>({workspaceRoot}),validateWorkspace:()=>({workspaceRoot}),projectOperation:async(_config:unknown,_id:unknown,operation:()=>Promise<unknown>)=>operation(),query:async()=>{reads++;return asset}}) as TestWorkbench
    const signal=new AbortController().signal
    const first=await target.bindFeedbackWorkflow({workspaceRoot,projectId:'p',sessionId:'a',feedbackId:'f'},signal)
    expect(reads).toBe(1)
    expect(first.assets.requirement?.id).toBe('r')
    expect((await target.getFeedbackWorkflow({workspaceRoot,projectId:'p',requirementId:'r'},signal))?.workflowId).toBe(first.workflowId)
    await expect(target.bindFeedbackWorkflow({workspaceRoot,projectId:'p',sessionId:'b',requirementId:'r'},signal)).rejects.toThrow('explicit selection')
    await expect(target.bindFeedbackWorkflow({workspaceRoot,projectId:'p',sessionId:'b',workflowId:first.workflowId,expectedRevision:first.revision,requirementId:'other'},signal)).rejects.toThrow('bindings conflict')
    const attached=await target.bindFeedbackWorkflow({workspaceRoot,projectId:'p',sessionId:'b',workflowId:first.workflowId,expectedRevision:first.revision,requirementId:'r'},signal)
    expect(attached.assets.requirement?.id).toBe('r')
    await expect(withCallerSession('other',()=>target.getFeedbackWorkflow({workspaceRoot,projectId:'p',workflowId:first.workflowId},signal))).rejects.toThrow('Session mismatch')
    await expect(withCallerSession('other',()=>target.updateFeedbackWorkflow({workspaceRoot,projectId:'p',workflowId:first.workflowId,expectedRevision:attached.revision,stage:'functionalCases',draft:'x',summary:''},signal))).rejects.toThrow('not found')
  })
  it('projects current assets for identity-keyed workflow records', async () => {
    const {service}=setup()
    const real='/real/workspace'
    const identity=workspaceIdentity(real)
    await service.bind({...binding,workspaceRoot:identity})
    const asset={errors:[],feedback:[{id:'feedback',linkedRequirementId:'r1'}],requirements:[{id:'r1',status:'draft'}],proposals:[{id:'p1',linkedRequirementIds:['r1'],linkedFeedbackIds:[]}]}
    const target=Object.assign(Object.create(TestWorkbench.prototype),{
      initialization:Promise.resolve(),workflows:service,
      snapshot:()=>({workspaceRoot:real}),
      validateWorkspace:(path:string)=>{if(path!==real)throw new Error('workflow record path must not be validated as a workspace path');return {workspaceRoot:real}},
      projectOperation:async(_config:unknown,_id:unknown,operation:()=>Promise<unknown>)=>operation(),
      query:async()=>asset,
    }) as TestWorkbench
    const signal=new AbortController().signal
    const view=await target.getFeedbackWorkflow({workspaceRoot:real,sessionId:'session'},signal)
    expect(view?.assets.available).toBe(true)
    expect(view?.assets.requirement?.id).toBe('r1')
    expect(view?.assets.proposals.map(item=>item.id)).toEqual(['p1'])
  })
  it('projects the single project requirement when the workflow has no explicit binding', async () => {
    const {service}=setup()
    const real='/real/workspace'
    const identity=workspaceIdentity(real)
    await service.bind({...binding,feedbackId:'',workspaceRoot:identity})
    const asset={errors:[],feedback:[],requirements:[{id:'r1',status:'draft'}],proposals:[{id:'p1',linkedRequirementIds:['r1'],linkedFeedbackIds:[]}]}
    const target=Object.assign(Object.create(TestWorkbench.prototype),{
      initialization:Promise.resolve(),workflows:service,
      snapshot:()=>({workspaceRoot:real}),
      validateWorkspace:()=>({workspaceRoot:real}),
      projectOperation:async(_config:unknown,_id:unknown,operation:()=>Promise<unknown>)=>operation(),
      query:async()=>asset,
    }) as TestWorkbench
    const signal=new AbortController().signal
    const view=await target.getFeedbackWorkflow({workspaceRoot:real,sessionId:'session'},signal)
    expect(view?.assets.requirement?.id).toBe('r1')
    expect(view?.assets.proposals.map(item=>item.id)).toEqual(['p1'])
  })
  it('uses trusted session identity, rejects Agent approvals, and projects current assets',async()=>{
    const {service}=setup();const workspaceRoot=workspaceIdentity('workspace')
    const bound={...binding,workspaceRoot}
    await service.bind(bound)
    let fail=false
    const asset={errors:[],feedback:[{id:'feedback',linkedRequirementId:'r1'}],requirements:[{id:'r1',status:'draft'}],proposals:[]}
    const target=Object.assign(Object.create(TestWorkbench.prototype),{
      initialization:Promise.resolve(),workflows:service,snapshot:()=>({workspaceRoot}),
      validateWorkspace:()=>({workspaceRoot}),
      projectOperation:async(_config:unknown,_id:unknown,operation:()=>Promise<unknown>)=>operation(),
      query:async()=>{if(fail)throw new Error('asset read failed');return asset},
    }) as TestWorkbench
    const signal=new AbortController().signal
    const request={workspaceRoot,projectId:'project',feedbackId:'feedback',expectedRevision:1,stage:'requirement' as const,draft:'draft',summary:''}
    await expect(target.updateFeedbackWorkflow(request,signal)).rejects.toThrow('Agent session required')
    await expect(withCallerSession('forged',()=>target.updateFeedbackWorkflow(request,signal))).rejects.toThrow('not found')
    const updated=await withCallerSession('session',()=>target.updateFeedbackWorkflow(request,signal))
    expect(updated.assets.requirement?.status).toBe('draft')
    const approval={...bound,expectedRevision:updated.revision,stage:'requirement' as const,draftRevision:1}
    await expect(withCallerSession('session',()=>target.approveFeedbackWorkflow(approval,signal))).rejects.toThrow('Only a human')
    await expect(withCallerSession('forged',()=>target.getFeedbackWorkflow({workspaceRoot,sessionId:'session'},signal))).rejects.toThrow('Session mismatch')
    const approved=await target.approveFeedbackWorkflow(approval,signal)
    expect(approved.stages.requirement.approvedRevision).toBe(1)
    asset.requirements[0]!.status='active'
    expect((await target.getFeedbackWorkflow({workspaceRoot,sessionId:'session'},signal))?.assets.requirement?.status).toBe('active')
    fail=true
    const unknown=await target.getFeedbackWorkflow({workspaceRoot,sessionId:'session'},signal)
    expect(unknown?.assets).toMatchObject({available:false,error:'asset read failed',requirement:null})
  })
})
describe('cross-entry workflow persistence',()=>{
  it('restores legacy records and attaches sessions with optimistic revisions',async()=>{
    const {data,store,service}=setup()
    const legacy={...binding,revision:4,functionalCases:false,stages:{requirement:{draft:'old',draftRevision:1,approvedRevision:1,summary:''},proposal:{draft:'',draftRevision:0,approvedRevision:null,summary:''},development:{draft:'',draftRevision:0,approvedRevision:null,summary:''},verification:{draft:'',draftRevision:0,approvedRevision:null,summary:''}}}
    data.set(JSON.stringify(['workspace','session']),legacy as WorkflowRecord)
    const restored=service.get('workspace','session')!
    expect(new FeedbackWorkflows(store).get('workspace','session')?.workflowId).toBe(restored.workflowId)
    await expect(service.bind({...binding,sessionId:'second',workflowId:restored.workflowId,expectedRevision:3})).rejects.toThrow('revision conflict')
    const attached=await service.bind({...binding,sessionId:'second',workflowId:restored.workflowId,expectedRevision:4})
    expect(attached.sessionIds).toEqual(['session','second'])
    const updated=await service.change({...binding,sessionId:'second',workflowId:attached.workflowId},5,item=>updateStage(item,'functionalCases','manual case',''))
    expect(updated.stages.functionalCases.draft).toBe('manual case')
    expect(service.get('workspace','session')?.revision).toBe(6)
    expect(data.size).toBe(1)
  })
  it('supports independent workflows and refuses ambiguous asset lookup',async()=>{
    const {service}=setup()
    const first=await service.bind({workspaceRoot:'workspace',projectId:'project',sessionId:'a'})
    expect(first.feedbackId).toBe('')
    await service.bind({workspaceRoot:'workspace',projectId:'project',sessionId:'b',requirementId:'r'})
    await service.bind({workspaceRoot:'workspace',projectId:'project',sessionId:'c',requirementId:'r'})
    expect(()=>service.find({workspaceRoot:'workspace',projectId:'project',requirementId:'r'})).toThrow('Ambiguous')
    expect(service.find({workspaceRoot:'workspace',projectId:'project',workflowId:first.workflowId})?.sessionId).toBe('a')
  })
})

describe('feedback workflow persistence',()=>{
  it('restores session bindings and rejects reuse for another feedback',async()=>{
    const {store,service}=setup();const first=await service.bind(binding)
    expect(first.functionalCases).toBe(false)
    expect(new FeedbackWorkflows(store).get('workspace','session')).toEqual(first)
    await expect(service.bind({...binding,feedbackId:'other'})).rejects.toThrow('already bound')
    expect(service.get('other workspace','session')).toBeUndefined()
  })
  it('serializes revision checks and resets approval on draft changes',async()=>{
    const {service}=setup();await service.bind(binding)
    const updated=await service.change(binding,1,item=>updateStage(item,'requirement','draft','summary'))
    const approved=await service.change(binding,updated.revision,item=>{item.stages.requirement.approvedRevision=item.stages.requirement.draftRevision})
    const results=await Promise.allSettled([
      service.change(binding,approved.revision,item=>updateStage(item,'requirement','revised','summary')),
      service.change(binding,approved.revision,item=>{item.functionalCases=true}),
    ])
    expect(results.map(result=>result.status)).toEqual(['fulfilled','rejected'])
    const final=service.get('workspace','session')!
    expect(final.stages.requirement.approvedRevision).toBeNull()
    expect(final.stages.requirement.draftRevision).toBe(2)
    await expect(service.change({...binding,sessionId:'forged'},final.revision,()=>{})).rejects.toThrow('not found')
  })
})
