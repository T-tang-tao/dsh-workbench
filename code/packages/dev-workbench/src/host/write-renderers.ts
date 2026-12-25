/** 写工具结果渲染：把结构化写入结果折成模型可读的一小段话。
 *  与 tools.ts 分开是为了让端点注册表只关心「有哪些工具」，错误码话术单独演进。 */

/** 写工具的错误码 → 固定下一步话术：模型只需要错误码、一句话原因和该做什么，不需要整段 CLI JSON。 */
const nextStep:Record<string,string>={
  CONFLICT:'先调用 dsh_dev_write_preview 取最新 revision 与差异，再用新 revision 重试本次写入。',
  FROZEN:'active 需求的 description 与验收标准正文已冻结（title/priority/risk/status 仍可改）；改正文要走需求变更流程。',
  VALIDATION:'按上面列出的字段与错误码修正请求后重试。',
  REVISION_REQUIRED:'缺少 expectedRevision：先读取当前 revision（dsh_dev_write_preview 也会返回），再带上它重试。',
  NOT_FOUND:'先用只读工具确认 projectId、entity 与 entityId 是否存在。',
  LOCKED:'台账正被其他写入占用：稍后重试同一请求，带相同 idempotencyKey 可安全重放。',
}
type JsonObject=Record<string,unknown>
const objectOf=(value:unknown):JsonObject=>value!==null&&typeof value==='object'&&!Array.isArray(value)?value as JsonObject:{}
const textOf=(value:unknown):string=>typeof value==='string'?value.trim():''
/** 结果里的自由结构（detail/errors/diff）是 JSON 文本，渲染前先解析；解析失败就当没有。 */
function parsedOf(value:unknown):unknown {
  if(typeof value!=='string'||value.trim()==='')return undefined
  try { return JSON.parse(value) as unknown } catch { return undefined }
}
function entityLabel(value:JsonObject):string {
  const id=textOf(value.entityId)
  return `${textOf(value.entity)||'台账'}${id?` ${id}`:''}`
}
/** 从 detail.errors 或 diff 里取出字段名，最多 8 个，避免把整份差异倒给模型。
 *  withCode=true 时渲染成「字段（错误码）」，让模型能区分 unknown_field / invalid_type。 */
