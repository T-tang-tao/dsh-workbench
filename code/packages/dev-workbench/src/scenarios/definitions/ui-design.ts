import { defineScenario } from '../registry.js'

export const uiDesignScenario = defineScenario({ id: 'ui-design', version: 1, label: 'UI 设计', description: '设计资产与设计交接', entry: 'ui-design-assets', agents: ['agent-uiux'],
  navigation: [
    { id: 'ui-design-assets', label: '设计资产', description: '查看项目已批准的 UI 设计基线。', group: 'development', order: 110, icon: 'LayoutGrid' },
  ],
  taskEntries: [
  ],
  sourceAssets: ["ui_baseline"],
  launch: {"defaultWorkflowKind":"ui-design","title":"设计界面与交互","placeholder":"描述目标用户、页面、交互或设计问题","expected":["设计简报与 UX 规格","设计系统、原型及 Mock","经批准的设计基线与开发交接"],"boundary":"使用已有 UI Design Work Artifact；需要 UI 变更时走设计评审与基线确认。"},
  capabilities: {
    presets: ["uiux-design-engineer"],
    skills: ["skill.ui-design-brief","skill.ui-impact-triage","skill.ui-product-ux","skill.ui-prototype"],
    prompts: ["agent.preset.uiux-design-engineer","workflow.worker.stage.design"],
    workflowKinds: ["ui-design"],
    entryCards: [],
    tools: [],
  },
})
