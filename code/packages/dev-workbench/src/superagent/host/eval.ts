import { formalRunProofForEvaluation, type PriorFormalEvidence } from './requirement-run-proof.ts'
import type { FormalPassedCase } from '../../shared/ports.ts'
import type { AssignmentRecord, EvalRecord, ReportRecord, ReviewRecord, SessionRecord, TicketRecord } from './schema.ts'
import type { DevSideTestEvidence } from './devEvidence.ts'
import { readSourceRevision, sameSourceRevision, type SourceRevision } from '../../shared/source-revision.ts'
import type { FormalQualityStatus, FormalQualityView } from '../shared/api.ts'
import { isDeepDevelopmentStep } from './engineering-mode.ts'
import { testingStepPurpose } from './testing-step.ts'
import { engineeringEvidenceProblems } from './engineering-evidence.ts'
import { modelsAreDistinct, normalizeModelId } from './model-distinct.ts'

export interface RunEvidence {
  archiveComplete: boolean
  effectivePass: boolean
  taskId: string
  status?: string
  environmentOverride?: boolean
  environment?: { id: string; revision: string }
  projectId?: string
  sourceRevision?: SourceRevision
  passedCases?: FormalPassedCase[]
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
  deliverableAssets?: { assetKind?: string; assetId?: string; assetVersionId?: string }[]
  registeredRequirementVersions?: ReadonlyMap<string, string>
  reviews?: ReviewRecord[]
  /** 本阶段计划要求哪些审核；为空表示不做审核门禁（兼容旧任务）。 */
  requiredReviews?: ReviewTarget[]
  /** 当前仓库 HEAD，用于校验代码审核是否绑定最新提交。 */
  headCommit?: string
  testAssetReview?: { revision?: string; requiresCommit: boolean }
  /** 开发侧等效测试证据（从 workspace/ 内 pytest/junit 产物解析，见 devEvidence.ts）。 */
  devTestEvidence?: DevSideTestEvidence
  directoryDefinitions?: readonly string[]
  /** Host-resolved file locators and HEAD from the assigned workspace. */
  engineeringEvidence?: { files: readonly string[]; worktreeHead?: string }
  formalSource?: SourceRevision
  priorFormalEvidence?: PriorFormalEvidence
  /** 项目策略开关：开启后要求审核模型与执行模型异源。 */
  reviewerDistinctModel?: boolean
  /** Host 从执行会话采信的实际模型标识。 */
  executorModelId?: string
}

export interface EvalResult {
  gate: EvalRecord['gate']
  checks: EvalRecord['checks']
  summary: string
  formalQuality: FormalQualityView
  executorModelId?: string
  reviewerModelId?: string
}

const RUN_LOCATOR = /^run:([A-Za-z0-9._-]+)$/

export function formalRunStatus(locator: string, input: Pick<EvalInput, 'ticket' | 'runs' | 'formalSource'>, acIds: readonly string[] = []): FormalQualityStatus {
  const id = RUN_LOCATOR.exec(locator)?.[1]
  const run = id ? input.runs.find(item => item.taskId === id && item.projectId === input.ticket.projectId) : undefined
  if (!run) return 'missing'
  if (run.environmentOverride || ['cancelled', 'interrupted', 'cleanup-failed'].includes(run.status ?? '')) return 'blocked'
  if (['starting', 'running', 'cancelling'].includes(run.status ?? '')) return 'not-run'
  if (['failed', 'timed_out'].includes(run.status ?? '')) return 'failed'
  if (!run.archiveComplete) return 'missing'
  if (!run.effectivePass) return 'failed'
  const runSource = readSourceRevision(run.sourceRevision), formalSource = readSourceRevision(input.formalSource)
  if (!runSource || !formalSource || runSource.root !== formalSource.root) return 'missing'
  if ((runSource.kind === 'directory') !== (formalSource.kind === 'directory')) return 'missing'
  if (!sameSourceRevision(runSource, formalSource)) return 'stale'
  if (acIds.some(id => !input.ticket.acceptance.some(ac => ac.acId === id)
    || !run.passedCases?.some(test => test.acceptanceCriteria.includes(id)))) return 'missing'
  return 'passed'
}

