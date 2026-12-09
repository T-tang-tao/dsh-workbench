import type { ReviewTargetKind, RunCenterAssessmentMetrics, StageName, WorkflowDurationSample, WorkflowVerdictSample } from '../shared/api.ts'
import type { AssignmentRecord, EvalRecord, ReviewRecord, SessionRecord, TicketRecord } from './schema.ts'

interface Verdict { at: number; passed: boolean; ambiguous: boolean; target?: ReviewTargetKind }
interface AssessmentHistory {
  evals: readonly EvalRecord[]
  reviews: readonly ReviewRecord[]
  assignments: readonly AssignmentRecord[]
  sessions: readonly SessionRecord[]
}

function parsed(at: string | undefined): number | undefined {
  if (!at) return undefined
  const value = Date.parse(at)
  return Number.isFinite(value) ? value : undefined
}

function elapsed(start: string | undefined, end: string | undefined): number | undefined {
  const from = parsed(start)
  const until = parsed(end)
  return from !== undefined && until !== undefined && until >= from ? until - from : undefined
}

function summarize(samples: number[]): WorkflowDurationSample {
  const sampleCount = samples.length
  if (sampleCount < 3) return { sampleCount }
  samples.sort((left, right) => left - right)
  const lower = samples[Math.floor((sampleCount - 1) / 2)]
  const upper = samples[Math.floor(sampleCount / 2)]
  return { sampleCount, medianMs: (lower + upper) / 2 }
}

function addFirst(map: Map<string, Verdict>, key: string, candidate: Omit<Verdict,'ambiguous'>): void {
  const previous = map.get(key)
  if (!previous || candidate.at < previous.at) map.set(key, { ...candidate, ambiguous: false })
  else if (candidate.at === previous.at && candidate.passed !== previous.passed) previous.ambiguous = true
}

function counts(rows: Verdict[]): WorkflowVerdictSample {
  const eligible = rows.filter(item => !item.ambiguous)
  return { observed: eligible.length, passed: eligible.filter(item => item.passed).length }
}

export function assessWorkflow(tickets: readonly TicketRecord[], source: AssessmentHistory): RunCenterAssessmentMetrics {
  const ticketIds = new Set(tickets.map(item => item.ticketId))
  const assignments = new Map(source.assignments.filter(item => ticketIds.has(item.ticketId)).map(item => [item.assignmentId, item]))
  const sessions = new Map(source.sessions.filter(item => ticketIds.has(item.ticketId)).map(item => [item.sessionId, item]))
  const evals = new Map<string, Verdict>()
  const reviews = new Map<string, Verdict>()
  const reviewed = new Set<string>()
  const rework = new Set<string>()

  for (const entry of source.evals) {
    const assignment = assignments.get(entry.assignmentId)
    const time = parsed(entry.createdAt)
    if (!assignment || assignment.ticketId !== entry.ticketId || (assignment.role ?? 'execute') === 'review'
      || !entry.stage || entry.stage !== assignment.stage || assignment.status !== 'ENDED' || time === undefined) continue
    addFirst(evals, JSON.stringify([entry.ticketId, entry.stage]), {
      at: time, passed: entry.gate === 'PASS',
    })
  }

  for (const entry of source.reviews) {
    const assignment = assignments.get(entry.assignmentId)
    const session = sessions.get(entry.sessionId)
    const time = parsed(entry.createdAt)
    if (!assignment || assignment.ticketId !== entry.ticketId || assignment.stage !== entry.stage
      || assignment.role !== 'review' || assignment.agentId !== entry.reviewerAgentId || !session
      || session.ticketId !== entry.ticketId || session.assignmentId !== assignment.assignmentId
      || session.agentId !== entry.reviewerAgentId || time === undefined) continue
    addFirst(reviews, JSON.stringify([entry.ticketId, entry.stage, entry.targetKind]), {
      at: time, passed: entry.result === 'PASS', target: entry.targetKind,
    })
    reviewed.add(entry.ticketId)
    if (entry.result === 'NEEDS_FIX') rework.add(entry.ticketId)
  }

  const begins = new Map<string, { first: number; unknown: boolean }>()
  for (const assignment of assignments.values()) {
    const at = parsed(assignment.startedAt)
    const recorded = begins.get(assignment.ticketId) ?? { first: Infinity, unknown: false }
    if (at === undefined || assignment.sessionIds.length > 1) recorded.unknown = true
    else recorded.first = Math.min(recorded.first, at)
    begins.set(assignment.ticketId, recorded)
  }
  const durations: number[] = []
  for (const ticket of tickets) {
    if (ticket.status !== 'COMPLETED') continue
    const end = parsed(ticket.completedAt)
    const created = parsed(ticket.createdAt)
    if (end === undefined || created === undefined) continue
    // Relaunch overwrites startedAt. Do not guess the lost first start of a reused Assignment.
    const start = begins.get(ticket.ticketId)
    if (!start || start.unknown) continue
    if (start.first >= created && end >= start.first) durations.push(end - start.first)
  }
  const cycle = summarize(durations)
  const queueWait: number[] = []
  const dispatchLatency: number[] = []
  for (const assignment of assignments.values()) {
    for (const timing of assignment.dispatchTimings ?? []) {
      const dispatch = elapsed(timing.preparedAt, timing.confirmedAt)
      if (dispatch === undefined) continue
      dispatchLatency.push(dispatch)
      const queued = elapsed(timing.queuedAt, timing.preparedAt)
      if (queued !== undefined) queueWait.push(queued)
    }
  }
  const dwellByStage = new Map<StageName, number[]>()
  for (const ticket of tickets) {
    for (const stage of ticket.stages) {
      if (stage.status !== 'PASSED') continue
      const dwell = elapsed(stage.enteredAt, stage.acceptedAt)
      if (dwell === undefined) continue
      const samples = dwellByStage.get(stage.name) ?? []
      samples.push(dwell)
      dwellByStage.set(stage.name, samples)
    }
  }
  const targets = [...reviews.values()]
  return {
    openBlockedTickets: tickets.filter(item => item.status === 'BLOCKED').length,
    firstExecutionEval: counts([...evals.values()]),
    firstReview: {
      requirement: counts(targets.filter(item => item.target === 'requirement')),
      code: counts(targets.filter(item => item.target === 'code')),
      integration: counts(targets.filter(item => item.target === 'integration')),
    },
    reviewedTickets: reviewed.size,
    requestedReworkTickets: rework.size,
    cycleSampleCount: cycle.sampleCount,
    ...(cycle.medianMs === undefined ? {} : { medianCycleTimeMs: cycle.medianMs }),
    queueWait: summarize(queueWait),
    dispatchLatency: summarize(dispatchLatency),
    stageDwell: [...dwellByStage].map(([stage, samples]) => ({ stage, ...summarize(samples) })),
  }
}
