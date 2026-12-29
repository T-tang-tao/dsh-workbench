/**
 * GitHub 仓库只读探测：只认本机 `gh` 登录态，不引入 OAuth，也不保存任何令牌。
 *
 * 未安装、未登录、超时、输出不可解析都返回可读原因，不静默给空列表。
 */
import { execFile } from 'node:child_process'
import type { GithubRepository, GithubRepositoryList } from '../shared/api.ts'

export type GithubRunner = (
  args: string[],
  timeoutMs?: number,
) => Promise<{ code: number; stdout: string; stderr: string }>

const GITHUB_PREFIX = /^(?:https?:\/\/|ssh:\/\/)?(?:[^@/]+@)?github\.com[:/]/i
const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/

/** Exact observed transient GraphQL transport error, not auth or TLS failures. */
export function isGithubGraphqlEof(stderr: string): boolean {
  return /^Post "https:\/\/api\.github\.com\/graphql": EOF$/i.test(stderr.trim())
}

/** 把 https / ssh / owner/repo 三种写法归一化为 owner/repo；非 GitHub 返回 undefined。 */
export function normalizeRepositoryInput(raw: string): string | undefined {
  const text = raw.trim()
  if (!text) return undefined
  const short = text.replace(/\.git$/i, '')
  if (REPOSITORY.test(short)) return short
  if (!GITHUB_PREFIX.test(text)) return undefined
  const match = /github\.com[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(text)
  return match ? `${match[1]}/${match[2]}` : undefined
}

/** 解析 `gh repo list --json`；坏 JSON 直接报错，避免把失败伪装成空列表。 */
export function parseRepositoryList(raw: string): GithubRepository[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw || '[]')
  } catch {
    throw new Error('gh 返回的仓库列表无法解析，请确认 gh 版本支持 --json 输出')
  }
  if (!Array.isArray(parsed)) throw new Error('gh 返回的仓库列表不是数组')
  const repositories: GithubRepository[] = []
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue
    const value = item as Record<string, unknown>
    const nameWithOwner = String(value.nameWithOwner ?? '')
    if (!REPOSITORY.test(nameWithOwner)) continue
    repositories.push({
      nameWithOwner,
      description: String(value.description ?? ''),
      isPrivate: value.isPrivate === true,
      updatedAt: String(value.updatedAt ?? ''),
    })
  }
  return repositories.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
}

function defaultRunner(
  args: string[],
  timeoutMs = 30_000,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise(resolve => {
    execFile(
      'gh', args,
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' },
      (error, stdout, stderr) => {
        const raw = error as (Error & { code?: number | string }) | null
        resolve({
          code: raw ? (typeof raw.code === 'number' ? raw.code : 1) : 0,
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? ''),
        })
      },
    )
  })
}

export class GithubRepositoryService {
  constructor(private readonly runner: GithubRunner = defaultRunner) {}

  private failure(result: { code: number; stderr: string }): string {
    const detail = (result.stderr || '').trim()
    if (/ENOENT|not recognized|未找到/i.test(detail)) {
      return 'gh 未安装：请先安装 GitHub CLI 并执行 gh auth login'
    }
    if (/auth|login|logged|401|403/i.test(detail)) return `gh 未登录或无权限：${detail}`
    if (/not found|404/i.test(detail)) return `GitHub 仓库不可访问：${detail}`
    return `gh 执行失败：${detail || '未知错误'}`
  }

  async list(limit = 100): Promise<GithubRepositoryList> {
    const bounded = Math.max(1, Math.min(100, Math.trunc(limit)))
    const auth = await this.runner(['auth', 'status'])
    if (auth.code !== 0) return { repositories: [], error: this.failure(auth) }
    const args = [
      'repo', 'list', '--limit', String(bounded),
      '--json', 'nameWithOwner,description,isPrivate,updatedAt',
    ]
    let listed = await this.runner(args)
    // A read-only GraphQL request can lose its connection transiently. Retry
    // once with the same gh login/network configuration and a shorter timeout.
    if (listed.code !== 0 && isGithubGraphqlEof(listed.stderr)) {
      listed = await this.runner(args, 10_000)
    }
    if (listed.code !== 0) return { repositories: [], error: this.failure(listed) }
    try {
      return { repositories: parseRepositoryList(listed.stdout), error: '' }
    } catch (error) {
      return { repositories: [], error: (error as Error).message }
    }
  }

  async inspect(
    raw: string,
  ): Promise<GithubRepository & { url: string; defaultBranch: string }> {
    const nameWithOwner = normalizeRepositoryInput(raw)
    if (!nameWithOwner) throw new Error('只支持 github.com 仓库地址或 owner/repo 写法')
    const viewed = await this.runner([
      'repo', 'view', nameWithOwner,
      '--json', 'nameWithOwner,description,isPrivate,updatedAt,url,defaultBranchRef',
    ])
    if (viewed.code !== 0) throw new Error(this.failure(viewed))
    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(viewed.stdout) as Record<string, unknown>
    } catch {
      throw new Error('gh 返回的仓库信息无法解析')
    }
    const ref = parsed.defaultBranchRef as Record<string, unknown> | undefined
    return {
      nameWithOwner,
      description: String(parsed.description ?? ''),
      isPrivate: parsed.isPrivate === true,
      updatedAt: String(parsed.updatedAt ?? ''),
      url: String(parsed.url ?? ''),
      defaultBranch: String(ref?.name ?? ''),
    }
  }
}
