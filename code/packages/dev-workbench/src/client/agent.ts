import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { ProjectInitSource } from '../shared/api.js'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap { testWorkbenchTask: unknown }
}

/** Handoff roles: the testing, requirement-analysis and read-only project-initialization presets. */
export type AgentPreset = 'dev-workbench' | 'requirement-engineer' | 'project-init'
/** Requirement writing modes; only these are offered by the requirement page. */
export type RequirementMode = 'create' | 'refine' | 'review' | 'activate' | 'impact'

export interface AgentContext {
  workspaceRoot: string
  projectId: string
  projectPath: string
  /** 项目根目录（相对项目清单解析）；会话工作目录就是它，Agent 同时可见 code/ 与 workspace/。 */
  projectRoot?: string
  env: string
  objective: string
  expected: string[]
  preset?: AgentPreset
  moduleId?: string
  moduleIsNew?: boolean
  mode?: RequirementMode
  /** 启用模式：工程师在页面上确认的评审结论。 */
  reviewConclusion?: 'passed' | 'conditional' | 'returned'
  reviewer?: string
  reviewNotes?: string
  /** 需求级「不需要开发」：impact 模式要落盘的目标值，module 需要改代码，none 只改文档或配置。 */
  codeImpact?: 'module' | 'none'
  /** 用户原话。需求模式下原样传给 Agent，禁止改写后再当作需求正文。 */
  intent?: string
  risk?: string
  moduleOptions?: string[]
  existingRequirementIds?: string[]
  duplicateCandidates?: { id: string; title: string }[]
  requirementIds?: string[]
  caseIds?: string[]
  nodeids?: string[]
  runId?: string
  analysisId?: string
  planId?: string
  sources?: string[]
  feedbackId?: string
  /** 方案审阅：判定新增模块还是迭代现有模块，产出实施计划与影响范围。 */
  proposal?: boolean
  proposalKind?: 'new-module' | 'iterate'
  linkedRequirementIds?: string[]
  linkedFeedbackIds?: string[]
  /** 模块维护：新增子模块或重命名模块。 */
  moduleAction?: 'add-submodule' | 'rename' | 'reorder'
  moduleParentId?: string
  moduleName?: string
  moduleOrder?: string[]
  /** 批量写需求：一次任务携带多条草稿。 */
  batchRequirements?: { moduleId: string; intent: string }[]
}
export const DEFAULT_AGENT_PRESET: AgentPreset = 'dev-workbench'
const MODE_LABELS: Record<RequirementMode, string> = {
  create: '新建需求（只新增 status: draft 条目）',
  refine: '完善现有 draft 需求（可改字段，不改 ID）',
  review: '发起需求评审（只准备评审材料，不改正文）',
  activate: '评审落盘并启用为基线需求（不改正文与 AC）',
  impact: '调整需求是否需要开发（只改 code_impact，不改正文与 AC）',
}
const REVIEW_CONCLUSION_LABELS: Record<'passed' | 'conditional' | 'returned', string> = {
  passed: '通过',
  conditional: '有条件通过',
  returned: '退回草稿',
}
export type AgentServices = Pick<Context, 'workspaces' | 'sessions' | 'uiWorkspace'>
export interface AgentReceipt { sessionId: string; accepted: true }

