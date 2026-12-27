import { expect, it, vi } from 'vitest'
import { TestWorkbench } from '../../src/host/index.ts'
import type { RunRequest } from '../../src/shared/api.ts'
import { QueryCache } from '../../src/host/query-cache.ts'

it('waits for query process cleanup before the Host disposer closes its domain',async()=>{
  let finish!:()=>void;let release!:()=>void;let spawned=false;let closed=false;let aborted=false
  const done=new Promise<{exitCode:number;signal:null}>(resolve=>{finish=()=>resolve({exitCode:0,signal:null})})
  const cleanup=new Promise<boolean>(resolve=>{release=()=>resolve(true)})
  const target=Object.assign(Object.create(TestWorkbench.prototype),{
    closing:false,queries:new Set<AbortController>(),queryCompletions:new Set<Promise<void>>(),
    initialization:Promise.resolve(),ready:async()=>{},manager:{close:vi.fn(async()=>{}),start:vi.fn()},domain:{close:vi.fn(async()=>{closed=true})},
    snapshot:()=>({workspaceRoot:'C:/workspace',pythonExecutable:'python',runtimeRoot:'C:/runtime'}),
    stateRoot:()=> 'C:/workspace/.dsh/dev-workbench/state',
    ctx:{subprocess:{resolveExecutable:async()=>'C:/Python/python.exe',spawn:(spec:{signal:AbortSignal})=>{
      spawned=true;spec.signal.addEventListener('abort',()=>{aborted=true;finish()})
      return {done,terminate:()=>{},waitForExit:()=>cleanup,collected:{stdout:{readFrom:()=>({text:'{}',lossy:false})},stderr:{readFrom:()=>({text:''})}}}
    }}}})
  const methods=TestWorkbench.prototype as unknown as {query:(this:typeof target,action:string,args:string[],signal:AbortSignal)=>Promise<unknown>;close:(this:typeof target)=>Promise<void>;start:(this:typeof target,request:RunRequest)=>Promise<unknown>}
  const query=methods.query.call(target,'workspace',[],new AbortController().signal)
  await vi.waitFor(()=>expect(spawned).toBe(true))
  const closing=methods.close.call(target)
  await new Promise(resolve=>setImmediate(resolve))
  expect(aborted).toBe(true);expect(closed).toBe(false)
  expect(target.manager.close).toHaveBeenCalledOnce()
  await expect(methods.start.call(target,{} as RunRequest)).rejects.toThrow(/stopping/)
  expect(target.manager.start).not.toHaveBeenCalled()
  release();await query;await closing
  expect(closed).toBe(true);expect(target.queryCompletions.size).toBe(0)
})
it.each(['false','throw'])('reports query cleanup returning %s and still stops tasks before retaining the domain',async failure=>{
  let spawned=false;let finish!:()=>void;let release!:()=>void
  const done=new Promise<{exitCode:number;signal:null}>(resolve=>{finish=()=>resolve({exitCode:0,signal:null})})
  const cleanup=new Promise<void>(resolve=>{release=resolve})
  const target=Object.assign(Object.create(TestWorkbench.prototype),{
    closing:false,queries:new Set<AbortController>(),queryCompletions:new Set<Promise<unknown>>(),
    initialization:Promise.resolve(),ready:async()=>{},manager:{close:vi.fn(async()=>{})},domain:{close:vi.fn(async()=>{})},
    snapshot:()=>({workspaceRoot:'C:/workspace',pythonExecutable:'python',runtimeRoot:'C:/runtime'}),
    stateRoot:()=> 'C:/workspace/.dsh/dev-workbench/state',
    ctx:{subprocess:{resolveExecutable:async()=>'C:/Python/python.exe',spawn:(spec:{signal:AbortSignal})=>{
      spawned=true;spec.signal.addEventListener('abort',finish)
      return {done,terminate:finish,waitForExit:async()=>{await cleanup;if(failure==='throw')throw new Error('cleanup failed');return false},collected:{stdout:{readFrom:()=>({text:'{}',lossy:false})},stderr:{readFrom:()=>({text:''})}}}
    }}}
  })
  const methods=TestWorkbench.prototype as unknown as {query:(this:typeof target,action:string,args:string[],signal:AbortSignal)=>Promise<unknown>;close:(this:typeof target)=>Promise<void>}
  const queried=methods.query.call(target,'workspace',[],new AbortController().signal)
  const queryResult=queried.catch(error=>error)
  await vi.waitFor(()=>expect(spawned).toBe(true))
  const closing=methods.close.call(target)
  const closeResult=closing.catch(error=>error)
  await new Promise(resolve=>setImmediate(resolve))
  expect(target.manager.close).toHaveBeenCalledOnce()
  expect(target.domain.close).not.toHaveBeenCalled()
  release()
  expect(await queryResult).toBeInstanceOf(Error)
  expect(await closeResult).toMatchObject({message:'Workbench shutdown incomplete'})
  expect(target.domain.close).not.toHaveBeenCalled()
  expect(target.queryCompletions.size).toBe(1)
})
it('keeps the storage domain open when formal task cleanup fails',async()=>{
  const target={
    closing:false,queries:new Set<AbortController>(),queryCompletions:new Set<Promise<unknown>>(),
    initialization:Promise.resolve(),ready:async()=>{},manager:{close:vi.fn(async()=>{throw new Error('Managed task cleanup incomplete')})},domain:{close:vi.fn(async()=>{})},
  }
  const close=TestWorkbench.prototype as unknown as {close:(this:typeof target)=>Promise<void>}
  await expect(close.close.call(target)).rejects.toThrow('Workbench shutdown incomplete')
  expect(target.manager.close).toHaveBeenCalledOnce()
  expect(target.domain.close).not.toHaveBeenCalled()
})

