import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { expect, it } from 'vitest'

const syncSource = () => readFileSync(new URL('../../../../tools/sync-test-profile.mjs', import.meta.url), 'utf8')
it('sync never skips or reports installation based only on host.js, and installs an immutable checked archive', () => {
  const source = syncSource()
  expect(source).not.toContain('sha256(installed) === sha256(source)')
  expect(source.indexOf("runPnpm(['pack:plugin']")).toBeLessThan(source.indexOf('compareInstalledArchive(packagePath, installedRoot)'))
  expect(source).toContain('materializeImmutableArchive(')
  expect(source.indexOf('    backupProfile()')).toBeLessThan(source.indexOf("runPnpm(['pack:plugin']"))
  expect(source).toContain('installedIntegrity.mismatches.length')
  expect(source.indexOf('installedIntegrity.mismatches.length')).toBeLessThan(source.indexOf('const { logFile, url } = startTestInstance()'))
})

it('keeps same-name different-byte tarballs as separate immutable archives and rejects corrupted immutable storage', async () => {
  const { materializeImmutableArchive } = await import('../../../../tools/package-integrity.mjs')
  const home = mkdtempSync(join(tmpdir(), 'dsh-immutable-archive-'))
  try {
    const archive = join(home, 'dsh-dev-workbench.tgz'), store = join(home, 'artifacts')
    writeFileSync(archive, 'first content')
    const a = materializeImmutableArchive(archive, store)
    writeFileSync(archive, 'second content')
    const b = materializeImmutableArchive(archive, store)
    expect(a.packageHash).not.toEqual(b.packageHash)
    expect(a.packagePath).not.toEqual(b.packagePath)
    expect(readFileSync(a.packagePath, 'utf8')).toBe('first content')
    expect(readFileSync(b.packagePath, 'utf8')).toBe('second content')
    expect(materializeImmutableArchive(archive, store)).toEqual(b)
    writeFileSync(b.packagePath, 'corrupt immutable output')
    expect(() => materializeImmutableArchive(archive, store)).toThrow(/immutable|hash/i)
    expect(readFileSync(b.packagePath, 'utf8')).toBe('corrupt immutable output')
  } finally { rmSync(home, { recursive: true, force: true }) }
})

it('detects stale client and missing assets even when installed host.js matches exactly', async () => {
  const { compareInstalledArchive } = await import('../../../../tools/package-integrity.mjs')
  const home = mkdtempSync(join(tmpdir(), 'dsh-installed-integrity-'))
  try {
    const packed = join(home, 'package'), installed = join(home, 'installed'), archive = join(home, 'candidate.tgz')
    for (const root of [packed, installed]) { mkdirSync(join(root, 'lib'), { recursive: true }); writeFileSync(join(root, 'lib', 'host.js'), 'same host'); writeFileSync(join(root, 'package.json'), '{}'); mkdirSync(join(root, '功能模块')); writeFileSync(join(root, '功能模块', '设计资产.yaml'), 'same multilingual asset') }
    for (const root of [packed, installed]) { mkdirSync(join(root, 'runtime', 'core'), { recursive:true }); writeFileSync(join(root, 'runtime', 'core', 'example.py'), 'example = 1') }
    writeFileSync(join(packed, 'lib', 'client.js'), 'new client');writeFileSync(join(packed, 'lib', 'client.css'), 'new style')
    writeFileSync(join(installed, 'lib', 'client.js'), 'stale client')
    const tar = spawnSync('tar', ['-czf', archive, '-C', home, 'package'], { encoding: 'utf8' })
    expect(tar.status, tar.stderr).toBe(0)
    expect(compareInstalledArchive(archive, installed)).toEqual({ fileCount:6, mismatches:['lib/client.css','lib/client.js'] })
    writeFileSync(join(installed, 'lib', 'client.js'), 'new client');writeFileSync(join(installed, 'lib', 'client.css'), 'new style')
    expect(compareInstalledArchive(archive, installed)).toEqual({ fileCount:6, mismatches:[] })
    writeFileSync(join(installed, 'lib', 'obsolete-loader.js'), 'old script')
    expect(compareInstalledArchive(archive, installed)).toEqual({ fileCount:6, mismatches:['unexpected:lib/obsolete-loader.js'] })
    rmSync(join(installed, 'lib', 'obsolete-loader.js'))
    mkdirSync(join(installed, 'runtime', 'core', '__pycache__'), { recursive:true })
    writeFileSync(join(installed, 'runtime', 'core', '__pycache__', 'example.cpython-312.pyc'), 'generated cache')
    mkdirSync(join(installed, 'node_modules', 'dependency'), { recursive:true })
    writeFileSync(join(installed, 'node_modules', 'dependency', 'index.js'), 'package manager dependency')
    expect(compareInstalledArchive(archive, installed)).toEqual({ fileCount:6, mismatches:[] })
    writeFileSync(join(installed, 'runtime', 'core', '__pycache__', 'deleted.cpython-312.pyc'), 'obsolete cache')
    expect(compareInstalledArchive(archive, installed)).toEqual({ fileCount:6, mismatches:['unexpected:runtime/core/__pycache__/deleted.cpython-312.pyc'] })
    rmSync(join(installed, 'runtime', 'core', '__pycache__', 'deleted.cpython-312.pyc'))
    writeFileSync(join(installed, 'runtime', 'core', '__pycache__', 'obsolete.py'), 'unexpected code')
    expect(compareInstalledArchive(archive, installed)).toEqual({ fileCount:6, mismatches:['unexpected:runtime/core/__pycache__/obsolete.py'] })
    rmSync(join(installed, 'runtime', 'core', '__pycache__', 'obsolete.py'))
    writeFileSync(join(installed, 'package.json'), '{"tampered":true}')
    expect(compareInstalledArchive(archive, installed)).toEqual({ fileCount:6, mismatches:['package.json'] })
    expect(compareInstalledArchive(archive, join(home, 'missing')).mismatches).toHaveLength(6)
  } finally { rmSync(home, { recursive: true, force: true }) }
})


it('rejects archive traversal and symlink entries before extraction', async () => {
  const { compareInstalledArchive } = await import('../../../../tools/package-integrity.mjs')
  const home = mkdtempSync(join(tmpdir(), 'dsh-unsafe-archive-'))
  const archive = join(home, 'candidate.tgz')
  const header = (name: string, type: string, link = '') => {
    const h = Buffer.alloc(512)
    h.write(name, 0, 'utf8'); h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116)
    h.write('00000000000\0', 124); h.write('00000000000\0', 136); h.fill(32, 148, 156)
    h.write(type, 156); h.write(link, 157, 'utf8'); h.write('ustar\0', 257); h.write('00', 263)
    h.write(h.reduce((sum, value) => sum + value, 0).toString(8).padStart(6, '0')+'\0 ', 148)
    return gzipSync(Buffer.concat([h, Buffer.alloc(1024)]))
  }
  try {
    writeFileSync(archive, header('package/../escape', '0'))
    expect(() => compareInstalledArchive(archive, join(home,'installed'))).toThrow(/unsafe|tar failed|archive/i)
    expect(existsSync(join(home,'escape'))).toBe(false)
    writeFileSync(archive, header('package/link', '2', '../escape'))
    expect(() => compareInstalledArchive(archive, join(home,'installed'))).toThrow(/unsupported|tar failed|archive/i)
    expect(existsSync(join(home,'escape'))).toBe(false)
  } finally { rmSync(home, { recursive:true, force:true }) }
})