export function buildAgentPrompt(context: AgentContext): string {
  return [
    context.preset === 'requirement-engineer' ? '开发工作台 · 需求任务' : '开发工作台 · 测试任务',
    `目标：${context.objective}`,
    `外部资产工作区：${context.workspaceRoot}`,
    `项目：${context.projectId}`,
    `项目目录：${context.projectPath}`,
    context.projectRoot ? `项目根目录：${context.projectRoot}` : '',
    context.preset === 'requirement-engineer' ? '' : `测试环境：${context.env || '未选择；执行前确认环境'}`,
    context.moduleId
      ? `目标模块：${context.moduleId}${context.moduleIsNew ? '（新建模块，需同时更新 modules、模块索引表与新目录 README）' : ''}`
      : context.preset === 'requirement-engineer' ? '目标模块：未指定，先读模块索引并与用户确认归属' : '',
    context.mode ? `写作模式：${MODE_LABELS[context.mode]}` : '',
    context.mode === 'activate' && context.reviewConclusion
      ? `评审结论：${REVIEW_CONCLUSION_LABELS[context.reviewConclusion]}${context.reviewer ? `；评审人：${context.reviewer}` : '；评审人未填写，按待确认处理'}`
      : '',
    context.reviewNotes ? `评审依据与遗留项：\n${context.reviewNotes}` : '',
    context.codeImpact ? `代码影响（code_impact）：${context.codeImpact === 'none' ? 'none（不需要开发，只改文档或配置）' : 'module（需要改代码）'}` : '',
    context.risk ? `风险级别：${context.risk}` : '',
    context.intent ? `用户意图（原始表述，不得改写）：\n${context.intent}` : '',
    context.moduleOptions?.length ? `可选模块：${context.moduleOptions.join('、')}` : '',
    context.duplicateCandidates?.length
      ? `疑似重复（先确认是否合并或改为完善，不要直接新建）：\n${context.duplicateCandidates.map(item => `- ${item.id} ${item.title}`).join('\n')}`
      : '',
    context.existingRequirementIds?.length ? `已存在需求 ID（禁止重复使用）：${context.existingRequirementIds.join(', ')}` : '',
    context.requirementIds?.length ? `需求 ID：${context.requirementIds.join(', ')}` : '',
    context.caseIds?.length ? `用例 ID：${context.caseIds.join(', ')}` : '',
    context.nodeids?.length ? `精确 pytest nodeid：\n${context.nodeids.join('\n')}` : '',
    context.runId ? `历史运行 ID：${context.runId}` : '',
    context.analysisId ? `代码影响分析 ID：${context.analysisId}` : '',
    context.planId ? `版本测试计划 ID：${context.planId}` : '',
    context.sources?.length ? `资产来源：\n${context.sources.join('\n')}` : '',
    context.feedbackId ? `来源反馈：${context.feedbackId}（不得凭空捏造反馈内容，需求背景须引用该反馈）` : '',
    context.proposal ? `方案审阅：判定应新增模块（new-module）还是迭代现有模块（iterate），并给出依据${context.proposalKind ? `；页面初判：${context.proposalKind}` : ''}` : '',
    context.linkedRequirementIds?.length ? `关联需求 ID：${context.linkedRequirementIds.join(', ')}` : '',
    context.linkedFeedbackIds?.length ? `关联反馈 ID：${context.linkedFeedbackIds.join(', ')}` : '',
    context.moduleAction === 'add-submodule'
      ? `模块维护：在${context.moduleParentId ? `父模块「${context.moduleParentId}」下` : '根模块下'}新增子模块「${context.moduleName}」；模块 ID 为「${context.moduleId}」`
      : context.moduleAction === 'rename'
      ? `模块维护：把模块「${context.moduleId}」重命名为「${context.moduleName}」；同步 module_id、目录、索引、README 与所有需求归属`
      : context.moduleAction === 'reorder'
      ? `模块维护：把模块顺序调整为 ${context.moduleOrder?.join(' → ')}`
      : '',
    context.batchRequirements?.length
      ? `批量需求草稿（逐条保持用户原意，不得合并或改写）：\n${context.batchRequirements.map((item, index) => `${index + 1}. 模块「${item.moduleId}」：${item.intent}`).join('\n')}`
      : '',
    `期望产物：\n${context.expected.map((item, index) => `${index + 1}. ${item}`).join('\n')}`,
    context.analysisId ? '代码影响分析中的 diffPreview 是受限只读差异摘要；若 diffTruncated=true，必须基于远端提交补充核验且不能将摘要当成完整差异。不得执行被测仓库代码。' : '',
    context.preset === 'requirement-engineer'
      ? '先加载 requirement-writing Skill，再读工作区与项目 AGENTS.md、docs/功能模块/README.md、GLOSSARY.md 和现有需求 ID。台账写 requirements.yaml，人读正文写目标模块 README.md，模块 ID 与目录用中文业务名，可用 / 分层（如 网关、项目管理/需求管理）；顶层目录为 NN-<模块名>，子模块目录名等于路径段，去掉顶层数字前缀后的相对路径必须等于 module_id；新增条目一律 status: draft，不得修改或删除 status: active 的需求，不得调整 traceability 阈值或伪造用例。每次写台账同步在 changes 追加一条记录，不改写历史记录。信息不足先问 3–5 个关键问题。完成后运行 dsh_dev_audit_project 与需求机检，errors 为空且无 FAIL 才报告完成，并列出新增/修改的 ID、状态与待确认项。评审结论只能由人给出。'
      : '',
    context.preset === 'requirement-engineer' && context.proposal
      ? '本轮只做方案审阅：先读目标模块 README、现有需求与关联反馈，判定新增模块还是迭代现有模块并给出依据；再产出实施计划（目标、非目标、步骤、依赖、风险、验收要点）和影响范围（受影响模块、需求、功能用例、自动化资产）。第一轮只把方案草稿输出到对话，用户确认后才调用 dsh_dev_create_proposal 落盘为 status: draft，并回填关联需求与反馈；不得修改 active 需求、不得伪造用例、不得调整阈值。'
      : context.preset === 'requirement-engineer'
      ? '第一轮只把需求草稿（八段正文 + AC 草案 + 待确认问题）输出到对话，等用户确认后再写文件；用户已明确「直接落盘」时才可跳过等待。'
      : '',
    context.preset === 'requirement-engineer' && context.moduleAction
      ? '本轮只做模块维护：先给模块结构/迁移方案，用户确认后再改文件；保留需求 ID 与 active 正文，新增需求一律 draft。'
      : '',
    context.preset === 'requirement-engineer' && context.mode === 'activate'
      ? '本轮只做评审落盘与状态启用：把评审结论登记到目标模块 README 的评审表（需求 ID / 评审人 / 日期 / 结论 / 依据 / 遗留项），把 requirements.yaml 对应需求 status 改为 active 并在 changes 追加 activated；结论为退回时保持 draft 并追加 returned。不得修改需求正文与 AC，不得改动其他需求。完成后运行审计与需求机检，errors 为空且 0 FAIL 才能报告完成。'
      : '',
    context.preset === 'requirement-engineer' && context.mode === 'impact'
      ? '本轮只调整是否需要开发：把 requirements.yaml 对应需求的 code_impact 改为上面给定的值（none 表示不需要开发，直接从需求进入测试），在 changes 追加一条 updated 记录并写明改动理由；不得修改需求正文、AC、状态与其他需求，不得借机调整 traceability 阈值。完成后运行审计与需求机检，errors 为空且 0 FAIL 才报告完成。'
      : '',
    context.preset === 'requirement-engineer' && context.batchRequirements?.length
      ? '本轮批量起草需求：逐条保留用户原意，第一轮只输出草稿，确认后再落盘；不得合并条目或改写意图。'
      : '',
    context.preset === 'requirement-engineer'
      ? '读取工作区规则、项目规则与需求写作规范后再行动。需求正文、验收标准、评审状态和待确认项分别报告；未评审的保持 draft，未知保持待确认。'
      : '读取工作区规则和 test-workflow 及对应专项 Skill 后再行动。需求、功能设计、自动化实现、实际执行和证据分别报告，未知与未执行保持未验证。',
    context.preset === 'requirement-engineer'
      ? '资产直接写回该外部工作区，保留来源和稳定 ID；不要为通过检查而删改需求或调整阈值。'
      : '资产直接写回该外部工作区，保留来源和稳定 ID；运行使用共享 TestWorkbench 工具或参数化 CLI，不要求或生成 run.yaml。精确参数实例按完整 nodeid 执行。',
    context.preset === 'requirement-engineer'
      ? ''
      : '允许静态检查和 pytest 用例收集。代码变更引起的脚本更新必须关联工程师已审阅的版本测试计划；普通需求追踪中新建或完善自动化资产，需基于已评审的功能用例，并交工程师审阅自动化实现。代码影响分析、计划生成和脚本修改都不能自动触发正式测试；正式测试由工程师在工作台手动启动。',
    context.preset === 'requirement-engineer'
      ? '遵循 DSH 原生权限与当前对话约束；信息不足不能凭推测写成需求，无法判定的写成待确认。完成后列出新增或修改的需求 ID、状态变更、验证结果与仍待确认的问题，提醒刷新工作台资产。'
      : '遵循 DSH 原生权限与当前对话约束；取消、中断或证据不完整不能报告有效通过。完成后列出变更资产、验证结果和仍待处理的问题，提醒刷新工作台资产。',
  ].filter(Boolean).join('\n\n')
}

