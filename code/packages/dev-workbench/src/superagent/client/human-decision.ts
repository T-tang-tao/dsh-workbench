import type { SuperagentApi } from './store.ts'
import type { TicketDetailView } from '../shared/api.ts'
import type {
  Decision, RiskDecisionInput, StageName, TicketDecisionContext, TicketDecisionInputV2,
  TicketDecisionResponse, TicketStatus, TicketView,
} from '../shared/api.ts'

const STAGES: ReadonlySet<string> = new Set<StageName>(['analysis', 'requirements', 'design', 'development', 'testing', 'delivery'])
const STATUSES: ReadonlySet<string> = new Set<TicketStatus>([
  'CREATED', 'PLANNING', 'READY', 'ASSIGNED', 'IN_PROGRESS', 'BLOCKED', 'PAUSED', 'REVIEW', 'COMPLETED', 'FAILED', 'CANCELLED',
])
const DECIDABLE: ReadonlySet<TicketStatus> = new Set<TicketStatus>(['REVIEW', 'BLOCKED'])
const DECISIONS: ReadonlySet<string> = new Set<Decision>(['PASS', 'FAIL', 'NEEDS_REVIEW', 'INCOMPLETE'])
const HASH_RE = /^[0-9a-f]{64}$/
const WIN_ABS_RE = /^(?:[A-Za-z]:[\\/]|\\\\[^\\/])/
const MAX_REQUEST_ID_LEN = 128

export interface TicketDecisionScope {
  readonly projectId: string
  readonly projectRoot: string
  readonly ticketId: string
}

export interface PendingTicketDecision {
  readonly scope: Readonly<TicketDecisionScope>
  readonly state: 'in-flight' | 'unknown-error'
  readonly input: Readonly<TicketDecisionInputV2>
  readonly context: Readonly<TicketDecisionContext>
  readonly attempts: number
  readonly lastError?: unknown
}

export type TicketDecisionErrorCode =
  | 'INVALID_INPUT' | 'INVALID_CONTEXT' | 'PENDING_CONFLICT'
  | 'PENDING_UNRESOLVED' | 'NO_PENDING' | 'UNKNOWN_OUTCOME' | 'INVALID_RESPONSE'

export class TicketDecisionError extends Error {
  readonly code: TicketDecisionErrorCode
  readonly scope?: Readonly<TicketDecisionScope>
  readonly requestId?: string
  readonly cause?: unknown

  constructor(
    code: TicketDecisionErrorCode,
    message: string,
    opts?: { readonly scope?: Readonly<TicketDecisionScope>; readonly requestId?: string; readonly cause?: unknown },
  ) {
    super(message)
    this.name = 'TicketDecisionError'
    this.code = code
    this.scope = opts?.scope
    this.requestId = opts?.requestId
    if (opts?.cause !== undefined) this.cause = opts.cause
  }
}

type TicketSnapshot = Pick<TicketView, 'ticketId' | 'projectId' | 'projectRoot' | 'stage' | 'status' | 'revision'>
type SubmitDecisionFn = (input: Readonly<TicketDecisionInputV2>, scope: Readonly<TicketDecisionScope>) => Promise<TicketDecisionResponse>

interface PendingEntry {
  readonly scopeKey: string
  readonly scope: Readonly<TicketDecisionScope>
  readonly context: Readonly<TicketDecisionContext>
  readonly input: Readonly<TicketDecisionInputV2>
  state: 'in-flight' | 'unknown-error'
  attempts: number
  inFlightPromise?: Promise<TicketDecisionResponse>
  lastError?: unknown
}

const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const normRoot = (p: string): string => (WIN_ABS_RE.test(p) ? p.replace(/\\/g, '/').toLowerCase() : p)
const rootsEqual = (a: unknown, b: string): boolean => isStr(a) && normRoot(a) === normRoot(b)
const scopeKey = (s: TicketDecisionScope): string => JSON.stringify([s.projectId, normRoot(s.projectRoot), s.ticketId])
const freezeScope = (s: TicketDecisionScope): Readonly<TicketDecisionScope> =>
  Object.freeze({ projectId: s.projectId, projectRoot: s.projectRoot, ticketId: s.ticketId })
const isScope = (s: TicketDecisionScope | null | undefined): s is TicketDecisionScope =>
  Boolean(s && typeof s === 'object' && isStr(s.projectId) && isStr(s.projectRoot) && isStr(s.ticketId))

