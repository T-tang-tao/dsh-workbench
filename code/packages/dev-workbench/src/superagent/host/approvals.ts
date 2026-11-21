import type { MandateView, TicketDetailView } from '../shared/api.ts'
import type { PolicyEngine, SessionIdentity } from './policy.ts'
import type { ApprovalRecord, MandateRecord, TicketRecord } from './schema.ts'
import type { Store } from './store.ts'

export interface ApprovalDeps {
  store: Store
  policy: PolicyEngine
  mustTicket(ticketId: string): TicketRecord
  detail(ticket: TicketRecord): TicketDetailView
  deliver(
    ticketId: string,
    sessionId: string,
    text: string,
    meta: { ticketId: string; assignmentId?: string; form: 'assignment' | 'relay' | 'notice'; id: string },
  ): Promise<unknown>
  /** 批准后自动续跑：没有可续接的 RUNNING 会话时，重新启动该 Ticket 的执行。 */
  resume?(ticketId: string): Promise<unknown>
}

/**
 * 审批依据会拼上原始操作文本（命令可能上千字符），而 MandateRecord.basis.reason 限 500。
 * 超长会写出「读不回来」的记录：整个 superagent 域解析失败，页面卡在“正在连接工作台”。
 * 写入前统一截断，保留前面可辨识的部分。
 */
export function clampReason(text: string, limit = 500): string {
  if (text.length <= limit) return text
  return `${text.slice(0, limit - 1)}…`
}

/**
 * 审批与授权域：把“谁能对哪个操作放行”从工单生命周期里拆出来。
 * 这里只写 Approval / Mandate 与相关事件；Ticket 状态变化仍由调用方决定。
 */
export class ApprovalDesk {
  constructor(private readonly deps: ApprovalDeps) {}

  private get store(): Store { return this.deps.store }
  private get policy(): PolicyEngine { return this.deps.policy }

