/**
 * Prompt text for the SuperAgent sessions.
 *
 * Keeping the wording in one module makes the contract auditable: the service
 * only assembles facts (plan, prior reports, review findings) and this module
 * decides how those facts are presented to the model.
 *
 * 分层与预算的真相源是 `code/docs/prompt-contract.md`；验收契约段的 check 名与
 * 口径来自 `eval.ts` 的 `CHECK_CONTRACTS`，本文件只负责「哪些阶段列哪几条」，
 * 不另抄一份中文清单（`tests/promptContract.test.ts` 会检查）。
 */
import type { StageName } from '../shared/api.ts'
import { scenarioRegistry } from '../../scenarios/builtins.ts'
import { stageLabel } from './context.ts'
import { currentStep } from './plan.ts'
import { isTestDevelopmentStep } from './test-development.ts'
import { CHECK_CONTRACTS, CHECK_NAMES, type CheckContract, type CheckName } from './eval.ts'
import { composePrompt, PromptPackError, type ComposePromptInput, type PromptTrace } from './promptPack.ts'
import type { ReportRecord, TicketRecord } from './schema.ts'

/** 提示词长度上限（字符），与 `code/docs/prompt-contract.md` 第 4 节一致。 */
export const PROMPT_BUDGETS = {
  /** 单份派发提示 */
  dispatch: 12000,
  /** 最近汇报块 */
  priorReport: 1500,
  /** 阶段规则单段 */
  stageRule: 400,
  /** 主控提示词 */
  orchestrator: 1200,
} as const

/** 试点迁移：Worker 的静态角色、阶段规则与派发框架正文由仓库内 Prompt Pack 提供。 */
const WORKER_ROLE_FRAGMENT = 'core.worker.role-safety'
const WORKER_DISPATCH_FRAGMENT = 'task.worker.dispatch'
const STAGE_FRAGMENTS: Record<StageName, string> = {
  analysis: 'workflow.worker.stage.analysis',
  requirements: 'workflow.worker.stage.requirements',
  design: 'workflow.worker.stage.design',
  development: 'workflow.worker.stage.development',
  testing: 'workflow.worker.stage.testing',
  delivery: 'workflow.worker.stage.delivery',
}

const STAGE_PROMPTS = Object.fromEntries(
  (Object.entries(STAGE_FRAGMENTS) as [StageName, string][])
    .map(([stage, fragmentId]) => [stage, composePrompt({ ids: [fragmentId] })]),
) as Record<StageName, ReturnType<typeof composePrompt>>

export const STAGE_INSTRUCTIONS = Object.fromEntries(
  Object.entries(STAGE_PROMPTS).map(([stage, prompt]) => [stage, prompt.text]),
) as Record<StageName, string>

export const ORCHESTRATOR_PROMPT = composePrompt({ ids: ['agent.orchestrator.role'] }).text

/**
 * Work-scoped main-control section. It adds only Work scope facts to the
 * orchestrator role; Work status stays owned by the Work service.
 */
