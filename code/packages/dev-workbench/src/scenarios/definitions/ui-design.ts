import { defineScenario } from '../registry.js'

export const uiDesignScenario = defineScenario({ id: 'ui-design', version: 1, label: 'UI 设计', description: '设计资产与设计交接', entry: 'ui-design-assets', agents: ['agent-uiux'],
  navigation: [
    { id: 'ui-design-assets', label: '设计资产', description: '查看项目已批准的 UI 设计基线。', group: 'development', order: 110, icon: 'LayoutGrid' },
  ],
  capabilities: {
    presets: ["uiux-design-engineer"],
    skills: ["skill.ui-design-brief","skill.ui-impact-triage","skill.ui-product-ux","skill.ui-prototype"],
    prompts: ["agent.preset.uiux-design-engineer","workflow.worker.stage.design"],
    workflowKinds: ["ui-design"],
    entryCards: [],
    tools: [],
  },
})
