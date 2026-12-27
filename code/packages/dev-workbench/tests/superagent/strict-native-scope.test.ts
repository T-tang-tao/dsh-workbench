import { mkdtempSync, mkdirSync, writeFileSync, linkSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PolicyEngine } from '../../src/superagent/host/policy.ts'
import { DEFAULT_CONFIG } from '../../src/superagent/host/config.ts'
import type { Store } from '../../src/superagent/host/store.ts'
import type { TicketRecord } from '../../src/superagent/host/schema.ts'
import type { PlanStep } from '../../src/superagent/shared/api.ts'
import { strictDevelopmentBlocker } from '../../src/superagent/host/strict-native-scope.ts'
import { TEST_DEVELOPMENT_AGENT } from '../../src/superagent/host/agents.ts'

const worker = {sessionId:'sa-worker-strict',ticketId:'T',assignmentId:'A',agentId:'agent-developer',role:'worker' as const,preset:'development-engineer'}
const fixture = (root:string, stage='development', strict=true) => {
  const ticket={ticketId:'T',projectId:'P',projectRoot:root,stage,status:'IN_PROGRESS',kind:'analysis',activeAssignmentId:'A'}
  const assignment={assignmentId:'A',ticketId:'T',currentSessionId:worker.sessionId,status:'RUNNING',isolationId:'I'}
  const lease={isolationId:'I',ticketId:'T',assignmentId:'A',sessionId:worker.sessionId,executionRoot:root,status:'leased',intent:'write'}
  const session={...worker,executionRoot:root,isolationId:'I',status:'RUNNING'}
  const store={ticket:()=>ticket,assignment:()=>assignment,session:()=>session,isolation:()=>lease,policy:()=>({version:1,permissionCeiling:'workspace-write',allowedTools:[],deniedTools:[],network:false}),mandates:()=>[{operation:'pwsh',scope:'ticket',policyVersion:1}]} as unknown as Store
  const engine=new PolicyEngine(store,{...DEFAULT_CONFIG,strictNativeToolScope:strict});engine.register(worker)
  return {engine,assignment,lease,ticket}
}
const reject=(engine:PolicyEngine,tool:string,args:unknown)=>expect(engine.check(worker.sessionId,tool,args)?.hard).toBe(true)

