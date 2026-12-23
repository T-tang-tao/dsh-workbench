import { defineScenario } from '../registry.js'

export const requirementsScenario = defineScenario({ id: 'requirements', version: 2, label: '需求', description: '需求、问题、产品文档与需求评审', entry: 'requirements', agents: ['agent-product', 'agent-requirement-reviewer'],
  navigation: [
    { id: 'requirements', label: '需求', description: '管理需求与验收标准。', group: 'requirements', order: 50, icon: 'ClipboardList' },
    { id: 'feedback', label: '问题', description: '记录和处理项目问题。', group: 'requirements', order: 80, icon: 'MessageSquarePlus' },
    { id: 'docs', label: '产品文档', description: '浏览产品文档与项目资料。', group: 'documents', order: 60, icon: 'FileText' },
  ],
  taskEntries: [
    { order: 10, card: {
        id: 'requirement-design',
        title: '需求与产品设计',
        description: '把业务想法、问题或变更诉求整理成需求草稿，并补上产品文档里对应的规则。',
        preset: 'requirement-engineer',
        kind: 'requirement',
        stages: ['analysis', 'requirements'],
        expected: ['需求草稿（含验收标准与来源）', '产品文档需要补充或修改的章节', '仍待确认的问题与影响范围'],
        objective: '梳理「{project}」这次要做的需求与产品设计',
    } },
  ],
  sourceAssets: ["requirement"],
  launch: {"defaultWorkflowKind":"requirement","defaultStages":["analysis","requirements"],"title":"明确需求与验收标准","placeholder":"描述业务目标、现有问题或需要澄清的需求","expected":["需求草稿与来源","验收标准及影响范围","待确认事项与独立需求审核"],"boundary":"先阅读现有需求和产品文档，避免重复创建；草稿、评审及启用沿用原门禁。"},
  capabilities: {
    presets: ["requirement-engineer","requirement-reviewer"],
    skills: ["skill.requirement-writing","skill.product-doc-writing","skill.traceability"],
    prompts: ["agent.preset.requirement-engineer","agent.preset.requirement-reviewer","workflow.reviewer.plan.requirement","workflow.worker.stage.requirements"],
    workflowKinds: ["requirement","document"],
    entryCards: ["requirement-design"],
    tools: ["dsh_dev_get_feedback","dsh_dev_create_requirement_draft","dsh_dev_list_requirement_versions","dsh_dev_requirement_version_get"],
  },
})
