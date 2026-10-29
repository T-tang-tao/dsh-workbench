import { describe, expect, it } from 'vitest'
import { appendLogs, emptyLogs, executionActivity, initialFilters, ResponseScope, runRequest, terminal } from '../../src/client/model.js'
import type { CollectedItem } from '../../src/shared/api.js'

const item = (nodeid: string): CollectedItem => ({ nodeid, caseId: 'sample_auth_login_right_01', title: '', file: '', module: 'auth', suite: 'api', priority: 'P0', skipped: false, skipReason: '', digest: '' })
const filters = { ...initialFilters, projectId: 'sample', env: 'test', keyword: 'login' }
describe('exact execution selection', () => {
  it('keeps one parameterized node without broadening to the common case ID', () => {
    const items = [item('test_login.py::test_login[admin]'), item('test_login.py::test_login[normal]')]
    const request = runRequest(filters, 'selected', [items[1].nodeid], items)
    expect(request.nodeids).toEqual(['test_login.py::test_login[normal]'])
    expect(request.caseIds).toEqual([])
    expect(request.keyword).toBe('login')
  })
  it('rejects empty and stale selections after collection scope changes', () => {
    expect(() => runRequest(filters, 'selected', [], [])).toThrow('选择有效用例')
    expect(() => runRequest(filters, 'selected', ['old.py::test_old'], [item('new.py::test_new')])).toThrow('选择有效用例')
  })
  it('does not send a previous checkbox selection in all or rerun mode', () => {
    expect(runRequest(filters, 'all', ['old'], []).nodeids).toEqual([])
    expect(runRequest(filters, 'rerun-failed', ['old'], [], 'run-1')).toMatchObject({ nodeids: [], caseIds: [], rerunFailed: 'run-1' })
    expect(() => runRequest(filters, 'rerun-failed', [], [])).toThrow('历史运行')
  })
})
describe('asynchronous view boundaries', () => {
  it('keeps a cleanup failure stoppable until the host releases the execution slot', () => {
    expect(terminal('cleanup-failed')).toBe(false)
    expect(terminal('cancelled')).toBe(true)
    expect(terminal('interrupted')).toBe(true)
  })
  it('blocks a new run while the selected task still needs cleanup', () => {
    expect(executionActivity({ status: 'cleanup-failed' })).toEqual({ localActive: true, hostActive: true })
    expect(executionActivity({ status: 'cancelled' })).toEqual({ localActive: false, hostActive: false })
  })
  it('keeps the host slot reserved when another project needs cleanup', () => {
    expect(executionActivity({ status: 'completed' }, { status: 'cleanup-failed' })).toEqual({ localActive: false, hostActive: true })
    expect(executionActivity(undefined, { status: 'cancelled' })).toEqual({ localActive: false, hostActive: false })
  })
  it('invalidates responses captured before a project or filter switch', () => {
    const scope = new ResponseScope(); const old = scope.capture(); scope.invalidate()
    expect(scope.current(old)).toBe(false)
    expect(scope.current(scope.capture())).toBe(true)
  })
  it('rejects another task and duplicate/out-of-order log responses', () => {
    const first = appendLogs(emptyLogs('task-a'), 'task-a', 0, { text: 'first\n', nextCursor: 6, done: false })
    expect(appendLogs(first, 'task-a', 0, { text: 'first\n', nextCursor: 6, done: false })).toBe(first)
    expect(appendLogs(first, 'task-b', 6, { text: 'wrong', nextCursor: 11, done: true })).toBe(first)
    expect(appendLogs(first, 'task-a', 6, { text: 'second\n', nextCursor: 13, done: true })).toEqual({ taskId: 'task-a', text: 'first\nsecond\n', cursor: 13, done: true })
  })
})
