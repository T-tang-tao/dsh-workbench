import type { WorkStatus, WorkPriority } from '../shared/api.js'

// UI-only route target, never forwarded to getWork. An explicit list action differs from passive restore.
export const WORK_LIST_TARGET = '@work-list'
export function resolveWorkCenterOpenTarget(initial: string | undefined, remembered: string): string {
  return initial === WORK_LIST_TARGET ? '' : initial || remembered
}

export interface WorkCenterViewPrefs {
  selectedId: string
  query: string
  statusFilter: WorkStatus | ''
  priorityFilter: WorkPriority | ''
  showArchived: boolean
}
const defaults: WorkCenterViewPrefs = { selectedId:'',query:'',statusFilter:'',priorityFilter:'',showArchived:false }
const statuses = ['draft','ready','in_progress','waiting_human','blocked','completed','canceled','failed']
const priorities = ['low','normal','high','urgent']
const key = (workspaceRoot: string) => 'dsh.work-center.view.v1:' + encodeURIComponent(workspaceRoot)

/** Persist UI locators and filters, never Work content or session credentials. */
export function readWorkCenterPrefs(workspaceRoot: string): WorkCenterViewPrefs {
  if (!workspaceRoot) return { ...defaults }
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(key(workspaceRoot)) || '{}') as Partial<WorkCenterViewPrefs> | null
    if (!raw || typeof raw !== 'object') return { ...defaults }
    return { selectedId: typeof raw.selectedId === 'string' && raw.selectedId.length <= 256 ? raw.selectedId : '',
      query: typeof raw.query === 'string' ? raw.query.slice(0,200) : '',
      statusFilter: raw.statusFilter && statuses.includes(raw.statusFilter) ? raw.statusFilter : '',
      priorityFilter: raw.priorityFilter && priorities.includes(raw.priorityFilter) ? raw.priorityFilter : '',
      showArchived: raw.showArchived === true }
  } catch { return { ...defaults } }
}
export function writeWorkCenterPrefs(workspaceRoot: string, prefs: WorkCenterViewPrefs): void {
  if (!workspaceRoot) return
  try { globalThis.localStorage?.setItem(key(workspaceRoot), JSON.stringify({ ...prefs, query:prefs.query.slice(0,200) })) } catch { /* preference storage is optional */ }
}
