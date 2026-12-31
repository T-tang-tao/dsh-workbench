import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import type { KvTable } from '@deepseek-ai/dsh-storage-domain'
import type {
  AgentRecord, ApprovalRecord, AssignmentRecord, DeliverableRecord, EffectRecord, EvalRecord, EventRecord,
  HumanDecisionReceiptRecord, IsolationRecord, MandateRecord, MessageRecord, NotificationRecord, PolicyRecord,
  ReportRecord, ReviewRecord, SessionRecord, SourceRecord, TicketRecord, TriggerRecord,
} from './schema.ts'
import { superagentDomain } from './schema.ts'
import { formatRiskDecisionEventSummary } from './residual-risks.ts'

type DomainType = Domain<typeof superagentDomain>

/** Older asset events embedded a tool path. Only the verified shape of its kind and digest is public. */
function eventMessage(type: string, message: string): string {
  if (type !== 'test-asset.saved') return message
  const saved = /^测试资产 (script|data)(?:\/[\s\S]*)? · ([a-f0-9]{64})$/.exec(message)
  return saved ? `测试资产 ${saved[1]} · ${saved[2]}` : '测试资产已保存'
}

export class Store {
  constructor(
    private readonly domain: DomainType,
    private readonly onChange?: (ticketId?: string) => void,
  ) {}

  private changed(ticketId?: string): void {
    try { this.onChange?.(ticketId) } catch { /* change notification is best-effort */ }
  }

  private get ticketsTable(): KvTable<string, TicketRecord> { return this.domain.table('tickets') }
  private get assignmentsTable(): KvTable<string, AssignmentRecord> { return this.domain.table('assignments') }
  private get sessionsTable(): KvTable<string, SessionRecord> { return this.domain.table('sessions') }
  private get isolationsTable(): KvTable<string, IsolationRecord> { return this.domain.table('isolations') }
  private get reportsTable(): KvTable<string, ReportRecord> { return this.domain.table('reports') }
  private get evalsTable(): KvTable<string, EvalRecord> { return this.domain.table('evals') }
  private get reviewsTable(): KvTable<string, ReviewRecord> { return this.domain.table('reviews') }
  private get agentsTable(): KvTable<string, AgentRecord> { return this.domain.table('agents') }
  private get policiesTable(): KvTable<string, PolicyRecord> { return this.domain.table('policies') }
  private get mandatesTable(): KvTable<string, MandateRecord> { return this.domain.table('mandates') }
  private get approvalsTable(): KvTable<string, ApprovalRecord> { return this.domain.table('approvals') }
  private get deliverablesTable(): KvTable<string, DeliverableRecord> { return this.domain.table('deliverables') }
  private get eventsTable(): KvTable<string, EventRecord> { return this.domain.table('events') }
  private get effectsTable(): KvTable<string, EffectRecord> { return this.domain.table('effects') }
  private get sourcesTable(): KvTable<string, SourceRecord> { return this.domain.table('sources') }
  private get triggersTable(): KvTable<string, TriggerRecord> { return this.domain.table('triggers') }
  private get messagesTable(): KvTable<string, MessageRecord> { return this.domain.table('messages') }
  private get notificationsTable(): KvTable<string, NotificationRecord> { return this.domain.table('notifications') }
  private get idempotencyTable(): KvTable<string, { key: string; value: string; createdAt: string }> { return this.domain.table('idempotency') }
  private get configTable(): KvTable<string, { key: string; value: string }> { return this.domain.table('config') }

  ticket(id: string): TicketRecord | undefined { return this.ticketsTable.get(id) }
  async putTicket(ticket: TicketRecord): Promise<void> { await this.ticketsTable.put(ticket.ticketId, ticket); this.changed(ticket.ticketId) }
  async updateTicket(id: string, fn: (current: TicketRecord) => TicketRecord): Promise<TicketRecord> {
    const next = await this.ticketsTable.update(id, current => {
      if (current.creationReceipt && !current.creationReceipt.complete) throw new Error('Ticket creation receipt pending')
      return fn(current)
    })
    this.changed(id)
    return next
  }

