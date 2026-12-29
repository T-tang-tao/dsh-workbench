import type { WorkScenarioDraft } from '../superagent/shared/api.js'
import type { Context } from '@deepseek-ai/cordis'
import type { AgentPreset } from '../shared/agent-preset.js'
import type {} from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { ProjectInitSource } from '../shared/api.js'
import type { AgentCenterService } from './agentCenter.js'
import { renderClientPrompt } from './clientPromptCatalog.js'
import { agentDispatchRule } from './clientHandoffRules.js'
import { scenarioRegistry } from '../scenarios/builtins.js'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap { testWorkbenchTask: unknown }
}

/** Handoff roles: the testing, requirement-analysis and read-only project-initialization presets. */
export type { AgentPreset } from '../shared/agent-preset.js'
/** Requirement writing modes; P0 only lets Agents prepare material and save Draft snapshots. */
export type RequirementMode = 'create' | 'refine' | 'review'

export interface AgentContext {
  /** Source page provenance only; never grants access or changes the selected preset. */
  scenarioId?: string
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
  /** 版本计划上下文：只作提示，不表示需求已加入版本集合。 */
  releaseId?: string
  releaseName?: string
  sources?: string[]
  feedbackId?: string
  /** 方案审阅：判定新增模块还是迭代现有模块，产出实施计划与影响范围。 */
  proposal?: boolean
  /** 开发任务拆解：只读派生自方案 / 版本测试计划 / 影响分析，不新增需求与方案（FB-20261031-023）。 */
  devTasks?: boolean
  /** 产品文档写作：只写目标模块的产品文档，第一轮只给草稿与缺口清单。 */
  productDoc?: boolean
  /** 外部需求文档导入：原文随提示词下发，第一轮只转换、不落库。 */
  documentIntake?: {
    title: string
    source: string
    content: string
    releaseId?: string
    releaseName?: string
  }
  /** 产品梳理：读取基线文档与代码，先给差异/缺口与草稿；active 文档只读核对。 */
  productCuration?: {
    baselineBranch: string
    baselineRef: string
    baselineState: string
    baselineVersion: string
    readOnly: boolean
  }
  /** 产品文档任务载荷：目标模块的文档 / README / 模板路径与本轮基线需求；存在时注入写作硬规则。 */
  documentTask?: {
    moduleId: string
    docPath: string
    readmePath: string
    templatePath: string
    requirementIds: string[]
  }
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
  /** 页面交接：咨询会话直接找专家，任务通道打开该项目主控并交给它先分析（不承诺对话内任务卡）。 */
  handoffMode?: HandoffMode
  /** 任务卡标题；缺省时由页面从 objective 截取。 */
  title?: string
  /** 工作入口 ID（工作任务页的入口卡）；只作上下文，不改变主控的计划权。 */
  entryId?: string
  /** 工作入口声明的任务类型；缺省按 analysis 建单。 */
  taskKind?: string
  /** 工作入口声明的阶段范围；缺省 analysis → requirements，主控可在计划里调整。 */
  taskStages?: string[]
}
export type HandoffMode = 'consult' | 'task'
/** One page-to-Agent handoff; the page picks consult or the orchestrated task path. */
export interface HandoffRequest {
  projectId: string
  title: string
  body: string
  origin?: { kind: string; id: string; title: string }
  moduleId?: string
  acceptance?: string
  stages?: string[]
  kind?: string
}
/** Optional client service exposed by SuperAgent; absent means fall back to consult. */
export interface SuperagentTaskHandoff {
  openTask(input: HandoffRequest): Promise<{ sessionId: string }>
}
/** Optional Work-scoped main-control opener; absent means SuperAgent is not loaded. */
export interface SuperagentWorkControl {
  scenarioDraft?(workId: string): Promise<WorkScenarioDraft | null>
  confirmScenarioDraft?(workId: string, draftId: string): Promise<{ ticketId: string }>
  open(workId: string, options?: { kickoff?: boolean }): Promise<{ sessionId: string }>
}
/** 项目·工作任务页只读展示的任务卡；由 SuperAgent 计算，不在工作台持久化。 */
export interface SuperagentTaskCard {
  ticketId: string
  title: string
  status: string
  stage: string
  updatedAt: string
  blockedReason?: string
  /** 需要人推进（待评审、阻塞、已就绪但未派发）。 */
  open: boolean
  /** 中文标签：页面不直接渲染 status/stage 裸值。 */
  statusLabel?: string
  stageLabel?: string
  taskTypeLabel?: string
  waitingOnLabel?: string
  /** 来源资产或工作台入口。 */
  source?: { kind: string; label: string; id: string; title: string }
  /** 关联工作任务。 */
  work?: { id: string; title: string }
  /** 汇报后写入的项目资产链接（需求/方案/缺陷/反馈/运行）。 */
  artifacts?: { kind: string; id: string; title: string }[]
}
/** Optional read-only task board exposed by SuperAgent; absent means the page degrades to a hint. */
export interface SuperagentProjectService {
  list(projectId: string): Promise<SuperagentTaskCard[]>
  open(projectId: string, ticketId: string): Promise<void>
  /** REQ-006：只读等待态投影；驾驶舱同周期拉取，失败时由调用方显示失败态。 */
  workflow?(projectId: string): Promise<{
    ticketId: string
    projectId: string
    title: string
    status?: import('../superagent/shared/api.ts').TicketView['status']
    revision?: number
    workIds?: string[]
    nextAction?: { kind: string; label: string; detail?: string }
    waitingOn?: string
    pendingApprovals: number
    updatedAt: string
  }[]>
}
export const DEFAULT_AGENT_PRESET: AgentPreset = 'dev-workbench'
const MODE_LABELS: Record<RequirementMode, string> = {
  create: '新建需求（只新增 status: draft 条目）',
  refine: '完善现有 draft 需求（可改字段，不改 ID）',
  review: '发起需求评审（只准备评审材料，不改正文）',
}
export type AgentServices = Pick<Context, 'workspaces' | 'sessions' | 'uiWorkspace'> & {
  /** Installed only when the SuperAgent plugin is present; callers must fall back to consult. */
  superagentHandoff?: SuperagentTaskHandoff
  /** Read-only task cards for the project work page; absent means show a hint instead. */
  superagentProject?: SuperagentProjectService
  /** Work-scoped main-control opener; absent means the SuperAgent module is not loaded. */
  superagentWorkControl?: SuperagentWorkControl
  /** Unified global opener for the SuperAgent main conversation. */
  openSuperagent?: (projectId?: string) => Promise<void>
  /** Agent 中心（Agent 团队 / 能力与工具 / 执行记录）的唯一数据门面；SuperAgent 未加载时页面降级为说明。 */
  agentCenter?: AgentCenterService
  /** Binds the feedback workflow board to the created session; absent means plain handoff. */
  bindFeedbackWorkflow?: (context: AgentContext, sessionId: string) => Promise<void>
}
export interface AgentReceipt { sessionId: string; accepted: true; mode?: HandoffMode }