export async function dispatchAgentTask(services: AgentServices, context: AgentContext, prompt: string): Promise<AgentReceipt> {
  if (!context.workspaceRoot || !context.projectId || !prompt.trim()) throw new Error('任务需要明确工作区、项目和任务内容。')
  // 会话工作目录 = 项目根目录：Agent 同时看到 code/ 与 workspace/，资产路径仍相对 workspace/。
  const workspace = await services.workspaces.create({ path: context.projectRoot || context.workspaceRoot })
  const sessionId = await services.sessions.create({ workspaceId: workspace.workspaceId, agentPreset: context.preset ?? DEFAULT_AGENT_PRESET })
  type SessionTarget = Parameters<AgentServices['sessions']['using']>[0]
  const target = sessionId as SessionTarget
  await services.sessions.using(target, { source: 'testWorkbenchTask' }, async reference => {
    const result = await reference.binding.session.prompt([{ type: 'text', text: prompt }], 'queue')
    if (!result.ok) throw new Error(result.error.message)
    services.uiWorkspace.openSession(target)
  })
  return { sessionId, accepted: true }
}

/* ---------- Agent 引导式建项（2026-10-30） ---------- */

/** 建项会话的输入：来源、可选目录与远端信息；名称与技术栈由 Agent 与用户确认。 */
export interface ProjectInitAgentContext {
  workspaceRoot: string
  initId: string
  source: ProjectInitSource
  brief: string
  projectPath?: string
  remoteUrl?: string
  branch?: string
  assetsDir?: string
  suggestedName?: string
  suggestedId?: string
}

