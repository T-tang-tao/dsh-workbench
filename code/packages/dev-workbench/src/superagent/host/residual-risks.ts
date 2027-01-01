import type {
  PendingResidualRiskView,
  ResidualRiskItem,
  RiskDecisionAction,
  RiskDecisionInput,
  RiskDecisionRecord,
  StageName,
} from '../shared/api.ts'
import {
  residualRiskItemSchema,
  riskDecisionActionSchema,
  type AssignmentRecord,
  type ReportRecord,
  type TicketRecord,
} from './schema.ts'

export const MAX_RESIDUAL_RISKS_PER_REPORT = 24
export const MAX_RISK_DECISIONS = 128
const MAX_NOTE_LENGTH = 500

const STAGE_ORDER: Record<StageName, number> = {
  analysis: 0,
  requirements: 1,
  design: 2,
  development: 3,
  testing: 4,
  delivery: 5,
}

export function parseResidualRisks(raw: unknown): ResidualRiskItem[] {
  if (!Array.isArray(raw)) {
    throw new Error('residualRisks 必须是数组')
  }
  if (raw.length > MAX_RESIDUAL_RISKS_PER_REPORT) {
    throw new Error(`单份汇报最多声明 ${MAX_RESIDUAL_RISKS_PER_REPORT} 条残余风险`)
  }
  const seen = new Set<string>()
  const parsed: ResidualRiskItem[] = []
  for (const item of raw) {
    const validated = residualRiskItemSchema.parse(item)
    if (seen.has(validated.id)) {
      throw new Error(`残余风险 ID 重复：${validated.id}`)
    }
    seen.add(validated.id)
    parsed.push({
      id: validated.id,
      statement: validated.statement,
      impact: validated.impact,
      ...(validated.mitigation ? { mitigation: validated.mitigation } : {}),
      ...(validated.severity ? { severity: validated.severity } : {}),
    })
  }
  return parsed
}

export function isFinalStageAcceptance(ticket: Pick<TicketRecord, 'stage' | 'stages'>): boolean {
  return !ticket.stages.some(item => item.name !== ticket.stage && item.status !== 'PASSED')
}