it('keeps tracking subprocess cleanup after the last cached-query subscriber cancels',async()=>{
  let finish!:()=>void;let release!:()=>void;let spawned=false
  const done=new Promise<{exitCode:number;signal:null}>(resolve=>{finish=()=>resolve({exitCode:0,signal:null})})
  const cleanup=new Promise<boolean>(resolve=>{release=()=>resolve(true)})
  const cache=new QueryCache()
  const target=Object.assign(Object.create(TestWorkbench.prototype),{
    closing:false,cache,queries:new Set<AbortController>(),queryCompletions:new Set<Promise<unknown>>(),
    initialization:Promise.resolve(),ready:async()=>{},manager:{close:vi.fn(async()=>{})},domain:{close:vi.fn(async()=>{})},
    snapshot:()=>({workspaceRoot:'C:/workspace',pythonExecutable:'python',runtimeRoot:'C:/runtime'}),
    stateRoot:()=> 'C:/workspace/.dsh/dev-workbench/state',
    ctx:{subprocess:{resolveExecutable:async()=>'C:/Python/python.exe',spawn:(spec:{signal:AbortSignal})=>{
      spawned=true;spec.signal.addEventListener('abort',finish)
      return {done,terminate:finish,waitForExit:()=>cleanup,collected:{stdout:{readFrom:()=>({text:'{}',lossy:false})},stderr:{readFrom:()=>({text:''})}}}
    }}}
  })
  const methods=TestWorkbench.prototype as unknown as {query:(this:typeof target,action:string,args:string[],signal:AbortSignal)=>Promise<unknown>;close:(this:typeof target)=>Promise<void>}
  const caller=new AbortController()
  const read=cache.read('workspace','scope','inputs',signal=>methods.query.call(target,'workspace',[],signal),caller.signal).catch(error=>error)
  await vi.waitFor(()=>expect(spawned).toBe(true))
  caller.abort()
  await read
  expect(target.queryCompletions.size).toBe(1)
  const closing=methods.close.call(target)
  await new Promise(resolve=>setImmediate(resolve))
  expect(target.domain.close).not.toHaveBeenCalled()
  release();await closing
  expect(target.queryCompletions.size).toBe(0)
  expect(target.domain.close).toHaveBeenCalledOnce()
})
