import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { ConnectionSettings, type WorkbenchConfig } from '../../src/client/modules/ConnectionSettings.tsx'
import { RuntimeSetup, runtimeCopy } from '../../src/client/modules/RuntimeSetup.tsx'
import type { RuntimeStatus } from '../../src/shared/runtime.ts'

const runtime: RuntimeStatus = {
  state: 'installing', phase: 'dependencies', progress: 80, version: '0.1.6', pythonVersion: '3.12.7',
  platform: 'win32', arch: 'x64', retryable: false, diagnostics: ['line one'], managed: true,
}

const failed: RuntimeStatus = {
  ...runtime, state: 'failed', phase: 'download', progress: undefined, retryable: true,
  error: 'download failed', errorCode: 'RUNTIME_DOWNLOAD_FAILED', logPath: 'C:/logs/install.log',
}

function form(value: WorkbenchConfig): ConfigForm<WorkbenchConfig> {
  const snapshot = { status: 'ready' as const, writable: true, value, revision: 1 }
  return { getSnapshot: () => snapshot, subscribe: () => () => {}, mutate: vi.fn(async () => true) } as unknown as ConfigForm<WorkbenchConfig>
}

const originalDocument = globalThis.document
afterEach(() => { globalThis.document = originalDocument })

describe('RuntimeSetup', () => {
  it('shows progress while installing', () => {
    const html = renderToStaticMarkup(React.createElement(RuntimeSetup, { status: runtime }))
    expect(html).toContain('data-runtime-state="installing"')
    expect(html).toContain('role="progressbar"')
    expect(html).toContain('80')
  })

  it('shows failure reason, diagnostics, log path and retry', () => {
    const html = renderToStaticMarkup(React.createElement(RuntimeSetup, { status: failed, onRetry: () => {} }))
    expect(html).toContain('RUNTIME_DOWNLOAD_FAILED')
    expect(html).toContain('download failed')
    expect(html).toContain('C:/logs/install.log')
    expect(html).toContain('重试准备')
  })

  it('switches new runtime copy to English when the page language is en', () => {
    ;(globalThis as { document?: { documentElement: { lang: string } } }).document = { documentElement: { lang: 'en-US' } }
    expect(runtimeCopy().retry).toBe('Retry setup')
    const html = renderToStaticMarkup(React.createElement(RuntimeSetup, { status: failed }))
    expect(html).toContain('Retry setup')
  })

  it('keeps the Python interpreter out of normal connection settings', () => {
    const html = renderToStaticMarkup(React.createElement(ConnectionSettings, { form: form({ workspaceRoot: 'D:/work/project', pythonExecutable: '' }), runtime }))
    expect(html).toContain('高级：使用自定义 Python 解释器')
    expect(html).toContain('Python Runtime')
    expect(html).not.toContain('>Python 解释器<')
  })
})
