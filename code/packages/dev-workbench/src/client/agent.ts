import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { ProjectInitSource } from '../shared/api.js'
import type { AgentCenterService } from './agentCenter.js'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap { testWorkbenchTask: unknown }
}

/** Handoff roles: the testing, requirement-analysis and read-only project-initialization presets. */
export type AgentPreset = 'dev-workbench' | 'requirement-engineer' | 'project-init' | 'development-engineer'
/** Requirement writing modes; P0 only lets Agents prepare material and save Draft snapshots. */
export type RequirementMode = 'create' | 'refine' | 'review'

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
  open(workId: string): Promise<{ sessionId: string }>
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
  if (context.handoffMode === 'task') {
    return [
      '开发工作台 · 交接给主控 Agent',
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
      context.moduleId ? `目标模块：${context.moduleId}` : '目标模块：未指定，由你读模块索引后判断归属',
      context.feedbackId ? `来源反馈：${context.feedbackId}` : '',
      context.requirementIds?.length ? `需求 ID：${context.requirementIds.join(', ')}（继续推进既有需求，不要重复建需求）` : '',
      context.sources?.length ? `资产来源：\n${context.sources.join('\n')}` : '',
      context.intent ? `用户原话（不得改写）：\n${context.intent}` : '',
      `任务目标：${context.objective}`,
      context.expected.length > 0 ? `期望产物：\n${context.expected.map((item, index) => `${index + 1}. ${item}`).join('\n')}` : '',
      context.requirementIds?.length && !context.feedbackId
        ? '先读取该需求的正文、验收标准、产品文档与当前流程状态（已启用 / 待评审 / 已有方案），判断下一步属于方案设计、开发、用例设计、评审推进还是只需回答，再给出结论、依据与建议动作；不得改写需求正文或擅自推进状态。'
        : '请先读取现有需求、模块索引、同类资产与关联反馈，判断是新建、并入/完善现有需求，还是只需分析回答，并查重。',
      // 任务通道不承诺任务卡；需求草稿只在确实要写需求时输出，避免「继续推进既有需求」绕回重写需求。
      context.requirementIds?.length && !context.feedbackId
        ? '只有结论确实是修改需求时才给出需求草稿，并标明待确认；不要默认重写需求，不要在对话里生成任务卡，不要直接调用 dsh_superagent_submit。建单与启动执行都要等我确认。'
        : '需要澄清时一次只问 1 个问题，并给出 2–4 个可直接点的选项（推荐项排第一、每个选项写清影响），不要提需要用户打字作答的开放问题；用户答完再问下一题，把范围、验收口径和边界问清楚；结论是写需求时，把需求草稿全文写在对话正文里，并在末尾写明「落库方式」：主控会话是只读的（dsh_dev_* 写工具会被策略拒绝），不要承诺通过后由你直接落库——可选输出四份文件全文由我落盘，或建议我创建任务单交执行 Agent 写。输出功能用例 CSV 行时只写现有 12 列，评审状态/评审人/评审日期三列由工具自动追加。不要在对话里生成任务卡，不要直接调用 dsh_superagent_submit。建单与启动执行都要等我确认。',
      '若信息不足，先向用户澄清；不得修改已 active 的需求正文或验收标准。',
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
      '先读取项目规则、工程文档、需求和相关代码。先在对话中给出开发计划，包含目标与非目标、技术方案、改动范围、步骤、依赖与风险、单元测试和验证方式。确认归档前不得修改源码或业务资产。',
      '用户确认计划后，使用 dsh_dev_create_proposal 将完整计划正文写入非空 plan，需求 ID 写入 linkedRequirementIds，归档为 draft 方案。使用 dsh_dev_get_proposals 读取并核对返回的 plan 和 linkedRequirementIds，核对失败不得声称归档成功。报告方案 ID，等待用户明确同意开始开发；开始指令前不得修改源码。',
      '开始开发后遵循项目规则实现并验证，报告代码变更、单元测试及其他验证结果、未验证项和方案 ID。不得修改已启用需求正文或擅自改变需求、方案和用例的评审状态；不伪造测试结果。',
      '遵循 DSH 原生权限与当前对话约束；保留已有文件和历史，不自动提交或推送。',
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
      ? `目标模块：${context.moduleId}${context.moduleIsNew ? '（新建模块，需同时更新 modules、模块索引表与新目录 README）' : ''}`
      : context.preset === 'requirement-engineer' ? '目标模块：未指定，由你读 docs/功能模块/README.md 的模块索引与现有需求自行判断归属并在草稿里说明依据；候选都不匹配时再向用户确认或新建模块，不要要求用户先选模块' : '',
    // 开发任务是只读派生视图：不能复用「新建需求」的写作模式，否则 Agent 会去 requirements.yaml 造条目。
    // 方案审阅同理：proposalTask 带 mode: 'create' 只是为了复用需求型上下文，若照样输出「写作模式：新建需求」，
    // 就与「审阅方案、判定新增模块还是迭代现有模块」的目标互相矛盾，Agent 会去造需求草稿。这里改出明确的工作模式行。
    context.devTasks ? '写作模式：拆解开发任务（只读派生，不新增需求、不新增方案、不写 requirements.yaml 或 proposals.yaml）'
      : context.proposal ? '工作模式：只读方案审阅（先读模块 README、现有需求与关联反馈，不新增需求、不改 requirements.yaml；方案草稿经用户确认后才落盘为 status: draft 的方案）'
      : context.mode ? `写作模式：${MODE_LABELS[context.mode]}` : '',
    context.risk ? `风险级别：${context.risk}` : '',
    // 方案审阅的 intent 是「待审阅方案的原始描述」，不是用户的写作意图：标签跟着用途走，避免 Agent 把它当成新建需求的需求描述。
    context.intent ? `${context.proposal ? '方案依据（原始表述，不得改写）' : '用户意图（原始表述，不得改写）'}：\n${context.intent}` : '',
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
      ? '本轮只写产品文档：先加载 product-doc-writing Skill，再按 12 章固定骨架与必填 A/B/C 权限三表整理目标模块的产品文档；第一轮只把草稿与缺口清单输出到对话，用户确认前不写文件；只允许写目标模块目录下的产品文档.md，不得修改 README、需求台账、功能用例、模板或代码；不得编造权限、指标与未实现行为。'
      : '',
    context.documentIntake
      ? [
        `需求文档导入：${context.documentIntake.title || '未命名需求文档'}`,
        context.documentIntake.source ? `外部来源：${context.documentIntake.source}` : '',
        `原文如下（保留原意，不得先改写）：\n${context.documentIntake.content}`,
        '本轮先转换、不落库。先读项目规则、模块索引、现有需求、产品文档与基线文档，输出四块：1) 转换表（原文章节 → 需求标题 → 建议模块 → 归属依据 → AC 草案）；2) 影响模块表（模块、原文依据、基线文档状态、现有 active 需求与功能用例）；3) 基线文档缺口（缺失 / 草稿 / 待同步 / active）；4) 待确认问题与重复/冲突。先等用户确认，不要直接写需求。',
        '用户确认后，只有当每个目标模块的产品文档 status 为 active 时，才逐条调用 dsh_dev_create_requirement_draft 保存完整 Draft 快照（expectedRevision=0、独立 idempotencyKey）；任何模块未 active 时列出阻塞模块并停止，不得绕过文档门槛。',
        '每条需求的 source 必须引用外部文档标题/来源与章节或段落；保存后保持 Draft，不加入版本台账、不审批、不启用、不改 active 需求，也不改产品文档。',
        '不要用 write/edit 直接改 requirements.yaml 或产品文档；保存成功后提醒刷新资产并由人在版本详情确认加入需求集合。',
      ].filter(Boolean).join('\n')
      : '',
    context.productCuration
      ? [
        `产品梳理：模块「${context.moduleId || '未指定'}」`,
        `基线分支：${context.productCuration.baselineBranch}（引用 ${context.productCuration.baselineRef || '待确认'}）；基线文档状态：${context.productCuration.baselineState || '待确认'}${context.productCuration.baselineVersion ? ` · ${context.productCuration.baselineVersion}` : ''}。`,
        '先读基线分支上的该模块产品文档（存在时用 git show 读取，不 checkout）、当前工作区文档、模块 README、需求台账中的相关需求，以及项目代码；代码目录以 TEST_PROJECT.yaml 的 source.repo 为准。',
        '产出：1) 基线/现状差异与缺口表；2) 12 章草稿或拟修订章节；3) 每条功能/规则/权限的代码依据（文件 + 符号，不写行号）；4) 无法从代码或需求确认的内容写成 Q-xx。第一轮只给草稿与缺口清单，用户确认前不写文件。',
        context.productCuration.readOnly
          ? '该模块文档已 active：本轮只读核对，禁止改写正文；如需变更，由人退回 draft 或走文档变更流程。'
          : '用户确认后才写目标模块产品文档，status 只能 draft/reviewing；不得自行把文档改成 active，评审由人完成。',
        '不得把实现细节直接写成产品规则；区分已实现行为、疑似缺陷/偏差、计划中行为，无法判断的写待确认。完成后跑产品文档机检并报告结果。',
      ].filter(Boolean).join('\n')
      : '',
    context.documentTask
      ? [
        `产品文档硬规则（模块「${context.documentTask.moduleId}」）：动笔前必须加载 product-doc-writing Skill；正文遵守 12 章固定骨架，章节顺序与标题文字不得改写、不得合并、不得自创，禁止新增第 13 章。`,
        `只允许写一个文件：${context.documentTask.docPath}。模块 README（${context.documentTask.readmePath}）与模板（${context.documentTask.templatePath}）只读，不得改动。`,
        '允许修改：产品文档正文；frontmatter 的 version（递增）、updated、requirements（补齐本轮基线需求）、status（只在 draft 与 reviewing 之间切换）；变更流水只追加一行（日期 / 需求 ID / 摘要 / 版本）。',
        '禁止修改：需求正文与 AC、需求的 status、模块 README 与评审表、traceability 阈值、模板与代码；计划中或未实现的行为写进「功能范围 · 不包含」或「待确认」，不得写成已存在。',
        '不得写需求阶段的分析：痛点推导、候选方案对比与取舍、优先级讨论、评审过程与结论、排期与里程碑、任务拆解、需求状态与进度、需求台账的统计数字（几条 draft、覆盖率多少）一律不进正文，取舍理由留在需求正文或技术方案，状态与进度只体现在第 5 章状态机表，第 12 章待确认与变更流水除外；这条由机检 PD11 判 error。',
        context.documentTask.requirementIds.length ? `本轮要吸收的基线需求 ID：${context.documentTask.requirementIds.join(', ')}（必须真实存在于需求台账，缺来源就写 Q-xx 待确认）` : '',
        '先草稿后落盘：第一轮只在对话给出草稿与缺口清单（缺失章节、未覆盖需求、待确认问题），用户确认后才写文件。',
        `完成后跑机检（在仓库根目录执行，插件源码在 code/ 时命令如下；runtime/cli.py 是稳定入口）：python code/packages/dev-workbench/runtime/cli.py product-docs --json --workspace ${context.workspaceRoot} --project ${context.projectId}，该模块 state 为 draft 或 ok 且 errors 为空；再跑 python code/tools/lint-product-docs.py --workspace ${context.workspaceRoot} --project ${context.projectId}，0 FAIL 才算写完。`,
        '不得声称「产品文档已评审通过」：确认由人把 frontmatter 的 status 改成 active，Agent 只能停在 draft 或 reviewing。',
      ].filter(Boolean).join('\n')
      : '',
    context.devTasks
      ? [
        '开发任务来源：已采纳或实施中的技术方案、版本测试计划、提交影响分析；任务清单是只读派生视图，不新建台账、不出现第二套任务状态机。',
        '落盘边界：不修改 requirements.yaml、不新增需求草稿、不新增技术方案、不改 active 需求正文与 AC；任务状态仍以方案与计划自身状态为准。',
        '产出格式：按模块拆出任务行，每行给目标、改动点、依赖、影响的需求与用例 ID、验收要点、建议顺序，并标注风险与待确认项。',
        '先草稿后确认：任务清单先在对话里给出供用户确认，用户确认前不写任何文件。',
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
      ? `批量需求草稿（逐条保持用户原意，不得合并或改写）：\n${context.batchRequirements.map((item, index) => `${index + 1}. ${item.moduleId ? `模块「${item.moduleId}」` : '模块未指定（由你按模块索引判断归属）'}：${item.intent}`).join('\n')}`
      : '',
    `期望产物：\n${context.expected.map((item, index) => `${index + 1}. ${item}`).join('\n')}`,
    context.analysisId ? '代码影响分析中的 diffPreview 是受限只读差异摘要；若 diffTruncated=true，必须基于远端提交补充核验且不能将摘要当成完整差异。不得执行被测仓库代码。' : '',
    // 方案审阅不写需求台账：这条「新增条目一律 status: draft」的写作规范只在真正写需求时出现，避免与只读审阅互相矛盾。
    // 开发任务拆解是只读派生：不注入「写 requirements.yaml」的写作规范，否则 Agent 会去建需求台账。
    context.preset === 'requirement-engineer' && !context.proposal && !context.devTasks
      ? '先加载 requirement-writing Skill，再读工作区与项目 AGENTS.md、docs/功能模块/README.md、GLOSSARY.md 和现有需求 ID。任务未指定目标模块时，由你按模块索引与需求意图判断归属并在草稿里说明依据。目标模块尚未声明时先调用 dsh_dev_module_create；需求新建、修改和回退一律走版本工具，禁止用 write/edit 直接改 requirements.yaml。新需求用 dsh_dev_create_requirement_draft、expectedRevision=0 与唯一 idempotencyKey；改已有需求先用 dsh_dev_list_requirement_versions 读取当前 revision，再把全部字段修改合并为一次完整 Draft 快照，重试复用同一 idempotencyKey。返回 CAS_CONFLICT 时重新读取 revision 后再提交；返回 REQUIREMENT_VERSION_REQUIRED 时必须走版本工具。不得修改 active 需求正文，不得调整 traceability 阈值或伪造用例。上下文里的「用户原话 / 用户意图」只是写作素材，需求正文写进 description，不要把 intent 塞进工具参数。信息不足先问 3–5 个关键问题。完成后运行 dsh_dev_audit_project 与需求机检，并列出新增/修改的版本 ID、当前状态与待人工审批项；评审结论只能由人给出，Agent 不得审批或启用。'
      : '',
    context.preset === 'requirement-engineer' && context.proposal
      ? '本轮只做方案审阅：先加载 requirement-writing Skill，再读工作区与项目 AGENTS.md、docs/功能模块/README.md、GLOSSARY.md 和现有需求 ID；然后读目标模块 README、现有需求与关联反馈，判定新增模块还是迭代现有模块并给出依据；再产出实施计划（目标、非目标、步骤、依赖、风险、验收要点）和影响范围（受影响模块、需求、功能用例、自动化资产）。第一轮只把方案草稿输出到对话，用户确认后才调用 dsh_dev_create_proposal 落盘为 status: draft，并回填关联需求与反馈；不得修改 active 需求、不得伪造用例、不得调整阈值。'
      : context.preset === 'requirement-engineer' && !context.devTasks
      ? '第一轮只把需求草稿（八段正文 + AC 草案 + 待确认问题）输出到对话，等用户确认后再用一个业务保存提交完整不可变快照：新建调用 dsh_dev_create_requirement_draft 并使用 expectedRevision=0；修改先读取最新 revision 与完整内容，再调用同一工具提交完整快照；回退调用 dsh_dev_restore_requirement_version_as_draft。所有业务保存必须带唯一 idempotencyKey；CAS 冲突时重新读取后重试，禁止复用同一幂等键提交不同内容。禁止用 write/edit 直接改 requirements.yaml。保存成功后保持 Draft，人工审批与启用只能在 Workbench 页面完成，保留历史版本，不得声称已审批或已启用。'
      : '',
    context.preset === 'requirement-engineer' && context.moduleAction
      ? '本轮只做模块维护：先给模块结构/迁移方案，用户确认后再改模块索引与目录；modules 段声明调用 dsh_dev_module_create，需求版本的新建、修改与回退使用版本工具，禁止用 write/edit 直接改 requirements.yaml。保留需求 ID 与 active 正文，新内容保持 Draft 等待人工审批；Agent 不得审批或启用。'
      : '',
    context.preset === 'requirement-engineer' && context.mode === 'review'
      ? '本轮只准备评审材料，不落盘也不改正文：用 dsh_dev_list_requirement_versions 与 dsh_dev_compare_requirement_versions 核对版本、revision、哈希和差异，整理评审依据、影响范围与待人工决定项。P0 不得调用审批、启用或预检工具；审批和启用只能由人在 Workbench 的版本记录中完成。不得把历史读取能力当作执行资格，也不得声称已评审通过或已启用。'
      : '',
    context.preset === 'requirement-engineer' && context.batchRequirements?.length
      ? '本轮批量起草需求：逐条保留用户原意，第一轮只输出草稿；确认后逐条调用 dsh_dev_create_requirement_draft，每条使用 expectedRevision=0 与独立 idempotencyKey，一次成功保存只提交一个完整 Draft 快照。CAS 冲突时重新读取最新 revision 后重试，禁止复用同一幂等键提交不同内容。禁止合并条目、改写意图或用 write/edit 修改 requirements.yaml；提交后保持 Draft，等待人工审批。P0 Agent 不得审批、启用或预检。'
      : '',
    // 开发任务拆解是只读派生：收尾段不能要求它报告「需求 ID / 状态变更」，否则会诱导它去写需求台账。
    context.preset === 'requirement-engineer' && context.devTasks
      ? '读取工作区规则、项目规则与需求写作规范后再行动；本轮只输出只读任务清单，按来源方案分别报告任务行、依赖、验收要点与待确认项，不写入任何台账。'
      : context.preset === 'requirement-engineer'
      ? '读取工作区规则、项目规则与需求写作规范后再行动。需求正文、验收标准、评审状态和待确认项分别报告；未评审的保持 draft，未知保持待确认。'
      : '读取工作区规则和 test-workflow 及对应专项 Skill 后再行动。需求、功能设计、自动化实现、实际执行和证据分别报告，未知与未执行保持未验证。生成或审查功能用例前必须先跑产品文档机检；若产品文档缺失或退出码非 0，立即停止并明确回复「产品文档缺失，请先在需求页 → 产品文档子页按模板补写产品文档，再回来建设用例」，报告机检命令与退出码；不得继续生成用例、不得反复重试或手工拼接用例绕过产品文档锚点。功能用例只依赖产品文档，缺文档或机检 error 时才停步；不得以 code/ 无源码为由拒绝编写功能用例——只有自动化/可执行用例才要求实现存在，两段门槛不得混为一谈。',
    context.preset === 'requirement-engineer'
      ? '资产直接写回该外部工作区，保留来源和稳定 ID；不要为通过检查而删改需求或调整阈值。'
      : '资产直接写回该外部工作区，保留来源和稳定 ID；运行使用共享 TestWorkbench 工具或参数化 CLI，不要求或生成 run.yaml。精确参数实例按完整 nodeid 执行。',
    context.preset === 'requirement-engineer'
      ? ''
      : '允许静态检查和 pytest 用例收集。验收点的单元测试由 Agent 自行编写并执行，无需用户审核，也不依赖人工功能用例。独立的人工功能用例按看板选项决定。代码变更引起的测试脚本更新遵循已审阅的版本测试计划；正式测试由工程师在工作台手动启动。',
    context.preset === 'requirement-engineer' && context.devTasks
      ? '遵循 DSH 原生权限与当前对话约束；信息不足不能凭推测写成任务，无法判定的写成待确认。完成后列出任务行、来源方案与仍待确认的问题，提醒刷新工作台资产。'
      : context.preset === 'requirement-engineer'
      ? '遵循 DSH 原生权限与当前对话约束；信息不足不能凭推测写成需求，无法判定的写成待确认。完成后列出新增或修改的需求 ID、版本 ID、当前 Draft/待审批状态、验证结果与仍待确认的问题，提醒刷新工作台资产。'
      : '遵循 DSH 原生权限与当前对话约束；取消、中断或证据不完整不能报告有效通过。完成后列出变更资产、验证结果和仍待处理的问题，提醒刷新工作台资产。',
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
  remoteUrl?: string
  branch?: string
  assetsDir?: string
  suggestedName?: string
  suggestedId?: string
  repositoryNameWithOwner?: string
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
  return [
    '开发工作台 · 项目初始化会话',
    `初始化编号：${context.initId}`,
    `资产工作区：${context.workspaceRoot}`,
    `项目来源：${SOURCE_LABELS[context.source]}`,
    context.projectPath ? `用户选定的项目目录：${context.projectPath}` : '',
    context.remoteUrl ? `远端仓库：${context.remoteUrl}${context.branch ? `（分支 ${context.branch}）` : ''}` : '',
    context.assetsDir ? `文档目录：${context.assetsDir}` : '',
    context.repositoryNameWithOwner ? `GitHub 仓库：${context.repositoryNameWithOwner}` : '',
    context.assetRemoteUrl ? `资产仓库：${context.assetRemoteUrl}${context.assetBranch ? `（分支 ${context.assetBranch}）` : ''}` : '',
    context.gitTopology ? `用户选择的 Git 拓扑：${context.gitTopology}` : '',
    context.suggestedName ? `用户填写的项目名称（可改）：${context.suggestedName}` : '',
    context.suggestedId ? `用户填写的项目 ID（可改）：${context.suggestedId}` : '',
    '用户对项目的描述（原始内容）：' + context.brief,
    '你的任务：与用户沟通后产出一份可编辑的初始化方案。本轮不要自行创建目录、clone、初始化 Git 或写任何文件。',
    '执行顺序：',
    '1. 先调用 dsh_dev_inspect_project_init（只读）检查工作区现状与目标目录：清单、代码目录、文档目录与 Git 状态。',
    // 上游问题卡在多题分页时会丢答（点选项自动翻页、无上一题），因此初始化问答固定「每轮只问 1 题」：
    // 一张卡只有一个问题，用户答完再问下一题，避免把多个问题合并成需要翻页的多题卡片。
    '2. 与用户沟通项目边界：每轮只问 1 个关键问题，用 ask_user_question 提交只含这一道题的卡片；每个选项写清影响，推荐项排第一，并提供「不确定，帮我判断」和自定义回答。用户回答后在对话里复述一遍你理解到的事实，再问下一题；不要在一张卡里塞多个问题，也不要让用户翻页作答；每个问题至少给 2 个可点选项（2–4 个为佳），把候选值直接写进选项，不要提需要打字作答的开放问题。选项文案只写用户在这道题上做的选择，不得承诺引擎不执行的动作（如「+ 首次 Git 提交」「直接创建业务需求」）：初始化只做工程与资产骨架，不写业务需求、不做首次提交。',
    '3. 每轮用户回答后，调用 dsh_dev_prepare_project_init 冻结一份计划（传 initId 与 draft），并把已确认信息与未决问题反馈给用户。draft 至少包含 mode、projectId、name、projectRoot、assetsDir、acquisition、remoteLayout、docsSource、docsRemoteUrl、docsBranch、workspaceGit、projectGit、remoteUrl、branch；从 GitHub 仓库开始时另传 repository（provider、nameWithOwner、url、defaultBranch、isPrivate）与 gitTopology。',
    '从仓库开始时，prepare 会先把代码克隆到项目根的临时目录并做只读分析；请把分析出的布局（项目根仓库 / 纯代码仓库 / 缺少 workspace / 缺少 code / 已初始化）和「将移动或保留哪些文件」明确告诉用户，再请用户确认。',
    // 缺陷 R7：Agent 拿到第一题答案就直接冻结并收尾。冻结只是把当前理解落成草稿，问询必须继续到边界清空为止。
    '冻结草稿不等于问询结束：以下边界每一项都要有用户的明确回答，或用户明确表示「不确定，按推荐」之后才算定下——项目模式（新建还是接入已有代码）、代码来源与获取方式、项目根目录、文档来源（新建 / 复用本地已有 / 克隆独立文档仓库 / 已有清单只登记）、文档目录、文档目录与项目目录是否各自独立 Git、远端布局（项目根整仓还是纯代码仓库）、远端 URL 与分支（仅接入远端时）。还有边界没定下时，继续用第 2 步的方式问下一题；用户只答了一题就不得输出完整方案，也不得结束会话。',
    '4. 上述边界都定下且用户确认方案后，在对话中给出完整方案：项目名称、建议 ID、项目根与资产目录、项目模式、代码来源与获取方式、远端布局、远端 URL 与分支、文档来源与文档远端、文档目录是否独立 Git、将创建 / 克隆 / 保留 / 不修改的文件、校验项、未执行项、风险与待定项。',
    '5. 结束前不要执行任何写操作：执行由用户在右侧「初始化草稿」面板点击「确认并初始化」触发。',
    '技术栈：只有在了解业务目标、读完现有代码或远端仓库后才提出建议，由用户确认；用户无法决定时记为待定项，不要写进技术结论。',
    '凭据：不要索取、复述或写入 Git token 与密码。需要认证时告诉用户在界面的凭据入口单独配置。',
    '需求边界：不要询问、不要生成任何业务需求或首条需求草稿；初始化只做工程与资产骨架，需求由用户进入项目后按需登记。',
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
