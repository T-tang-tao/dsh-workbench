import { strictNativeDenial } from './strict-native-scope.ts'
import { workbenchProjectDenial } from '../../shared/workbench-tool-project-scope.ts'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import type { WorkbenchToolScope } from '../../shared/ports.ts'
import type { SuperagentConfig } from './config.ts'
import type { Store } from './store.ts'
import type { ApprovalRecord, MandateRecord, PolicyRecord, TicketRecord } from './schema.ts'
import { endStaleAssignments } from './recovery.ts'
import { AUDIT_READ, TECHNICAL_AUDIT } from './technical-audit.ts'
import { isProfessionalReviewEntry, isProfessionalReviewGitRead } from './scenario-review.ts'
import { REVIEWER_AGENT, REVIEWER_PRESET, TEST_DEVELOPMENT_AGENT } from './agents.ts'
import { isTestDevelopmentStep, testAssetReviewScope, TEST_ASSET_TOOL } from './test-development.ts'
import { testingStepPurpose } from './testing-step.ts'

export interface SessionIdentity {
  sessionId: string
  ticketId: string
  assignmentId: string
  agentId: string
  role: 'orchestrator' | 'worker'
  preset: string
  /** Present only for a Work-scoped main-control session. */
  workId?: string
  /** Explicit Project scope. Project-scoped orchestrators read only these; workers use ticketId instead. */
  projectIds?: string[]
  /** Host-bound workspace and project roots, never caller arguments. */
  workbenchScope?: WorkbenchToolScope
}

export interface Denial {
  reason: string
  hard: boolean
  operation: string
}

/**
 * Remote methods are a human/UI boundary. Agent sessions must use the small,
 * role-specific tool surface so that a worker cannot forge a decision or
 * mutate policy by calling a typed Remote method directly.
 */
export function hostRemoteDenial(sessionId: string | undefined, identity: SessionIdentity | undefined, operation: string): Denial | undefined {
  if (!sessionId) return undefined
  if (!identity) return { reason: `Host Remote 调用方 ${sessionId} 未注册，拒绝 ${operation}`, hard: true, operation }
  return { reason: `Agent Session ${sessionId} 不得直接调用 Host Remote ${operation}`, hard: true, operation }
}

const HARD_DENY = [
  /(^|[^a-z])git\s+(commit|push|merge|rebase|reset\s+--hard|tag)(\s|$)/i,
  /(^|[^a-z])git\s+-c\s+\S+\s+(commit|push|merge|rebase)/i,
  /(^|[^a-z])(pnpm|npm|yarn)\s+(publish|deploy)(\s|$)/i,
  /(^|[^a-z])(scp|rsync)\s/i,
  /deploy|kubectl\s+apply|terraform\s+apply/i,
  /Remove-Item\s+-Recurse\s+-Force\s+[A-Za-z]:\\?(\s|$)/i,
  /rm\s+-rf\s+\/(\s|$)/i,
]

const COMMAND_DENY = [
  // 只拦会在测试体系外生成报告/页面产物的用法；pytest 与 junitxml 是验收取证必需，按测试命令放行。
  /(^|[^a-z])pytest\b.*(--html|\breport\b)/i,
]

const WORKBENCH_READ = /^dsh_dev_(get_|list_|read_|preview_|collect_|check_|page_|audit_|product_docs$|requirement_version_get$|compare_requirement_versions$)/

const INTERACTIVE = new Set([
  'ask_user', 'ask_user_question', 'present', 'plan', 'exit_plan_mode', 'update_plan',
  'schedule_create', 'schedule_update', 'schedule_delete', 'schedule_list',
  'subagent', 'subagent_fork', 'workflow', 'spawn_teammate', 'list_agents',
  'send_message', 'wait_agent', 'interrupt_agent', 'team_task_create', 'team_task_list',
  'team_task_get', 'team_task_update', 'run_code',
])

