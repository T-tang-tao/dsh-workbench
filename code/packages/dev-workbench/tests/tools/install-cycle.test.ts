import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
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
    const interpreter = join(base, 'existing-python')
    writeFileSync(interpreter, 'fixture interpreter')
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
      async bootAndStop(installed: boolean, boot?: { version: string; bootStartedAt: number }) {
        events.push(installed ? 'web' : 'empty')
        if (installed) return { state: 'ready', phase: 'idle', version: boot!.version, managed: true,
          executable: interpreter, lastCheckedAt: new Date().toISOString() }
      },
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

it('rejects two different archive byte streams that install exactly the same files', async () => {
  const { defaultHostVersion, preparePackages } = await import('../../../../tools/install-cycle.mjs')
  const base=mkdtempSync(join(tmpdir(),'wb-identical-payload-'))
  try {
    const root=join(base,'package')
    mkdirSync(root)
    writeFileSync(join(root,'package.json'),JSON.stringify({name:'dsh-dev-workbench',version:'1.0.0',engines:{dsh:defaultHostVersion}}))
    writeFileSync(join(root,'client.js'),'same payload')
    const a=join(base,'a.tgz'), b=join(base,'b.tgz')
    expect(spawnSync('tar',['-czf',a,'-C',base,'package']).status).toBe(0)
    utimesSync(join(root,'client.js'),new Date('2024-01-01T00:00:00Z'),new Date('2024-01-01T00:00:00Z'))
    expect(spawnSync('tar',['-czf',b,'-C',base,'package']).status).toBe(0)
    // Archive SHA-256 changes, but the installed content does not.
    const {createHash}=await import('node:crypto')
    const {readFileSync}=await import('node:fs')
    const hash=(file:string)=>createHash('sha256').update(readFileSync(file)).digest('hex')
    expect(hash(a)).not.toBe(hash(b))
    expect(()=>preparePackages(a,b,join(base,'archives'),defaultHostVersion)).toThrow('内容相同')
  } finally {rmSync(base,{recursive:true,force:true})}
})

it.each(['stale-ready','failed','missing'])('rejects an install stage without a fresh current Host runtime receipt (%s)', async outcome => {
  const {defaultHostVersion,preparePackages,runInstallCycle}=await import('../../../../tools/install-cycle.mjs')
  const base=mkdtempSync(join(tmpdir(),'wb-install-receipt-'))
  try {
    const root=join(base,'package'),archive=join(base,'candidate.tgz'),executable=join(base,'python-fixture')
    mkdirSync(root)
    writeFileSync(join(root,'package.json'),JSON.stringify({name:'dsh-dev-workbench',version:'1.0.0',engines:{dsh:defaultHostVersion}}))
    writeFileSync(join(root,'client.js'),'test')
    writeFileSync(executable,'existing interpreter')
    expect(spawnSync('tar',['-czf',archive,'-C',base,'package']).status).toBe(0)
    const plan=preparePackages(archive,undefined,join(base,'archives'),defaultHostVersion)
    const events:string[]=[]
    const profile={installedRoot:root,begin:(step:string)=>events.push(step),
      async install(file:string){expect(spawnSync('tar',['-xf',file,'-C',base]).status).toBe(0)},
      async remove(){rmSync(root,{recursive:true,force:true})},
      async checkData(){},
      async bootAndStop(installed:boolean){
        if(!installed)return
        if(outcome==='missing')return
        return {state:outcome==='failed'?'failed':'ready',phase:outcome==='failed'?'health':'idle',version:'1.0.0',managed:true,
          executable,lastCheckedAt:outcome==='stale-ready'?'2020-01-01T00:00:00Z':new Date().toISOString()}
      }}
    await expect(runInstallCycle(plan,profile)).rejects.toThrow('当前宿主 Runtime')
    expect(events).toEqual(['install'])
  } finally {rmSync(base,{recursive:true,force:true})}
})
it('waits for a fresh check of a reused interpreter and rejects a delayed failed Host, not a residual ready state', async () => {
  const { waitForCurrentRuntime } = await import('../../../../tools/install-runtime-probe.mjs')
  const root=mkdtempSync(join(tmpdir(),'wb-host-runtime-'))
  try {
    const executable=join(root,'python')
    writeFileSync(executable,'unchanged interpreter')
    const boot={version:'1.0.0',bootStartedAt:Date.now()}
    const previous={state:'ready',phase:'idle',version:boot.version,managed:true,executable,lastCheckedAt:'2020-01-01T00:00:00Z'}
    await expect(waitForCurrentRuntime({boot,timeout:25,interval:3,isAlive:()=>true,readStatus:async()=>previous})).rejects.toThrow('当前宿主 Runtime')
    let reads=0
    await expect(waitForCurrentRuntime({boot,timeout:100,interval:1,isAlive:()=>true,readStatus:async()=>++reads===1?previous:
      {state:'failed',phase:'health',errorCode:'HEALTH_FAILED',error:'failed this boot'}})).rejects.toThrow('HEALTH_FAILED')
    reads=0
    const current=await waitForCurrentRuntime({boot,timeout:100,interval:1,isAlive:()=>true,readStatus:async()=>++reads===1?previous:
      {...previous,lastCheckedAt:new Date().toISOString()}})
    expect(current.executable).toBe(executable)
    expect(reads).toBe(2)
    await expect(waitForCurrentRuntime({boot,timeout:100,interval:1,isAlive:()=>false,readStatus:async()=>current})).rejects.toThrow('临时宿主已退出')
  } finally {rmSync(root,{recursive:true,force:true})}
})