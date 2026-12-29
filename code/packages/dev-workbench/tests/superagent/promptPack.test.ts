import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  composePrompt,
  hashPromptText,
  loadPromptPack,
  PromptPackError,
  readPromptPack,
  type PromptPackErrorCode,
} from '../../src/superagent/host/promptPack.ts'
import { buildWorkerPromptWithTrace, ORCHESTRATOR_PROMPT, rolePrompt, STAGE_INSTRUCTIONS } from '../../src/superagent/host/prompts.ts'
import { composeReviewerDispatch, REVIEW_INSTRUCTION } from '../../src/superagent/host/reviewPrompts.ts'
import { promptTraceSchema, type TicketRecord } from '../../src/superagent/host/schema.ts'

const dirs: string[] = []

afterEach(() => {
  while (dirs.length > 0) {
    const dir = dirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

interface FragmentFixture {
  id: string
  type: 'core' | 'agent' | 'workflow' | 'task'
  source: string
  includes?: string[]
  variables?: unknown[]
  budget?: number
}

const fragment = (over: FragmentFixture): FragmentFixture => ({
  version: 1,
  appliesTo: {},
  includes: [],
  variables: [],
  ...over,
} as FragmentFixture)

const writePack = (fragments: FragmentFixture[], files: Record<string, string>): string => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-prompt-pack-'))
  dirs.push(dir)
  const manifest = {
    pack: 'test',
    version: 1,
    budget: 2000,
    fragments: fragments.map(item => fragment(item)),
  }
  const all = { 'manifest.yaml': JSON.stringify(manifest, null, 2), ...files }
  for (const [path, content] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
  return dir
}

const codeOf = (run: () => unknown): PromptPackErrorCode | undefined => {
  try {
    run()
  } catch (error) {
    return error instanceof PromptPackError ? error.code : undefined
  }
  return undefined
}

const ticket = (over: Partial<TicketRecord> = {}): TicketRecord => ({
  ticketId: 'SA-1', projectId: 'p', projectRoot: '/p', title: 't', goal: 'g', kind: 'analysis',
  sourceKind: 'chat', status: 'IN_PROGRESS', stage: 'analysis',
  stages: [{ name: 'analysis', status: 'RUNNING' }],
  acceptance: [{ acId: 'AC-1', text: 'a', status: 'pending' }],
  plan: [{ id: 's1', title: 'x', stage: 'analysis', agentId: 'agent-product', instruction: 'i' }],
  autonomy: 'confirm', priority: 'P2', mode: 'async', attempt: 1, maxAttempts: 3, dependsOn: [],
  revision: 1, createdBy: 'orchestrator', createdAt: '2026-11-03T00:00:00.000Z', updatedAt: '2026-11-03T00:00:00.000Z', links: [],
  ...over,
})

describe('prompt pack composition', () => {
  it('orders fragments by layer, not by request or manifest order', () => {
    const dir = writePack([
      { id: 'task.demo', type: 'task', source: 'task.md' },
      { id: 'workflow.demo', type: 'workflow', source: 'workflow.md' },
      { id: 'agent.demo', type: 'agent', source: 'agent.md' },
      { id: 'core.demo', type: 'core', source: 'core.md' },
    ], { 'core.md': 'CORE', 'agent.md': 'AGENT', 'workflow.md': 'FLOW', 'task.md': 'TASK' })
    const pack = readPromptPack(dir)

    const result = composePrompt({
      ids: ['task.demo', 'workflow.demo', 'agent.demo', 'core.demo'],
      project: 'PROJECT',
      team: 'TEAM',
    }, pack)

    expect(result.text).toBe('CORE\n\nAGENT\n\nFLOW\n\nTASK\n\nPROJECT\n\nTEAM')
    expect(result.trace.fragments.map(item => item.id)).toEqual([
      'core.demo', 'agent.demo', 'workflow.demo', 'task.demo',
    ])
  })

  it('expands includes into the fixed layer order', () => {
    const dir = writePack([
      { id: 'task.demo', type: 'task', source: 'task.md', includes: ['core.demo'] },
      { id: 'core.demo', type: 'core', source: 'core.md' },
    ], { 'core.md': 'CORE', 'task.md': 'TASK' })
    const result = composePrompt({ ids: ['task.demo'] }, readPromptPack(dir))
    expect(result.text).toBe('CORE\n\nTASK')
  })
})

describe('prompt pack fails closed', () => {
  it('rejects a missing manifest or fragment source', () => {
    const dir = writePack([{ id: 'core.demo', type: 'core', source: 'missing.md' }], {})
    expect(codeOf(() => readPromptPack(dir))).toBe('PROMPT_PACK_MISSING')
    expect(codeOf(() => readPromptPack(join(dir, 'nope')))).toBe('PROMPT_PACK_MISSING')
  })

  it('rejects duplicate fragment IDs', () => {
    const dir = writePack([
      { id: 'core.demo', type: 'core', source: 'a.md' },
      { id: 'core.demo', type: 'core', source: 'b.md' },
    ], { 'a.md': 'A', 'b.md': 'B' })
    expect(codeOf(() => readPromptPack(dir))).toBe('PROMPT_PACK_DUPLICATE_ID')
  })

  it('rejects unknown include targets and include cycles', () => {
    const unknown = writePack([
      { id: 'core.demo', type: 'core', source: 'core.md', includes: ['core.none'] },
    ], { 'core.md': 'CORE' })
    expect(codeOf(() => readPromptPack(unknown))).toBe('PROMPT_PACK_UNKNOWN_ID')

    const cycle = writePack([
      { id: 'core.a', type: 'core', source: 'a.md', includes: ['core.b'] },
      { id: 'core.b', type: 'core', source: 'b.md', includes: ['core.a'] },
    ], { 'a.md': 'A', 'b.md': 'B' })
    expect(codeOf(() => readPromptPack(cycle))).toBe('PROMPT_PACK_INCLUDE_CYCLE')
  })

  it('rejects unknown IDs and duplicate requests at composition time', () => {
    const dir = writePack([{ id: 'core.demo', type: 'core', source: 'core.md' }], { 'core.md': 'CORE' })
    const pack = readPromptPack(dir)
    expect(codeOf(() => composePrompt({ ids: ['core.none'] }, pack))).toBe('PROMPT_PACK_UNKNOWN_ID')
    expect(codeOf(() => composePrompt({ ids: ['core.demo', 'core.demo'] }, pack))).toBe('PROMPT_PACK_DUPLICATE_ID')
  })

  it('rejects missing required variables and undeclared values', () => {
    const dir = writePack([{
      id: 'task.demo',
      type: 'task',
      source: 'task.md',
      variables: [{ name: 'ticketId', required: true }],
    }], { 'task.md': 'Ticket：{{ticketId}}' })
    const pack = readPromptPack(dir)
    expect(codeOf(() => composePrompt({ ids: ['task.demo'] }, pack))).toBe('PROMPT_PACK_MISSING_VARIABLE')
    expect(codeOf(() => composePrompt({ ids: ['task.demo'], variables: { ticketId: 'SA-1', extra: 'x' } }, pack)))
      .toBe('PROMPT_PACK_UNKNOWN_VARIABLE')
  })

  it('rejects template placeholders that are not declared, and declared variables that are unused', () => {
    const undeclared = writePack([{ id: 'task.demo', type: 'task', source: 'task.md' }], { 'task.md': '{{ticketId}}' })
    expect(codeOf(() => readPromptPack(undeclared))).toBe('PROMPT_PACK_INVALID')

    const unused = writePack([{
      id: 'task.demo',
      type: 'task',
      source: 'task.md',
      variables: [{ name: 'ticketId', required: true }],
    }], { 'task.md': '静态正文' })
    expect(codeOf(() => readPromptPack(unused))).toBe('PROMPT_PACK_INVALID')
  })

  it('rejects fragment and composed budget overflow', () => {
    const dir = writePack([{ id: 'core.demo', type: 'core', source: 'core.md', budget: 3 }], { 'core.md': 'TOO LONG' })
    expect(codeOf(() => composePrompt({ ids: ['core.demo'] }, readPromptPack(dir)))).toBe('PROMPT_PACK_BUDGET')

    const roomy = writePack([{ id: 'core.demo', type: 'core', source: 'core.md' }], { 'core.md': 'TOO LONG' })
    expect(codeOf(() => composePrompt({ ids: ['core.demo'], maxChars: 3 }, readPromptPack(roomy)))).toBe('PROMPT_PACK_BUDGET')
  })
})

describe('worker pilot uses the shipped pack', () => {
  it('loads a closed, unique manifest and maps role plus every stage to fragments', () => {
    const pack = loadPromptPack()
    expect(pack.pack).toBe('worker')
    expect(new Set(pack.fragments.map(item => item.id)).size).toBe(pack.fragments.length)
    for (const item of pack.fragments) {
      for (const included of item.includes) expect(pack.byId.has(included)).toBe(true)
    }

    expect(rolePrompt()).toBe(composePrompt({ ids: ['core.worker.role-safety'] }, pack).text)
    expect(rolePrompt()).toContain('专业执行 Agent')
    for (const stage of ['analysis', 'requirements', 'design', 'development', 'testing', 'delivery'] as const) {
      expect(STAGE_INSTRUCTIONS[stage]).toBe(composePrompt({ ids: [`workflow.worker.stage.${stage}`] }, pack).text)
      expect(STAGE_INSTRUCTIONS[stage].length).toBeLessThanOrEqual(400)
    }
  })

  it('records pack, fragment versions and composed hash without storing prompt text', () => {
    const result = buildWorkerPromptWithTrace({
      ticket: ticket(),
      agentName: 'Product',
      permission: 'workspace-write',
      instruction: 'i',
      stagePlan: '- [PENDING] x',
      origin: '来源：用户对话',
      imported: '- 无（从当前任务开始）',
      prior: '- 无',
      reviewBlock: '',
      repairBlock: '',
      teamRules: '团队规则：\n- 只验证版本追溯。',
      teamRulesRevision: 0,
    })

    expect(result.text).toContain('Ticket：SA-1')
    expect(result.trace.pack).toBe('worker')
    expect(result.trace.packVersion).toBe(6)
    expect(result.trace.pluginVersion).toMatch(/^\d+\.\d+\.\d+/)
    expect(result.trace.composedHash).toBe(hashPromptText(result.text))
    expect(result.trace.teamRules).toEqual({ revision: 0, hash: hashPromptText('团队规则：\n- 只验证版本追溯。') })
    expect(promptTraceSchema.parse(JSON.parse(JSON.stringify(result.trace))).teamRules).toEqual(result.trace.teamRules)
    expect(JSON.stringify(result.trace)).not.toContain('只验证版本追溯')
    expect(result.trace.fragments.map(item => item.id)).toEqual(expect.arrayContaining([
      'core.worker.role-safety',
      'core.worker.dispatch-safety',
      'workflow.worker.stage.analysis',
      'task.worker.dispatch',
    ]))
    expect(result.trace.fragments).toContainEqual(
      composePrompt({ ids: ['workflow.worker.stage.analysis'] }).trace.fragments[0],
    )
    expect(result.text).toContain(STAGE_INSTRUCTIONS.analysis)
    expect(JSON.stringify(result.trace)).not.toContain('Ticket：SA-1')
  })

  it('does not attribute empty or unversioned team rules to a revision', () => {
    const ids = ['workflow.worker.stage.analysis']
    expect(composePrompt({ ids, team: '  ', teamRevision: 2 }).trace.teamRules).toBeUndefined()
    expect(composePrompt({ ids, team: 'imported rules' }).trace.teamRules).toBeUndefined()
  })

  it.each([undefined, 'resume'] as const)('preserves acceptance when history exceeds the budget (%s)', (mode) => {
    const acceptance = Array.from({ length: 20 }, (_, i) => ({
      acId: `AC-${i + 1}`, text: `完整验收 ${i + 1}：${'细节'.repeat(180)}`, status: 'pending' as const,
    }))
    const facts = {
      ticket: ticket({ acceptance }), agentName: 'Product', permission: 'workspace-write',
      instruction: '按验收标准执行', stagePlan: '', origin: '', imported: '',
      prior: '', reviewBlock: '', repairBlock: '', mode, teamRules: '团队规则保持完整',
    }
    const baseline = buildWorkerPromptWithTrace(facts)
    const padding = 12000 - baseline.text.length - 100
    expect(padding).toBeGreaterThan(0)
    acceptance[0].text += '要'.repeat(padding)
    const result = buildWorkerPromptWithTrace({
      ...facts, imported: '历史'.repeat(400),
    })
    expect(result.text.length).toBeLessThanOrEqual(12000)
    expect(result.text).toContain('已省略历史摘要')
    expect(result.text).toContain('团队规则保持完整')
    for (const { acId, text } of acceptance) expect(result.text).toContain(`${acId}: ${text}`)
    if (mode) expect(result.text).toContain(`同一 Ticket 的重试（${mode}）`)
    expect(result.trace.composedHash).toBe(hashPromptText(result.text))
  })

  it('fails with an actionable error when mandatory content alone is oversized', () => {
    const run = () => buildWorkerPromptWithTrace({
      ticket: ticket({ acceptance: [{ acId: 'AC-1', text: '必需'.repeat(7000), status: 'pending' }] }),
      agentName: 'Product', permission: 'workspace-write', instruction: '', stagePlan: '',
      origin: '', imported: '', prior: '', reviewBlock: '', repairBlock: '',
    })
    expect(codeOf(run)).toBe('PROMPT_PACK_BUDGET')
    expect(run).toThrow('必需内容未截断，请缩小 Ticket 范围后重试')
  })

  it('loads the orchestrator role from the pack without changing the delivered text', () => {
    const role = composePrompt({ ids: ['agent.orchestrator.role'] })
    expect(ORCHESTRATOR_PROMPT).toBe(role.text)
    expect(hashPromptText(role.text)).toBe('372f05020f4ccc835e6e13c825adbe385f5d9f21288a8947cb35faad05abbfb7')
    expect(role.trace.fragments).toEqual([{
      id: 'agent.orchestrator.role', version: 2, hash: '372f05020f4ccc835e6e13c825adbe385f5d9f21288a8947cb35faad05abbfb7',
    }])
  })

  it.each(['requirement', 'code', 'integration'] as const)('traces the reviewer prompt for %s', (target) => {
    const review = composeReviewerDispatch(target, 'SA-1', REVIEW_INSTRUCTION[target])
    const result = buildWorkerPromptWithTrace({
      ticket: ticket(), agentName: 'Reviewer', permission: 'read-only',
      instruction: REVIEW_INSTRUCTION[target], stagePlan: '', origin: '', imported: '', prior: '',
      reviewBlock: review.text, reviewFragments: review.fragments, repairBlock: '',
    })
    expect(result.text).toContain(review.text)
    expect(review.text).toContain(`ticketId=SA-1, targetKind="${target}"`)
    expect(review.text.includes('artifactId="<被审需求 ID>"')).toBe(target === 'requirement')
    expect(review.text.includes('commit="<当前 HEAD 的完整 SHA>"')).toBe(target !== 'requirement')
    expect(review.text.includes('coverage=[{acId')).toBe(target === 'integration')
    expect(review.text).toContain('审核只读')
    expect(hashPromptText(review.text)).toBe({
      requirement: '9b4b9240ad48d7ea6fcdde58c2bc135219e8b99fe901568f3758458cac144e08',
      code: 'd92ea7163cab1ae2f3f636159b9461ec7c94eb6d3dd7cb34bbc2f5efad1f2c0f',
      integration: '1daa8c915f709ce8a04fdade17bcd7e195fc51387075cc26eaff8bb31eec930d',
    }[target])
    expect(result.trace.fragments.map(item => item.id)).toEqual(expect.arrayContaining([
      `workflow.reviewer.plan.${target}`, 'task.reviewer.dispatch',
    ]))
    expect(composeReviewerDispatch(target, 'SA-1', '已保存的自定义审核规则').fragments.map(item => item.id))
      .toEqual(['task.reviewer.dispatch'])
  })

  it('tells the independent reviewer exactly which version bindings are required', () => {
    const onlyTests = composeReviewerDispatch('code', 'SA-1', '审核测试资产', { requiresCommit: false }).text
    const mixed = composeReviewerDispatch('code', 'SA-1', '审核代码与测试资产', { requiresCommit: true }).text
    expect(onlyTests).toContain('dsh_superagent_test_asset action="review"')
    expect(onlyTests).toContain('artifactRevision="')
    expect(onlyTests).not.toContain('commit="')
    expect(mixed).toContain('artifactRevision="')
    expect(mixed).toContain('commit="')
  })

  it('loads all eight Cordis personas from versioned assets with byte-equivalent text', () => {
    const packageUrl = new URL('../../package.json', import.meta.url)
    const patch = readFileSync(new URL('../../cordis.patch.yml', import.meta.url), 'utf8')
    const expected = {
      'project-init': '45e0939a057c7dcdc2eb3741791596c7799dcaabed449d11cea11b1ff66e6ae6',
      'requirement-engineer': '97bd732b97a3d0f2eaa8b2f437be0fd236d6993c8a2bddb40e7acaf672830b01',
      'development-engineer': 'c20b88571f950e3d02a69406ea951f3cfa751c94ec72a7aeced3fecdfabb6a4c',
      'dev-workbench': '04127ad4c32aa6d77b2118e0304317fa04d4ac9328d6b164b5cfff37c83d5b13',
      'workbench-orchestrator': '09f889fbd6d1e336fbcd00a33cc7c987704ae736fe3f71854e976495e03cf995',
      'requirement-reviewer': '2bce1b70d5ffd7c06eb002d1b0600fa6dd8c3992acb9d10b1c5d60266a1e3a8e',
      'code-reviewer': '072c4c1363d64dd6244df0ca5938ffa562c82cb07636500d725dd18cf5ad3dc4',
      'uiux-design-engineer': '4eb70987dfe9002b5b2e64831b70d9ea4ced5044f6ec5d64a7763169cde69268',
    }
    const presets = [...patch.matchAll(/^    - id: preset-([a-z0-9-]+)\r?\n([\s\S]*?)(?=^    - id: |$(?![\s\S]))/gm)]
    expect(presets.map(match => match[1]).sort()).toEqual(Object.keys(expected).sort())
    for (const [, id, config] of presets) {
      const expression = config.match(/^ {14}prefix: !!js (.+)\r?$/m)?.[1]
      expect(expression).toBeTruthy()
      const raw = new Function('process', 'baseUrl', `return (${expression})`)(process, packageUrl.href) as string
      expect(createHash('sha256').update(raw).digest('hex')).toBe(expected[id as keyof typeof expected])
      const fragment = composePrompt({ ids: [`agent.preset.${id}`] })
      expect(fragment.text).toBe(raw.trimEnd())
      expect(fragment.text).toContain('{{model}}')
      expect(fragment.trace.fragments[0]).toMatchObject({ id: `agent.preset.${id}`, version: id === 'code-reviewer' ? 3 : id === 'project-init' ? 2 : 1 })
    }
  })

  it('ships prompt-packs with the plugin package', () => {
    const metadata = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { files?: string[] }
    expect(metadata.files).toContain('prompt-packs')
  })
})
