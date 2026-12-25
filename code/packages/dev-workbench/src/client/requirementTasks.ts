import type { AgentContext, HandoffMode } from './agent.js'
import { requirementTaskRule } from './clientHandoffRules.js'

/** 需求页三种写作模式：新建、完善 draft、为 active 需求准备只读评审材料。 */
export type RequirementMode = 'create' | 'refine' | 'review'

export interface RequirementTaskInput {
  mode: RequirementMode
  /** 新建需求时可不传：由 Agent 按模块索引判断归属，不要求用户先选模块。 */
  moduleId?: string
  moduleIsNew?: boolean
  /** 用户原话；评审模式不写正文，可不传。 */
  intent?: string
  risk?: string
  source?: string
  moduleOptions?: string[]
  existingRequirementIds?: string[]
  duplicateCandidates?: { id: string; title: string }[]
  requirementIds?: string[]
  feedbackId?: string
  /** 版本计划上下文：录入的需求仍需人工确认后才加入版本集合。 */
  releaseId?: string
  releaseName?: string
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
      requirementTaskRule('continueRead'),
      requirementTaskRule('continueClarify'),
      requirementTaskRule('continueNoTicket'),
      requirementTaskRule('continueReview'),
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
    : input.moduleId ? `登记到模块「${input.moduleId}」` : requirementTaskRule('unassignedModule')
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
    releaseId: input.releaseId,
    releaseName: input.releaseName,
    sources: [...(input.source ? [input.source] : []), ...(input.feedbackId ? [`反馈 ${input.feedbackId}`] : [])],
  }
  // Task handoff uses the read-only orchestrator, not the legacy specialist's bound workflow.
  if (input.mode === 'create' && input.feedbackId && input.handoffMode === 'task') return {
    ...base,
    objective: requirementTaskRule('feedbackTaskGoal'),
    expected: [
      requirementTaskRule('feedbackTaskRead'),
      `来源反馈：${input.feedbackId}；${moduleHint}`,
      requirementTaskRule('feedbackTaskDraft'),
      requirementTaskRule('createOpenQuestions'),
      ...(input.releaseId ? [`仅记录目标版本 ${input.releaseId}，不得直接写入版本计划。`] : []),
    ],
  }
  if (input.mode === 'review') return {
    ...base,
    objective: `为需求 ${scope} 准备评审材料与变更建议`,
    expected: [
      requirementTaskRule('reviewReadOnly'),
      requirementTaskRule('reviewEvidence'),
      `评审结论、人工确认、人工审批与启用只能由人完成；Agent 不得调用审批或启用接口；${moduleHint}`,
      requirementTaskRule('reviewQuestions'),
    ],
  }
  if (input.mode === 'refine') return {
    ...base,
    objective: `按用户意图完善需求 ${scope} 的正文与验收标准`,
    expected: [
      requirementTaskRule('refineStableIds'),
      `按用户意图收敛目标与非目标；${moduleHint}`,
      requirementTaskRule('refineSaveDraft'),
      requirementTaskRule('refineAcceptance'),
      requirementTaskRule('refineVerify'),
    ],
  }
  return {
    ...base,
    objective: requirementTaskRule('createGoal'),
    expected: [
      requirementTaskRule('createSources'),
      ...(input.moduleId ? [] : [requirementTaskRule('createModuleAbsent')]),
      `按用户意图写正文与 AC，不改写用户意图原意；${moduleHint}`,
      requirementTaskRule('createClarify'),
      requirementTaskRule('createOpenQuestions'),
      ...(input.releaseId ? [`本需求用于版本计划 ${input.releaseId}${input.releaseName ? `（${input.releaseName}）` : ''}：调用 dsh_dev_create_requirement_draft 时必须带 releaseId，保存 Draft 后由工具自动加入该版本；返回 releaseJoined=false 时如实报告失败，不得声称已加入，不得推进版本状态`] : []),
      ...(input.feedbackId ? [
        `本需求来源于 Issue（使用反馈）${input.feedbackId}，需求背景需引用该 Issue，不得凭空捏造或简化问题内容`,
        requirementTaskRule('feedbackWorkflow'),
        requirementTaskRule('feedbackHumanApproval'),
      ] : []),
      requirementTaskRule('createVerify'),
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
      requirementTaskRule('addModuleSources'),
      requirementTaskRule('addModuleNaming'),
      requirementTaskRule('addModuleSync'),
      requirementTaskRule('addModulePlan'),
      requirementTaskRule('addModuleVerify'),
    ],
  }
  if (input.action === 'reorder') return {
    ...base,
    objective: `调整模块顺序为：${(input.order || []).join(' → ')}`,
    expected: [
      requirementTaskRule('reorderRead'),
      requirementTaskRule('reorderScope'),
      requirementTaskRule('reorderPlan'),
      requirementTaskRule('reorderVerify'),
    ],
  }
  return {
    ...base,
    objective: `把模块「${input.moduleId}」重命名为「${input.name}」`,
    expected: [
      requirementTaskRule('renameRead'),
      requirementTaskRule('renameSync'),
      requirementTaskRule('renameStableIds'),
      requirementTaskRule('renamePlan'),
      requirementTaskRule('renameVerify'),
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

/** 外部需求文档导入：原文只在交接提示词里，不先落库。 */
export const INTAKE_DOCUMENT_MIN = 20
export const INTAKE_DOCUMENT_MAX = 30000

export interface DocumentIntakeInput {
  title?: string
  source?: string
  content: string
  releaseId?: string
  releaseName?: string
}

/** 需求文档转换交接：先转换表与影响模块，确认后才按文档门槛保存 Draft。 */
export function documentIntakeTask(input: DocumentIntakeInput): Pick<AgentContext, 'preset' | 'mode' | 'title' | 'documentIntake' | 'releaseId' | 'releaseName' | 'objective' | 'expected'> {
  const title = input.title?.trim() || '外部需求文档'
  return {
    preset: 'requirement-engineer',
    mode: 'create',
    title: `导入需求文档：${title}`,
    documentIntake: {
      title,
      source: input.source?.trim() || '',
      content: input.content.trim(),
      ...(input.releaseId ? { releaseId: input.releaseId, releaseName: input.releaseName || '' } : {}),
    },
    ...(input.releaseId ? { releaseId: input.releaseId, releaseName: input.releaseName || '' } : {}),
    objective: `把外部需求文档「${title}」转换成工作台需求候选、影响模块与基线文档缺口，经人工确认后按模块文档门槛落库`,
    expected: [
      requirementTaskRule('intakeRead'),
      requirementTaskRule('intakeOutputs'),
      requirementTaskRule('intakeConfirm'),
      requirementTaskRule('intakeSaveDraft'),
      requirementTaskRule('intakeActiveGate'),
      requirementTaskRule('intakeVerify'),
    ],
  }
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
      requirementTaskRule('batchRead'),
      ...(input.entries.some(entry => !entry.moduleId) ? [requirementTaskRule('batchChooseModule')] : []),
      requirementTaskRule('batchWrite'),
      requirementTaskRule('batchSave'),
      requirementTaskRule('batchVerify'),
      requirementTaskRule('batchReport'),
    ],
  }
}
