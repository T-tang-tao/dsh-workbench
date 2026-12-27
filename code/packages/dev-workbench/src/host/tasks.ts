import type { FormalRunRequirementExecution } from '../superagent/shared/api.ts'
import { formalRunRequirementExecutionSchema } from '../shared/requirement-binding.ts'
import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, open } from 'node:fs/promises'
import { finished } from 'node:stream/promises'
import { join } from 'node:path'
import type { SubprocessHandle, SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import type { LogView, RunRequest, TaskView } from '../shared/api.ts'
import { runCommand } from './command.ts'
import type { RuntimeConfig } from './command.ts'
import { callerSessionId } from './call-session.ts'
import { workspaceIdentity } from './project-operations.ts'
import { sameSourceRevision, sourceRevision, type RunSourceLocation } from '../shared/source-revision.ts'

export interface TaskProjectIdentity { projectRoot: string; projectPath: string }
export interface StoredTask extends TaskView { config: RuntimeConfig; logPath: string; cancelRequested: boolean; projectIdentity?: TaskProjectIdentity }
export interface TaskStore { entries(): StoredTask[]; get(id:string): StoredTask|undefined; put(task:StoredTask):Promise<void> }
export type Spawn = (spec:SubprocessSpawnSpec)=>SubprocessHandle
export interface RequirementExecutionCheck {execution:FormalRunRequirementExecution;verify:()=>Promise<boolean>}
interface ActiveTask {
  taskId:string
  workspaceRoot:string
  projectId:string
  handle?:SubprocessHandle
  completion:Promise<void>
  started:Promise<void>
  resolveStarted:()=>void
  rejectStarted:(error:unknown)=>void
  prepared:Promise<void>
  resolvePrepared:()=>void
  rejectPrepared:(error:unknown)=>void
  cancelRequested:boolean
  timeoutMs?:number
  sourceLocation?:RunSourceLocation
  requirementExecutionCheck?:RequirementExecutionCheck
  timedOut?:boolean
}
const activeStates=new Set(['starting','running','cancelling','cleanup-failed'])
const messageOf=(error:unknown)=>error instanceof Error?error.message:String(error)
export function view(task:StoredTask):TaskView {
  const {config: _config,logPath:_logPath,cancelRequested:_cancel,projectIdentity:_projectIdentity,...value}=task
  return value
}
/** One formal run at a time. Durable records are authoritative, logs live on disk. */
export class TaskManager {
  readonly ready:Promise<void>
  private active?:ActiveTask
  private closing=false
  constructor(private readonly store:TaskStore,private readonly spawn:Spawn,private readonly config:()=>RuntimeConfig,private readonly resolveExecutable:(command:string)=>Promise<string>=async command=>command) {
    this.ready=this.recover()
  }
  private async recover():Promise<void> {
    for(const old of this.store.entries()) if(activeStates.has(old.status)) {
      await this.store.put({...old,status:'interrupted',finishedAt:new Date().toISOString(),effectivePass:false,message:old.timedOut?'Host restarted before timed-out process cleanup could be confirmed; execution was interrupted. Existing evidence remains available in history.':old.cancelRequested?'Host restarted before cancellation cleanup could be confirmed; execution was interrupted. Existing evidence remains available in history.':'Host restarted; execution was interrupted. Existing evidence remains available in history.'})
    }
  }
  taskForWorkRun(workRunId:string):TaskView|undefined {
    const task=this.store.entries().find(item=>item.workRunId===workRunId)
    return task?view(task):undefined
  }
  task(id:string):TaskView {
    if(!id) {
      const latest=this.active ? this.store.get(this.active.taskId) : this.store.entries().filter(task=>task.workspaceRoot===this.config().workspaceRoot).sort((a,b)=>b.createdAt.localeCompare(a.createdAt))[0]
      if(!latest)throw new Error('Task not found')
      return view(latest)
    }
    return view(this.record(id))
  }
  list(limit=100):TaskView[] {
    return this.store.entries().filter(task=>task.workspaceRoot===this.config().workspaceRoot)
      .sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).slice(0,Math.max(1,Math.min(limit,500))).map(view)
  }
  record(id:string):StoredTask { const task=this.store.get(id);if(!task)throw new Error(`Task not found: ${id}`);return task }
  isBusy(workspaceRoot:string,projectId:string):boolean {
    return !!this.active&&workspaceIdentity(this.active.workspaceRoot)===workspaceIdentity(workspaceRoot)&&this.active.projectId===projectId
  }
  async start(request:RunRequest,configOverride?:RuntimeConfig,workRunId?:string,timeoutMs?:number,sourceLocation?:RunSourceLocation,requirementExecutionCheck?:RequirementExecutionCheck,projectIdentity?:TaskProjectIdentity):Promise<TaskView> {
    // 会话归属在入口同步读取：调用方会话只在这一层可见，落盘后才能判断该记录是否还该展示。
    const sessionId=callerSessionId()
    await this.ready
    if(this.closing)throw new Error('Workbench is stopping')
    if(timeoutMs!==undefined&&(!Number.isSafeInteger(timeoutMs)||timeoutMs<1))throw new Error('timeoutMs must be a positive safe integer')
    const config=structuredClone(configOverride??this.config())
    const requirementExecution=requirementExecutionCheck?formalRunRequirementExecutionSchema.parse({...structuredClone(requirementExecutionCheck.execution),verified:false}):undefined
    if(workRunId) {
      const existing=this.store.entries().find(task=>task.workRunId===workRunId)
      if(existing) {
        const candidate=runCommand(config,request,existing.runId)
        const sameRequest=existing.projectId===request.projectId&&existing.env===request.env&&existing.suite===request.suite&&existing.workspaceRoot===config.workspaceRoot&&existing.timeoutMs===timeoutMs&&JSON.stringify(existing.command.argv)===JSON.stringify(candidate.argv)&&existing.command.cwd===candidate.cwd
        const sameScope=JSON.stringify(existing.requirementExecution&&{...existing.requirementExecution,verified:false})===JSON.stringify(requirementExecution)
        const sameProject=!existing.projectIdentity||!projectIdentity||
          workspaceIdentity(existing.projectIdentity.projectRoot)===workspaceIdentity(projectIdentity.projectRoot)&&workspaceIdentity(existing.projectIdentity.projectPath)===workspaceIdentity(projectIdentity.projectPath)
        if(!sameRequest||!sameScope||!sameProject)throw new Error(`Work Run idempotency conflict: ${workRunId} already belongs to a different Workbench request`)
        return view(existing)
      }
    }
    if(this.active)throw new Error(`busy: task ${this.active.taskId} is still active`)
    const taskId=randomUUID();const runId=`run-${new Date().toISOString().replace(/[:.]/g,'-')}-${taskId.slice(0,8)}`
    runCommand(config,request,runId)
    let resolveStarted!:()=>void;let rejectStarted!:(error:unknown)=>void
    const started=new Promise<void>((resolve,reject)=>{resolveStarted=resolve;rejectStarted=reject})
    let resolvePrepared!:()=>void;let rejectPrepared!:(error:unknown)=>void
    const prepared=new Promise<void>((resolve,reject)=>{resolvePrepared=resolve;rejectPrepared=reject})
    void started.catch(()=>{})
    const slot:ActiveTask={taskId,workspaceRoot:config.workspaceRoot,projectId:request.projectId,completion:Promise.resolve(),started,resolveStarted,rejectStarted,prepared,resolvePrepared,rejectPrepared,cancelRequested:false,...(timeoutMs?{timeoutMs}:{}),...(sourceLocation?{sourceLocation}:{}),...(requirementExecutionCheck?{requirementExecutionCheck}:{})}
    this.active=slot
    const command=runCommand(config,request,runId)
    const logPath=join(config.workspaceRoot,'.dev-workbench','logs',`${taskId}.log`)
    const task:StoredTask={taskId,runId,projectId:request.projectId,env:request.env,suite:request.suite,status:'starting',createdAt:new Date().toISOString(),finishedAt:'',outputDir:request.output??'',workspaceRoot:config.workspaceRoot,archiveComplete:false,effectivePass:false,message:'Starting',exitCode:null,command,config,logPath,cancelRequested:false,...(projectIdentity?{projectIdentity:{...projectIdentity}}:{}),...(requirementExecution?{requirementExecution}:{}),...(sessionId?{sessionId}:{}),...(workRunId?{workRunId}:{}),...(timeoutMs?{timeoutMs}:{}),...(request.environmentOverride?{environmentOverride:request.environmentOverride}:{})}
    slot.completion=this.launch(task,request,slot)
    // Completion errors are recorded; this observer prevents an abandoned rejection.
    void slot.completion.catch(()=>{})
    await slot.prepared
    return view(this.record(taskId))
  }
  private async launch(task:StoredTask,request:RunRequest,slot:ActiveTask):Promise<void> {
    try {
      await this.store.put(task)
      slot.resolveStarted()
      task.config.pythonExecutable=await this.resolveExecutable(task.config.pythonExecutable)
      task.command=runCommand(task.config,request,task.runId)
      if(this.closing||slot.cancelRequested) {
        const current=this.record(task.taskId)
        await this.store.put({...current,status:'cancelled',cancelRequested:true,finishedAt:new Date().toISOString(),effectivePass:false,message:'Cancelled before process launch'})
        slot.resolvePrepared()
        return
      }
      task={...this.record(task.taskId),command:task.command,config:task.config}
      await this.store.put(task)
      slot.resolvePrepared()
      await this.execute(task,slot)
    } catch(error) {
      if(!this.store.get(task.taskId))slot.rejectStarted(error)
      else {
        const current=this.record(task.taskId)
        await this.store.put({...current,status:slot.cancelRequested?'cancelled':'failed',cancelRequested:slot.cancelRequested,effectivePass:false,finishedAt:new Date().toISOString(),message:messageOf(error)})
      }
      slot.rejectPrepared(error)
    } finally {
      if(this.active===slot&&this.store.get(task.taskId)?.status!=='cleanup-failed')this.active=undefined
    }
  }
  private async execute(initial:StoredTask,slot:ActiveTask):Promise<void> {
    let handle:SubprocessHandle|undefined;let log:ReturnType<typeof createWriteStream>|undefined
    let stdout='';let overflow=false;let cleanupComplete=false;let timeoutTimer:ReturnType<typeof setTimeout>|undefined
    try {
      await mkdir(join(initial.config.workspaceRoot,'.dev-workbench','logs'),{recursive:true})
      log=createWriteStream(initial.logPath,{flags:'a'})
      const logFinished=finished(log)
      void logFinished.catch(()=>{})
      const sourceBefore=await sourceRevision(slot.sourceLocation)
      if(this.closing||slot.cancelRequested||this.record(initial.taskId).cancelRequested) {
        log.end();await logFinished
        const current=this.record(initial.taskId)
        await this.store.put({...current,status:'cancelled',cancelRequested:true,finishedAt:new Date().toISOString(),effectivePass:false,message:'Cancelled before process launch'})
        cleanupComplete=true
        return
      }
      handle=this.spawn({argv:[initial.command.executable,...initial.command.argv],cwd:initial.command.cwd,stdio:{stdin:'ignore',stdout:'pipe',stderr:'pipe'},graceMs:1500,env:{PYTHONUNBUFFERED:'1',PYTHONUTF8:'1',TSTWB_TOOL_PROJECT_SCOPE:initial.projectIdentity?JSON.stringify({workspaceRoot:initial.workspaceRoot,projects:[{id:initial.projectId,...initial.projectIdentity}]}):''}})
      slot.handle=handle
      handle.stdout?.setEncoding('utf8')
      handle.stdout?.on('data',(chunk:string)=>{if(stdout.length+chunk.length<=4*1024*1024)stdout+=chunk;else overflow=true})
      if(handle.stderr)handle.stderr.pipe(log,{end:false})
      const drains=[handle.stdout,handle.stderr].filter(stream=>stream!==undefined).map(stream=>finished(stream!))
      const running=this.record(initial.taskId)
      await this.store.put({...running,status:running.cancelRequested?'cancelling':'running',startedAt:running.startedAt??new Date().toISOString(),message:'Running'})
      if(this.record(initial.taskId).cancelRequested)handle.terminate()
      const outcomeResult=slot.timeoutMs
        ? await Promise.race([
          handle.done.then(value=>({kind:'completed' as const,value})),
          new Promise<{kind:'timeout'}>(resolve=>{timeoutTimer=setTimeout(()=>resolve({kind:'timeout'}),slot.timeoutMs)}),
        ])
        : {kind:'completed' as const,value:await handle.done}
      if(outcomeResult.kind==='timeout') {
        slot.timedOut=true
        const beforeTimeout=this.record(initial.taskId)
        await this.store.put({...beforeTimeout,timedOut:true,message:`Timed out after ${slot.timeoutMs}ms; waiting for managed process cleanup`})
        handle.terminate()
        cleanupComplete=await handle.waitForExit()
        await handle.done.catch(()=>{})
        await Promise.all(drains)
        log.end();await logFinished
        if(!cleanupComplete)throw new Error('Timed out; managed process range cleanup is incomplete')
        const timedOut=this.record(initial.taskId)
        await this.store.put({...timedOut,status:'timed_out',timedOut:true,finishedAt:new Date().toISOString(),effectivePass:false,exitCode:null,message:`Timed out after ${slot.timeoutMs}ms`})
        return
      }
      const outcome=outcomeResult.value
      // A completed parent can leave descendants. Always finish the managed range.
      handle.terminate()
      cleanupComplete=await handle.waitForExit()
      if(!cleanupComplete)throw new Error('Managed process range cleanup is incomplete')
      await Promise.all(drains)
      log.end();await logFinished
      let result:{runId?:string;projectId?:string;env?:string;envRevision?:string;outputDir?:string;archiveComplete?:boolean;effectivePass?:boolean;state?:string;errors?:string[]}
      try { if(overflow)throw new Error('Runtime JSON exceeded the 4 MiB protocol limit');result=JSON.parse(stdout.trim()) } catch(error) { throw new Error(`Invalid runtime result: ${messageOf(error)}`) }
      const errors=Array.isArray(result.errors)?result.errors:[]
      const matchingRunIdentity=result.runId===initial.runId && result.projectId===initial.projectId
        && result.env===initial.env
      const observedRun=matchingRunIdentity && result.archiveComplete===true
      if(result.archiveComplete===true&&!matchingRunIdentity)errors.push('Runtime archive identity does not match the task project, environment and run ID')
      const environmentRevision=observedRun && typeof result.envRevision==='string' && /^[a-f0-9]{64}$/.test(result.envRevision)
        ? result.envRevision : undefined
      const sourceAfter=observedRun && sourceBefore ? await sourceRevision(slot.sourceLocation) : undefined
      const checkedSource=sameSourceRevision(sourceBefore,sourceAfter)
        ? sourceAfter : undefined
      const archiveComplete=observedRun
      const wouldPass=outcome.exitCode===0 && archiveComplete && result.effectivePass===true
      const versionProof=Boolean(!this.record(initial.taskId).cancelRequested&&wouldPass&&checkedSource&&environmentRevision&&initial.requirementExecution&&slot.requirementExecutionCheck&&await slot.requirementExecutionCheck.verify().catch(()=>false))
      // The version recheck is asynchronous; cancellation can win while it is running.
      const current=this.record(initial.taskId)
      const cancelled=current.cancelRequested
      const effectivePass=!cancelled&&wouldPass
      const requirementExecution=initial.requirementExecution?{...initial.requirementExecution,verified:!cancelled&&versionProof}:undefined
      await this.store.put({...current,status:cancelled?'cancelled':outcome.exitCode===0?'completed':'failed',finishedAt:new Date().toISOString(),outputDir:matchingRunIdentity&&typeof result.outputDir==='string'?result.outputDir:current.outputDir,archiveComplete,effectivePass,...(requirementExecution?{requirementExecution}:{}),...(checkedSource && !cancelled ? {sourceRevision:checkedSource} : {}),...(environmentRevision && !cancelled ? {environmentRevision} : {}),exitCode:outcome.exitCode,message:cancelled?'Cancelled':errors.join('\n')||result.state||'Completed'})
    } catch(error) {
      if(handle && !cleanupComplete) {
        try { handle.terminate();cleanupComplete=await handle.waitForExit();await handle.done.catch(()=>{}) } catch(cleanupError) { error=new Error(`${messageOf(error)}; cleanup: ${messageOf(cleanupError)}`) }
      } else if(!handle)cleanupComplete=true
      if(log && !log.closed){log.end();await finished(log).catch(()=>{})}
      const current=this.record(initial.taskId)
      const timedOut=current.timedOut===true||slot.timedOut===true
      await this.store.put({...current,status:cleanupComplete?(timedOut?'timed_out':current.cancelRequested?'cancelled':'failed'):'cleanup-failed',timedOut:timedOut||undefined,effectivePass:false,finishedAt:cleanupComplete?new Date().toISOString():'',message:messageOf(error)})
    } finally {
      if(timeoutTimer)clearTimeout(timeoutTimer)
      if(cleanupComplete && this.active===slot)this.active=undefined
    }
  }
  async stop(id:string):Promise<TaskView> {
    await this.ready
    const slot=this.active?.taskId===id?this.active:undefined
    if(!slot)return view(this.record(id))
    slot.cancelRequested=true
    await slot.started
    const current=this.record(id)
    await this.store.put({...current,cancelRequested:true,status:'cancelling',effectivePass:false,message:'Cancellation requested; waiting for process cleanup'})
    slot.handle?.terminate()
    if(current.status==='cleanup-failed'&&slot.handle) {
      try {
        if(await slot.handle.waitForExit()) {
          await slot.handle.done.catch(()=>{})
          await this.store.put({...this.record(id),status:this.record(id).timedOut?'timed_out':'cancelled',finishedAt:new Date().toISOString(),effectivePass:false,message:this.record(id).timedOut?'Timed out; managed process range cleanup confirmed':'Cancelled; managed process range cleanup confirmed'})
          if(this.active===slot)this.active=undefined
          return this.task(id)
        }
        await this.store.put({...this.record(id),status:'cleanup-failed',message:'Managed process range cleanup is still incomplete; retry cancellation'})
        return this.task(id)
      }catch(error){await this.store.put({...this.record(id),status:'cleanup-failed',message:`Cleanup retry failed: ${messageOf(error)}`});return this.task(id)}
    }
    await slot.completion
    const settled=this.record(id)
    // A cancellation write can queue behind the terminal write. Only a released
    // slot confirms cleanup, so never finalize a retained cleanup-failed range.
    if(this.active!==slot&&settled.status==='cancelling') {
      await this.store.put({...settled,status:settled.timedOut?'timed_out':'cancelled',cancelRequested:true,finishedAt:new Date().toISOString(),effectivePass:false,message:settled.timedOut?'Timed out; managed process range cleanup confirmed':'Cancelled; managed process range cleanup confirmed'})
    }
    return this.task(id)
  }
  async wait(id:string):Promise<void> { if(this.active?.taskId===id)await this.active.completion }
  async logs(id:string,cursor:number):Promise<LogView> {
    if(!Number.isSafeInteger(cursor)||cursor<0)throw new Error('cursor must be a non-negative byte offset')
    const task=this.record(id);let file
    try { file=await open(task.logPath,'r') } catch(error) { if((error as NodeJS.ErrnoException).code==='ENOENT')return {text:'',nextCursor:cursor,done:!activeStates.has(task.status)};throw error }
    try {
      const buffer=Buffer.alloc(64*1024);const {bytesRead}=await file.read(buffer,0,buffer.length,cursor)
      let consumed=bytesRead;let text=''
      // A byte cursor must never consume half of a UTF8 codepoint.
      for(let trim=0;trim<=Math.min(3,bytesRead);trim++) {
        try{text=new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,bytesRead-trim));consumed=bytesRead-trim;break}
        catch{if(trim===Math.min(3,bytesRead))text=buffer.subarray(0,bytesRead).toString('utf8')}
      }
      const nextCursor=cursor+consumed;const size=(await file.stat()).size
      return {text,nextCursor,done:!activeStates.has(task.status)&&nextCursor>=size}
    }finally{await file.close()}
  }
  async close():Promise<void> {
    this.closing=true
    await this.ready
    if(this.active)await this.stop(this.active.taskId)
    if(this.active)throw new Error(`Managed task cleanup incomplete: ${this.active.taskId}`)
  }
}
