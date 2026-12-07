import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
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
