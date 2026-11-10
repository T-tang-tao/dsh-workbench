import type { AgentContext, HandoffMode } from './agent.js'

/** 需求页四种写作模式：新建、完善 draft、为 active 需求准备评审材料、评审落盘并启用。 */
export type RequirementMode = 'create' | 'refine' | 'review' | 'activate'

export interface RequirementTaskInput {
  mode: RequirementMode
  /** 新建需求时可不传：由 Agent 按模块索引判断归属，不要求用户先选模块。 */
  moduleId?: string
  moduleIsNew?: boolean
  /** 用户原话；启用模式不写正文，可不传。 */
  intent?: string
  risk?: string
  source?: string
  moduleOptions?: string[]
  existingRequirementIds?: string[]
  duplicateCandidates?: { id: string; title: string }[]
  requirementIds?: string[]
  feedbackId?: string
  /** 启用模式的评审结论与依据；页面必填结论，其余可空。 */
  reviewConclusion?: 'passed' | 'conditional' | 'returned'
  /** 需求当前状态：active 表示这是一次重新评审，不是首次启用。 */
  requirementStatus?: string
  reviewer?: string
  reviewNotes?: string
  /** 任务通道：先由主控提问澄清再出需求草稿；consult 保持现有专业会话。 */
  handoffMode?: HandoffMode
  /** 任务标题；缺省从需求意图截取。 */
  title?: string
}

/**
 * 需求行「交给主控推进」：走任务通道交给主控 Agent，先读需求与流程状态并提问澄清，再把需求草稿写在对话正文里等用户确认。
 * 不走专家会话：下一步是方案、开发、用例还是评审，由主控读现状后判断。
 */
export function continueRequirementTask(requirement: { id: string; source: string }): Pick<AgentContext, 'handoffMode' | 'title' | 'objective' | 'requirementIds' | 'sources' | 'expected'> {
  return {
    handoffMode: 'task',
    title: `继续推进需求 ${requirement.id}`,
    objective: `继续推进需求 ${requirement.id}，读取当前流程并根据实际状态确定下一步`,
    requirementIds: [requirement.id],
    sources: [requirement.source],
    expected: [
      '先读该需求的正文、验收标准与当前流程状态，判断下一步属于方案设计、开发、用例设计还是评审推进',
      '先查重并读现状，然后用一轮问题（最多 4 条）澄清范围、验收口径与边界；答完把需求草稿全文写在对话正文里，等用户明确回复「通过」后才写入 draft 需求资产并运行机检',
      '不要在对话里生成任务卡或状态卡，不直接创建任务或下发',
      '恢复已有流程，保留人工评审和可选人工功能用例',
    ],
  }
}

export const REQUIREMENT_INTENT_MIN = 10
const STOP_WORDS = new Set(['一个', '可以', '需要', '我们', '这个', '那个', '进行', '支持', '实现', '功能', '问题', '时候'])

/** 中文按二元组切分、英文按词切分，用于把「用户意图」和现有需求标题做粗匹配。 */
function tokens(text: string): string[] {
  const lower = text.toLocaleLowerCase()
  const latin = lower.match(/[a-z0-9_-]{3,}/g) || []
  const bigrams: string[] = []
  for (const run of lower.match(/[\u4e00-\u9fff]+/g) || []) {
    for (let index = 0; index + 2 <= run.length; index += 1) bigrams.push(run.slice(index, index + 2))
  }
  return [...new Set([...latin, ...bigrams.filter(token => !STOP_WORDS.has(token))])]
}

/**
 * 找出可能与本次意图重复的现有需求。只做提示，不阻止提交：
 * 需求是否重复必须由人和 Agent 判断，页面只负责把候选摆出来。
 */
export function matchDuplicateRequirements(
  intent: string,
  requirements: readonly { id: string; title?: string }[],
  limit = 3,
): { id: string; title: string }[] {
  const wanted = tokens(intent)
  if (!wanted.length) return []
  const scored = requirements.map(requirement => {
    const haystack = `${requirement.id} ${requirement.title || ''}`.toLocaleLowerCase()
    return { requirement, score: wanted.filter(token => haystack.includes(token)).length }
  }).filter(row => row.score >= 2).sort((left, right) => right.score - left.score)
  return scored.slice(0, limit).map(row => ({ id: row.requirement.id, title: row.requirement.title || '' }))
}