function validateContext(ticket: TicketSnapshot, ctx?: TicketDecisionContext): Readonly<TicketDecisionContext> {
  if (!isScope(ticket)) throw new TicketDecisionError('INVALID_INPUT', '工单标识不完整，无法提交审批。')
  const scope = freezeScope(ticket)
  if (!STAGES.has(ticket.stage) || !STATUSES.has(ticket.status) || !isInt(ticket.revision)) {
    throw new TicketDecisionError('INVALID_CONTEXT', '工单展示状态无效，请刷新后重试。', { scope })
  }
  if (!ctx || typeof ctx !== 'object') {
    throw new TicketDecisionError('INVALID_CONTEXT', '缺少审批上下文，请刷新工单详情后重试。', { scope })
  }
  if (
    ctx.ticketId !== ticket.ticketId || ctx.projectId !== ticket.projectId || !rootsEqual(ctx.projectRoot, ticket.projectRoot) ||
    ctx.stage !== ticket.stage || ctx.status !== ticket.status || ctx.revision !== ticket.revision
  ) {
    throw new TicketDecisionError('INVALID_CONTEXT', '工单状态已变更，与当前审批上下文不一致，请刷新后重试。', { scope })
  }
  if (!isInt(ctx.policyRevision) || !isStr(ctx.contextHash) || !HASH_RE.test(ctx.contextHash)) {
    throw new TicketDecisionError('INVALID_CONTEXT', '审批上下文无效，请刷新工单详情后重试。', { scope })
  }
  if (!DECIDABLE.has(ctx.status)) {
    throw new TicketDecisionError('INVALID_CONTEXT', '当前工单状态不允许提交人工审批。', { scope })
  }
  return Object.freeze({
    ticketId: ctx.ticketId, projectId: ctx.projectId, projectRoot: ctx.projectRoot,
    stage: ctx.stage, status: ctx.status, revision: ctx.revision,
    policyRevision: ctx.policyRevision, contextHash: ctx.contextHash,
  })
}

function defaultCreateRequestId(): string {
  const randomUUID = globalThis.crypto?.randomUUID
  if (typeof randomUUID !== 'function') {
    throw new TicketDecisionError('INVALID_INPUT', '当前环境无法生成请求编号，请提供 createRequestId。')
  }
  return randomUUID.call(globalThis.crypto)
}

function normalizeRiskDecisions(raw?: readonly RiskDecisionInput[]): readonly RiskDecisionInput[] | undefined {
  if (!raw?.length) return undefined
  return Object.freeze([...raw]
    .map(item => Object.freeze({
      riskKey: item.riskKey.trim(),
      action: item.action,
      ...(item.note !== undefined && item.note.trim().length > 0 ? { note: item.note.trim() } : {}),
    }))
    .sort((a, b) => (a.riskKey < b.riskKey ? -1 : a.riskKey > b.riskKey ? 1 : 0)))
}

function sameRiskDecisionList(a?: readonly RiskDecisionInput[], b?: readonly RiskDecisionInput[]): boolean {
  const left = normalizeRiskDecisions(a) ?? []
  const right = normalizeRiskDecisions(b) ?? []
  if (left.length !== right.length) return false
  return left.every((item, i) =>
    item.riskKey === right[i].riskKey && item.action === right[i].action && (item.note ?? '') === (right[i].note ?? ''))
}

function isValidResponse(
  res: TicketDecisionResponse | null | undefined,
  input: Readonly<TicketDecisionInputV2>,
  ctx: Readonly<TicketDecisionContext>,
  scope: Readonly<TicketDecisionScope>,
): boolean {
  if (!res || typeof res !== 'object') return false
  const { receipt: r, ticket: t } = res
  if (!r || typeof r !== 'object' || !t || typeof t !== 'object') return false
  const expectedRisks = normalizeRiskDecisions(input.riskDecisions) ?? []
  const actualRisks = r.riskDecisions ?? []
  const risksOk = expectedRisks.length === 0
    ? actualRisks.length === 0
    : actualRisks.length === expectedRisks.length
      && expectedRisks.every(exp => actualRisks.some(act =>
        act.riskKey === exp.riskKey && act.action === exp.action && (act.note ?? '') === (exp.note ?? '')))
  return (
    risksOk &&
    r.decidedBy === 'owner' && r.requestId === input.requestId && r.ticketId === input.ticketId && r.projectId === scope.projectId &&
    rootsEqual(r.projectRoot, scope.projectRoot) && r.contextHash === input.contextHash && r.decision === input.decision &&
    r.revisionBefore === input.expectedRevision && isInt(r.resultRevision) && r.resultRevision === input.expectedRevision + 1 &&
    r.stageBefore === ctx.stage && STAGES.has(r.resultStage) && STATUSES.has(r.resultStatus) && isStr(r.decidedAt) &&
    t.ticketId === scope.ticketId && t.projectId === scope.projectId && rootsEqual(t.projectRoot, scope.projectRoot) &&
    isInt(t.revision) && t.revision >= r.resultRevision && STAGES.has(t.stage) && STATUSES.has(t.status) &&
    (t.revision > r.resultRevision || (t.stage === r.resultStage && t.status === r.resultStatus))
  )
}

