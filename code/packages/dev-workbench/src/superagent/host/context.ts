import { createHash } from 'node:crypto'
import { TASK_KIND_LABELS } from '../../shared/task-labels.js'
import type {
  ContextRequirement, ContextStatus, EvalGate, ImportedStage, NextAction, ReviewDispatchMode, StageName,
  TaskContextView, TaskOrigin, TicketLink,
} from '../shared/api.ts'
import { stepReviewTarget } from './agents.ts'
import { testingStepPurpose } from './testing-step.ts'
import { nextPendingStep } from './plan.ts'
import type { TicketRecord } from './schema.ts'
import type { WorkbenchAsset } from './workbench.ts'

export const STAGE_LABELS: Record<StageName, string> = {
  analysis: '分析',
  requirements: '需求',
  design: '方案',
  development: '开发',
  testing: '测试',
  delivery: '交付',
}

export const STAGE_ROLES: Record<StageName, { role: string; label: string }> = {
  analysis: { role: 'product', label: '产品/分析' },
  requirements: { role: 'product', label: '产品' },
  design: { role: 'architect', label: '方案/架构' },
  development: { role: 'developer', label: '开发' },
  testing: { role: 'tester', label: '测试' },
  delivery: { role: 'tester', label: '交付' },
}

export function stageLabel(stage: StageName): string {
  return STAGE_LABELS[stage] ?? stage
}

export function shortHash(input: string): string {
  return createHash('sha256').update(input).digest('hex').slice(0, 16)
}

export function importedStagesFor(origin: TaskOrigin, snapshotAt = new Date().toISOString(), extraStage?: StageName): ImportedStage[] {
  const stages: StageName[] = origin.kind === 'proposal'
    ? ['analysis', 'requirements', 'design']
    : origin.kind === 'requirement'
      ? ['analysis', 'requirements']
      : ['analysis']
  if (extraStage && !stages.includes(extraStage)) stages.push(extraStage)
  return stages.map(stage => ({
    stage,
    source: origin,
    artifactIds: [`${origin.kind}:${origin.id}`],
    snapshotAt,
    summary: `已导入${stageLabel(stage)}上下文：${origin.title}`,
  }))
}

/** 挂载后只缺刷新来源快照时，应自动刷新而不是继续 BLOCKED。 */
export function attachNeedsRefresh(context: TaskContextView): boolean {
  return !context.canContinue && context.missing.length === 0 && context.stale.length > 0
}

export function mergeImportedStages(existing: ImportedStage[] | undefined, incoming: ImportedStage[]): ImportedStage[] {
  const byStage = new Map<StageName, ImportedStage>()
  for (const item of existing ?? []) byStage.set(item.stage, item)
  for (const item of incoming) byStage.set(item.stage, item)
  return [...byStage.values()].sort((left, right) => stageOrder(left.stage) - stageOrder(right.stage))
}

export function stageOrder(stage: StageName): number {
  return ['analysis', 'requirements', 'design', 'development', 'testing', 'delivery'].indexOf(stage)
}

export function stageAfterImported(ticket: TicketRecord): StageName {
  const imported = new Set((ticket.importedStages ?? []).map(item => item.stage))
  const passed = new Set(ticket.stages.filter(item => item.status === 'PASSED').map(item => item.name))
  const next = ticket.stages.find(item => !imported.has(item.name) && !passed.has(item.name))
  return next?.name ?? ticket.stage
}

export function originSummary(kind: TaskOrigin['kind'], title: string, detail: string): string {
  const body = detail.trim().replace(/\s+/g, ' ')
  return `${title}${body ? `：${body.slice(0, 320)}` : ''}`.slice(0, 480)
}

function sourceRow(origin: TaskOrigin, assets: WorkbenchAsset | undefined): { updatedAt?: string; exists: boolean } {
  if (!assets || (origin.kind !== 'requirement' && origin.kind !== 'proposal')) return { exists: true }
  if (origin.kind === 'requirement') {
    const row = assets.requirements?.find(item => item.requirementId === origin.id)
    return row ? { updatedAt: row.updatedAt, exists: true } : { exists: false }
  }
  const row = assets.proposals?.find(item => item.proposalId === origin.id)
  return row ? { updatedAt: row.updatedAt, exists: true } : { exists: false }
}

