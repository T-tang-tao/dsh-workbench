import { ScenarioRegistry, type ScenarioDefinition } from './registry.js'

export const builtInScenarios = [
  { id: 'requirements', version: 1, label: '需求', description: '需求、问题、产品文档与需求评审', pages: ['requirements', 'feedback', 'docs'], entry: 'requirements', agents: ['agent-product', 'agent-requirement-reviewer'] },
  { id: 'ui-design', version: 1, label: 'UI 设计', description: '设计资产与设计交接', pages: ['ui-design-assets'], entry: 'ui-design-assets', agents: ['agent-uiux'] },
  { id: 'development', version: 1, label: '开发', description: '技术方案与开发任务', pages: ['proposals', 'tasks'], entry: 'tasks', agents: ['agent-architect', 'agent-developer'] },
  { id: 'testing', version: 1, label: '测试', description: '用例、自动化、环境、执行、报告与缺陷', pages: ['cases', 'automation', 'environments', 'execution', 'analysis', 'defects'], entry: 'cases', agents: ['agent-tester'] },
  { id: 'review', version: 1, label: '审核', description: '代码变更与独立审核', pages: ['changes'], entry: 'changes', agents: ['agent-code-reviewer'] },
  { id: 'release', version: 1, label: '发布', description: '版本计划与交付', pages: ['releases'], entry: 'releases', agents: ['agent-developer', 'agent-code-reviewer'] },
] as const satisfies readonly ScenarioDefinition[]

export const scenarioRegistry = new ScenarioRegistry(builtInScenarios)
