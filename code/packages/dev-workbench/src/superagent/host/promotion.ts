import type { EvalRecord, ReviewRecord, TicketRecord } from './schema.ts'

/** 代码审核中会阻断发布的问题级别。 */
export const BLOCKING_SEVERITIES = ['BLOCKER', 'CRITICAL', 'MAJOR'] as const

export interface PromotionInput {
  ticket: TicketRecord
  eval?: EvalRecord
  reviews: ReviewRecord[]
  /** 当前仓库 HEAD；读取不到时按“无法确认版本一致”处理。 */
  head?: string
  /** 动作名，用于生成可读的拒绝原因（推送/合并）。 */
  action: string
}

/**
 * 推送与合并前的确定性检查：只认当前版本的验收通过与绑定同一 Commit 的代码审核。
 * 旧验收/旧审核一律视为证据不足，避免拿历史通过结果证明新代码。
 */
export function promotionBlockers(input: PromotionInput): string[] {
  const blockers: string[] = []
  const { ticket, eval: evalRecord, reviews, head, action } = input

  if (!evalRecord) {
    blockers.push(`当前版本还没有验收结论，不能${action}`)
  } else if (evalRecord.gate !== 'PASS') {
    blockers.push(`最近一次验收结论是 ${evalRecord.gate}，不能${action}`)
  } else if (evalRecord.commit && head && evalRecord.commit !== head) {
    blockers.push(`验收对应提交 ${evalRecord.commit}，与当前 HEAD ${head} 不一致，需要重新审核并验收`)
  }

  const reviewStep = ticket.plan.some(step => step.stage === 'development' && step.role === 'review' && step.status !== 'SKIPPED')
  if (reviewStep) {
    const review = [...reviews]
      .filter(item => item.targetKind === 'code')
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0]
    if (!review) {
      blockers.push('缺少代码审核记录，不能合并')
    } else if (review.result !== 'PASS') {
      blockers.push(`代码审核结论是 ${review.result}，不能合并`)
    } else {
      const blocking = review.findings.filter(item => (BLOCKING_SEVERITIES as readonly string[]).includes(item.severity))
      if (blocking.length > 0) {
        blockers.push(`代码审核仍有 ${blocking.length} 个阻断问题：${blocking.map(item => item.id).join(', ')}`)
      }
      if (head && review.commit !== head) {
        blockers.push(`代码审核绑定提交 ${review.commit ?? '（空）'}，与当前 HEAD ${head} 不一致，需要重新审核`)
      }
    }
  }

  // 交付汇总审核：必须 PASS、绑定同一 Commit，且 AC 覆盖矩阵覆盖全部验收标准，才允许推送/合并。
  const integrationStep = ticket.plan.some(step => step.role === 'review' && step.reviewTarget === 'integration' && step.status !== 'SKIPPED')
  if (!integrationStep) return blockers

  const integration = [...reviews]
    .filter(item => item.targetKind === 'integration')
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0]
  if (!integration) {
    blockers.push(`缺少交付汇总审核记录，不能${action}`)
    return blockers
  }
  if (integration.result !== 'PASS') {
    blockers.push(`交付汇总审核结论是 ${integration.result}，不能${action}`)
    return blockers
  }
  const blocking = integration.findings.filter(item => (BLOCKING_SEVERITIES as readonly string[]).includes(item.severity))
  if (blocking.length > 0) {
    blockers.push(`交付汇总审核仍有 ${blocking.length} 个阻断问题：${blocking.map(item => item.id).join(', ')}`)
  }
  if (head && integration.commit !== head) {
    blockers.push(`交付汇总审核绑定提交 ${integration.commit ?? '（空）'}，与当前 HEAD ${head} 不一致，需要重新审核`)
  }
  const covered = new Set((integration.coverage ?? []).filter(item => item.status === 'covered').map(item => item.acId))
  const uncovered = ticket.acceptance.filter(item => !covered.has(item.acId))
  if (uncovered.length > 0) {
    blockers.push(`交付汇总审核还有 ${uncovered.length} 条验收标准没有覆盖证据：${uncovered.map(item => item.acId).join(', ')}`)
  }
  return blockers
}
