import { describe, expect, it } from 'vitest'
import { assertDevelopmentReviewMode, isDeepEngineeringDispatch } from '../../src/superagent/host/engineering-mode.ts'
import type { PlanStep } from '../../src/superagent/shared/api.ts'
import { normalizePlan } from '../../src/superagent/host/plan.ts'

const step = (p: Partial<PlanStep> = {}): PlanStep => ({
  id: 'dev', title: '开发', agentId: 'dev', instruction: '执行并汇报', stage: 'development', ...p,
})

describe('structured development review mode', () => {
  it('preserves only an explicit structured mode on development execution', () => {
    const deep = step({ engineeringMode: 'deep' })
    expect(normalizePlan([deep], 'goal')[0].engineeringMode).toBe('deep')
    expect(() => assertDevelopmentReviewMode(step({ stage: 'analysis', engineeringMode: 'deep' }))).toThrow('只能应用于开发执行步骤')
    expect(() => assertDevelopmentReviewMode(step({ role: 'review', engineeringMode: 'deep' }))).toThrow('只能应用于开发执行步骤')
    expect(isDeepEngineeringDispatch({ stage: 'development', plan: [] }, step({ instruction: 'deep audit' }))).toBe(false)
  })

  it('plans an independent code review only for completed preceding deep work', () => {
    const worker = step({ engineeringMode: 'deep', status: 'PASSED' })
    const reviewer = step({ id: 'review', role: 'review', reviewTarget: 'code' })
    expect(isDeepEngineeringDispatch({ stage: 'development', plan: [worker, reviewer] }, worker)).toBe(true)
    expect(isDeepEngineeringDispatch({ stage: 'development', plan: [worker, reviewer] }, reviewer)).toBe(true)
    expect(isDeepEngineeringDispatch({ stage: 'development', plan: [reviewer, worker] }, reviewer)).toBe(false)
    expect(isDeepEngineeringDispatch({ stage: 'development', plan: [{ ...worker, status: 'SKIPPED' }, reviewer] }, reviewer)).toBe(false)
  })
})
