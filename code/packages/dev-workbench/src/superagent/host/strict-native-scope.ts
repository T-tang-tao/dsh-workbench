import { lstatSync, realpathSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import type { SessionIdentity, Denial } from './policy.ts'
import type { Store } from './store.ts'
import type { TicketRecord } from './schema.ts'
import type { PlanStep } from '../shared/api.ts'
import { isTestDevelopmentStep } from './test-development.ts'
import { projectArguments } from '../../shared/workbench-tool-project-scope.ts'

/** Bounded native tool mode is deliberately not an OS sandbox. Unrestricted subprocess reads cannot be fenced by argv regexes. */
const skills = new Set(['assertion-check','env-check','error-retry','log-analysis','product-doc-writing','report-template','requirement-writing','role-definition','test-design','test-workflow','traceability'])
const metadataTools = new Set([
  'dsh_dev_get_project','dsh_dev_get_assets','dsh_dev_get_feedback','dsh_dev_list_documents','dsh_dev_read_document','dsh_dev_get_proposals',
  'dsh_dev_list_requirement_versions','dsh_dev_requirement_version_get','dsh_dev_compare_requirement_versions',
  'dsh_dev_list_environments','dsh_dev_get_overview','dsh_dev_list_runs','dsh_dev_list_tasks','dsh_dev_audit_project',
  'dsh_dev_get_product_docs_baseline','dsh_dev_module_create','dsh_dev_create_product_doc_draft','dsh_dev_create_requirement_index_draft','dsh_dev_functional_case_draft','dsh_dev_create_requirement_draft','dsh_dev_create_proposal','dsh_dev_revise_proposal',
])
const ticketTools = new Set(['dsh_superagent_report','dsh_superagent_review','dsh_superagent_audit_read','dsh_superagent_test_asset','dsh_superagent_read','dsh_superagent_submit','dsh_superagent_decide','dsh_superagent_ticket','dsh_superagent_draft'])
const fileTools = new Set(['read','write','edit'])
const object = (value:unknown): Record<string,unknown> => value && typeof value==='object' && !Array.isArray(value) ? value as Record<string,unknown> : {}
const inside = (root:string, path:string): boolean => { const rel=relative(root,path);return !!rel && !isAbsolute(rel) && rel!=='..' && !rel.startsWith('..\\') && !rel.startsWith('../') }

/** Restrict explicit native file arguments to existing regular files or one new file in a real lease directory. */
function scopedFile(root:string, path:unknown, create:boolean): boolean {
  if(typeof path!=='string'||!isAbsolute(path)||path.includes('\0')||path.split(/[\\/]/).includes('..')||/^\\\\[?.]\\/.test(path))return false
  try {
    const physical=realpathSync.native(root)
    if(relative(physical,resolve(root))!==''||!lstatSync(physical).isDirectory())return false
    const candidate=resolve(path)
    if(!inside(physical,candidate))return false
    const parts=relative(physical,candidate).split(/[\\/]/)
    let cursor=physical
    for(let i=0;i<parts.length;i++){
      const part=parts[i],last=i===parts.length-1
      // Reject Git control metadata, credential-shaped files, alternate streams and device aliases.
      if(!part||part==='.'||part==='..'||/:/.test(part)||/^(?:\.git|\.dsh|\.credentials\.ya?ml|\.env(?:\..*)?|keys\.ya?ml|\.npmrc)$/i.test(part)||/[. ]$/.test(part)||/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))return false
      cursor=join(cursor,part)
      let stat
      try{stat=lstatSync(cursor)}catch(error){return last&&create&&(error as NodeJS.ErrnoException).code==='ENOENT'}
      if(stat.isSymbolicLink()||relative(realpathSync.native(cursor),cursor)!=='')return false
      if(last)return stat.isFile()&&stat.nlink===1
      if(!stat.isDirectory())return false
    }
  }catch{/* Fail closed without disclosing attempted paths. */}
  return false
}

