import { describe, expect, it } from 'vitest'
import { extensionCatalogCounts, extensionGroups, extensionRows, extensionStatusLabel, extensionStatusTone } from '../../src/client/modules/agentCenter/extensionsView.js'
import type { AgentExtensionSet, AgentView } from '../../src/superagent/shared/api.js'

const agents: AgentView[] = [
  { agentId: 'agent-orchestrator', name: '主控 Agent', description: '', domain: 'orchestration', tags: [], assignable: false, enabled: true, runtimeStatus: 'unknown', preset: 'workbench-orchestrator' },
  { agentId: 'agent-developer', name: '开发 Agent', description: '', domain: 'development', tags: [], assignable: true, enabled: true, runtimeStatus: 'unknown', preset: 'development-engineer' },
]

function set(agentId: string, patch: Partial<AgentExtensionSet> = {}): AgentExtensionSet {
  return {
    agentId,
    preset: 'development-engineer',
    skills: [],
    plugins: [],
    tools: [],
    coverage: { skills: 'complete', plugins: 'complete', tools: 'unknown' },
    ...patch,
  }
}

describe('extensions view', () => {
  it('does not present zero for catalogs that were not reported', () => {
    expect(extensionCatalogCounts([], [])).toEqual({ skills: null, plugins: null, tools: null, agents: null })
    const unknown = set('agent-developer', { coverage: { skills: 'unknown', plugins: 'unknown', tools: 'unknown' } })
    expect(extensionCatalogCounts([unknown], [])).toEqual({ skills: null, plugins: null, tools: null, agents: null })
    const known = set('agent-developer', { tools: [{ id: 'tool:tool-fs', kind: 'tool', name: 'File', status: 'unknown', source: 'preset' }] })
    expect(extensionCatalogCounts([known], extensionRows([known], agents))).toEqual({ skills: 0, plugins: 0, tools: 1, agents: 1 })
  })

  it('merges one extension across agents and keeps used-by deduplicated', () => {
    const rows = extensionRows([
      set('agent-developer', { skills: [{ id: 'skill:skills:requirement-writing', kind: 'skill', name: '需求编写', status: 'available', source: 'skills' }] }),
      set('agent-orchestrator', { skills: [{ id: 'skill:skills:requirement-writing', kind: 'skill', name: '需求编写', status: 'available', source: 'skills' }] }),
    ], agents)
    expect(rows).toHaveLength(1)
    expect(rows[0].agents.map(agent => agent.name)).toEqual(['开发 Agent', 'SuperAgent'])
  })

  it('groups by Skills / 插件 / 工具 and merges availability honestly', () => {
    const rows = extensionRows([
      set('agent-developer', {
        skills: [{ id: 'skill:skills:test-design', kind: 'skill', name: '测试设计', status: 'available', source: 'skills' }],
        plugins: [{ id: 'plugin:skill-filesystem', kind: 'plugin', name: 'skill-filesystem', status: 'available', source: 'preset' }],
        tools: [{ id: 'tool:tool-pwsh', kind: 'tool', name: '命令执行（Windows）', status: 'unavailable', source: 'preset' }],
      }),
      set('agent-orchestrator', { tools: [{ id: 'tool:tool-pwsh', kind: 'tool', name: '命令执行（Windows）', status: 'unknown', source: 'preset' }] }),
    ], agents)
    const groups = extensionGroups(rows)
    expect(groups.map(group => [group.label, group.rows.length])).toEqual([['Skills', 1], ['插件', 1], ['工具', 1]])
    expect(rows.find(row => row.kind === 'tool')?.status).toBe('unknown')
    expect(extensionStatusLabel('unknown')).toBe('未上报')
    expect(extensionStatusTone('available')).toBe('green')
  })
})
