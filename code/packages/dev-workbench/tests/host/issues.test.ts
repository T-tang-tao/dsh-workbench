import { beforeEach, describe, expect, it, vi } from 'vitest'
import { execFile } from 'node:child_process'
import {
  IssuesSettingsManager,
  ghIssueListArgs,
  issueExternalKey,
  parseGhIssues,
  repositoryFromRemote,
  type StoredIssuesSettings,
} from '../../src/host/issues.ts'
import { TestWorkbench } from '../../src/host/index.ts'

// gh 只在 issues.ts 里通过 node:child_process 调用；伪造 execFile 即可覆盖解析、失败与去重。
vi.mock('node:child_process', () => ({ execFile: vi.fn() }))
const gh = vi.mocked(execFile)

function respond(output: string): void {
  gh.mockImplementation(((command: string, args: readonly string[], options: object, callback: (error: Error | null, stdout: string, stderr: string) => void) => {
    callback(null, output, '')
  }) as never)
}

function fail(error: Error): void {
  gh.mockImplementation(((command: string, args: readonly string[], options: object, callback: (error: Error | null, stdout: string, stderr: string) => void) => {
    callback(error, '', error.message)
  }) as never)
}

function issue(number: number, title = `问题 ${number}`) {
  return {
    number,
    title,
    body: '第一段说明。\n\n第二段细节。',
    labels: [{ name: 'bug' }],
    url: `https://github.com/T-tang-tao/dsh-workbench/issues/${number}`,
    author: { login: 'alice' },
    createdAt: '2026-11-01T10:00:00Z',
  }
}

function setup() {
  const data = new Map<string, StoredIssuesSettings>()
  const store = {
    entries: () => data.entries(),
    put: async (key: string, value: StoredIssuesSettings) => { data.set(key, structuredClone(value)) },
  }
  return { data, store, manager: new IssuesSettingsManager(store) }
}

/** 只替换 Host 的 IO 边界：设置存储、项目校验、仓库推导查询与反馈写入。 */
function service(manager: IssuesSettingsManager) {
  const writes: Record<string, unknown>[] = []
  const target = Object.assign(Object.create(TestWorkbench.prototype), {
    initialization: Promise.resolve(),
    config: { workspaceRoot: { get: () => 'C:\\workbench-issues' }, pythonExecutable: { get: () => 'python' } },
    issues: manager,
    issueSyncs: new Map(),
    registered: async () => {},
    query: async (op: string) => op === 'feedback' ? { feedback: writes.map(row => ({ externalKey: row.externalKey, source: row.source })) }
      : ({ source: { url: 'https://github.com/T-tang-tao/dsh-workbench.git' } }),
    payload: async (_operation: string, _projectId: string, body: Record<string, unknown>) => {
      const existing = writes.find(row => row.externalKey === body.externalKey)
      if (existing) return { id: 'FB-existing', replayedExternal: true }
      writes.push(body); return { id: `FB-${writes.length}` }
    },
  }) as unknown as TestWorkbench
  return { target, writes }
}

beforeEach(() => { gh.mockReset() })

describe('issues settings', () => {
  it('rejects out-of-range mode and interval values', async () => {
    const { manager } = setup()
    const { target } = service(manager)
    await expect(target.setIssuesSettings({ projectId: 'p', mode: 'auto', intervalMinutes: 4 })).rejects.toThrow('5–1440')
    await expect(target.setIssuesSettings({ projectId: 'p', intervalMinutes: 1441 })).rejects.toThrow('5–1440')
    await expect(target.setIssuesSettings({ projectId: 'p', intervalMinutes: 30.5 })).rejects.toThrow('5–1440')
    await expect(target.setIssuesSettings({ projectId: 'p', mode: 'daily' as never })).rejects.toThrow('off / manual / auto')
    await expect(target.setIssuesSettings({ projectId: 'p', repository: 'not-a-repo' })).rejects.toThrow('owner/repo')
    const low = await target.setIssuesSettings({ projectId: 'p', mode: 'auto', intervalMinutes: 5 })
    expect(low.settings).toMatchObject({ mode: 'auto', intervalMinutes: 5, repository: 'T-tang-tao/dsh-workbench' })
    expect(low.repositorySource).toBe('derived')
    const high = await target.setIssuesSettings({ projectId: 'p', intervalMinutes: 1440 })
    expect(high.settings.intervalMinutes).toBe(1440)
    expect(high.settings.mode).toBe('auto')
  })

  it('keeps only the newest 500 external keys and clears the previous run on repository change', async () => {
    const { manager } = setup()
    await manager.record('ws', 'p', { keys: Array.from({ length: 501 }, (_, index) => `github:o/r#${index}`), imported: 501, skipped: 0 })
    const recorded = manager.get('ws', 'p')
    expect(recorded.importedExternalIds).toHaveLength(500)
    expect(recorded.importedExternalIds[0]).toBe('github:o/r#1')
    expect(recorded.lastSyncAt).not.toBe('')
    await manager.patch('ws', 'p', { repository: 'other/repo' })
    const changed = manager.get('ws', 'p')
    expect(changed.repository).toBe('other/repo')
    expect(changed.lastSyncAt).toBe('')
    expect(changed.imported).toBe(0)
    expect(changed.importedExternalIds).toHaveLength(500)
  })

  it('derives owner/repo from https and ssh remotes', () => {
    expect(repositoryFromRemote('https://github.com/T-tang-tao/dsh-workbench.git')).toBe('T-tang-tao/dsh-workbench')
    expect(repositoryFromRemote('git@github.com:T-tang-tao/dsh-workbench.git')).toBe('T-tang-tao/dsh-workbench')
    expect(repositoryFromRemote('https://gitlab.com/a/b.git')).toBe('')
  })
})

