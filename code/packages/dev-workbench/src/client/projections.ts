import type { DefectRow, FeedbackRow, FunctionalCase, RequirementRow } from '../shared/api.js'
import type { ViewFilter } from './store.js'

export function matchesQuery(values: readonly unknown[], query: string): boolean { return !query.trim() || values.join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()) }
/** 树状模块筛选：命中精确模块或任意子模块（模块路径以 / 分层）。 */
export function matchesModule(module: string, filter: string): boolean {
  return module === filter || module.startsWith(filter + '/')
}
export function requirementCoverage(requirement: RequirementRow): { linked: boolean; criteria: number; coveredCriteria: number; complete: boolean } {
  const criteria = requirement.acceptanceCriteria.length
  const coveredCriteria = requirement.acceptanceCriteria.filter(item => item.caseIds.length > 0).length
  return { linked: requirement.caseIds.length > 0, criteria, coveredCriteria, complete: requirement.caseIds.length > 0 && (!criteria || coveredCriteria === criteria) }
}
/** 生命周期分桶：只有草稿与基线是本工作台动作产生的两个状态，其余归到「其他状态」。 */
export function lifecycleOf(status: string): string { const value = (status || 'draft').toLowerCase(); return value === 'active' || value === 'draft' ? value : 'other' }
export function filterRequirements(items: readonly RequirementRow[], filter: ViewFilter): RequirementRow[] {
  const exact = filter.query.trim() && items.some(item => item.id === filter.query.trim())
  return items.filter(item => {
    if (exact && item.id !== filter.query.trim()) return false
    if (!matchesQuery([item.id, item.title, item.description, item.caseIds.join(' ')], filter.query)) return false
    if (filter.module && !matchesModule(item.module, filter.module)) return false
    if (filter.priority && filter.priority !== item.risk) return false
    if (filter.lifecycle && lifecycleOf(item.status) !== filter.lifecycle) return false
    if (!filter.status) return true
    const complete = requirementCoverage(item).complete
    return filter.status === 'gap' ? !complete : complete
  })
}
/** 功能用例筛选：评审状态（待评审/已评审）与 CSV 实际状态（执行状态）分属两个维度，不共用一个下拉（系统测试 TP-09）。 */
export function filterFunctionalCases(items: readonly FunctionalCase[], filter: ViewFilter, executionStatus: string): FunctionalCase[] {
  return items.filter(item => matchesQuery([item.caseId, item.title, item.steps, item.expected], filter.query)
    && (!filter.module || matchesModule(item.module, filter.module))
    && (!filter.priority || item.priority === filter.priority)
    && (!filter.status || (filter.status === 'pending-review' ? item.reviewed !== true : filter.status === 'reviewed' ? item.reviewed === true : item.status === filter.status))
    && (!executionStatus || item.status === executionStatus))
}
export function filterDefects(items: readonly DefectRow[], filter: ViewFilter): DefectRow[] { return items.filter(item => matchesQuery([item.id, item.title, item.actual, ...item.caseIds], filter.query) && (!filter.module || matchesModule(item.module, filter.module)) && (!filter.status || filter.status === item.status) && (!filter.priority || filter.priority === item.severity)) }
/** executed=false 表示该实例在 setup/门禁阶段就报错，实际没有执行，耗时无从计算（系统测试 TP-11）。 */
export interface ResultCase { caseId: string; nodeid: string; name: string; status: string; error: string; duration: number; executed: boolean; steps: unknown[]; requirementIds: string[]; acceptanceCriteria: string[]; priority: string; outOfScope: boolean }
/** 范围外（未评审/已停用）的跳过不算无效通过，但必须在页面上单列披露：`outOfScopeSkipped` 优先取摘要声明值，
 *  历史归档没有该字段时按用例记录里的 out_of_scope 反推；`basis` 是分母口径原文，与数字一起显示。 */