function fieldList(value:unknown,withCode=false):string {
  if(!Array.isArray(value))return ''
  const names=value
    .map(item=>{
      const row=objectOf(item)
      const field=textOf(row.field)
      const code=textOf(row.code)
      const message=textOf(row.message)
      if(!field)return ''
      const label=withCode&&code?`${field}（${code}）`:field
      return withCode&&message?`${label}：${message}`:label
    })
    .filter(Boolean)
  return names.length===0?'':names.slice(0,3).join('；')+(names.length>3?' 等':'')
}
function failureText(value:JsonObject):string {
  const code=textOf(value.errorCode)||'UNKNOWN'
  const message=textOf(value.errorMessage)||'写入未成功'
  const detail=objectOf(parsedOf(value.errorDetailJson))
  const parts=[`${code}：${message}。`]
  const current=typeof detail.currentRevision==='number'?String(detail.currentRevision):''
  if(code==='CONFLICT'&&current)parts.push(`当前 revision ${current}，你手上的 expectedRevision 已过期。`)
  const fields=code==='VALIDATION'?fieldList(detail.errors,true):''
  if(fields)parts.push(`字段：${fields}。`)
  parts.push(nextStep[code]??'按 message 修正请求后重试。')
  return parts.join('')
}
/** 旧台账写操作结果：错误码必须可见；成功给一行摘要与告警。 */
function ledgerWriteText(value:JsonObject):string{
  if(value.ok!==true){
    const detail=typeof value.errorDetailJson==='string'&&value.errorDetailJson?` ${value.errorDetailJson}`:''
    return `错误码：${textOf(value.errorCode)||'ERROR'}。${textOf(value.errorMessage)||'写操作失败'}${detail}`
  }
  const row=objectOf(parsedOf(value.rowJson))
  const id=textOf(row.id)
  const revision=typeof row.revision==='number'?`（revision ${row.revision}）`:''
  const notes=warningNotes(value)
  const head=`已写入 ${id||'台账记录'}${revision}。继续改动时用这次返回的 revision 作为 expectedRevision。`
  return notes.length?`${head}\n注意：${notes.join('；')}`:head
}
function warningNotes(value:JsonObject):string[] {
  const parsed=parsedOf(value.warningsJson)
  if(!Array.isArray(parsed))return []
  return parsed
    .map(item=>typeof item==='string'?item:textOf(objectOf(item).message))
    .map(item=>item.trim())
    .filter(Boolean)
    .slice(0,3)
}
/** 成功写入只回实体、revision 与是否重放；实体行可能很大，不回灌给模型。 */
function writeText(value:JsonObject):string {
  if(value.ok!==true)return failureText(value)
  const revision=typeof value.revision==='number'?`revision ${value.revision}`:'已写入'
  const replay=value.replayed===true?'（幂等重放：本次没有重复写入）':''
  const base=`已写入 ${entityLabel(value)}（${revision}）${replay}。继续改动时用这次返回的 revision 作为 expectedRevision。`
  const notes=warningNotes(value)
  return notes.length===0?base:`${base}\n注意：${notes.join('；')}`
}
/** 校验结果：errors 是顶层数组、没有 errorCode 信封，不能走 failureText，否则会渲染成 UNKNOWN。 */
function validationText(value:JsonObject):string {
  const parsed=parsedOf(value.errorsJson)
  const errors=Array.isArray(parsed)?parsed as unknown[]:[]
  const notes=warningNotes(value)
  const hint=notes.length===0?'':`\n注意：${notes.join('；')}`
  if(value.ok!==true&&errors.length===0)return failureText(value)
  if(errors.length===0)return `校验通过：${entityLabel(value)} 没有字段问题。${hint}`
  const fields=fieldList(errors,true)
  const head=value.ok!==true?`校验不通过：${entityLabel(value)} 有 ${errors.length} 处问题`:`校验发现 ${errors.length} 处问题`
  return `${head}${fields?`（${fields}）`:'（detail 见 errors）'}：按 field/code/message 修正后重试。${hint}`
}
/** 模块没有 revision，回读的只是声明结果；提示下一步用这个模块 ID 建需求。 */
function moduleText(value:JsonObject):string {
  if(value.ok!==true)return failureText(value)
  const row=objectOf(parsedOf(value.rowJson))
  const id=textOf(row.module_id)||textOf(value.entityId)
  const docs=textOf(row.docs)
  const replay=value.replayed===true?'（幂等重放：本次没有重复写入）':''
  const head=`已声明模块 ${id}${docs?`（文档目录 ${docs}）`:''}${replay}。下一步：用这个模块 ID 新建需求。`
  const notes=warningNotes(value)
  return notes.length===0?head:`${head}\n注意：${notes.join('；')}`
}
function previewText(value:JsonObject):string {
  if(value.ok!==true)return failureText(value)
  const current=typeof value.currentRevision==='number'?`revision ${value.currentRevision}`:'未知 revision'
  const fields=fieldList(parsedOf(value.diffJson))
  const changes=fields?`将改动字段：${fields}。`:''
  const notes=warningNotes(value)
  const hint=notes.length===0?'':`\n注意：${notes.join('；')}`
  if(value.wouldConflict===true)return `会冲突：当前 ${current}，与你给的 expectedRevision 不一致。${changes}下一步：核对 before/after 差异后，用 expectedRevision=${typeof value.currentRevision==='number'?value.currentRevision:'当前版本'} 重试写入。${hint}`
  return `不会冲突：当前 ${current}。${changes}下一步：用 expectedRevision=${typeof value.currentRevision==='number'?value.currentRevision:'当前版本'} 调用写工具写入。${hint}`
}
function versionFailureText(value:JsonObject):string {
  const code=textOf(value.errorCode)||'UNKNOWN'
  const message=textOf(value.errorMessage)||'需求版本操作未成功'
  const detail=objectOf(parsedOf(value.errorDetailJson))
  const parts=[`${code}：${message}。`]
  if(code==='CAS_CONFLICT') {
    const current=typeof detail.currentRevision==='number'?`当前 revision ${detail.currentRevision}。`:''
    parts.push(`${current}先重新读取需求版本，再用最新 revision 和同一 idempotencyKey 重试。`)
  } else if(code==='REVISION_REQUIRED'||code==='IDEMPOTENCY_KEY_REQUIRED') {
    parts.push('先读取当前 revision，并补齐本次业务保存的幂等键后重试。')
  } else if(code==='EXECUTION_REFERENCE_UNKNOWN'||code==='EXECUTION_REFERENCE_PRESENT') {
    parts.push('当前采用 fail-closed：暂停启用，由人工核对执行引用与影响分析后再处理。')
  } else if(code==='REQUIREMENT_VERSION_REQUIRED') {
    parts.push('本次写入必须改走需求版本创建、比较或回退工具。')
  } else if(code==='VALIDATION') {
    const fields=fieldList(detail.errors,true)
    parts.push(`${fields?`字段：${fields}。`:''}按错误详情修正完整快照后，沿用同一 idempotencyKey 重试。`)
  } else {
    parts.push('按错误详情核对版本、revision 与人工决定状态后重试。')
  }
  return parts.join('')
}
function versionCreateText(value:JsonObject):string {
  if(value.ok!==true)return versionFailureText(value)
  const versionId=textOf(value.versionId)||textOf(value.requirementVersionId)
  const revision=typeof value.revision==='number'?`revision ${value.revision}`:'revision 未知'
  const replay=value.replayed===true?'（幂等重放：未重复生成版本）':''
  const releaseId=textOf(value.releaseId)
  const release=!releaseId?'':value.releaseJoined===true?`；已加入版本计划 ${releaseId}`:`；但未加入版本计划 ${releaseId}（${textOf(objectOf(value.releaseError).code)||'RELEASE_JOIN_FAILED'}）`
  return `已创建完整 Draft 快照 ${versionId||'（版本 ID 未返回）'}（${revision}）${replay}${release}。下一步：提交人工审批；重试本次请求必须复用同一 idempotencyKey。`
}
function versionRestoreText(value:JsonObject):string {
  if(value.ok!==true)return versionFailureText(value)
  const versionId=textOf(value.versionId)||textOf(value.requirementVersionId)
  const source=textOf(objectOf(value.version).sourceVersionId)
  const revision=typeof value.revision==='number'?`revision ${value.revision}`:'revision 未知'
  return `已从来源版本 ${source||'（未返回）'}恢复为新的 Draft ${versionId||'（版本 ID 未返回）'}（${revision}）。必须重新影响分析、人工审批和人工启用。`
}
function versionCompareText(value:JsonObject):string {
  if(value.ok!==true)return versionFailureText(value)
  const fields=Array.isArray(value.changedFields)?value.changedFields.map(textOf).filter(Boolean):[]
  if(value.sameContent===true||fields.length===0)return '两个需求版本内容相同；比较结果未改变 Active 指针。'
  return `版本比较变化字段：${fields.join('、')}。比较结果只说明内容差异，未改变 Active 指针或证据资格。`
}
function versionPreflightText(value:JsonObject):string {
  if(value.ok!==true)return versionFailureText(value)
  const revision=typeof value.revision==='number'?`revision ${value.revision}`:'revision 未知'
  return `启用预检通过：${textOf(value.requirementVersionId)||'目标版本'}（${revision}）。仍需由人工确认启用。`
}
function versionActivateText(value:JsonObject):string {
  if(value.ok!==true)return versionFailureText(value)
  const pending=value.eventDeliveryPending===true?'；启用事件待投递，须由后续可靠投递阶段处理':''
  return `已由人工启用需求版本 ${textOf(value.requirementVersionId)||'（版本 ID 未返回）'}${pending}。`
}
function versionApproveText(value:JsonObject):string {
  if(value.ok!==true)return versionFailureText(value)
  return `人工审批已记录：${textOf(value.requirementVersionId)||'目标版本'}。启用前仍需单独执行影响分析与人工启用决定。`
}
function versionGetText(value:JsonObject):string {
  if(value.ok!==true)return versionFailureText(value)
  const version=objectOf(value.version)
  const status=textOf(version.status)
  const hash=textOf(version.contentHash)
  // Explicit project-scoped get is a lossless review read, not a write summary.
  return `需求版本 ${textOf(value.requirementVersionId)||textOf(version.requirementVersionId)}：${status||'状态未知'}${hash?`，内容哈希 ${hash}`:''}。历史可读不等于具有执行资格。\n${JSON.stringify(value,null,2)}`
}
function versionListText(value:JsonObject):string {
  if(value.ok!==true)return versionFailureText(value)
  const versions=Array.isArray(value.versions)?value.versions.map(item=>{
    const version=objectOf(item)
    return { requirementVersionId:version.requirementVersionId,requirementId:version.requirementId,status:version.status,contentHash:version.contentHash,createdAt:version.createdAt,sourceVersionId:version.sourceVersionId }
  }):[]
  const active=textOf(value.activeVersionId)||'无'
  const latest=textOf(value.latestVersionId)||'无'
  const unconfirmed=value.versionUnconfirmed===true?'；存在版本来历未确认':''
  return `共返回 ${versions.length} 个需求版本，Active=${active}，Latest=${latest}${unconfirmed}。revision 用于后续 CAS；用精确版本 ID 读取完整内容。\n${JSON.stringify({...value,versions},null,2)}`
}const renderers:Record<string,(value:JsonObject)=>string>={
  moduleCreate:moduleText,requirementCreate:writeText,requirementUpdate:writeText,entityPatch:writeText,validateEntity:validationText,writePreview:previewText,
  requirementVersionGet:versionGetText,requirementVersionList:versionListText,requirementVersionCreateDraft:versionCreateText,requirementVersionCompare:versionCompareText,requirementVersionRestoreAsDraft:versionRestoreText,requirementVersionApprove:versionApproveText,requirementVersionActivationPreflight:versionPreflightText,requirementVersionActivate:versionActivateText,
  createFeedback:ledgerWriteText,updateFeedback:ledgerWriteText,createDefect:ledgerWriteText,updateDefect:ledgerWriteText,
  createProposal:ledgerWriteText,updateProposal:ledgerWriteText,reviseProposal:ledgerWriteText,
}
/** 工具结果文本：写工具给结构化摘要，其余端点仍回完整 JSON。 */
export function renderToolResult(key:string,value:unknown):string {
  const render=Object.hasOwn(renderers,key)?renderers[key]:undefined
  return render?render(objectOf(value)):JSON.stringify(value,null,2)
}
