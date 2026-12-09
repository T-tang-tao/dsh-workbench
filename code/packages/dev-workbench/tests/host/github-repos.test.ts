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

  it('rejects malformed json loudly', () => {
    expect(() => parseRepositoryList('not-json')).toThrow('无法解析')
  })
})
