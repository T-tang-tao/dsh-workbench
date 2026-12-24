import { describe, expect, it } from 'vitest'
import { PolicyEngine, type SessionIdentity } from '../../src/superagent/host/policy.ts'
import { DEFAULT_CONFIG } from '../../src/superagent/host/config.ts'
import type { Store } from '../../src/superagent/host/store.ts'

const identity:SessionIdentity={sessionId:'sa-requirement',ticketId:'T',assignmentId:'A',agentId:'agent-product',role:'worker',preset:'requirement-engineer'}
const tool='dsh_dev_create_requirement_draft'
const draft={projectId:'P',expectedRevision:0,idempotencyKey:'ticket-T-draft',moduleId:'todo',title:'Mark done',description:'A draft only',acceptanceCriteria:['AC1']}
const fixture=(strict:boolean)=>{
 const step={id:'req',stage:'requirements',role:'execute',agentId:'agent-product',status:'RUNNING'}
 const ticket={ticketId:'T',projectId:'P',projectRoot:'/p',status:'IN_PROGRESS',stage:'requirements',kind:'requirement',activeAssignmentId:'A',activeStepId:'req',plan:[step],links:[{kind:'requirement',id:'P-TODO-001'}]}
 const assignment={assignmentId:'A',ticketId:'T',agentId:'agent-product',stage:'requirements',role:'execute',status:'RUNNING',stepId:'req',currentSessionId:identity.sessionId}
 const store={ticket:()=>ticket,assignment:()=>assignment,policy:()=>({version:1,permissionCeiling:'workspace-write',allowedTools:[],deniedTools:[],network:false}),mandates:()=>[{scope:'ticket',operation:tool,policyVersion:1}]} as unknown as Store
 const engine=new PolicyEngine(store,{...DEFAULT_CONFIG,strictNativeToolScope:strict});engine.register(identity)
 return {engine,ticket,assignment,step}
}

describe('stage-scoped requirement draft authoring',()=>{
 for(const strict of [false,true])it(`permits only assigned requirement execute worker to submit a scoped Draft (${strict?'strict':'ordinary'})`,()=>{
  const {engine,ticket,assignment,step}=fixture(strict)
  const check=(request:unknown)=>engine.check(identity.sessionId,tool,{request})
  expect(check(draft)).toBeUndefined()
  expect(check({...draft,requirementId:'P-TODO-001',baseVersionId:'RV-1',expectedRevision:1})).toBeUndefined()
  for(const value of [{...draft,projectId:'Q'},{...draft,requirementId:'P-OTHER-001',expectedRevision:1,baseVersionId:'RV-2'},{...draft,releaseId:'release-elsewhere'},{...draft,idempotencyKey:''},{...draft,expectedRevision:-1}])expect(check(value)?.hard).toBe(true)
  for(const other of ['dsh_dev_approve_requirement_version','dsh_dev_activate_requirement_version','dsh_dev_requirement_create','dsh_dev_requirement_update'])expect(engine.check(identity.sessionId,other,{request:draft})?.hard).toBe(true)
  expect(engine.check(identity.sessionId,'dsh_dev_requirement_version_get',{request:{projectId:'P',requirementId:'P-TODO-001',requirementVersionId:'RV-1'}})).toBeUndefined()
  engine.register({sessionId:'sa-main',ticketId:'',assignmentId:'',agentId:'agent-orchestrator',role:'orchestrator',preset:'workbench-orchestrator',projectIds:['P']});expect(engine.check('sa-main',tool,{request:draft})?.hard).toBe(true)
  assignment.status='ENDED';expect(check(draft)?.hard).toBe(true);assignment.status='RUNNING';step.role='review';expect(check(draft)?.hard).toBe(true);step.role='execute';ticket.activeStepId='other';expect(check(draft)?.hard).toBe(true);ticket.activeStepId='req';ticket.stage='development';expect(check(draft)?.hard).toBe(true)
 })
})
