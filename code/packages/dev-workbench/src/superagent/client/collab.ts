/** REQ-003~008 客户端纯投影，不发起请求、不改状态。 */
import type { CSSProperties } from 'react'
import type { AcceptanceItem, PlanRole, PlanStep, ReviewResult, StageName, TaskWorkflow, TicketDetailView, TicketView, WorkflowStats } from '../shared/api.ts'

export const PLAN_ROLE_SHAPE: Record<PlanRole, string> = { execute: 'circle', review: 'diamond', test: 'triangle', deliver: 'square' }

/** 按 dependsOn 拓扑序排列；缺失依赖与环排末尾且保持输入顺序。 */
export function topologicalPlan<T extends { id: string; dependsOn?: string[] }>(steps: readonly T[]): T[] {
  const byId = new Map(steps.map(step => [step.id, step]))
  const invalid = new Set<string>()
  const mark = (step: T, stack: Set<string>): void => {
    if (invalid.has(step.id)) return
    if (stack.has(step.id)) { invalid.add(step.id); return }
    stack.add(step.id)
    for (const dep of step.dependsOn ?? []) {
      const parent = byId.get(dep)
      if (!parent) invalid.add(step.id)
      else mark(parent, stack)
    }
    stack.delete(step.id)
  }
  for (const step of steps) mark(step, new Set())
  // 环上所有步骤都标为异常：从任一成员出发都能回到自己。
  for (const step of steps) {
    if ((step.dependsOn ?? []).some(dep => invalid.has(dep))) invalid.add(step.id)
  }
  const done = new Set<string>()
  const visiting = new Set<string>()
  const ordered: T[] = []
  const visit = (step: T): void => {
    if (done.has(step.id) || visiting.has(step.id) || invalid.has(step.id)) return
    visiting.add(step.id)
    for (const dep of step.dependsOn ?? []) {
      const parent = byId.get(dep)
      if (parent && !invalid.has(parent.id)) visit(parent)
    }
    visiting.delete(step.id)
    done.add(step.id)
    ordered.push(step)
  }
  for (const step of steps) visit(step)
  return [...ordered, ...steps.filter(step => invalid.has(step.id))]
}

export function topologicalPending(plan: readonly PlanStep[], limit = 3): PlanStep[] {
  return topologicalPlan(plan).filter(step => step.status === 'PENDING').slice(0, limit)
}

/** 文案节流：同一文案不重置；变化时未满 minMs 保持旧值。 */
export function throttleStatusText(previous: string | undefined, next: string, now: number, lastChangedAt: number, minMs = 800): { text: string; changedAt: number } {
  if (previous === next) return { text: next, changedAt: lastChangedAt }
  if (now - lastChangedAt < minMs) return { text: previous ?? next, changedAt: lastChangedAt }
  return { text: next, changedAt: now }
}

export function planRoleOf(step: PlanStep): PlanRole {
  if (step.role) return step.role
  return step.stage === 'testing' ? 'test' : step.stage === 'delivery' ? 'deliver' : 'execute'
}

export function isStepBlocked(step: PlanStep, byId: ReadonlyMap<string, PlanStep>): boolean {
  return (step.dependsOn ?? []).some(id => byId.get(id)?.status !== 'PASSED')
}

export interface AcceptanceCount { met: number; unmet: number; pending: number; total: number }

export function acceptanceCount(items: readonly AcceptanceItem[]): AcceptanceCount {
  let met = 0, unmet = 0, pending = 0
  for (const item of items) {
    if (item.status === 'met') met++
    else if (item.status === 'unmet') unmet++
    else pending++
  }
  return { met, unmet, pending, total: items.length }
}

export function coverageText(count: AcceptanceCount): string {
  return `${count.met}/${count.total}`
}

const STAGE_ORDER: StageName[] = ['analysis', 'requirements', 'design', 'development', 'testing', 'delivery']
export function stageIndex(stage: StageName): number {
  const index = STAGE_ORDER.indexOf(stage)
  return index < 0 ? STAGE_ORDER.length : index
}

/** REQ-003 三时态；覆盖与结论均标注 Ticket 级。 */
export interface NarrativeView {
  upcoming: PlanStep[]
  doing: { actor?: string; lastEvent?: string; elapsedMs?: number }
  done?: { stage: string; coverage: string; decision?: string }
}