export interface ResultEvidence { summary: Record<string, unknown>; cases: ResultCase[]; basis: string; outOfScopeSkipped: number; error?: string }
function record(value: unknown): Record<string, unknown> { return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {} }
function text(value: unknown): string { return typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value) }
function strings(value: unknown): string[] { return Array.isArray(value) ? value.filter(item => typeof item === 'string').map(item => item.trim()).filter(Boolean) : [] }
export function resultEvidence(content: string): ResultEvidence {
  try {
    const parsed = record(JSON.parse(content)); const summary = record(parsed.summary)
    if (!Array.isArray(parsed.cases)) return { summary, cases: [], basis: '', outOfScopeSkipped: 0, error: '结果缺少 cases 数组，请核对原始证据及归档完整性。' }
    const cases = parsed.cases.map(value => { const item = record(value); return { caseId: text(item.case_id), nodeid: text(item.nodeid), name: text(item.name), status: text(item.status), error: text(item.error), duration: Number(item.duration) || 0, executed: item.executed !== false, steps: Array.isArray(item.steps) ? item.steps : [], requirementIds: strings(item.requirement_ids), acceptanceCriteria: strings(item.acceptance_criteria), priority: text(item.priority) || 'P2', outOfScope: item.out_of_scope === true } })
    const declared = summary.out_of_scope_skipped
    return { summary, cases, basis: text(summary.pass_rate_basis).trim(), outOfScopeSkipped: typeof declared === 'number' ? declared : cases.filter(item => item.outOfScope).length }
  } catch { return { summary: {}, cases: [], basis: '', outOfScopeSkipped: 0, error: 'JSON 无法解析；原始内容保留如下，不能据此判断测试通过。' } }
}
/** 从运行日志里正则匹配 [CASE_RESULT] 行，实时统计进度。
 *  只计数完成的 case；最终 pass/fail 判定仍以 result.json 为准。 */
export interface CaseProgress { completed: number; total: number; success: number; fail: number; error: number; skipped: number; passFlaky: number }
const CASE_RESULT_RE = /\[CASE_RESULT\]\s+case_id=(\S+)\s+status=(\w+)/g
export function parseCaseProgressFromLogs(text: string, totalCases: number): CaseProgress {
  let success = 0, fail = 0, error = 0, skipped = 0, passFlaky = 0
  let match: RegExpExecArray | null
  const seen = new Set<string>()
  while ((match = CASE_RESULT_RE.exec(text)) !== null) {
    if (seen.has(match[1])) continue
    seen.add(match[1])
    const status = match[2]
    if (status === 'success') success++
    else if (status === 'fail') fail++
    else if (status === 'error') error++
    else if (status === 'skipped') skipped++
    else if (status === 'pass_flaky') passFlaky++
  }
  const completed = success + fail + error + skipped + passFlaky
  return { completed, total: totalCases, success, fail, error, skipped, passFlaky }
}

/** Exact provenance IDs are also searchable; navigation never falls behind partial-ID matches. */
export function filterFeedback(items: readonly FeedbackRow[], filter: ViewFilter): FeedbackRow[] {
  const query=filter.query.trim().toLowerCase()
  const isExact=(item:FeedbackRow)=>[item.id,item.externalKey,item.linkedRequirementId].some(value=>value?.toLowerCase()===query)
  const exact=!!query&&items.some(isExact)
  return items.filter(item=>(!filter.module||matchesModule(item.module,filter.module))
    &&(!filter.status||(item.status==='analyzing'?'open':item.status)===filter.status)
    &&(!filter.priority||item.severity===filter.priority)
    &&(!query||(exact?isExact(item):matchesQuery([item.id,item.title,item.description,item.externalKey,item.linkedRequirementId],query))))
}

export function linkedFeedback(items:readonly FeedbackRow[],requirementId:string):FeedbackRow[]{
  return items.filter(item=>!!requirementId&&item.linkedRequirementId===requirementId)
}

/** Only a canonical persisted GitHub key can yield an outside link. */
export function githubIssueUrl(externalKey:string|undefined):string|undefined{
  const matched=/^github:([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)#([1-9][0-9]*)$/.exec(externalKey||'')
  if(!matched||matched[0]!==externalKey||['.','..'].includes(matched[1])||['.','..'].includes(matched[2]))return undefined
  return `https://github.com/${matched[1]}/${matched[2]}/issues/${matched[3]}`
}