export function buildAgentPrompt(context: AgentContext): string {
  const prompt = buildPageAgentPrompt(context)
  const scenario = context.scenarioId ? scenarioRegistry.get(context.scenarioId) : undefined
  return scenario ? [
    prompt,
    `来源研发场景：${scenario.label}（${scenario.id}）`,
    '场景仅记录工作来源；以本次任务目标、已有资产、专业角色、原有权限及审核要求为准，不扩大任务范围。',
  ].join('\n\n') : prompt
}

function buildPageAgentPrompt(context: AgentContext): string {
  if (context.handoffMode === 'task') {
    return [
      agentDispatchRule('handoffTitle'),
      `项目：${context.projectId}`,
      // F603：交接会话的工作目录是外部资产工作区，而资产实际在项目目录下。只给「工作区」
      // 会让 Agent 在工作区根反复 glob 找不到 docs/ 与 AGENTS.md，因此显式给出资产根与
      // 项目根的绝对路径，并声明下方所有相对路径都以资产根解析。
      `外部资产工作区：${context.workspaceRoot}`,
      `项目目录：${context.projectPath}`,
      context.projectRoot ? `项目根目录：${context.projectRoot}` : '',
      `资产根目录：${context.projectPath || context.projectRoot || context.workspaceRoot}（下方 docs/、testcases/、automation/、reports/ 等相对路径都以它解析；工作目录不是它时直接用绝对路径，不要在工作区根逐层 glob 试探）`,
      `标题：${context.title || context.objective}`,
      context.entryId ? `工作入口：${context.entryId}` : '',
      context.moduleId ? `目标模块：${context.moduleId}` : agentDispatchRule('handoffUnspecifiedModule'),
      context.feedbackId ? `来源反馈：${context.feedbackId}` : '',
      context.requirementIds?.length ? `需求 ID：${context.requirementIds.join(', ')}（继续推进既有需求，不要重复建需求）` : '',
      context.sources?.length ? `资产来源：\n${context.sources.join('\n')}` : '',
      context.intent ? `用户原话（不得改写）：\n${context.intent}` : '',
      `任务目标：${context.objective}`,
      context.expected.length > 0 ? `期望产物：\n${context.expected.map((item, index) => `${index + 1}. ${item}`).join('\n')}` : '',
      context.requirementIds?.length && !context.feedbackId
        ? agentDispatchRule('handoffExistingRequirement')
        : agentDispatchRule('handoffDiscoverRequirements'),
      // 任务通道不承诺任务卡；需求草稿只在确实要写需求时输出，避免「继续推进既有需求」绕回重写需求。
      context.requirementIds?.length && !context.feedbackId
        ? agentDispatchRule('handoffExistingApproval')
        : agentDispatchRule('handoffDraftApproval'),
      agentDispatchRule('handoffActiveBoundary'),
    ].filter(Boolean).join('\n\n')
  }
  if (context.preset === 'development-engineer') {
    return [
      '开发工作台 · 需求开发',
      `目标：${context.objective}`,
      `外部资产工作区：${context.workspaceRoot}`,
      `项目：${context.projectId}`,
      `项目目录：${context.projectPath}`,
      context.projectRoot ? `项目根目录：${context.projectRoot}` : '',
      context.moduleId ? `目标模块：${context.moduleId}` : '',
      context.requirementIds?.length ? `需求 ID：${context.requirementIds.join(', ')}` : '',
      context.sources?.length ? `资产来源：\n${context.sources.join('\n')}` : '',
      `期望产物：\n${context.expected.map((item, index) => `${index + 1}. ${item}`).join('\n')}`,
      agentDispatchRule('implementationPlan'),
      agentDispatchRule('implementationArchive'),
      agentDispatchRule('implementationVerify'),
      agentDispatchRule('implementationPermission'),
    ].filter(Boolean).join('\n\n')
  }
  return [
    context.productDoc ? '开发工作台 · 产品文档任务' : context.devTasks ? '开发工作台 · 开发任务拆解' : context.preset === 'requirement-engineer' ? '开发工作台 · 需求任务' : '开发工作台 · 测试任务',
    `目标：${context.objective}`,
    `外部资产工作区：${context.workspaceRoot}`,
    `项目：${context.projectId}`,
    `项目目录：${context.projectPath}`,
    context.projectRoot ? `项目根目录：${context.projectRoot}` : '',
    context.preset === 'requirement-engineer' ? '' : `测试环境：${context.env || '未选择；执行前确认环境'}`,
    context.moduleId
      ? `目标模块：${context.moduleId}${context.moduleIsNew ? agentDispatchRule('newModuleSuffix') : ''}`
      : context.preset === 'requirement-engineer' ? agentDispatchRule('chooseModule') : '',
    // 开发任务是只读派生视图：不能复用「新建需求」的写作模式，否则 Agent 会去 requirements.yaml 造条目。
    // 方案审阅同理：proposalTask 带 mode: 'create' 只是为了复用需求型上下文，若照样输出「写作模式：新建需求」，
    // 就与「审阅方案、判定新增模块还是迭代现有模块」的目标互相矛盾，Agent 会去造需求草稿。这里改出明确的工作模式行。
    context.devTasks ? agentDispatchRule('devTaskMode')
      : context.proposal ? agentDispatchRule('proposalMode')
      : context.mode ? `写作模式：${MODE_LABELS[context.mode]}` : '',
    context.risk ? `风险级别：${context.risk}` : '',
    // 方案审阅的 intent 是「待审阅方案的原始描述」，不是用户的写作意图：标签跟着用途走，避免 Agent 把它当成新建需求的需求描述。
    context.intent ? `${context.proposal ? agentDispatchRule('proposalOriginalLabel') : agentDispatchRule('intentOriginalLabel')}：\n${context.intent}` : '',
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
    context.releaseId ? `版本计划：${context.releaseId}${context.releaseName ? `（${context.releaseName}）` : ''}；保存需求时必须把 releaseId 传给 dsh_dev_create_requirement_draft，由工具自动加入版本集合；releaseJoined=false 时如实报告，不得声称已加入，也不修改版本状态。` : '',
    context.sources?.length ? `资产来源：\n${context.sources.join('\n')}` : '',
    context.feedbackId ? `来源反馈：${context.feedbackId}（不得凭空捏造反馈内容，需求背景须引用该反馈）` : '',
    context.proposal ? `方案审阅：判定应新增模块（new-module）还是迭代现有模块（iterate），并给出依据${context.proposalKind ? `；页面初判：${context.proposalKind}` : ''}` : '',
    context.productDoc
      ? agentDispatchRule('productDocScope')
      : '',
    context.documentIntake
      ? [
        `需求文档导入：${context.documentIntake.title || '未命名需求文档'}`,
        context.documentIntake.source ? `外部来源：${context.documentIntake.source}` : '',
        `原文如下（保留原意，不得先改写）：\n${context.documentIntake.content}`,
        agentDispatchRule('intakePlan'),
        agentDispatchRule('intakeActiveGate'),
        agentDispatchRule('intakeTrace'),
        agentDispatchRule('intakeWriteBoundary'),
      ].filter(Boolean).join('\n')
      : '',
    context.productCuration
      ? [
        `产品梳理：模块「${context.moduleId || '未指定'}」`,
        `基线分支：${context.productCuration.baselineBranch}（引用 ${context.productCuration.baselineRef || '待确认'}）；基线文档状态：${context.productCuration.baselineState || '待确认'}${context.productCuration.baselineVersion ? ` · ${context.productCuration.baselineVersion}` : ''}。`,
        agentDispatchRule('curationSources'),
        agentDispatchRule('curationOutputs'),
        context.productCuration.readOnly
          ? agentDispatchRule('curationReadOnly')
          : agentDispatchRule('curationDraftStates'),
        agentDispatchRule('curationEvidence'),
      ].filter(Boolean).join('\n')
      : '',
    context.documentTask
      ? [
        `产品文档硬规则（模块「${context.documentTask.moduleId}」）：动笔前必须加载 product-doc-writing Skill；正文遵守 12 章固定骨架，章节顺序与标题文字不得改写、不得合并、不得自创，禁止新增第 13 章。`,
        `只允许写一个文件：${context.documentTask.docPath}。模块 README（${context.documentTask.readmePath}）与模板（${context.documentTask.templatePath}）只读，不得改动。`,
        agentDispatchRule('documentAllowedEdits'),
        agentDispatchRule('documentForbiddenEdits'),
        agentDispatchRule('documentNoProcessNarrative'),
        context.documentTask.requirementIds.length ? `本轮要吸收的基线需求 ID：${context.documentTask.requirementIds.join(', ')}（必须真实存在于需求台账，缺来源就写 Q-xx 待确认）` : '',
        agentDispatchRule('documentDraftFirst'),
        `完成后跑机检（在仓库根目录执行，插件源码在 code/ 时命令如下；runtime/cli.py 是稳定入口）：python code/packages/dev-workbench/runtime/cli.py product-docs --json --workspace ${context.workspaceRoot} --project ${context.projectId}，该模块 state 为 draft 或 ok 且 errors 为空；再跑 python code/tools/lint-product-docs.py --workspace ${context.workspaceRoot} --project ${context.projectId}，0 FAIL 才算写完。`,
        agentDispatchRule('documentHumanApproval'),
      ].filter(Boolean).join('\n')
      : '',
    context.devTasks
      ? [
        agentDispatchRule('devTaskSources'),
        agentDispatchRule('devTaskNoSecondLedger'),
        agentDispatchRule('devTaskFormat'),
        agentDispatchRule('devTaskConfirm'),
      ].join('\n')
      : '',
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
      ? `批量需求草稿（逐条保持用户原意，不得合并或改写）：\n${context.batchRequirements.map((item, index) => `${index + 1}. ${item.moduleId ? `模块「${item.moduleId}」` : agentDispatchRule('batchUnspecifiedModule')}：${item.intent}`).join('\n')}`
      : '',
    `期望产物：\n${context.expected.map((item, index) => `${index + 1}. ${item}`).join('\n')}`,
    context.analysisId ? agentDispatchRule('impactAnalysisBoundary') : '',
    // 方案审阅不写需求台账：这条「新增条目一律 status: draft」的写作规范只在真正写需求时出现，避免与只读审阅互相矛盾。
    // 开发任务拆解是只读派生：不注入「写 requirements.yaml」的写作规范，否则 Agent 会去建需求台账。
    context.preset === 'requirement-engineer' && !context.proposal && !context.devTasks
      ? agentDispatchRule('requirementSources')
      : '',
    context.preset === 'requirement-engineer' && context.proposal
      ? agentDispatchRule('proposalReviewContract')
      : context.preset === 'requirement-engineer' && !context.devTasks
      ? agentDispatchRule('requirementDraftContract')
      : '',
    context.preset === 'requirement-engineer' && context.moduleAction
      ? agentDispatchRule('moduleMaintenanceContract')
      : '',
    context.preset === 'requirement-engineer' && context.mode === 'review'
      ? agentDispatchRule('requirementReviewContract')
      : '',
    context.preset === 'requirement-engineer' && context.batchRequirements?.length
      ? agentDispatchRule('requirementBatchContract')
      : '',
    // 开发任务拆解是只读派生：收尾段不能要求它报告「需求 ID / 状态变更」，否则会诱导它去写需求台账。
    context.preset === 'requirement-engineer' && context.devTasks
      ? agentDispatchRule('devTaskWorkflow')
      : context.preset === 'requirement-engineer'
      ? agentDispatchRule('requirementWorkflow')
      : agentDispatchRule('testWorkflow'),
    context.preset === 'requirement-engineer'
      ? agentDispatchRule('requirementAssets')
      : agentDispatchRule('testAssets'),
    context.preset === 'requirement-engineer'
      ? ''
      : agentDispatchRule('testExecutionBoundary'),
    context.preset === 'requirement-engineer' && context.devTasks
      ? agentDispatchRule('devTaskFinalReport')
      : context.preset === 'requirement-engineer'
      ? agentDispatchRule('requirementFinalReport')
      : agentDispatchRule('testFinalReport'),
  ].filter(Boolean).join('\n\n')
}