/** Pure context computation; assets are optional so a read path never waits on the workbench. */
export function contextOf(ticket: TicketRecord, assets?: WorkbenchAsset): TaskContextView {
  const origin = ticket.origin
  const imported = ticket.importedStages ?? []
  const links: TicketLink[] = ticket.links ?? []
  const passed = new Set(ticket.stages.filter(item => item.status === 'PASSED').map(item => item.name))
  const importedStages = new Set(imported.map(item => item.stage))

  const hasRequirement = origin?.kind === 'requirement'
    || importedStages.has('requirements')
    || links.some(link => link.kind === 'requirement')
    || passed.has('requirements')
  const hasDesign = origin?.kind === 'proposal'
    || importedStages.has('design')
    || links.some(link => link.kind === 'proposal')
    || passed.has('design')
  const hasDevelopment = importedStages.has('development') || passed.has('development')
  const hasTesting = links.some(link => link.kind === 'run') || passed.has('testing')

  const requirements: ContextRequirement[] = []
  const need = (stage: StageName, label: string, provided: boolean, detail: string) =>
    requirements.push({ stage, label, provided, stale: false, detail })
  if (['design', 'development', 'testing', 'delivery'].includes(ticket.stage)) {
    need('requirements', '需求上下文', hasRequirement, hasRequirement ? '已有需求/PRD 可续接' : '缺少已确认的需求或 PRD')
  }
  const standaloneCaseDesign=ticket.kind==='test-design' && ticket.stage==='testing' && ticket.plan.some(step=>testingStepPurpose(ticket,step.id)==='prepare')
    && ticket.plan.filter(step=>step.stage==='testing'&&step.role!=='review').length===1
  if (['development', 'testing', 'delivery'].includes(ticket.stage) && !standaloneCaseDesign) {
    need('design', '方案上下文', hasDesign, hasDesign ? '已有技术方案可续接' : '缺少技术方案')
  }
  if (['testing', 'delivery'].includes(ticket.stage) && !standaloneCaseDesign) {
    need('development', '开发交付', hasDevelopment, hasDevelopment ? '开发阶段已通过' : '缺少开发交付与变更说明')
  }
  if (ticket.stage === 'delivery') {
    need('testing', '测试证据', hasTesting, hasTesting ? '已有测试证据或正式运行' : '缺少测试证据或正式运行')
  }

  const missing = requirements.filter(item => !item.provided).map(item => item.label)
  const stale: string[] = []
  if (origin && (origin.kind === 'requirement' || origin.kind === 'proposal')) {
    const source = sourceRow(origin, assets)
    if (!source.exists) {
      stale.push(`${STAGE_LABELS[ticket.stage]}来源已不存在`)
    } else if (origin.updatedAt && source.updatedAt && origin.updatedAt !== source.updatedAt) {
      stale.push('来源资产已更新，快照过期')
    }
  }
  for (const item of requirements) {
    if (stale.length && item.provided) item.stale = true
  }

  const status: ContextStatus = missing.length > 0 ? 'missing' : stale.length > 0 ? 'stale' : 'complete'
  return {
    status,
    origin,
    importedStages: imported,
    requirements,
    missing,
    stale,
    canContinue: missing.length === 0 && stale.length === 0,
  }
}

/**
 * 「验收分析」会把工作类型读成阶段名。入口已经声明了 kind 的任务，用类型名做主宾，
 * 只有拿不到专属类型时才退回阶段名。requirement / bug 之类跨阶段的工作仍按阶段称呼。
 */
const KIND_SUBJECT: Record<string, string> = {
  change: '变更分析',
  'test-design': '测试设计',
  'test-run': '测试执行',
  automation: '自动化测试',
}

/** 历史票据把 `Error: ` 写进 blockedReason；下一步提示展示前统一去掉运行时前缀。 */
function cleanFailure(value?: string): string { return (value || '').trim().replace(/(^|：)\s*Error:\s*/gi, '$1') }