export function narrativeOf(task: TaskWorkflow, now = Date.now()): NarrativeView {
  const current = task.nodes.find(node => node.kind === 'stage' && node.stage === task.currentStage && node.metrics?.durationMs)
  const elapsed = current?.metrics?.durationMs !== undefined
    ? Math.max(0, now - (Date.parse(task.updatedAt) || now)) + current.metrics.durationMs
    : undefined
  const passed = [...task.ticket.stages].reverse().find(stage => stage.status === 'PASSED')
  const count = acceptanceCount(task.ticket.acceptance)
  return {
    upcoming: topologicalPending(task.ticket.plan),
    doing: { actor: task.nodes.find(node => node.activeRoleLabel)?.activeRoleLabel ?? task.nodes.find(node => node.kind === 'stage')?.roleLabel, lastEvent: task.lastEvent?.message, elapsedMs: elapsed },
    ...(passed ? { done: { stage: String(passed.name), coverage: coverageText(count), decision: task.ticket.latestDecision } } : {}),
  }
}

export interface DeliveryCard {
  stage: StageName
  executor?: string
  reviewer?: string
  duration?: number
  attempt?: number
  messages?: number
  toolCalls?: number
  artifacts: TicketView['links']
  coverage: AcceptanceCount
  acceptance: AcceptanceItem[]
  review?: { result: ReviewResult; summary: string }
  integrationCoverage?: string
}

/** REQ-005：阶段结论取该阶段最近 ReviewView.result，不取 Ticket.latestDecision。 */
export function deliveryCardsOf(task: TaskWorkflow, detail?: TicketDetailView): DeliveryCard[] {
  const reviews = [...(detail?.reviews ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  return task.ticket.stages.filter(stage => stage.status === 'PASSED').map(stage => {
    const node = task.nodes.find(item => item.kind === 'stage' && item.stage === stage.name)
    const review = reviews.find(item => item.stage === stage.name)
    const integration = reviews.find(item => item.targetKind === 'integration' && item.coverage?.length)
    return {
      stage: stage.name,
      executor: node?.agentName ?? node?.attempts?.find(a => a.role !== 'review')?.agentName,
      reviewer: node?.attempts?.find(a => a.status === 'SUCCEEDED')?.agentName,
      duration: node?.metrics?.durationMs,
      attempt: node?.attempt,
      messages: node?.metrics?.messages,
      toolCalls: node?.metrics?.toolCalls,
      artifacts: node?.artifacts ?? [],
      coverage: acceptanceCount(task.ticket.acceptance),
      acceptance: task.ticket.acceptance,
      ...(review ? { review: { result: review.result, summary: review.summary } } : {}),
      ...(integration?.coverage ? { integrationCoverage: `${integration.coverage.filter(item => item.status === 'covered').length}/${integration.coverage.length}` } : {}),
    }
  })
}

/** REQ-006：等待态纳入判定与近似等待时长。 */
export const WAITING_PENDING = new Set(['start', 'approval', 'review', 'human'])
export const TIMEOUT_MS = 24 * 60 * 60 * 1000

export function isPendingTicket(ticket: TicketView, pendingApprovals = 0): boolean {
  return (ticket.waitingOn !== undefined && WAITING_PENDING.has(ticket.waitingOn)) || pendingApprovals > 0
}

export function waitingInfo(ticket: TicketView, now: number, timeoutMs = TIMEOUT_MS): { minutes: number | null; overdue: boolean; hours?: number } {
  const at = Date.parse(ticket.updatedAt)
  if (!Number.isFinite(at) || at > now) return { minutes: null, overdue: false }
  const minutes = Math.floor((now - at) / 60000)
  const overdue = now - at > timeoutMs
  return { minutes, overdue, ...(overdue ? { hours: Math.floor((now - at) / 3600000) } : {}) }
}

/** REQ-008：时间范围与按比例定位，missing 时间退化为等距。 */
export interface TimeRange { min: number; max: number }
export function timelineRange(items: readonly { at: string }[]): TimeRange | undefined {
  const times = items.map(item => Date.parse(item.at)).filter(Number.isFinite)
  if (!times.length) return undefined
  return { min: Math.min(...times), max: Math.max(...times) }
}

export function timelinePointOf<T extends { at: string }>(item: T, range: TimeRange | undefined, trackWidth: number, index: number, minGap = 4, previousLeft?: number): CSSProperties {
  const at = Date.parse(item.at)
  const left = range && range.max > range.min && Number.isFinite(at)
    ? ((at - range.min) / (range.max - range.min)) * trackWidth
    : previousLeft === undefined ? index * (minGap + 12) : previousLeft + minGap
  const clamped = previousLeft === undefined ? left : Math.max(left, previousLeft + minGap)
  return { left: Math.max(0, clamped) }
}

export function timelineDefaultOpen(stats: WorkflowStats): boolean {
  return stats.participantAgents > 1 || stats.stagesTotal > 2
}
