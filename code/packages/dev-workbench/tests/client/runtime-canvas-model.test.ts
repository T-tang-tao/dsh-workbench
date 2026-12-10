import { describe, it, expect } from 'vitest'
import { runtimeBucket, runtimeNodeTone } from '../../src/client/modules/agentCenter/runtime-canvas-model.js'

describe('runtime canvas projection', () => {
  it('does not animate a dispatch or a historical session', () => {
    expect(runtimeNodeTone({ status: 'RUNNING', attempts: [{ status: 'DISPATCHING' }] }, true)).toBe('pending')
    expect(runtimeNodeTone({ status: 'RUNNING', attempts: [{ status: 'RUNNING', sessionId: 's', endedAt: '2026-12-10' }] }, true)).toBe('pending')
  })
  it('animates only confirmed execution and never stale data', () => {
    const node = { status: 'RUNNING', attempts: [{ status: 'RUNNING', sessionId: 's' }] }
    expect(runtimeNodeTone(node, true)).toBe('running')
    expect(runtimeNodeTone(node, false)).toBe('unknown')
  })
  it('distinguishes a reviewer actively executing from a human approval wait', () => {
    expect(runtimeNodeTone({ status: 'REVIEW', attempts: [{ status: 'RUNNING', sessionId: 'review' }] }, true)).toBe('running')
    expect(runtimeNodeTone({ status: 'REVIEW', attempts: [] }, true)).toBe('attention')
  })
  it('puts each task in one operational group', () => {
    expect(runtimeBucket({ status: 'IN_PROGRESS' }, false)).toBe('unknown')
    expect(runtimeBucket({ status: 'ASSIGNED' }, false)).toBe('queued')
    expect(runtimeBucket({ status: 'IN_PROGRESS' }, true)).toBe('running')
    expect(runtimeBucket({ status: 'REVIEW', waitingOn: 'approval' }, false)).toBe('attention')
    expect(runtimeBucket({ status: 'FAILED' }, false)).toBe('attention')
    expect(runtimeBucket({ status: 'COMPLETED' }, false)).toBe('ended')
  })
})
