import { defineScenario } from '../registry.js'

export const releaseScenario = defineScenario({ id: 'release', version: 1, label: '发布', description: '版本计划与交付', entry: 'releases', agents: ['agent-developer', 'agent-code-reviewer'],
  navigation: [
    { id: 'releases', label: '版本计划', description: '按版本查看需求集合、分支归属与合并进度。', group: 'version', order: 190, icon: 'GitBranch' },
  ],
  capabilities: {
    presets: ["development-engineer","code-reviewer"],
    skills: ["skill.traceability","skill.report-template"],
    prompts: ["workflow.worker.stage.delivery","workflow.reviewer.plan.integration"],
    workflowKinds: ["feature"],
    entryCards: [],
    tools: ["dsh_dev_save_release_plan"],
  },
})