export async function dispatchAgentTask(services: AgentServices, context: AgentContext, prompt: string): Promise<AgentReceipt> {
  if (!context.workspaceRoot || !context.projectId || !prompt.trim()) throw new Error('任务需要明确工作区、项目和任务内容。')
  if (context.preset === 'development-engineer' && !context.projectRoot?.trim()) throw new Error('需求开发需要明确项目根目录，请检查项目配置后重试。')
  // 会话工作目录 = 项目根目录：Agent 同时看到 code/ 与 workspace/，资产路径仍相对 workspace/。
  const workspace = await services.workspaces.create({ path: context.projectRoot || context.workspaceRoot })
  const sessionId = await services.sessions.create({ workspaceId: workspace.workspaceId, agentPreset: context.preset ?? DEFAULT_AGENT_PRESET })
  if (services.bindFeedbackWorkflow) await services.bindFeedbackWorkflow(context, String(sessionId))
  type SessionTarget = Parameters<AgentServices['sessions']['using']>[0]
  const target = sessionId as SessionTarget
  const workflowContext = services.bindFeedbackWorkflow
    ? `\n\n推进看板会话 ID：${String(sessionId)}。先调用 dsh_dev_get_feedback_workflow，request 传入 workspaceRoot 和此 sessionId；更新时调用 dsh_dev_update_feedback_workflow，request 传入 workspaceRoot、projectId、workflowId、expectedRevision、stage、draft、summary，并在每次更新前读取最新版本。验收点单元测试由 Agent 自行编写执行，不要求用户审核；独立功能用例按看板选项决定。`
    : ''
  await services.sessions.using(target, { source: 'testWorkbenchTask' }, async reference => {
    const result = await reference.binding.session.prompt([{ type: 'text', text: prompt + workflowContext }], 'queue')
    if (!result.ok) throw new Error(result.error.message)
    services.uiWorkspace.openSession(target)
  })
  return { sessionId, accepted: true }
}

