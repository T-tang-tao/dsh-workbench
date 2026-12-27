import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { archivePayloadHash, compareInstalledArchive, materializeImmutableArchive } from './package-integrity.mjs'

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
    return { ...immutable, version: pkg.version, payloadHash: archivePayloadHash(immutable.packagePath) }
  }
  const candidate = prepare(candidatePath)
  const previous = previousPath && prepare(previousPath)
  if (previous && previous.payloadHash === candidate.payloadHash) throw new Error('上一个包与候选包内容相同')
  return previous
    ? [['baseline', previous], ['upgrade', candidate], ['reinstall', candidate], ['rollback', previous], ['upgrade-again', candidate]]
    : [['install', candidate], ['reinstall', candidate]]
}

function verifyHash(pkg) {
  const hash = createHash('sha256').update(readFileSync(pkg.packagePath)).digest('hex')
  if (hash !== pkg.packageHash) throw new Error('归档内容已变化 ' + pkg.packagePath)
}

/** A ready file from an earlier boot is not a receipt. The authenticated live Host
 * must report its own successful managed runtime check after this boot began. */
export function assertRuntimeReceipt(status, { version, bootStartedAt }) {
  const checkedAt = Date.parse(status?.lastCheckedAt ?? '')
  if (status?.state !== 'ready' || status.phase !== 'idle' || status.version !== version
    || status.managed !== true || status.warning || !status.executable || !existsSync(status.executable)
    || !Number.isFinite(checkedAt) || checkedAt < bootStartedAt || checkedAt > Date.now()) {
    throw new Error('当前宿主 Runtime 未提供同版本、本轮启动后的有效就绪回执')
  }
  return status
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
    const boot = { version: pkg.version, bootStartedAt: Date.now() }
    const runtime = await profile.bootAndStop(true, boot)
    if (!profile.skipRuntime) assertRuntimeReceipt(runtime, boot)
    // Do not let a corrupted payload disappear unobserved during the next remove/add.
    const postBoot = compareInstalledArchive(pkg.packagePath, profile.installedRoot)
    if (postBoot.mismatches.length) throw new Error('启动后安装内容与归档不一致 ' + postBoot.mismatches.slice(0, 8).join(', '))
    verifyHash(pkg)
    await profile.checkData()
    results.push({ step, version: pkg.version, sha256: pkg.packageHash, payloadSha256: pkg.payloadHash, fileCount,
      runtime: profile.skipRuntime ? 'skipped' : { state: runtime.state, version: runtime.version, lastCheckedAt: runtime.lastCheckedAt } })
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
