import { defineScenario } from '../registry.js'

/** The existing pages use these same references; do not change their legacy write/approval behavior. */
export const developmentHandoffs = {
  proposal: { id: 'proposal-review', preset: 'requirement-engineer', prompt: 'client.proposal-review.handoff' },
  tasks: { id: 'development-task', preset: 'requirement-engineer', prompt: 'client.development-task.handoff' },
} as const

export const developmentScenario = defineScenario({ id: 'development', version: 1, label: '开发', description: '技术方案与开发任务', entry: 'tasks', agents: ['agent-architect', 'agent-developer'],
  navigation: [
    { id: 'proposals', label: '方案', description: '审阅技术方案。', group: 'development', order: 90, icon: 'ClipboardList' },
    { id: 'tasks', label: '开发任务', description: '查看开发任务投影。', group: 'development', order: 100, icon: 'ListChecks' },
  ],
  taskEntries: [
  ],
  sourceAssets: ["proposal"],
  clientHandoffs: [developmentHandoffs.proposal, developmentHandoffs.tasks],
  launch: {"defaultWorkflowKind":"feature","title":"实现研发任务","placeholder":"描述已确认的需求、方案、代码范围或缺陷","expected":["技术方案与实施计划","代码变更、验证证据","独立代码审核与交付说明"],"boundary":"先读取已有需求与设计基线；遵循计划、Git 分支、隔离及执行授权，不自行发布。"},
  capabilities: {
    presets: ["development-engineer", developmentHandoffs.proposal.preset],
    skills: ["skill.error-retry","skill.log-analysis","skill.traceability","skill.requirement-writing"],
    prompts: ["agent.preset.development-engineer","agent.preset.requirement-engineer","workflow.worker.stage.development"],
    workflowKinds: ["refactor","feature","bug","defect","config"],
    entryCards: [],
    tools: ["dsh_dev_get_proposals","dsh_dev_create_proposal"],
  },
})
