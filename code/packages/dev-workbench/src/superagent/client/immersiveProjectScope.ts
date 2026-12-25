import type { TicketView } from '../shared/api.js'
import type { WorkStatus } from '../../work/model.js'

type LinkedWork = {
  projectLinks: readonly { projectId: string; isPrimary: boolean }[]
  mainControl?: { projectId?: string }
}
export function scopedProjectId(projects: readonly { id: string }[], requested?: string, selected?: string): string {
  return [requested, selected].find(id => id && projects.some(project => project.id === id)) ?? projects[0]?.id ?? ''
}

export function workBelongsToProject(work: LinkedWork, projectId: string): boolean {
  if (!projectId || !work.projectLinks.some(link => link.projectId === projectId)) return false
  const owning = work.mainControl?.projectId ?? work.projectLinks.find(link => link.isPrimary)?.projectId
    ?? (work.projectLinks.length === 1 ? work.projectLinks[0].projectId : undefined)
  return owning === projectId
}
export type ProgressWorkState = 'active' | 'draft' | 'history' | 'unknown'
export function progressWorkState(workId: string, tickets: readonly Pick<TicketView, 'status' | 'links'>[] | null, status: WorkStatus = 'draft'): ProgressWorkState {
  if (status === 'completed' || status === 'canceled' || status === 'failed') return 'history'
  if (!tickets) return 'unknown'
  const linked = tickets.filter(ticket => ticket.links.some(link => link.kind === 'work' && link.id === workId))
  if (!linked.length) return status !== 'draft' ? 'active' : 'draft'
  return linked.every(ticket => ['COMPLETED', 'FAILED', 'CANCELLED', 'PAUSED'].includes(ticket.status)) ? 'history' : 'active'
}