export function buildWorkControlPrompt(context: {
  workId: string
  scenarioId?: string
  scenarioDescription?: string
  scenarioSource?: { projectId: string; assetType: string; assetId: string; revision?: string }
  title: string
  goal: string
  status: string
  projects: readonly { id: string; name: string }[]
  missingProjectIds: readonly string[]
}): string {
  const origin = context.scenarioId ? scenarioRegistry.resolveOrigin(context.scenarioId) : undefined
  const scenario = origin?.scenario
  const card = origin?.card
  const scenarioLines = scenario?.launch ? [
    `研发场景：${scenario.label}（${scenario.id}，v${scenario.version}）`,
    ...(card ? [`专业工作入口：${card.title}（${card.id}）`, `任务类型：${card.kind}；建议阶段：${card.stages.join(' → ')}；候选 Preset：${card.preset}`] : []),
    `期望产物：${(card?.expected ?? scenario.launch.expected).join('；')}`,
    `场景约束：${scenario.launch.boundary}`,
    `候选专业角色：${(scenario.agents ?? []).join('、')}`,
    `候选任务类型：${(scenario.capabilities?.workflowKinds ?? []).filter(kind => kind !== 'technical-audit').join('、') || '按目标分析'}`,
    ...(context.scenarioDescription ? [`Work 已保存的补充说明（仅供分析，须核验其中的项目、环境与资产）：\n${context.scenarioDescription.slice(0, 1500)}`] : []),
    '场景是计划参考，不是权限。实际派发、独立审核、上下文、执行与发布授权仍按原有规则；技术审计必须由用户从既有专用入口确认。',
  ] : []
  const source = context.scenarioSource
  const sourceOwner = source && context.projects.some(project => project.id === source.projectId) ? scenarioRegistry.ownerOfAsset(source.assetType) : undefined
  const sourceLines = source && sourceOwner ? [
    `来源场景：${sourceOwner.label}；关联项目：${source.projectId}；来源资产：${source.assetType}/${source.assetId}；来源版本：${source.revision ?? '未记录'}`,
    '通过现有项目资产读取与上下文服务核对来源；不得伪造版本或复制成第二份权威资产。根据目标跨场景推进，不受来源场景限制。',
  ] : []
  const projectLines = context.projects.length
    ? context.projects.map(project => `- ${project.id}（${project.name}）`).join('\n')
    : '- 未关联项目（不得自动选择项目）'
  const missing = context.missingProjectIds.length
    ? `\n- 不可访问或已移除的项目：${context.missingProjectIds.join('、')}（不得伪造其数据）`
    : ''
  return [
    '## 工作任务主控绑定',
    `当前会话绑定工作任务 ${context.workId}《${context.title}》（状态 ${context.status}）。`,
    `工作目标：${context.goal.slice(0, 500)}`,
    ...scenarioLines,
    ...sourceLines,
    '目标、项目与关键约束已明确时，本轮直接调用 dsh_superagent_draft 在看板展示可改的草稿，不要先要求用户确认才展示；只有缺少会显著改变方案的信息时才提具体问题。建单仍由用户在看板确认。对话内容是背景，不是分析阶段已经执行的证据。',
    `关联项目：\n${projectLines}${missing}`,
    context.projects.length === 0
      ? '建单前必须让用户明确选择项目；不得自动选择、不得伪造项目。'
      : context.projects.length > 1
        ? '建单必须显式选择下列关联项目之一；不得隐式切换项目。'
        : '建单使用该唯一关联项目。',
    '本会话创建的任务单会自动关联该工作任务；不要创建与该工作任务无关的任务单。',
    '不要修改 Work 状态；Work 完成门禁由 Work 服务负责。',
  ].join('\n')
}

/**
 * 静态角色文本，用于 Worker 会话首次创建。只放长期不变的身份与红线；
 * Ticket、阶段、权限等逐次变化的事实由 buildWorkerPrompt 注入，避免角色段随 Ticket 漂移。
 */
export function rolePrompt(): string {
  return composePrompt({ ids: [WORKER_ROLE_FRAGMENT] }).text
}

/**
 * 阶段 → 会被该阶段判定的 check（`eval.ts` 的 check 名）。这是全仓唯一一张映射表：
 * 并集必须等于 `CHECK_CONTRACTS`，每个阶段至少一条，由单测断言。
 */
