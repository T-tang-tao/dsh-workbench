import { describe, expect, it } from 'vitest'
import { buildAgentPrompt, type AgentContext } from '../../src/client/agent.js'
import { scenarioRegistry } from '../../src/scenarios/builtins.js'
import { ScenarioRegistry } from '../../src/scenarios/registry.js'
import { scenarioWorkPayload } from '../../src/scenarios/work-launch.js'

const context: AgentContext = { workspaceRoot: '/workspace', projectPath: '/workspace/demo', projectId: 'demo', env: '', objective: '核对已有需求', expected: ['分析结论'], preset: 'requirement-engineer' }

describe('scenario handoff compatibility', () => {
  it('adds source provenance while preserving the existing expert and main-control prompt', () => {
    for (const handoffMode of ['consult', 'task'] as const) {
      const original = buildAgentPrompt({ ...context, handoffMode })
      for (const scenario of scenarioRegistry.list()) {
        const prompt = buildAgentPrompt({ ...context, handoffMode, scenarioId: scenario.id })
        expect(prompt.startsWith(original)).toBe(true)
        expect(prompt).toContain('来源研发场景：' + scenario.label)
        expect(prompt).toContain('不扩大任务范围')
      }
      expect(buildAgentPrompt({ ...context, handoffMode, scenarioId: 'unknown' })).toBe(original)
    }
  })
  it('does not offer the human-only technical audit as a Work control route', () => {
    expect(scenarioWorkPayload('review', 'demo', '审查提交').description).not.toContain('technical-audit')
  })
  it('rejects duplicate or empty capability declarations', () => {
    const scenario = { id: 'a', label: 'A', version: 1, description: 'A', pages: ['a'], entry: 'a' }
    expect(() => new ScenarioRegistry([{ ...scenario, agents: ['agent', 'agent'] }])).toThrow()
    expect(() => new ScenarioRegistry([{ ...scenario, agents: [' '] }])).toThrow()
  })
})