/**
 * One handoff entry for both lanes. Consult keeps today's specialist session;
 * task hands the work to the main Agent, which proposes a Ticket card and waits
 * for the user to confirm it. A missing SuperAgent deployment degrades to the
 * specialist lane instead of breaking the page button.
 */
export async function dispatchHandoff(
  services: AgentServices,
  context: AgentContext,
  prompt: string,
): Promise<AgentReceipt> {
  if (context.handoffMode !== 'task') {
    return { ...(await dispatchAgentTask(services, context, prompt)), mode: 'consult' }
  }
  const handoff = services.superagentHandoff
  if (!handoff) {
    return { ...(await dispatchAgentTask(services, context, prompt)), mode: 'consult' }
  }
  const title = context.title?.trim() || context.objective.trim().slice(0, 80) || '开发工作台任务'
  const receipt = await handoff.openTask({
    projectId: context.projectId,
    title,
    body: prompt,
    ...(context.feedbackId
      ? { origin: { kind: 'feedback', id: context.feedbackId, title } }
      : {}),
    ...(context.moduleId ? { moduleId: context.moduleId } : {}),
    ...(context.expected.length > 0 ? { acceptance: context.expected.join('\n') } : {}),
    kind: context.taskKind ?? 'analysis',
    stages: context.taskStages?.length ? context.taskStages : ['analysis', 'requirements'],
  })
  return { sessionId: receipt.sessionId, accepted: true, mode: 'task' }
}

