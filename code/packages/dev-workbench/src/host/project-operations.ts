import { resolve } from 'node:path'

export function workspaceIdentity(path:string):string {
  const normalized=resolve(path)
  return process.platform==='win32'?normalized.toLowerCase():normalized
}

/** Reserve synchronously before the first await, so removal cannot race a launch. */
export class ProjectOperations {
  private readonly slots=new Map<string,{active:number;removing:boolean;environment:boolean;mutating:number;executing:number}>()
  async run<T>(workspace:string,projectId:string,mode:boolean|'environment'|'mutation'|'execution',operation:()=>Promise<T>):Promise<T> {
    const key=JSON.stringify([workspaceIdentity(workspace),projectId])
    const slot=this.slots.get(key)??{active:0,removing:false,environment:false,mutating:0,executing:0}
    if(slot.removing||slot.environment||(mode===true||mode==='environment')&&slot.active>0||mode==='mutation'&&slot.executing>0||mode==='execution'&&slot.mutating>0)throw new Error('项目忙碌（busy）：分析、保存、收集、探活或移除尚未完成，请稍后重试。')
    if(mode===true)slot.removing=true
    if(mode==='environment')slot.environment=true
    if(mode==='mutation')slot.mutating++
    if(mode==='execution')slot.executing++
    slot.active++;this.slots.set(key,slot)
    try{return await operation()}finally{slot.active--;if(mode==='mutation')slot.mutating--;if(mode==='execution')slot.executing--;if(mode==='environment')slot.environment=false;if(!slot.active)this.slots.delete(key)}
  }
}
