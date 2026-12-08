import { defineScenario } from '../registry.js'

export const testingScenario = defineScenario({ id: 'testing', version: 1, label: '测试', description: '用例、自动化、环境、执行、报告与缺陷', entry: 'cases', agents: ['agent-tester'],
  navigation: [
    { id: 'cases', label: '测试用例', description: '管理功能和自动化用例。', group: 'testing', order: 120, icon: 'FileCheck2', needsEnvironment: true },
    { id: 'automation', label: '接口与场景', description: '管理接口测试和业务场景。', group: 'testing', order: 130, icon: 'ListChecks', needsEnvironment: true },
    { id: 'environments', label: '环境管理', description: '维护环境账号、测试参数与服务监控。', group: 'testing', order: 140, icon: 'Boxes' },
    { id: 'execution', label: '测试执行', description: '运行测试并查看报告。', group: 'testing', order: 150, icon: 'CircleGauge', needsEnvironment: true },
    { id: 'analysis', label: '测试分析', description: '检查测试环境、覆盖与质量。', group: 'testing', order: 160, icon: 'ScanSearch', needsEnvironment: true },
    { id: 'defects', label: '缺陷', description: '跟踪缺陷和回归范围。', group: 'testing', order: 170, icon: 'Bug', needsEnvironment: true },
  ],
  sourceAssets: ["defect","test_report"],
  launch: {"title":"设计或执行测试","placeholder":"描述目标需求、用例、测试环境或回归范围","expected":["测试范围与用例","环境检查及真实执行证据","结果分析与缺陷关联"],"boundary":"复用正式 Python 测试运行；必须通过环境与执行授权，不伪造测试结果。"},
  capabilities: {
    presets: ["dev-workbench","requirement-engineer"],
    skills: ["skill.test-design","skill.test-workflow","skill.assertion-check","skill.env-check","skill.report-template"],
    prompts: ["agent.preset.dev-workbench","workflow.worker.stage.testing"],
    workflowKinds: ["test-design","test-run","automation"],
    entryCards: ["test-design","automation-dev","test-execution"],
    tools: ["dsh_dev_collect_cases","dsh_dev_preview_run","dsh_dev_list_runs"],
  },
})