function sameIntent(
  e: PendingEntry,
  ctx: Readonly<TicketDecisionContext>,
  decision: Decision,
  note?: string,
  riskDecisions?: readonly RiskDecisionInput[],
): boolean {
  return (
    e.input.expectedRevision === ctx.revision && e.input.contextHash === ctx.contextHash &&
    e.input.decision === decision && e.input.note === note &&
    sameRiskDecisionList(e.input.riskDecisions, riskDecisions) &&
    e.context.stage === ctx.stage && e.context.status === ctx.status && e.context.policyRevision === ctx.policyRevision
  )
}

export class TicketDecisionController {
  private readonly submitDecision: SubmitDecisionFn
  private readonly createRequestId: () => string
  private readonly isKnownPreCommitRejection?: (error: unknown) => boolean
  private readonly pending = new Map<string, PendingEntry>()
  private readonly usedRequestIds = new Set<string>()

  constructor(options: {
    readonly submitDecision: SubmitDecisionFn
    readonly createRequestId?: () => string
    readonly isKnownPreCommitRejection?: (error: unknown) => boolean
  }) {
    if (!options || typeof options.submitDecision !== 'function') throw new TypeError('必须提供 submitDecision 函数。')
    this.submitDecision = options.submitDecision
    this.createRequestId = options.createRequestId ?? defaultCreateRequestId
    this.isKnownPreCommitRejection = options.isKnownPreCommitRejection
  }

  getPending(scope: TicketDecisionScope): PendingTicketDecision | undefined {
    if (!isScope(scope)) return undefined
    const e = this.pending.get(scopeKey(scope))
    return e ? Object.freeze({
      scope: e.scope, state: e.state, input: e.input, context: e.context, attempts: e.attempts,
      ...(e.lastError !== undefined ? { lastError: e.lastError } : {}),
    }) : undefined
  }

  submit(params: {
    readonly ticket: TicketSnapshot
    readonly decisionContext?: TicketDecisionContext
    readonly decision: Decision
    readonly note?: string
    readonly riskDecisions?: readonly RiskDecisionInput[]
  }): Promise<TicketDecisionResponse> {
    let context: Readonly<TicketDecisionContext>
    let scope: Readonly<TicketDecisionScope>
    const normalizedRisks = normalizeRiskDecisions(params?.riskDecisions)
    try {
      context = validateContext(params?.ticket, params?.decisionContext)
      scope = freezeScope(context)
      const hasRiskReason = Boolean(normalizedRisks?.some(item => item.action === 'reject' || item.action === 'escalate-unresolved'))
      if ((params.decision === 'FAIL' || params.decision === 'INCOMPLETE') && !hasRiskReason && (typeof params.note !== 'string' || !params.note.trim())) {
        throw new TicketDecisionError('INVALID_INPUT', '请填写退回或不通过的理由。', { scope })
      }
      if (!DECISIONS.has(params.decision) || (params.note !== undefined && typeof params.note !== 'string')) {
        throw new TicketDecisionError('INVALID_INPUT', '审批意见或备注格式无效。', { scope })
      }
    } catch (error) {
      return Promise.reject(error)
    }

    const key = scopeKey(scope)
    const existing = this.pending.get(key)
    if (existing) {
      if (!sameIntent(existing, context, params.decision, params.note, normalizedRisks)) {
        return Promise.reject(new TicketDecisionError('PENDING_CONFLICT', '当前工单仍有未完成的审批请求，不能提交不同的审批意见。', { scope, requestId: existing.input.requestId }))
      }
      if (existing.state === 'in-flight' && existing.inFlightPromise) return existing.inFlightPromise
      return Promise.reject(new TicketDecisionError('PENDING_UNRESOLVED', '上一次审批结果未知，请点击重试以重发原请求。', { scope, requestId: existing.input.requestId, cause: existing.lastError }))
    }

    let requestId: string
    try {
      requestId = this.createRequestId()
      if (!isStr(requestId) || requestId.trim().length === 0 || requestId.length > MAX_REQUEST_ID_LEN || this.usedRequestIds.has(requestId)) {
        throw new TicketDecisionError('INVALID_INPUT', '生成的请求编号无效或重复。', { scope })
      }
      this.usedRequestIds.add(requestId)
    } catch (error) {
      return Promise.reject(error)
    }

    const input: Readonly<TicketDecisionInputV2> = Object.freeze({
      ticketId: context.ticketId, requestId, expectedRevision: context.revision, contextHash: context.contextHash,
      decision: params.decision, ...(params.note !== undefined ? { note: params.note } : {}),
      ...(normalizedRisks?.length ? { riskDecisions: [...normalizedRisks] } : {}),
    })
    const entry: PendingEntry = { scopeKey: key, scope, context, input, state: 'in-flight', attempts: 1 }
    this.pending.set(key, entry)
    return this.dispatch(entry)
  }

