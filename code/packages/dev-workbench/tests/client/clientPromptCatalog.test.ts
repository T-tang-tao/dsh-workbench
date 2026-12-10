import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { buildProjectInitPrompt } from '../../src/client/agent.js'
import { CLIENT_PROMPT_CATALOG, renderClientPrompt } from '../../src/client/clientPromptCatalog.js'
import { devTask } from '../../src/client/devTasks.js'
import { proposalTask } from '../../src/client/proposalTasks.js'

const vectors = {
  initBare: () => buildProjectInitPrompt({ initId: 'init-a', workspaceRoot: 'C:/work', source: 'unified', brief: '保留 {{brief}} 原始内容' }),
  initRemote: () => buildProjectInitPrompt({
    initId: 'init-b', workspaceRoot: '/work', source: 'remote-code-separate-docs', brief: '独立文档',
    projectPath: '/work/project', remoteUrl: 'https://example.test/code', branch: 'dev',
    assetsDir: '/work/project/docs', repositoryNameWithOwner: 'example/code',
    assetRemoteUrl: 'https://example.test/docs', assetBranch: 'main', gitTopology: 'dual',
    suggestedName: '演示工程', suggestedId: 'example',
  }),
  devBare: () => devTask({ proposals: [], plans: [], analyses: [] }),
  devScoped: () => devTask({ proposals: ['P-12', 'P-13'], plans: ['PLAN-1'], analyses: ['AN-8'] }),
  proposalBare: () => proposalTask({ title: '结算', description: '新结算模块' }),
  proposalLinked: () => proposalTask({
    title: '结算', description: '新增结算模块', kind: 'new-module', moduleId: 'billing',
    linkedRequirementIds: ['REQ-01'], linkedFeedbackIds: ['FB-02'], moduleOptions: ['billing'],
  }),
}

// Golden hashes of the complete legacy payloads before extracting the texts.
const legacyHashes = {
  "devBare": "209080a5d6fef8cbd6b0159392b80841e6f72d015ee1118a9c26eb7b1a7fb0a0",
  "devScoped": "39c5fa80b3296499806ad74367cb16fcf67e3148d2732d23c6a6d9c486d822d6",
  "proposalBare": "ff5b8d25af0216c677ec06d56081bc1fd5c1dc3b656a99a3ec32289707695c9b",
  "proposalLinked": "5e1ab6ebf02bc8fb334770672c3709e97322e80ca4cd84b4c4db0a93d6d6d352"
} as const

describe('versioned client handoff prompts', () => {
  for (const [id, run] of Object.entries(vectors)) {
    if (id === 'initBare' || id === 'initRemote') {
      it(`uses the v2 initialization confirmation rule for ${id}`, () => {
        expect(CLIENT_PROMPT_CATALOG['client.project-init.handoff'].version).toBe(2)
        const result = JSON.stringify(run())
        expect(result).toContain('未确认的可选字段留空交给 Host 标为待定')
        expect(result).toContain('确认并初始化')
        expect(result).toContain(id === 'initBare' ? '保留 {{brief}} 原始内容' : 'https://example.test/code')
      })
      continue
    }
    it(`preserves the legacy ${id} payload`, () => {
      const digest = createHash('sha256').update(JSON.stringify(run())).digest('hex')
      expect(digest).toBe(legacyHashes[id as keyof typeof legacyHashes])
    })
  }

  it('keeps required input validation and never treats substituted text as another template', () => {
    const id = 'client.development-task.handoff'
    expect(CLIENT_PROMPT_CATALOG[id].version).toBe(1)
    expect(() => renderClientPrompt(id, {})).toThrow('missing variable scope')
    expect(renderClientPrompt(id, { scope: '{{untrusted}}' })[0]).toContain('{{untrusted}}')
  })
})