describe('strict native tool scope (not an OS read sandbox)',()=>{
  it('allows only explicit regular lease files and rejects reads outside the lease, aliases, traversal, and arbitrary execution before approvals',()=>{
    const temp=mkdtempSync(join(tmpdir(),'strict-workbench-'));const root=join(temp,'project'),other=join(temp,'other');mkdirSync(root);mkdirSync(other)
    const inside=join(root,'todo.py'),outside=join(other,'synthetic.txt'),alias=join(root,'hardlink.txt');writeFileSync(inside,'fixture');writeFileSync(outside,'synthetic');linkSync(outside,alias)
    try{
      const {engine,lease,assignment,ticket}=fixture(root)
      expect(engine.check(worker.sessionId,'read',{file_path:inside})).toBeUndefined()
      expect(engine.check(worker.sessionId,'write',{file_path:join(root,'new.py'),content:'x'})).toBeUndefined()
      for(const path of [outside,alias,'todo.py',join(root,'missing'),root+'/../other/synthetic.txt'])reject(engine,'read',{file_path:path})
      for(const tool of ['pwsh','bash','glob','grep','run_code','terminal','external_plugin_tool'])reject(engine,tool,{command:'Get-Location',path:root})
      reject(engine,'write',{file_path:outside,content:'x'});reject(engine,'write',{file_path:join(root,'.git'),content:'x'})
      expect(engine.check(worker.sessionId,'dsh_dev_get_project',{projectId:'P'})).toBeUndefined();reject(engine,'dsh_dev_get_project',{projectId:'Q'});reject(engine,'dsh_dev_get_project',{projectId:'P',workspaceRoot:other});reject(engine,'dsh_dev_get_workspace',{});reject(engine,'dsh_dev_collect_cases',{projectId:'P'})
      expect(engine.check(worker.sessionId,'skill',{name:'requirement-writing'})).toBeUndefined();reject(engine,'skill',{name:'unrelated-private-skill'})
      for (const op of ['status','diff','commit','push']) reject(engine,'dsh_superagent_git',{ticketId:'T',op}) // host Git requires separate execution authorization
      lease.status='released';reject(engine,'read',{file_path:inside});lease.status='leased';assignment.status='PAUSED';reject(engine,'read',{file_path:inside});assignment.status='RUNNING';ticket.status='PAUSED';reject(engine,'read',{file_path:inside})
    }finally{rmSync(temp,{recursive:true,force:true})}
  })
  it('blocks native writes in analysis, and leaves explicitly legacy non-strict behavior unchanged',()=>{
    const temp=mkdtempSync(join(tmpdir(),'strict-workbench-'));const f=join(temp,'todo.py');writeFileSync(f,'x')
    try{const {engine}=fixture(temp,'analysis');reject(engine,'write',{file_path:f,content:'x'});expect(engine.check(worker.sessionId,'read',{file_path:f})).toBeUndefined();expect(fixture(temp,'analysis',false).engine.check(worker.sessionId,'pwsh',{command:'Get-Location'})).toBeUndefined()}finally{rmSync(temp,{recursive:true,force:true})}
  })
  it('allows only explicit project feedback reads without opening workflow or mutation access',()=>{
    const temp=mkdtempSync(join(tmpdir(),'strict-feedback-'))
    try{
      const {engine}=fixture(temp,'requirements')
      engine.register({sessionId:'sa-control-feedback',ticketId:'',assignmentId:'',agentId:'agent-orchestrator',role:'orchestrator',preset:'workbench-orchestrator',projectIds:['P']})
      for(const session of [worker.sessionId,'sa-control-feedback']){
        expect(engine.check(session,'dsh_dev_get_feedback',{projectId:'P'})).toBeUndefined()
        for(const args of [{},{projectId:'Q'},{projectId:'P',workspaceRoot:temp},{projectId:'P',request:{projectId:'Q'}}])expect(engine.check(session,'dsh_dev_get_feedback',args)?.hard).toBe(true)
        for(const tool of ['dsh_dev_get_feedback_workflow','dsh_dev_update_feedback_workflow','dsh_dev_create_feedback','dsh_dev_update_feedback'])expect(engine.check(session,tool,{projectId:'P'})?.hard).toBe(true)
      }
    }finally{rmSync(temp,{recursive:true,force:true})}
  })
  for (const strict of [false,true]) it(`enforces explicit project scope without changing unrelated professional calls (${strict})`,()=>{
    const {engine,ticket}=fixture('C:/synthetic-project','requirements',strict)
    const main='sa-multi-project';engine.register({sessionId:main,ticketId:'',assignmentId:'',agentId:'agent-orchestrator',role:'orchestrator',preset:'workbench-orchestrator',projectIds:['P','Q']})
    const noProject='sa-no-project';engine.register({sessionId:noProject,ticketId:'',assignmentId:'',agentId:'agent-orchestrator',role:'orchestrator',preset:'workbench-orchestrator',projectIds:[]})
    expect(engine.check(worker.sessionId,'dsh_dev_get_feedback',{projectId:'P'})).toBeUndefined()
    for(const args of [{projectId:'Q'},{request:{projectId:'Q'}},{projectId:'P',request:{projectId:'Q'}},{projectId:''},{projectId:null}])reject(engine,'dsh_dev_get_feedback',args)
    expect(engine.check(main,'dsh_dev_get_feedback',{projectId:'Q'})).toBeUndefined()
    expect(engine.check(main,'dsh_dev_get_overview',{request:{projectIds:['P','Q']}})).toBeUndefined()
    expect(engine.check(worker.sessionId,'dsh_dev_get_overview',{request:{projectIds:['P']}})).toBeUndefined()
    for(const args of [{request:{projectIds:[]}},{request:{projectIds:['P','X']}},{request:{projectIds:['P',null]}},{request:{projectIds:'P'}},{projectId:'P'},{},{projectIds:['P'],request:{projectIds:['X']}}])expect(engine.check(main,'dsh_dev_get_overview',args)?.hard).toBe(true)
    expect(engine.check(noProject,'dsh_dev_get_feedback',{projectId:'P'})?.hard).toBe(true)
    expect(engine.check(noProject,'dsh_dev_get_overview',{request:{projectIds:['P']}})?.hard).toBe(true)
    for(const tool of ['dsh_dev_get_cockpit','dsh_dev_preview_project'])expect(engine.check(main,tool,{})?.hard).toBe(true)
    expect(engine.check('professional-session','dsh_dev_get_overview',{request:{projectIds:[]}})).toBeUndefined()
    expect(engine.check(main,'dsh_dev_create_feedback',{projectId:'P'})?.hard).toBe(true)
    ticket.stage='design'
    expect(engine.check(worker.sessionId,'dsh_dev_create_proposal',{request:{projectId:'Q'}})?.hard).toBe(true)
  })
  it('does not confer broad project or native filesystem access on a strict orchestrator',()=>{
    const store={ticket:(id:string)=>({ticketId:id,projectId:id==='A'?'P':'Q'})} as unknown as Store
    const engine=new PolicyEngine(store,{...DEFAULT_CONFIG,strictNativeToolScope:true});engine.register({sessionId:'sa-control',ticketId:'',assignmentId:'',agentId:'agent-orchestrator',role:'orchestrator',preset:'workbench-orchestrator',projectIds:['P']})
    expect(engine.check('sa-control','dsh_superagent_read',{ticketId:'A'})).toBeUndefined()
    expect(engine.check('sa-control','dsh_superagent_read',{ticketId:'B'})?.hard).toBe(true)
    expect(engine.check('sa-control','dsh_dev_get_project',{projectId:'P',workspaceRoot:'other'})?.hard).toBe(true)
    expect(engine.check('sa-control','read',{file_path:'unscoped'})?.hard).toBe(true)
  })
})