/**
 * 一条机检的对外契约：名字必须与 `evaluate()` 里 `add()` 的名字逐字相同，
 * 口径写成可判形式（谁等于谁、哪个字段必须为真），供 Worker 提示词派生。
 * 这里是 check 清单的唯一来源：新增/改名 check 必须同批改这张表，否则
 * `tests/promptContract.test.ts` 会红。
 */
export interface CheckContract {
  name: string
  rule: string
}

/** check 名的常量表：其他模块（如 `prompts.ts` 的阶段映射）只引用这里，不重写字符串。 */
export const CHECK_NAMES = {
  reportReady: 'report-ready',
  assignmentMatch: 'assignment-match',
  acceptanceEvidence: 'acceptance-evidence',
  deliverables: 'deliverables',
  unresolved: 'unresolved',
  residualRiskDeclared: 'residual-risk-declared',
  stageSequence: 'stage-sequence',
  approvals: 'approvals',
  session: 'session',
  policyVersion: 'policy-version',
  formalTest: 'formal-test',
  deepEngineeringEvidence: 'deep-engineering-evidence',
  requirementRegistration: 'requirement-registration',
  requirementReview: 'requirement-review',
  codeReview: 'code-review',
  codeReviewCommit: 'code-review-commit',
  testAssetReviewRevision: 'test-asset-review-revision',
  integrationReview: 'integration-review',
  integrationCoverage: 'integration-coverage',
  integrationCommit: 'integration-commit',
  reviewerDistinct: 'reviewer-distinct',
} as const

export type CheckName = (typeof CHECK_NAMES)[keyof typeof CHECK_NAMES]

export const CHECK_CONTRACTS: readonly CheckContract[] = [
  { name: CHECK_NAMES.reportReady, rule: '汇报的 state 必须是 ready。' },
  { name: CHECK_NAMES.assignmentMatch, rule: '汇报的 assignmentId 必须等于当前 Assignment 的 assignmentId。' },
  { name: CHECK_NAMES.acceptanceEvidence, rule: '每条验收标准都要在 evidence 里有同 acId 的条目；审核步骤改看审核结论。' },
  { name: CHECK_NAMES.deliverables, rule: 'requirements/design/development/testing/delivery 阶段 deliverables 不得为空；requirements 阶段还要有 kind="requirement"、design 阶段还要有 kind="proposal" 的 artifact。' },
  { name: CHECK_NAMES.unresolved, rule: 'unresolved 必须是空数组；非阻塞说明写进 summary 或 residualRisks。' },
  { name: CHECK_NAMES.residualRiskDeclared, rule: '记录残余风险声明状态；非阻塞残余风险填入 residualRisks，明确无风险传空数组，不作为门禁失败项。' },
  { name: CHECK_NAMES.stageSequence, rule: 'delivery 阶段除 delivery 外所有阶段的 status 必须是 PASSED 或 SKIPPED。' },
  { name: CHECK_NAMES.approvals, rule: '不得存在待审批事项。' },
  { name: CHECK_NAMES.session, rule: 'Session 记录缺失时不判失败；存在时 status 必须是 RUNNING 或 SUCCEEDED。' },
  { name: CHECK_NAMES.policyVersion, rule: 'Eval 记录的 policyVersion 必须等于当前预期策略版本。' },
  { name: CHECK_NAMES.formalTest, rule: 'testing 执行步骤或报告提交 kind=test / run: 证据时进行检查。每个当前 run:<taskId> 须是本项目归档通过的运行，匹配当前干净源码提交。明确的历史性能基线不算当前证据。未声明当前正式运行时才接受开发侧等效证据。' },
  { name: CHECK_NAMES.deepEngineeringEvidence, rule: '仅显式 deep 开发执行步骤：结构化 engineeringReport 的引用须匹配本次 evidence 和实际文件、工作树提交或通过的正式运行。性能实测须引用两条不同的归档运行；未测只能说明原因。' },
  { name: CHECK_NAMES.requirementRegistration, rule: '仅 requirements 非审核步骤：至少有一个需求资产 ID；每个交付需求声明 assetVersionId，必须与 Host 核验的当前项目需求库版本完全一致。' },
  { name: CHECK_NAMES.requirementReview, rule: '仅当策略要求需求审核（requiredReviews 含 requirement）时判定：最近一次 requirement 审核的 result 必须是 PASS，且 artifactId 等于本次交付的需求资产 ID。' },
  { name: CHECK_NAMES.codeReview, rule: '仅当策略要求代码审核（requiredReviews 含 code）时判定：最近一次 code 审核的 result 必须是 PASS，且 findings 里没有 BLOCKER/CRITICAL/MAJOR。' },
  { name: CHECK_NAMES.codeReviewCommit, rule: '仅当策略要求代码审核且范围包含产品代码时判定：审核的 commit 必须等于当前仓库 HEAD。' },
  { name: CHECK_NAMES.testAssetReviewRevision, rule: '审核绑定文件资产时，artifactRevision 必须等于 Host 重新核验的资产摘要。' },
  { name: CHECK_NAMES.integrationReview, rule: '仅当策略要求交付汇总审核（requiredReviews 含 integration）时判定：最近一次 integration 审核的 result 必须是 PASS，且 findings 里没有 BLOCKER/CRITICAL/MAJOR。' },
  { name: CHECK_NAMES.integrationCoverage, rule: '仅当策略要求交付汇总审核时判定：汇总审核 coverage 里每条验收标准的 status 必须是 covered。' },
  { name: CHECK_NAMES.integrationCommit, rule: '仅当策略要求交付汇总审核时判定：Git 汇总审核绑定当前 HEAD；无 Git 审核绑定本会话固定的源码目录与当前摘要。' },
  { name: CHECK_NAMES.reviewerDistinct, rule: '仅当策略开启 reviewerDistinctModel 且要求独立审核时判定：审核模型与执行模型均须由 Host 采信且不得同源。' },
]

