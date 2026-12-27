import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'

it('checks real package contents across upgrade, reinstall, rollback and second upgrade before startup', async () => {
  const { defaultHostVersion, preparePackages, runInstallCycle } = await import('../../../../tools/install-cycle.mjs')
  const base = mkdtempSync(join(tmpdir(), 'wb-install-cycle-'))
  const installedRoot = join(base, 'package')
  const archives = join(base, 'archives')
  const tar = (...args: string[]) => {
    const result = spawnSync('tar', args, { encoding: 'utf8' })
    expect(result.status, result.stderr).toBe(0)
  }
  try {
    mkdirSync(installedRoot)
    const pack = (version: string, dsh = defaultHostVersion) => {
      const file = join(base, version + '.tgz')
      writeFileSync(join(installedRoot, 'package.json'), JSON.stringify({ name: 'dsh-dev-workbench', version, engines: { dsh } }))
      writeFileSync(join(installedRoot, 'client.js'), version)
      tar('-czf', file, '-C', base, 'package')
      return file
    }
    const old = pack('1.0.0'), next = pack('1.0.1'), incompatible = pack('0.0.1', '0.0.1')
    expect(() => preparePackages(next, next, archives, defaultHostVersion)).toThrow('内容相同')
    expect(() => preparePackages(next, incompatible, archives, defaultHostVersion)).toThrow('宿主不匹配')
    const plan = preparePackages(next, old, archives, defaultHostVersion)
    const events: string[] = []
    const profile = {
      installedRoot,
      begin: (step: string) => events.push(step),
      async install(file: string) { tar('-xf', file, '-C', base) },
      async remove() { rmSync(installedRoot, { recursive: true }); events.push('remove') },
      async bootAndStop(installed: boolean) { events.push(installed ? 'web' : 'empty') },
      async checkData() { events.push('data') },
    }
    const results = await runInstallCycle(plan, profile)
    expect(results.map(row => row.version)).toEqual(['1.0.0','1.0.1','1.0.1','1.0.0','1.0.1'])
    expect(results[0].sha256).toBe(results[3].sha256)
    expect(results[1].sha256).toBe(results[4].sha256)
    expect(events).toEqual(['baseline','web','data','upgrade','remove','web','data',
      'reinstall','remove','web','data','rollback','remove','web','data','upgrade-again','remove','web','data',
      'uninstall','remove','empty','data'])
    const single = preparePackages(next, undefined, archives, defaultHostVersion)
    expect(single.map(([step]) => step)).toEqual(['install','reinstall'])
    events.length = 0
    await expect(runInstallCycle(single, { ...profile, install: () => profile.install(old) })).rejects.toThrow('安装内容与归档不一致')
    expect(events).toEqual(['install'])
  } finally { rmSync(base, { recursive: true, force: true }) }
})