const STAGE_WRITES = new Set([
  'dsh_dev_create_proposal',
  'dsh_dev_revise_proposal',
])

const REQUIREMENT_DRAFT_TOOL = 'dsh_dev_create_requirement_draft'
const REQUIREMENT_MODULE_TOOL = 'dsh_dev_module_create'
/** Draft authoring is a scoped business capability, not a native file write or approval. */
function canAuthorRequirementStep(store:Store,identity:SessionIdentity,ticket:TicketRecord):boolean {
  if(identity.role!=='worker'||identity.preset!=='requirement-engineer'||ticket.status!=='IN_PROGRESS'||ticket.stage!=='requirements'||ticket.activeAssignmentId!==identity.assignmentId)return false
  const assignment=store.assignment(identity.assignmentId)
  if(!assignment||assignment.ticketId!==ticket.ticketId||assignment.agentId!==identity.agentId||assignment.currentSessionId!==identity.sessionId||assignment.status!=='RUNNING'||assignment.stage!=='requirements'||(assignment.role??'execute')!=='execute'||!assignment.stepId||ticket.activeStepId!==assignment.stepId)return false
  const step=ticket.plan.find(item=>item.id===assignment.stepId)
  if(!step||step.stage!=='requirements'||(step.role??'execute')!=='execute'||step.agentId!==identity.agentId||step.status!=='RUNNING')return false
  return true
}
function canAuthorRequirementDraft(store:Store,identity:SessionIdentity,ticket:TicketRecord,input:unknown):boolean {
  if(!canAuthorRequirementStep(store,identity,ticket))return false
  const raw=(input as {request?:unknown}|null)?.request
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return false
  const req=raw as Record<string,unknown>
  if(req.projectId!==ticket.projectId||req.releaseId!==undefined||req.workspaceRoot!==undefined||!Number.isInteger(req.expectedRevision)||Number(req.expectedRevision)<0||typeof req.idempotencyKey!=='string'||!req.idempotencyKey.trim())return false
  if(req.requirementId===undefined)return req.baseVersionId===undefined&&req.expectedRevision===0
  if(typeof req.requirementId!=='string'||!req.requirementId.trim()||typeof req.baseVersionId!=='string'||!req.baseVersionId.trim())return false
  return ticket.links.some(link=>link.kind==='requirement'&&link.id===req.requirementId)||ticket.versionTarget?.requirementIds.includes(req.requirementId)||false
}
/** Declare only the current linked requirement's module, as draft metadata. */
function canDeclareRequirementModule(store:Store,identity:SessionIdentity,ticket:TicketRecord,input:unknown):boolean {
  if(identity.agentId!=='agent-product'||!canAuthorRequirementStep(store,identity,ticket))return false
  const origin=ticket.origin
  if(origin?.kind!=='requirement'||!origin.moduleId||!origin.revision?.startsWith('RV-')||!ticket.links.some(link=>link.kind==='requirement'&&link.id===origin.id))return false
  const raw=(input as {request?:unknown}|null)?.request
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return false
  const req=raw as Record<string,unknown>
  if(Object.keys(req).some(key=>!['projectId','moduleId','name','docs','status','idempotencyKey'].includes(key)))return false
  return req.projectId===ticket.projectId&&req.moduleId===origin.moduleId
    &&(req.name===undefined||req.name===origin.moduleId)&&(req.docs===undefined||req.docs===`docs/功能模块/${origin.moduleId}`)
    &&(req.status===undefined||req.status==='draft')&&typeof req.idempotencyKey==='string'&&!!req.idempotencyKey.trim()
}
/** Canonical create-only product document for the exact requirement follow-up. */
function canCreateProductDocDraft(store:Store,identity:SessionIdentity,ticket:TicketRecord,input:unknown,index=false):boolean {
  if(identity.agentId!=='agent-product'||!canAuthorRequirementStep(store,identity,ticket))return false
  const origin=ticket.origin
  if(origin?.kind!=='requirement'||!origin.moduleId||!origin.revision?.startsWith('RV-')||!ticket.links.some(link=>link.kind==='requirement'&&link.id===origin.id))return false
  if(!input||typeof input!=='object'||Array.isArray(input))return false
  const req=input as Record<string,unknown>
  if(Object.keys(req).some(key=>!['projectId','moduleId','requirementId','requirementVersionId','expectedRevision',index?'kind':'body'].includes(key)))return false
  return req.projectId===ticket.projectId&&req.moduleId===origin.moduleId&&req.requirementId===origin.id
    &&req.requirementVersionId===origin.revision&&req.expectedRevision==='missing'
    &&(index?req.kind==='module-readme'||req.kind==='module-index':typeof req.body==='string'&&!!req.body.trim())
}
/** Functional design is a draft-only business capability, never a formal run or review. */
function canAuthorFunctionalCases(store:Store,identity:SessionIdentity,ticket:TicketRecord,input:unknown):boolean {
  if(identity.role!=='worker'||identity.agentId!=='agent-tester'||identity.preset!=='dev-workbench'||ticket.kind!=='test-design'
    ||ticket.status!=='IN_PROGRESS'||ticket.stage!=='testing'||ticket.activeAssignmentId!==identity.assignmentId)return false
  const assignment=store.assignment(identity.assignmentId)
  if(!assignment||assignment.ticketId!==ticket.ticketId||assignment.agentId!==identity.agentId||assignment.currentSessionId!==identity.sessionId
    ||assignment.status!=='RUNNING'||assignment.stage!=='testing'||(assignment.role??'execute')!=='execute'
    ||!assignment.stepId||ticket.activeStepId!==assignment.stepId||testingStepPurpose(ticket,assignment.stepId)!=='prepare')return false
  const step=ticket.plan.find(item=>item.id===assignment.stepId)
  if(step?.status!=='RUNNING'||step.agentId!==identity.agentId)return false
  const origin=ticket.origin
  if(origin?.kind!=='requirement'||!origin.moduleId||!origin.revision?.startsWith('RV-')||!ticket.links.some(link=>link.kind==='requirement'&&link.id===origin.id))return false
  if(!input||typeof input!=='object'||Array.isArray(input))return false
  const req=input as Record<string,unknown>,write=req.action==='write'
  if(Object.keys(req).some(k=>!['projectId','moduleId','requirementId','requirementVersionId','action',...(write?['expectedRevision','cases']:[])].includes(k)))return false
  return req.projectId===ticket.projectId&&req.moduleId===origin.moduleId&&req.requirementId===origin.id
    &&req.requirementVersionId===origin.revision&&(req.action==='read'||(write&&typeof req.expectedRevision==='string'
    &&/^[a-f0-9]{64}$/.test(req.expectedRevision)&&Array.isArray(req.cases)&&req.cases.length>0&&req.cases.length<=50))
}
const GIT_TOOL = 'dsh_superagent_git'
const WORKER_EXTRA_DENY = new Set(['dsh_superagent_submit', 'dsh_superagent_decide', 'dsh_superagent_agents', 'dsh_superagent_ticket'])
const ORCHESTRATOR_EXTRA_DENY = new Set(['dsh_superagent_report', 'dsh_superagent_deliverable', GIT_TOOL, TEST_ASSET_TOOL])