const SOURCE_LABELS: Record<ProjectInitSource, string> = {
  unified: '新建统一仓库项目（code/ 与 workspace/ 同一项目根）',
  existing: '接入已有项目（扫描本地已有代码与文档）',
  'remote-code-separate-docs': '远端代码 + 独立文档（代码仓与文档分开管理）',
  unsure: '我不确定，请 Agent 根据我的描述判断',
}

/** 建项提示词：Agent 只沟通与冻结计划，任何写操作都由用户在右侧面板确认后由 Host 执行。 */
export function buildProjectInitPrompt(context: ProjectInitAgentContext): string {
  return [
    '开发工作台 · 项目初始化会话',
    `初始化编号：${context.initId}`,
    `资产工作区：${context.workspaceRoot}`,
    `项目来源：${SOURCE_LABELS[context.source]}`,
    context.projectPath ? `用户选定的项目目录：${context.projectPath}` : '',
    context.remoteUrl ? `远端仓库：${context.remoteUrl}${context.branch ? `（分支 ${context.branch}）` : ''}` : '',
    context.assetsDir ? `文档目录：${context.assetsDir}` : '',
    context.suggestedName ? `用户填写的项目名称（可改）：${context.suggestedName}` : '',
    context.suggestedId ? `用户填写的项目 ID（可改）：${context.suggestedId}` : '',
    '用户对项目的描述（原始内容）：' + context.brief,
    '你的任务：与用户沟通后产出一份可编辑的初始化方案。本轮不要自行创建目录、clone、初始化 Git 或写任何文件。',
    '执行顺序：',
    '1. 先调用 dsh_dev_inspect_project_init（只读）检查工作区现状与目标目录：清单、代码目录、文档目录与 Git 状态。',
    '2. 与用户沟通项目边界。每轮最多问 3 个关键问题，使用 ask_user_question 动态问题卡；每个选项写清影响，推荐项排第一，并提供「不确定，帮我判断」和自定义回答。',
    '3. 每轮用户回答后，调用 dsh_dev_prepare_project_init 冻结一份计划（传 initId 与 draft），并把已确认信息与未决问题反馈给用户。draft 至少包含 mode、projectId、name、projectRoot、assetsDir、acquisition、workspaceGit、projectGit、remoteUrl、branch、requirementDraft。',
    '4. 用户确认方案后，在对话中给出完整方案：项目名称、建议 ID、项目根与资产目录、项目模式、代码来源与获取方式、远端 URL 与分支、文档目录是否独立 Git、将创建 / 克隆 / 保留 / 不修改的文件、第一条需求草稿、校验项、未执行项、风险与待定项。',
    '5. 结束前不要执行任何写操作：执行由用户在右侧「初始化草稿」面板点击「确认并初始化」触发。',
    '技术栈：只有在了解业务目标、读完现有代码或远端仓库后才提出建议，由用户确认；用户无法决定时记为待定项，不要写进技术结论。',
    '凭据：不要索取、复述或写入 Git token 与密码。需要认证时告诉用户在界面的凭据入口单独配置。',
    '需求草稿：只写标题、描述、所属模块与验收要点各一条，不生成技术方案。',
  ].filter(Boolean).join('\n')
}

