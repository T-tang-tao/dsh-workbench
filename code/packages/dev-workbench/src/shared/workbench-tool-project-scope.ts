import { resolve } from 'node:path'

/** Compare nonempty Host-captured workspace/asset roots, including Windows case aliases. */
export function sameWorkbenchPath(left: string | undefined, right: string | undefined): boolean {
  if (!left?.trim() || !right?.trim()) return false
  const canonical = (value: string) => process.platform === 'win32' ? resolve(value).toLowerCase() : resolve(value)
  return canonical(left) === canonical(right)
}

/** Shared project argument checks for the policy guard and actual Workbench tool bridge. */
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
export function projectArguments(input: unknown): { ids: unknown[]; plural: boolean; invalid: boolean } {
  const args = object(input), request = object(args.request)
  const ids = [args.projectId, request.projectId].filter(value => value !== undefined)
  let plural = false, invalid = false
  for (const value of [args.projectIds, request.projectIds]) {
    if (value === undefined) continue
    plural = true
    if (!Array.isArray(value) || value.length === 0) invalid = true
    else ids.push(...value)
  }
  return { ids, plural, invalid }
}

/** Global aggregates cannot be scoped by trusting arbitrary caller parameters. Workspace and task
 * reads are supported only through the bridge's filtered projection / authoritative task lookup. */
const unscopable = new Set(['dsh_dev_get_cockpit', 'dsh_dev_preview_project', 'dsh_dev_inspect_project_init', 'dsh_dev_prepare_project_init'])
const scopedProjection = new Set(['dsh_dev_get_workspace', 'dsh_dev_list_tasks', 'dsh_dev_get_task', 'dsh_dev_get_logs'])
export function workbenchProjectDenial(projectIds: readonly string[], tool: string, input: unknown): string | undefined {
  if (!tool.startsWith('dsh_dev_')) return undefined
  if (tool === 'dsh_dev_start_run' || tool === 'dsh_dev_stop_run') return '正式测试只能由工程师在工作台手动启动'
  const { ids, plural, invalid } = projectArguments(input)
  if (invalid || ids.some(id => typeof id !== 'string' || !id || !projectIds.includes(id))) return '工作台工具项目不在当前会话授权范围内'
  if (tool === 'dsh_dev_get_overview' && (!plural || ids.length === 0)) return '多项目汇总必须明确非空的已授权项目集合'
  if (unscopable.has(tool)) return '当前会话不能读取未限定项目的全局视图或外部项目预览，请使用明确项目的工具'
  if (scopedProjection.has(tool) && projectIds.length === 0) return '当前会话没有已绑定的项目，不能读取工作区或任务数据'
  if ((tool === 'dsh_dev_get_task' || tool === 'dsh_dev_get_logs') && (typeof object(input).taskId !== 'string' || !(object(input).taskId as string).trim())) return '必须明确当前授权项目的任务标识'
  return undefined
}