export class PolicyEngine {
  private readonly sessions = new Map<string, SessionIdentity>()

  constructor(
    private readonly store: Store,
    private readonly config: SuperagentConfig,
  ) {}

  register(identity: SessionIdentity): void {
    const scope = identity.workbenchScope
    this.sessions.set(identity.sessionId, { ...identity,
      ...(identity.projectIds ? { projectIds: [...identity.projectIds] } : {}),
      ...(scope ? { workbenchScope: { workspaceRoot: scope.workspaceRoot, projects: scope.projects.map(project => ({ ...project })) } } : {}),
    })
  }
  unregister(sessionId: string): void { this.sessions.delete(sessionId) }
  identity(sessionId: string): SessionIdentity | undefined { return this.sessions.get(sessionId) }

  defaultTicketPolicy(ticket: TicketRecord): PolicyRecord {
    return {
      policyId: `policy-${ticket.ticketId}-1`,
      ticketId: ticket.ticketId,
      projectId: ticket.projectId,
      permissionCeiling: ticket.kind === TECHNICAL_AUDIT ? 'read-only' : this.config.permissionCeiling,
      allowedTools: [],
      deniedTools: [],
      allowedCommands: [],
      deniedCommands: [],
      writes: ticket.kind === TECHNICAL_AUDIT ? [] : [ticket.projectRoot],
      network: false,
      version: 1,
      createdAt: new Date().toISOString(),
    }
  }

