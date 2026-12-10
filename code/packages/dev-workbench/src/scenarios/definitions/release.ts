import { defineScenario } from '../registry.js'

export const releaseScenario = defineScenario({ id: 'release', version: 2, label: '发布', description: '版本计划与交付', entry: 'releases', agents: ['agent-developer', 'agent-code-reviewer'],
  navigation: [
    { id: 'releases', label: '版本计划', description: '按版本查看需求集合、分支归属与合并进度。', group: 'version', order: 190, icon: 'GitBranch' },
  ],
  taskEntries: [
  ],
  sourceAssets: [],
  launch: {"defaultWorkflowKind":"release-plan","title":"制定版本交付计划","placeholder":"描述版本目标、需求集合、合并范围或验收条件","expected":["版本范围与依赖","集成审核及回归证据","发布前决策与回滚说明"],"boundary":"复用现有版本计划与审批；无明确授权不执行发布或部署。"},
  capabilities: {
    presets: ["development-engineer","code-reviewer"],
    skills: ["skill.traceability","skill.report-template"],
    prompts: ["workflow.worker.stage.delivery","workflow.reviewer.plan.integration"],
    workflowKinds: ["release-plan"],
    entryCards: [],
    tools: ["dsh_dev_save_release_plan"],
  },
})
