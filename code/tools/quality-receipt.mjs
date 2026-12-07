// Manual operator entrypoint. Never called by a workflow or by the Workbench scheduler.
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('..', import.meta.url))
const root = fileURLToPath(new URL('../..', import.meta.url))
const win = process.platform === 'win32'
const pm = win ? 'pnpm.cmd' : 'pnpm'
const node = process.execPath

const suites = {
  L1: [
    ['types', pm, ['typecheck']],
    ['content-lint', pm, ['lint:content']],
    ['build', pm, ['build']],
    ['client', node, ['tools/check-client.mjs']],
    ['theme', node, ['tools/check-theme-tokens.mjs']],
    ['docs', node, ['tools/check-docs.mjs']],
    ['content', node, ['tools/check-content.mjs']],
  ],
  L2: [['scoped-unit', pm, [
    'exec', 'vitest', 'run',
    'packages/dev-workbench/tests/superagent/eval.test.ts',
    'packages/dev-workbench/tests/superagent/engineeringMode.test.ts',
    'packages/dev-workbench/tests/superagent/runCenter.test.ts',
    'packages/dev-workbench/tests/client/releases.test.ts',
  ]]],
}
const [level, ...rest] = process.argv.slice(2)
if ((level !== 'L1' && level !== 'L2') || rest.length) {
  process.stderr.write('usage: node tools/quality-receipt.mjs L1|L2 > /path/outside/repo/receipt.json\n')
  process.exit(64)
}

function stamp() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_')))
  const options = { cwd: root, env, encoding: 'utf8', timeout: 6000, windowsHide: true, maxBuffer: 256 * 1024 }
  const git = args => {
    const result = spawnSync('git', ['--no-optional-locks', ...args], options)
    return !result.error && result.status === 0 ? result.stdout.trim() : undefined
  }
  const head = git(['rev-parse', '--verify', 'HEAD^{commit}'])
  const status = git(['status', '--porcelain=v1', '--untracked-files=normal'])
  if (!head || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head) || status !== '') return null
  return git(['rev-parse', '--verify', 'HEAD^{commit}']) === head ? head : null
}

const startedAt = new Date().toISOString()
const before = stamp()
const options = { cwd, windowsHide: true, shell: win, encoding: 'utf8', timeout: 5000 }
const pmProbe = before ? spawnSync(pm, ['--version'], options) : undefined
const pnpmVersion = pmProbe && !pmProbe.error && pmProbe.status === 0 ? pmProbe.stdout.trim() : null
const evidence = suites[level].map(([id, program, args]) => ({ id, argv: [program === node ? 'node' : 'pnpm', ...args], status: 'not-run' }))
const launchBlocked = !before ? 'clean-git-checkout-required' : !pnpmVersion ? 'pnpm-unavailable' : null

if (!launchBlocked) {
  for (let index = 0; index < evidence.length; index++) {
    const record = evidence[index]
    const [, program, args] = suites[level][index]
    record.startedAt = new Date().toISOString()
    // Windows requires the shell only for this allowlisted pnpm.cmd and literal arguments.
    const result = spawnSync(program, args, {
      cwd, windowsHide: true, shell: win && program === pm,
      stdio: ['ignore', process.stderr, process.stderr],
    })
    record.finishedAt = new Date().toISOString()
    record.exitCode = result.status ?? null
    record.status = result.error || result.signal ? 'blocked' : result.status === 0 ? 'passed' : 'failed'
    if (record.status !== 'passed') break
  }
}

const after = launchBlocked ? null : stamp()
const versionBlocked = !launchBlocked && after !== before ? 'source-changed-during-checks' : null
const status = launchBlocked || versionBlocked || evidence.some(item => item.status === 'blocked') ? 'blocked'
  : evidence.some(item => item.status === 'failed') ? 'failed'
  : evidence.every(item => item.status === 'passed') ? 'passed' : 'not-run'
process.stdout.write(JSON.stringify({
  schemaVersion: 1, level, status, commit: before && before === after ? before : null,
  sourceBefore: before, sourceAfter: after, startedAt, finishedAt: new Date().toISOString(),
  environment: { platform: process.platform, architecture: process.arch, node: process.versions.node, pnpm: pnpmVersion },
  ...(launchBlocked || versionBlocked ? { reason: launchBlocked ?? versionBlocked } : {}),
  commands: evidence,
}, null, 2) + '\n')
process.exitCode = status === 'passed' ? 0 : status === 'failed' ? 1 : 2