/* ---------- Agent 引导式建项（2026-10-30） ---------- */

/** 建项会话的输入：来源、可选目录与远端信息；名称与技术栈由 Agent 与用户确认。 */
export interface ProjectInitAgentContext {
  workspaceRoot: string
  initId: string
  source: ProjectInitSource
  brief: string
  projectPath?: string
  localCodePath?: string
  remoteUrl?: string
  branch?: string
  assetsDir?: string
  suggestedName?: string
  suggestedId?: string
  repositoryNameWithOwner?: string
  codeSource?: 'github' | 'paste' | 'local' | 'remote-only'
  assetSource?: 'skeleton' | 'clone' | 'local' | 'preserve'
  assetRemoteUrl?: string
  assetBranch?: string
  gitTopology?: 'single' | 'dual' | 'preserve' | 'skip'
}

const SOURCE_LABELS: Record<ProjectInitSource, string> = {
  unified: '新建统一仓库项目（code/ 与 workspace/ 同一项目根）',
  existing: '接入已有项目（扫描本地已有代码与文档）',
  repository: '从 GitHub 仓库开始（先拉代码，再按真实目录分析）',
  'remote-code-separate-docs': '远端代码 + 独立文档（代码仓与文档分开管理）',
  unsure: '我不确定，请 Agent 根据我的描述判断',
}