it('keeps preflight limited to ordinary development without granting any new tool capability', () => {
  const step: PlanStep = { id: 's', title: 'Develop', instruction: 'Implement', stage: 'development', agentId: 'agent-developer', role: 'execute' }
  const ticket = { stage: 'development', kind: 'requirement' } as TicketRecord
  expect(strictDevelopmentBlocker(true, ticket, step)).toMatch(/受限执行器/)
  expect(strictDevelopmentBlocker(true, ticket)).toMatch(/受限执行器/)
  expect(strictDevelopmentBlocker(false, ticket, step)).toBeUndefined()
  expect(strictDevelopmentBlocker(true, { ...ticket, stage: 'requirements' })).toBeUndefined()
  expect(strictDevelopmentBlocker(true, ticket, { ...step, role: 'review' })).toBeUndefined()
  const assetStep = { ...step, agentId: TEST_DEVELOPMENT_AGENT.agentId }
  const assetTicket = { ...ticket, kind: 'automation', scenarioComposition: {
    steps: [{ stepId: step.id, agentId: TEST_DEVELOPMENT_AGENT.agentId, preset: TEST_DEVELOPMENT_AGENT.preset, scenarioIds: ['testing'] }],
  } } as TicketRecord
  expect(strictDevelopmentBlocker(true, assetTicket, assetStep)).toBeUndefined()
  expect(strictDevelopmentBlocker(true, { ...assetTicket, scenarioComposition: undefined }, assetStep)).toMatch(/受限执行器/)
})