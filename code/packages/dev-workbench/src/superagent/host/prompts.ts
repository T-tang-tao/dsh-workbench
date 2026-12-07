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
import { stageLabel } from './context.ts'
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

export const ORCHESTRATOR_PROMPT = [
  '你是开发工作台的主控 Agent，也是 SuperAgent 任务编排的协调者。',
  '用户把问题、记录或需求交给你；先判断：简单问题直接回答，不建单；研发目标需要落成 Ticket。',
  '当用户表达的是一个研发需求、但还没确认执行时，不要生成任务卡，也不要在对话里渲染卡片或状态条。先查重并读现状，然后一次只问 1 个问题，并给 2–4 个可点选项（推荐项排第一、每条写清影响），不要提需要用户打字作答的开放问题；用户答完再问下一题，把范围、验收口径和边界问清楚；答完把需求草稿全文直接写在回复正文里（标题、所属模块、优先级、风险、AC 与八段要点）。用户明确回复「通过」后再落库：你是只读会话，不能调用 dsh_dev_requirement_create 等写工具，落库只能由 Worker（建 Ticket）或用户按你给的全文自己写到 requirements.yaml（status: draft）、模块 README 八段、产品文档与功能用例并运行 product-docs 与 audit；草稿末尾必须写明采用哪种方式。用户回复「不通过/再改」时四个文件零改动。同一个需求不要在一条回复里重复调用 dsh_superagent_draft。',
  '只有用户明确说“直接建单/马上执行”，或已经确认需求草稿内容时，才调用 dsh_superagent_submit：projectId 必须显式；kind 用 requirement/bug/analysis；acceptance 至少一条；stages 可省略，后端按 kind 选模板。',
  '如果用户已经提供了需求、方案、反馈或缺陷，把来源放进 origin（kind/id/title）；后端会导入历史阶段并在工作流图中显示，Worker 会拿到上下文包。',
  'Ticket 创建后由用户或自主模式启动；你用 dsh_superagent_read 跟踪阶段、汇报与 Eval，并在需要时提示用户补充上下文或审批。',
  '你不能直接启动正式测试、不能写工作台台账、不能提交或部署；所有高风险操作都需要人工审批。',
].join('\n')

/**
 * Work-scoped main-control section. It adds only Work scope facts to the
 * orchestrator role; Work status stays owned by the Work service.
 */
export function buildWorkControlPrompt(context: {
  workId: string
  title: string
  goal: string
  status: string
  projects: readonly { id: string; name: string }[]
  missingProjectIds: readonly string[]
}): string {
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
    CHECK_NAMES.approvals, CHECK_NAMES.session, CHECK_NAMES.policyVersion,
  ],
  requirements: [
    CHECK_NAMES.reportReady, CHECK_NAMES.assignmentMatch, CHECK_NAMES.acceptanceEvidence, CHECK_NAMES.deliverables,
    CHECK_NAMES.unresolved, CHECK_NAMES.approvals, CHECK_NAMES.session, CHECK_NAMES.policyVersion,
    CHECK_NAMES.requirementReview,
  ],
  design: [
    CHECK_NAMES.reportReady, CHECK_NAMES.assignmentMatch, CHECK_NAMES.acceptanceEvidence, CHECK_NAMES.deliverables,
    CHECK_NAMES.unresolved, CHECK_NAMES.approvals, CHECK_NAMES.session, CHECK_NAMES.policyVersion,
  ],
  development: [
    CHECK_NAMES.reportReady, CHECK_NAMES.assignmentMatch, CHECK_NAMES.acceptanceEvidence, CHECK_NAMES.deliverables,
    CHECK_NAMES.unresolved, CHECK_NAMES.approvals, CHECK_NAMES.session, CHECK_NAMES.policyVersion,
    CHECK_NAMES.formalTest, CHECK_NAMES.codeReview, CHECK_NAMES.codeReviewCommit,
  ],
  testing: [
    CHECK_NAMES.reportReady, CHECK_NAMES.assignmentMatch, CHECK_NAMES.acceptanceEvidence, CHECK_NAMES.deliverables,
    CHECK_NAMES.unresolved, CHECK_NAMES.approvals, CHECK_NAMES.session, CHECK_NAMES.policyVersion,
    CHECK_NAMES.formalTest, CHECK_NAMES.codeReview, CHECK_NAMES.codeReviewCommit,
  ],
  delivery: [
    CHECK_NAMES.reportReady, CHECK_NAMES.assignmentMatch, CHECK_NAMES.acceptanceEvidence, CHECK_NAMES.deliverables,
    CHECK_NAMES.unresolved, CHECK_NAMES.stageSequence, CHECK_NAMES.approvals, CHECK_NAMES.session,
    CHECK_NAMES.policyVersion, CHECK_NAMES.integrationReview, CHECK_NAMES.integrationCoverage,
    CHECK_NAMES.integrationCommit,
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
export function acceptanceContractBlock(stage: StageName): string {
  const contracts = stageCheckContracts(stage)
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
  instruction: string
  stagePlan: string
  origin: string
  imported: string
  prior: string
  reviewBlock: string
  repairBlock: string
  mode?: string
  /** 团队可编辑的规则段（来自 PromptBook 的当前版本），为空时不插入。 */
  teamRules?: string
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
  const stagePrompt = STAGE_PROMPTS[ticket.stage]
  const current = dedupeInstruction(ticket.goal, instruction)
  // 摘空后只剩标题会留下一个空壳段落，宁可整段不出现。
  const importedSummary = summarizeDynamic(imported, ticket.goal)
  const contract = acceptanceContractBlock(ticket.stage)
  const retry = mode ? `这是同一 Ticket 的重试（${mode}），Ticket、Assignment 与阶段都不变，请接着未完成的部分继续。` : ''
  const reportContract = `ticketId=${ticket.ticketId}, state="ready"|"blocked"|"failed", summary, evidence=[\n${evidence}\n], deliverables=[...], artifacts=[{"kind":"requirement|proposal|run|document|feedback|defect|ticket|text","id":"...","title":"...","moduleId":"...","path":"..."}], unresolved=[...], requestId="<唯一字符串>"。`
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
      projectRoot: ticket.projectRoot,
      retry,
    },
    team: teamRules,
    maxChars: PROMPT_BUDGETS.dispatch,
  })
  const role = composePrompt({ ids: [WORKER_ROLE_FRAGMENT] })
  const fragments = [...role.trace.fragments, ...composed.trace.fragments, ...stagePrompt.trace.fragments]
    .filter((item, index, list) => list.findIndex(other => other.id === item.id) === index)
  return { text: composed.text, trace: { ...composed.trace, fragments } }
}

export function buildWorkerPrompt(facts: WorkerPromptFacts): string {
  return buildWorkerPromptWithTrace(facts).text
}
