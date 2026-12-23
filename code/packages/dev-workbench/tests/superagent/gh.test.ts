import { describe, expect, it } from 'vitest'
import { buildPrBody, confirmedMergeActor, GhClient, normalizeChecks, parseGitHubRemote, parsePrView, prBlockers, sameIntegrationTarget, type PullRequestState } from '../../src/superagent/host/gh.ts'
import type { EvalRecord, ReviewRecord, TicketRecord } from '../../src/superagent/host/schema.ts'

describe('parseGitHubRemote', () => {
  it('accepts the remote forms git and gh actually produce', () => {
    const expected = { host: 'github.com', owner: 'acme', repo: 'demo' }
    expect(parseGitHubRemote('https://github.com/acme/demo.git')).toEqual(expected)
    expect(parseGitHubRemote('https://github.com/acme/demo')).toEqual(expected)
    expect(parseGitHubRemote('git@github.com:acme/demo.git')).toEqual(expected)
    expect(parseGitHubRemote('ssh://git@github.com/acme/demo.git')).toEqual(expected)
  })

  it('rejects everything that is not github.com', () => {
    expect(parseGitHubRemote('https://gitlab.com/acme/demo.git')).toBeUndefined()
    expect(parseGitHubRemote('git@github.example.com:acme/demo.git')).toBeUndefined()
    expect(parseGitHubRemote('F:\\tmp\\bare-demo')).toBeUndefined()
    expect(parseGitHubRemote('')).toBeUndefined()
  })
})

describe('normalizeChecks', () => {
  it('maps conclusions and status contexts to a three-state verdict', () => {
    expect(normalizeChecks([
      { name: 'build', conclusion: 'SUCCESS' },
      { __typename: 'StatusContext', context: 'lint', state: 'ERROR' },
      { name: 'e2e', status: 'IN_PROGRESS' },
      { name: 'skipped', conclusion: 'SKIPPED' },
      null,
      'noise',
    ])).toEqual([
      { name: 'build', state: 'pass' },
      { name: 'lint', state: 'fail' },
      { name: 'e2e', state: 'pending' },
      { name: 'skipped', state: 'pass' },
    ])
    expect(normalizeChecks(undefined)).toEqual([])
  })
})

describe('prBlockers', () => {
  const base: PullRequestState = { number: 7, url: 'u', state: 'OPEN', mergeable: 'MERGEABLE', checks: [] }

  it('passes a clean open PR', () => {
    expect(prBlockers(base)).toEqual([])
  })

  it('blocks conflicts, failing checks and unfinished checks with names', () => {
    const blockers = prBlockers({
      ...base,
      mergeable: 'CONFLICTING',
      checks: [{ name: 'unit', state: 'fail' }, { name: 'e2e', state: 'pending' }],
    })
    expect(blockers).toHaveLength(3)
    expect(blockers.join('\n')).toMatch(/冲突/)
    expect(blockers.join('\n')).toMatch(/unit/)
    expect(blockers.join('\n')).toMatch(/e2e/)
  })

  it('refuses closed and already merged PRs', () => {
    expect(prBlockers({ ...base, state: 'CLOSED' }).join()).toMatch(/CLOSED/)
    expect(prBlockers({ ...base, state: 'MERGED' })).toEqual(['PR 已经合并，无需重复合入'])
  })
})

describe('parsePrView', () => {
  it('reads gh json output, including checks', () => {
    const pr = parsePrView(JSON.stringify({
      number: 12,
      url: 'https://github.com/acme/demo/pull/12',
      state: 'OPEN',
      mergeable: 'MERGEABLE',
      reviewDecision: null,
      statusCheckRollup: [{ name: 'ci', conclusion: 'SUCCESS' }],
    }))
    expect(pr).toMatchObject({ number: 12, state: 'OPEN', reviewDecision: undefined })
    expect(pr.checks).toEqual([{ name: 'ci', state: 'pass' }])
  })
})