  retry(scope: TicketDecisionScope): Promise<TicketDecisionResponse> {
    if (!isScope(scope)) return Promise.reject(new TicketDecisionError('INVALID_INPUT', '工单标识不完整，无法重试审批。'))
    const existing = this.pending.get(scopeKey(scope))
    if (!existing) return Promise.reject(new TicketDecisionError('NO_PENDING', '当前没有可重试的待处理审批。', { scope: freezeScope(scope) }))
    if (existing.state === 'in-flight' && existing.inFlightPromise) return existing.inFlightPromise
    existing.attempts += 1
    return this.dispatch(existing)
  }

  private isPreCommitRejection(error: unknown): boolean {
    if (!this.isKnownPreCommitRejection) return false
    try { return Boolean(this.isKnownPreCommitRejection(error)) } catch { return false }
  }

  private dispatch(entry: PendingEntry): Promise<TicketDecisionResponse> {
    entry.state = 'in-flight'
    entry.lastError = undefined
    const promise = this.execute(entry)
    if (entry.state === 'in-flight') entry.inFlightPromise = promise
    return promise
  }

  private async execute(entry: PendingEntry): Promise<TicketDecisionResponse> {
    const failUnknown = (code: 'UNKNOWN_OUTCOME' | 'INVALID_RESPONSE', msg: string, cause?: unknown): never => {
      const err = new TicketDecisionError(code, msg, { scope: entry.scope, requestId: entry.input.requestId, cause })
      entry.state = 'unknown-error'
      entry.inFlightPromise = undefined
      entry.lastError = err
      throw err
    }
    let response: TicketDecisionResponse
    try {
      response = await this.submitDecision(entry.input, entry.scope)
    } catch (error) {
      if (this.isPreCommitRejection(error)) {
        if (this.pending.get(entry.scopeKey) === entry) this.pending.delete(entry.scopeKey)
        throw error
      }
      return failUnknown('UNKNOWN_OUTCOME', '审批提交结果未知，已保留原请求以便重试。', error)
    }
    if (!isValidResponse(response, entry.input, entry.context, entry.scope)) {
      failUnknown('INVALID_RESPONSE', '审批响应校验失败，已保留原请求以便重试。')
    }
    if (this.pending.get(entry.scopeKey) === entry) this.pending.delete(entry.scopeKey)
    return response
  }
}

class RejectedDecision extends Error {}

export class DecisionAccessDenied extends RejectedDecision {
  constructor() {
    super('验收权限已失效，请重新打开任务。')
    this.name = 'DecisionAccessDenied'
  }
}

export function checkDecisionAccess(error: unknown): void {
  if (error && typeof error === 'object' && 'code' in error && error.code === 'superagent/runtime'
    && 'details' in error && error.details && typeof error.details === 'object'
    && 'decisionRejection' in error.details && error.details.decisionRejection === 'DECISION_FORBIDDEN') {
    throw new DecisionAccessDenied()
  }
}

const controllers = new WeakMap<SuperagentApi, TicketDecisionController>()

// Both surfaces share outstanding intents for the same Host connection.
export function decisionController(api: SuperagentApi): TicketDecisionController {
  const existing = controllers.get(api)
  if (existing) return existing
  const controller = new TicketDecisionController({
    isKnownPreCommitRejection: error => error instanceof RejectedDecision,
    async submitDecision(input) {
      if (!api.decideTicketV2) throw new RejectedDecision('当前版本无法验收，请升级工作台。')
      const result = await api.decideTicketV2(input)
      if (result.ok) return result.value
      const error = result.error
      checkDecisionAccess(error)
      if (error.code === 'superagent/runtime' && error.details?.decisionRejection) {
        throw new RejectedDecision(error.message)
      }
      throw error
    },
  })
  controllers.set(api, controller)
  return controller
}

export function sendDecision(
  api: SuperagentApi,
  detail: TicketDetailView,
  decision: Decision,
  note: string,
  replay = false,
  riskDecisions?: readonly RiskDecisionInput[],
) {
  const controller = decisionController(api)
  if (replay) return controller.retry(detail.ticket)
  return controller.submit({ ticket: detail.ticket, decisionContext: detail.decisionContext, decision, note, riskDecisions })
}