/** Keep the board workflow title and next action summary in the same vocabulary. */
export function taskFlowLabel(kind: string): string {
  if (kind === 'requirement') return '研发流程'
  if (kind === 'bug' || kind === 'defect') return '缺陷修复流程'
  if (kind === 'analysis') return '分析流程'
  return Object.prototype.hasOwnProperty.call(TASK_KIND_LABELS, kind) ? `${TASK_KIND_LABELS[kind]}流程` : '任务流程'
}
export function nextActionFor(
  ticket: TicketRecord,
  context: TaskContextView,
  options: { pendingApprovals?: number; gate?: EvalGate; reviewMode?: ReviewDispatchMode } = {},
): NextAction {
  const stage = stageLabel(ticket.stage)
  const flow = `${taskFlowLabel(ticket.kind)} · 当前阶段 ${stage}`
  const pending = options.pendingApprovals ?? 0
  if (ticket.queuedAt && ticket.queuedRetry && !pending) {
    return { kind: 'wait', label: '重试排队中', detail: '等待槽位后续接原 Assignment，不创建新的分派' }
  }
  if (ticket.status === 'COMPLETED') return { kind: 'none', label: '已完成', detail: '任务已完成，阶段执行记录已保留' }
  if (ticket.status === 'FAILED') return { kind: 'none', label: '已失败，需新建任务', detail: '任务已失败，需新建任务后继续' }
  if (ticket.status === 'CANCELLED') return { kind: 'none', label: '已取消', detail: '任务已取消，已停止阶段不会再派发新执行' }
  // PAUSED 只有一个合法动作：resumeTicket 把状态改回 READY。用 continue 会把看板
  // 送进 continueTicket，而它只接受 READY，用户看到的是「不能继续」。
  if (ticket.status === 'PAUSED') return { kind: 'resume', label: '恢复任务', detail: flow }
  if (ticket.status === 'BLOCKED' && ticket.quarantine?.state === 'quarantined') {
    return { kind: 'wait', label: '待确认旧执行已停止', detail: '已保留原执行目录。确认旧执行停止前，不启动新 Worker。' }
  }
  if (ticket.status === 'BLOCKED') {
    if (!context.canContinue) {
      return {
        kind: 'provide-context',
        label: '补充上下文并继续',
        detail: [...context.missing, ...context.stale].join('；') || flow,
      }
    }
    if (pending > 0) return { kind: 'approve', label: `等待审批（${pending}）`, detail: flow }
    return { kind: 'retry', label: `重试${stage}`, detail: cleanFailure(ticket.blockedReason) || flow }
  }
  if (ticket.status === 'REVIEW') {
    if (pending > 0) return { kind: 'approve', label: `等待审批（${pending}）`, detail: flow }
    const nextStep = nextPendingStep(ticket)
    if (nextStep?.role === 'review' && (ticket.queuedAt || ticket.reviewDispatchRequestedAt)) {
      const targetKind = stepReviewTarget(nextStep)
      const subject = targetKind === 'code' ? '代码' : targetKind === 'integration' ? '交付' : '需求'
      return {
        kind: 'wait',
        label: `${subject}独立审核已排队`,
        detail: '等待 Worker 槽位；启动审核不代表审核通过或最终验收',
        targetKind,
      }
    }
    if (options.gate === 'PASS') {
      if (nextStep?.role === 'review' && nextStep.stage === ticket.stage) {
        const targetKind = stepReviewTarget(nextStep)
        const subject = targetKind === 'code' ? '代码' : targetKind === 'integration' ? '交付' : '需求'
        const resumed = targetKind === 'code' && ticket.latestEvalId?.startsWith('eval-recheck-')
        return options.reviewMode === 'manual' || resumed
          ? { kind: 'start-review', label: `启动${subject}独立审核`, detail: '先派发 Reviewer；审核通过之后才能验收阶段', targetKind }
          : { kind: 'wait', label: `等待${subject}独立审核`, detail: '开发交付的复核不等于独立审核；审核尚未完成，不能验收阶段', targetKind }
      }
      if (nextStep?.stage === 'testing' && testingStepPurpose(ticket, ticket.activeStepId) === 'prepare') {
        return { kind: 'continue', label: `继续：${nextStep.title}`, detail: '只完成了当前测试准备步骤，尚未通过正式测试。' }
      }
      if (nextStep?.stage === 'development' && (nextStep.role ?? 'execute') === 'execute' && nextStep.engineeringMode === 'deep') {
        return { kind: 'continue', label: '继续深度审视', detail: '显式审视步骤需要独立执行证据，不能由前序汇报代替' }
      }
      return { kind: 'review', label: `验收${KIND_SUBJECT[ticket.kind] ?? stage}`, detail: '验收通过后进入下一阶段' }
    }
    return { kind: 'retry', label: `重试${stage}`, detail: '最近一次 Eval 未通过' }
  }
  if (ticket.status === 'READY') {
    const nextStep = nextPendingStep(ticket)
    if (nextStep?.role === 'review' && options.reviewMode === 'manual') {
      const targetKind = stepReviewTarget(nextStep)
      const subject = targetKind === 'code' ? '代码' : targetKind === 'integration' ? '交付' : '需求'
      if (ticket.queuedAt || ticket.reviewDispatchRequestedAt) {
        return {
          kind: 'wait',
          label: `${subject}独立审核已排队`,
          detail: '等待 Worker 槽位；启动审核不代表审核通过或最终验收',
          targetKind,
        }
      }
      return {
        kind: 'start-review',
        label: `启动${subject}独立审核`,
        detail: '审核节点始终保留；启动只负责派发 Reviewer，不代表审核通过或最终验收',
        targetKind,
      }
    }
    if (!context.canContinue) {
      return {
        kind: 'provide-context',
        label: '补充上下文并继续',
        detail: [...context.missing, ...context.stale].join('；') || flow,
      }
    }
    if (ticket.queuedAt) return { kind: 'wait', label: '等待执行槽位', detail: '任务已排队，槽位释放后自动派发，无需重复启动。' }
    return { kind: 'start', label: `开始${stage}`, detail: flow }
  }
  if (ticket.status === 'CREATED') return { kind: 'wait', label: '补充计划后再启动', detail: flow }
  return { kind: 'wait', label: '执行中', detail: flow }
}