  async authorizeGit(
    ticket: TicketRecord,
    identity: SessionIdentity,
    operation: string,
    reason: string,
  ): Promise<{ mandate: MandateRecord } | { approval: ApprovalRecord }> {
    const mandate = this.policy.mandateAllows(identity, operation, this.policy.policyVersion(ticket))
    if (mandate) return { mandate }
    const pending = this.store.approvals(ticket.ticketId).find(item =>
      item.status === 'pending'
      && item.operation === operation
      && (!item.assignmentId || item.assignmentId === identity.assignmentId)
      && (!item.agentId || item.agentId === identity.agentId))
    if (pending) {
      await this.policy.block(ticket.ticketId, `等待审批：${reason}`)
      return { approval: pending }
    }
    const approval: ApprovalRecord = {
      approvalId: `approval-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      ticketId: ticket.ticketId,
      projectId: ticket.projectId,
      assignmentId: identity.assignmentId,
      sessionId: identity.sessionId,
      agentId: identity.agentId,
      resource: ticket.projectRoot,
      policyVersion: this.policy.policyVersion(ticket),
      tool: 'dsh_superagent_git',
      operation,
      reason,
      status: 'pending',
      scope: 'once',
      createdAt: new Date().toISOString(),
    }
    await this.store.putApproval(approval)
    await this.policy.block(ticket.ticketId, `等待审批：${reason}`)
    await this.store.appendEvent(ticket.ticketId, 'git.approval-required', `${operation}：${reason}`)
    return { approval }
  }

  async consumeGitMandate(mandate: MandateRecord): Promise<void> {
    if (mandate.scope !== 'once') return
    await this.store.updateMandate(mandate.mandateId, current => ({ ...current, revokedAt: new Date().toISOString() }))
  }

  async decideApproval(
    approvalId: string,
    approve: boolean,
    scope: 'once' | 'session' | 'ticket',
    decidedBy: string,
  ): Promise<TicketDetailView> {
    const approval = this.store.approval(approvalId)
    if (!approval) throw new Error('审批事项不存在')
    if (approval.status !== 'pending') throw new Error('审批事项已处理')
    const now = new Date().toISOString()
    if (!approve) {
      await this.store.updateApproval(approvalId, current => ({ ...current, status: 'rejected', decidedAt: now, decidedBy }))
      await this.store.appendEvent(approval.ticketId, 'approval.rejected', `拒绝 ${approval.operation}`)
      return this.deps.detail(this.deps.mustTicket(approval.ticketId))
    }
    const ticket = this.deps.mustTicket(approval.ticketId)
    const currentPolicyVersion = this.policy.policyVersion(ticket)
    if (approval.policyVersion !== undefined && approval.policyVersion !== currentPolicyVersion) {
      await this.store.updateApproval(approvalId, current => ({ ...current, status: 'expired', decidedAt: now, decidedBy }))
      await this.store.appendEvent(approval.ticketId, 'approval.expired', `策略版本已从 v${approval.policyVersion} 变为 v${currentPolicyVersion}，审批失效`)
      await this.policy.block(approval.ticketId, '审批已过期：策略版本已变化')
      throw new Error('审批已过期：策略版本已变化，请重新申请')
    }
    // Git push/merge must be approved one action at a time; a ticket/session
    // mandate would silently pre-authorize every later push or merge.
    const effectiveScope = approval.operation.startsWith('git:') ? 'once' : scope
    const mandate: MandateRecord = {
      mandateId: `mandate-${approval.ticketId}-${Date.now().toString(36)}`,
      ticketId: approval.ticketId,
      projectId: ticket.projectId,
      agentId: approval.agentId,
      assignmentId: approval.assignmentId,
      sessionId: approval.sessionId,
      scope: effectiveScope,
      operation: approval.operation,
      policyVersion: this.policy.policyVersion(ticket),
      issuedAt: now,
      basis: { kind: 'approval', approvalId, reason: clampReason(`审批通过 ${approval.operation}`), at: now },
      expiresAt: effectiveScope === 'once' ? new Date(Date.now() + 60 * 60_000).toISOString() : undefined,
    }
    await this.store.putMandate(mandate)
    await this.store.updateApproval(approvalId, current => ({ ...current, status: 'approved', scope: effectiveScope, decidedAt: now, decidedBy }))
    await this.store.appendEvent(approval.ticketId, 'approval.approved', `批准 ${approval.operation}（${effectiveScope}）`)
    const assignment = ticket.activeAssignmentId ? this.store.assignment(ticket.activeAssignmentId) : undefined
    const resumable = assignment?.status === 'RUNNING' && assignment.currentSessionId
    await this.store.updateTicket(approval.ticketId, current => ({
      ...current,
      status: resumable ? 'IN_PROGRESS' : 'READY',
      blockedReason: undefined,
      revision: current.revision + 1,
      updatedAt: now,
    }))
    if (resumable && assignment?.currentSessionId) {
      await this.deps.deliver(approval.ticketId, assignment.currentSessionId, `审批已通过：${approval.operation}。请继续执行。`, {
        ticketId: approval.ticketId,
        assignmentId: assignment.assignmentId,
        form: 'notice',
        id: `sa:notice:${approvalId}`,
      })
    } else if (this.deps.resume) {
      // 会话已中断时不能再续接：批准即自动重新派发，用户不用再点一次「开始执行」。
      await this.deps.resume(approval.ticketId).catch(() => undefined)
    }
    return this.deps.detail(this.deps.mustTicket(approval.ticketId))
  }

  mandates(ticketId?: string): MandateView[] {
    const tickets = ticketId ? [this.deps.mustTicket(ticketId)] : this.store.tickets()
    return tickets.flatMap(ticket => this.store.mandates(ticket.ticketId)).map(item => ({ ...item }))
  }

  async grantMandate(
    ticketId: string,
    operation: string,
    scope: 'once' | 'session' | 'ticket',
    issuedBy: string,
  ): Promise<MandateView> {
    const ticket = this.deps.mustTicket(ticketId)
    if (operation.startsWith('git:') && scope !== 'once') {
      throw new Error('Git 操作只能使用一次性授权')
    }
    const now = new Date().toISOString()
    const issuerIdentity = this.policy.identity(issuedBy)
    const mandate: MandateRecord = {
      mandateId: `mandate-${ticketId}-${Date.now().toString(36)}`,
      ticketId,
      projectId: ticket.projectId,
      ...(issuerIdentity ? { agentId: issuerIdentity.agentId, assignmentId: issuerIdentity.assignmentId, sessionId: issuerIdentity.sessionId } : {}),
      scope,
      operation,
      policyVersion: this.policy.policyVersion(ticket),
      issuedAt: now,
      basis: { kind: 'manual', reason: `${issuedBy} 直接授予`, at: now },
      expiresAt: scope === 'once' ? new Date(Date.now() + 60 * 60_000).toISOString() : undefined,
    }
    await this.store.putMandate(mandate)
    await this.store.appendEvent(ticketId, 'mandate.granted', `${issuedBy} 授予 ${operation}（${scope}）`)
    return { ...mandate }
  }

  async revokeMandate(mandateId: string): Promise<MandateView> {
    const mandate = this.store.mandate(mandateId)
    if (!mandate) throw new Error('授权不存在')
    const updated = await this.store.updateMandate(mandateId, current => ({ ...current, revokedAt: new Date().toISOString() }))
    await this.store.appendEvent(mandate.ticketId, 'mandate.revoked', `撤销 ${mandate.operation}`)
    return { ...updated }
  }

  /**
   * 策略版本变化后，旧授权不再代表当前规则：启动或恢复前复核一次，
   * 版本不匹配就撤销并留下事件，而不是假设授权仍然有效。
   */
  async revalidate(ticket: TicketRecord): Promise<void> {
    const version = this.policy.policyVersion(ticket)
    for (const mandate of this.store.mandates(ticket.ticketId)) {
      if (mandate.revokedAt || mandate.policyVersion === version) continue
      const revokedAt = new Date().toISOString()
      await this.store.updateMandate(mandate.mandateId, current => ({ ...current, revokedAt }))
      await this.store.appendEvent(
        ticket.ticketId,
        'mandate.revoked',
        `策略版本已从 v${mandate.policyVersion} 变为 v${version}，撤销 ${mandate.operation}`,
      )
    }
  }
}
