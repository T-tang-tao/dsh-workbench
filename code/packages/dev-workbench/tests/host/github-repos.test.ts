import { describe, expect, it } from 'vitest'
import {
  GithubRepositoryService, normalizeRepositoryInput, parseRepositoryList,
} from '../../src/host/github-repos.ts'

const runnerWith = (...runs: { code: number; stdout: string; stderr?: string }[]) => {
  let index = 0
  return async () => runs[Math.min(index++, runs.length - 1)]
}

describe('github repositories', () => {
  it('normalizes https, ssh and owner/repo forms', () => {
    expect(normalizeRepositoryInput('https://github.com/acme/order-api.git')).toBe('acme/order-api')
    expect(normalizeRepositoryInput('git@github.com:acme/order-api.git')).toBe('acme/order-api')
    expect(normalizeRepositoryInput('acme/order-api')).toBe('acme/order-api')
    expect(normalizeRepositoryInput('https://gitlab.com/acme/order-api')).toBeUndefined()
  })

  it('reports gh missing instead of an empty list', async () => {
    const service = new GithubRepositoryService(runnerWith({ code: 1, stdout: '', stderr: 'ENOENT' }))
    const result = await service.list()
    expect(result.repositories).toEqual([])
    expect(result.error).toContain('gh')
  })

  it('parses repository json and sorts by updatedAt desc', async () => {
    const listed = JSON.stringify([
      { nameWithOwner: 'acme/b', description: '', isPrivate: true, updatedAt: '2026-01-01T00:00:00Z' },
      { nameWithOwner: 'acme/a', description: 'A', isPrivate: false, updatedAt: '2026-02-01T00:00:00Z' },
    ])
    const service = new GithubRepositoryService(runnerWith(
      { code: 0, stdout: 'Logged in to github.com' },
      { code: 0, stdout: listed },
    ))
    const result = await service.list()
    expect(result.repositories.map(item => item.nameWithOwner)).toEqual(['acme/a', 'acme/b'])
  })

  it('retries the same read-only repository list once after a GraphQL EOF', async () => {
    const calls: { args: string[]; timeoutMs?: number }[] = []
    const runs = [
      { code: 0, stdout: '', stderr: '' },
      { code: 1, stdout: '', stderr: 'Post "https://api.github.com/graphql": EOF' },
      { code: 0, stdout: '[{"nameWithOwner":"acme/a"}]', stderr: '' },
    ]
    const service = new GithubRepositoryService(async (args, timeoutMs) => {
      calls.push({ args, timeoutMs })
      return runs[calls.length - 1]
    })
    const result = await service.list(42)
    expect(result.error).toBe('')
    expect(result.repositories.map(item => item.nameWithOwner)).toEqual(['acme/a'])
    expect(calls).toHaveLength(3)
    expect(calls[2].args).toEqual(calls[1].args)
    expect(calls[2].timeoutMs).toBe(10_000)
  })

  it('stops after one retry when GraphQL EOF persists', async () => {
    let calls = 0
    const service = new GithubRepositoryService(async () => {
      calls++
      return calls === 1 ? { code: 0, stdout: '', stderr: '' } :
        { code: 1, stdout: '', stderr: 'Post "https://api.github.com/graphql": EOF' }
    })
    const result = await service.list()
    expect(result.repositories).toEqual([])
    expect(result.error).toContain('EOF')
    expect(calls).toBe(3)
  })

  it.each(['HTTP 401 Unauthorized', 'HTTP 403 Forbidden', 'HTTP 429 rate limit exceeded', 'invalid JSON'])('does not retry non-transport errors: %s', async (stderr) => {
    let calls = 0
    const service = new GithubRepositoryService(async () => {
      calls++
      return calls === 1 ? { code: 0, stdout: '', stderr: '' } : { code: 1, stdout: '', stderr }
    })
    const result = await service.list()
    expect(result.error).toContain(stderr)
    expect(calls).toBe(2)
  })

  it('rejects malformed json loudly', () => {
    expect(() => parseRepositoryList('not-json')).toThrow('无法解析')
  })
})
