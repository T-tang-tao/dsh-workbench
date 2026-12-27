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
  it('keeps the selected destination and original source in one Work context', () => {
    const prompt = buildWorkControlPrompt({ ...context, scenarioId: 'ui-design', scenarioSource: { projectId: 'project-a', assetType: 'requirement', assetId: 'REQ-01', revision: '4' } })
    expect(prompt).toContain('研发场景：UI 设计')
    expect(prompt).toContain('来源场景：需求')
    expect(prompt).toContain('requirement/REQ-01')
    expect(prompt).toContain('来源版本：4')
    expect(prompt).toContain('不是权限')
  })
  it('resolves an owned entry from Work provenance without giving execution permission', () => {
    const prompt = buildWorkControlPrompt({ ...context, scenarioId: 'testing:test-execution', scenarioDescription: '用户选择的测试环境：staging' })
    expect(prompt).toContain('测试执行与分析')
    expect(prompt).toContain('用户选择的测试环境：staging')
    expect(prompt).toContain('不是权限')
    expect(buildWorkControlPrompt({ ...context, scenarioId: 'requirements:test-execution' })).not.toContain('专业工作入口：测试执行与分析')
  })
  it.each(['testing:', 'testing:removed', 'requirements:test-execution', 'testing:test-design:extra'])(
    'does not inject fallback roles or handoff context for invalid provenance %s', scenarioId => {
      expect(scenarioRegistry.resolveOrigin(scenarioId)).toBeUndefined()
      expect(buildWorkControlPrompt({ ...context, scenarioId, scenarioDescription: 'old context' }))
        .toEqual(buildWorkControlPrompt(context))
    },
  )
  it('preserves legacy Work behavior and ignores unknown scenario IDs', () => {
    expect(buildWorkControlPrompt({ ...context, scenarioId: 'unknown' })).toBe(buildWorkControlPrompt(context))
    expect(buildWorkControlPrompt(context)).not.toContain('研发场景：')
  })
})
