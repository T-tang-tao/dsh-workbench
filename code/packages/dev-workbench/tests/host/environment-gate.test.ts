import { describe, expect, it } from 'vitest'
import { blockedMessage, completeOverride, overrideValid } from '../../src/host/environment-gate.ts'
import type { EnvironmentHealth, EnvironmentOverride } from '../../src/shared/environments.ts'

function health(envRevision = 'rev-1', passed = false): EnvironmentHealth {
  return {
    projectId: 'demo', env: 'test', envRevision, checkedAt: '2026-11-26T10:00:00+08:00',
    durationMs: 10, stale: false, passed, configErrors: [],
    checks: [
      { id: 'api', name: '用户服务', type: 'http', required: true, status: 'fail', category: 'unreachable', detail: 'refused', durationMs: 1 },
      { id: 'opt', name: '可选服务', type: 'http', required: false, status: 'fail', category: 'timeout', detail: 'timeout', durationMs: 1 },
    ],
  }
}

const base: EnvironmentOverride = { reason: '人工排查后放行', envRevision: 'rev-1', at: '2026-11-26T10:01:00+08:00' }

describe('environment gate', () => {
  it('rejects short reason and mismatched revision', () => {
    expect(overrideValid({ ...base, reason: '短' }, health())).toBe(false)
    expect(overrideValid({ ...base, envRevision: 'rev-2' }, health())).toBe(false)
    expect(overrideValid(undefined, health())).toBe(false)
  })

  it('rejects stale health even with a valid override', () => {
    expect(overrideValid(base, { ...health(), stale: true })).toBe(false)
  })

  it('accepts matching revision and long enough reason', () => {
    expect(overrideValid(base, health())).toBe(true)
  })

  it('lists only required failures and config errors in the block message', () => {
    const message = blockedMessage({ ...health(), configErrors: ['variables.list 不允许数组'] })
    expect(message).toContain('用户服务')
    expect(message).not.toContain('可选服务')
    expect(message).toContain('variables.list')
    expect(message).toContain('阻断')
  })

  it('snapshots required failures and fills actor when completing an override', () => {
    const completed = completeOverride(base, health(), 'session-1', '2026-11-26T10:02:00+08:00')
    expect(completed.reason).toBe('人工排查后放行')
    expect(completed.envRevision).toBe('rev-1')
    expect(completed.actor).toBe('session-1')
    expect(completed.failed).toEqual([{ id: 'api', status: 'fail', category: 'unreachable' }])
  })
})
