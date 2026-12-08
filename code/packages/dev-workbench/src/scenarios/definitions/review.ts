import { defineScenario } from '../registry.js'

export const reviewScenario = defineScenario({ id: 'review', version: 1, label: '审核', description: '代码变更与独立审核', entry: 'changes', agents: ['agent-code-reviewer'],
  navigation: [
    { id: 'changes', label: '代码变更与评审', description: '审阅代码变更和交付计划。', group: 'development', order: 180, icon: 'GitCompareArrows' },
  ],
  sourceAssets: [],
  launch: {"title":"审查代码与交付证据","placeholder":"描述要审核的提交、方案、风险或变更范围","expected":["版本绑定的变更审查","问题清单及证据","独立审核结论"],"boundary":"审核独立于开发执行者；保留既有 Reviewer、只读限制及 Eval。"},
  capabilities: {
    presets: ["code-reviewer","dev-workbench"],
    skills: [],
    prompts: ["agent.preset.code-reviewer","workflow.reviewer.plan.code","workflow.reviewer.plan.integration"],
    workflowKinds: ["change","technical-audit"],
    entryCards: ["change-analysis"],
    tools: ["dsh_dev_get_code_impact","dsh_dev_analyze_changes"],
  },
})
