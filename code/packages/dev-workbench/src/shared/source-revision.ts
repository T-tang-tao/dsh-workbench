import { execFile } from 'node:child_process'
import { lstat, open, readdir, realpath } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { dirname, isAbsolute, join, relative } from 'node:path'

export interface RunSourceLocation { checkoutPath: string; projectRoot: string; verify?: () => Promise<boolean> }
/** Wire shape stays additive for legacy Git records. The Host validates the
 * exclusive identity at the boundary; Typert cannot project an optional-discriminator union
 * into DSH's supported Tool schema subset. */
export interface SourceRevision {
  root: string
  kind?: 'git' | 'directory'
  commit?: string
  digest?: string
}
type VerifiedSourceRevision =
  | { root: string; commit: string; kind?: 'git' }
  | { root: string; kind: 'directory'; digest: string }

// Keep legacy Git storage records readable; validate authoritative identity at use.
export const sourceRevisionSchema = z.object({
  root: z.string(), kind: z.enum(['git', 'directory']).optional(),
  commit: z.string().optional(), digest: z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).superRefine((value, ctx) => {
  if (value.kind === 'directory' ? !value.digest || value.commit !== undefined : value.commit === undefined || value.digest !== undefined) {
    ctx.addIssue({ code: 'custom', message: 'Source revision must contain exactly one matching identity' })
  }
})
const FULL_SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/

export function readSourceRevision(value: unknown): VerifiedSourceRevision | undefined {
  // No opposite-kind undefined/never fields in generated Tool JSON Schemas:
  // DSH's pinned runtime rejects their unsupported schema nodes.
  if (value && typeof value === 'object' && 'commit' in value && 'digest' in value) return undefined
  const parsed = sourceRevisionSchema.safeParse(value)
  if (!parsed.success || !parsed.data.root) return undefined
  const revision = parsed.data
  if (revision.kind === 'directory' && revision.digest) return { root: revision.root, kind: 'directory', digest: revision.digest }
  return revision.commit && FULL_SHA.test(revision.commit) ? { root: revision.root, commit: revision.commit, ...(revision.kind === 'git' ? { kind: 'git' as const } : {}) } : undefined
}

export function sameSourceRevision(left: SourceRevision | undefined, right: SourceRevision | undefined): boolean {
  const a = readSourceRevision(left), b = readSourceRevision(right)
  if (!a || !b || a.root !== b.root) return false
  return a.kind === 'directory'
    ? b.kind === 'directory' && a.digest === b.digest
    : b.kind !== 'directory' && a.commit === b.commit
}

const MAX_FILES = 4096
const MAX_BYTES = 128 * 1024 * 1024
const MAX_SNAPSHOT_MS = 5000

async function hasGitMarker(root: string): Promise<boolean> {
  for (let path = root;; path = dirname(path)) {
    try { await lstat(join(path, '.git')); return true }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
    if (dirname(path) === path) return false
  }
}

/** No silent exclusions: generated output or edits during the formal run invalidate
 * the snapshot. Links, nested repositories and unbounded trees fail closed. */
async function directoryRevision(root: string): Promise<VerifiedSourceRevision | undefined> {
  const start = Date.now(), entries: [string, string][] = []
  let bytes = 0, visited = 0
  const checkBudget = () => {
    if (visited > MAX_FILES || bytes > MAX_BYTES || Date.now() - start > MAX_SNAPSHOT_MS) throw new Error('Directory source snapshot budget exceeded')
  }
  const walk = async (dir: string, pathPrefix = ''): Promise<void> => {
    if (relative(root, await realpath(dir)) !== relative(root, dir)) throw new Error('Directory source link rejected')
    const names = (await readdir(dir)).sort()
    for (const name of names) {
      visited++
      checkBudget()
      if (name.toLowerCase() === '.git') throw new Error('Nested Git source rejected')
      const path = join(dir, name), logical = pathPrefix + name
      const before = await lstat(path)
      if (before.isSymbolicLink()) throw new Error('Directory source link rejected')
      if (before.isDirectory()) { entries.push([logical + '/', 'directory']); await walk(path, logical + '/'); continue }
      if (!before.isFile() || before.size > MAX_BYTES - bytes) throw new Error('Unsupported directory source entry')
      if (relative(path, await realpath(path)) !== '') throw new Error('Directory source link rejected')
      const handle = await open(path, 'r')
      const hash = createHash('sha256')
      let read = 0
      try {
        const opened = await handle.stat()
        if (opened.ino !== before.ino || opened.dev !== before.dev || opened.size !== before.size) throw new Error('Directory source changed')
        const buffer = Buffer.allocUnsafe(64 * 1024)
        for (;;) {
          const { bytesRead } = await handle.read(buffer, 0, buffer.length, null)
          if (!bytesRead) break
          read += bytesRead; bytes += bytesRead
          checkBudget()
          if (read > before.size) throw new Error('Directory source changed')
          hash.update(buffer.subarray(0, bytesRead))
        }
        const after = await handle.stat(), current = await lstat(path)
        if (read !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs
          || current.ino !== before.ino || current.dev !== before.dev || current.isSymbolicLink()) throw new Error('Directory source changed')
      } finally { await handle.close() }
      entries.push([logical, hash.digest('hex')])
    }
    if (JSON.stringify(names) !== JSON.stringify((await readdir(dir)).sort())) throw new Error('Directory source listing changed')
  }
  await walk(root)
  if (!entries.some(([, digest]) => digest !== 'directory') || await hasGitMarker(root)) return undefined
  return { root, kind: 'directory', digest: createHash('sha256').update(JSON.stringify(entries)).digest('hex') }
}

function git(cwd: string, args: string[]): Promise<string | undefined> {
  return new Promise(resolve => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_')))
    execFile('git', ['--no-optional-locks', '-C', cwd, ...args], { cwd, env, timeout: 4000, windowsHide: true, maxBuffer: 512 * 1024 }, (error, stdout) => {
      resolve(error ? undefined : String(stdout).trim())
    })
  })
}

/** Read-only boundary: accept only the declared checkout or the registered monorepo root, never an ancestor workspace repo. */
export async function sourceRevision(location: RunSourceLocation | undefined): Promise<VerifiedSourceRevision | undefined> {
  if (!location || !isAbsolute(location.checkoutPath) || !isAbsolute(location.projectRoot)) return undefined
  try {
    if (location.verify && !await location.verify()) return undefined
    const checkout = await realpath(location.checkoutPath)
    const projectRoot = await realpath(location.projectRoot)
    const top = await git(checkout, ['rev-parse', '--show-toplevel'])
    if (!top) {
      // A broken or dirty Git checkout must never fall through to directory mode.
      if (await hasGitMarker(checkout)) return undefined
      const result = await directoryRevision(checkout)
      return !location.verify || await location.verify() ? result : undefined
    }
    if (!isAbsolute(top)) return undefined
    const root = await realpath(top)
    if (relative(root, checkout) !== '' && relative(root, projectRoot) !== '') return undefined
    const commit = await git(root, ['rev-parse', '--verify', 'HEAD^{commit}'])
    if (!commit || !FULL_SHA.test(commit)) return undefined
    if (await git(root, ['status', '--porcelain=v1', '--untracked-files=normal']) !== '') return undefined
    return await git(root, ['rev-parse', '--verify', 'HEAD^{commit}']) === commit && (!location.verify || await location.verify()) ? { root, commit } : undefined
  } catch {
    return undefined
  }
}