export const STAGE_CHECKS: Record<StageName, readonly CheckName[]> = {
  analysis: [
    CHECK_NAMES.reportReady, CHECK_NAMES.assignmentMatch, CHECK_NAMES.acceptanceEvidence, CHECK_NAMES.unresolved,
    CHECK_NAMES.residualRiskDeclared, CHECK_NAMES.approvals, CHECK_NAMES.session, CHECK_NAMES.policyVersion,
  ],
  requirements: [
    CHECK_NAMES.reportReady, CHECK_NAMES.assignmentMatch, CHECK_NAMES.acceptanceEvidence, CHECK_NAMES.deliverables,
    CHECK_NAMES.unresolved, CHECK_NAMES.residualRiskDeclared, CHECK_NAMES.approvals, CHECK_NAMES.session, CHECK_NAMES.policyVersion,
    CHECK_NAMES.requirementRegistration, CHECK_NAMES.requirementReview, CHECK_NAMES.reviewerDistinct,
  ],
  design: [
    CHECK_NAMES.reportReady, CHECK_NAMES.assignmentMatch, CHECK_NAMES.acceptanceEvidence, CHECK_NAMES.deliverables,
    CHECK_NAMES.unresolved, CHECK_NAMES.residualRiskDeclared, CHECK_NAMES.approvals, CHECK_NAMES.session, CHECK_NAMES.policyVersion,
  ],
  development: [
    CHECK_NAMES.reportReady, CHECK_NAMES.assignmentMatch, CHECK_NAMES.acceptanceEvidence, CHECK_NAMES.deliverables,
    CHECK_NAMES.unresolved, CHECK_NAMES.residualRiskDeclared, CHECK_NAMES.approvals, CHECK_NAMES.session, CHECK_NAMES.policyVersion,
    CHECK_NAMES.formalTest, CHECK_NAMES.deepEngineeringEvidence, CHECK_NAMES.codeReview, CHECK_NAMES.codeReviewCommit,
    CHECK_NAMES.testAssetReviewRevision, CHECK_NAMES.reviewerDistinct,
  ],
  testing: [
    CHECK_NAMES.reportReady, CHECK_NAMES.assignmentMatch, CHECK_NAMES.acceptanceEvidence, CHECK_NAMES.deliverables,
    CHECK_NAMES.unresolved, CHECK_NAMES.residualRiskDeclared, CHECK_NAMES.approvals, CHECK_NAMES.session, CHECK_NAMES.policyVersion,
    CHECK_NAMES.formalTest, CHECK_NAMES.codeReview, CHECK_NAMES.codeReviewCommit, CHECK_NAMES.reviewerDistinct,
  ],
  delivery: [
    CHECK_NAMES.reportReady, CHECK_NAMES.assignmentMatch, CHECK_NAMES.acceptanceEvidence, CHECK_NAMES.deliverables,
    CHECK_NAMES.unresolved, CHECK_NAMES.residualRiskDeclared, CHECK_NAMES.stageSequence, CHECK_NAMES.approvals, CHECK_NAMES.session,
    CHECK_NAMES.policyVersion, CHECK_NAMES.integrationReview, CHECK_NAMES.integrationCoverage,
    CHECK_NAMES.integrationCommit, CHECK_NAMES.reviewerDistinct,
  ],
}

/** 全部 check 名，来自 `eval.ts` 的契约表。 */
export function allCheckNames(): string[] {
  return CHECK_CONTRACTS.map(item => item.name)
}

/** 某阶段会被判定的 check 契约，按 `STAGE_CHECKS` 顺序。 */
export function stageCheckContracts(stage: StageName): CheckContract[] {
  const byName = new Map(CHECK_CONTRACTS.map(item => [item.name, item]))
  return STAGE_CHECKS[stage].map(name => byName.get(name)).filter((item): item is CheckContract => Boolean(item))
}

/** 验收契约段：只列本阶段会被判定的 check，口径由 `eval.ts` 定义。 */
export function acceptanceContractBlock(stage: StageName, deepExecution = false, testAssets?: { requiresCommit: boolean }): string {
  const contracts = stageCheckContracts(stage).filter(item =>
    (deepExecution || item.name !== CHECK_NAMES.deepEngineeringEvidence)
    && (testAssets || item.name !== CHECK_NAMES.testAssetReviewRevision)
    && (testAssets?.requiresCommit !== false || item.name !== CHECK_NAMES.codeReviewCommit))

  if (contracts.length === 0) return ''
  return [
    '验收契约（本阶段会被判定的机检项，名字即 Eval check 名；每条都要在 evidence 里留可核查证据）：',
    ...contracts.map(item => `- ${item.name}：${item.rule}`),
  ].join('\n')
}

const normalize = (text: string): string => text.replace(/\s+/g, ' ').trim()

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * 原文定位器：归一化串只用来**比较**，比较完还要回到原文摘除。
 * 直接把归一化串用于输出，多行指令会被压成一行——排版也是提示词的内容。
 * 把正文里的空白折叠成 `\s+`，就能在空白布局不同的原文里匹配到同一段。
 */
