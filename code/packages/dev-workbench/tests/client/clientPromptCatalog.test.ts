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
      it(`uses the v5 initialization confirmation rule for ${id}`, () => {
        expect(CLIENT_PROMPT_CATALOG['client.project-init.handoff'].version).toBe(5)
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

  it('treats explicit form choices as answers and only asks about missing or conflicting decisions', () => {
    const result = buildProjectInitPrompt({
      initId: 'init-c', workspaceRoot: 'C:/work', source: 'repository', brief: '保留原Git，不推送',
      remoteUrl: 'https://github.com/example/repo.git', branch: 'main',
      projectPath: 'C:/work/repo', codeSource: 'paste', assetSource: 'skeleton', gitTopology: 'single',
    })
    expect(result).toContain('用户选择的代码来源：粘贴仓库地址')
    expect(result).toContain('用户选择的资产来源：新建 workspace 骨架')
    expect(result).toContain('已明确的表单选择和用户原话就是回答，不重复询问')
    expect(result).toContain('仅询问缺失或冲突、会影响执行范围的决定')
    expect(result).toContain('右侧「确认并初始化」是唯一执行确认')
    expect(result).not.toContain('用户只答了一题就不得输出完整方案')
    expect(result).not.toContain('上述边界都定下且用户确认方案后')
  })

  it('asks about the project goal first when the user leaves both the goal and source uncertain', () => {
    const blank=buildProjectInitPrompt({initId:'I',workspaceRoot:'C:/work',source:'unsure',brief:'  '})
    expect(blank).toContain('第一问必须是项目目标')
    expect(blank).toContain('在用户说明目标前，不询问代码来源或初始化模式')
    expect(blank).toContain('允许用一句话自由回答')
    const known=buildProjectInitPrompt({initId:'I',workspaceRoot:'C:/work',source:'unsure',brief:'做本地待办清单'})
    expect(known).not.toContain('第一问必须是项目目标')
    const explicit=buildProjectInitPrompt({initId:'I',workspaceRoot:'C:/work',source:'unified',brief:''})
    expect(explicit).not.toContain('第一问必须是项目目标')
  })

  it('keeps required input validation and never treats substituted text as another template', () => {
    const id = 'client.development-task.handoff'
    expect(CLIENT_PROMPT_CATALOG[id].version).toBe(1)
    expect(() => renderClientPrompt(id, {})).toThrow('missing variable scope')
    expect(renderClientPrompt(id, { scope: '{{untrusted}}' })[0]).toContain('{{untrusted}}')
  })
})


it('communicates the selected local code and remote-only acquisition without clone instructions for the code slot', () => {
  const local=buildProjectInitPrompt({initId:'init-local',workspaceRoot:'C:/assets',source:'repository',brief:'',codeSource:'local',assetSource:'local',projectPath:'C:/assets/demo',localCodePath:'C:/assets/demo/code',assetsDir:'C:/assets/demo/workspace'})
  expect(local).toContain('localCodePath: C:/assets/demo/code')
  expect(local).toContain('acquisition: local-existing')
  expect(local).toContain('docsSource: local-existing')
  const remote=buildProjectInitPrompt({initId:'init-remote',workspaceRoot:'C:/assets',source:'repository',brief:'',codeSource:'remote-only',remoteUrl:'https://github.com/example/repo.git',assetSource:'preserve',assetsDir:'C:/assets/demo/workspace'})
  expect(remote).toContain('acquisition: remote-only')
  expect(remote).toContain('docsSource: preserve')
})
