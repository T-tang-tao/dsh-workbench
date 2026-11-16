import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { expect, it, vi } from 'vitest'
import { defaultWorkspaceRoot, TestWorkbench } from '../../src/host/index.ts'
import { QueryCache } from '../../src/host/query-cache.ts'
import { ProjectOperations } from '../../src/host/project-operations.ts'

function fixture() {
  const config={workspaceRoot:'C:/workspace',pythonExecutable:'python',runtimeRoot:'C:/runtime'}
  let registered=true
  const query=vi.fn(async(action:string)=>{
    if(action==='workspace')return {projects:registered?[{id:'demo'}]:[],revision:'one'}
    if(action==='remove-project'){registered=false;return {projects:[],revision:'two'}}
    return {projects:[{id:'new'}],revision:'two'}
  })
  const manager={isBusy:vi.fn(()=>false),start:vi.fn(),wait:vi.fn(async()=>{}),task:vi.fn()}
  const target=Object.assign(Object.create(TestWorkbench.prototype),{
    config:{},snapshot:()=>({...config}),initialization:Promise.resolve(),closing:false,
    query,manager,cache:new QueryCache(),scheduledProjects:new Set(),scheduledAnalyses:new Set(),
    schedulePlans:new Map(),scheduleRetries:new Map(),scheduleSoon:()=>{},
  }) as TestWorkbench
  return {target,query,manager,config,setRegistered:(value:boolean)=>{registered=value}}
}
const removal={workspaceRoot:'C:/workspace',expectedRevision:'one',projectId:'demo'}

it('defaults the workspace root under the current user home instead of the host cwd',()=>{
  expect(defaultWorkspaceRoot()).toBe(join(homedir(), '.dsh', 'dsh-workbench', 'project'))
})

it('resolves a relative workspace root against the host process cwd before querying',async()=>{
  const f=fixture()
  delete (f.target as unknown as {snapshot?:()=>unknown}).snapshot
  const absolute=mkdtempSync(join(process.cwd(),'.tmp-workspace-'))
  writeFileSync(join(absolute,'DEV_WORKSPACE.yaml'),'schema_version: 2\nprojects: {}\n')
  try {
    Object.assign(f.target,{config:{workspaceRoot:{get:()=> basename(absolute)},pythonExecutable:{get:()=> 'python'}}})
    await f.target.workspace(new AbortController().signal)
    expect(f.query).toHaveBeenCalledWith('workspace',[],expect.any(AbortSignal),expect.objectContaining({workspaceRoot:resolve(process.cwd(),basename(absolute))}))
  } finally { rmSync(absolute,{recursive:true,force:true}) }
})

it('reports the resolved absolute path when the workspace manifest is missing',async()=>{
  const f=fixture()
  delete (f.target as unknown as {snapshot?:()=>unknown}).snapshot
  Object.assign(f.target,{config:{workspaceRoot:{get:()=> 'project'},pythonExecutable:{get:()=> 'python'}}})
  const view=await f.target.workspace(new AbortController().signal)
  expect(view.configured).toBe(false)
  expect(view.message).toContain(resolve(process.cwd(),'project'))
  expect(f.query).not.toHaveBeenCalled()
})

it('delegates lifecycle mutations through the same stdin CLI contract and rejects a stale workspace',async()=>{
  const f=fixture()
  await f.target.createProject({...removal,id:'new',name:'New'})
  expect(f.query).toHaveBeenCalledWith('create-project',['--input'],expect.any(AbortSignal),expect.objectContaining({workspaceRoot:'C:/workspace'}),expect.objectContaining({id:'new',expectedRevision:'one'}))
  await expect(f.target.removeProject({...removal,workspaceRoot:'C:/other'})).rejects.toThrow(/workspace|工作区/i)
  expect(f.query.mock.calls.some(([action])=>action==='remove-project')).toBe(false)
})

it('lets the workspace manifest decide where a new project lands',async()=>{
  // 默认项目目录的唯一真相源是 DEV_WORKSPACE.yaml：宿主配置不再注入 projectsRoot。
  const f=fixture()
  await f.target.createProject({...removal,id:'new',name:'New'})
  const call=f.query.mock.calls.find(([action])=>action==='create-project')
  expect(call?.[4]).not.toHaveProperty('projectsRoot')
})

