import { describe, expect, it } from 'vitest'
import { applyReviewPolicy, reviewDispatchGate } from '../../src/superagent/host/plan.ts'
import type { PlanStep, ProjectPolicy } from '../../src/superagent/shared/api.ts'

const policy = { requirementReviewMode: 'automatic', codeReviewMode: 'automatic' } as ProjectPolicy
const custom: PlanStep[] = [
  {
    id: 'dev',
    title: '开发',
    stage: 'development',
    agentId: 'agent-developer',
    instruction: '实现功能',
    role: 'execute',
    status: 'PENDING',
  },
]

describe('review policy', () => {
  it('keeps an independent review node when code review is manual', () => {
    const manual = { ...policy, codeReviewMode: 'manual' } as ProjectPolicy

    const result = applyReviewPolicy(custom, manual)

    expect(result.plan).toContainEqual(expect.objectContaining({
      stage: 'development',
      role: 'review',
      agentId: 'agent-code-reviewer',
    }))
  })

  it('adds an independent review after a custom development step', () => {
    const result = applyReviewPolicy(custom, policy)

    expect(result.changed).toBe(true)
    expect(result.plan).toHaveLength(2)
    expect(result.plan.at(-1)).toMatchObject({
      role: 'review',
      stage: 'development',
      agentId: 'agent-code-reviewer',
      status: 'PENDING',
      dependsOn: ['dev'],
    })
  })

  it('does not duplicate an existing review for the same stage', () => {
    const withReview = applyReviewPolicy(custom, policy).plan

    expect(applyReviewPolicy(withReview, policy)).toEqual({ plan: withReview, changed: false })
  })

  it('gates the step about to dispatch instead of the active step', () => {
    const review = applyReviewPolicy(custom, policy).plan.at(-1)

    expect(reviewDispatchGate(review, { ...policy, codeReviewMode: 'manual' })).toContain('人工启动独立审核')
    expect(reviewDispatchGate(custom[0], { ...policy, codeReviewMode: 'manual' })).toBeUndefined()
  })

  it('does not rewrite a stage after any of its steps has started', () => {
    const started = [{ ...custom[0], status: 'RUNNING' as const }]

    expect(applyReviewPolicy(started, policy, true)).toEqual({ plan: started, changed: false })
  })

  it('keeps an existing review when the policy is switched off', () => {
    const withReview = applyReviewPolicy(custom, policy).plan

    expect(applyReviewPolicy(withReview, { ...policy, codeReviewMode: 'manual' })).toEqual({ plan: withReview, changed: false })
  })
})
