import type { DefectRow, FunctionalCase, RequirementRow } from '../shared/api.js'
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
  return items.filter(item => {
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
export interface ResultCase { caseId: string; nodeid: string; name: string; status: string; error: string; duration: number; executed: boolean; steps: unknown[] }
export interface ResultEvidence { summary: Record<string, unknown>; cases: ResultCase[]; error?: string }
function record(value: unknown): Record<string, unknown> { return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {} }
function text(value: unknown): string { return typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value) }
export function resultEvidence(content: string): ResultEvidence {
  try {
    const parsed = record(JSON.parse(content)); if (!Array.isArray(parsed.cases)) return { summary: record(parsed.summary), cases: [], error: '结果缺少 cases 数组，请核对原始证据及归档完整性。' }
    return { summary: record(parsed.summary), cases: parsed.cases.map(value => { const item = record(value); return { caseId: text(item.case_id), nodeid: text(item.nodeid), name: text(item.name), status: text(item.status), error: text(item.error), duration: Number(item.duration) || 0, executed: item.executed !== false, steps: Array.isArray(item.steps) ? item.steps : [] } }) }
  } catch { return { summary: {}, cases: [], error: 'JSON 无法解析；原始内容保留如下，不能据此判断测试通过。' } }
}
