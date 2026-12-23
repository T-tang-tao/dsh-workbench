import type { OverviewHealthFilter } from './Overview.js'
import type { ActivityFilter, HistoryFilter, OverviewSort } from './agentCenterView.js'
import type { CanvasLayout, CanvasSort } from './CanvasToolbar.js'

/**
 * Agent Center 的纯视图偏好（localStorage）：排序、筛选、布局、收藏。
 * 不保存 Ticket 选中、抽屉开合或任何业务状态；读取失败/隐私模式一律静默回退默认值。
 */
export interface CanvasViewPrefs {
  mode?: 'activity' | 'history'
  sort?: CanvasSort
  layout?: CanvasLayout
  activityFilter?: ActivityFilter
  historyFilter?: HistoryFilter
}

export interface AgentCenterPrefs {
  overviewSort?: OverviewSort
  overviewHealth?: OverviewHealthFilter
  overviewOnlyMine?: boolean
  favorites?: string[]
  canvas?: Record<string, CanvasViewPrefs>
}

const KEY = 'dsh.agent-center.prefs.v1'

function storage(): Storage | undefined {
  try { return globalThis.localStorage } catch { return undefined }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function readPrefs(): AgentCenterPrefs {
  try {
    const raw = storage()?.getItem(KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed)) return {}
    return {
      ...(typeof parsed.overviewSort === 'string' ? { overviewSort: parsed.overviewSort as OverviewSort } : {}),
      ...(typeof parsed.overviewHealth === 'string' ? { overviewHealth: parsed.overviewHealth as OverviewHealthFilter } : {}),
      ...(typeof parsed.overviewOnlyMine === 'boolean' ? { overviewOnlyMine: parsed.overviewOnlyMine } : {}),
      ...(Array.isArray(parsed.favorites) ? { favorites: parsed.favorites.filter((item): item is string => typeof item === 'string') } : {}),
      ...(isRecord(parsed.canvas) ? { canvas: parsed.canvas as Record<string, CanvasViewPrefs> } : {}),
    }
  } catch { return {} }
}

export function writePrefs(patch: (current: AgentCenterPrefs) => AgentCenterPrefs): void {
  try { storage()?.setItem(KEY, JSON.stringify(patch(readPrefs()))) } catch { /* 隐私模式/配额失败不阻断页面 */ }
}

function canvasScope(projectId: string, workspaceRoot?: string): string {
  return workspaceRoot ? JSON.stringify([workspaceRoot, projectId]) : projectId
}

export function readCanvasPrefs(projectId: string, workspaceRoot?: string): CanvasViewPrefs {
  if (!projectId) return {}
  const prefs = readPrefs().canvas?.[canvasScope(projectId, workspaceRoot)]
  return isRecord(prefs) ? prefs as CanvasViewPrefs : {}
}

export function writeCanvasPrefs(projectId: string, patch: Partial<CanvasViewPrefs>, workspaceRoot?: string): void {
  if (!projectId) return
  const key = canvasScope(projectId, workspaceRoot)
  writePrefs(current => ({
    ...current,
    canvas: { ...(current.canvas ?? {}), [key]: { ...(current.canvas?.[key] ?? {}), ...patch } },
  }))
}
