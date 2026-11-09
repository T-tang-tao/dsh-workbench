import type { AssignmentRecord, EvalRecord, ReportRecord, ReviewRecord, SessionRecord, TicketRecord } from './schema.ts'

export interface RunEvidence {
  archiveComplete: boolean
  effectivePass: boolean
  taskId: string
}

export type ReviewTarget = 'requirement' | 'code' | 'integration'

export interface EvalInput {
  ticket: TicketRecord
  assignment?: AssignmentRecord
  report?: ReportRecord
  session?: SessionRecord
  pendingApproval: boolean
  policyVersion: number
  expectedPolicyVersion: number
  runs: RunEvidence[]
  deliverableAssets?: { assetKind?: string; assetId?: string }[]
  reviews?: ReviewRecord[]
  /** 本阶段计划要求哪些审核；为空表示不做审核门禁（兼容旧任务）。 */
  requiredReviews?: ReviewTarget[]
  /** 当前仓库 HEAD，用于校验代码审核是否绑定最新提交。 */
  headCommit?: string
}

export interface EvalResult {
  gate: EvalRecord['gate']
  checks: EvalRecord['checks']
  summary: string
}

const TEST_CLAIM = /测试|用例|回归|正式运行|test/i
const RUN_LOCATOR = /^run:([A-Za-z0-9._-]+)$/

/**
 * Deterministic acceptance gate. It never trusts the worker's own claim: every
 * acceptance item needs evidence, deliverables are required for build stages,
 * and a formal-test claim needs a real workbench run that passed.
 */
