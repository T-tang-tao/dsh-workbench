import { describe, expect, it, vi } from 'vitest'
import { resolve } from 'node:path'
import { TestWorkbench } from '../../src/host/index.ts'
import { withRemoteCaller } from '../../src/host/call-session.ts'
import { internalRegistry } from '../../src/shared/registry.ts'

const projectRoot=resolve('fixture-trace-project')
const workspaceRoot=resolve('fixture-trace-workspace')
function host(options:{projectId?:string;requirementId?:string;errors?:string[];workspaceSwitch?:boolean}={}){
  const trace=vi.fn((projectId:string,_root:string,requirementId:string)=>({projectId,requirementId,total:0,tickets:[]}))
  internalRegistry.set('superagent-read',{tickets:()=>[],requirementTrace:trace})
  const query=vi.fn(async(action:string)=>action==='project'?{project:{id:options.projectId||'P',projectRoot}}:{projectId:'P',requirements:[{id:options.requirementId||'REQ-1'}],errors:options.errors||[]})
  const snapshot=vi.fn(()=>({workspaceRoot,pythonExecutable:'',runtimeRoot:workspaceRoot}))
  if(options.workspaceSwitch)snapshot.mockReturnValueOnce({workspaceRoot,pythonExecutable:'',runtimeRoot:workspaceRoot}).mockReturnValue({workspaceRoot:resolve('other-workspace'),pythonExecutable:'',runtimeRoot:workspaceRoot})
  const projectOperation=vi.fn(async(_config:unknown,_projectId:string,operation:()=>Promise<unknown>)=>operation())
  const service=Object.assign(Object.create(TestWorkbench.prototype),{ctx:{},ready:async()=>{},snapshot,query,projectOperation}) as TestWorkbench
  return {service,trace,query,projectOperation}
}
const signal=()=>new AbortController().signal

describe('requirement delivery trace Host boundary',()=>{
  it('reads only the registered project and sends exact canonical root to the read-only port',async()=>{
    const f=host();const result=await f.service.requirementDeliveryTrace('P','REQ-1',undefined,20,signal())
    expect(result).toEqual({projectId:'P',requirementId:'REQ-1',total:0,tickets:[],assetDiagnosticsCount:0})
    expect(f.trace).toHaveBeenCalledWith('P',projectRoot,'REQ-1',undefined,20)
    expect(f.query.mock.calls.map(item=>item[0])).toEqual(['project','assets'])
  })
  it('rejects agents before looking up project assets',async()=>{
    const f=host();await expect(withRemoteCaller('agent-test',()=>f.service.requirementDeliveryTrace('P','REQ-1',undefined,20,signal()))).rejects.toThrow(/Remote/)
    expect(f.trace).not.toHaveBeenCalled();expect(f.query).not.toHaveBeenCalled()
  })
  it('makes unrelated asset quality errors explicit without losing an established requirement trace',async()=>{
    const f=host({errors:['unrelated case naming error']});const result=await f.service.requirementDeliveryTrace('P','REQ-1',undefined,20,signal());expect(result.assetDiagnosticsCount).toBe(1);expect(f.trace).toHaveBeenCalledOnce()
  })
  it('rejects mismatched, missing or changed project scope instead of returning a false zero',async()=>{
    for(const options of [{projectId:'OTHER'},{requirementId:'REQ-10'},{workspaceSwitch:true}]){
      const f=host(options);await expect(f.service.requirementDeliveryTrace('P','REQ-1',undefined,20,signal())).rejects.toThrow()
      expect(f.trace).not.toHaveBeenCalled()
    }
  })
})
