import { describe, expect, it } from 'vitest'
import { workCreateSchema } from '../../src/work/model.js'
import { scenarioRegistry } from '../../src/scenarios/builtins.js'
import { scenarioWorkPayload } from '../../src/scenarios/work-launch.js'

describe('scenario Work launch', () => {
  it('creates a valid project-linked Work payload for every scenario, not an execution request', () => {
    for (const scenario of scenarioRegistry.list()) {
      const payload = scenarioWorkPayload(scenario.id, 'demo', '  验证业务目标  ')
      const request = workCreateSchema.parse({ ...payload, idempotencyKey: 'scenario-test-1' })
      expect(request.goal).toBe('验证业务目标')
      expect(request.origin).toEqual({ kind: 'scenario', entry: scenario.id, sourceType: 'project', sourceId: 'demo' })
      expect(request.description).toContain(scenario.launch!.boundary)
      expect(request.description).toContain('主控')
    }
  })
  it('persists a selected owned entry and checks environment before creating a draft', () => {
    expect(() => scenarioWorkPayload('testing', 'demo', '回归', { entryId: 'test-execution' })).toThrow(/环境/)
    const request = workCreateSchema.parse({ ...scenarioWorkPayload('testing', 'demo', '回归', { entryId: 'test-execution', environment: 'staging' }), idempotencyKey: 'scenario-test-2' })
    expect(request.origin?.entry).toBe('testing:test-execution')
    expect(request.description).toContain('用户选择的测试环境：staging')
    expect(request.description).toContain('测试执行与分析')
    expect(() => scenarioWorkPayload('requirements', 'demo', '回归', { entryId: 'test-execution', environment: 'staging' })).toThrow(/不属于/)
  })
  it('rejects unknown scenarios, missing project or invalid goals', () => {
    for (const args of [['missing', 'demo', '目标'], ['testing', '', '目标'], ['testing', 'demo', ' '], ['testing', 'demo', 'x'.repeat(5001)]] as const) {
      expect(() => scenarioWorkPayload(...args)).toThrow()
    }
  })
})
