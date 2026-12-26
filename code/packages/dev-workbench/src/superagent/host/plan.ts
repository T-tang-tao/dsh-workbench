/**
 * Plan and review helpers that only depend on a Ticket record and its reviews.
 *
 * They used to live inside SuperagentService; keeping them here makes the
 * state machine readable and lets tests exercise the rules without a service.
 */
import type { PlanRole, PlanStep, ProjectPolicy, ReviewTargetKind, StageName } from '../shared/api.ts'
import { STAGE_AGENT, stepReviewTarget } from './agents.ts'
import { findingsFingerprint } from './autonomy.ts'
import { assertDevelopmentReviewMode, isDeepDevelopmentStep } from './engineering-mode.ts'
import { reviewTargetFor } from './agents.ts'
import type { ReviewTarget } from './eval.ts'
import type { AssignmentRecord, ReviewRecord, TicketRecord } from './schema.ts'

import { REVIEW_INSTRUCTION } from './reviewPrompts.ts'

const MAX_EVIDENCE_NOTE = 400

export { REVIEW_INSTRUCTION }

/** 当前阶段审核步骤的审核对象；没有审核步骤时退回阶段推导。 */
export function activeReviewTarget(ticket: TicketRecord): ReviewTargetKind {
  const step = stageSteps(ticket).find(item => item.role === 'review')
  return step ? stepReviewTarget(step) : reviewTargetFor(ticket.stage)
}

export function normalizePlan(steps: PlanStep[], goal: string, fallbackAgentId?: string): PlanStep[] {
  return (steps ?? []).map((step, index) => {
    const role: PlanRole = step.role ?? 'execute'
    assertDevelopmentReviewMode(step)
    const target = stepReviewTarget(step)
    const agentId = step.agentId
      || (role === 'review'
        ? (target === 'requirement' ? 'agent-requirement-reviewer' : 'agent-code-reviewer')
        : STAGE_AGENT[step.stage])
      || fallbackAgentId
      || 'agent-developer'
    return {
      id: step.id || `step-${index + 1}`,
      title: step.title || step.instruction.slice(0, 60) || `执行步骤 ${index + 1}`,
      stage: step.stage,
      agentId,
      instruction: step.instruction || (role === 'review' ? REVIEW_INSTRUCTION[target] : goal),
      role,
      reviewTarget: step.reviewTarget,
      ...(step.engineeringMode ? { engineeringMode: step.engineeringMode } : {}),
      status: step.status ?? 'PENDING',
      dependsOn: step.dependsOn,
    }
  })
}

/** New plans must be executable in the current sequential dispatcher; old snapshots remain readable. */
export function assertPlanDependencies(plan: readonly PlanStep[], stages: readonly StageName[]): void {
  const stageOrder = new Map(stages.map((stage, index) => [stage, index]))
  const position = new Map<string, { stage: number | undefined; index: number }>()
  plan.forEach((step, index) => {
    if (position.has(step.id)) throw new Error(`计划步骤 ID 重复：${step.id}`)
    position.set(step.id, { stage: stageOrder.get(step.stage), index })
  })
  for (const step of plan) {
    const current = position.get(step.id)!
    if (isDeepDevelopmentStep(step) && !plan.slice(current.index + 1).some(item =>
      item.stage === 'development' && item.role === 'review' && stepReviewTarget(item) === 'code')) {
      throw new Error(`深度工程审视步骤 ${step.id} 后必须有独立代码审核`)
    }
    for (const dependencyId of step.dependsOn ?? []) {
      const dep = position.get(dependencyId)
      if (!dep) throw new Error(`计划步骤 ${step.id} 的前置步骤不存在：${dependencyId}`)
      if (dep.stage === undefined || current.stage === undefined
        || dep.stage > current.stage || (dep.stage === current.stage && dep.index >= current.index)) {
        throw new Error(`计划步骤 ${step.id} 的前置步骤必须在实际派发顺序之前：${dependencyId}`)
      }
    }
  }
}

const STARTED_PLAN_STATUSES = new Set(['RUNNING', 'PASSED', 'FAILED'])

/**
 * Independent review nodes are permanent. Project policy only chooses when
 * the Host dispatches them, never whether the plan contains them.
 */
export function applyReviewPolicy(
  plan: PlanStep[],
  _policy: ProjectPolicy,
  onlyUnstarted = false,
): { plan: PlanStep[]; changed: boolean } {
  const result = [...plan]
  let changed = false

  for (const stage of ['requirements', 'development'] as const) {
    const stagePlan = result.filter(step => step.stage === stage)
    if (stagePlan.some(step => step.role === 'review')) continue
    if (onlyUnstarted && stagePlan.some(step => STARTED_PLAN_STATUSES.has(step.status ?? 'PENDING'))) continue

    const lastStageIndex = result.reduce((index, step, current) => step.stage === stage ? current : index, -1)
    if (lastStageIndex < 0) continue
    const dependency = stagePlan.at(-1)?.id
    const target = stage === 'requirements' ? 'requirement' : 'code'
    const baseId = `step-${stage}-review`
    let id = baseId
    for (let suffix = 2; result.some(step => step.id === id); suffix += 1) id = `${baseId}-${suffix}`

    result.splice(lastStageIndex + 1, 0, {
      id,
      title: stage === 'requirements' ? '需求审核' : '代码审核',
      stage,
      agentId: stage === 'requirements' ? 'agent-requirement-reviewer' : 'agent-code-reviewer',
      instruction: REVIEW_INSTRUCTION[target],
      role: 'review',
      status: 'PENDING',
      ...(dependency ? { dependsOn: [dependency] } : {}),
    })
    changed = true
  }

  return { plan: result, changed }
}