const loosePattern = (text: string): RegExp | undefined => {
  const parts = normalize(text).split(' ')
  if (parts.length === 0 || !parts[0]) return undefined
  return new RegExp(parts.map(escapeRegExp).join('\\s+'), 'g')
}

/** 从原文里摘掉与给定正文相同的那一段；其余行的缩进保留，行尾空白与三个以上连续空行会被规整。 */
const stripBody = (text: string, body: string): string => {
  const pattern = loosePattern(body)
  if (!pattern) return text
  return text.replace(pattern, '').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim()
}

const clip = (text: string, limit: number): string => (text.length <= limit ? text : `${text.slice(0, Math.max(0, limit - 1))}…`)

/** 单测报表用：块名 + 实际字符 + 上限，三者一起出现。 */
export function describePromptBudget(name: string, actual: number, limit: number): string {
  return `${name}：${actual}/${limit} 字符${actual > limit ? '（超限）' : '（上限内）'}`
}

/** 动态段（来源、已导入历史）只放摘要：正文留在台账与 `prompt.md`，这里最多 300 字符。 */
export const DYNAMIC_SUMMARY_LIMIT = 300

const SUMMARY_MARKER = '…（完整内容见台账与 prompt.md）'

/**
 * 动态段摘要：先摘掉与「目标」重复的正文，再按上限截断。
 * 「目标」「本阶段指令」「已导入历史」三处各贴一遍正文是本次要根治的问题。
 */
export function summarizeDynamic(text: string, goal: string): string {
  const value = (text ?? '').trim()
  if (!value) return value
  const target = normalize(goal)
  const stripped = target.length >= 200 && normalize(value).includes(target) ? stripBody(value, goal) : value
  if (stripped.length <= DYNAMIC_SUMMARY_LIMIT) return stripped
  return `${stripped.slice(0, Math.max(0, DYNAMIC_SUMMARY_LIMIT - SUMMARY_MARKER.length))}${SUMMARY_MARKER}`
}

/**
 * 最近汇报块：只保留最后 1 条非 progress 汇报 + 各验收标准的最新结论，超预算时截断。
 * 完整汇报在 Ticket 与 `prompt.md` 里查，不必在每次派发时重贴。
 */
export function formatPriorBlock(
  reports: readonly ReportRecord[],
  acceptance: readonly { acId: string }[],
): string {
  const usable = reports.filter(item => item.state !== 'progress')
  if (usable.length === 0) return '- 无'
  const latest = usable[usable.length - 1]
  const lines = [`- ${latest.createdAt} ${latest.state}：${clip(latest.summary, 900)}`]
  const conclusions: string[] = []
  for (const item of acceptance) {
    for (let index = usable.length - 1; index >= 0; index -= 1) {
      const evidence = usable[index].evidence.find(entry => entry.acId === item.acId)
      if (!evidence) continue
      conclusions.push(`  - ${item.acId}：${evidence.kind} ${clip(evidence.locator, 120)}${evidence.note ? `（${clip(evidence.note, 120)}）` : ''}`)
      break
    }
  }
  if (conclusions.length > 0) lines.push('  各验收标准的最新证据：', ...conclusions)
  const text = lines.join('\n')
  return text.length <= PROMPT_BUDGETS.priorReport
    ? text
    : `${text.slice(0, PROMPT_BUDGETS.priorReport - 40)}…（已截断，完整汇报见 Ticket 与 prompt.md）`
}

/**
 * 「目标」与「本阶段指令」重复时只留一份：指令等于目标时置空，目标整段出现在指令里时摘掉。
 * 判定用归一化串，摘除与返回都基于原文，保留多行排版。
 */
export function dedupeInstruction(goal: string, instruction: string): string {
  const current = (instruction ?? '').trim()
  if (!current) return ''
  const target = normalize(goal)
  if (!target) return current
  const candidate = normalize(current)
  if (candidate === target) return ''
  if (target.length >= 200 && candidate.includes(target)) {
    const rest = stripBody(current, goal)
    return rest.length > 0 ? rest : ''
  }
  if (candidate.length >= 200 && target.includes(candidate)) return ''
  return current
}

