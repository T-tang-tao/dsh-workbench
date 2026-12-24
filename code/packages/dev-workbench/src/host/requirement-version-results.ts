import type { RequirementVersionAction, RequirementVersionGetRequest } from '../shared/api.ts'

/** Remote 结果必须保留 null，并递归删除 undefined；JSON 文本是损失性转换，只用于既有台账协议。 */
export function losslessOf(value:unknown):unknown {
  if(Array.isArray(value)) return value.map(losslessOf)
  if(value!==null&&typeof value==='object') {
    const out:Record<string,unknown>={}
    for(const [key,item] of Object.entries(value)) if(item!==undefined) out[key]=losslessOf(item)
    return out
  }
  return value
}

export function objectWithout(value:Record<string,unknown>,keys:string[]):Record<string,unknown> {
  const blocked=new Set(keys)
  return losslessOf(Object.fromEntries(Object.entries(value).filter(([key])=>!blocked.has(key)))) as Record<string,unknown>
}

/** 版本接口的错误既可能是 CLI 外层 error，也可能是后端内联 errorCode；统一成工具可稳定渲染的六字段。 */
export function requirementVersionResult<T>(raw:Record<string,unknown>,action:RequirementVersionAction,getContext?:Pick<RequirementVersionGetRequest,'requirementId'|'requirementVersionId'>):T {
  if(raw.ok===false) {
    const outer=(raw.error??{}) as Record<string,unknown>
    const code=typeof raw.errorCode==='string'?raw.errorCode:typeof outer.code==='string'?outer.code:'UNKNOWN'
    const message=typeof raw.message==='string'?raw.message:typeof outer.message==='string'?outer.message:'需求版本操作失败'
    const detail=raw.detail!==undefined?raw.detail:outer.detail
    return {ok:false,action,errorCode:code,errorMessage:message,errorDetailJson:JSON.stringify(detail??{})} as T
  }
  if(action==='get') {
    const version=raw.version!==undefined?raw.version:raw
    return losslessOf({...raw,ok:true,action,requirementId:getContext?.requirementId,requirementVersionId:getContext?.requirementVersionId,version}) as T
  }
  // The authoritative Python ledger uses `updated`; retain the existing external alias
  // without mutating the durable receipt or inventing a timestamp.
  const row=raw.row
  if(row&&typeof row==='object'&&!Array.isArray(row)) {
    const ledger=row as Record<string,unknown>
    if(typeof ledger.updated==='string'&&ledger.updated_at===undefined) {
      return losslessOf({...raw,ok:true,action,row:{...ledger,updated_at:ledger.updated}}) as T
    }
  }
  return losslessOf({...raw,ok:true,action}) as T
}