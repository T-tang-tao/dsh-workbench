import type { CollectedItem, LogView, RunRequest } from '../shared/api.js'

export interface Filters { projectId: string; env: string; suite: string; level: string; keyword: string; report: RunRequest['report']; output: string }
export const initialFilters: Filters = { projectId: '', env: '', suite: 'all', level: 'all', keyword: '', report: 'json', output: '' }
/** Parameter choices accepted by the platform-independent Python CLI. */
export const executionSuites = ['all', 'api', 'workflow', 'ui', 'perf'] as const
export const executionLevels = ['P0', 'P1', 'P2'] as const

/** An explicit nodeid preserves one parameterized instance instead of broadening to its case ID. */
export function runRequest(filters: Filters, selection: RunRequest['selection'], selected: readonly string[], items: readonly CollectedItem[], rerunFailed?: string): RunRequest {
  if (!filters.projectId || !filters.env) throw new Error('请先选择项目和环境。')
  const nodeids = selection === 'selected' ? [...new Set(selected)] : []
  if (selection === 'selected' && (!nodeids.length || nodeids.some(id => !items.some(item => item.nodeid === id)))) throw new Error('请先收集当前范围并选择有效用例。')
  if (selection === 'rerun-failed' && !rerunFailed) throw new Error('请选择有失败证据的历史运行。')
  return { projectId: filters.projectId, env: filters.env, suite: filters.suite, level: filters.level, selection, nodeids, caseIds: [],
    keyword: filters.keyword.trim() || undefined, report: filters.report, output: filters.output.trim() || undefined, rerunFailed }
}

/** Fences reads against project/filter changes and unmounts. */
export class ResponseScope {
  private generation = 0
  invalidate(): number { return ++this.generation }
  capture(): number { return this.generation }
  current(token: number): boolean { return token === this.generation }
}

export interface LogState { taskId: string; cursor: number; text: string; done: boolean }
export function emptyLogs(taskId = ''): LogState { return { taskId, cursor: 0, text: '', done: false } }
/** A response is accepted only for the task and cursor it actually read. */
export function appendLogs(state: LogState, taskId: string, requestedCursor: number, next: LogView): LogState {
  if (state.taskId !== taskId || state.cursor !== requestedCursor || next.nextCursor < requestedCursor) return state
  return { taskId, cursor: next.nextCursor, text: state.text + next.text, done: next.done }
}
export function terminal(status: string): boolean { return !['queued', 'starting', 'running', 'stopping', 'cancelling', 'cleanup-failed'].includes(status) }

/** Cleanup failures keep the Host execution slot until a stop retry confirms cleanup. */
export function executionActivity(task?: { status: string }, elsewhere?: { status: string }): { localActive: boolean; hostActive: boolean } {
  const localActive = task !== undefined && !terminal(task.status)
  return { localActive, hostActive: localActive || (elsewhere !== undefined && !terminal(elsewhere.status)) }
}