export function evaluate(input: EvalInput): EvalResult {
  const checks: EvalRecord['checks'] = []
  const add = (name: string, ok: boolean, detail: string) => {
    checks.push({ name, ok, detail })
    return ok
  }

  const report = input.report
  const isReview = input.assignment?.role === 'review'
  const ready = report?.state === 'ready'
  add('report-ready', Boolean(ready), report ? `汇报状态 ${report.state}` : '没有收到执行汇报')

  const assignmentMatch = Boolean(input.assignment && report && report.assignmentId === input.assignment.assignmentId)
  add('assignment-match', assignmentMatch, assignmentMatch ? '汇报与当前 Assignment 一致' : '汇报与当前 Assignment 不一致')

  const missingEvidence = input.ticket.acceptance.filter(item => !report?.evidence.some(evidence => evidence.acId === item.acId))
  add('acceptance-evidence', isReview || missingEvidence.length === 0, isReview
    ? '审核步骤以审核结论为准，不要求逐条验收证据'
    : missingEvidence.length === 0
      ? '全部验收项都有证据'
      : `缺少证据的验收项：${missingEvidence.map(item => item.acId).join(', ')}`)

  const needsDeliverable = !isReview && ['requirements', 'design', 'development', 'testing', 'delivery'].includes(input.ticket.stage)
  const deliverables = report?.deliverables ?? []
  const assets = input.deliverableAssets ?? []
  const stageAsset = input.ticket.stage === 'requirements'
    ? assets.some(item => item.assetKind === 'requirement' && item.assetId)
    : input.ticket.stage === 'design'
      ? assets.some(item => item.assetKind === 'proposal' && item.assetId)
      : true
  const deliverableOk = !needsDeliverable || (deliverables.length > 0 && stageAsset)
  add('deliverables', deliverableOk, deliverableOk
    ? (deliverables.length > 0 ? `交付物 ${deliverables.join(', ')}` : '本阶段不要求交付物')
    : (deliverables.length === 0
      ? '缺少交付物'
      : `${input.ticket.stage} 阶段缺少对应的${input.ticket.stage === 'requirements' ? '需求' : '方案'}资产交付物`))

  const blocking = report?.unresolved ?? []
  add('unresolved', blocking.length === 0, blocking.length === 0 ? '没有未解决问题' : `未解决：${blocking.join('；')}`)

  if (input.ticket.stage === 'delivery' && !isReview) {
    const open = input.ticket.stages.filter(item => item.name !== 'delivery' && !['PASSED', 'SKIPPED'].includes(item.status))
    add('stage-sequence', open.length === 0, open.length === 0
      ? '前序阶段全部通过'
      : `前序阶段未通过：${open.map(item => `${item.name}(${item.status})`).join('、')}`)
  }

  add('approvals', !input.pendingApproval, input.pendingApproval ? '存在待审批事项' : '没有待审批事项')

  const sessionOk = !input.session || ['RUNNING', 'SUCCEEDED'].includes(input.session.status)
  add('session', sessionOk, input.session ? `Session 状态 ${input.session.status}` : 'Session 记录缺失')

  const policyOk = input.policyVersion === input.expectedPolicyVersion
  add('policy-version', policyOk, policyOk ? `策略版本 ${input.policyVersion}` : `策略版本 ${input.policyVersion} 与预期 ${input.expectedPolicyVersion} 不一致`)

  const testClaim = !isReview && (input.ticket.stage === 'testing'
    || (report?.evidence ?? []).some(evidence => TEST_CLAIM.test(evidence.note) && evidence.kind === 'test'))
  let testOk = true
  let testDetail = '没有正式测试通过声明'
  if (testClaim) {
    const runEvidence = (report?.evidence ?? [])
      .map(evidence => RUN_LOCATOR.exec(evidence.locator))
      .filter((match): match is RegExpExecArray => Boolean(match))
    const passed = runEvidence.some(match => input.runs.some(run => run.taskId === match[1] && run.archiveComplete && run.effectivePass))
    testOk = passed
    testDetail = passed ? '正式测试证据来自归档完整且 effectivePass 的运行' : '测试结论缺少 Workbench 正式运行证据'
  }
  add('formal-test', testOk, testDetail)

  const requiredReviews = input.requiredReviews ?? []
  const reviews = input.reviews ?? []
  const latestReview = (target: ReviewTarget): ReviewRecord | undefined =>
    reviews.filter(review => review.targetKind === target).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]

  if (requiredReviews.includes('requirement')) {
    const review = latestReview('requirement')
    const asset = assets.find(item => item.assetKind === 'requirement')
    const bound = Boolean(review?.artifactId && asset?.assetId) && review?.artifactId === asset?.assetId
    const ok = review?.result === 'PASS' && bound
    add('requirement-review', Boolean(ok), !review
      ? '缺少需求审核记录'
      : ok
        ? (bound ? `需求审核通过，绑定需求 ${review.artifactId}` : '需求审核通过，但未绑定本次交付的需求资产')
        : `需求审核结论 ${review.result}`)
  }

  if (requiredReviews.includes('code')) {
    const review = latestReview('code')
    const blocking = (review?.findings ?? []).filter(finding => ['BLOCKER', 'CRITICAL', 'MAJOR'].includes(finding.severity))
    const ok = review?.result === 'PASS' && blocking.length === 0
    add('code-review', Boolean(ok), !review
      ? '缺少代码审核记录'
      : ok
        ? `代码审核通过（第 ${review.round} 轮）`
        : review.result !== 'PASS'
          ? `代码审核结论 ${review.result}`
          : `代码审核存在 ${blocking.length} 个阻断问题：${blocking.map(item => item.id).join(', ')}`)
    const commitOk = Boolean(review?.commit && input.headCommit) && review?.commit === input.headCommit
    add('code-review-commit', commitOk, commitOk
      ? `审核绑定提交 ${input.headCommit}`
      : !review?.commit
        ? '代码审核没有绑定 Commit'
        : !input.headCommit
          ? '无法读取当前仓库 HEAD，不能确认审核对应最新提交'
          : `审核提交 ${review.commit} 与当前 HEAD ${input.headCommit} 不一致，需要重新审核`)
  }

  if (requiredReviews.includes('integration')) {
    const review = latestReview('integration')
    const blocking = (review?.findings ?? []).filter(finding => ['BLOCKER', 'CRITICAL', 'MAJOR'].includes(finding.severity))
    const ok = review?.result === 'PASS' && blocking.length === 0
    add('integration-review', Boolean(ok), !review
      ? '缺少交付汇总审核记录'
      : ok
        ? `交付汇总审核通过（第 ${review.round} 轮）`
        : review.result !== 'PASS'
          ? `交付汇总审核结论 ${review.result}`
          : `交付汇总审核存在 ${blocking.length} 个阻断问题：${blocking.map(item => item.id).join(', ')}`)
    const covered = new Map((review?.coverage ?? []).map(item => [item.acId, item.status]))
    const uncovered = input.ticket.acceptance.filter(item => covered.get(item.acId) !== 'covered')
    add('integration-coverage', Boolean(review) && uncovered.length === 0, !review
      ? '缺少交付汇总审核记录，无法确认 AC 覆盖'
      : uncovered.length === 0
        ? `全部 ${input.ticket.acceptance.length} 条验收标准都有覆盖证据`
        : `未覆盖或覆盖不足的验收标准：${uncovered.map(item => item.acId).join(', ')}`)
    const commitOk = Boolean(review?.commit && input.headCommit) && review?.commit === input.headCommit
    add('integration-commit', commitOk, commitOk
      ? `汇总审核绑定提交 ${input.headCommit}`
      : !review?.commit
        ? '交付汇总审核没有绑定 Commit'
        : !input.headCommit
          ? '无法读取当前仓库 HEAD，不能确认汇总审核对应最新提交'
          : `汇总审核提交 ${review.commit} 与当前 HEAD ${input.headCommit} 不一致，需要重新审核`)
  }

  const failed = checks.filter(check => !check.ok)
  const hardFail = failed.some(check => ['unresolved', 'session'].includes(check.name))
  const gate: EvalResult['gate'] = failed.length === 0 ? 'PASS' : hardFail ? 'FAIL' : 'INCOMPLETE'
  const summary = gate === 'PASS'
    ? '验收通过，等待人工确认'
    : gate === 'FAIL'
      ? `验收失败：${failed.map(check => check.name).join(', ')}`
      : `证据不完整：${failed.map(check => check.name).join(', ')}`
  return { gate, checks, summary }
}

export function runEvidenceFromLinks(links: { kind: string; id: string }[], runs: RunEvidence[]): RunEvidence[] {
  const ids = links.filter(link => link.kind === 'run').map(link => link.id)
  return runs.filter(run => ids.includes(run.taskId))
}
