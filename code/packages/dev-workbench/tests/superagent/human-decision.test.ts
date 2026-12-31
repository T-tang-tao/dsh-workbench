import { expect, it, vi } from 'vitest'
import { decisionController, TicketDecisionController } from '../../src/superagent/client/human-decision.ts'
import type { TicketDecisionInputV2, TicketDecisionResponse, TicketView } from '../../src/superagent/shared/api.ts'

const ticket = { projectId: 'p', projectRoot: '/p', ticketId: 't', revision: 4, stage: 'testing', status: 'REVIEW' } as const
const decisionContext = { ...ticket, policyRevision: 2, contextHash: 'a'.repeat(64) }
const params = { ticket, decisionContext, decision: 'FAIL', note: 'AC-02 缺少结果' } as const
function reply(input: TicketDecisionInputV2): TicketDecisionResponse {
  return {
    ticket: { ...ticket, revision: 5, status: 'BLOCKED' } as TicketView,
    receipt: { decidedBy: 'owner', ...ticket, ...input, revisionBefore: 4, stageBefore: ticket.stage, resultStage: ticket.stage,
      resultRevision: 5, resultStatus: 'BLOCKED', decidedAt: '2026-12-28T00:00:00Z' },
  }
}

it.each([undefined, { ...decisionContext, revision: 3 }, { ...decisionContext, projectRoot: '/other' },
  { ...decisionContext, contextHash: '' }, { ...decisionContext, ticketId: 'other' }])('rejects inconsistent context %#', async context => {
  const submitDecision = vi.fn()
  const ctrl = new TicketDecisionController({ submitDecision })
  await expect(ctrl.submit({ ...params, decisionContext: context })).rejects.toMatchObject({ code: 'INVALID_CONTEXT' })
  expect(submitDecision).not.toHaveBeenCalled()
})

it.each(['transport', 'receipt'])('keeps the original request after %s failure', async failure => {
  const submitDecision = vi.fn(async (input: TicketDecisionInputV2) => reply(input))
  submitDecision.mockImplementationOnce(async input => {
    if (failure === 'transport') throw new Error('offline')
    return reply({ ...input, requestId: 'wrong' })
  })
  const ctrl = new TicketDecisionController({ submitDecision })
  const pending = ctrl.submit(params)
  expect(ctrl.submit(params)).toBe(pending)
  await expect(pending).rejects.toMatchObject({ code: failure === 'transport' ? 'UNKNOWN_OUTCOME' : 'INVALID_RESPONSE' })
  expect(ctrl.getPending(ticket)?.state).toBe('unknown-error')
  await expect(ctrl.retry({ ...ticket, projectRoot: '/other' })).rejects.toMatchObject({ code: 'NO_PENDING' })
  await expect(ctrl.submit(params)).rejects.toMatchObject({ code: 'PENDING_UNRESOLVED' })
  await expect(ctrl.submit({ ...params, note: 'changed' })).rejects.toMatchObject({ code: 'PENDING_CONFLICT' })
  expect(submitDecision).toHaveBeenCalledTimes(1)
  await ctrl.retry(ticket)
  expect(submitDecision.mock.calls[1][0]).toBe(submitDecision.mock.calls[0][0])
  expect(ctrl.getPending(ticket)).toBeUndefined()
})

it('requires fresh consent after an explicit stale rejection', async () => {
  const stale = new Error('stale')
  const submitDecision = vi.fn(async (input: TicketDecisionInputV2) => reply(input)).mockRejectedValueOnce(stale)
  const ctrl = new TicketDecisionController({ submitDecision, isKnownPreCommitRejection: err => err === stale })
  await expect(ctrl.submit(params)).rejects.toBe(stale)
  expect(ctrl.getPending(ticket)).toBeUndefined()
  expect(submitDecision).toHaveBeenCalledTimes(1)
  const contextHash = 'b'.repeat(64)
  await ctrl.submit({ ...params, decisionContext: { ...decisionContext, contextHash } })
  expect(submitDecision.mock.calls[1][0].requestId).not.toBe(submitDecision.mock.calls[0][0].requestId)
  expect(submitDecision.mock.calls[1][0].contextHash).toBe(contextHash)
})

it.each(['FAIL', 'INCOMPLETE'] as const)('requires a reason for %s', async decision => {
  const submitDecision = vi.fn()
  const ctrl = new TicketDecisionController({ submitDecision })
  await expect(ctrl.submit({ ...params, decision, note: '  ' })).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  expect(submitDecision).not.toHaveBeenCalled()
})

it('distinguishes revoked permission from a lost response without preserving the private payload', async () => {
  const ctrl = decisionController({ decideTicketV2: async () => ({
    ok: false, error: { code: 'superagent/runtime', message: 'sensitive', details: { decisionRejection: 'DECISION_FORBIDDEN' } },
  }) } as never)
  await expect(ctrl.submit(params)).rejects.toMatchObject({ name: 'DecisionAccessDenied', message: '验收权限已失效，请重新打开任务。' })
  expect(ctrl.getPending(ticket)).toBeUndefined()
})

it('preserves riskDecisions across unknown-error replay, detects conflicts, and allows empty note when escalating', async () => {
  const riskDecisions = [{ riskKey: 'rep-1:R-1', action: 'escalate-unresolved' as const, note: '必须修复' }]
  const submitDecision = vi.fn(async (input: TicketDecisionInputV2): Promise<TicketDecisionResponse> => ({
    ticket: { ...ticket, revision: 5, status: 'BLOCKED' } as TicketView,
    receipt: {
      decidedBy: 'owner', ...ticket, ...input, revisionBefore: 4, stageBefore: ticket.stage, resultStage: ticket.stage,
      resultRevision: 5, resultStatus: 'BLOCKED', decidedAt: '2026-12-31T00:00:00Z',
      riskDecisions: input.riskDecisions?.map(r => ({ ...r, riskId: 'R-1', reportId: 'rep-1', stage: 'testing' as const, statement: '未测高并发' })),
    },
  }))
  submitDecision.mockRejectedValueOnce(new Error('network'))
  const ctrl = new TicketDecisionController({ submitDecision })
  await expect(ctrl.submit({ ticket, decisionContext, decision: 'INCOMPLETE', note: '', riskDecisions }))
    .rejects.toMatchObject({ code: 'UNKNOWN_OUTCOME' })
  await expect(ctrl.submit({
    ticket, decisionContext, decision: 'INCOMPLETE', note: '',
    riskDecisions: [{ riskKey: 'rep-1:R-1', action: 'reject' }],
  })).rejects.toMatchObject({ code: 'PENDING_CONFLICT' })
  const res = await ctrl.retry(ticket)
  expect(submitDecision).toHaveBeenCalledTimes(2)
  expect(submitDecision.mock.calls[1][0].riskDecisions).toEqual(riskDecisions)
  expect(res.receipt.riskDecisions).toHaveLength(1)
})
