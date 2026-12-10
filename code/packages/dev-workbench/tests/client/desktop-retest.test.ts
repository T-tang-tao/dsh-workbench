import { describe, expect, it } from 'vitest'
import { canContinueProjectSource, canConfirmInitDefaults, collectDiagnostics, archivedCaseOutcomes } from '../../src/client/desktop-retest.js'
import { WorkbenchStore } from '../../src/client/store.js'
import type { WorkbenchRemote } from '../../src/client/api.js'

describe('desktop acceptance regression', () => {
  it('requires successful scanning before attaching an existing project', () => {
    expect(canContinueProjectSource('existing', 'project', false, '', undefined)).toBe(false)
    expect(canContinueProjectSource('existing', 'project', false, 'outside root', undefined)).toBe(false)
    expect(canContinueProjectSource('existing', 'project', true, '', { exists: true, isDirectory: true })).toBe(false)
    expect(canContinueProjectSource('existing', 'project', false, '', { exists: true, isDirectory: true })).toBe(true)
    expect(canContinueProjectSource('unified', '', false, '', undefined)).toBe(true)
  })
  it('requires explicit agreement to pending defaults for the current plan only', () => {
    expect(canConfirmInitDefaults({ planDigest: 'a', pendingDecisions: [{}] }, '')).toBe(false)
    expect(canConfirmInitDefaults({ planDigest: 'a', pendingDecisions: [{}] }, 'a')).toBe(true)
    expect(canConfirmInitDefaults({ planDigest: 'b', pendingDecisions: [{}] }, 'a')).toBe(false)
    expect(canConfirmInitDefaults({ planDigest: 'a' }, '')).toBe(true)
  })
  it('summarizes the cause and deduplicates tracebacks from two streams', () => {
    const trace = 'Traceback (most recent call last):\n  File "fixture"\nValueError: CASE_A unknown requirement REQ-X'
    expect(collectDiagnostics([trace, trace, trace + '\n' + trace])).toEqual([
      { summary: 'ValueError: CASE_A unknown requirement REQ-X', detail: trace },
    ])
  })
  it('reads exact archived instance outcomes, not current selection or out-of-scope rows', () => {
    const row = (nodeid: string, status: string) => ({ nodeid, status, executed: true, finalized: true, identity_source: 'canonical', instance_digest: 'hash' })
    const report = JSON.stringify({run_id: 'run1', cases: [row('same.py::case[A]', 'success'), row('same.py::case[B]', 'fail'), {...row('same.py::case[C]', 'fail'), out_of_scope: true}, {...row('same.py::case[D]', 'fail'), finalized: false}]})
    expect([...archivedCaseOutcomes(report, 'run1')]).toEqual([
      ['same.py::case[A]', { status: 'success', digest: 'hash' }],
      ['same.py::case[B]', { status: 'fail', digest: 'hash' }],
    ])
    expect(archivedCaseOutcomes(report, 'another-run').size).toBe(0)
  })
  it('shares focused scenario within one store and keeps projects separate', () => {
    const store = new WorkbenchStore({} as WorkbenchRemote)
    store.setScenarioFocus('/qa', 'A', 'development')
    expect(store.scenarioFocus('/qa', 'A')).toBe('development')
    expect(store.scenarioFocus('/qa', 'B')).toBe('')
    store.setScenarioFocus('/qa', 'A', '')
    expect(store.scenarioFocus('/qa', 'A')).toBe('')
  })
})
