import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { AGENT_SEEDS } from '../../src/superagent/host/agents.js'
import { agentExtensionsFrom, buildAgentExtensions } from '../../src/superagent/host/extensions.js'
import type { AgentView } from '../../src/superagent/shared/api.js'

const PACKAGE_ROOT = fileURLToPath(new URL('../..', import.meta.url))

function agent(overrides: Partial<AgentView> & Pick<AgentView, 'agentId' | 'preset'>): AgentView {
  return {
    name: overrides.agentId,
    description: '',
    domain: 'test',
    tags: [],
    assignable: true,
    enabled: true,
    runtimeStatus: 'unknown',
    ...overrides,
  }
}

const SKILLS = [
  { group: 'skills' as const, view: { id: 'skill:skills:requirement-writing', kind: 'skill' as const, name: '需求编写', status: 'available' as const, source: 'skills' } },
  { group: 'skills' as const, view: { id: 'skill:skills:test-design', kind: 'skill' as const, name: '测试设计', status: 'available' as const, source: 'skills' } },
  { group: 'skills-ui' as const, view: { id: 'skill:skills-ui:ui-impact-triage', kind: 'skill' as const, name: 'UI 影响判定', status: 'available' as const, source: 'skills-ui' } },
]

describe('agent extension projection', () => {
  it('maps preset declarations and skills; unknown declarations stay unknown', () => {
    const declarations = new Map([
      ['development-engineer', { plugins: ['tool-fs', 'tool-fs-search', 'tool-bash', 'tool-pwsh', 'workbench-tools', 'skill-filesystem'], skillGroups: new Set(['skills'] as const) }],
      ['requirement-reviewer', { plugins: ['tool-fs', 'tool-fs-search', 'tool-todo'], skillGroups: new Set<never>() }],
    ])
    const agents = [
      agent({ agentId: 'agent-developer', preset: 'development-engineer' }),
      agent({ agentId: 'agent-requirement-reviewer', preset: 'requirement-reviewer' }),
      agent({ agentId: 'agent-unknown', preset: 'not-declared' }),
    ]
    const result = agentExtensionsFrom(agents, declarations as never, SKILLS as never, 'rev-1')
    const developer = result.find(item => item.agentId === 'agent-developer')!
    expect(developer.skills.map(skill => skill.name)).toEqual(['需求编写', '测试设计'])
    expect(developer.plugins.map(plugin => plugin.name)).toContain('workbench-tools（dsh_dev_* 工具集）')
    expect(developer.tools.map(tool => tool.name)).toContain('工作台工具（dsh_dev_*）')
    expect(developer.coverage.skills).toBe('complete')
    const reviewer = result.find(item => item.agentId === 'agent-requirement-reviewer')!
    expect(reviewer.skills).toEqual([])
    expect(reviewer.coverage.skills).toBe('unknown')
    expect(reviewer.coverage.plugins).toBe('complete')
    const unknown = result.find(item => item.agentId === 'agent-unknown')!
    expect(unknown.coverage).toEqual({ skills: 'unknown', plugins: 'unknown', tools: 'unknown' })
    expect(unknown.skills).toEqual([])
  })

  it('marks missing declared skill directories unknown instead of an empty complete catalog', () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-extension-coverage-'))
    try {
      writeFileSync(join(root, 'cordis.patch.yml'), readFileSync(join(PACKAGE_ROOT, 'cordis.patch.yml')))
      const result = buildAgentExtensions([agent({ agentId: 'agent-developer', preset: 'development-engineer' })], root)
      expect(result[0].skills).toEqual([])
      expect(result[0].coverage.skills).toBe('unknown')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('does not infer runtime availability from readable skills or preset declarations', () => {
    const agents = AGENT_SEEDS.map(seed => agent({ agentId: seed.agentId, preset: seed.preset }))
    const result = buildAgentExtensions(agents, PACKAGE_ROOT)
    const developer = result.find(item => item.agentId === 'agent-developer')!
    expect(developer.skills.length).toBeGreaterThan(0)
    expect(developer.plugins.length).toBeGreaterThan(0)
    expect(developer.tools.length).toBeGreaterThan(0)
    expect([...developer.skills, ...developer.plugins, ...developer.tools].some(item => item.status === 'available')).toBe(false)
    expect(developer.skills.every(item => item.status === 'unknown')).toBe(true)
    expect(developer.plugins.every(item => item.status === 'unknown')).toBe(true)
    expect(developer.tools.find(item => item.id === 'tool:workbench-tools')?.status).toBe('unknown')
    expect(developer.tools.find(item => item.id === 'tool:tool-bash')?.status).toBe(process.platform === 'win32' ? 'unavailable' : 'unknown')
  })

  it('reads the installed package declaration and skills without faking names', () => {
    const agents = AGENT_SEEDS.map(seed => agent({ agentId: seed.agentId, preset: seed.preset, name: seed.name, assignable: seed.assignable }))
    const result = buildAgentExtensions(agents, PACKAGE_ROOT)
    const developer = result.find(item => item.agentId === 'agent-developer')!
    const uiux = result.find(item => item.agentId === 'agent-uiux')!
    const reviewer = result.find(item => item.agentId === 'agent-code-reviewer')!
    expect(developer.skills.length).toBeGreaterThanOrEqual(11)
    expect(uiux.skills.length).toBeGreaterThan(developer.skills.length)
    expect(reviewer.skills).toEqual([])
    expect(reviewer.coverage.skills).toBe('unknown')
    expect(developer.coverage.plugins).toBe('complete')
    expect(developer.tools.some(tool => tool.name === '工作台工具（dsh_dev_*）')).toBe(true)
    expect(uiux.skills.some(skill => skill.name === 'UI 影响判定')).toBe(true)
  })
})
