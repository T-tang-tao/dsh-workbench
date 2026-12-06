import { describe, expect, it } from 'vitest'
import { resolveRuntimeAsset, RUNTIME_PYTHON_VERSION, RUNTIME_RELEASE_TAG } from '../../src/host/runtime/manifest.ts'

const manifest = { pythonVersion: RUNTIME_PYTHON_VERSION, releaseTag: RUNTIME_RELEASE_TAG }

describe('runtime manifest', () => {
  it.each([
    ['win32', 'x64', 'x86_64-pc-windows-msvc', 'python.exe', 'Scripts/python.exe'],
    ['win32', 'arm64', 'x86_64-pc-windows-msvc', 'python.exe', 'Scripts/python.exe'],
    ['darwin', 'arm64', 'aarch64-apple-darwin', 'bin/python3', 'bin/python'],
    ['darwin', 'x64', 'x86_64-apple-darwin', 'bin/python3', 'bin/python'],
    ['linux', 'arm64', 'aarch64-unknown-linux-gnu', 'bin/python3', 'bin/python'],
    ['linux', 'x64', 'x86_64-unknown-linux-gnu', 'bin/python3', 'bin/python'],
  ] as const)('maps %s/%s to the pinned standalone asset', (platform, arch, triple, base, venv) => {
    const asset = resolveRuntimeAsset(platform, arch, manifest)
    expect(asset.name).toContain(triple)
    expect(asset.name).toContain('install_only_stripped.tar.gz')
    expect(asset.url).toContain('%2B')
    expect(asset.baseInterpreter).toBe(base)
    expect(asset.venvInterpreter).toBe(venv)
  })

  it('rejects unsupported architectures explicitly', () => {
    expect(() => resolveRuntimeAsset('linux', 'ia32', manifest)).toThrow(/不支持/)
  })
})
