import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { acceptVersionTaskHandoff, commitTask, diffTask, ensureTaskBranch, fetchRepo, logRepo, mergeTask, pullTask, pushTask, rebaseTask, repoStatus, reviewTask, taskBranch } from '../../src/superagent/host/git.ts'

// Git startup on Windows is slow; keep a generous budget for the temp repositories.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 30_000 })

let root = ''
let remote = ''

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

async function initRepo(): Promise<void> {
  root = await mkdtemp(join(tmpdir(), 'sa-git-'))
  git(root, ['init', '-b', 'main'])
  git(root, ['config', 'user.name', 'SuperAgent Test'])
  git(root, ['config', 'user.email', 'sa-test@example.com'])
  git(root, ['config', 'commit.gpgsign', 'false'])
  await writeFile(join(root, 'README.md'), '# demo\n', 'utf8')
  git(root, ['add', '-A'])
  git(root, ['commit', '-m', 'initial'])
}

beforeEach(async () => {
  await initRepo()
})

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined)
  if (remote) await rm(remote, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined)
  root = ''
  remote = ''
})

describe('git workflow', () => {
  it('reports repository status and creates the ticket branch', async () => {
    const status = await repoStatus(root)
    expect(status.branch).toBe('main')
    expect(status.base).toBe('main')
    expect(status.dirty).toBe(false)

    const branch = await ensureTaskBranch(root, 'SA-1')
    expect(branch.branch).toBe(taskBranch('SA-1'))
    expect(branch.branch).toBe('sa/sa-1')

    // Re-entering the same ticket is idempotent.
    const again = await ensureTaskBranch(root, 'SA-1')
    expect(again.branch).toBe('sa/sa-1')
  })

  it('uses the remote task branch as upstream, never the version integration base', async () => {
    remote=await mkdtemp(join(tmpdir(),'sa-git-tracking-'))
    git(remote,['init','--bare','-b','main'])
    git(root,['remote','add','origin',remote]);git(root,['push','-u','origin','main'])
    await ensureTaskBranch(root,'SA-TRACK',{base:'main'})
    expect(()=>git(root,['rev-parse','--abbrev-ref','@{upstream}'])).toThrow()
    await writeFile(join(root,'task.txt'),'task')
    await commitTask(root,'SA-TRACK',{message:'task commit'})
    await pushTask(root,'SA-TRACK')
    expect(git(root,['rev-parse','--abbrev-ref','@{upstream}'])).toBe('origin/sa/sa-track')
    expect(git(remote,['rev-parse','refs/heads/sa/sa-track'])).toBe(git(root,['rev-parse','HEAD']))
    expect(git(remote,['rev-parse','refs/heads/main'])).not.toBe(git(root,['rev-parse','HEAD']))
    git(root,['switch','main'])
    await ensureTaskBranch(root,'SA-TRACK',{base:'main'})
    expect(git(root,['rev-parse','--abbrev-ref','@{upstream}'])).toBe('origin/sa/sa-track')
  })

  it('requires explicit stopped-writer confirmation and exact fresh remote commit for a handoff without switching the checkout', async () => {
    remote=await mkdtemp(join(tmpdir(),'sa-git-handoff-'))
    git(remote,['init','--bare','-b','main'])
    git(root,['remote','add','origin',remote]);git(root,['push','-u','origin','main'])
    const initialBaseCommit=git(root,['rev-parse','HEAD'])
    await ensureTaskBranch(root,'SA-HANDOFF',{base:'main'})
    await writeFile(join(root,'task.txt'),'handoff')
    await commitTask(root,'SA-HANDOFF',{message:'checkpoint'})
    const checkpoint=git(root,['rev-parse','HEAD'])
    await pushTask(root,'SA-HANDOFF')
    git(root,['switch','main']);git(root,['branch','-D','sa/sa-handoff'])
    await expect(ensureTaskBranch(root,'SA-HANDOFF',{base:'main'})).rejects.toThrow(/explicit handoff/)
    const input={checkpoint,initialBaseCommit,previousWriter:'old-device',receivingHost:'new-device',previousWriterStopped:true}
    await expect(acceptVersionTaskHandoff(root,'SA-HANDOFF',{...input,previousWriterStopped:false})).rejects.toThrow(/stopped|确认|停止/i)
    await expect(acceptVersionTaskHandoff(root,'SA-HANDOFF',{...input,checkpoint:'f'.repeat(40)})).rejects.toThrow(/checkpoint|commit|检查点/i)
    expect(git(root,['branch','--list','sa/sa-handoff'])).toBe('')
    const accepted=await acceptVersionTaskHandoff(root,'SA-HANDOFF',input)
    expect(accepted).toMatchObject({branch:'sa/sa-handoff',checkpoint,previousWriter:'old-device',receivingHost:'new-device'})
    expect(git(root,['branch','--show-current'])).toBe('main')
    expect(git(root,['rev-parse','HEAD'])).toBe(initialBaseCommit)
    expect(git(root,['rev-parse','refs/heads/sa/sa-handoff'])).toBe(checkpoint)
    expect(git(root,['for-each-ref','--format=%(upstream:short)','refs/heads/sa/sa-handoff'])).toBe('origin/sa/sa-handoff')
    expect(git(root,['status','--porcelain'])).toBe('')
    await expect(acceptVersionTaskHandoff(root,'SA-HANDOFF',input)).resolves.toMatchObject({checkpoint})
  })

  it('refuses to switch branches with a dirty working tree', async () => {
    await writeFile(join(root, 'README.md'), '# demo changed\n', 'utf8')
    await expect(ensureTaskBranch(root, 'SA-1')).rejects.toThrow(/未提交改动/)
  })

  it('commits and produces a review artifact', async () => {
    await ensureTaskBranch(root, 'SA-1')
    await writeFile(join(root, 'src.ts'), 'export const value = 1\n', 'utf8')
    const commit = await commitTask(root, 'SA-1', { message: 'feat: add value', paths: ['src.ts'] })
    expect(commit.short).toMatch(/^[0-9a-f]{7,}$/)
    expect(commit.files).toContain('src.ts')

    const review = await reviewTask(root, 'SA-1', '.dev-workbench/superagent')
    expect(review.branch).toBe('sa/sa-1')
    expect(review.base).toBe('main')
    expect(review.head).toBe(commit.short)
    expect(review.files).toContain('src.ts')
    expect(review.patch).toContain('export const value = 1')
    const body = await readFile(review.reviewFile, 'utf8')
    expect(body).toContain('# Code review · SA-1')
    expect(body).toContain('export const value = 1')

    // The review artifact must not make the worktree dirty; otherwise the next
    // merge (which requires a clean tree) would fail in projects that do not
    // already ignore .dev-workbench.
    const afterReview = await repoStatus(root)
    expect(afterReview.dirty).toBe(false)
    const exclude = await readFile(join(root, '.git/info/exclude'), 'utf8')
    expect(exclude).toContain('/.dev-workbench/')
  })

  it('pushes the ticket branch to origin and merges it back', async () => {
    remote = await mkdtemp(join(tmpdir(), 'sa-git-remote-'))
    git(remote, ['init', '--bare', '-b', 'main'])
    git(root, ['remote', 'add', 'origin', remote])
    git(root, ['push', '-u', 'origin', 'main'])

    await ensureTaskBranch(root, 'SA-1')
    await writeFile(join(root, 'feature.ts'), 'export const feature = true\n', 'utf8')
    await commitTask(root, 'SA-1', { message: 'feat: feature' })
    await reviewTask(root, 'SA-1', '.dev-workbench/superagent')

    const pushed = await pushTask(root, 'SA-1')
    expect(pushed.branch).toBe('sa/sa-1')
    expect(git(remote, ['rev-parse', 'refs/heads/sa/sa-1'])).toMatch(/^[0-9a-f]{40}$/)

    const merged = await mergeTask(root, 'SA-1')
    expect(merged.alreadyMerged).toBe(false)
    expect(git(root, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe('main')
    expect(git(root, ['show', 'main:feature.ts'])).toBe('export const feature = true')
  })

  it('records divergent-file conflicts and verifies rollback to the original task head', async () => {
    await ensureTaskBranch(root, 'SA-CONFLICT')
    await writeFile(join(root, 'README.md'), 'task version\n', 'utf8')
    await commitTask(root, 'SA-CONFLICT', { message: 'task change' })
    const source = git(root, ['rev-parse', 'HEAD'])
    git(root, ['switch', 'main'])
    await writeFile(join(root, 'README.md'), 'base version\n', 'utf8')
    git(root, ['add', 'README.md'])
    git(root, ['commit', '-m', 'base change'])
    const baseline = git(root, ['rev-parse', 'HEAD'])
    git(root, ['switch', 'sa/sa-conflict'])

    await expect(mergeTask(root, 'SA-CONFLICT', { base: 'main' }, { sourceCommit: source, baseCommit: 'a'.repeat(40) }))
      .rejects.toThrow('基线已变化')
    await expect(mergeTask(root, 'SA-CONFLICT', { base: 'main' }, { sourceCommit: source, baseCommit: baseline }))
      .rejects.toMatchObject({ operation: 'merge', conflictPaths: ['README.md'], sourceCommit: source, baseCommit: baseline, cleanupConfirmed: true })
    expect(git(root, ['rev-parse', 'HEAD'])).toBe(source)
    expect(git(root, ['rev-parse', 'main'])).toBe(baseline)
    expect(git(root, ['symbolic-ref', '--short', 'HEAD'])).toBe('sa/sa-conflict')
    expect(git(root, ['status', '--porcelain'])).toBe('')
  })

  it('logs recent commits and diffs against the base', async () => {
    await ensureTaskBranch(root, 'SA-1')
    await writeFile(join(root, 'src.ts'), 'export const value = 2\n', 'utf8')
    await commitTask(root, 'SA-1', { message: 'feat: add value 2' })

    const log = await logRepo(root, { limit: 5 })
    expect(log.entries[0]?.subject).toBe('feat: add value 2')
    expect(log.entries.length).toBeLessThanOrEqual(5)

    const diff = await diffTask(root)
    expect(diff.branch).toBe('sa/sa-1')
    expect(diff.files).toContain('src.ts')
    expect(diff.patch).toContain('export const value = 2')
  })

  it('fetches and fast-forwards the task branch from the remote base', async () => {
    remote = await mkdtemp(join(tmpdir(), 'sa-git-remote-'))
    git(remote, ['init', '--bare', '-b', 'main'])
    git(root, ['remote', 'add', 'origin', remote])
    git(root, ['push', '-u', 'origin', 'main'])

    await ensureTaskBranch(root, 'SA-PULL')
    git(root, ['switch', 'main'])
    await writeFile(join(root, 'upstream.ts'), 'export const upstream = true\n', 'utf8')
    git(root, ['add', '-A'])
    git(root, ['commit', '-m', 'feat: upstream'])
    git(root, ['push', 'origin', 'main'])
    git(root, ['switch', 'sa/sa-pull'])

    const fetched = await fetchRepo(root)
    expect(fetched.remote).toBe('origin')
    const pulled = await pullTask(root, 'SA-PULL')
    expect(pulled.base).toBe('main')
    expect(git(root, ['show', 'HEAD:upstream.ts'])).toBe('export const upstream = true')
  })

  it('rebases onto the base but refuses a branch that was already pushed', async () => {
    remote = await mkdtemp(join(tmpdir(), 'sa-git-remote-'))
    git(remote, ['init', '--bare', '-b', 'main'])
    git(root, ['remote', 'add', 'origin', remote])
    git(root, ['push', '-u', 'origin', 'main'])

    await ensureTaskBranch(root, 'SA-REBASE')
    await writeFile(join(root, 'feature.ts'), 'export const feature = true\n', 'utf8')
    await commitTask(root, 'SA-REBASE', { message: 'feat: feature' })
    git(root, ['switch', 'main'])
    await writeFile(join(root, 'main.ts'), 'export const main = true\n', 'utf8')
    git(root, ['add', '-A'])
    git(root, ['commit', '-m', 'feat: main'])
    git(root, ['switch', 'sa/sa-rebase'])

    const rebased = await rebaseTask(root, 'SA-REBASE')
    expect(rebased.base).toBe('main')
    expect(git(root, ['merge-base', '--is-ancestor', 'main', 'HEAD'])).toBe('')

    git(root, ['push', '-u', 'origin', 'sa/sa-rebase'])
    await expect(rebaseTask(root, 'SA-REBASE')).rejects.toThrow(/已推送到 origin/)
  })

  it('rejects an empty commit', async () => {
    await ensureTaskBranch(root, 'SA-1')
    await expect(commitTask(root, 'SA-1', { message: 'empty' })).rejects.toThrow(/没有可提交的改动/)
  })

  it('fails clearly outside a git repository', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'sa-not-git-'))
    try {
      await expect(repoStatus(outside)).rejects.toThrow(/不是 Git 仓库/)
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  })
})