describe('gh issue list', () => {
  it('parses JSON issues and rejects malformed output', () => {
    const issues = parseGhIssues(JSON.stringify([issue(12, '修复 runner')]))
    expect(issues[0]).toMatchObject({ number: 12, title: '修复 runner', labels: ['bug'], author: 'alice', url: 'https://github.com/T-tang-tao/dsh-workbench/issues/12' })
    expect(() => parseGhIssues('not json')).toThrow('无法解析')
    expect(() => parseGhIssues('{}')).toThrow('不是 Issue 数组')
    expect(() => parseGhIssues('[{"title":"x"}]')).toThrow('缺少有效编号')
    expect(ghIssueListArgs('o/r', ['bug', 'ui'])).toEqual([
      'issue', 'list', '--repo', 'o/r', '--state', 'open', '--limit', '50',
      '--json', 'number,title,body,labels,url,author,createdAt', '--label', 'bug', '--label', 'ui',
    ])
  })

  it('imports each external key once and counts repeats as skipped', async () => {
    const { manager } = setup()
    const { target, writes } = service(manager)
    await target.setIssuesSettings({ projectId: 'p', mode: 'manual' })
    respond(JSON.stringify([issue(7, '第一'), issue(8, '第二')]))
    const first = await target.syncIssues('p')
    expect(first).toMatchObject({ imported: 2, skipped: 0, repositorySource: 'derived' })
    expect(first.settings.repository).toBe('T-tang-tao/dsh-workbench')
    expect(writes.map(row => row.title)).toEqual(['[#7] 第一', '[#8] 第二'])
    expect(writes[0]!.description).toContain('https://github.com/T-tang-tao/dsh-workbench/issues/7')
    expect(writes[0]!.source).toBe('GitHub T-tang-tao/dsh-workbench#7')
    expect(first.lastSyncAt).toBeTruthy()
    // 调用参数是 gh issue list --json；shell:false、20 秒超时由 runGh 固定。
    const call = gh.mock.calls[0]!
    expect(call[1]).toEqual(ghIssueListArgs('T-tang-tao/dsh-workbench'))
    expect(call[2]).toMatchObject({ shell: false, timeout: 20_000 })
    const second = await target.syncIssues('p')
    expect(second).toMatchObject({ imported: 0, skipped: 2 })
    expect(writes).toHaveLength(2)
    expect(issueExternalKey('T-tang-tao/dsh-workbench', 7)).toBe('github:t-tang-tao/dsh-workbench#7')
  })

  it('replays a durable import when the Host settings receipt is lost and repository case changes', async () => {
    const { manager } = setup()
    const { target, writes } = service(manager)
    await target.setIssuesSettings({ projectId: 'p', mode: 'manual' })
    respond(JSON.stringify([issue(7, 'first')]))
    vi.spyOn(manager, 'record').mockRejectedValueOnce(new Error('synthetic settings receipt lost'))
    await expect(target.syncIssues('p')).rejects.toThrow(/synthetic settings receipt lost/)
    expect(writes).toHaveLength(1)
    await target.setIssuesSettings({ projectId: 'p', repository: 'T-TANG-TAO/DSH-WORKBENCH' })
    const replay = await target.syncIssues('p')
    expect(replay).toMatchObject({ imported: 0, skipped: 1 })
    expect(writes).toHaveLength(1)
  })

  it('rejects a GitHub issue from another repository before creating feedback', async () => {
    const { manager } = setup()
    const { target, writes } = service(manager)
    await target.setIssuesSettings({ projectId: 'p', mode: 'manual' })
    respond(JSON.stringify([{ ...issue(7), url: 'https://github.com/other/repo/issues/7' }]))
    const result = await target.syncIssues('p')
    expect(result.lastError).toContain('来源仓库或编号不一致')
    expect(writes).toHaveLength(0)
  })

  it('refuses an explicit sync while the mode is off', async () => {
    const { manager } = setup()
    const { target, writes } = service(manager)
    const view = await target.syncIssues('p')
    expect(view.imported).toBe(0)
    expect(view.lastError).toBe('Issues 同步已关闭：请先把同步模式改为手动或自动。')
    expect(writes).toHaveLength(0)
  })

  it('records gh failures in lastError without throwing or advancing lastSyncAt', async () => {
    const { manager, data } = setup()
    const { target } = service(manager)
    await target.setIssuesSettings({ projectId: 'p', mode: 'manual' })
    fail(Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' }))
    const view = await target.syncIssues('p')
    expect(view.imported).toBe(0)
    expect(view.skipped).toBe(0)
    expect(view.lastError).toContain('gh 未安装或未登录')
    expect(view.lastSyncAt).toBeUndefined()
    const record = [...data.values()][0]!
    expect(record.lastError).toContain('gh 未安装或未登录')
    expect(record.lastSyncAt).toBe('')
    expect(record.lastAttemptAt).not.toBe('')
    // 失败后设置仍可读，页面据 lastError 展示原因。
    const settings = await target.issuesSettings('p')
    expect(settings.settings.mode).toBe('manual')
    expect(settings.lastError).toContain('gh 未安装或未登录')
  })
})
