import { describe, expect, it } from 'vitest'
import { clampReason } from '../../src/superagent/host/approvals.ts'
import { mandateSchema } from '../../src/superagent/host/schema.ts'

describe('mandate basis reason fits the domain schema', () => {
  it('leaves short text untouched', () => {
    expect(clampReason('审批通过 ls')).toBe('审批通过 ls')
  })

  it('truncates an oversized approval reason to 500 characters', () => {
    const operation = `command:${'x'.repeat(2749)}`
    const reason = clampReason(`审批通过 ${operation}`)
    expect(reason.length).toBe(500)
    expect(reason.endsWith('…')).toBe(true)
  })

  it('produces a mandate record the schema accepts', () => {
    const operation = `command:${'x'.repeat(3000)}`
    const at = new Date().toISOString()
    const record = {
      mandateId: 'mandate-t1-abc',
      ticketId: 'SA-1',
      projectId: 'demo-shop',
      scope: 'once' as const,
      operation,
      policyVersion: 1,
      issuedAt: at,
      basis: { kind: 'approval' as const, approvalId: 'approval-1', reason: clampReason(`审批通过 ${operation}`), at },
    }
    expect(() => mandateSchema.parse(record)).not.toThrow()
  })
})
