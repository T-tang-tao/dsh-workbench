import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { normalizeAuditScope, readAuditSource } from '../../src/superagent/host/technical-audit.ts'
import { resolveWorkflowRoute } from '../../src/superagent/host/workflow-route.ts'

const input = { paths: ['src/main.ts'], dimensions: ['模块边界'], timeboxMinutes: 15 }

describe('只读审计范围与证据', () => {
  it('uses only explicit audit kind and rejects invalid scopes', () => {
    expect(resolveWorkflowRoute('technical-audit').stages).toEqual(['analysis'])
    expect(resolveWorkflowRoute('全面技术审计').level).toBe('full-project')
    expect(() => normalizeAuditScope(undefined)).toThrow('时间盒')
    for (const path of ['../other.ts', '/abs.ts', 'C:/outside.ts', 'src/.env', 'src\\bad.ts']) {
      expect(() => normalizeAuditScope({ ...input, paths: [path] })).toThrow('相对路径')
    }
  })

  it('only reads declared files and does not follow a symlink out of scope', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'sa-audit-'))
    try {
      const root = join(temp, 'project')
      await mkdir(join(root, 'src'), { recursive: true })
      await writeFile(join(root, 'src', 'main.ts'), 'export const main = 42\n')
      await writeFile(join(temp, 'outside.ts'), 'export const outside = true\n')
      await symlink(join(temp, 'outside.ts'), join(root, 'src', 'linked.ts'), 'file').catch(error => {
        if (process.platform !== 'win32' || (error as NodeJS.ErrnoException).code !== 'EPERM') throw error
      })
      const scope = normalizeAuditScope({ ...input, paths: [...input.paths, 'src/linked.ts'] })
      expect(await readAuditSource(root, scope, 'src/main.ts')).toMatchObject({
        text: 'export const main = 42\n',
        locator: expect.stringMatching(/^src\/main\.ts@sha256:[a-f0-9]{64}$/),
      })
      await expect(readAuditSource(root, scope, 'outside.ts')).rejects.toThrow('范围')
      await expect(readAuditSource(root, scope, 'src/linked.ts')).rejects.toThrow()
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  })
})
