import { createHash } from 'node:crypto'
import type {
  ProjectPolicy,
  RiskDecisionRecord,
  TicketDecisionContext,
  TicketDecisionInputV2,
  TicketDecisionReceipt,
} from '../shared/api.ts'
import {
  collectPendingResidualRisks,
  normalizeRiskDecisionInputs,
  validateRiskDecisionInputsShape,
} from './residual-risks.ts'
import type { HumanDecisionReceiptRecord, TicketRecord } from './schema.ts'
import type { Store } from './store.ts'

const HEX_64_RE = /^[a-f0-9]{64}$/
const VALID_DECISIONS = new Set<string>(['PASS', 'FAIL', 'NEEDS_REVIEW', 'INCOMPLETE'])

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function sortById<T>(items: readonly T[], getId: (item: T) => string): T[] {
  return [...items].sort((a, b) => compareStrings(getId(a), getId(b)))
}

function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) {
    return `[${value.map(item => (item === undefined ? 'null' : canonicalJson(item))).join(',')}]`
  }
  const record = value as Record<string, unknown>
  const entries: string[] = []
  for (const key of Object.keys(record).sort(compareStrings)) {
    const entryValue = record[key]
    if (entryValue === undefined) continue
    entries.push(`${JSON.stringify(key)}:${canonicalJson(entryValue)}`)
  }
  return `{${entries.join(',')}}`
}

function sha256Canonical(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex')
}

export function buildTicketDecisionContext(
  ticket: TicketRecord,
  policy: ProjectPolicy,
  store: Store,
): TicketDecisionContext {
  const { humanDecisionReceipts: _omitted, ...ticketWithoutReceipts } = ticket
  const assignments = sortById(store.assignments(ticket.ticketId), record => record.assignmentId)
  const reports = sortById(store.reports(ticket.ticketId), record => record.reportId)
  const pendingResidualRisks = collectPendingResidualRisks(ticket, reports, assignments)
  const contextHash = sha256Canonical({
    ticket: ticketWithoutReceipts,
    policy,
    assignments,
    sessions: sortById(store.sessions(ticket.ticketId), record => record.sessionId),
    reports,
    evals: sortById(store.evals(ticket.ticketId), record => record.evalId),
    reviews: sortById(store.reviews(ticket.ticketId), record => record.reviewId),
    approvals: sortById(store.approvals(ticket.ticketId), record => record.approvalId),
    mandates: sortById(store.mandates(ticket.ticketId), record => record.mandateId),
    deliverables: sortById(store.deliverables(ticket.ticketId), record => record.deliverableId),
    ...(pendingResidualRisks.length ? { pendingResidualRisks } : {}),
  })
  return {
    ticketId: ticket.ticketId,
    projectId: ticket.projectId,
    projectRoot: ticket.projectRoot,
    stage: ticket.stage,
    status: ticket.status,
    revision: ticket.revision,
    policyRevision: policy.revision,
    contextHash,
  }
}

export class DecisionRejection extends Error {
  constructor(readonly code: 'DECISION_FORBIDDEN' | 'DECISION_INVALID' | 'DECISION_GATE' | 'DECISION_CONTEXT_STALE' | 'DECISION_REQUEST_CONFLICT', message: string) {
    super(message)
  }
}

export function validateTicketDecisionInput(input: TicketDecisionInputV2): void {
  if (!input || typeof input !== 'object') {
    throw new Error('Decision input must be an object')
  }
  if (typeof input.requestId !== 'string' || input.requestId.trim().length === 0 || input.requestId.length > 128) {
    throw new Error('Decision requestId must be a non-empty string up to 128 characters')
  }
  if (typeof input.ticketId !== 'string' || input.ticketId.trim().length === 0) {
    throw new Error('Decision ticketId must be a non-empty string')
  }
  if (typeof input.expectedRevision !== 'number' || !Number.isInteger(input.expectedRevision) || input.expectedRevision < 0) {
    throw new Error('Decision expectedRevision must be a non-negative integer')
  }
  if (typeof input.contextHash !== 'string' || !HEX_64_RE.test(input.contextHash)) {
    throw new Error('Decision contextHash must be a lowercase 64-character hex string')
  }
  if (typeof input.decision !== 'string' || !VALID_DECISIONS.has(input.decision)) {
    throw new Error('Decision must be one of PASS, FAIL, NEEDS_REVIEW, INCOMPLETE')
  }
  if (input.note !== undefined && typeof input.note !== 'string') {
    throw new Error('Decision note must be a string when present')
  }
  validateRiskDecisionInputsShape(input.riskDecisions)
}

export function decisionIntentHash(input: TicketDecisionInputV2): string {
  const riskDecisions = normalizeRiskDecisionInputs(input.riskDecisions)
  return sha256Canonical({
    ticketId: input.ticketId,
    requestId: input.requestId,
    expectedRevision: input.expectedRevision,
    contextHash: input.contextHash,
    decision: input.decision,
    note: input.note ?? '',
    ...(riskDecisions.length ? { riskDecisions } : {}),
  })
}

export function sameRiskDecisions(
  left: readonly RiskDecisionRecord[] | undefined,
  right: readonly RiskDecisionRecord[] | undefined,
): boolean {
  return canonicalJson(left ?? []) === canonicalJson(right ?? [])
}

export function publicDecisionReceipt(record: HumanDecisionReceiptRecord): TicketDecisionReceipt {
  return {
    decidedBy: record.decidedBy,
    requestId: record.requestId,
    ticketId: record.ticketId,
    projectId: record.projectId,
    projectRoot: record.projectRoot,
    contextHash: record.contextHash,
    decision: record.decision,
    stageBefore: record.stageBefore,
    revisionBefore: record.revisionBefore,
    resultStage: record.resultStage,
    resultRevision: record.resultRevision,
    resultStatus: record.resultStatus,
    decidedAt: record.decidedAt,
    ...(record.riskDecisions?.length ? { riskDecisions: record.riskDecisions } : {}),
  }
}