function isAppliedReadyReport(ticketId: string, report: ReportRecord): boolean {
  if (report.ticketId !== ticketId || report.state !== 'ready') return false
  if (report.receipt && (!report.receipt.complete || Boolean(report.receipt.conflict))) return false
  return true
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export function collectPendingResidualRisks(
  ticket: TicketRecord,
  reports: readonly ReportRecord[],
  assignments: readonly AssignmentRecord[],
): PendingResidualRiskView[] {
  const assignmentById = new Map(assignments.map(item => [item.assignmentId, item]))
  const stageStatusByName = new Map(ticket.stages.map(item => [item.name, item.status]))

  const latestByBucket = new Map<string, { report: ReportRecord; assignment?: AssignmentRecord; attempt: number }>()
  for (const report of reports) {
    if (!isAppliedReadyReport(ticket.ticketId, report)) continue
    // Only an explicit declaration can supersede known risks. Missing fields
    // mean undeclared (not resolved), including a legacy/rework ready report.
    if (!Array.isArray(report.residualRisks) || (!report.residualRiskDeclared && report.residualRisks.length === 0)) continue
    const assignment = assignmentById.get(report.assignmentId)
    const stage = assignment?.stage ?? ticket.stage
    const stageStatus = stageStatusByName.get(stage)
    if (stageStatus === 'SKIPPED' || stageStatus === 'CANCELLED') continue
    const bucket = assignment
      ? `${assignment.stage}:${assignment.stepId ?? assignment.role ?? 'execute'}`
      : `report:${report.reportId}`
    const attempt = assignment?.attempt ?? 0
    const existing = latestByBucket.get(bucket)
    if (
      !existing
      || attempt > existing.attempt
      || (attempt === existing.attempt && report.createdAt > existing.report.createdAt)
      || (attempt === existing.attempt && report.createdAt === existing.report.createdAt && report.reportId > existing.report.reportId)
    ) {
      latestByBucket.set(bucket, { report, assignment, attempt })
    }
  }

  const settled = new Set<string>()
  for (const receipt of ticket.humanDecisionReceipts ?? []) {
    if (receipt.decision !== 'PASS') continue
    for (const item of receipt.riskDecisions ?? []) {
      if (item.action === 'accept') settled.add(item.riskKey)
    }
  }

  const items: PendingResidualRiskView[] = []
  for (const { report, assignment } of latestByBucket.values()) {
    const risks = report.residualRisks ?? []
    if (risks.length === 0) continue
    const stage = assignment?.stage ?? ticket.stage
    for (const risk of risks) {
      const riskKey = `${report.reportId}:${risk.id}`
      if (settled.has(riskKey)) continue
      items.push({
        riskKey,
        reportId: report.reportId,
        assignmentId: report.assignmentId,
        stage,
        ...(assignment?.stepId ? { stepId: assignment.stepId } : {}),
        id: risk.id,
        statement: risk.statement,
        impact: risk.impact,
        ...(risk.mitigation ? { mitigation: risk.mitigation } : {}),
        ...(risk.severity ? { severity: risk.severity } : {}),
        reportedAt: report.createdAt,
      })
    }
  }

  items.sort((a, b) =>
    STAGE_ORDER[a.stage] - STAGE_ORDER[b.stage]
    || compareStrings(a.reportedAt, b.reportedAt)
    || compareStrings(a.riskKey, b.riskKey))
  return items
}

export function normalizeRiskDecisionInputs(raw: readonly RiskDecisionInput[] | undefined): RiskDecisionInput[] {
  if (!raw?.length) return []
  return [...raw]
    .map(item => ({
      riskKey: item.riskKey.trim(),
      action: item.action,
      ...(item.note !== undefined && item.note.trim().length > 0 ? { note: item.note.trim() } : {}),
    }))
    .sort((a, b) => compareStrings(a.riskKey, b.riskKey))
}

export function validateRiskDecisionInputsShape(raw: unknown): void {
  if (raw === undefined) return
  if (!Array.isArray(raw)) throw new Error('riskDecisions must be an array when present')
  if (raw.length > MAX_RISK_DECISIONS) throw new Error(`riskDecisions must contain at most ${MAX_RISK_DECISIONS} items`)
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') throw new Error('Each riskDecision must be an object')
    const candidate = item as Record<string, unknown>
    if (typeof candidate.riskKey !== 'string' || candidate.riskKey.trim().length === 0) {
      throw new Error('Each riskDecision.riskKey must be a non-empty string')
    }
    const key = candidate.riskKey.trim()
    if (seen.has(key)) throw new Error(`残余风险表态存在重复项：${key}`)
    seen.add(key)
    if (!riskDecisionActionSchema.safeParse(candidate.action).success) {
      throw new Error('Each riskDecision.action must be accept, reject, or escalate-unresolved')
    }
    if (candidate.note !== undefined) {
      if (typeof candidate.note !== 'string' || candidate.note.trim().length > MAX_NOTE_LENGTH) {
        throw new Error(`Each riskDecision.note must be a string up to ${MAX_NOTE_LENGTH} characters`)
      }
    }
  }
}

export function validateAndBuildRiskDecisions(
  pending: readonly PendingResidualRiskView[],
  raw: readonly RiskDecisionInput[] | undefined,
): RiskDecisionRecord[] {
  if (!raw?.length) return []
  validateRiskDecisionInputsShape(raw)
  const pendingByKey = new Map(pending.map(item => [item.riskKey, item]))
  const records: RiskDecisionRecord[] = []
  for (const item of normalizeRiskDecisionInputs(raw)) {
    const target = pendingByKey.get(item.riskKey)
    if (!target) {
      throw new Error(`残余风险项不存在或已结算：${item.riskKey}`)
    }
    records.push({
      riskKey: item.riskKey,
      action: item.action as RiskDecisionAction,
      ...(item.note ? { note: item.note } : {}),
      riskId: target.id,
      reportId: target.reportId,
      stage: target.stage,
      statement: target.statement,
    })
  }
  return records
}

export function synthesizeRiskDecisionNote(records: readonly RiskDecisionRecord[]): string {
  const escalated = records.filter(item => item.action === 'escalate-unresolved')
  const rejected = records.filter(item => item.action === 'reject')
  const parts: string[] = []
  if (escalated.length > 0) {
    parts.push(`转阻塞未解决项：${escalated.map(item => `[${item.riskId}] ${item.statement}${item.note ? `（${item.note}）` : ''}`).join('；')}`)
  }
  if (rejected.length > 0) {
    parts.push(`拒绝残余风险：${rejected.map(item => `[${item.riskId}] ${item.statement}${item.note ? `（${item.note}）` : ''}`).join('；')}`)
  }
  return parts.join('；')
}

export function formatRiskDecisionEventSummary(records: readonly RiskDecisionRecord[]): string {
  const label: Record<RiskDecisionAction, string> = {
    accept: '接受',
    reject: '拒绝',
    'escalate-unresolved': '转阻塞(unresolved)',
  }
  return `残余风险表态（${records.length} 条）：${records.map(item => `[${item.riskId}] ${label[item.action]}${item.note ? `（${item.note}）` : ''}`).join('；')}`
}
