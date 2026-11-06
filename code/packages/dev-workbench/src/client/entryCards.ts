import type { AgentContext, AgentPreset } from './agent.js'

/**
 * 工作入口卡片：只描述「这次要完成什么工作」，不是固定工作流，也不绑定角色。
 * 入口只负责把一句工作目标变成一次带上下文的 Agent 任务；具体路径由主控在计划里决定。
 */
export interface EntryCard {
  id: string
  title: string
  description: string
  preset: AgentPreset
  /** 任务类型：只声明这类工作是什么，具体路径仍由主控在计划里决定。 */
  kind: string
  /** 这类工作通常经过的阶段范围；主控可以增删，但入口的语义要传下去。 */
  stages: readonly string[]
  /** 该入口的工作需要测试环境；选中环境后才允许交接。 */
  needsEnv?: boolean
  /** 交给主控时写入任务交接载荷的期望产物。 */
  expected: readonly string[]
  /** 任务目标模板，`{project}` 会被替换成当前项目名。 */
  objective: string
}

export const ENTRY_CARDS: readonly EntryCard[] = [
  {
    id: 'requirement-design',
    title: '需求与产品设计',
    description: '把业务想法、Issue 或变更诉求整理成需求草稿，并补上产品文档里对应的规则。',
    preset: 'requirement-engineer',
    kind: 'requirement',
    stages: ['analysis', 'requirements'],
    expected: ['需求草稿（含验收标准与来源）', '产品文档需要补充或修改的章节', '仍待确认的问题与影响范围'],
    objective: '梳理「{project}」这次要做的需求与产品设计',
  },
  {
    id: 'test-design',
    title: '测试设计',
    description: '基于需求与产品文档识别风险与测试点，产出可评审的功能用例。',
    preset: 'requirement-engineer',
    kind: 'test-design',
    stages: ['analysis', 'testing'],
    expected: ['功能用例（正向、边界、异常）', '需求到用例的覆盖说明与缺口', '评审时需要确认的假设'],
    objective: '为「{project}」的基线需求设计测试用例',
  },
  {
    id: 'change-analysis',
    title: '代码变更分析',
    description: '读变更差异、调用链与历史资产，判断这次改动影响哪些需求、用例和接口。',
    preset: 'dev-workbench',
    kind: 'change',
    stages: ['analysis'],
    expected: ['变更范围与调用链说明', '受影响需求、功能用例与接口清单', '建议的回归范围与风险'],
    objective: '分析「{project}」这次代码变更的影响范围',
  },
  {
    id: 'automation-dev',
    title: '自动化测试开发',
    description: '按项目现有 pytest 框架与接口定义，把评审过的用例落成可执行的自动化脚本。',
    preset: 'dev-workbench',
    kind: 'automation',
    stages: ['analysis', 'development', 'testing'],
    expected: ['自动化脚本与测试数据', '执行前提（环境、账号、依赖服务）', '本地执行的验证结果'],
    objective: '为「{project}」开发自动化测试脚本',
  },
  {
    id: 'test-execution',
    title: '测试执行与分析',
    description: '执行选定用例或套件，读日志与堆栈做失败归因，给出质量结论与遗留风险。',
    preset: 'dev-workbench',
    kind: 'test-run',
    stages: ['analysis', 'testing'],
    needsEnv: true,
    expected: ['执行结果与失败清单', '失败归因（代码、用例、环境或数据）', '质量结论与剩余风险'],
    objective: '在「{project}」执行测试并分析结果',
  },
  {
    id: 'full-feature',
    title: '完整功能研发',
    description: '从需求、方案、代码到验证走完一个功能，产出可评审的改动与证据。',
    preset: 'dev-workbench',
    kind: 'feature',
    stages: ['analysis', 'requirements', 'design', 'development', 'testing', 'delivery'],
    expected: ['方案与任务拆解', '代码改动与自测说明', '验证证据与交付说明'],
    objective: '完成「{project}」的一个完整功能研发',
  },
] as const

export function entryCard(id: string): EntryCard | undefined {
  return ENTRY_CARDS.find(card => card.id === id)
}

/**
 * 生成交接上下文：带入口、任务类型与阶段范围，不预置具体计划。
 * `extra` 用于补环境、模块等页面已知信息；`intent` 优先用用户在输入框里写的那句话。
 */
export function entryCardContext(
  card: EntryCard,
  projectName: string,
  extra: Partial<AgentContext> & { intent?: string } = {},
): Pick<AgentContext, 'objective' | 'expected'> & Partial<AgentContext> {
  const { intent, ...rest } = extra
  const trimmed = (intent ?? '').trim()
  return {
    handoffMode: 'task',
    entryId: card.id,
    preset: card.preset,
    title: card.title,
    taskKind: card.kind,
    taskStages: [...card.stages],
    objective: card.objective.replace('{project}', projectName),
    expected: [...card.expected],
    // 用户原话只做补充，不改写；空字符串不写入，避免任务卡出现空的「补充：」。
    ...(trimmed ? { intent: trimmed } : {}),
    ...rest,
  }
}