it('blocks removing a project until saving finishes and rejects new writes while removing',async()=>{
  const f=fixture();let release!:()=>void
  const pending=new Promise<void>(resolve=>{release=resolve})
  f.query.mockImplementation(async(action:string)=>{
    if(action==='workspace')return {projects:[{id:'demo'}],revision:'one'}
    if(action==='save-automation'||action==='remove-project')await pending
    return {projects:[],revision:'two'}
  })
  const saving=f.target.saveAutomation({projectId:'demo'} as never)
  await vi.waitFor(()=>expect(f.query.mock.calls.some(([a])=>a==='save-automation')).toBe(true))
  await expect(f.target.removeProject(removal)).rejects.toThrow(/busy|忙碌/i)
  release();await saving
  let releaseRemoval!:()=>void
  const removalGate=new Promise<void>(resolve=>{releaseRemoval=resolve})
  f.query.mockImplementation(async(action:string)=>{if(action==='workspace')return {projects:[{id:'demo'}],revision:'one'};await removalGate;return {projects:[],revision:'two'}})
  const removing=f.target.removeProject(removal)
  await vi.waitFor(()=>expect(f.query.mock.calls.some(([a])=>a==='remove-project')).toBe(true))
  await expect(f.target.analyzeChanges({projectId:'demo'} as never,new AbortController().signal)).rejects.toThrow(/busy|移除/i)
  releaseRemoval();await removing
})

it('blocks unregistering active formal tasks and refuses work after unregistration',async()=>{
  const f=fixture();f.manager.isBusy.mockReturnValue(true)
  await expect(f.target.removeProject(removal)).rejects.toThrow(/busy|运行/i)
  f.manager.isBusy.mockReturnValue(false)
  await f.target.removeProject(removal)
  await expect(f.target.saveVersionPlan({projectId:'demo'} as never)).rejects.toThrow(/registered|登记/i)
  await expect(f.target.start({projectId:'demo'} as never)).rejects.toThrow(/registered|登记/i)
  expect(f.manager.start).not.toHaveBeenCalled()
})

it('reserves environment mutations against execution and removal before awaiting',async()=>{
  const operations=new ProjectOperations();let release!:()=>void
  const gate=new Promise<void>(resolve=>{release=resolve})
  const saving=operations.run('C:/workspace','demo','environment',()=>gate)
  await expect(operations.run('C:/workspace','demo','execution',async()=>{})).rejects.toThrow(/busy|忙碌/i)
  await expect(operations.run('C:/workspace','demo',true,async()=>{})).rejects.toThrow(/busy|忙碌/i)
  release();await saving
  const collecting=operations.run('C:/workspace','demo','execution',()=>gate)
  await expect(operations.run('C:/workspace','demo','environment',async()=>{})).rejects.toThrow(/busy|忙碌/i)
  await collecting
})

it('blocks environment and file mutations for an active formal task',async()=>{
  const f=fixture();f.manager.isBusy.mockReturnValue(true)
  await expect(f.target.environmentOperation({projectId:'demo',operation:'save',id:'test',raw:'{}',expectedRevision:'one'})).rejects.toThrow(/busy|运行/i)
  await expect(f.target.beginFileUpload({projectId:'demo',name:'a.txt',size:0,type:'text/plain',sha256:''})).rejects.toThrow(/busy|运行/i)
})

it('allows bound upload cleanup during a formal run without accepting a different project or workspace',async()=>{
  const f=fixture()
  f.query.mockImplementation(async(action:string)=>action==='workspace'?{projects:[{id:'demo'}]}:action==='upload-begin'?{uploadId:'upload-one',offset:0}:{projectId:'demo',files:[]})
  await f.target.beginFileUpload({workspaceRoot:'C:/workspace',projectId:'demo',name:'a.txt',size:1,type:'text/plain',sha256:''})
  f.manager.isBusy.mockReturnValue(true);f.config.workspaceRoot='D:/other'
  await expect(f.target.cancelFileUpload({workspaceRoot:'C:/workspace',projectId:'other',uploadId:'upload-one'})).rejects.toThrow(/project|项目/i)
  await expect(f.target.cancelFileUpload({workspaceRoot:'D:/other',projectId:'demo',uploadId:'upload-one'})).rejects.toThrow(/workspace|工作区/i)
  await expect(f.target.cancelFileUpload({workspaceRoot:'C:/workspace',projectId:'demo',uploadId:'upload-one'})).resolves.toEqual({projectId:'demo',files:[]})
  expect(f.query).toHaveBeenLastCalledWith('upload-cancel',['--project','demo','--input'],expect.any(AbortSignal),expect.objectContaining({workspaceRoot:'C:/workspace'}),expect.objectContaining({projectId:'demo',uploadId:'upload-one'}))
})