/** 建项提示词：Agent 只沟通与冻结计划，任何写操作都由用户在右侧面板确认后由 Host 执行。 */
export function buildProjectInitPrompt(context: ProjectInitAgentContext): string {
  return renderClientPrompt('client.project-init.handoff', {
    ...context,
    source: context.source === 'repository' && context.codeSource === 'local' ? '复用本地代码目录（不克隆）' : context.source === 'repository' && context.codeSource === 'remote-only' ? '仅登记远端代码（不克隆）' : String(SOURCE_LABELS[context.source]),
    repoAcquisition: context.source === 'repository' && context.codeSource ? ({ github: 'clone', paste: 'clone', local: 'local-existing', 'remote-only': 'remote-only' } as const)[context.codeSource] : '',
    repoDocsSource: context.source === 'repository' && context.assetSource ? ({ skeleton: 'create', clone: 'clone', local: 'local-existing', preserve: 'preserve' } as const)[context.assetSource] : '',
    localCodePath: context.source === 'repository' && context.codeSource === 'local' ? context.localCodePath : undefined,
    needsGoal: context.source === 'unsure' && !context.brief.trim() ? 'yes' : '',
    codeSourceLabel: context.codeSource ? ({ github: 'GitHub 账号选择', paste: '粘贴仓库地址', local: '本地已有代码目录（不克隆）', 'remote-only': '仅登记远端地址（不克隆）' } as const)[context.codeSource] : '',
    assetSourceLabel: context.assetSource ? ({ skeleton: '新建 workspace 骨架', clone: '另一个资产仓库', local: '复用本地已有资产目录', preserve: '已有清单只登记' } as const)[context.assetSource] : '',
    remoteBranchSuffix: context.branch ? `（分支 ${context.branch}）` : '',
    assetBranchSuffix: context.assetBranch ? `（分支 ${context.assetBranch}）` : '',
  }).join('\n')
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
  })
  return { sessionId, initId: context.initId, accepted: true }
}

/** 追加一轮对话：用户在右侧面板点「调整方案」后继续与同一个会话沟通。 */
export async function sendSessionMessage(services: AgentServices, sessionId: string, text: string, { reveal = true }: { reveal?: boolean } = {}): Promise<void> {
  if (!sessionId || !text.trim()) throw new Error('需要会话编号与消息内容。')
  type SessionTarget = Parameters<AgentServices['sessions']['using']>[0]
  const target = sessionId as SessionTarget
  await services.sessions.using(target, { source: 'testWorkbenchTask' }, async reference => {
    const result = await reference.binding.session.prompt([{ type: 'text', text }], 'queue')
    if (!result.ok) throw new Error(result.error.message)
  })
  if (reveal) services.uiWorkspace.openSession(target)
}
