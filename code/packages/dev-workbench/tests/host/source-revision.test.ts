import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { sourceRevision } from '../../src/shared/source-revision.ts'

it('stamps only a clean registered checkout and never substitutes a parent workspace', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-revision-'))
  const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim()
  try {
    git('init')
    git('config', 'user.email', 'test@example.test')
    git('config', 'user.name', 'test')
    await writeFile(join(root, 'a.txt'), 'tracked')
    git('add', 'a.txt')
    git('commit', '-m', 'seed')
    const commit = git('rev-parse', 'HEAD')
    expect(await sourceRevision({ checkoutPath: root, projectRoot: root })).toMatchObject({ commit })
    const nested = join(root, 'nested')
    await mkdir(nested)
    expect(await sourceRevision({ checkoutPath: nested, projectRoot: nested })).toBeUndefined()
    await writeFile(join(root, 'untracked.txt'), 'untracked')
    expect(await sourceRevision({ checkoutPath: root, projectRoot: root })).toBeUndefined()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})


it('binds a no-Git source directory to its bounded deterministic file snapshot', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-directory-revision-'))
  const outside = await mkdtemp(join(tmpdir(), 'dsh-directory-outside-'))
  try {
    await mkdir(join(root, 'nested'))
    await writeFile(join(root, 'nested', 'a.txt'), 'original')
    await writeFile(join(root, 'z.txt'), 'stable')
    const initial = await sourceRevision({ checkoutPath: root, projectRoot: root })
    expect(initial).toMatchObject({ kind: 'directory', digest: expect.stringMatching(/^[a-f0-9]{64}$/) })
    expect(initial).not.toHaveProperty('commit')
    expect(await sourceRevision({ checkoutPath: root, projectRoot: root })).toEqual(initial)
    await writeFile(join(root, 'nested', 'a.txt'), 'changed')
    const changed = await sourceRevision({ checkoutPath: root, projectRoot: root })
    expect(changed).not.toEqual(initial)
    await rename(join(root, 'nested', 'a.txt'), join(root, 'nested', 'b.txt'))
    expect(await sourceRevision({ checkoutPath: root, projectRoot: root })).not.toEqual(changed)
    await writeFile(join(outside, 'private.txt'), 'outside synthetic fixture')
    await symlink(outside, join(root, 'junction'), process.platform === 'win32' ? 'junction' : 'dir')
    expect(await sourceRevision({ checkoutPath: root, projectRoot: root })).toBeUndefined()
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})

it('does not stamp a source after the private Host authority expires during the snapshot',async()=>{
  const root=await mkdtemp(join(tmpdir(),'dsh-source-lease-'))
  try{
    await writeFile(join(root,'a.txt'),'fixture')
    let checked=0
    expect(await sourceRevision({checkoutPath:root,projectRoot:root,verify:async()=>++checked===1})).toBeUndefined()
    expect(checked).toBe(2)
    expect(await sourceRevision({checkoutPath:root,projectRoot:root,verify:async()=>true})).toMatchObject({kind:'directory'})
  }finally{await rm(root,{recursive:true,force:true})}
})