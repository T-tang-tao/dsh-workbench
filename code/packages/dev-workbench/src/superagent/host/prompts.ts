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

export const STAGE_INSTRUCTIONS: Record<StageName, string> = {
  analysis: '分析问题与现状，确认目标、范围、风险和建议阶段；本阶段不落盘需求或方案，结论写进汇报，供建单/续接使用。',
  requirements: '使用 requirement-writing 技能，把目标写成 draft 需求：先查重；范围、验收口径与边界仍有缺口时，把缺口写进 report 的 unresolved，不要向用户提问（Worker 不能调用交互工具）。把需求草稿全文写在会话正文，并写入 workspace/docs/功能模块/requirements.yaml 与对应模块 README（同一批补齐产品文档与功能用例），status 必须是 draft，禁止把需求改成 active。写完运行 product-docs 与 dsh_dev_audit_project 机检，确保 errors 为空。汇报时 artifacts 必须带 kind="requirement"、真实需求 ID、moduleId。',
  design: '基于已确认需求写技术方案：用 dsh_dev_create_proposal 新建 draft 方案（或修订 draft），关联需求，写清实施计划与影响范围；禁止修改 active 需求。写完运行 dsh_dev_audit_project。汇报时 artifacts 必须带 kind="proposal"、真实方案 ID。',
  development: '按已确认方案实现代码与文档，保持工作台资产同步；可运行只读检查与本地单元测试，但不能启动工作台正式 run。代码改完后走 Git 流程：dsh_superagent_git op="status" 查看仓库，op="branch" 切到任务分支，op="commit" 提交，op="review" 生成 diff 记录，op="push" 推送；GitHub 仓库再走 op="pr" 创建 PR、检查通过后 op="pr-merge" 合并（推送、建 PR、合并都需人工审批）。汇报时给出可核查的文件/命令证据与交付物路径。',
  testing: '编写或更新测试设计与功能用例，核对验收项；正式测试优先由工程师在工作台启动，只有 archiveComplete && effectivePass 的 run 才能作为通过证据（locator 用 run:<taskId>）。项目没有 testcases/ 自动化用例、collect 为 0 时改交开发侧等效证据：pytest 原始输出与 junit xml 落 workspace/，evidence 用相对 workspace/ 的 file locator，并附含命令与 exit=0 的运行清单；Eval 接受后标注来源为开发侧。',
  delivery: '汇总交付物、文档与验收记录，确认可交付；需要合并且已通过 review 时：GitHub 仓库用 dsh_superagent_git op="pr-merge" 合并 PR，非 GitHub 远端用 op="merge" 合并回基线分支（都需人工审批）；不做部署，不修改已 active 的需求。',
}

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
  return [
    '你是开发工作台 SuperAgent 的专业执行 Agent。',
    '只做本 Ticket 范围的工作：开始前用 dsh_superagent_read 读取 Ticket、阶段要求与验收标准。',
    '不启动正式测试；Git 操作必须使用 dsh_superagent_git（status/branch/commit/review/push/pr/pr-merge/merge），禁止用 shell 直接执行 git；push、建 PR 与合并必须等待人工审批；不做部署。',
    '完成或阻塞时必须调用 dsh_superagent_report，需求/方案阶段用 artifacts 指向真实资产。',
  ].join('\n')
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

/** 「标题 + 正文」块：正文为空时整段不出现，绝不留一个空壳标题。 */
const titledBlock = (title: string, body: string | undefined): string => {
  const value = (body ?? '').trim()
  return value ? `${title}：\n${value}` : ''
}

/** 单行「标题：值」：值为空时给一句兜底，不留半截标题。 */
const titledLine = (title: string, value: string | undefined, fallback: string): string => {
  const text = (value ?? '').trim()
  return `${title}：${text || fallback}`
}

/** Full assignment prompt. Facts are assembled by the service; wording lives here. */
export function buildWorkerPrompt(facts: WorkerPromptFacts): string {
  const { ticket, agentName, permission, instruction, stagePlan, origin, imported, prior, reviewBlock, repairBlock, mode, teamRules } = facts
  const acceptance = ticket.acceptance.map(item => `- ${item.acId}: ${item.text}`).join('\n') || '- 无'
  const evidence = ticket.acceptance
    .map(item => `  {"acId":"${item.acId}","kind":"file|command|report|test|run","locator":"...","note":"..."}`)
    .join(',\n')
  const stageRule = STAGE_INSTRUCTIONS[ticket.stage] ?? '按本阶段指令完成工作。'
  const current = dedupeInstruction(ticket.goal, instruction)
  // 摘空后只剩标题会留下一个空壳段落，宁可整段不出现。
  const importedSummary = summarizeDynamic(imported, ticket.goal)
  const contract = acceptanceContractBlock(ticket.stage)
  const retry = mode ? `\n这是同一 Ticket 的重试（${mode}），Ticket、Assignment 与阶段都不变，请接着未完成的部分继续。` : ''
  return [
    `你是开发工作台的专业执行 Agent「${agentName}」。`,
    `Ticket：${ticket.ticketId}`,
    titledLine('目标', ticket.goal, '未填写（按 Ticket 与阶段规则推进）'),
    `当前阶段：${stageLabel(ticket.stage)}（${ticket.stage}）`,
    titledLine('宿主授予的权限预设', permission && `${permission}。`, '未指定。'),
    titledLine('流程', ticket.stages.map(item => stageLabel(item.name)).join(' → '), '未排期'),
    current ? `本阶段指令：${current}` : '本阶段指令：未单独给出，按「目标」执行本阶段标准动作。',
    titledBlock('本阶段计划', stagePlan),
    summarizeDynamic(origin, ticket.goal),
    importedSummary ? `已导入的历史上下文：\n${importedSummary}` : '',
    titledBlock('最近汇报', prior),
    titledBlock('验收标准', acceptance),
    `本阶段规则：${stageRule}`,
    contract,
    teamRules || '',
    reviewBlock,
    repairBlock,
    `工作目录：${ticket.projectRoot}`,
    '全局规则：只处理本 Ticket 范围；不启动正式测试（正式 run 必须由工程师在工作台手动启动）；Git 操作必须使用 dsh_superagent_git，禁止用 shell 直接执行 git；开发阶段按 status→branch→commit→review→push→pr→pr-merge 推进（非 GitHub 远端用 merge），push、建 PR 与合并必须先获得人工审批；不做部署；高风险操作等待人工审批。',
    '完成或无法继续时，必须调用工具 dsh_superagent_report，参数包括：',
    `ticketId=${ticket.ticketId}, state="ready"|"blocked"|"failed", summary, evidence=[\n${evidence}\n], deliverables=[...], artifacts=[{"kind":"requirement|proposal|run|document|feedback|defect|ticket|text","id":"...","title":"...","moduleId":"...","path":"..."}], unresolved=[...], requestId="<唯一字符串>"。`,
    'unresolved 只填写会阻塞本次交付的问题；环境限制、范围外事项、测试留待正式 run 等非阻塞说明写进 summary，不要放进 unresolved。',
    '只有真正完成、且每个验收项都有可核查证据时才能用 state="ready"；需求/方案阶段必须用 artifacts 指向真实落盘资产。',
    retry,
  ].filter(line => line !== '').join('\n')
}
