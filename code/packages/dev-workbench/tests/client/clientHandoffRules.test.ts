import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { buildAgentPrompt, type AgentContext } from '../../src/client/agent.js'
import { batchRequirementTask, continueRequirementTask, documentIntakeTask, moduleManageTask, requirementTask } from '../../src/client/requirementTasks.js'
import { CLIENT_HANDOFF_RULES } from '../../src/client/clientHandoffRules.js'

const context: AgentContext = {
  workspaceRoot: '/assets', projectId: 'PRJ-X', projectPath: '/assets/proj', projectRoot: '/repo/proj',
  objective: '保留中文与 {{unknown}}', env: 'test', expected: ['验收 A'], sources: ['S-1'],
}
const requirement = { moduleId: '结算', requirementIds: ['R-12'], intent: '核对完整性' }
const intake = { title: '外部文档', source: '规格', content: '# 原始内容\n{{keep}}', releaseId: 'RL-1' }
const vectors: Record<string, () => unknown> = {
  handoffExisting: () => buildAgentPrompt({ ...context, handoffMode: 'task', requirementIds: ['R-12'] }),
  handoffFeedback: () => buildAgentPrompt({ ...context, handoffMode: 'task', feedbackId: 'FB-8', intent: '修复' }),
  professionalDeveloper: () => buildAgentPrompt({ ...context, preset: 'development-engineer', ...requirement }),
  professionalTester: () => buildAgentPrompt({ ...context, preset: 'dev-workbench', analysisId: 'AN-2', nodeids: ['a::b'] }),
  proposal: () => buildAgentPrompt({ ...context, preset: 'requirement-engineer', proposal: true, intent: '方案原文' }),
  devTask: () => buildAgentPrompt({ ...context, preset: 'requirement-engineer', devTasks: true }),
  documentIntake: () => buildAgentPrompt({ ...context, preset: 'requirement-engineer', documentIntake: intake }),
  productDocument: () => buildAgentPrompt({
    ...context, preset: 'requirement-engineer', productDoc: true,
    productCuration: { baselineBranch: 'dev', baselineRef: 'abc', baselineState: 'active', baselineVersion: 'v1', readOnly: true },
    documentTask: { moduleId: '结算', docPath: 'doc.md', readmePath: 'README.md', templatePath: 'template.md', requirementIds: ['R-12'] },
  }),
  continueRequest: () => continueRequirementTask({ id: 'R-12', source: '需求台账' }),
  reviewRequest: () => requirementTask({ ...requirement, mode: 'review' }),
  refineRequest: () => requirementTask({ ...requirement, mode: 'refine' }),
  createRequest: () => requirementTask({ mode: 'create', intent: '反馈原话', releaseId: 'RL-1', feedbackId: 'FB-8' }),
  moduleAdd: () => moduleManageTask({ action: 'add-submodule', name: '子模块', parentId: '结算' }),
  moduleReorder: () => moduleManageTask({ action: 'reorder', name: '', order: ['结算', '运维'] }),
  moduleRename: () => moduleManageTask({ action: 'rename', name: '结算服务', moduleId: '结算' }),
  parseIntake: () => documentIntakeTask(intake),
  batch: () => batchRequirementTask({ entries: [{ moduleId: '', intent: '原样保留' }] }),
}

// Exact pre-migration payload hashes, including dynamic facts and line breaks.
const legacyHashes = {
  "handoffExisting": "9527f0a8c771b8ea7da9762c87293c647901cafd9212b13f88288fdb5c2aaffc",
  "handoffFeedback": "eee06b1ef59d9c405592ad15619ffa81bcbbd554c11828905b174c502307b105",
  "professionalDeveloper": "7dcbd13ac74d1762ca8fe25108477ad7bc8fb21388c1d3662483530621bbf580",
  "professionalTester": "035858668f3b34e83380be83efac8dcd4304993895e52cc51da59172b5d0c305",
  "proposal": "928f3788d09a97a22c29e6c457c634c843d93e20abe9fe7f8ffe3fbf6378d42b",
  "devTask": "4a652d391c6b0d3c7134b8cfb532864248ac90bfad5ef68a96c622c52a1ab77e",
  "documentIntake": "4e552ab34f651ba3e4f01278b5cd4410b4c67ca4eaf85af28737a9902ba389ce",
  "productDocument": "149eaa086cc3766c1899b6a8a7c09ee9e0b09d7120a09ea0989e1433019fa0ff",
  "continueRequest": "ee809497879d6d787af36d33d521acd2acc53c5be2ba33521c5baf9117165cfc",
  "reviewRequest": "14a9bdca4c708f64d40cd825ec1d16a5ecf9bbe78e1921ee61d2173bdff0f2d8",
  "refineRequest": "86bbccc29e32c74fa9f2af36eb276a1cfeedbf04b7cd4cef7e592500a482e96f",
  // v2 explicitly distinguishes new draft fields and priority/risk enums.
  "createRequest": "1ed5d6917035653aaea466c29b8d4d07605cb830c2fdabd2dd9a00a548beaf21",
  "moduleAdd": "6b9565b206be0050a7114bb981a0ef888a5f12f23f1a625efdf07f3dfb3da7d8",
  "moduleReorder": "c9a5fcccdb0424aff6b5c25c866d5b72908432c9d4c0aa48eb11eeabf6424039",
  "moduleRename": "066f876a13ed978cb69360bfd35a7f196d2cca1d11231ce9908be8b5268c6f36",
  "parseIntake": "201e39434427c3852d92c0a18b41f3106d7536256882f3a6c9af3aa47737d5f8",
  "batch": "ec82372f11b1c13e987b2317d897a5a54577c7afb1a7767f5eaa46670654177a"
} as const

describe('versioned handoff clauses', () => {
  for (const [name, produce] of Object.entries(vectors)) {
    it(`preserves the full legacy payload: ${name}`, () => {
      const output = JSON.stringify(produce())
      expect(createHash('sha256').update(output).digest('hex')).toBe(legacyHashes[name as keyof typeof legacyHashes])
    })
  }

  it('explicitly separates create fields from edit defaults and priority from risk', () => {
    const prompt = JSON.stringify(vectors.createRequest())
    expect(prompt).toContain('不传 requirementId/baseVersionId/changes')
    expect(prompt).toContain('priority 使用 P0/P1/P2')
    expect(prompt).toContain('risk 使用 low/medium/high')
  })

  it('registers both browser clause groups with stable IDs and versions', () => {
    expect(Object.keys(CLIENT_HANDOFF_RULES)).toEqual(['client.agent.dispatch', 'client.requirement.tasks'])
    expect(CLIENT_HANDOFF_RULES['client.agent.dispatch'].version).toBe(1)
    expect(CLIENT_HANDOFF_RULES['client.requirement.tasks'].version).toBe(2)
  })
})
