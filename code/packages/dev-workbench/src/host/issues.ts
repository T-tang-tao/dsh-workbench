/**
 * GitHub Issues 同步：项目级设置、`gh issue list` 拉取、外部键去重。
 *
 * 只读拉取并写入反馈台账；不接 webhook、不自动建单、不改需求状态。
 * 失败一律抛出可读错误，由调用方写入 `lastError` 并原样返回页面，不吞掉。
 */
import { execFile } from 'node:child_process'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'
import type { IssuesMode, IssuesSettings, IssuesSettingsPatch } from '../shared/api.ts'

export const ISSUES_MODES: readonly IssuesMode[] = ['off', 'manual', 'auto']
export const DEFAULT_INTERVAL_MINUTES = 30
export const MIN_INTERVAL_MINUTES = 5
export const MAX_INTERVAL_MINUTES = 1440
export const MAX_LABELS = 20
export const MAX_LABEL_LENGTH = 50
/** 外部键只保留最近 500 条；超出按 FIFO 裁剪，旧 Issue 可能被再次导入（页面已说明）。 */
export const MAX_IMPORTED_IDS = 500
export const GH_TIMEOUT_MS = 20_000
export const GH_OUTPUT_LIMIT = 2 * 1024 * 1024
export const GH_ISSUE_JSON_FIELDS = 'number,title,body,labels,url,author,createdAt'
export const GH_ISSUE_LIMIT = 50
const MAX_TITLE_LENGTH = 200
const MAX_DESCRIPTION_LENGTH = 600

export const issuesSettingsSchema = z.object({
  workspaceRoot: z.string(),
  projectId: z.string(),
  mode: z.enum(['off', 'manual', 'auto']),
  intervalMinutes: z.number(),
  labels: z.array(z.string()),
  repository: z.string(),
  importedExternalIds: z.array(z.string()),
  lastSyncAt: z.string(),
  lastAttemptAt: z.string(),
  lastError: z.string(),
  imported: z.number(),
  skipped: z.number(),
})

export type StoredIssuesSettings = z.infer<typeof issuesSettingsSchema>
export type IssuesSettingsRecord = StoredIssuesSettings

export const issuesSettingsDomain = defineDomain({name:'dev_workbench_issue_syncs',version:1,tables:{settings:domainTable(issuesSettingsSchema)}})

export interface IssuesSettingsStore {
  entries(): Iterable<[string, StoredIssuesSettings]>
  put(key: string, value: StoredIssuesSettings): Promise<unknown>
}

const storeKey = (workspaceRoot: string, projectId: string): string => JSON.stringify([workspaceRoot, projectId])

export function emptyIssuesSettings(workspaceRoot: string, projectId: string): StoredIssuesSettings {
  return {
    workspaceRoot, projectId, mode: 'off', intervalMinutes: DEFAULT_INTERVAL_MINUTES,
    labels: [], repository: '', importedExternalIds: [],
    lastSyncAt: '', lastAttemptAt: '', lastError: '', imported: 0, skipped: 0,
  }
}

export function issuesSettingsOf(record: StoredIssuesSettings): IssuesSettings {
  return {mode: record.mode, intervalMinutes: record.intervalMinutes, labels: [...record.labels], repository: record.repository}
}

