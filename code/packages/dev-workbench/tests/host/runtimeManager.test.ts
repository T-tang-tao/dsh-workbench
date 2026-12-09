import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { RuntimeManager } from '../../src/host/runtime/manager.ts'
import type { ProvisionInput, ProvisionResult, RuntimeProvisioner, VerifyResult } from '../../src/host/runtime/provisioner.ts'

class FakeProvisioner implements RuntimeProvisioner {
  prepares = 0
  verifies = 0
  failPrepare = false
  healthy = true
  delayMs = 0

  async prepare(input: ProvisionInput): Promise<ProvisionResult> {
    this.prepares++
    if (this.failPrepare) throw new Error('download failed')
    if (this.delayMs) await new Promise(resolve => setTimeout(resolve, this.delayMs))
    const executable = join(input.venvDir, input.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
    await mkdir(join(executable, '..'), { recursive: true })
    await writeFile(executable, '#!/bin/sh\nexit 0\n', 'utf8')
    input.onPhase('download', 100)
    return { executable, pythonVersion: '3.12.7', dependencyDigest: 'digest' }
  }

  async verify(input: { executable: string }): Promise<VerifyResult> {
    this.verifies++
    if (!this.healthy) return { ok: false, error: 'health failed' }
    if (!existsSync(input.executable)) return { ok: false, error: 'missing' }
    return { ok: true, pythonVersion: '3.12.7', dependencyDigest: 'digest' }
  }
}

const roots: string[] = []
afterEach(async () => {
  while (roots.length) await rm(roots.pop()!, { recursive: true, force: true })
})

async function fixture(version = '1.0.0'): Promise<{ root: string; runtimeRoot: string; provisioner: FakeProvisioner; manager: RuntimeManager }> {
  const root = await mkdtemp(join(tmpdir(), 'twb-runtime-'))
  roots.push(root)
  const runtimeRoot = join(root, 'runtime')
  await mkdir(runtimeRoot, { recursive: true })
  const provisioner = new FakeProvisioner()
  const manager = new RuntimeManager({ root, runtimeRoot, version, provisioner })
  return { root, runtimeRoot, provisioner, manager }
}

describe('RuntimeManager', () => {
  it('prepares the managed runtime and persists ready state', async () => {
    const f = await fixture()
    const status = await f.manager.ensureReady()
    expect(status.state).toBe('ready')
    expect(status.executable).toBeTruthy()
    expect(status.managed).toBe(true)
    expect(f.provisioner.prepares).toBe(1)
    expect(f.manager.executable()).toBe(status.executable)
    expect(existsSync(join(f.root, 'state.json'))).toBe(true)
  })

  it('creates the runtime root before taking the install lock', async () => {
    const base = await mkdtemp(join(tmpdir(), 'twb-runtime-nested-'))
    roots.push(base)
    const root = join(base, 'deep', 'runtime')
    const runtimeRoot = join(base, 'runtime')
    await mkdir(runtimeRoot, { recursive: true })
    const provisioner = new FakeProvisioner()
    const manager = new RuntimeManager({ root, runtimeRoot, version: '1.0.0', provisioner })
    const status = await manager.ensureReady()
    expect(status.state).toBe('ready')
    expect(existsSync(root)).toBe(true)
  })

  it('shares one installation across concurrent callers', async () => {
    const f = await fixture()
    f.provisioner.delayMs = 50
    const [left, right] = await Promise.all([f.manager.ensureReady(), f.manager.ensureReady()])
    expect(left.executable).toBe(right.executable)
    expect(f.provisioner.prepares).toBe(1)
  })

  it('reuses a verified runtime after a restart without reinstalling', async () => {
    const f = await fixture()
    await f.manager.ensureReady()
    const second = new RuntimeManager({ root: f.root, runtimeRoot: f.runtimeRoot, version: '1.0.0', provisioner: f.provisioner })
    const status = await second.ensureReady()
    expect(status.state).toBe('ready')
    expect(f.provisioner.prepares).toBe(1)
    expect(f.provisioner.verifies).toBeGreaterThanOrEqual(2)
  })

  it('reports failure as retryable and succeeds on explicit retry', async () => {
    const f = await fixture()
    f.provisioner.failPrepare = true
    await expect(f.manager.ensureReady()).rejects.toThrow(/download failed/)
    expect(f.manager.status()).toMatchObject({ state: 'failed', retryable: true })
    f.provisioner.failPrepare = false
    const status = await f.manager.retry()
    expect(status.state).toBe('ready')
    expect(f.provisioner.prepares).toBe(2)
  })

  it('keeps the previous runtime when an upgrade fails', async () => {
    const first = await fixture('1.0.0')
    const ready = await first.manager.ensureReady()
    first.provisioner.failPrepare = true
    const upgrade = new RuntimeManager({ root: first.root, runtimeRoot: first.runtimeRoot, version: '2.0.0', provisioner: first.provisioner })
    const status = await upgrade.ensureReady()
    expect(status.state).toBe('ready')
    expect(status.executable).toBe(ready.executable)
    expect(status.warning).toMatch(/升级失败/)
    expect(status.retryable).toBe(true)
  })

  it('reinstalls when persisted state exists but the interpreter is missing', async () => {
    const f = await fixture()
    const ready = await f.manager.ensureReady()
    await rm(ready.executable!, { force: true })
    const second = new RuntimeManager({ root: f.root, runtimeRoot: f.runtimeRoot, version: '1.0.0', provisioner: f.provisioner })
    const status = await second.ensureReady()
    expect(status.state).toBe('ready')
    expect(f.provisioner.prepares).toBe(2)
  })
})
