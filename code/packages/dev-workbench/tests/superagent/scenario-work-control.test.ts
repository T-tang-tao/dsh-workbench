import { describe, expect, it } from 'vitest'
import { buildWorkControlPrompt } from '../../src/superagent/host/prompts.ts'
import { scenarioRegistry } from '../../src/scenarios/builtins.ts'

const context = { workId: 'work-1', title: '目标', goal: '验证项目', status: 'draft', projects: [{ id: 'project-a', name: '项目 A' }], missingProjectIds: [] }

describe('scenario Work control', () => {
  it('injects trusted scenario references and retains existing Work and project constraints', () => {
    for (const scenario of scenarioRegistry.list()) {
      const prompt = buildWorkControlPrompt({ ...context, scenarioId: scenario.id })
      expect(prompt).toContain(scenario.launch!.boundary)
      expect(prompt).toContain(scenario.launch!.expected.join('；'))
      expect(prompt).toContain('候选专业角色')
      expect(prompt).toContain('建单使用该唯一关联项目')
      expect(prompt).toContain('不要修改 Work 状态')
      expect(prompt).toContain('不是权限')
    }
  })
  it('retains a linked asset reference without restricting the next scenario', () => {
    const source = { projectId: 'project-a', assetType: 'requirement', assetId: 'REQ-01', revision: '4' }
    const prompt = buildWorkControlPrompt({ ...context, scenarioSource: source })
    expect(prompt).toContain('requirement/REQ-01')
    expect(prompt).toContain('来源版本：4')
    expect(prompt).toContain('不受来源场景限制')
    expect(buildWorkControlPrompt({ ...context, scenarioSource: { ...source, projectId: 'other' } })).not.toContain('REQ-01')
  })
  it('preserves legacy Work behavior and ignores unknown scenario IDs', () => {
    expect(buildWorkControlPrompt({ ...context, scenarioId: 'unknown' })).toBe(buildWorkControlPrompt(context))
    expect(buildWorkControlPrompt(context)).not.toContain('研发场景：')
  })
})
