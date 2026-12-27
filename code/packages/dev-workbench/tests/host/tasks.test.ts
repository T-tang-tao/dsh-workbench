import { Readable } from 'node:stream'
import { mkdtemp, rm, appendFile, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { TaskManager } from '../../src/host/tasks.ts'
import type { StoredTask, TaskStore } from '../../src/host/tasks.ts'
import { withCallerSession } from '../../src/host/call-session.ts'
import type { RunRequest } from '../../src/shared/api.ts'
const request: RunRequest={projectId:'p',env:'test',suite:'all',level:'all',selection:'all',caseIds:[],nodeids:[],report:'json'}
const dirs:string[]=[]
afterEach(async()=>{for(const path of dirs.splice(0))await rm(path,{recursive:true,force:true})})
async function fixture() {
  const workspaceRoot=await mkdtemp(join(tmpdir(),'workbench-host-'));dirs.push(workspaceRoot)
  const values=new Map<string,StoredTask>(); const store:TaskStore={entries:()=>[...values.values()],get:id=>values.get(id),put:async task=>{values.set(task.taskId,structuredClone(task))}}
  let release!:()=>void; let finish!:(v:{exitCode:number|null;signal:null})=>void
  const done=new Promise<{exitCode:number|null;signal:null}>(resolve=>{finish=resolve})
  const cleanup=new Promise<boolean>(resolve=>{release=()=>resolve(true)})
  let terminated=false
  const spawn=()=>({stdin:undefined,stdout:Readable.from(['{"runId":"x","outputDir":"reports/x","archiveComplete":true,"effectivePass":true,"state":"passed","errors":[]}']),stderr:Readable.from(['live log\n']),control:undefined,collected:{},done,terminate:()=>{terminated=true;finish({exitCode:0,signal:null})},waitForExit:()=>cleanup})
  const tasks=new TaskManager(store,spawn,()=>({workspaceRoot,pythonExecutable:'python',runtimeRoot:workspaceRoot}))
  await tasks.ready
  return {tasks,store,spawn,values,finish,release,get terminated(){return terminated},workspaceRoot}
}
it('reserves one slot before asynchronous launch and persists cancellation before cleanup',async()=>{
  const f=await fixture(); const first=await f.tasks.start(request)
  await vi.waitFor(()=>expect(f.store.get(first.taskId)?.status).toBe('running'))
  await expect(f.tasks.start(request)).rejects.toThrow(/busy/i)
  const stopping=f.tasks.stop(first.taskId)
  await new Promise(resolve=>setImmediate(resolve))
  expect(f.store.get(first.taskId)?.cancelRequested).toBe(true)
  await vi.waitFor(()=>expect(f.terminated).toBe(true))
  await expect(f.tasks.start(request)).rejects.toThrow(/busy/i)
  f.release(); const result=await stopping
  expect(result.status).toBe('cancelled');expect(result.effectivePass).toBe(false)
  expect((await f.tasks.logs(first.taskId,0)).text).toContain('live log')
})
it('persists the exact registered project and asset roots for tool scope without changing the public Task view',async()=>{
  const f=await fixture()
  let scopeEnv:string|undefined
  const tasks=new TaskManager(f.store,spec=>{scopeEnv=spec.env?.TSTWB_TOOL_PROJECT_SCOPE;return f.spawn()},()=>({workspaceRoot:f.workspaceRoot,pythonExecutable:'python',runtimeRoot:f.workspaceRoot}))
  const identity={projectRoot:join(f.workspaceRoot,'source'),projectPath:join(f.workspaceRoot,'assets')}
  const first=await tasks.start(request,undefined,'00000000-0000-4000-8000-000000000302',undefined,undefined,undefined,identity)
  expect(f.store.get(first.taskId)?.projectIdentity).toEqual(identity)
  expect(first).not.toHaveProperty('projectIdentity')
  expect(tasks.record(first.taskId).projectIdentity).toEqual(identity)
  await vi.waitFor(()=>expect(f.store.get(first.taskId)?.status).toBe('running'))
  expect(JSON.parse(scopeEnv!)).toEqual({workspaceRoot:f.workspaceRoot,projects:[{id:request.projectId,...identity}]})
  await expect(tasks.start(request,undefined,'00000000-0000-4000-8000-000000000302',undefined,undefined,undefined,{...identity,projectPath:join(f.workspaceRoot,'replacement-assets')})).rejects.toThrow(/idempotency conflict/)
  const stopping=tasks.stop(first.taskId)
  await vi.waitFor(()=>expect(f.terminated).toBe(true))
  f.release()
  await stopping
})
it('replays a Work Run hand-off to the same Task without a second spawn',async()=>{
  const f=await fixture();let launches=0
  const tasks=new TaskManager(f.store,()=>{launches++;return f.spawn()},()=>({workspaceRoot:f.workspaceRoot,pythonExecutable:'python',runtimeRoot:f.workspaceRoot}))
  const first=await tasks.start(request,undefined,'00000000-0000-4000-8000-000000000301')
  await vi.waitFor(()=>expect(f.store.get(first.taskId)?.status).toBe('running'))
  const replay=await tasks.start(request,undefined,'00000000-0000-4000-8000-000000000301')
  expect(replay.taskId).toBe(first.taskId)
  expect(replay.startedAt).toBeTruthy()
  expect(launches).toBe(1)
  const stopping=tasks.stop(first.taskId)
  await vi.waitFor(()=>expect(f.terminated).toBe(true))
  f.release();await stopping
})
it('marks stale running records interrupted without spawning or manufacturing success',async()=>{
  const f=await fixture();const first=await f.tasks.start(request); const saved=structuredClone(f.store.get(first.taskId)!)
  f.finish({exitCode:0,signal:null}); f.release();await f.tasks.wait(first.taskId)
  await f.store.put({...saved,status:'running'})
  let launches=0
  const recovered=new TaskManager(f.store,()=>{launches++;return f.spawn()},()=>({workspaceRoot:f.workspaceRoot,pythonExecutable:'python',runtimeRoot:f.workspaceRoot}))
  await recovered.ready
  expect(launches).toBe(0);expect(recovered.task(first.taskId).status).toBe('interrupted');expect(recovered.task(first.taskId).effectivePass).toBe(false)
})
it('drains all terminal log chunks and preserves UTF8 characters at cursor boundaries',async()=>{
  const f=await fixture();const task=await f.tasks.start(request);f.finish({exitCode:0,signal:null});f.release();await f.tasks.wait(task.taskId)
  const content='中文日志'.repeat(18000)
  await appendFile(f.store.get(task.taskId)!.logPath,content)
  let cursor=0;let text='';let done=false;let chunks=0
  do{const delta=await f.tasks.logs(task.taskId,cursor);text+=delta.text;cursor=delta.nextCursor;done=delta.done;chunks++}while(!done&&chunks<20)
  expect(chunks).toBeGreaterThan(1);expect(text).toBe('live log\n'+content);expect(done).toBe(true)
})
it('close waits for executable resolution and prevents a reserved launch from spawning',async()=>{
  const f=await fixture();let resolveExecutable!:(value:string)=>void;let launches=0
  const executable=new Promise<string>(resolve=>{resolveExecutable=resolve})
  const tasks=new TaskManager(f.store,()=>{launches++;return f.spawn()},()=>({workspaceRoot:f.workspaceRoot,pythonExecutable:'python',runtimeRoot:f.workspaceRoot}),()=>executable)
  const starting=tasks.start(request)
  await vi.waitFor(()=>expect(f.values.size).toBe(1))
  let closed=false;const closing=tasks.close().then(()=>{closed=true})
  await new Promise(resolve=>setImmediate(resolve))
  expect(closed).toBe(false)
  resolveExecutable('C:/Python/python.exe')
  const task=await starting;await closing
  expect(launches).toBe(0);expect(tasks.task(task.taskId).status).toBe('cancelled')
  await expect(tasks.start(request)).rejects.toThrow(/stopping/i)
})
it('close waits for the first durable task write before finishing a reserved launch',async()=>{
  const f=await fixture();let release!:()=>void;let entered!:()=>void
  const blocked=new Promise<void>(resolve=>{release=resolve});const writing=new Promise<void>(resolve=>{entered=resolve})
  let first=true;let launches=0
  const store:TaskStore={...f.store,put:async task=>{if(first){first=false;entered();await blocked}await f.store.put(task)}}
  const tasks=new TaskManager(store,()=>{launches++;return f.spawn()},()=>({workspaceRoot:f.workspaceRoot,pythonExecutable:'python',runtimeRoot:f.workspaceRoot}))
  const starting=tasks.start(request);await writing
  let closed=false;const closing=tasks.close().then(()=>{closed=true})
  await new Promise(resolve=>setImmediate(resolve));expect(closed).toBe(false)
  release();const task=await starting;await closing
  expect(launches).toBe(0);expect(tasks.task(task.taskId).status).toBe('cancelled')
})
it('releases a reserved slot when the first durable write fails',async()=>{
  const f=await fixture();let first=true;let launches=0
  const store:TaskStore={...f.store,put:async task=>{if(first){first=false;throw new Error('storage unavailable')}await f.store.put(task)}}
  const tasks=new TaskManager(store,()=>{launches++;return f.spawn()},()=>({workspaceRoot:f.workspaceRoot,pythonExecutable:'python',runtimeRoot:f.workspaceRoot}),async()=> 'C:/Python/python.exe')
  await expect(tasks.start(request)).rejects.toThrow('storage unavailable')
  expect(launches).toBe(0)
  const task=await tasks.start(request)
  expect(task.command.executable).toBe('C:/Python/python.exe')
  expect(task.command.display).toContain('C:/Python/python.exe')
  f.finish({exitCode:0,signal:null});f.release();await tasks.wait(task.taskId)
  await tasks.close()
})
it('keeps failed cleanup retryable until the managed range has exited',async()=>{
  const f=await fixture();let cleaned=false;let cleanupChecks=0
  const tasks=new TaskManager(f.store,()=>({...f.spawn(),waitForExit:async()=>{cleanupChecks++;return cleaned}}),()=>({workspaceRoot:f.workspaceRoot,pythonExecutable:'python',runtimeRoot:f.workspaceRoot}))
  const task=await tasks.start(request)
  f.finish({exitCode:0,signal:null});await tasks.wait(task.taskId)
  expect(tasks.task(task.taskId).status).toBe('cleanup-failed')
  expect((await tasks.stop(task.taskId)).status).toBe('cleanup-failed')
  await expect(tasks.start(request)).rejects.toThrow(/busy/)
  await expect(tasks.close()).rejects.toThrow(/cleanup/i)
  cleaned=true
  expect((await tasks.stop(task.taskId)).status).toBe('cancelled')
  expect(cleanupChecks).toBe(5)
  await tasks.close()
})
it('finalizes cancellation queued behind an in-flight completed write',async()=>{
  const f=await fixture();let releaseCompleted!:()=>void;let enterCompleted!:()=>void;let queueCancellation!:()=>void
  const blocked=new Promise<void>(resolve=>{releaseCompleted=resolve})
  const completedWriting=new Promise<void>(resolve=>{enterCompleted=resolve})
  const cancellationQueued=new Promise<void>(resolve=>{queueCancellation=resolve})
  let pending=Promise.resolve()
  const store:TaskStore={...f.store,put:task=>{
    const snapshot=structuredClone(task)
    if(snapshot.status==='cancelling')queueCancellation()
    const writing=pending.then(async()=>{
      if(snapshot.status==='completed'){enterCompleted();await blocked}
      await f.store.put(snapshot)
    })
    pending=writing
    return writing
  }}
  const tasks=new TaskManager(store,f.spawn,()=>({workspaceRoot:f.workspaceRoot,pythonExecutable:'python',runtimeRoot:f.workspaceRoot}))
  const task=await tasks.start(request)
  await vi.waitFor(()=>expect(tasks.task(task.taskId).status).toBe('running'))
  f.finish({exitCode:0,signal:null});f.release();await completedWriting
  const stopping=tasks.stop(task.taskId)
  await cancellationQueued;releaseCompleted()
  const stopped=await stopping
  expect(stopped.status).toBe('cancelled');expect(stopped.finishedAt).not.toBe('');expect(stopped.effectivePass).toBe(false)
  expect(tasks.task(task.taskId).status).toBe('cancelled')
  expect((await tasks.logs(task.taskId,0)).done).toBe(true)
  await tasks.close()
})
it('lists only this workspace\'s tasks newest first and clamps the limit',async()=>{
  const f=await fixture()
  const started=await f.tasks.start(request)
  f.finish({exitCode:0,signal:null});f.release();await f.tasks.wait(started.taskId)
  const other={...structuredClone(f.store.get(started.taskId)!),taskId:'other',createdAt:'2026-10-26T00:00:00.000Z',workspaceRoot:'C:/another-workspace',runId:'run-other'}
  await f.store.put(other)
  const older={...structuredClone(f.store.get(started.taskId)!),taskId:'older',createdAt:'2020-01-01T00:00:00.000Z'}
  await f.store.put(older)
  const listed=f.tasks.list()
  expect(listed.map(task=>task.taskId)).toEqual([started.taskId,'older'])
  expect(listed.every(task=>task.workspaceRoot===f.workspaceRoot)).toBe(true)
  expect(Object.keys(listed[0])).not.toContain('config')
  expect(Object.keys(listed[0])).not.toContain('logPath')
  expect(f.tasks.list(1)).toHaveLength(1)
  expect(f.tasks.list(0)).toHaveLength(1)
  expect(f.tasks.list(10000)).toHaveLength(2)
})
it('records the calling session and leaves page-launched runs unowned',async()=>{
  const f=await fixture()
  const owned=await withCallerSession('session-1',()=>f.tasks.start(request))
  f.finish({exitCode:0,signal:null});f.release();await f.tasks.wait(owned.taskId)
  expect(f.store.get(owned.taskId)?.sessionId).toBe('session-1')
  expect(f.tasks.list().find(task=>task.taskId===owned.taskId)?.sessionId).toBe('session-1')
  const plain=await f.tasks.start(request)
  expect(f.store.get(plain.taskId)?.sessionId).toBeUndefined()
})


it('times out a managed Work Run only after its process range is cleaned up',async()=>{
  const f=await fixture()
  const task=await f.tasks.start(request,undefined,'00000000-0000-4000-8000-000000000777',5)
  await vi.waitFor(()=>expect(f.terminated).toBe(true))
  f.release()
  await f.tasks.wait(task.taskId)
  expect(f.tasks.task(task.taskId)).toMatchObject({status:'timed_out',timedOut:true,effectivePass:false})
  await f.tasks.close()
})

it('rejects reusing a Work Run identity with a different test request or timeout',async()=>{
  const f=await fixture()
  const workRunId='00000000-0000-4000-8000-000000000778'
  const first=await f.tasks.start(request,undefined,workRunId,1000)
  await expect(f.tasks.start({...request,suite:'different'},undefined,workRunId,1000)).rejects.toThrow(/idempotency conflict/i)
  await expect(f.tasks.start(request,undefined,workRunId,2000)).rejects.toThrow(/idempotency conflict/i)
  f.finish({exitCode:0,signal:null});f.release();await f.tasks.wait(first.taskId)
  await f.tasks.close()
})

it('recovers a timed-out cleanup-failed Task as interrupted while preserving timeout provenance',async()=>{
  const f=await fixture()
  const first=await f.tasks.start(request,undefined,'00000000-0000-4000-8000-000000000779',5)
  await vi.waitFor(()=>expect(f.terminated).toBe(true))
  f.release()
  await f.tasks.wait(first.taskId)
  const saved=f.store.get(first.taskId)!
  await f.store.put({...saved,status:'cleanup-failed',timedOut:true,finishedAt:'',message:'Timed out; cleanup incomplete'})
  const recovered=new TaskManager(f.store,()=>f.spawn(),()=>({workspaceRoot:f.workspaceRoot,pythonExecutable:'python',runtimeRoot:f.workspaceRoot}))
  await recovered.ready
  expect(recovered.task(first.taskId)).toMatchObject({status:'interrupted',timedOut:true})
  await recovered.close()
})

it('keeps cancellation unconfirmed after Host restart instead of manufacturing cancelled',async()=>{
  const f=await fixture()
  const first=await f.tasks.start(request)
  f.finish({exitCode:0,signal:null});f.release();await f.tasks.wait(first.taskId)
  const saved=f.store.get(first.taskId)!
  await f.store.put({...saved,status:'cancelling',cancelRequested:true,finishedAt:''})
  const recovered=new TaskManager(f.store,()=>f.spawn(),()=>({workspaceRoot:f.workspaceRoot,pythonExecutable:'python',runtimeRoot:f.workspaceRoot}))
  await recovered.ready
  expect(recovered.task(first.taskId).status).toBe('interrupted')
  expect(f.store.get(first.taskId)?.cancelRequested).toBe(true)
  expect(recovered.task(first.taskId).effectivePass).toBe(false)
  await recovered.close()
})

it('does not accept an archive or a successful receipt for a different run identity',async()=>{
  const f=await fixture();const task=await f.tasks.start(request)
  f.finish({exitCode:0,signal:null});f.release();await f.tasks.wait(task.taskId)
  expect(f.tasks.task(task.taskId)).toMatchObject({archiveComplete:false,effectivePass:false})
  expect(f.tasks.task(task.taskId).message).toContain('identity')
  await f.tasks.close()
})

it('binds a complete matching runtime receipt to its unchanged registered source and environment',async()=>{
  const f=await fixture();const checkoutPath=join(f.workspaceRoot,'source');await mkdir(checkoutPath);await writeFile(join(checkoutPath,'app.py'),'print(1)')
  const envRevision='a'.repeat(64)
  const tasks=new TaskManager(f.store,spec=>{
    const runId=spec.argv[spec.argv.indexOf('--run-id')+1]
    return {...f.spawn(),stdout:Readable.from([JSON.stringify({runId,projectId:request.projectId,env:request.env,envRevision,outputDir:'reports/current',archiveComplete:true,effectivePass:true,state:'completed',errors:[]})])}
  },()=>({workspaceRoot:f.workspaceRoot,pythonExecutable:'python',runtimeRoot:f.workspaceRoot}))
  const task=await tasks.start(request,undefined,undefined,undefined,{checkoutPath,projectRoot:f.workspaceRoot})
  f.finish({exitCode:0,signal:null});f.release();await tasks.wait(task.taskId)
  expect(tasks.task(task.taskId)).toMatchObject({archiveComplete:true,effectivePass:true,environmentRevision:envRevision,sourceRevision:{kind:'directory',digest:expect.stringMatching(/^[a-f0-9]{64}$/)}})
  await tasks.close()
})

it('records a requirement version proof only after exact run, source and after-run version recheck',async()=>{
  for(const valid of [true,false]){
    const f=await fixture();const path=join(f.workspaceRoot,'bound-source');await mkdir(path);await writeFile(join(path,'app.py'),'print(1)')
    const scope={ticketId:'T1',assignmentId:'A1',scope:{bindings:[{requirementId:'REQ-1',versionId:'V1',contentHash:'a'.repeat(64),acIds:['AC1']}],unboundRequirementIds:[]},verified:false}
    const manager=new TaskManager(f.store,spec=>{const runId=spec.argv[spec.argv.indexOf('--run-id')+1];return {...f.spawn(),stdout:Readable.from([JSON.stringify({runId,projectId:request.projectId,env:request.env,envRevision:'c'.repeat(64),outputDir:'reports/current',archiveComplete:true,effectivePass:true,state:'completed',errors:[]})])}},()=>({workspaceRoot:f.workspaceRoot,pythonExecutable:'python',runtimeRoot:f.workspaceRoot}))
    const verify=vi.fn(async()=>valid);const task=await manager.start(request,undefined,undefined,undefined,{checkoutPath:path,projectRoot:f.workspaceRoot},{execution:scope,verify})
    expect(manager.task(task.taskId).requirementExecution).toMatchObject({verified:false,ticketId:'T1',assignmentId:'A1'})
    f.finish({exitCode:0,signal:null});f.release();await manager.wait(task.taskId)
    expect(manager.task(task.taskId)).toMatchObject({archiveComplete:true,effectivePass:true,requirementExecution:{...scope,verified:valid}})
    expect(verify).toHaveBeenCalledOnce();await manager.close()
  }
})

it('never publishes a version proof if cancellation wins during the after-run version recheck',async()=>{
  const f=await fixture();const path=join(f.workspaceRoot,'bound-source');await mkdir(path);await writeFile(join(path,'app.py'),'print(1)')
  const scope={ticketId:'T1',assignmentId:'A1',scope:{bindings:[{requirementId:'REQ-1',versionId:'V1',contentHash:'a'.repeat(64),acIds:['AC1']}],unboundRequirementIds:[]},verified:false}
  const manager=new TaskManager(f.store,spec=>{const runId=spec.argv[spec.argv.indexOf('--run-id')+1];return {...f.spawn(),stdout:Readable.from([JSON.stringify({runId,projectId:request.projectId,env:request.env,envRevision:'c'.repeat(64),outputDir:'reports/current',archiveComplete:true,effectivePass:true,state:'completed',errors:[]})])}},()=>({workspaceRoot:f.workspaceRoot,pythonExecutable:'python',runtimeRoot:f.workspaceRoot}))
  let entered!:()=>void,release!:()=>void;const checking=new Promise<void>(r=>entered=r),pending=new Promise<boolean>(r=>release=()=>r(true))
  const task=await manager.start(request,undefined,undefined,undefined,{checkoutPath:path,projectRoot:f.workspaceRoot},{execution:scope,verify:()=>{entered();return pending}})
  f.finish({exitCode:0,signal:null});f.release();await checking
  const stopping=manager.stop(task.taskId);await vi.waitFor(()=>expect(f.store.get(task.taskId)?.cancelRequested).toBe(true));release();await stopping
  expect(manager.task(task.taskId)).toMatchObject({status:'cancelled',effectivePass:false,requirementExecution:{verified:false}});await manager.close()
})