/**
 * Deterministic acceptance gate. It never trusts the worker's own claim: every
 * acceptance item needs evidence, deliverables are required for build stages,
 * and a test claim needs either a real workbench run that passed or a parsable
 * development-side pytest/junit bundle (labelled by source).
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

  const performance = report?.engineeringReport?.performance
  const historicalBaseline = performance?.status === 'measured' ? performance.baselineRun : undefined
  const missingEvidence = input.ticket.acceptance.filter(item => !report?.evidence.some(
    evidence => evidence.acId === item.acId && evidence.locator !== historicalBaseline,
  ))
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

  if (!isReview && input.ticket.stage === 'requirements') {
    const claims = assets.filter(item => item.assetKind === 'requirement' && item.assetId)
    const ids = [...new Set(claims.map(item => item.assetId!))]
    const missing = claims.filter(item => !item.assetVersionId
      || input.registeredRequirementVersions?.get(item.assetId!) !== item.assetVersionId)
      .map(item => item.assetId!)
    const ok = ids.length > 0 && missing.length === 0
    add('requirement-registration', ok, ok
      ? '本次汇报绑定当前项目需求库的准确版本'
      : missing.length > 0
        ? '当前项目的需求库未确认以下需求：' + missing.join('、') + '的声明版本；未登记或非当前版本不允许放行'
        : '没有可核对的需求 ID')
  }

  const blocking = report?.unresolved ?? []
  add('unresolved', blocking.length === 0, blocking.length === 0 ? '没有未解决问题' : `未解决：${blocking.join('；')}`)

  const declaredRisks = report?.residualRisks ?? []
  const residualDetail = report?.residualRiskDeclared
    ? (declaredRisks.length > 0
      ? `已声明 ${declaredRisks.length} 条非阻塞残余风险（终验前须人工逐条确认）`
      : '已明确声明无残余风险')
    : '未声明残余风险（按未声明兼容记录）'
  add('residual-risk-declared', true, residualDetail)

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

  const evidence = report?.evidence ?? []
  // The locator prefix is an explicit formal-run claim, even when its ID is malformed.
  const runLocators = [...new Set(evidence.map(item => item.locator).filter(locator => locator.startsWith('run:') && locator !== historicalBaseline))]
  const projectRuns = input.formalSource
    ? input.runs.filter(run => run.projectId === input.ticket.projectId && run.sourceRevision?.root === input.formalSource?.root)
    : []
  // A Python node ID in host-staged source is a reference to test code,
  // not a claim that the test ran. This exception never applies to run: claims,
  // other stages, unchecked paths, or Git worktrees.
  const stagedDefinitions = new Set(input.ticket.stage === 'development' ? input.directoryDefinitions ?? [] : [])
  const isDefinition = (locator: string): boolean => {
    const match = /^(code\/[^:\r\n]+\.py)((?:::[\w-]+)+(?: \+ (?:::[\w-]+)+)*)$/u.exec(locator)
    return !!match && stagedDefinitions.has(match[1])
  }
  const testingPurpose = testingStepPurpose(input.ticket, input.assignment?.stepId)
  const testClaim = !isReview && ((input.ticket.stage === 'testing' && testingPurpose !== 'prepare')
    || runLocators.length > 0 || evidence.some(item => item.kind === 'test' && item.locator !== historicalBaseline && !isDefinition(item.locator)))
  let testOk = true
  let formalQuality: FormalQualityView = { status: 'not-run', source: 'none', records: [] }
  let testDetail = '没有正式测试通过声明'
  if (testClaim) {
    const records = runLocators.map(locator => {
      const acIds = [...new Set(evidence.filter(item => item.locator === locator).map(item => item.acId))]
      const status=acIds.length?formalRunStatus(locator,input,acIds):'missing' as const
      const proof=status==='passed'?formalRunProofForEvaluation(locator,input,acIds):{bindings:[]}
      return {locator,acIds,status,...(proof.bindings.length?{requirementVersions:proof.bindings}:{}),...("sourceAssignmentId" in proof&&proof.sourceAssignmentId?{sourceAssignmentId:proof.sourceAssignmentId,sourceEvalId:proof.sourceEvalId}:{})}
    })
    const unverifiedRuns = records.filter(item => item.status !== 'passed').map(item => item.locator)
    const passed = records.length > 0 && unverifiedRuns.length === 0
    const priority: FormalQualityStatus[] = ['blocked', 'failed', 'stale', 'missing', 'not-run', 'passed']
    formalQuality = records.length
      ? {
        source: 'workbench-run',
        status: priority.find(status => records.some(item => item.status === status)) ?? 'missing',
        ...(input.formalSource ? { sourceRevision: input.formalSource, ...(input.formalSource.kind !== 'directory' && input.formalSource.commit ? { sourceCommit: input.formalSource.commit } : {}) } : {}),
        records: records.slice(0, 32),
      }
      : { status: 'missing', source: 'none', records: [] }
    const citedAcIds=new Set(records.flatMap(row=>row.acIds))
    const requiredVersionAcs=(input.assignment?.requirementScope?.bindings??[]).flatMap(binding=>binding.acIds.filter(acId=>input.ticket.acceptance.some(ac=>ac.acId===acId)&&(input.ticket.stage==='testing'||citedAcIds.has(acId))).map(acId=>({requirementId:binding.requirementId,versionId:binding.versionId,acId})))
    const missingVersionAcs=requiredVersionAcs.filter(required=>!records.some(row=>row.requirementVersions?.some(proof=>proof.requirementId===required.requirementId&&proof.versionId===required.versionId&&proof.acIds.includes(required.acId))))
    if(records.length&&requiredVersionAcs.length)formalQuality.versionEvidenceComplete=missingVersionAcs.length===0
    const dev = input.devTestEvidence
    const devOk = Boolean(dev && dev.tests > 0 && dev.failures === 0 && dev.errors === 0 && dev.exitCode === 0 && dev.artifacts.length >= 2)
    testOk = passed || (testingPurpose !== 'verify' && runLocators.length === 0 && devOk)
    if (unverifiedRuns.length > 0) {
      testDetail = `正式测试引用缺失、未通过或非同项目当前源码版本：${unverifiedRuns.join('、')}`
    } else if (passed) {
      testDetail = '正式测试归档与同项目当前干净源码提交匹配（来源：正式运行；不证明远端部署版本）'
    } else if (testingPurpose === 'verify') {
      testDetail = '测试归档步骤需要真实且通过的正式运行；测试设计和开发侧自测不能代替。'
    } else if (devOk && dev) {
      // The existing equivalent-evidence path remains valid for Eval, but is never a formal L3 pass.
      formalQuality = { status: 'missing', source: 'development-side', records: [] }
      testDetail = `开发侧等效证据：${dev.command ? `${dev.command} · ` : ''}用例 ${dev.tests} 条、失败 ${dev.failures}、错误 ${dev.errors}、退出码 ${dev.exitCode}，证据 ${dev.artifacts.length} 份（${dev.artifacts.slice(0, 3).join('、')}${dev.artifacts.length > 3 ? '…' : ''}）（来源：开发侧）`
    } else if (dev) {
      const gaps = [
        dev.tests > 0 ? '' : '未解析出用例数',
        dev.failures > 0 ? `失败 ${dev.failures}` : '',
        dev.errors > 0 ? `错误 ${dev.errors}` : '',
        dev.exitCode === undefined ? '证据里没有退出码' : dev.exitCode === 0 ? '' : `退出码 ${dev.exitCode}`,
        dev.artifacts.length >= 2 ? '' : `证据文件只有 ${dev.artifacts.length} 份`,
      ].filter(Boolean)
      testDetail = `测试结论缺少 Workbench 正式运行证据，开发侧证据也不完整：${gaps.join('；')}`
    } else {
      testDetail = '测试结论缺少 Workbench 正式运行证据，也没有可解析的开发侧证据（junit 或 pytest 摘要 + 含 exit=0 的运行清单）'
    }
    if(passed&&missingVersionAcs.length){
      testOk=false
      testDetail+=`；正式运行本身已通过，但缺少本次分派固定需求版本的证据：${missingVersionAcs.map(item=>`${item.requirementId}/${item.acId}`).join('、')}`
    }
  }
  add('formal-test', testOk, testDetail)

  const assignedStep = input.ticket.plan.find(step => step.id === input.assignment?.stepId)
  if (!isReview && input.ticket.stage === 'development' && isDeepDevelopmentStep(assignedStep)) {
    const problems = engineeringEvidenceProblems(report, input.engineeringEvidence?.files ?? [], projectRuns, input.engineeringEvidence?.worktreeHead)
    add('deep-engineering-evidence', !problems.length, problems.length ? problems.join('；') : '审视引用已定位，结论与实测口径仍需独立审核')
  }

  const requiredReviews = input.requiredReviews ?? []
  const reviews = input.reviews ?? []
  const latestReview = (target: ReviewTarget): ReviewRecord | undefined =>
    reviews.filter(review => review.targetKind === target).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.round - a.round)[0]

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
    if (input.testAssetReview?.requiresCommit !== false) {
      const commitOk = Boolean(review?.commit && input.headCommit) && review?.commit === input.headCommit
      add('code-review-commit', commitOk, commitOk
        ? `审核绑定提交 ${input.headCommit}`
        : !review?.commit
          ? '代码审核没有绑定 Commit'
          : !input.headCommit
            ? '无法读取当前仓库 HEAD，不能确认审核对应最新提交'
            : `审核提交 ${review.commit} 与当前 HEAD ${input.headCommit} 不一致，需要重新审核`)
    }
    if (input.testAssetReview) {
      const revision = input.testAssetReview.revision
      const bound = Boolean(revision) && review?.artifactRevision === revision
      add('test-asset-review-revision', bound, bound
        ? `审核绑定资产修订 ${revision}`
        : '缺少有效的资产修订审核，或资产已变化，需要重新审核')
    }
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
    const directory = input.session?.integrationDirectory
    if (directory || input.formalSource?.kind === 'directory') {
      const matches = directory?.kind === 'directory' && !input.ticket.versionTarget && !input.headCommit
        && sameSourceRevision(directory, input.formalSource)
        && review?.ticketId === input.ticket.ticketId && review.assignmentId === input.assignment?.assignmentId
        && review.sessionId === input.session?.sessionId && review.commit === undefined
        && review.artifactRevision === directory.digest
      add('integration-commit', Boolean(matches), matches
        ? '汇总审核绑定当前目录快照' : '汇总审核未绑定本次会话的当前目录快照，请重新审核')
    } else {
      const commitOk = Boolean(review?.commit && input.headCommit) && review?.commit === input.headCommit
      add('integration-commit', commitOk, commitOk
        ? `汇总审核绑定提交 ${input.headCommit}`
        : !review?.commit
          ? '交付汇总审核没有绑定 Commit'
          : !input.headCommit
            ? '无法读取当前仓库 HEAD，不能确认汇总审核对应最新提交'
            : `汇总审核提交 ${review.commit} 与当前 HEAD ${input.headCommit} 不一致，需要重新审核`)
    }
  }

  const executorModelId = normalizeModelId(input.executorModelId)
  let reviewerModelId: string | undefined
  if (requiredReviews.length > 0) {
    const matchedReviews = requiredReviews.map(target => {
      const review = latestReview(target)
      const belongsToCurrent = review?.assignmentId === input.assignment?.assignmentId
        && review?.sessionId === input.session?.sessionId
      return { target, review: belongsToCurrent ? review : undefined }
    })
    reviewerModelId = normalizeModelId(matchedReviews.map(item => item.review?.modelId).find(Boolean))
    if (!input.reviewerDistinctModel) {
      add('reviewer-distinct', true, `未开启去同源策略；执行模型 ${executorModelId ?? '未记录'}，审核模型 ${reviewerModelId ?? '未记录'}`)
    } else {
      const outcomes = matchedReviews.map(({ target, review }) => ({
        target,
        result: modelsAreDistinct(executorModelId, review?.modelId),
      }))
      const same = outcomes.find(item => item.result.status === 'same')
      const unknown = outcomes.find(item => item.result.status === 'unknown')
      if (same) {
        add('reviewer-distinct', false, `审核模型与执行模型同源（${same.result.reviewer}），策略要求使用不同模型重新审核`)
      } else if (unknown) {
        add('reviewer-distinct', false, `策略要求审核与执行模型去同源，但无法核验模型标识（执行：${unknown.result.executor ?? '未记录'}，审核：${unknown.result.reviewer ?? '未记录'}）`)
      } else {
        add('reviewer-distinct', true, `审核与执行模型异源（执行：${executorModelId}，审核：${reviewerModelId}）`)
      }
    }
  }

  const failed = checks.filter(check => !check.ok)
  const hardFail = failed.some(check => ['unresolved', 'session'].includes(check.name))
  const gate: EvalResult['gate'] = failed.length === 0 ? 'PASS' : hardFail ? 'FAIL' : 'INCOMPLETE'
  const summary = gate === 'PASS'
    ? '验收通过，等待人工确认'
    : gate === 'FAIL'
      ? `验收失败：${failed.map(check => check.name).join(', ')}`
      : `证据不完整：${failed.map(check => check.name).join(', ')}`
  return {
    gate,
    checks,
    summary,
    formalQuality,
    ...(executorModelId ? { executorModelId } : {}),
    ...(reviewerModelId ? { reviewerModelId } : {}),
  }
}

export function runEvidenceFromLinks(links: { kind: string; id: string }[], runs: RunEvidence[]): RunEvidence[] {
  const ids = links.filter(link => link.kind === 'run').map(link => link.id)
  return runs.filter(run => ids.includes(run.taskId))
}