describe('version-bound remote integration', () => {
  const remote = { host: 'github.com', owner: 'acme', repo: 'demo' }
  const head = 'a'.repeat(40)
  const baseCommit = 'b'.repeat(40)
  const expected = { number: 12, branch: 'sa/sa-1', head, base: 'dev', baseCommit }
  const pr: PullRequestState = {
    number: 12, url: 'https://github.com/acme/demo/pull/12', state: 'OPEN', mergeable: 'MERGEABLE',
    isDraft: false, isCrossRepository: false, headRefName: expected.branch, headRefOid: head,
    baseRefName: expected.base, baseRefOid: baseCommit, checks: [],
  }

  it('rejects other repositories, fork branches, moved refs and missing mergeability', () => {
    expect(sameIntegrationTarget(pr, remote, expected)).toBe(true)
    expect(sameIntegrationTarget({ ...pr, url: 'https://github.com/another/demo/pull/12' }, remote, expected)).toBe(false)
    expect(sameIntegrationTarget({ ...pr, isCrossRepository: true }, remote, expected)).toBe(false)
    expect(sameIntegrationTarget({ ...pr, baseRefOid: head }, remote, expected)).toBe(false)
    expect(sameIntegrationTarget({ ...pr, headRefOid: baseCommit }, remote, expected)).toBe(false)
    expect(prBlockers({ ...pr, mergeable: 'UNKNOWN' })).not.toEqual([])
  })

  it('selects the bound repository explicitly for PR creation and reads', async () => {
    const calls: string[][] = []
    const gh = new GhClient(async (_cwd, args) => {
      calls.push(args)
      const stdout = args[0] === '--version' ? 'gh' : args[1] === 'create' ? pr.url : args[1] === 'list' ? JSON.stringify([pr]) : JSON.stringify(pr)
      return { code: 0, stderr: '', stdout }
    })
    await gh.createPr('/repo', { title: 'version', body: 'evidence', base: 'release/example', head: 'sa/sa-1', repository: remote })
    await gh.viewPr('/repo', 12, remote)
    await gh.findPr('/repo', 'sa/sa-1', remote)
    for (const args of calls.slice(1)) expect(args).toContain('github.com/acme/demo')
    expect(calls[1]).toContain('release/example')
  })

  it('requires the reviewed SHA at the server and returns only a confirmed merge SHA', async () => {
    const calls: string[][] = []
    const merged = 'c'.repeat(40)
    const gh = new GhClient(async (_cwd, args) => {
      calls.push(args)
      return { code: 0, stderr: '', stdout: JSON.stringify({ merged: true, sha: merged }) }
    })
    await expect(gh.mergePr('/repo', 12, remote, head)).resolves.toBe(merged)
    expect(calls[0]).toEqual(['api', '--hostname', 'github.com', '--method', 'PUT', 'repos/acme/demo/pulls/12/merge', '-f', `sha=${head}`, '-f', 'merge_method=merge'])
    const unconfirmed = new GhClient(async () => ({ code: 0, stderr: '', stdout: '{"merged":false}' }))
    await expect(unconfirmed.mergePr('/repo', 12, remote, head)).rejects.toThrow('未确认')
  })
})

describe('buildPrBody', () => {
  const ticket = {
    ticketId: 'SA-1',
    title: 'Demo',
    acceptance: [{ acId: 'AC-1', text: '可以做', status: 'met' }, { acId: 'AC-2', text: '边界', status: 'pending' }],
    links: [{ linkId: 'l1', kind: 'requirement', id: 'DEV_WORKBENCH-SA-005', title: '需求 A' }],
  } as unknown as TicketRecord
  const review = {
    result: 'PASS', round: 1, commit: 'abcdef1234567', summary: '看起来可以',
    findings: [{ id: 'F1', severity: 'MINOR', problem: '命名', file: 'a.ts', line: 3 }],
  } as unknown as ReviewRecord
  const evalRecord = { gate: 'PASS', summary: '全部通过', commit: 'abcdef1234567' } as unknown as EvalRecord

  it('does not substitute the current SHA for missing review or Eval evidence', () => {
    const head = 'a'.repeat(40)
    const body = buildPrBody({
      ticket, review: { ...review, commit: undefined }, evalRecord: { ...evalRecord, commit: undefined }, head,
      formalEvidence: { status: 'passed', source: 'workbench-run', sourceCommit: 'b'.repeat(40), records: [] },
      base: 'main', files: ['a.ts'],
    })
    expect(body).toContain('审核记录未绑定提交')
    expect(body).toContain('Eval 记录未绑定提交')
    expect(body).toContain('没有匹配本次提交的记录')
    expect(body).toContain('本自动正文不核定通过')
  })

  it('由数据生成，不靠 Agent 自由发挥', () => {
    const body = buildPrBody({ ticket, review, evalRecord, head: 'abcdef1234567', base: 'main', files: ['a.ts', 'b.ts'] })
    expect(body).toContain('DEV_WORKBENCH-SA-005')
    expect(body).toContain('- [x] AC-1')
    expect(body).toContain('- [ ] AC-2')
    expect(body).toContain('结果：PASS')
    expect(body).toContain('验收门禁：PASS')
    expect(body).toContain('- a.ts')
    expect(body).toContain('git revert -m 1')
    expect(body).not.toContain('遗留 MAJOR')
  })

  it('explicitly reports missing evidence instead of silently omitting it', () => {
    const body = buildPrBody({ ticket: { ...ticket, links: [], acceptance: [] } as unknown as TicketRecord, head: 'abc1234567890', base: 'main', files: [] })
    expect(body).toContain('未关联需求资产')
    expect(body).toContain('未登记验收标准')
    expect(body).toContain('缺少代码审核记录')
    expect(body).toContain('暂无 Eval 记录')
  })
})

it('accepts a merge actor only from a confirmed, exact GitHub PR and merge commit',()=>{
  const head='a'.repeat(40),merge='b'.repeat(40),remote={host:'github.com',owner:'acme',repo:'demo'}
  const parsed=parsePrView(JSON.stringify({number:12,url:'https://github.com/acme/demo/pull/12',state:'MERGED',isCrossRepository:false,headRefName:'sa/demo',headRefOid:head,baseRefName:'main',baseRefOid:'c'.repeat(40),mergeCommit:{oid:merge},mergedBy:{login:'fixture-merger'}}))
  const expected={number:12,branch:'sa/demo',head,base:'main',mergeCommit:merge}
  expect(confirmedMergeActor(parsed,remote,expected)).toBe('fixture-merger')
  for(const patch of [{state:'OPEN'},{mergeCommit:'d'.repeat(40)},{headRefOid:'d'.repeat(40)},{url:'https://github.com/acme/other/pull/12'},{mergedBy:undefined},{mergedBy:'untrusted actor'}])expect(confirmedMergeActor({...parsed,...patch} as PullRequestState,remote,expected)).toBeUndefined()
})