/**
 * 去重检查：提示里不允许出现两段完全相同且总长 ≥ minLength 的文本。
 * 按 40 字符探针索引后再向前扩展到实际匹配长度，能抓到跨行拼起来的重复块
 * （「目标 vs 本阶段指令」曾重复 2,229 字符），也不会漏掉单行内的长重复。
 */
export function assertNoDuplicateBlocks(text: string, minLength = 200): void {
  const probe = Math.min(40, minLength)
  const seen = new Map<string, number>()
  for (let index = 0; index + probe <= text.length; index += 1) {
    const key = text.slice(index, index + probe)
    const first = seen.get(key)
    if (first === undefined) {
      seen.set(key, index)
      continue
    }
    if (index - first < probe) continue
    let size = probe
    while (index + size < text.length && text[first + size] === text[index + size]) size += 1
    // 越过段落里周期性的重复短语（同一段把同一句话写很多遍）只在长度过关时才报。
    if (size >= minLength) {
      const excerpt = clip(text.slice(index, index + Math.min(size, 80)), 160)
      throw new Error(`提示词出现重复段落（${size} 字符，偏移 ${first} 与 ${index}）：${excerpt}`)
    }
  }
}

export interface WorkerPromptFacts {
  ticket: TicketRecord
  agentName: string
  /** 宿主授予该会话的权限预设（逐次事实，不放进静态角色段）。 */
  permission: string
  /** 当前会话的已登记执行租约目录，不是项目登记路径。 */
  executionRoot?: string
  instruction: string
  /** Host 从已保存的结构化计划读取；不从用户文本或标题匹配。 */
  deepEngineeringReview?: boolean
  stagePlan: string
  origin: string
  imported: string
  prior: string
  reviewBlock: string
  testAssetReview?: { requiresCommit: boolean }
  reviewFragments?: readonly PromptTrace['fragments'][number][]
  repairBlock: string
  mode?: string
  /** 团队可编辑的规则段（来自 PromptBook 的当前版本），为空时不插入。 */
  teamRules?: string
  teamRulesRevision?: number
}

export interface WorkerPromptResult {
  text: string
  /** 只记录 pack / 片段 ID+版本 / 组合哈希，不记录完整正文。 */
  trace: PromptTrace
}

/** 先腾出历史摘要空间；验收项、安全规则和重试指令始终完整保留。 */
function composeWorkerDispatch(input: ComposePromptInput) {
  const variables = { ...input.variables }
  const optionalHistory = [
    ['imported', '（派发长度受限，已省略历史摘要；请用 dsh_superagent_read 查阅 Ticket。）'],
    ['prior', '（派发长度受限，已省略汇报摘要；请用 dsh_superagent_read 查阅 Ticket。）'],
  ] as const
  const render = () => composePrompt({ ...input, variables })
  const isOverflow = (error: unknown): error is PromptPackError =>
    error instanceof PromptPackError && error.code === 'PROMPT_PACK_BUDGET'
  let failure: PromptPackError
  try {
    return render()
  } catch (error) {
    if (!isOverflow(error)) throw error
    failure = error
  }
  for (const [name, notice] of optionalHistory) {
    if ((variables[name]?.trim().length ?? 0) <= notice.length) continue
    variables[name] = notice
    try {
      return render()
    } catch (error) {
      if (!isOverflow(error)) throw error
      failure = error
    }
  }
  throw new PromptPackError(failure.code, `${failure.message}；必需内容未截断，请缩小 Ticket 范围后重试`)
}

/**
 * Full assignment prompt + 审计元数据。动态事实由 service 组装；框架文字与章节标题
 * 来自 Prompt Pack 的 `task.worker.dispatch`，层级顺序由 Composer 固定。
 */
