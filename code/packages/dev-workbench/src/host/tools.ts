import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type { TypertRemoteInfo } from '@deepseek-ai/dsh-typert-protocol'
import type { JsonSchemaNode } from '@deepseek-ai/dsh-tools'
import type { TestWorkbench } from './index.ts'
import { withCallerSession } from './call-session.ts'
interface ToolDescriptor { name:string; description:string }
const descriptors:Record<string,ToolDescriptor>={
  files:{name:'dsh_dev_list_project_files',description:'输入 projectId 和当前 workspaceRoot 列出项目 documents/uploads 中的文件、类型、大小、时间和版本。上传上限 20 MiB，每个分块最多 2 MiB。'},
  beginFileUpload:{name:'dsh_dev_begin_file_upload',description:'预留项目文件上传，输入当前 workspaceRoot、projectId、单文件 name、size、type 和 SHA256。文件不得超过 20 MiB，不覆盖已有文件；随后分块上传并完成，失败时取消。'},
  uploadFileChunk:{name:'dsh_dev_upload_file_chunk',description:'输入 projectId、uploadId、offset 和 base64 data，依次上传最多 2 MiB 的原始字节。返回下一偏移，禁止乱序或跨项目使用上传 ID。'},
  finishFileUpload:{name:'dsh_dev_finish_file_upload',description:'输入 projectId 和 uploadId，校验完整长度与 SHA256 后原子写入项目 documents/uploads，返回最新文件列表。后续上传操作始终使用开始时的 workspaceRoot。'},
  cancelFileUpload:{name:'dsh_dev_cancel_file_upload',description:'输入 projectId 和 uploadId，取消该项目的临时上传并释放移除项目限制。'},
  readFile:{name:'dsh_dev_read_file_chunk',description:'输入 projectId、name、expectedRevision、offset 和可选 length，读取最多 2 MiB 文件，返回 base64 data、nextOffset 与 eof；全程沿用原版本防止混合读取。'},
  deleteFile:{name:'dsh_dev_delete_project_file',description:'使用当前 workspaceRoot、projectId、name、expectedRevision 删除项目 documents/uploads 中的单个文件；版本变化时拒绝删除，保留其他资产与历史报告。'},
  environments:{name:'dsh_dev_list_environments',description:'输入 projectId 和当前 workspaceRoot 获取环境 ID、服务地址、默认环境和配置诊断；返回 revision 用于后续修改，损坏 YAML 仍可列出和编辑。'},
  environmentDocument:{name:'dsh_dev_read_environment',description:'输入 projectId、id 和当前 workspaceRoot 读取完整原始环境 YAML、原始数据及版本。按用户明确要求提供明文编辑内容，保留未知字段与 ${VAR} 占位符，不解析环境变量。'},
  environmentOperation:{name:'dsh_dev_write_environment',description:'输入当前 workspaceRoot、projectId、expectedRevision、operation、id 和按需 sourceId/raw，新建、保存、复制、设默认或删除环境。保存校验完整 YAML；任务、收集或探活期间拒绝修改，删除环境保留历史报告。'},
  inspectProjectInit:{name:'dsh_dev_inspect_project_init',description:'只读检查当前工作区的建项环境：已登记项目、工作区版本、以及指定目录的清单、代码目录、文档目录与 Git 状态。不写任何文件，不修改登记。'},
  prepareProjectInit:{name:'dsh_dev_prepare_project_init',description:'冻结一份建项初始化计划：输入 workspaceRoot、mode（unified/existing/remote-code-separate-docs）、acquisition、项目信息与代码来源，返回 planDigest、将创建/克隆/保留的文件、警告与阻塞项。仅写入工作区内的初始化状态目录，不创建项目文件，不登记项目；执行只能由用户在页面点击确认触发。'} ,
  previewProject:{name:'dsh_dev_preview_project',description:'输入 workspaceRoot/path，校验待接入外部项目并预览名称、稳定 ID、目录和自动扫描配置。返回 revision，确认接入时沿用该指纹。'},
  removeProject:{name:'dsh_dev_remove_project',description:'仅取消工作区项目登记，保留所有用例、脚本、报告、配置、令牌引用与扫描游标。需 workspaceRoot、expectedRevision、projectId；运行、分析或保存中禁止移除。'},
  cockpit:{name:'dsh_dev_get_cockpit',description:'读取工作驾驶舱：当前工作区所有项目、跨项目待处理事项与 Agent 执行概况。只读取各项目外部资产，未知指标返回 null（不等于 0），activeProjects 恒为 null 因为清单没有状态字段。'},
  overview:{name:'dsh_dev_get_overview',description:'输入projectIds（空数组表示全部）读取多项目驾驶舱汇总及可下钻项目指标。来源是各项目外部资产，不代表已运行测试。'},
  automation:{name:'dsh_dev_get_automation',description:'输入projectId读取 API 定义、单接口 CASE 和业务场景。检查 errors 与 warnings；接口缺失或引用无效时先修复资产。'},
  saveAutomation:{name:'dsh_dev_save_automation',description:'按 projectId、kind 和 JSON 保存 API、API CASE 或业务场景；携带 expectedRevision 防并发覆盖，并保持稳定 caseId/API ID 引用。'},
  importOpenApi:{name:'dsh_dev_import_openapi',description:'预览或确认 OpenAPI 导入。先用 confirm=false 查看新增、变更、删除及冲突；只有确认且旧 API CASE、业务场景引用仍有效时才写入。'},
  impact:{name:'dsh_dev_get_code_impact',description:'输入projectId读取只读远端 Git 配置、影响映射、提交分析、代码差异摘要、计划草稿和扫描状态；不要猜测未覆盖映射。'},
  saveProjectSettings:{name:'dsh_dev_update_project_settings',description:'输入projectId与development（required 需要研发改动 / none 整个项目不需要开发），更新项目清单 TEST_PROJECT.yaml 的研发模式；携带 expectedRevision 防并发覆盖。none 会让方案与开发阶段整段跳过，不改需求状态与覆盖率口径。'},
  configureSource:{name:'dsh_dev_configure_repository',description:'配置远端仓库 URL、分支、路径映射和每日扫描时间。凭据只通过工程师界面写入系统凭据库；Agent 不接收令牌。'},
  analyzeChanges:{name:'dsh_dev_analyze_changes',description:'只读 fetch 远端提交并返回有限长度 diff 摘要、受影响资产与未映射文件；不 checkout、不执行仓库代码、不启动正式测试。'},
  saveImpactSuggestions:{name:'dsh_dev_save_impact_suggestions',description:'保存针对 analysisId 未映射文件的 Agent 影响建议。每条必须附稳定资产 ID 和推断依据；建议不等于显式映射。'},
  saveVersionPlan:{name:'dsh_dev_save_version_plan',description:'更新版本测试计划草稿或标记 reviewed。审阅前必须补齐影响建议；此操作不修改自动化脚本，也不启动测试。'},
  repositoryCredential:{name:'dsh_dev_get_repository_credential_status',description:'输入projectId检查令牌引用和系统凭据库连接状态；不返回令牌、用户名凭据或可复用秘密。'},
  reviewFunctionalCases:{name:'dsh_dev_review_functional_cases',description:'对projectId中的 caseIds 批量更新功能用例评审状态；ID 需来自当前外部功能资产，未指定评审状态按待评审计。'},
  engines:{name:'dsh_dev_list_test_engines',description:'查看当前可用测试 Engine Provider。pytest 是默认执行引擎，其他 Provider 不可用时不得假报支持。'},
  workspace:{name:'dsh_dev_get_workspace',description:'查看当前测试资产工作区及已注册项目。返回配置状态和项目ID，选择项目后再查询需求、用例或执行测试。'},
  project:{name:'dsh_dev_get_project',description:'输入projectId，查看环境服务地址、默认执行参数和自动化用例摘要。返回静态设计资产，不表示pytest已收集或测试已通过。'},
  assets:{name:'dsh_dev_get_assets',description:'输入projectId，查看需求与验收标准、功能用例、自动化实现、缺陷及覆盖关系。返回模块统计和资产诊断，用于评估测试范围与设计缺口。'},
  documents:{name:'dsh_dev_list_documents',description:'输入projectId，只读列出项目 docs/ 与模块 docs 声明目录下的 Markdown 文档（路径、标题、模块归属、大小、时间）。跳过符号链接与缓存目录，超过 500 篇只列前 500 篇；不修改任何文件。'},
  document:{name:'dsh_dev_read_document',description:'输入projectId与项目内相对路径读取单篇 Markdown 正文，用于整理需求、方案与接口说明。拒绝绝对路径、越界路径与非 Markdown 文件，单篇最多 512 KiB（超出截断并标记 truncated）。'},
  tasks:{name:'dsh_dev_list_tasks',description:'列出当前工作区任务账中最近的受管任务（创建时间倒序，上限 100 条），用于查看 Agent 提交的执行记录。任务状态与有效通过结论以归档证据为准，取消与中断不能视为通过。'},
  refresh:{name:'dsh_dev_refresh_assets',description:'修改或新增项目资产后，输入projectId刷新该项目缓存。返回失效确认；随后重新查询需求、用例或collect。'},
  check:{name:'dsh_dev_check_environment',description:'输入projectId、env和probe，检查测试环境配置；仅probe=true会实际探活。返回PASS/WARN/FAIL、错误和诊断；静态检查不能当作服务已就绪。'},
  audit:{name:'dsh_dev_audit_project',description:'输入projectId，审计需求、用例、缺陷引用及质量门禁。返回错误、警告和追踪诊断，定位覆盖缺口与无效引用。'},
  listFeedback:{name:'dsh_dev_get_feedback',description:'输入projectId读取项目 Issues 台账，含 Issue ID、标题、描述、模块、严重程度、状态、关联需求ID与创建日期。Issue 不是需求，不进入覆盖率分母。'},
  createFeedback:{name:'dsh_dev_create_feedback',description:'输入projectId、title、description及可选module、severity、source新建一条 Issue；标题与描述必填，严重程度默认medium，初始状态为open。'},
  updateFeedback:{name:'dsh_dev_update_feedback',description:'输入projectId、feedbackId、status及可选linkedRequirementId更新 Issue 状态；status只取open/converted/closed，转成需求后置converted并回填关联需求ID；可选 expectedRevision 做行级乐观锁（与当前 revision 不符返回 CONFLICT）；不传会直接覆盖并返回告警。'},
  issuesSettings:{name:'dsh_dev_issues_settings',description:'输入projectId读取项目级 GitHub Issues 同步设置（mode/intervalMinutes/labels/repository）与最近一次同步结果；仓库缺省由项目仓库信息推导，推不出时 repositorySource 为 missing。'},
  setIssuesSettings:{name:'dsh_dev_set_issues_settings',description:'输入projectId与可选mode(off/manual/auto)、intervalMinutes(5-1440)、labels、repository修改 Issues 同步设置；只保存配置，不触发同步、不建单、不改需求状态。'},
  syncIssues:{name:'dsh_dev_sync_issues',description:'输入projectId立即同步一次 GitHub Issues：用本机 gh 拉取 open Issues，以 github:<owner/repo>#<number> 去重后导入为 open 状态的 Issue 记录，已导入计入 skipped。失败原因原样返回；不自动转需求、不改需求状态。'},
  getFeedbackWorkflow:{name:'dsh_dev_get_feedback_workflow',description:'读取绑定当前 Agent 会话的工作流。request 包含 workspaceRoot 和当前 sessionId；不能读取其他会话。真实资产投影为权威。'},
  updateFeedbackWorkflow:{name:'dsh_dev_update_feedback_workflow',description:'更新当前 Agent 会话绑定的工作流。request 包含 workspaceRoot、projectId、expectedRevision、stage、draft、summary，可传 workflowId 或 feedbackId 校验身份；functionalCases 是独立人工用例阶段，不得代替人工审批。'},
  createDefect:{name:'dsh_dev_create_defect',description:'输入projectId、title、severity（low/medium/high）、expected、actual及可选moduleId、evidence、caseIds、requirementIds、runId新建缺陷；初始status为new，回归用例如留空不能关闭。'},
  updateDefect:{name:'dsh_dev_update_defect_status',description:'输入projectId、defectId、status推进缺陷状态；只能沿new→open→fixed→verified→closed前进一步，resolved按fixed处理，closed为终态；关闭时可传regressionCaseIds，回归用例仍为空则拒绝；可选 expectedRevision 做行级乐观锁（与当前 revision 不符返回 CONFLICT）；不传会直接覆盖并返回告警。'},
  collect:{name:'dsh_dev_collect_cases',description:'输入request，按projectId、env、suite、level和可选pytest关键词发现真实执行项。返回精确nodeid、参数化实例、caseId、跳过状态、收集时间与缓存命中；request.refresh=true强制重新收集，不执行测试或创建运行归档。'},
  preview:{name:'dsh_dev_preview_run',description:'输入完整RunRequest，预览实际Python解释器、入口及参数化命令，供终端复现。本工具不启动测试。'},
  start:{name:'dsh_dev_start_run',description:'使用RunRequest执行测试：selection为all、selected或rerun-failed；selected必须提供准确caseIds/nodeids，report选择json/html/allure。返回taskId与参数快照；启动不代表通过，随后读取task、logs和归档证据。每Host同时最多一个正式任务。'},
  stop:{name:'dsh_dev_stop_run',description:'输入taskId停止测试，并等待受管进程树清理。返回最终任务状态；cancelled/interrupted不是通过，cleanup-failed需要重试停止。'},
  history:{name:'dsh_dev_list_runs',description:'输入projectId查看全部历史运行及独立的任务状态、证据完整性、有效通过结论。历史较多时优先使用dsh_dev_page_runs分页读取。'},
  historyPage:{name:'dsh_dev_page_runs',description:'输入projectId、offset和limit（1至100），分页查看最近运行。返回items与total；质量通过必须同时核对archiveComplete和effectivePass，不能把完成状态视为通过。'},
  task:{name:'dsh_dev_get_task',description:'输入taskId读取受管任务的状态、实际命令和最终结论；空taskId查询当前工作区最近任务。任务终止后再查归档，取消与中断不能视为通过。'},
  logs:{name:'dsh_dev_get_logs',description:'输入taskId和字节cursor增量读取运行日志，返回text、nextCursor和done。后续请求沿用nextCursor，避免反复下载全部日志。'},
  listProposals:{name:'dsh_dev_get_proposals',description:'输入projectId读取方案审阅台账：标题、类型（新增模块/迭代）、状态、关联需求与反馈、实施计划与影响范围。方案不进入覆盖率分母。'},
  createProposal:{name:'dsh_dev_create_proposal',description:'输入projectId、title、description及可选module/kind/plan/impact/source/linkedRequirementIds/linkedFeedbackIds新建一条status: draft方案。只会新增草稿，不会修改active需求。'},
  updateProposal:{name:'dsh_dev_update_proposal',description:'输入projectId、proposalId、status（draft/accepted/implemented/rejected）及可选linkedRequirementIds回填关联需求；可选 expectedRevision 做行级乐观锁（与当前 revision 不符返回 CONFLICT）；不传会直接覆盖并返回告警。方案状态流转不通知覆盖率或质量门禁。'},
  reviseProposal:{name:'dsh_dev_revise_proposal',description:'输入projectId、proposalId及可选title/description/plan/impact修订方案正文，summary写修订说明；只在draft/accepted状态可用，implemented/rejected已冻结。module/kind/source与机器字段不可改，变化视为新方案。'},
  requirementCreate:{name:'dsh_dev_requirement_create',description:'输入projectId、moduleId、title、priority、risk、description、acceptanceCriteria（字符串数组）新建一条draft需求并写入需求台账。可选requirementId显式指定ID（导入或回归用；ID已存在返回VALIDATION/duplicate），省略时由系统生成。台账写入的唯一入口是这些写工具，禁止用write/edit直接改requirements.yaml；新增条目一律status: draft，changes记录由写工具自动追加。返回新需求ID与revision；字段非法返回VALIDATION与detail.errors。'},
  requirementUpdate:{name:'dsh_dev_requirement_update',description:'输入projectId、requirementId及可选expectedRevision/title/status/priority/risk/description或addAcceptanceCriteria（新增AC文案数组）按行级CAS改需求台账；可选idempotencyKey防重复写。expectedRevision可省略，但省略时业务层返回REVISION_REQUIRED（改status必须带）；与当前revision不一致返回CONFLICT，先调用dsh_dev_write_preview看最新内容再重试；FROZEN表示active需求的description与既有AC文本冻结（title/priority/risk/status仍可改）；status只允许draft/active/deferred之间的合法迁移。禁止用write/edit直接改requirements.yaml。'},
  entityPatch:{name:'dsh_dev_entity_patch',description:'输入projectId、entity（requirement/feedback/proposal/defect）、entityId、changes（要改的字段对象，用JSON对象文本，例如{"title":"新标题","priority":"P1"}；键名与该实体字段一致）及可选expectedRevision/idempotencyKey/force，按实体改台账字段。expectedRevision可省略，但省略时业务层返回REVISION_REQUIRED；CONFLICT表示别人先改了，先调用dsh_dev_write_preview拿最新revision与差异再重试；FROZEN表示active需求正文不可改；相同idempotencyKey重试不会重复写。禁止用write/edit直接改台账文件。'},
  writePreview:{name:'dsh_dev_write_preview',description:'输入projectId、entity、entityId、changes（JSON对象文本，同entity_patch）及可选expectedRevision，只读预演一次台账写入：返回wouldConflict、currentRevision、before/after和字段级diff，不落盘。CONFLICT后先用它确认最新内容，再把currentRevision当作expectedRevision重试写工具；正式写入前也可用它检查会改哪些字段。'},
  validateEntity:{name:'dsh_dev_validate_entity',description:'输入projectId、entity及可选entityId与changes（JSON对象文本），只校验不落盘：返回ok与errors（每项含field/code/message）。新建实体或改字段前预检用；不通过时错误码VALIDATION，按errors里的字段路径修正后重试。'},
  artifact:{name:'dsh_dev_get_artifact',description:'输入projectId、runId及相对name读取单次运行证据，例如result.json、env-check.json或report.html。返回内容与类型；结合task/history核对归档完整性和失败原因。'},
}
/** 不暴露给 Agent 的端点：创建、登记、迁移与工作区清单写入必须走页面确认流程，令牌写入不得绕过确认；probeExecutable 只服务于页头「项目配置」保存前的解释器校验。每个远程端点要么有描述符，要么在此显式排除；漏掉任一项会让 registerTools 整体失败。 */
const AGENT_EXCLUDED=new Set(['setRepositoryCredential','createProject','registerProject','migrateProjects','updateWorkspaceConfig','executeProjectInit','getProjectInitStatus','cancelProjectInit','probeExecutable','reviewSnapshot','reviewStatus','confirmProductDocument','bindFeedbackWorkflow','approveFeedbackWorkflow','setFeedbackWorkflowOptions'])
export function toolDescriptor(key:string):ToolDescriptor {
  const descriptor=Object.hasOwn(descriptors,key)?descriptors[key]:undefined
  if(AGENT_EXCLUDED.has(key))throw new Error(`Test workbench endpoint is not exposed as an Agent Tool: ${key}`)
  if(!descriptor)throw new Error(`Test workbench tool mapping is missing for endpoint: ${key}`)
  return descriptor
}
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
const renderers:Record<string,(value:JsonObject)=>string>={
  requirementCreate:writeText,requirementUpdate:writeText,entityPatch:writeText,validateEntity:validationText,writePreview:previewText,
  createFeedback:ledgerWriteText,updateFeedback:ledgerWriteText,createDefect:ledgerWriteText,updateDefect:ledgerWriteText,
  createProposal:ledgerWriteText,updateProposal:ledgerWriteText,reviseProposal:ledgerWriteText,
}
/** 工具结果文本：写工具给结构化摘要，其余端点仍回完整 JSON。 */
export function renderToolResult(key:string,value:unknown):string {
  const render=Object.hasOwn(renderers,key)?renderers[key]:undefined
  return render?render(objectOf(value)):JSON.stringify(value,null,2)
}
/** Generated codecs are also the native Tools' argument and output contracts. */
export async function registerTools(ctx:Context,service:TestWorkbench,packageRoot:string):Promise<()=>void> {
  const generated=await import(pathToFileURL(join(packageRoot,'lib/typert.remote-client.js')).href) as {default:TypertRemoteInfo}
  const disposers:Array<()=>void>=[]
  const methods=Object.entries(generated.default.methods)
  for(const [endpoint] of methods) {
    const key=endpoint.split('/')[1]!
    if(AGENT_EXCLUDED.has(key))continue
    toolDescriptor(key)
    if(typeof service[key as keyof TestWorkbench]!=='function')throw new Error(`Test workbench service method is missing for endpoint: ${endpoint}`)
  }
  try { for(const [endpoint,method] of methods) {
    const key=endpoint.split('/')[1]!
    if(AGENT_EXCLUDED.has(key))continue
    const descriptor=toolDescriptor(key)
    const input=method.input({strict:true})
    disposers.push(ctx.tools.register({...descriptor,parameters:input.jsonSchema as Record<string,unknown>,output:{schema:method.result.jsonSchema as JsonSchemaNode,render:(_args,value)=>[{type:'text',text:renderToolResult(key,value)}]},async execute(args,exec){
      const parsed=input.create().parse(args) as Record<string,unknown>
      const values=method.parameters.map(p=>parsed[p.wire])
      if(method.cancellation)values.push(exec.signal)
      // 调用方会话只用于记录归属，服务方法签名不因此变化。
      return withCallerSession(exec.agent?.id,()=>(service[key as keyof TestWorkbench] as (...args:unknown[])=>unknown).apply(service,values))
    }}))
  }}catch(error){for(const dispose of disposers.reverse())dispose();throw error}
  return ()=>{for(const dispose of disposers.reverse())dispose()}
}