it('keeps every upload chunk and cleanup bound to its originating workspace after a switch',async()=>{
  const f=fixture()
  f.query.mockImplementation(async(action:string)=>action==='workspace'?{projects:[{id:'demo'}]}:action==='upload-begin'?{uploadId:'upload-one',offset:0}:{projectId:'demo',files:[]})
  await f.target.beginFileUpload({workspaceRoot:'C:/workspace',projectId:'demo',name:'a.txt',size:1,type:'text/plain',sha256:''})
  f.config.workspaceRoot='D:/other'
  await f.target.uploadFileChunk({workspaceRoot:'C:/workspace',projectId:'demo',uploadId:'upload-one',offset:0,data:'YQ=='})
  await f.target.cancelFileUpload({workspaceRoot:'C:/workspace',projectId:'demo',uploadId:'upload-one'})
  for(const [action,,,config] of f.query.mock.calls as unknown as [string,string[],AbortSignal,{workspaceRoot:string}][]) {
    if(action==='upload-chunk'||action==='upload-cancel')expect(config.workspaceRoot).toBe('C:/workspace')
  }
  expect(f.manager.isBusy).toHaveBeenLastCalledWith('C:/workspace','demo')
})

it('rejects stale file requests and a different project or workspace on a bound upload',async()=>{
  const f=fixture()
  f.query.mockImplementation(async(action:string)=>action==='workspace'?{projects:[{id:'demo'}]}:{uploadId:'upload-one',offset:0})
  await f.target.beginFileUpload({workspaceRoot:'C:/workspace',projectId:'demo',name:'a.txt',size:1,type:'text/plain',sha256:''})
  await expect(f.target.uploadFileChunk({workspaceRoot:'D:/other',projectId:'demo',uploadId:'upload-one',offset:0,data:'YQ=='})).rejects.toThrow(/workspace|工作区/i)
  await expect(f.target.uploadFileChunk({projectId:'another',uploadId:'upload-one',offset:0,data:'YQ=='})).rejects.toThrow(/project|项目/i)
  f.config.workspaceRoot='D:/other'
  await expect(f.target.beginFileUpload({workspaceRoot:'C:/workspace',projectId:'demo',name:'b.txt',size:1,type:'text/plain',sha256:''})).rejects.toThrow(/workspace|工作区/i)
  await expect(f.target.readFile({workspaceRoot:'C:/workspace',projectId:'demo',name:'a.txt',expectedRevision:'one',offset:0},new AbortController().signal)).rejects.toThrow(/workspace|工作区/i)
  await expect(f.target.deleteFile({workspaceRoot:'C:/workspace',projectId:'demo',name:'a.txt',expectedRevision:'one'})).rejects.toThrow(/workspace|工作区/i)
})

it('refuses environment reads and writes captured from another same-named project workspace',async()=>{
  const f=fixture();f.config.workspaceRoot='D:/other'
  await expect(f.target.environments('demo','C:/workspace',new AbortController().signal)).rejects.toThrow(/workspace|工作区/i)
  await expect(f.target.environmentDocument('demo','test','C:/workspace',new AbortController().signal)).rejects.toThrow(/workspace|工作区/i)
  await expect(f.target.environmentOperation({workspaceRoot:'C:/workspace',projectId:'demo',operation:'save',id:'test',raw:'{}',expectedRevision:'same-content'})).rejects.toThrow(/workspace|工作区/i)
  expect(f.query).not.toHaveBeenCalled()
})