export function buildWorkerPromptWithTrace(facts: WorkerPromptFacts): WorkerPromptResult {
  const { ticket, agentName, permission, instruction, stagePlan, origin, imported, prior, reviewBlock, repairBlock, mode, teamRules } = facts
  const acceptance = ticket.acceptance.map(item => `- ${item.acId}: ${item.text}`).join('\n') || '- 无'
  const evidence = ticket.acceptance
    .map(item => `  {"acId":"${item.acId}","kind":"file|command|report|test|run","locator":"...","note":"..."}`)
    .join(',\n')
  const stagePrompt = isTestDevelopmentStep(ticket, currentStep(ticket))
    ? composePrompt({ ids: ['workflow.worker.stage.test-development'] })
    : STAGE_PROMPTS[ticket.stage]
  const current = [facts.deepEngineeringReview && ticket.stage === 'development' ? '工程审视模式：deep（已确认计划）。' : '', dedupeInstruction(ticket.goal, instruction), facts.executionRoot ? '原生文件读取或写入仅使用下方工作目录对应的当前执行租约（按权限）；不可将项目工具返回的登记路径当作当前执行目录，也不要读取或修改原项目文件。项目资产继续使用已绑定 projectId 的工作台工具。' : '', ticket.versionTarget ? `已锁定版本 ${ticket.versionTarget.releaseId}，仓库 ${ticket.versionTarget.repository}；任务分支 sa/${ticket.ticketId.toLowerCase()}，PR 必须指向 ${ticket.versionTarget.integrationBranch}（最终目标 ${ticket.versionTarget.finalTarget}）。不要自行选择或覆盖目标。` : ''].filter(Boolean).join('\n')
  // 摘空后只剩标题会留下一个空壳段落，宁可整段不出现。
  const importedSummary = summarizeDynamic(imported, ticket.goal)
  const deepExecution = Boolean(facts.deepEngineeringReview && !reviewBlock)
  const contract = acceptanceContractBlock(ticket.stage, deepExecution, facts.testAssetReview)
  const retry = mode ? `这是同一 Ticket 的重试（${mode}），Ticket、Assignment 与阶段都不变，请接着未完成的部分继续。` : ''
  const engineeringContract = deepExecution
    ? ' 深度开发还须填 engineeringReport：scope、findings、tradeoffs、remainingRisks、evidenceLocators、performance。未测填 not-measured，不适用填 not-applicable，均写明原因；实测须引用同口径的基线和改动后正式运行。'
    : facts.deepEngineeringReview && reviewBlock
      ? ' 代码审核应查看开发 Assignment 对应汇报中的 engineeringReport，独立核对方案、风险与测量口径；可定位不等于结论成立。'
      : ''
  const reportContract = `ticketId=${ticket.ticketId}, state="ready"|"blocked"|"failed", summary, evidence=[\n${evidence}\n], deliverables=[...], artifacts=[{"kind":"requirement|proposal|run|document|feedback|defect|ticket|text","id":"...","title":"...","moduleId":"...","path":"...","requirementVersionId":"...（仅需求）"}], unresolved=[...], residualRisks=[{"id":"R-1","statement":"...","impact":"...","mitigation":"...","severity":"low|medium|high"}]（可选，非阻塞残余风险；明确无风险传 []）, requestId="<唯一字符串>"。${engineeringContract}`
  const composed = composeWorkerDispatch({
    ids: [WORKER_DISPATCH_FRAGMENT],
    variables: {
      agentName,
      ticketId: ticket.ticketId,
      goal: ticket.goal,
      stageLabel: stageLabel(ticket.stage),
      stage: ticket.stage,
      permission: permission ? `${permission}。` : '',
      stages: ticket.stages.map(item => stageLabel(item.name)).join(' → '),
      instruction: current,
      stagePlan,
      origin: summarizeDynamic(origin, ticket.goal),
      imported: importedSummary,
      prior,
      acceptance,
      stageRule: stagePrompt.text,
      contract,
      reviewBlock,
      repairBlock,
      reportContract,
      projectRoot: facts.executionRoot ?? ticket.projectRoot,
      retry,
    },
    team: teamRules,
    teamRevision: facts.teamRulesRevision,
    maxChars: PROMPT_BUDGETS.dispatch,
  })
  const role = composePrompt({ ids: [WORKER_ROLE_FRAGMENT] })
  const fragments = [...role.trace.fragments, ...composed.trace.fragments, ...stagePrompt.trace.fragments, ...(facts.reviewFragments ?? [])]
    .filter((item, index, list) => list.findIndex(other => other.id === item.id) === index)
  return { text: composed.text, trace: { ...composed.trace, fragments } }
}

export function buildWorkerPrompt(facts: WorkerPromptFacts): string {
  return buildWorkerPromptWithTrace(facts).text
}
