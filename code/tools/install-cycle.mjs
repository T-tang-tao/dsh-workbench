import { readFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { compareInstalledArchive, materializeImmutableArchive } from './package-integrity.mjs'

export const defaultHostVersion = JSON.parse(readFileSync(
  new URL('../packages/dev-workbench/package.json', import.meta.url), 'utf8',
)).engines.dsh

export function preparePackages(candidatePath, previousPath, directory, hostVersion) {
  function prepare(path) {
    const immutable = materializeImmutableArchive(path, directory)
    const manifest = spawnSync('tar', ['-xOf', immutable.packagePath, 'package/package.json'],
      { windowsHide: true, encoding: 'utf8' })
    if (manifest.status !== 0) throw new Error('无法读取插件清单 ' + path)
    const pkg = JSON.parse(manifest.stdout)
    if (pkg.name !== 'dsh-dev-workbench' || !pkg.version || pkg.engines?.dsh !== hostVersion) {
      throw new Error('插件名称、版本或宿主不匹配 ' + path + ' / DSH ' + hostVersion)
    }
    return { ...immutable, version: pkg.version }
  }
  const candidate = prepare(candidatePath)
  const previous = previousPath && prepare(previousPath)
  if (previous && previous.packageHash === candidate.packageHash) throw new Error('上一个包与候选包内容相同')
  return previous
    ? [['baseline', previous], ['upgrade', candidate], ['reinstall', candidate], ['rollback', previous], ['upgrade-again', candidate]]
    : [['install', candidate], ['reinstall', candidate]]
}

function verifyHash(pkg) {
  const hash = createHash('sha256').update(readFileSync(pkg.packagePath)).digest('hex')
  if (hash !== pkg.packageHash) throw new Error('归档内容已变化 ' + pkg.packagePath)
}

export async function runInstallCycle(plan, profile) {
  const results = []
  for (const [step, pkg] of plan) {
    profile.begin(step)
    verifyHash(pkg)
    // DSH plugin add forwards to pnpm add; test an actual in-place version switch.
    if (step === 'reinstall') {
      await profile.remove()
      await profile.checkData()
    }
    await profile.install(pkg.packagePath)
    verifyHash(pkg)
    const { fileCount, mismatches } = compareInstalledArchive(pkg.packagePath, profile.installedRoot)
    if (mismatches.length) throw new Error('安装内容与归档不一致 ' + mismatches.slice(0, 8).join(', '))
    await profile.checkData()
    await profile.bootAndStop(true)
    await profile.checkData()
    results.push({ step, version: pkg.version, sha256: pkg.packageHash, fileCount })
  }
  profile.begin('uninstall')
  await profile.remove()
  await profile.checkData()
  await profile.bootAndStop(false)
  await profile.checkData()
  return results
}

// Fixtures belong only to the newly created, isolated smoke workspace.
// Compare original bytes rather than accepting files recreated during startup.
export async function seedProtectedAssets(root, assets) {
  const expected = Object.entries(assets).map(([name, content]) => [name, Buffer.from(content)])
  for (const [name, bytes] of expected) {
    if (name.split('/').some(part => !part || part === '.' || part === '..') || /[\\:]/.test(name)) {
      throw new Error('Unsafe smoke asset: ' + name)
    }
    const path = join(root, name)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, bytes, { flag: 'wx' })
  }
  return async () => {
    for (const [name, bytes] of expected) {
      const actual = await readFile(join(root, name)).catch(() => null)
      if (!actual?.equals(bytes)) throw new Error('Protected smoke asset changed or missing: ' + name)
    }
  }
}
