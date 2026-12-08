import { defineScenario } from '../registry.js'

export const requirementsScenario = defineScenario({ id: 'requirements', version: 1, label: '需求', description: '需求、问题、产品文档与需求评审', entry: 'requirements', agents: ['agent-product', 'agent-requirement-reviewer'],
  navigation: [
    { id: 'requirements', label: '需求', description: '管理需求与验收标准。', group: 'requirements', order: 50, icon: 'ClipboardList' },
    { id: 'feedback', label: '问题', description: '记录和处理项目问题。', group: 'requirements', order: 80, icon: 'MessageSquarePlus' },
    { id: 'docs', label: '产品文档', description: '浏览产品文档与项目资料。', group: 'documents', order: 60, icon: 'FileText' },
  ],
  capabilities: {
    presets: ["requirement-engineer","requirement-reviewer"],
    skills: ["skill.requirement-writing","skill.product-doc-writing","skill.traceability"],
    prompts: ["agent.preset.requirement-engineer","agent.preset.requirement-reviewer","workflow.reviewer.plan.requirement","workflow.worker.stage.requirements"],
    workflowKinds: ["requirement","document"],
    entryCards: ["requirement-design"],
    tools: ["dsh_dev_get_feedback","dsh_dev_create_requirement_draft","dsh_dev_list_requirement_versions"],
  },
})
