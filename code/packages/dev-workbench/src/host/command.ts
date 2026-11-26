import { join, resolve } from 'node:path'
import type { CommandView, CollectRequest, RunRequest } from '../shared/api.ts'
export interface RuntimeConfig { workspaceRoot: string; pythonExecutable: string; runtimeRoot: string }
function value(text: string, label: string): string {
  if(typeof text !== 'string' || !text.trim() || text.includes('\0')) throw new Error(`${label} is required`)
  return text
}
function quote(text: string): string { return /^[\w./:\\=-]+$/.test(text) ? text : `'${text.replaceAll("'", "''")}'` }
export function command(config: RuntimeConfig, action: string, args: string[] = []): CommandView {
  value(config.workspaceRoot,'workspaceRoot'); value(config.pythonExecutable,'pythonExecutable')
  const argv = [join(config.runtimeRoot,'cli.py'),action,'--workspace',resolve(config.workspaceRoot),...args,'--json']
  return { executable:config.pythonExecutable, argv, cwd:resolve(config.workspaceRoot), display:'& '+[config.pythonExecutable,...argv].map(quote).join(' ') }
}
export function collectArgs(request: CollectRequest): string[] {
  return ['--project',value(request.projectId,'projectId'),'--env',value(request.env,'env'),'--suite',value(request.suite,'suite'),'--level',value(request.level,'level'),...(request.keyword ? ['--keyword',request.keyword] : [])]
}
export function runCommand(config: RuntimeConfig, request: RunRequest, runId: string): CommandView {
  if(!['all','selected','rerun-failed'].includes(request.selection)) throw new Error('Invalid selection')
  if(!['json','html','allure'].includes(request.report)) throw new Error('Invalid report')
  const args=collectArgs(request)
  if(request.selection==='selected') {
    if(!Array.isArray(request.caseIds) || !Array.isArray(request.nodeids) || request.caseIds.length+request.nodeids.length===0) throw new Error('Selected selection requires a case ID or nodeid')
    for(const caseId of request.caseIds) args.push('--case',value(caseId,'caseId'))
    for(const nodeid of request.nodeids) args.push('--nodeid',value(nodeid,'nodeid'))
  }
  if(request.selection==='rerun-failed') args.push('--rerun-failed',value(request.rerunFailed ?? '','rerunFailed'))
  args.push('--report',request.report,'--run-id',value(runId,'runId'))
  if(request.planId) args.push('--plan-id',value(request.planId,'planId'))
  if(request.output) args.push('--output',request.output)
  if(request.environmentOverride){
    const reason=value(request.environmentOverride.reason,'environmentOverride.reason').trim()
    if(reason.length<5) throw new Error('environmentOverride.reason must be at least 5 characters')
    if(!request.environmentOverride.envRevision) throw new Error('environmentOverride.envRevision is required')
    const payload=JSON.stringify({...request.environmentOverride,reason})
    if(payload.length>8192) throw new Error('environmentOverride is too large')
    args.push('--environment-override',payload)
  }
  return command(config,'run',args)
}
