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
      async install(file: string) { events.push('add'); tar('-xf', file, '-C', base) },
      async remove() { rmSync(installedRoot, { recursive: true }); events.push('remove') },
      async bootAndStop(installed: boolean) { events.push(installed ? 'web' : 'empty') },
      async checkData() { events.push('data') },
    }
    const results = await runInstallCycle(plan, profile)
    expect(results.map(row => row.version)).toEqual(['1.0.0','1.0.1','1.0.1','1.0.0','1.0.1'])
    expect(results[0].sha256).toBe(results[3].sha256)
    expect(results[1].sha256).toBe(results[4].sha256)
    expect(events).toEqual(['baseline','add','data','web','data','upgrade','add','data','web','data',
      'reinstall','remove','data','add','data','web','data','rollback','add','data','web','data','upgrade-again','add','data','web','data',
      'uninstall','remove','data','empty','data'])
    const single = preparePackages(next, undefined, archives, defaultHostVersion)
    expect(single.map(([step]) => step)).toEqual(['install','reinstall'])
    events.length = 0
    await expect(runInstallCycle(single, { ...profile, install: () => profile.install(old) })).rejects.toThrow('安装内容与归档不一致')
    expect(events).toEqual(['install','add'])
    events.length = 0
    await expect(runInstallCycle(single, { ...profile,
      async checkData() { throw new Error('protected user asset lost') },
    })).rejects.toThrow('protected user asset lost')
    expect(events).toEqual(['install','add'])
  } finally { rmSync(base, { recursive: true, force: true }) }
})

it('detects loss or changed bytes of pre-existing representative project assets', async () => {
  const { seedProtectedAssets } = await import('../../../../tools/install-cycle.mjs')
  const root = mkdtempSync(join(tmpdir(), 'wb-install-assets-'))
  try {
    const assets = { 'DEV_WORKSPACE.yaml': 'schema_version: 2\nprojects: {}\n', 'sample/docs/requirements.yaml': 'requirements: []\n', 'sample/reports/evidence.json': '{"result":"historical"}\n' }
    const check = await seedProtectedAssets(root, assets)
    await expect(check()).resolves.toBeUndefined()
    writeFileSync(join(root, 'sample/docs/requirements.yaml'), 'requirements: [changed]\n')
    await expect(check()).rejects.toThrow('sample/docs/requirements.yaml')
    writeFileSync(join(root, 'sample/docs/requirements.yaml'), assets['sample/docs/requirements.yaml'])
    rmSync(join(root, 'sample/reports/evidence.json'))
    await expect(check()).rejects.toThrow('sample/reports/evidence.json')
  } finally { rmSync(root, { recursive: true, force: true }) }
})