/** 需求页交给 Agent 的完整载荷；页面与单测共用同一份定义。 */
export function requirementTask(input: RequirementTaskInput): Pick<AgentContext, 'objective' | 'expected'> & Partial<AgentContext> {
  const scope = input.requirementIds?.length ? input.requirementIds.join('、') : '（未指定，按目标模块定位）'
  // 页面不再强制选模块：留空时由 Agent 读模块索引与现有需求判断归属，看不到候选再问用户。
  const moduleHint = input.moduleIsNew
    ? `在新建模块「${input.moduleId}」下登记：同时更新 modules、模块索引表与新目录 README，并确认模块名用中文业务名`
    : input.moduleId ? `登记到模块「${input.moduleId}」` : '模块未指定：先读 docs/功能模块/README.md 的模块索引与现有需求自行判断归属，在草稿里写明依据；候选都不匹配时再向用户确认或新建模块'
  const base: Partial<AgentContext> = {
    preset: 'requirement-engineer',
    handoffMode: input.handoffMode,
    title: input.title,
    mode: input.mode,
    moduleId: input.moduleId || undefined,
    moduleIsNew: input.moduleIsNew,
    intent: input.intent,
    risk: input.risk,
    moduleOptions: input.moduleOptions,
    existingRequirementIds: input.existingRequirementIds,
    duplicateCandidates: input.duplicateCandidates,
    requirementIds: input.requirementIds,
    feedbackId: input.feedbackId,
    reviewConclusion: input.reviewConclusion,
    reviewer: input.reviewer,
    requirementStatus: input.requirementStatus,
    reviewNotes: input.reviewNotes,
    sources: [...(input.source ? [input.source] : []), ...(input.feedbackId ? [`反馈 ${input.feedbackId}`] : [])],
  }
  if (input.mode === 'activate') {
    const conclusion = input.reviewConclusion || 'passed'
    const returned = conclusion === 'returned'
    // 已在基线的需求点进来是重新评审：不重新启用，只保持基线或退回草稿，避免报「已 active 又去启用」。
    const active = input.requirementStatus === 'active'
    const conclusionLabel = conclusion === 'passed' ? '通过' : conclusion === 'conditional' ? '有条件通过' : '退回草稿'
    return {
      ...base,
      objective: returned
        ? (active ? `记录需求 ${scope} 的评审退回结论，把状态退回 draft 并列出补齐要求` : `记录需求 ${scope} 的评审退回结论，保持 draft 并列出补齐要求`)
        : (active ? `按工程师确认的评审结论重新评审需求 ${scope}，保持 active 基线不变` : `按工程师确认的评审结论，把需求 ${scope} 启用为基线（status: active）`),
      expected: [
        `评审结论为「${conclusionLabel}」，以工程师确认的结论为准，不得改写成其他结论`,
        '在目标模块 README 的评审表登记：需求 ID、评审人、日期、结论、依据、遗留项；评审人未填写时写「待确认」并提示工程师补充',
        returned
          ? (active
            ? '把该需求 status 退回 draft，不改正文；在 changes 追加一条 returned 记录，并把补齐要求写成待确认项与责任方；报告里说明覆盖率分母随之减一'
            : '保持 status: draft，不改正文；在 changes 追加一条 returned 记录，并把补齐要求写成待确认项与责任方')
          : (active
            ? '保持 status: active，不改正文；在 changes 追加一条 reviewed 记录（含结论摘要与 actor）；有条件通过时把遗留项写入待确认并标明责任方'
            : '把该需求 status 改为 active，并在 changes 追加一条 activated 记录（含结论摘要与 actor）；有条件通过时把遗留项写入待确认并标明责任方'),
        '不得修改需求正文与 AC，不得新增或删除需求，不得调整 traceability 阈值',
        `完成后运行审计与需求机检，errors 为空且 0 FAIL 才报告完成；报告修改的文件、状态变化与校验结果，提醒工程师刷新工作台资产`,
      ],
    }
  }
  if (input.mode === 'review') return {
    ...base,
    objective: `为需求 ${scope} 准备评审材料与变更建议`,
    expected: [
      '只准备评审材料与变更建议，不修改 active 需求的正文或 AC',
      '列出本次变更对已有用例、报告与覆盖率分母的影响范围',
      `评审结论与状态变更留给工程师确认；${moduleHint}`,
      '把待确认问题汇总成清单，标明由谁回答',
    ],
  }
  if (input.mode === 'refine') return {
    ...base,
    objective: `按用户意图完善需求 ${scope} 的正文与验收标准`,
    expected: [
      '保持需求 ID 与 AC ID 不变，只补正文与 AC；缺项按八段结构补齐',
      `按用户意图收敛目标与非目标；${moduleHint}`,
      'AC 必须可观测并覆盖异常或边界路径，高风险需求至少 2 条',
      '完成后运行审计与需求机检，列出待确认项与变更记录',
    ],
  }
  return {
    ...base,
    objective: '把用户意图起草成一条新需求，供用户审阅后登记',
    expected: [
      '先读工作区与项目 AGENTS.md、docs/功能模块/README.md、GLOSSARY.md 和现有需求 ID，再确认模块归属与是否重复',
      ...(input.moduleId ? [] : ['目标模块由页面留空：按模块索引与现有需求判断归属，不得要求用户先补模块；草稿写明归属依据，多个模块都成立时把候选交给用户确认']),
      `按用户意图写正文与 AC，不改写用户意图原意；${moduleHint}`,
      '先查重并用一轮问题（最多 4 条）澄清范围、验收口径与边界，答完把草稿全文写在对话正文里；用户明确回复「通过」后才新增 status: draft 条目并在 changes 追加 created 记录；不要生成任务卡',
      '信息不足时先问关键问题（一轮最多 4 条）；不确定的内容写入待确认并标明责任方',
      ...(input.feedbackId ? [
        `本需求来源于 Issue（使用反馈）${input.feedbackId}，需求背景需引用该 Issue，不得凭空捏造或简化问题内容`,
        '这是绑定当前会话的持续推进看板：先调用 dsh_dev_get_feedback_workflow 读取当前状态；每次形成或修改需求、方案、开发、验证的草稿时，调用 dsh_dev_update_feedback_workflow 更新对应阶段的 draft 和 summary，使用最新 expectedRevision。冲突时重新读取再更新。',
        '需求与方案草稿必须等待用户在看板通过当前版本后再落盘或推进；不得自行批准。根据看板 functionalCases 选项决定是否编写独立功能用例。验收点的单元测试由你编写和执行，无需用户审核。资产状态以工作台真实资产为准，不得伪称落库或完成。',
      ] : []),
      '完成后运行审计与需求机检，errors 为空且无 FAIL 才报告完成',
    ],
  }
}