export function strictNativeDenial(store:Store,identity:SessionIdentity,tool:string,input:unknown):Denial|undefined{
  const deny=(reason:string):Denial=>({reason,hard:true,operation:tool})
  const args=object(input),request=object(args.request)
  const ticket=identity.role==='worker'?store.ticket(identity.ticketId):undefined
  const projects=identity.role==='worker'?ticket?[ticket.projectId]:[]:identity.projectIds??[]
  const { ids: explicitProjects, invalid: invalidProjects } = projectArguments(input)
  const explicitTickets=[args.ticketId,request.ticketId].filter(v=>v!==undefined)
  if(identity.role==='worker'){
    const assignment=store.assignment(identity.assignmentId)
    if(!ticket||['PAUSED','BLOCKED','CANCELLED','COMPLETED','FAILED'].includes(ticket.status)||ticket.activeAssignmentId!==identity.assignmentId||!assignment||assignment.currentSessionId!==identity.sessionId||!['RUNNING','DISPATCHING'].includes(assignment.status))return deny('严格工具范围：当前 Worker 分派未确认或已停止')
    if(explicitTickets.some(value=>value!==identity.ticketId))return deny('严格工具范围：任务不匹配')
  }
  if(args.workspaceRoot!==undefined||request.workspaceRoot!==undefined)return deny('严格工具范围：不允许覆盖已绑定工作区')
  if(identity.role==='orchestrator'&&explicitTickets.some(value=>typeof value!=='string'||!projects.includes(store.ticket(value)?.projectId??'')))return deny('严格工具范围：任务不属于已绑定项目')
  if(invalidProjects||explicitProjects.some(value=>typeof value!=='string'||!projects.includes(value)))return deny('严格工具范围：项目不匹配')
  if(tool==='skill')return typeof args.name==='string'&&skills.has(args.name)?undefined:deny('严格工具范围：未登记的工作台 Skill')
  if(tool==='dsh_superagent_agents')return undefined
  if(metadataTools.has(tool))return explicitProjects.length?undefined:deny('严格工具范围：必须明确当前项目')
  if(ticketTools.has(tool))return explicitTickets.length||explicitProjects.length?undefined:deny('严格工具范围：必须明确当前任务或项目')
  if(fileTools.has(tool)){
    if(identity.role!=='worker'||!ticket)return deny('严格工具范围：主控只能使用项目级工作台工具')
    const session=store.session(identity.sessionId), lease=session?.isolationId?store.isolation(session.isolationId):undefined
    if(!session||session.assignmentId!==identity.assignmentId||session.ticketId!==identity.ticketId||!lease||lease.status!=='leased'||lease.assignmentId!==identity.assignmentId||lease.sessionId!==identity.sessionId||lease.ticketId!==identity.ticketId||!session.executionRoot||relative(lease.executionRoot,session.executionRoot)!=='')return deny('严格工具范围：执行租约不可用')
    if(tool!=='read'&&(ticket.stage!=='development'&&ticket.stage!=='design'||lease.intent!=='write'))return deny('严格工具范围：当前阶段不允许原生文件写入')
    return scopedFile(lease.executionRoot,args.file_path,tool==='write')?undefined:deny('严格工具范围：文件必须位于当前执行租约内且为普通文件')
  }
  return deny('严格工具范围：通用命令、递归扫描或未登记工具需要独立的读隔离执行环境')
}

/** Capability preflight only: never grant execution, or treat a configuration flag as proof of OS isolation. */
export function strictDevelopmentBlocker(strict: boolean, ticket: TicketRecord, step?: PlanStep): string | undefined {
  if (!strict || ticket.stage !== 'development' || step?.role === 'review' || isTestDevelopmentStep(ticket, step)) return undefined
  return '严格工具范围：普通开发需要 Git、自测与可审计交付证据，当前缺少经验证的独立受限执行器；保留现场，不派发 Worker。'
}