/** 从远端 URL 推导 owner/repo；支持 https、ssh 与带 .git 后缀的写法，推不出返回空串。 */
export function repositoryFromRemote(url: string): string {
  const value = String(url ?? '').trim()
  if (!value) return ''
  const match = /github\.com[:/]+([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:[/#?]|$)/i.exec(value)
  return match ? `${match[1]}/${match[2]}` : ''
}

/** 接受 owner/repo 或 GitHub URL；空串表示「未配置」，交给项目仓库推导。 */
export function normalizeRepository(value: string): string {
  const raw = String(value ?? '').trim()
  if (!raw) return ''
  const repository = /github\.com[:/]/i.test(raw) || /^[a-z]+:\/\//i.test(raw) ? repositoryFromRemote(raw) : raw.replace(/\.git$/i, '')
  if (!repository) throw new Error('GitHub 仓库格式必须是 owner/repo 或 https://github.com/owner/repo 形式。')
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) throw new Error('GitHub 仓库格式必须是 owner/repo（例如 T-tang-tao/dsh-workbench）。')
  if (repository.length > 200) throw new Error('GitHub 仓库名过长，最多 200 个字符。')
  return repository
}

function normalizeMode(value: unknown): IssuesMode {
  if (value === 'off' || value === 'manual' || value === 'auto') return value
  throw new Error('Issues 同步模式必须是 off / manual / auto 之一。')
}

function normalizeInterval(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < MIN_INTERVAL_MINUTES || value > MAX_INTERVAL_MINUTES) {
    throw new Error(`自动同步间隔必须是 ${MIN_INTERVAL_MINUTES}–${MAX_INTERVAL_MINUTES} 之间的整数分钟，收到 ${String(value)}。`)
  }
  return value
}

function normalizeLabels(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Error('label 过滤必须是一个字符串数组。')
  const labels: string[] = []
  for (const raw of value) {
    if (typeof raw !== 'string') throw new Error('label 过滤必须是一个字符串数组。')
    const label = raw.trim()
    if (!label) continue
    if (label.length > MAX_LABEL_LENGTH) throw new Error(`单个 label 最多 ${MAX_LABEL_LENGTH} 个字符，收到 ${label.length} 个。`)
    if (!labels.includes(label)) labels.push(label)
  }
  if (labels.length > MAX_LABELS) throw new Error(`最多配置 ${MAX_LABELS} 个 label，收到 ${labels.length} 个。`)
  return labels
}

export interface SyncOutcome {
  keys?: string[]
  imported: number
  skipped: number
  error?: string
}

export class IssuesSettingsManager {
  private queue: Promise<unknown> = Promise.resolve()
  constructor(private readonly store: IssuesSettingsStore) {}
  private serial<T>(action: () => Promise<T>): Promise<T> {
    const result = this.queue.then(action)
    this.queue = result.catch(() => {})
    return result
  }
  entries(): StoredIssuesSettings[] { return [...this.store.entries()].map(([, value]) => value) }
  get(workspaceRoot: string, projectId: string): StoredIssuesSettings {
    for (const [, value] of this.store.entries()) {
      if (value.workspaceRoot === workspaceRoot && value.projectId === projectId) return value
    }
    return emptyIssuesSettings(workspaceRoot, projectId)
  }
  hasImported(workspaceRoot: string, projectId: string, externalId: string): boolean {
    return this.get(workspaceRoot, projectId).importedExternalIds.includes(externalId)
  }
  /** 只改传入字段；仓库变化时清掉上一次同步结果（它属于旧仓库），去重键保留。 */
  patch(workspaceRoot: string, projectId: string, patch: IssuesSettingsPatch): Promise<StoredIssuesSettings> {
    return this.serial(async() => {
      const current = this.get(workspaceRoot, projectId)
      const next: StoredIssuesSettings = {...current, labels: [...current.labels], importedExternalIds: [...current.importedExternalIds]}
      if (patch.mode !== undefined) next.mode = normalizeMode(patch.mode)
      if (patch.intervalMinutes !== undefined) next.intervalMinutes = normalizeInterval(patch.intervalMinutes)
      if (patch.labels !== undefined) next.labels = normalizeLabels(patch.labels)
      if (patch.repository !== undefined) {
        const repository = normalizeRepository(patch.repository)
        if (repository !== current.repository) {
          next.repository = repository
          next.lastSyncAt = ''; next.lastAttemptAt = ''; next.lastError = ''; next.imported = 0; next.skipped = 0
        }
      }
      await this.store.put(storeKey(workspaceRoot, projectId), next)
      return next
    })
  }
  /** 记录一次同步：失败时只写 lastError/lastAttemptAt，lastSyncAt 不前进，导入计数只统计真实写入。 */
  record(workspaceRoot: string, projectId: string, outcome: SyncOutcome): Promise<StoredIssuesSettings> {
    return this.serial(async() => {
      const current = this.get(workspaceRoot, projectId)
      const merged = [...current.importedExternalIds]
      for (const key of outcome.keys ?? []) if (!merged.includes(key)) merged.push(key)
      const recorded: StoredIssuesSettings = {
        ...current,
        labels: [...current.labels],
        importedExternalIds: merged.slice(Math.max(0, merged.length - MAX_IMPORTED_IDS)),
        lastAttemptAt: new Date().toISOString(),
        imported: Math.max(0, Math.trunc(outcome.imported)),
        skipped: Math.max(0, Math.trunc(outcome.skipped)),
        lastError: outcome.error ?? '',
      }
      if (!outcome.error) recorded.lastSyncAt = recorded.lastAttemptAt
      await this.store.put(storeKey(workspaceRoot, projectId), recorded)
      return recorded
    })
  }
}

export interface GhIssue {
  number: number
  title: string
  body: string
  labels: string[]
  url: string
  author: string
  createdAt: string
}

export type GhRunner = (args: string[]) => Promise<string>

export function ghIssueListArgs(repository: string, labels: readonly string[] = []): string[] {
  const args = ['issue', 'list', '--repo', repository, '--state', 'open', '--limit', String(GH_ISSUE_LIMIT), '--json', GH_ISSUE_JSON_FIELDS]
  for (const label of labels) args.push('--label', label)
  return args
}

function textOf(value: unknown): string { return typeof value === 'string' ? value : '' }

function describeGhFailure(error: NodeJS.ErrnoException & {stderr?: string; killed?: boolean}, stderr: string): string {
  const detail = (stderr || error.stderr || '').trim() || error.message
  if (error.code === 'ENOENT') return 'gh 未安装或未登录：未找到 gh 命令，请先安装 GitHub CLI 并执行 gh auth login。'
  if (error.killed || error.code === 'ETIMEDOUT') return `gh 未安装或未登录：gh issue list 超过 ${GH_TIMEOUT_MS / 1000} 秒被终止，请检查网络或代理后重试。`
  if (/auth|login|logged|401|403|token/i.test(detail)) return `gh 未安装或未登录：${detail}`
  if (/could not resolve|404|not found|repository/i.test(detail)) return `gh 无法访问仓库：${detail}`
  return `gh 同步失败：${detail}`
}

/** 默认执行器：shell:false、20 秒超时、2 MiB 输出上限；Windows 下同样不经过 shell。 */
export const runGh: GhRunner = args => new Promise<string>((resolve, reject) => {
  execFile('gh', args, {shell:false, timeout:GH_TIMEOUT_MS, maxBuffer:GH_OUTPUT_LIMIT, windowsHide:true, encoding:'utf8'}, (error, stdout, stderr) => {
    if (error) { reject(new Error(describeGhFailure(error as NodeJS.ErrnoException, stderr))); return }
    resolve(stdout)
  })
})

/** 解析 `gh issue list --json` 输出；结构不符时抛可读错误，不返回半份结果。 */
export function parseGhIssues(text: string): GhIssue[] {
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { throw new Error('gh 返回的 JSON 无法解析，请确认 gh 版本支持 --json 输出。') }
  if (!Array.isArray(parsed)) throw new Error('gh 返回的 JSON 不是 Issue 数组，已放弃本次同步。')
  return parsed.map((raw, index) => {
    if (!raw || typeof raw !== 'object') throw new Error(`gh 返回的第 ${index + 1} 条 Issue 不是对象，已放弃本次同步。`)
    const item = raw as Record<string, unknown>
    const number = item.number
    if (typeof number !== 'number' || !Number.isSafeInteger(number) || number <= 0) throw new Error(`gh 返回的第 ${index + 1} 条 Issue 缺少有效编号，已放弃本次同步。`)
    const labels = Array.isArray(item.labels)
      ? item.labels.map(label => label && typeof label === 'object' ? textOf((label as {name?: unknown}).name) : textOf(label)).filter(Boolean)
      : []
    const author = item.author && typeof item.author === 'object' ? textOf((item.author as {login?: unknown}).login) : textOf(item.author)
    return {number, title: textOf(item.title), body: textOf(item.body), labels, url: textOf(item.url), author, createdAt: textOf(item.createdAt)}
  })
}

export async function listGitHubIssues(repository: string, labels: readonly string[] = [], runner: GhRunner = runGh): Promise<GhIssue[]> {
  const output = await runner(ghIssueListArgs(repository, labels))
  return parseGhIssues(output)
}

export function issueExternalKey(repository: string, number: number): string { return `github:${repository.toLowerCase()}#${number}` }

export function issueKeyFromFeedback(row: { externalKey?: string; source?: string }): string | undefined {
  const key = typeof row.externalKey === 'string' ? /^github:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#([1-9][0-9]*)$/i.exec(row.externalKey.trim()) : undefined
  if (row.externalKey && !key) return undefined
  const legacy = !key && typeof row.source === 'string' ? /^GitHub ([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#([1-9][0-9]*)$/i.exec(row.source.trim()) : undefined
  const match = key || legacy
  return match ? `github:${match[1].toLowerCase()}#${match[2]}` : undefined
}

export function issueBelongsToRepository(issue: GhIssue, repository: string): boolean {
  try {
    const url = new URL(issue.url)
    return url.protocol === 'https:' && url.hostname === 'github.com' && !url.username && !url.password
      && url.pathname.toLowerCase() === '/' + repository.toLowerCase() + '/issues/' + issue.number
  } catch { return false }
}

export function issueTitle(issue: GhIssue): string {
  const title = issue.title.replace(/\s+/g, ' ').trim() || `GitHub Issue #${issue.number}`
  const clipped = title.length > MAX_TITLE_LENGTH ? `${title.slice(0, MAX_TITLE_LENGTH - 1)}…` : title
  return `[#${issue.number}] ${clipped}`
}

/** 描述 = 正文首段 + issue URL；正文为空时明确说明，不伪造内容。 */
export function issueDescription(issue: GhIssue): string {
  const paragraph = (issue.body || '').replace(/\r\n/g, '\n').split(/\n\s*\n/)[0].replace(/\s+/g, ' ').trim()
  const clipped = paragraph.length > MAX_DESCRIPTION_LENGTH ? `${paragraph.slice(0, MAX_DESCRIPTION_LENGTH)}…` : paragraph
  const lines = [clipped || `GitHub Issue #${issue.number} 没有正文。`]
  if (issue.url.trim()) lines.push('', issue.url.trim())
  return lines.join('\n')
}

export function issueSource(repository: string, number: number): string { return `GitHub ${repository}#${number}` }
