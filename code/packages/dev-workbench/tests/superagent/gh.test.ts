import { describe, expect, it } from 'vitest'
import { buildPrBody, normalizeChecks, parseGitHubRemote, parsePrView, prBlockers, type PullRequestState } from '../../src/superagent/host/gh.ts'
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