  /** Effective ceiling cannot exceed the host config; danger requires explicit host permission. */
  effectiveCeiling(policy: PolicyRecord): PolicyRecord['permissionCeiling'] {
    if (policy.permissionCeiling === 'danger-full-access' && !this.config.allowDangerFullAccess) return this.config.permissionCeiling
    const rank = { 'read-only': 0, 'workspace-write': 1, 'danger-full-access': 2 } as const
    return rank[policy.permissionCeiling] <= rank[this.config.permissionCeiling] ? policy.permissionCeiling : this.config.permissionCeiling
  }

  check(sessionId: string, tool: string, args: unknown): Denial | undefined {
    const identity = this.sessions.get(sessionId)
    if (!identity) {
      // A session whose name belongs to this plugin must never execute unregistered. Other plugins' sessions pass.
      return sessionId.startsWith('sa-') ? { reason: 'SuperAgent 会话未注册，拒绝执行', hard: true, operation: tool } : undefined
    }
    const projectIds = identity.role === 'worker' ? [this.store.ticket(identity.ticketId)?.projectId].filter((id): id is string => !!id) : identity.projectIds ?? []
    const projectDenial = workbenchProjectDenial(projectIds, tool, args)
    if (projectDenial) return { reason: projectDenial, hard: true, operation: tool }
    if (this.config.strictNativeToolScope) {
      const denied = strictNativeDenial(this.store, identity, tool, args)
      if (denied) return denied
    }
    if (identity.role === 'orchestrator' && !identity.ticketId) {
      // The orchestrator is project-scoped, not ticket-scoped: it may plan and ask,
      // but never writes workbench data or starts formal tests.
      if (tool === 'dsh_dev_start_run' || tool === 'dsh_dev_stop_run') return { reason: '正式测试只能由工程师在工作台手动启动', hard: true, operation: tool }
      if (tool.startsWith('dsh_dev_') && !WORKBENCH_READ.test(tool)) return { reason: `主控 Agent 不允许工作台写操作 ${tool}`, hard: true, operation: tool }
      if (ORCHESTRATOR_EXTRA_DENY.has(tool)) return { reason: `主控 Agent 不允许调用 ${tool}`, hard: true, operation: tool }
      const baseCommand = commandOf(args)
      const hard = baseCommand ? hardCommandDenial(baseCommand) : undefined
      return hard
    }
    const ticket = this.store.ticket(identity.ticketId)
    if (!ticket) return { reason: '任务单不存在，拒绝执行', hard: true, operation: tool }
    if (identity.agentId === TEST_DEVELOPMENT_AGENT.agentId || tool === TEST_ASSET_TOOL) {
      const assignment = this.store.assignment(identity.assignmentId)
      const step = assignment?.stepId ? ticket.plan.find(item => item.id === assignment.stepId) : undefined
      const action = (args as { action?: unknown } | null)?.action
      const testDeveloper = identity.role === 'worker' && identity.agentId === TEST_DEVELOPMENT_AGENT.agentId
        && identity.preset === TEST_DEVELOPMENT_AGENT.preset && isTestDevelopmentStep(ticket, step)
        && [TEST_ASSET_TOOL, 'dsh_superagent_report', 'dsh_superagent_read'].includes(tool)
      const testReviewer = identity.role === 'worker' && identity.agentId === REVIEWER_AGENT.code
        && identity.preset === REVIEWER_PRESET.code && tool === TEST_ASSET_TOOL
        && (action === 'review' || action === 'read') && testAssetReviewScope(ticket, step)
      if (!testDeveloper && !testReviewer) {
        return { reason: '测试资产操作限当前测试开发；独立审核只能读取本步骤的测试资产', hard: true, operation: tool }
      }
    }
    const policy = this.store.policy(`policy-${ticket.ticketId}-${this.policyVersion(ticket)}`) ?? this.store.policy(`policy-${ticket.ticketId}-1`)
    if (!policy) return { reason: '任务单缺少执行策略，拒绝执行', hard: true, operation: tool }
    if (ticket.projectRoot && !ticket.projectRoot.trim()) return { reason: '任务单缺少项目根目录，拒绝执行', hard: true, operation: tool }

    // Audit is a hard allowlist, before any policy or approval overrides.
    if (ticket.kind === TECHNICAL_AUDIT && (identity.role !== 'worker' || !ticket.technicalAudit
      || (tool !== AUDIT_READ && tool !== 'dsh_superagent_report'))) {
      return { reason: `技术审计只允许读取范围内源文件和提交本任务汇报：${tool}`, hard: true, operation: tool }
    }
    if (identity.role === 'worker' && INTERACTIVE.has(tool)) return { reason: `Worker 不允许交互工具 ${tool}`, hard: true, operation: tool }
    if (identity.role === 'worker' && WORKER_EXTRA_DENY.has(tool)) return { reason: `Worker 不允许调用 ${tool}`, hard: true, operation: tool }
    if (identity.role === 'worker' && tool === GIT_TOOL && ticket.stage !== 'development' && ticket.stage !== 'delivery') {
      if (!isProfessionalReviewEntry(ticket.scenarioComposition?.entry, ticket.kind)) {
        return { reason: 'Git 操作只在开发或交付阶段可用', hard: true, operation: tool }
      }
      const assignment = this.store.assignment(identity.assignmentId)
      const step = ticket.plan.find(item => item.id === assignment?.stepId)
      const op = (args as { op?: unknown } | null)?.op
      if (assignment?.role !== 'review' || assignment.status !== 'RUNNING'
        || ticket.activeAssignmentId !== assignment.assignmentId || assignment.currentSessionId !== sessionId
        || identity.agentId !== REVIEWER_AGENT.code || identity.preset !== REVIEWER_PRESET.code
        || !isProfessionalReviewGitRead(ticket, step, op)) {
        return { reason: 'Git 操作只在开发、交付或已确认的只读审核中可用', hard: true, operation: tool }
      }
    }
    if (identity.role === 'orchestrator' && ORCHESTRATOR_EXTRA_DENY.has(tool)) return { reason: `主控 Agent 不允许调用 ${tool}`, hard: true, operation: tool }
    if (tool === 'dsh_dev_start_run' || tool === 'dsh_dev_stop_run') return { reason: '正式测试只能由工程师在工作台手动启动', hard: true, operation: tool }
    const requirementDraft = tool === REQUIREMENT_DRAFT_TOOL && canAuthorRequirementDraft(this.store, identity, ticket, args)
    const stageWrite = requirementDraft || (tool === 'dsh_dev_functional_case_draft' && canAuthorFunctionalCases(this.store,identity,ticket,args)) || (tool === 'dsh_dev_create_requirement_index_draft' && canCreateProductDocDraft(this.store, identity, ticket, args, true)) || (tool === 'dsh_dev_create_product_doc_draft' && canCreateProductDocDraft(this.store, identity, ticket, args)) || (tool === REQUIREMENT_MODULE_TOOL && canDeclareRequirementModule(this.store, identity, ticket, args)) || (identity.role === 'worker' && ticket.stage === 'design' && STAGE_WRITES.has(tool))
    if (tool.startsWith('dsh_dev_') && !WORKBENCH_READ.test(tool) && !stageWrite) return { reason: `SuperAgent 会话不允许工作台写操作 ${tool}`, hard: true, operation: tool }
    const command = commandOf(args)
    if (command) {
      const denied = hardCommandDenial(command)
      if (denied) return denied
    }

    // A matching, current mandate can override a soft policy denial, but never
    // a role boundary or a hard command denial. This is the actual approval
    // path; checking policy first would make an approved action impossible to
    // retry after the Ticket was unblocked.
    const mandate = this.mandateAllows(identity, tool, policy.version, command)
    if (mandate) return undefined

    if (policy.deniedTools.includes(tool)) return { reason: `策略拒绝工具 ${tool}`, hard: false, operation: tool }
    if (policy.allowedTools.length > 0 && !policy.allowedTools.includes(tool)) return { reason: `工具 ${tool} 不在允许列表`, hard: false, operation: tool }

    if (command) {
      for (const pattern of COMMAND_DENY) {
        if (pattern.test(command)) return { reason: `命令被策略拒绝: ${command.slice(0, 160)}`, hard: false, operation: `command:${command}` }
      }
      if (!policy.network && /(curl|wget|Invoke-WebRequest|Invoke-RestMethod)\b/i.test(command)) return { reason: '策略未授权网络访问', hard: false, operation: `command:${command}` }
      if (policy.allowedCommands.length > 0 && !policy.allowedCommands.some(pattern => new RegExp(pattern, 'i').test(command))) {
        return { reason: '命令不在允许列表', hard: false, operation: `command:${command}` }
      }
    }
    return undefined
  }