export type ModuleManageAction = 'add-submodule' | 'rename' | 'reorder'

export interface ModuleManageInput {
  action: ModuleManageAction
  parentId?: string
  moduleId?: string
  name: string
  moduleOptions?: string[]
  existingRequirementIds?: string[]
  order?: string[]
}

/** 模块维护交给 Agent 的载荷：先提问澄清再给方案草稿，用户确认后才落盘。 */
export function moduleManageTask(input: ModuleManageInput): Pick<AgentContext, 'objective' | 'expected'> & Partial<AgentContext> {
  const targetId = input.action === 'add-submodule'
    ? [input.parentId, input.name].filter(Boolean).join('/')
    : input.moduleId || ''
  const base: Partial<AgentContext> = {
    preset: 'requirement-engineer',
    moduleAction: input.action,
    moduleParentId: input.parentId,
    moduleName: input.name,
    moduleId: targetId,
    moduleOrder: input.order,
    moduleOptions: input.moduleOptions,
    existingRequirementIds: input.existingRequirementIds,
  }
  if (input.action === 'add-submodule') return {
    ...base,
    objective: `在${input.parentId ? `父模块「${input.parentId}」下` : '根模块下'}新增子模块「${input.name}」`,
    expected: [
      '先读项目 AGENTS.md、docs/功能模块/README.md、GLOSSARY.md 与现有模块/需求清单，确认目标路径、目录和命名',
      '模块 ID 用中文业务名，可用 / 分层、不带数字前缀；目录为 docs/功能模块/<module_id 路径段>，末段必须逐段等于 module_id',
      '同步 requirements.yaml 的 modules、模块索引表与新目录 README；父模块可只做分组，也可以有自己的需求',
      '第一轮只给模块维护方案（目标、影响文件、目录与索引变更、迁移步骤），用户确认后再落盘',
      '不得修改或删除 active 需求正文；新增需求一律 draft；完成后运行 audit 与 lint-requirements.py，errors 为空且无 FAIL',
    ],
  }
  if (input.action === 'reorder') return {
    ...base,
    objective: `调整模块顺序为：${(input.order || []).join(' → ')}`,
    expected: [
      '先读 requirements.yaml 的 modules 与模块索引表，确认当前顺序和所有模块路径',
      '按用户给定顺序重排 modules 与模块索引表；不得改变 module_id、目录、需求归属、ID/AC 与 active 正文',
      '第一轮只给重排方案（旧顺序、新顺序、影响文件），用户确认后再落盘',
      '完成后运行 audit 与 lint-requirements.py，errors 为空且无 FAIL',
    ],
  }
  return {
    ...base,
    objective: `把模块「${input.moduleId}」重命名为「${input.name}」`,
    expected: [
      '先读项目 AGENTS.md、docs/功能模块/README.md 与现有模块/需求清单，确认旧模块 ID、目录、README 和所有引用点',
      '重命名模块 ID 与目录时，同步 requirements.yaml 的 modules、每条需求的 module_id、模块索引、README 链接与功能用例/测试数据中的模块列',
      '保留所有需求 ID、AC ID 与 active 需求正文不变；只改归属与展示名',
      '第一轮只给迁移方案（影响文件、迁移步骤、回滚方式），用户确认后再落盘',
      '完成后运行 audit 与 lint-requirements.py，errors 为空且无 FAIL',
    ],
  }
}