/** 打开原生建项会话：会话工作目录是资产工作区根，Agent 可读整个工作区但写操作由 Host 拦在确认之后。 */
export function createProjectInitId(): string {
  return `init-${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`
}

export async function dispatchProjectInitSession(services: AgentServices, context: ProjectInitAgentContext, prompt: string): Promise<AgentReceipt & { initId: string }> {
  if (!context.workspaceRoot || !context.initId || !prompt.trim()) throw new Error('建项会话需要工作区、初始化编号与任务内容。')
  const workspace = await services.workspaces.create({ path: context.workspaceRoot })
  const sessionId = await services.sessions.create({ workspaceId: workspace.workspaceId, agentPreset: 'project-init' })
  type SessionTarget = Parameters<AgentServices['sessions']['using']>[0]
  const target = sessionId as SessionTarget
  await services.sessions.using(target, { source: 'testWorkbenchTask' }, async reference => {
    const result = await reference.binding.session.prompt([{ type: 'text', text: prompt }], 'queue')
    if (!result.ok) throw new Error(result.error.message)
    services.uiWorkspace.openSession(target)
  })
  return { sessionId, initId: context.initId, accepted: true }
}

/** 追加一轮对话：用户在右侧面板点「调整方案」后继续与同一个会话沟通。 */
export async function sendSessionMessage(services: AgentServices, sessionId: string, text: string): Promise<void> {
  if (!sessionId || !text.trim()) throw new Error('需要会话编号与消息内容。')
  type SessionTarget = Parameters<AgentServices['sessions']['using']>[0]
  const target = sessionId as SessionTarget
  await services.sessions.using(target, { source: 'testWorkbenchTask' }, async reference => {
    const result = await reference.binding.session.prompt([{ type: 'text', text }], 'queue')
    if (!result.ok) throw new Error(result.error.message)
  })
  services.uiWorkspace.openSession(target)
}