  async completeTicketCreation(id: string): Promise<TicketRecord> {
    const next = await this.ticketsTable.update(id, current => {
      const receipt = current.creationReceipt
      if (!receipt || receipt.complete) return current
      return {
        ...current, status: receipt.intendedStatus, blockedReason: receipt.blockedReason,
        creationReceipt: { ...receipt, complete: true },
      }
    })
    this.changed(id)
    return next
  }
  tickets(): TicketRecord[] { return [...this.ticketsTable.entries()].map(([, value]) => value).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) }

  assignment(id: string): AssignmentRecord | undefined { return this.assignmentsTable.get(id) }
  async putAssignment(value: AssignmentRecord): Promise<void> { await this.assignmentsTable.put(value.assignmentId, value); this.changed(value.ticketId) }
  async updateAssignment(id: string, fn: (current: AssignmentRecord) => AssignmentRecord): Promise<AssignmentRecord> { const next = await this.assignmentsTable.update(id, fn); this.changed(next.ticketId); return next }
  assignments(ticketId: string): AssignmentRecord[] { return [...this.assignmentsTable.entries()].map(([, value]) => value).filter(value => value.ticketId === ticketId).sort((a, b) => a.createdAt.localeCompare(b.createdAt)) }

  session(id: string): SessionRecord | undefined { return this.sessionsTable.get(id) }
  async putSession(value: SessionRecord): Promise<void> { await this.sessionsTable.put(value.sessionId, value); this.changed(value.ticketId) }
  async updateSession(id: string, fn: (current: SessionRecord) => SessionRecord): Promise<SessionRecord> { const next = await this.sessionsTable.update(id, fn); this.changed(next.ticketId); return next }
  sessions(ticketId: string): SessionRecord[] { return [...this.sessionsTable.entries()].map(([, value]) => value).filter(value => value.ticketId === ticketId).sort((a, b) => a.startedAt.localeCompare(b.startedAt)) }
  allSessions(): SessionRecord[] { return [...this.sessionsTable.entries()].map(([, value]) => value) }

  isolation(id: string): IsolationRecord | undefined { return this.isolationsTable.get(id) }
  async putIsolation(value: IsolationRecord): Promise<void> { await this.isolationsTable.put(value.isolationId, value); this.changed(value.ticketId) }
  async updateIsolation(id: string, fn: (current: IsolationRecord) => IsolationRecord): Promise<IsolationRecord> {
    const next = await this.isolationsTable.update(id, fn)
    this.changed(next.ticketId)
    return next
  }
  isolations(ticketId?: string): IsolationRecord[] {
    return [...this.isolationsTable.entries()].map(([, value]) => value)
      .filter(value => !ticketId || value.ticketId === ticketId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  }

  report(id: string): ReportRecord | undefined { return this.reportsTable.get(id) }
  async putReport(value: ReportRecord): Promise<void> { await this.reportsTable.put(value.reportId, value); this.changed(value.ticketId) }
  pendingReports(): ReportRecord[] {
    return [...this.reportsTable.entries()].map(([, value]) => value).filter(value => value.receipt && !value.receipt.complete && !value.receipt.conflict)
  }
  async markReportConflict(id: string, reason: string): Promise<void> {
    const next = await this.reportsTable.update(id, current => ({
      ...current, receipt: current.receipt ? { ...current.receipt, conflict: reason } : undefined,
    }))
    this.changed(next.ticketId)
  }
  settledReports(ticketId: string): ReportRecord[] { return this.reports(ticketId).filter(report => !report.receipt || report.receipt.complete) }
  async completeReport(id: string): Promise<ReportRecord> {
    const next = await this.reportsTable.update(id, current => ({
      ...current, receipt: current.receipt ? { ...current.receipt, complete: true } : undefined,
    }))
    this.changed(next.ticketId)
    return next
  }
  reports(ticketId: string): ReportRecord[] { return [...this.reportsTable.entries()].map(([, value]) => value).filter(value => value.ticketId === ticketId).sort((a, b) => a.createdAt.localeCompare(b.createdAt)) }
  reportByRequest(ticketId: string, requestId: string): ReportRecord | undefined {
    const reportId = `report-${ticketId}-${requestId}`
    return [...this.reportsTable.entries()].map(([, value]) => value).find(value => value.reportId === reportId)
  }

  eval(id: string): EvalRecord | undefined {
    const value = this.evalsTable.get(id)
    return value && !this.reports(value.ticketId).some(report => report.receipt && !report.receipt.complete && report.receipt.terminal?.evalRecord.evalId === id) ? value : undefined
  }
  async putEval(value: EvalRecord): Promise<void> { await this.evalsTable.put(value.evalId, value); this.changed(value.ticketId) }
  evals(ticketId: string): EvalRecord[] {
    const provisional = new Set(this.reports(ticketId).filter(report => report.receipt && !report.receipt.complete).map(report => report.receipt?.terminal?.evalRecord.evalId))
    return [...this.evalsTable.entries()].map(([, value]) => value).filter(value => value.ticketId === ticketId && !provisional.has(value.evalId)).sort((a, b) => a.createdAt.localeCompare(b.createdAt)) }

  review(id: string): ReviewRecord | undefined { return this.reviewsTable.get(id) }
  async putReview(value: ReviewRecord): Promise<void> { await this.reviewsTable.put(value.reviewId, value); this.changed(value.ticketId) }
  reviews(ticketId: string): ReviewRecord[] { return [...this.reviewsTable.entries()].map(([, value]) => value).filter(value => value.ticketId === ticketId).sort((a, b) => a.createdAt.localeCompare(b.createdAt)) }
  reviewsForAssignment(assignmentId: string): ReviewRecord[] { return [...this.reviewsTable.entries()].map(([, value]) => value).filter(value => value.assignmentId === assignmentId) }

  agent(id: string): AgentRecord | undefined { return this.agentsTable.get(id) }
  async putAgent(value: AgentRecord): Promise<void> { await this.agentsTable.put(value.agentId, value); this.changed() }
  agents(): AgentRecord[] { return [...this.agentsTable.entries()].map(([, value]) => value).sort((a, b) => a.agentId.localeCompare(b.agentId)) }

  policy(id: string): PolicyRecord | undefined { return this.policiesTable.get(id) }
  async putPolicy(value: PolicyRecord): Promise<void> { await this.policiesTable.put(value.policyId, value); this.changed(value.ticketId) }

  mandate(id: string): MandateRecord | undefined { return this.mandatesTable.get(id) }
  async putMandate(value: MandateRecord): Promise<void> { await this.mandatesTable.put(value.mandateId, value); this.changed(value.ticketId) }
  async updateMandate(id: string, fn: (current: MandateRecord) => MandateRecord): Promise<MandateRecord> { const next = await this.mandatesTable.update(id, fn); this.changed(next.ticketId); return next }
  mandates(ticketId: string): MandateRecord[] { return [...this.mandatesTable.entries()].map(([, value]) => value).filter(value => value.ticketId === ticketId).sort((a, b) => b.issuedAt.localeCompare(a.issuedAt)) }

  approval(id: string): ApprovalRecord | undefined { return this.approvalsTable.get(id) }
  async putApproval(value: ApprovalRecord): Promise<void> { await this.approvalsTable.put(value.approvalId, value); this.changed(value.ticketId) }
  async updateApproval(id: string, fn: (current: ApprovalRecord) => ApprovalRecord): Promise<ApprovalRecord> { const next = await this.approvalsTable.update(id, fn); this.changed(next.ticketId); return next }
  approvals(ticketId?: string): ApprovalRecord[] { return [...this.approvalsTable.entries()].map(([, value]) => value).filter(value => !ticketId || value.ticketId === ticketId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) }

  async putDeliverable(value: DeliverableRecord): Promise<void> { await this.deliverablesTable.put(value.deliverableId, value); this.changed(value.ticketId) }
  deliverables(ticketId: string): DeliverableRecord[] {
    const provisional = new Set(this.reports(ticketId).filter(report => report.receipt && !report.receipt.complete).flatMap(report => report.receipt!.artifacts.map(artifact => artifact.deliverableId)))
    return [...this.deliverablesTable.entries()].map(([, value]) => value).filter(value => value.ticketId === ticketId && !provisional.has(value.deliverableId)).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  }

  async appendEvent(ticketId: string, type: string, message: string): Promise<void> {
    const at = new Date().toISOString()
    const eventId = `evt-${ticketId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
    await this.eventsTable.put(eventId, { eventId, ticketId, at, type, message: eventMessage(type, message) })
    this.changed(ticketId)
  }
  async putApprovalEventOnce(ticketId: string, approvalId: string, at: string, type: string, message: string): Promise<void> {
    const eventId = `evt-${ticketId}-approval-${approvalId}`
    const existing = this.eventsTable.get(eventId)
    if (existing) {
      if (existing.ticketId !== ticketId || existing.at !== at || existing.type !== type || existing.message !== message) {
        throw new Error('审批事件与原回执不一致')
      }
      return
    }
    await this.eventsTable.put(eventId, { eventId, ticketId, at, type, message })
    this.changed(ticketId)
  }

  async putCreationEventOnce(ticketId: string, index: number, at: string, type: string, message: string): Promise<void> {
    const eventId = `evt-${ticketId}-create-${index}`
    const existing = this.eventsTable.get(eventId)
    const record = { eventId, ticketId, at, type, message: eventMessage(type, message) }
    if (existing) {
      if (existing.ticketId !== record.ticketId || existing.at !== record.at || existing.type !== record.type || existing.message !== record.message) {
        throw new Error('Ticket creation event receipt mismatch')
      }
      return
    }
    await this.eventsTable.put(eventId, record)
    this.changed(ticketId)
  }
  async putReportEventOnce(report: ReportRecord, index: number, type: string, message: string): Promise<void> {
    const eventId = `evt-${report.reportId}-${index}`
    const record = { eventId, ticketId: report.ticketId, at: report.createdAt, type, message: eventMessage(type, message) }
    const existing = this.eventsTable.get(eventId)
    if (existing) {
      if (existing.ticketId !== record.ticketId || existing.at !== record.at || existing.type !== record.type || existing.message !== record.message) throw new Error('Report event receipt mismatch')
      return
    }
    await this.eventsTable.put(eventId, record)
    this.changed(report.ticketId)
  }
  async putHumanDecisionEventOnce(receipt: HumanDecisionReceiptRecord): Promise<void> {
    const eventId = `evt-${receipt.ticketId}-decision-${receipt.intentHash}`
    const record: EventRecord = {
      eventId,
      ticketId: receipt.ticketId,
      at: receipt.decidedAt,
      type: 'ticket.decided',
      message: eventMessage('ticket.decided', receipt.eventMessage),
    }
    const existing = this.eventsTable.get(eventId)
    if (existing) {
      if (
        existing.eventId !== record.eventId
        || existing.ticketId !== record.ticketId
        || existing.at !== record.at
        || existing.type !== record.type
        || existing.message !== record.message
      ) {
        throw new Error('Human decision event receipt mismatch')
      }
    } else {
      await this.eventsTable.put(eventId, record)
      this.changed(receipt.ticketId)
    }
    if (receipt.riskDecisions?.length) {
      const riskEventId = `evt-${receipt.ticketId}-risk-decision-${receipt.intentHash}`
      const riskRecord: EventRecord = {
        eventId: riskEventId,
        ticketId: receipt.ticketId,
        at: receipt.decidedAt,
        type: 'ticket.residual-risk-decided',
        message: eventMessage('ticket.residual-risk-decided', formatRiskDecisionEventSummary(receipt.riskDecisions)),
      }
      const existingRisk = this.eventsTable.get(riskEventId)
      if (existingRisk) {
        if (
          existingRisk.eventId !== riskRecord.eventId
          || existingRisk.ticketId !== riskRecord.ticketId
          || existingRisk.at !== riskRecord.at
          || existingRisk.type !== riskRecord.type
          || existingRisk.message !== riskRecord.message
        ) {
          throw new Error('Human residual risk decision event receipt mismatch')
        }
        return
      }
      await this.eventsTable.put(riskEventId, riskRecord)
      this.changed(receipt.ticketId)
    }
  }
  async putActivationEventOnce(ticketId: string, receiptId: string, occurredAt: string, message: string): Promise<void> {
    const eventId = `evt-${ticketId}-activation-${receiptId}`
    const record = { eventId, ticketId, at: occurredAt, type: 'requirement.activated', message }
    const existing = this.eventsTable.get(eventId)
    if (existing) {
      if (existing.ticketId !== ticketId || existing.at !== occurredAt || existing.type !== record.type || existing.message !== message) throw new Error('Requirement activation event receipt mismatch')
      return
    }
    await this.eventsTable.put(eventId, record)
    this.changed(ticketId)
  }
  events(ticketId: string): EventRecord[] {
    return [...this.eventsTable.entries()]
      .map(([, value]) => value)
      .filter(value => value.ticketId === ticketId)
      .sort((a, b) => a.at.localeCompare(b.at))
      .map(value => ({ ...value, message: eventMessage(value.type, value.message) }))
  }

  async putSource(value: SourceRecord): Promise<void> { await this.sourcesTable.put(value.sourceId, value) }
  async putTrigger(value: TriggerRecord): Promise<void> { await this.triggersTable.put(value.triggerId, value) }
  async putMessage(value: MessageRecord): Promise<void> { await this.messagesTable.put(value.messageId, value) }
  messages(ticketId: string): MessageRecord[] { return [...this.messagesTable.entries()].map(([, value]) => value).filter(value => value.ticketId === ticketId).sort((a, b) => a.createdAt.localeCompare(b.createdAt)) }
  async putNotification(value: NotificationRecord): Promise<void> { await this.notificationsTable.put(value.notificationId, value) }
  async updateNotification(id: string, fn: (current: NotificationRecord) => NotificationRecord): Promise<NotificationRecord> { return this.notificationsTable.update(id, fn) }
  notifications(ticketId: string): NotificationRecord[] { return [...this.notificationsTable.entries()].map(([, value]) => value).filter(value => value.ticketId === ticketId) }

  config(key: string): string | undefined { return this.configTable.get(key)?.value }
  async putConfig(key: string, value: string): Promise<void> { await this.configTable.put(key, { key, value }); this.changed() }

  idempotency(key: string): string | undefined { return this.idempotencyTable.get(key)?.value }
  async putIdempotency(key: string, value: string): Promise<void> { await this.idempotencyTable.put(key, { key, value, createdAt: new Date().toISOString() }) }

  effect(id: string): EffectRecord | undefined { return this.effectsTable.get(id) }
  async putEffect(value: EffectRecord): Promise<void> { await this.effectsTable.put(value.effectId, value); this.changed() }
  async updateEffect(id: string, fn: (current: EffectRecord) => EffectRecord): Promise<EffectRecord> { const next = await this.effectsTable.update(id, fn); this.changed(); return next }
  effects(): EffectRecord[] { return [...this.effectsTable.entries()].map(([, value]) => value) }
}
