import type { TicketRecord } from './schema.ts'

/** Only an explicit, acyclic dependency chain with one terminal verification can
 * separate test preparation from formal execution. Unstructured legacy plans
 * retain the stricter stage gate for every report. */
export function testingStepPurpose(ticket: Pick<TicketRecord, 'stage' | 'plan'>, stepId?: string): 'prepare' | 'verify' | undefined {
  if (ticket.stage !== 'testing' || !stepId) return undefined
  const steps = ticket.plan.filter(step => step.stage === 'testing' && step.role !== 'review' && step.status !== 'SKIPPED')
  const byId = new Map(steps.map(step => [step.id, step]))
  if (steps.length < 2 || byId.size !== steps.length || !byId.has(stepId)) return undefined
  const predecessors = new Set(steps.flatMap(step => step.dependsOn ?? []).filter(id => byId.has(id)))
  const ends = steps.filter(step => !predecessors.has(step.id))
  if (ends.length !== 1) return undefined
  const visited = new Set<string>()
  const active = new Set<string>()
  const visit = (id: string): boolean => {
    if (active.has(id)) return false
    if (visited.has(id) || !byId.has(id)) return true
    active.add(id)
    if (!(byId.get(id)?.dependsOn ?? []).every(visit)) return false
    active.delete(id)
    visited.add(id)
    return true
  }
  if (!visit(ends[0].id) || visited.size !== steps.length) return undefined
  return stepId === ends[0].id ? 'verify' : 'prepare'
}