/** Check the step that is about to be dispatched, not whichever step happens to be active. */
export function reviewDispatchGate(step: PlanStep | undefined, policy: ProjectPolicy): string | undefined {
  if (step?.role !== 'review') return undefined
  const target = stepReviewTarget(step)
  if (target === 'requirement') {
    return policy.requirementReviewMode === 'manual' ? '需求独立审核：请人工启动独立审核' : undefined
  }
  if (target === 'code' || target === 'integration') {
    return policy.codeReviewMode === 'manual' ? '代码独立审核：请人工启动独立审核' : undefined
  }
  return undefined
}

export function stageSteps(ticket: TicketRecord): PlanStep[] {
  return ticket.plan.filter(step => step.stage === ticket.stage)
}

/** 当前阶段活跃步骤：优先 activeStepId，其次第一个未完成步骤。 */
export function currentStep(ticket: TicketRecord): PlanStep | undefined {
  const steps = stageSteps(ticket)
  if (ticket.activeStepId) {
    const active = steps.find(step => step.id === ticket.activeStepId)
    if (active) return active
  }
  return steps.find(step => step.status !== 'PASSED' && step.status !== 'SKIPPED')
}

/** Retry budget is local to the current execution step, not the global dispatch sequence.
 * Historical sessions remain authoritative across reassignments and Host restarts.
 * Legacy records without a step are conservatively counted in their stage. */
export function stepAttemptCount(ticket: TicketRecord, assignments: AssignmentRecord[]): number {
  if (!assignments.length) return ticket.attempt // legacy records without execution history
  const step = currentStep(ticket)
  return assignments.filter(item => item.stage === ticket.stage && (!step || !item.stepId || item.stepId === step.id))
    .reduce((count, item) => count + Math.max(1, new Set([...item.sessionIds, ...(item.currentSessionId ? [item.currentSessionId] : [])]).size), 0)
}

export function nextPendingStep(ticket: TicketRecord): PlanStep | undefined {
  return stageSteps(ticket).find(step => step.status === 'PENDING' || step.status === 'FAILED')
}

/** 只统计当前阶段的审核轮次，避免跨阶段累计把返工次数算爆。 */
export function reviewRetries(reviews: ReviewRecord[], ticket: TicketRecord, target: ReviewTarget): number {
  return reviews
    .filter(review => review.targetKind === target && review.stage === ticket.stage && review.result !== 'PASS')
    .length
}

/**
 * 连续两轮 NEEDS_FIX 的阻断问题指纹完全相同：说明这一轮返工没有改动被指出的内容，
 * 再派发一次执行只会重复劳动，直接停下等人工。
 */
export function repeatedFindings(reviews: ReviewRecord[], ticket: TicketRecord, target: ReviewTarget): boolean {
  const failed = reviews
    .filter(item => item.targetKind === target && item.stage === ticket.stage && item.result === 'NEEDS_FIX')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  if (failed.length < 2) return false
  const [latest, previous] = failed
  const fingerprint = findingsFingerprint(latest.findings)
  return fingerprint !== '' && fingerprint === findingsFingerprint(previous.findings)
}

export function reviewOutcome(
  reviews: ReviewRecord[],
  ticket: TicketRecord,
  head?: string,
  testAssetReview?: { revision?: string; requiresCommit: boolean },
): 'PASS' | 'NEEDS_FIX' | 'BLOCKED' | 'STALE' | 'MISSING' | undefined {
  const reviewStep = stageSteps(ticket).find(step => step.role === 'review')
  if (!reviewStep) return undefined
  const target = stepReviewTarget(reviewStep)
  const review = reviews
    .filter(item => item.targetKind === target && item.stage === ticket.stage)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
  if (!review) return 'MISSING'
  if (review.result === 'NEEDS_FIX') return 'NEEDS_FIX'
  if (review.result === 'BLOCKED') return 'BLOCKED'
  if (target === 'code') {
    if (testAssetReview && (!testAssetReview.revision || review.artifactRevision !== testAssetReview.revision)) return 'STALE'
    if (testAssetReview?.requiresCommit !== false && (!review.commit || !head || review.commit !== head)) return 'STALE'
    const blocking = review.findings.filter(item => ['BLOCKER', 'CRITICAL', 'MAJOR'].includes(item.severity))
    if (blocking.length > 0) return 'NEEDS_FIX'
  }
  // 汇总审核绑定当时的 HEAD：交付后在旧提交上做的汇总审核不能放行。
  if (target === 'integration' && (head ? review.commit !== head : review.commit || !review.artifactRevision)) return 'STALE'
  return 'PASS'
}

/** 最近一轮未通过审核的阻断问题摘要，用于返工指令。 */
export function reviewFindingsBrief(reviews: ReviewRecord[], ticket: TicketRecord): string {
  const target = activeReviewTarget(ticket)
  const review = reviews
    .filter(item => item.targetKind === target && item.stage === ticket.stage && item.result !== 'PASS')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
  if (!review) return ''
  const findings = review.findings
    .filter(item => ['BLOCKER', 'CRITICAL', 'MAJOR'].includes(item.severity))
    .map(item => `[${item.severity}/${item.category}] ${item.file ? `${item.file}${item.line ? `:${item.line}` : ''} ` : ''}${item.problem}`)
    .slice(0, 8)
  return [review.summary, ...findings].filter(Boolean).join('；').slice(0, MAX_EVIDENCE_NOTE * 2)
}
