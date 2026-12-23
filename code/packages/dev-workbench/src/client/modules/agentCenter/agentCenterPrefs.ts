import type { BoardView } from '../../../superagent/shared/api.js'
import type { DrawerTab } from './TicketDetailDrawer.js'
import type { OverviewHealthFilter } from './Overview.js'
import type { ActivityFilter, HistoryFilter, OverviewSort } from './agentCenterView.js'
import type { CanvasLayout, CanvasSort } from './CanvasToolbar.js'

/**
 * Agent Center 的纯视图偏好（localStorage）：排序、筛选、布局、收藏。
 * 不保存 Ticket 选中、抽屉开合或任何业务状态；读取失败/隐私模式一律静默回退默认值。
 */
export interface CanvasViewPrefs {
  mode?: 'activity' | 'history'
  /** UI locator only, never cached business data or a session-open instruction. */
  selection?: { ticketId: string; tab: DrawerTab; nodeId?: string } | null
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

/** Resolve a saved view only against the freshly loaded, same-project board. */
export function resolveCanvasResume(projectId: string, workspaceRoot: string, board?: BoardView) {
  if (!workspaceRoot || !projectId || board?.project.id !== projectId) return undefined
  const prefs = readCanvasPrefs(projectId, workspaceRoot)
  const saved = prefs.selection
  if (!saved || typeof saved.ticketId !== 'string' || !saved.ticketId || saved.ticketId.length > 256) return undefined
  const ticket = board.tickets.map(row => row.ticket).find(row => row.ticketId === saved.ticketId && row.projectId === projectId)
    ?? board.tasks?.map(row => row.ticket).find(row => row.ticketId === saved.ticketId && row.projectId === projectId)
  if (!ticket) return undefined
  const tab: DrawerTab = ['overview','workflow','participants','artifacts','events'].includes(saved.tab) ? saved.tab : 'overview'
  const nodeId = typeof saved.nodeId === 'string' && saved.nodeId.length <= 256 ? saved.nodeId : undefined
  return { ticketId: ticket.ticketId, tab, ...(nodeId ? { nodeId } : {}), readOnly: ['COMPLETED','CANCELLED'].includes(ticket.status) || (ticket.status === 'FAILED' && prefs.mode === 'history') }
}
