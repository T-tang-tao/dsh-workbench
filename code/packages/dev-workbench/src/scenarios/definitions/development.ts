import { defineScenario } from '../registry.js'

export const developmentScenario = defineScenario({ id: 'development', version: 1, label: '开发', description: '技术方案与开发任务', entry: 'tasks', agents: ['agent-architect', 'agent-developer'],
  navigation: [
    { id: 'proposals', label: '方案', description: '审阅技术方案。', group: 'development', order: 90, icon: 'ClipboardList' },
    { id: 'tasks', label: '开发任务', description: '查看开发任务投影。', group: 'development', order: 100, icon: 'ListChecks' },
  ],
  capabilities: {
    presets: ["development-engineer"],
    skills: ["skill.error-retry","skill.log-analysis","skill.traceability"],
    prompts: ["agent.preset.development-engineer","workflow.worker.stage.development"],
    workflowKinds: ["refactor","feature"],
    entryCards: [],
    tools: ["dsh_dev_get_proposals","dsh_dev_create_proposal"],
  },
})