  mandateAllows(identity: SessionIdentity, tool: string, policyVersion: number, command?: string): MandateRecord | undefined {
    return activeMandate(this.store.mandates(identity.ticketId), identity, tool, policyVersion, command)
  }

  /** Record an approvable denial: block the Ticket and create one pending Approval per operation. */
  async record(denial: Denial, identity: SessionIdentity, details: string): Promise<ApprovalRecord | undefined> {
    await this.store.appendEvent(identity.ticketId, 'policy.denied', `${denial.operation}: ${denial.reason}`)
    if (denial.hard) return undefined
    const existing = this.store.approvals(identity.ticketId).find(item =>
      item.status === 'pending'
      && item.operation === denial.operation
      && (!item.assignmentId || item.assignmentId === identity.assignmentId)
      && (!item.agentId || item.agentId === identity.agentId))
    if (existing) {
      await this.block(identity.ticketId, `等待审批：${denial.reason}`)
      return existing
    }
    const ticket = this.store.ticket(identity.ticketId)
    const approval: ApprovalRecord = {
      approvalId: `approval-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      ticketId: identity.ticketId,
      projectId: ticket?.projectId,
      assignmentId: identity.assignmentId,
      sessionId: identity.sessionId,
      agentId: identity.agentId,
      resource: ticket?.projectRoot,
      policyVersion: ticket ? this.policyVersion(ticket) : undefined,
      tool: denial.operation.split(':')[0] ?? denial.operation,
      operation: denial.operation,
      reason: details || denial.reason,
      status: 'pending',
      scope: 'once',
      createdAt: new Date().toISOString(),
    }
    await this.store.putApproval(approval)
    await this.block(identity.ticketId, `等待审批：${denial.reason}`)
    return approval
  }

  async block(ticketId: string, reason: string): Promise<void> {
    const ticket = this.store.ticket(ticketId)
    if (ticket && ticket.status !== 'BLOCKED' && ticket.status !== 'COMPLETED' && ticket.status !== 'CANCELLED' && ticket.status !== 'FAILED') {
      await this.store.updateTicket(ticketId, current => ({
        ...current,
        status: 'BLOCKED',
        blockedReason: reason,
        revision: current.revision + 1,
        updatedAt: new Date().toISOString(),
      }))
      await this.store.appendEvent(ticketId, 'ticket.blocked', reason)
    }
    // Blocking must also release the Worker. `activeWorkers()` counts RUNNING /
    // DISPATCHING assignments, so a Ticket parked in BLOCKED while approval is
    // pending would keep the only slot busy: every new start queues behind a
    // worker that will never finish, and nothing on the page can clear it.
    // Release runs even when the Ticket was already BLOCKED, because a second
    // denial can arrive after the first block.
    await endStaleAssignments(this.store, new Date().toISOString(), [ticketId]).catch(() => [])
  }

  /** Version of the policy snapshot the ticket currently runs under. */
  policyVersion(ticket: TicketRecord): number {
    return this.store.policy(`policy-${ticket.ticketId}-1`)?.version ?? 1
  }

  /** Bump the ticket policy snapshot; existing mandates stop matching afterwards. */
  async bumpPolicy(ticket: TicketRecord, reason: string): Promise<number> {
    const policyId = `policy-${ticket.ticketId}-1`
    const current = this.store.policy(policyId)
    const version = (current?.version ?? 1) + 1
    const next = current
      ? { ...current, version, createdAt: new Date().toISOString() }
      : {
          ...this.defaultTicketPolicy(ticket),
          version,
          createdAt: new Date().toISOString(),
        }
    await this.store.putPolicy(next)
    await this.store.appendEvent(ticket.ticketId, 'policy.updated', `策略版本更新为 v${version}：${reason}`)
    return version
  }
}

export function commandOf(args: unknown): string | undefined {
  if (!args || typeof args !== 'object') return undefined
  const record = args as Record<string, unknown>
  for (const key of ['command', 'script', 'cmd', 'shell']) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value
  }
  return undefined
}

function hardCommandDenial(command: string): Denial | undefined {
  for (const pattern of HARD_DENY) {
    if (pattern.test(command)) return { reason: '高风险命令被宿主永久拒绝', hard: true, operation: `command:${command}` }
  }
  return undefined
}

function activeMandate(mandates: MandateRecord[], identity: SessionIdentity, tool: string, policyVersion: number, command: string | undefined): MandateRecord | undefined {
  const now = Date.now()
  return mandates.find(mandate => {
    if (mandate.revokedAt) return false
    if (mandate.expiresAt && Date.parse(mandate.expiresAt) <= now) return false
    if (mandate.policyVersion !== policyVersion) return false
    if (mandate.assignmentId && mandate.assignmentId !== identity.assignmentId) return false
    if (mandate.sessionId && mandate.sessionId !== identity.sessionId) return false
    if (mandate.agentId && mandate.agentId !== identity.agentId) return false
    if (mandate.scope === 'once' && mandate.assignmentId && mandate.assignmentId !== identity.assignmentId) return false
    if (mandate.scope === 'session' && mandate.sessionId && mandate.sessionId !== identity.sessionId) return false
    if (mandate.operation === tool) return true
    if (command === undefined) return false
    // 「批准本任务」覆盖该 Ticket 后续命令；命令文本每次重试可能变化，不能按整串精确匹配。
    if (mandate.scope === 'ticket' && mandate.operation.startsWith('command:')) return true
    return mandate.operation === `command:${command}`
  })
}

export function toolGuard(engine: PolicyEngine) {
  return (execution: Readonly<ToolExecution>): string | undefined => {
    const sessionId = execution.agent?.id
    if (!sessionId) return undefined
    const denial = engine.check(String(sessionId), execution.name, execution.arguments)
    if (!denial) return undefined
    const identity = engine.identity(String(sessionId))
    if (identity) {
      void engine.record(denial, identity, `工具 ${execution.name} 被拒绝`).catch(() => {})
    }
    return denial.reason
  }
}
