import { afterEach, describe, expect, it, vi } from 'vitest'
import { WorkbenchStore } from '../../src/client/store.ts'
import type { WorkbenchRemote } from '../../src/client/api.ts'
import type { RuntimeStatus } from '../../src/shared/runtime.ts'

const installing: RuntimeStatus = {
  state: 'installing', phase: 'download', progress: 10, version: '0.1.6', platform: 'win32', arch: 'x64',
  retryable: false, diagnostics: [], managed: true,
}

const failed: RuntimeStatus = {
  ...installing, state: 'failed', phase: 'download', progress: undefined, retryable: true,
  error: 'download failed', errorCode: 'RUNTIME_DOWNLOAD_FAILED',
}

const ok = <T>(value: T) => ({ ok: true as const, value })
const err = (message: string) => ({ ok: false as const, error: { code: 'dev-workbench/runtime-failed', message, details: {} } })

function storeWith(runtimeStatus: () => Promise<unknown>, retryRuntime: () => Promise<unknown>): WorkbenchStore {
  return new WorkbenchStore({
    runtimeStatus,
    retryRuntime,
    workspace: async () => ok({ configured: true, workspaceRoot: 'D:/work', projects: [], message: '' }),
  } as unknown as WorkbenchRemote)
}

afterEach(() => { vi.useRealTimers(); vi.clearAllTimers() })

describe('WorkbenchStore runtime state', () => {
  it('loads installing status and polls without blocking workspace loading', async () => {
    vi.useFakeTimers()
    const runtimeStatus = vi.fn(async () => ok(installing))
    const store = storeWith(runtimeStatus, async () => ok(installing))
    await store.loadRuntimeStatus()
    expect(store.state.runtime).toMatchObject({ state: 'installing', progress: 10 })
    await vi.advanceTimersByTimeAsync(1600)
    expect(runtimeStatus).toHaveBeenCalledTimes(2)
  })

  it('keeps a failed runtime visible and retries only on demand', async () => {
    const runtimeStatus = vi.fn(async () => ok(failed))
    const retryRuntime = vi.fn(async () => ok({ ...failed, state: 'installing' as const, error: undefined, errorCode: undefined }))
    const store = storeWith(runtimeStatus, retryRuntime)
    await store.loadRuntimeStatus()
    expect(store.state.runtime?.state).toBe('failed')
    expect(retryRuntime).not.toHaveBeenCalled()
    await store.retryRuntime()
    expect(retryRuntime).toHaveBeenCalledOnce()
    expect(store.state.runtime?.state).toBe('installing')
  })

  it('surfaces retry failures with a stable code', async () => {
    const store = storeWith(async () => ok(failed), async () => err('network down'))
    await store.loadRuntimeStatus()
    await store.retryRuntime()
    expect(store.state.runtime).toMatchObject({ state: 'failed', errorCode: 'RUNTIME_RETRY_FAILED' })
    expect(store.state.runtime?.error).toContain('network down')
  })
})
