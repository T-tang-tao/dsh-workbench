import type { ReviewTargetKind } from '../shared/api.ts'
import { composePrompt } from './promptPack.ts'

const REVIEW_TARGETS = ['requirement', 'code', 'integration'] as const

const reviewPlanPrompts = Object.fromEntries(REVIEW_TARGETS.map(target =>
  [target, composePrompt({ ids: [`workflow.reviewer.plan.${target}`] })],
)) as Record<ReviewTargetKind, ReturnType<typeof composePrompt>>

export const REVIEW_INSTRUCTION = Object.fromEntries(
  REVIEW_TARGETS.map(target => [target, reviewPlanPrompts[target].text]),
) as Record<ReviewTargetKind, string>

export function composeReviewerDispatch(target: ReviewTargetKind, ticketId: string, instruction: string, testAssets?: { requiresCommit: boolean }, directoryReview?: boolean) {
  const dispatched = composePrompt({
    ids: ['task.reviewer.dispatch'],
    variables: {
      ticketId,
      target,
      requirement: target === 'requirement' ? 'yes' : undefined,
      code: target === 'code' && !directoryReview && testAssets?.requiresCommit !== false ? 'yes' : undefined,
      testAssets: testAssets ? 'yes' : undefined,
      directoryReview: directoryReview && target === 'code' ? 'yes' : undefined,
      integration: target === 'integration' ? 'yes' : undefined,
      nonRequirement: target !== 'requirement' && !directoryReview && testAssets?.requiresCommit !== false ? 'yes' : undefined,
      nonIntegration: target !== 'integration' && !directoryReview && testAssets?.requiresCommit !== false ? 'yes' : undefined,
    },
  })
  // A saved review step can predate the current pack or contain bespoke text.
  // Attribute the default only when it matches the instructions actually sent.
  const plan = reviewPlanPrompts[target]
  const fragments = instruction === plan.text
    ? [...plan.trace.fragments, ...dispatched.trace.fragments]
    : dispatched.trace.fragments
  return { text: dispatched.text, fragments }
}