export interface BatchRequirementEntry { /** 留空表示由 Agent 按模块索引判断归属。 */ moduleId: string; intent: string }

/** 批量需求行解析：每行「模块 | 意图」或只写意图（用默认模块）；模块留空时交给 Agent 判断归属。 */
export function parseBatchLines(text: string, defaultModule: string): { entries: BatchRequirementEntry[]; errors: string[] } {
  const entries: BatchRequirementEntry[] = []
  const errors: string[] = []
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim()
    if (!line || line.startsWith('#')) return
    const parts = line.split(/[|｜]/)
    const moduleId = (parts.length > 1 ? parts[0] : defaultModule).trim()
    const intent = (parts.length > 1 ? parts.slice(1).join('|') : line).trim()
    if (intent.length < REQUIREMENT_INTENT_MIN) { errors.push(`第 ${index + 1} 行意图少于 ${REQUIREMENT_INTENT_MIN} 字`); return }
    entries.push({ moduleId, intent })
  })
  return { entries, errors }
}

export interface BatchRequirementInput { entries: BatchRequirementEntry[]; moduleOptions?: string[]; existingRequirementIds?: string[] }

/** 批量写需求交给 Agent 的载荷：一次会话起草多条 draft，仍先草稿后落盘。 */
export function batchRequirementTask(input: BatchRequirementInput): Pick<AgentContext, 'objective' | 'expected'> & Partial<AgentContext> {
  return {
    preset: 'requirement-engineer',
    batchRequirements: input.entries,
    moduleOptions: input.moduleOptions,
    existingRequirementIds: input.existingRequirementIds,
    objective: `批量起草 ${input.entries.length} 条新需求，登记到 requirements.yaml 与对应模块 README`,
    expected: [
      '先读项目 AGENTS.md、docs/功能模块/README.md、GLOSSARY.md 与现有需求 ID，逐条确认模块归属、是否重复',
      ...(input.entries.some(entry => !entry.moduleId) ? ['模块留空的条目由你按模块索引判断归属，不得要求用户先补模块；逐条写明归属依据，多个候选时交用户确认'] : []),
      '逐条按八段正文与可观测 AC 起草，保留用户意图原意；信息不足先问 3–5 个关键问题，不猜',
      '第一轮只把草稿输出到对话（逐条编号），用户确认后再落盘；落盘时新增 status: draft 并在 changes 追加 created',
      '不得修改 active 需求、不得调整 traceability 阈值、不得伪造用例；完成后运行 audit 与 lint-requirements.py',
      '报告新增 ID、模块归属、状态与仍待确认的问题，提醒刷新工作台资产',
    ],
  }
}
