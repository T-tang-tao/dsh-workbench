import { readSourceRevision } from '../../shared/source-revision.ts'
import type { AssignmentRecord, EvalRecord, TicketRecord } from './schema.ts'

/** Only an explicit, acyclic dependency chain with one terminal verification can
 * separate test preparation from formal execution. Unstructured legacy plans
 * retain the stricter stage gate for every report. */
export function testingStepPurpose(ticket: Pick<TicketRecord, 'stage' | 'plan'> & Partial<Pick<TicketRecord,'kind'>>, stepId?: string): 'prepare' | 'verify' | undefined {
  if (ticket.stage !== 'testing' || !stepId) return undefined
  const steps = ticket.plan.filter(step => step.stage === 'testing' && step.role !== 'review')
  // A dedicated, single-step case-design task has no execution gate. Explicit
  // run evidence claims are still evaluated by the formal test verifier.
  if(ticket.kind==='test-design' && steps.length===1 && steps[0].id===stepId
    && steps[0].agentId==='agent-tester' && (steps[0].role??'execute')==='execute') return 'prepare'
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

/** Required terminal verification cannot disappear when skipped, nor inherit a preparation/review PASS. */
export function requiredFormalTestingStep(ticket: TicketRecord) {
  return ticket.plan.find(step => testingStepPurpose(ticket, step.id) === 'verify')
}

export function formalTestingEvaluation(ticket: TicketRecord, assignments: readonly AssignmentRecord[], evals: readonly EvalRecord[]): EvalRecord|undefined {
  const formal = requiredFormalTestingStep(ticket)
  if (!formal || formal.status !== 'PASSED') return undefined
  const assignment = assignments.filter(item => item.ticketId === ticket.ticketId && item.stage === 'testing'
    && item.stepId === formal.id && item.role !== 'review').at(-1)
  const evaluation = assignment && evals.filter(item => item.ticketId === ticket.ticketId && item.stage === 'testing'
    && item.assignmentId === assignment.assignmentId).at(-1)
  const quality = evaluation?.formalQuality
  if (assignment?.status !== 'ENDED' || assignment.endReason !== 'COMPLETED' || evaluation?.gate !== 'PASS'
    || quality?.source !== 'workbench-run' || quality.status !== 'passed' || !(readSourceRevision(quality.sourceRevision) || quality.sourceCommit) || !quality.records.length
    || !quality.records.every(item => item.status === 'passed' && item.acIds?.length && item.acIds.every(id => ticket.acceptance.some(ac => ac.acId === id)))) return undefined
  return evaluation
}

export function formalTestingEvidence(ticket: TicketRecord, assignments: readonly AssignmentRecord[], evals: readonly EvalRecord[]): EvalRecord['formalQuality'] {
  return formalTestingEvaluation(ticket,assignments,evals)?.formalQuality
}

/** A later delivery can cite only the exact recorded formal runs, not an arbitrary archive. */
export function formalTestingEvaluationForReport(ticket:TicketRecord,assignments:readonly AssignmentRecord[],evals:readonly EvalRecord[],locators:readonly string[]):EvalRecord|undefined{
  if(!locators.length)return undefined
  const evaluation=formalTestingEvaluation({...ticket,stage:'testing'},assignments,evals)
  return evaluation&&locators.every(locator=>evaluation.formalQuality?.records.some(row=>row.locator===locator&&row.status==='passed'))?evaluation:undefined
}

export function formalTestingBlocker(ticket: TicketRecord, assignments: readonly AssignmentRecord[], evals: readonly EvalRecord[]): string | undefined {
  const formal = requiredFormalTestingStep(ticket)
  if (!formal) return undefined
  if (formal.status !== 'PASSED') return '正式测试归档步骤尚未通过：' + formal.title
  return formalTestingEvidence(ticket, assignments, evals) ? undefined : '正式测试缺少本步骤的通过运行证据'
}
