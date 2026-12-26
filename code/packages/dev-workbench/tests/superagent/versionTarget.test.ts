import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ReleasesView, ReleasePlanView } from '../../src/shared/api.ts'
import { versionDelivery, resolveVersionTarget, verifyVersionTarget, versionGitInput } from '../../src/superagent/host/version-target.ts'

let root = ''
function git(args: string[]): string { return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore','pipe','pipe'] }).trim() }
const release = (changes: Partial<ReleasePlanView> = {}): ReleasePlanView => ({
  releaseId: 'V1', name: 'V1', status: 'active', repository: 'acme/demo', repositoryStatus: 'confirmed', targetBranch: 'release/example', baselineBranch: 'dev', owner: 'release-owner', plannedAt: '', notes: '',
  requirements: [{ requirementId: 'REQ-1', title: 'one', module: '', requirementStatus: 'active', featureBranch: '', targetBranch: 'release/example', testAssetBranch: '', mergeStatus: 'pending', mergeCommit: '', inBaseline: null, localRef: false, remoteRef: false, note: '', blockers: [] }],
  blockers: [], mergedCount: 0, inBaselineCount: 0, unknownCount: 0, checkedAt: '', ...changes,
}) as ReleasePlanView
const ledger = (...releases: ReleasePlanView[]): ReleasesView => ({ projectId: 'demo', revision: 7, ledgerFound: true, generatedAt: '', ledgerPath: 'releases.yaml', releases,
  git: { available: true, reason: '', lastFetchedAt: '', refsFetched: false, repos: [{ kind: ['source'], root }], errors: [] },
  summary: { releases: releases.length, requirements: 1, merged: 0, inBaseline: 0, unknown: 0, blockers: 0 }, errors: [], warnings: [] })

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'sa-version-target-'))
  git(['init','-b','dev']); git(['config','user.email','test@example.com']); git(['config','user.name','Test']); git(['config','commit.gpgsign','false'])
  await writeFile(join(root,'README.md'),'base'); git(['add','README.md']); git(['commit','-m','base'])
  git(['branch','release/example']); git(['remote','add','origin','https://github.com/acme/demo.git'])
  git(['update-ref','refs/remotes/origin/release/example','refs/heads/release/example'])
})
afterEach(async () => { if (root) await rm(root,{recursive:true,force:true}); root = '' })

describe('immutable version target', () => {
  it('binds authoritative release membership and repository, not current HEAD or worker base', async () => {
    const target = await resolveVersionTarget(ledger(release()), 'demo', root, ['REQ-1'], root)
    expect(target).toMatchObject({ releaseId: 'V1', ledgerRevision: 7, repository: 'acme/demo', integrationBranch: 'release/example', finalTarget: 'dev', owner: 'release-owner', requirementIds: ['REQ-1'], initialBaseCommit: git(['rev-parse','release/example']) })
    expect(versionGitInput(target!, {})).toEqual({ base: 'release/example', remote: 'origin' })
    expect(() => versionGitInput(target!, { base: 'dev' })).toThrow(/release\/example/)
    expect(() => versionGitInput(target!, { remote: 'fork' })).toThrow(/origin/)
  })
  it('rejects ambiguous or partial membership and mismatched per-requirement target', async () => {
    await expect(resolveVersionTarget(ledger(release(), release({ releaseId: 'V2' })), 'demo', root, ['REQ-1'], root)).rejects.toThrow()
    await expect(resolveVersionTarget(ledger(release()), 'demo', root, ['REQ-1','REQ-2'], root)).rejects.toThrow()
    const bad = release(); bad.requirements[0].targetBranch = 'dev'
    await expect(resolveVersionTarget(ledger(bad), 'demo', root, ['REQ-1'], root)).rejects.toThrow()
    await expect(resolveVersionTarget(ledger(release({ status: 'draft' })), 'demo', root, ['REQ-1'], root)).rejects.toThrow()
    await expect(resolveVersionTarget(ledger(release()), 'demo', root, ['REQ-2'], root)).resolves.toBeUndefined()
  })
  it('rejects repository, branch or membership drift rather than silently rebinding', async () => {
    const target = (await resolveVersionTarget(ledger(release()), 'demo', root, ['REQ-1'], root))!
    await expect(verifyVersionTarget(target, ledger(release({ owner: 'new-owner' })), 'demo', root, ['REQ-1'], root)).rejects.toThrow()
    await expect(verifyVersionTarget(target, ledger(), 'demo', root, ['REQ-1'], root)).rejects.toThrow()
    git(['remote','set-url','origin','https://github.com/acme/other.git'])
    await expect(verifyVersionTarget(target, ledger(release()), 'demo', root, ['REQ-1'], root)).rejects.toThrow()
  })
  it('fails closed when local version branch differs from the recorded remote tracking branch', async () => {
    git(['switch','release/example']); await writeFile(join(root,'README.md'),'moved'); git(['commit','-am','moved'])
    await expect(resolveVersionTarget(ledger(release()), 'demo', root, ['REQ-1'], root)).rejects.toThrow(/ref|branch/i)
  })
})

