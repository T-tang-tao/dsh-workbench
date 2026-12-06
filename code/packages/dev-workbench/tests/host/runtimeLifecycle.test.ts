import { expect, it, vi } from 'vitest'
import { TestWorkbench } from '../../src/host/index.ts'
import { RuntimeNotReadyError } from '../../src/host/runtime/errors.ts'
import type { RuntimeStatus } from '../../src/shared/runtime.ts'

const failedStatus: RuntimeStatus = {
  state: 'failed', phase: 'download', version: '1.0.0', platform: 'linux', arch: 'x64',
  error: 'download failed', errorCode: 'RUNTIME_DOWNLOAD_FAILED', retryable: true, diagnostics: [], managed: true,
}

function handle() {
  return {
    done: Promise.resolve({ exitCode: 0, signal: null }),
    terminate: () => {},
    waitForExit: async () => true,
    collected: {
      stdout: { readFrom: () => ({ text: '{}', lossy: false }) },
      stderr: { readFrom: () => ({ text: '' }) },
    },
  }
}

function target(options: {
  override?: string
  ensureReady: () => Promise<RuntimeStatus>
  spawn: (spec: { signal: AbortSignal }) => unknown
}) {
  return Object.assign(Object.create(TestWorkbench.prototype), {
    closing: false,
    queries: new Set<AbortController>(),
    queryCompletions: new Set<Promise<unknown>>(),
    config: {
      workspaceRoot: { get: () => 'C:/workspace' },
      pythonExecutable: { get: () => options.override ?? '' },
    },
    pythonRuntime: {
      ensureReady: options.ensureReady,
      retry: options.ensureReady,
      status: () => failedStatus,
      close: vi.fn(),
    },
    ctx: {
      subprocess: {
        resolveExecutable: async (command: string) => `resolved:${command}`,
        spawn: options.spawn,
      },
    },
  })
}

type Query = (this: unknown, action: string, args: string[], signal: AbortSignal) => Promise<unknown>

it('holds Python work while the managed runtime is preparing', async () => {
  let release!: (status: RuntimeStatus) => void
  const ready = new Promise<RuntimeStatus>(resolve => { release = resolve })
  const spawn = vi.fn(() => handle())
  const value = target({ ensureReady: () => ready, spawn })
  const query = (TestWorkbench.prototype as unknown as { query: Query }).query
  const running = query.call(value, 'workspace', [], new AbortController().signal)
  await new Promise(resolve => setImmediate(resolve))
  expect(spawn).not.toHaveBeenCalled()
  release({ ...failedStatus, state: 'ready', phase: 'idle', error: undefined, executable: '/runtime/python' })
  await running
  expect(spawn).toHaveBeenCalledOnce()
  expect((spawn.mock.calls[0][0] as { argv: string[] }).argv[0]).toBe('/runtime/python')
})

it('returns a structured RUNTIME_INSTALL_FAILED before spawning Python', async () => {
  const spawn = vi.fn(() => handle())
  const value = target({
    ensureReady: async () => { throw new RuntimeNotReadyError(failedStatus) },
    spawn,
  })
  const query = (TestWorkbench.prototype as unknown as { query: Query }).query
  const error = await query.call(value, 'workspace', [], new AbortController().signal).catch(item => item)
  expect(error).toMatchObject({ code: 'dev-workbench/runtime-failed', details: { code: 'RUNTIME_INSTALL_FAILED' } })
  expect(spawn).not.toHaveBeenCalled()
})

it('keeps an explicit advanced interpreter independent from the managed runtime', async () => {
  const ensureReady = vi.fn(async () => failedStatus)
  const spawn = vi.fn(() => handle())
  const value = target({ override: 'C:/Python312/python.exe', ensureReady, spawn })
  const query = (TestWorkbench.prototype as unknown as { query: Query }).query
  await query.call(value, 'workspace', [], new AbortController().signal)
  expect(ensureReady).not.toHaveBeenCalled()
  expect((spawn.mock.calls[0][0] as { argv: string[] }).argv[0]).toBe('resolved:C:/Python312/python.exe')
})
