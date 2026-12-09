import { execFile } from 'node:child_process'
import { realpath } from 'node:fs/promises'
import { isAbsolute, relative } from 'node:path'

export interface RunSourceLocation { checkoutPath: string; projectRoot: string }
export interface SourceRevision { root: string; commit: string }
const FULL_SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/

function git(cwd: string, args: string[]): Promise<string | undefined> {
  return new Promise(resolve => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_')))
    execFile('git', ['--no-optional-locks', '-C', cwd, ...args], { cwd, env, timeout: 4000, windowsHide: true, maxBuffer: 512 * 1024 }, (error, stdout) => {
      resolve(error ? undefined : String(stdout).trim())
    })
  })
}

/** Read-only boundary: accept only the declared checkout or the registered monorepo root, never an ancestor workspace repo. */
export async function sourceRevision(location: RunSourceLocation | undefined): Promise<SourceRevision | undefined> {
  if (!location || !isAbsolute(location.checkoutPath) || !isAbsolute(location.projectRoot)) return undefined
  try {
    const checkout = await realpath(location.checkoutPath)
    const projectRoot = await realpath(location.projectRoot)
    const top = await git(checkout, ['rev-parse', '--show-toplevel'])
    if (!top || !isAbsolute(top)) return undefined
    const root = await realpath(top)
    if (relative(root, checkout) !== '' && relative(root, projectRoot) !== '') return undefined
    const commit = await git(root, ['rev-parse', '--verify', 'HEAD^{commit}'])
    if (!commit || !FULL_SHA.test(commit)) return undefined
    if (await git(root, ['status', '--porcelain=v1', '--untracked-files=normal']) !== '') return undefined
    return await git(root, ['rev-parse', '--verify', 'HEAD^{commit}']) === commit ? { root, commit } : undefined
  } catch {
    return undefined
  }
}