// Version identity is explicit and the registered source can be separate from assets.
describe('maintainer registry and source checkout', () => {
  it('rejects missing or unconfirmed registrations, mismatch and invalid identities', async()=>{
    await expect(resolveVersionTarget(ledger(release({repository:undefined})), 'demo', root, ['REQ-1'], root)).rejects.toThrow(/登记/)
    await expect(resolveVersionTarget(ledger(release({repositoryStatus:'unavailable'})), 'demo', root, ['REQ-1'], root)).rejects.toThrow(/核实/)
    await expect(resolveVersionTarget(ledger(release({repository:'acme/other'})), 'demo', root, ['REQ-1'], root)).rejects.toThrow(/origin|仓库/i)
    await expect(resolveVersionTarget(ledger(release({repository:'https://github.com/acme/demo'})), 'demo', root, ['REQ-1'], root)).rejects.toThrow()
  })
  it('fails closed for multiple configured fetch origins',async()=>{
    git(['config','--add','remote.origin.url','https://github.com/acme/other.git'])
    await expect(resolveVersionTarget(ledger(release()),'demo',root,['REQ-1'],root)).rejects.toThrow(/origin|仓库/)
  })
  it('uses the registered source checkout, not assets or an ancestor repository',async()=>{
    const projectRoot=join(root,'assets');await mkdir(projectRoot,{recursive:true})
    const view=ledger(release())
    await expect(resolveVersionTarget(view,'demo',projectRoot,['REQ-1'])).rejects.toThrow()
    await expect(resolveVersionTarget(view,'demo',projectRoot,['REQ-1'],root)).resolves.toMatchObject({repository:'acme/demo',integrationBranch:'release/example'})
    const forged={...view,git:{...view.git,repos:[{kind:['source'],root:projectRoot}]}}
    await expect(resolveVersionTarget(forged,'demo',projectRoot,['REQ-1'],projectRoot)).rejects.toThrow(/Git/)
  })
})

it('keeps two merged tasks pending on the same candidate and binds final delivery to verified ancestry', async () => {
  const target = (await resolveVersionTarget(ledger(release()), 'demo', root, ['REQ-1'], root))!
  git(['switch','release/example'])
  const tasks = ['T-1','T-2'].map(ticketId => {
    git(['commit','--allow-empty','-m',ticketId])
    const mergeCommit = git(['rev-parse','HEAD'])
    return { ticketId, projectId: 'demo', versionTarget: target,
      pullRequest: { number: 1, url: 'https://github.com/acme/demo/pull/1', createdAt: 'now', branch: 'sa/'+ticketId.toLowerCase(),
        base: target.integrationBranch, state: 'MERGED', mergeCommit } }
  })
  const candidate = tasks[1].pullRequest.mergeCommit
  expect(await versionDelivery(tasks[0], ledger(release()), root)).toEqual({ state: 'integrated' })
  git(['update-ref','refs/remotes/origin/release/example',candidate])
  for (const task of tasks) expect(await versionDelivery(task, ledger(release()), root)).toEqual({ state: 'pending', candidate })
  const evidence = { repository: target.repository, baselineBranch: 'dev', baselineCommit: candidate, commit: candidate,
    recordedAt: 'now', artifactRef: 'package', verificationRef: 'acceptance', artifactSha256: 'b'.repeat(64) }
  const final = (commit = candidate) => ledger(release({ status:'released', evidence: { ...evidence, commit } }))
  expect(await versionDelivery(tasks[0], final(), root)).toEqual({ state: 'integrated' })
  git(['branch','-f','dev',candidate])
  git(['update-ref','refs/remotes/origin/dev',candidate])
  expect(await versionDelivery(tasks[1], final(tasks[0].pullRequest.mergeCommit), root)).toEqual({ state: 'integrated' })
  expect(await versionDelivery(tasks[0], final(), root)).toEqual({ state: 'final', candidate })
  expect(await versionDelivery(tasks[0], { ...final(), projectId:'other' }, root)).toBeUndefined()
  expect(await versionDelivery(tasks[0], ledger(release({ repository:'other/repo' })), root)).toBeUndefined()
  tasks[0].pullRequest.base = 'dev'
  expect(await versionDelivery(tasks[0], final(), root)).toBeUndefined()
})
