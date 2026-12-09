import { describe, expect, it } from 'vitest'
import { assertPlanDependencies } from '../../src/superagent/host/plan.ts'
import type { PlanStep, StageName } from '../../src/superagent/shared/api.ts'

const step = (id: string, stage: StageName, dependsOn?: string[]): PlanStep => ({
  id, stage, title: id, agentId: 'agent-developer', instruction: '执行当前步骤', dependsOn,
})

describe('sequential plan dependencies', () => {
  it('uses dispatch phase order rather than interleaving in the input array', () => {
    const plan = [
      step('code', 'development', ['design']),
      step('design', 'design'),
      step('review', 'development', ['code']),
    ]
    expect(() => assertPlanDependencies(plan, ['design', 'development'])).not.toThrow()
  })

  it('rejects missing and duplicate step IDs', () => {
    expect(() => assertPlanDependencies([step('code', 'development', ['missing'])], ['development'])).toThrow('前置步骤不存在')
    expect(() => assertPlanDependencies([step('same', 'design'), step('same', 'development')], ['design', 'development'])).toThrow('ID 重复')
  })

  it('rejects self, forward, cross-phase inverse and unscheduled dependencies', () => {
    expect(() => assertPlanDependencies([step('a', 'development', ['a'])], ['development'])).toThrow('派发顺序之前')
    expect(() => assertPlanDependencies([step('a', 'development', ['b']), step('b', 'development')], ['development'])).toThrow('派发顺序之前')
    expect(() => assertPlanDependencies([step('design', 'design', ['code']), step('code', 'development')], ['design', 'development'])).toThrow('派发顺序之前')
    expect(() => assertPlanDependencies([step('code', 'development', ['design']), step('design', 'design')], ['development'])).toThrow('派发顺序之前')
  })
})
