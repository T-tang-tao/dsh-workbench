import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ReviewList } from '../../src/superagent/client/TicketModal.tsx'
import type { ReviewView } from '../../src/superagent/shared/api.ts'

describe('ReviewList modelId display (#301)', () => {
  const baseReview: ReviewView = {
    reviewId: 'rev-1',
    ticketId: 'SA-301',
    assignmentId: 'asg-1',
    sessionId: 's-1',
    stage: 'development',
    reviewerAgentId: 'agent-code-reviewer',
    targetKind: 'code',
    result: 'PASS',
    summary: 'looks solid',
    findings: [],
    round: 1,
    createdAt: '2026-12-31T00:05:00.000Z',
  }

  it('shows the Host-recorded modelId when present and labels legacy reviews as unrecorded', () => {
    const html = renderToStaticMarkup(
      <ReviewList reviews={[
        { ...baseReview, reviewId: 'rev-new', modelId: 'anthropic/claude-opus-4' },
        { ...baseReview, reviewId: 'rev-old', round: 2 },
      ]} />,
    )
    expect(html).toContain('模型 anthropic/claude-opus-4')
    expect(html).toContain('模型未记录')
  })
})
