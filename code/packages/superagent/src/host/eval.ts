import type { AssignmentRecord, EvalRecord, ReportRecord, SessionRecord, TicketRecord } from './schema.ts'

export interface RunEvidence {
  archiveComplete: boolean
  effectivePass: boolean
  taskId: string
}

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
  const ready = report?.state === 'ready'
  add('report-ready', Boolean(ready), report ? `汇报状态 ${report.state}` : '没有收到执行汇报')

  const assignmentMatch = Boolean(input.assignment && report && report.assignmentId === input.assignment.assignmentId)
  add('assignment-match', assignmentMatch, assignmentMatch ? '汇报与当前 Assignment 一致' : '汇报与当前 Assignment 不一致')

  const missingEvidence = input.ticket.acceptance.filter(item => !report?.evidence.some(evidence => evidence.acId === item.acId))
  add('acceptance-evidence', missingEvidence.length === 0, missingEvidence.length === 0
    ? '全部验收项都有证据'
    : `缺少证据的验收项：${missingEvidence.map(item => item.acId).join(', ')}`)

  const needsDeliverable = ['requirements', 'design', 'development', 'testing', 'delivery'].includes(input.ticket.stage)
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

  add('approvals', !input.pendingApproval, input.pendingApproval ? '存在待审批事项' : '没有待审批事项')

  const sessionOk = !input.session || ['RUNNING', 'SUCCEEDED'].includes(input.session.status)
  add('session', sessionOk, input.session ? `Session 状态 ${input.session.status}` : 'Session 记录缺失')

  const policyOk = input.policyVersion === input.expectedPolicyVersion
  add('policy-version', policyOk, policyOk ? `策略版本 ${input.policyVersion}` : `策略版本 ${input.policyVersion} 与预期 ${input.expectedPolicyVersion} 不一致`)

  const testClaim = input.ticket.stage === 'testing'
    || (report?.evidence ?? []).some(evidence => TEST_CLAIM.test(evidence.note) && evidence.kind === 'test')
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
