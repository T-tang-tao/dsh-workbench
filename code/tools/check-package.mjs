import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveTaskTemp } from './task-temp.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const archive = process.argv[2]
  ? resolve(root, process.argv[2])
  : resolve(resolveTaskTemp(root).directory, 'artifacts/dsh-dev-workbench.tgz')
const listing = spawnSync('tar', ['-tf', archive], { encoding: 'utf8' })
if (listing.status !== 0) throw new Error(listing.stderr || 'Cannot read plugin archive')
const files = listing.stdout.trim().split(/\r?\n/).map(path => path.replace(/^package\//, ''))
const required = [
  'package.json', 'cordis.patch.yml', 'lib/host.js', 'lib/client.js',
  'lib/client-loader.js', 'lib/client.css', 'lib/typert.host.js',
  'lib/typert.remote-client.js', 'runtime/cli.py', 'runtime/dev_workbench/__main__.py',
  'runtime/core/pytest.ini', 'runtime/core/report/result_schema.json',
  'runtime/requirements.txt', 'templates/projects/_template/TEST_PROJECT.yaml',
  'templates/projects/_template/README.md', 'templates/projects/_template/AGENTS.md',
  'templates/docs/product-document.md', 'icon.svg',
]
const errors = required.filter(path => !files.includes(path)).map(path => `Missing ${path}`)
for (const path of files) {
  if (/(^|\/)(__pycache__|\.pytest_cache|node_modules)(\/|$)|\.(pyc|pyo|tsbuildinfo)$/.test(path)) errors.push(`Cache/dependency shipped: ${path}`)
  if (/^runtime\/(build|dist)\/|^runtime\/[^/]+\.egg-info\/|\.map$/.test(path)) errors.push(`Build artifact shipped: ${path}`)
  if (/(^|\/)run\.ya?ml$|(^|\/)(reports|acceptance-workspace)(\/|$)/.test(path)) errors.push(`Execution asset shipped: ${path}`)
}
const skills = files.filter(path => /^skills\/[^/]+\/SKILL\.md$/.test(path))
// Eleven shipped Skills: the original nine test skills plus requirement-writing and product-doc-writing.
if (skills.length !== 11) errors.push(`Expected eleven Skills, found ${skills.length}`)
for (const skill of ['requirement-writing', 'product-doc-writing']) {
  if (!files.includes(`skills/${skill}/SKILL.md`)) errors.push(`Missing ${skill} Skill`)
}
const patch = spawnSync('tar', ['-xOf', archive, 'package/cordis.patch.yml'], { encoding: 'utf8' })
if (patch.status !== 0 || !patch.stdout.includes('@deepseek-ai/dsh-agent-preset') || !patch.stdout.includes('id: preset-dev-workbench')) errors.push('Missing declarative testing Preset')
if (!patch.stdout.includes('id: preset-requirement-engineer') || !patch.stdout.includes('id: requirement-engineer')) errors.push('Missing declarative requirement Preset')
if (!patch.stdout.includes('id: preset-project-init') || !patch.stdout.includes('id: project-init')) errors.push('Missing declarative project init Preset')
// Loader expressions provide process/baseUrl, not an imported createRequire global.
const skillPathExpression = patch.stdout.match(/^\s+- !!js (.+resolve\('dsh-dev-workbench\/package\.json'\).+)$/m)?.[1]
try {
  if (!skillPathExpression) throw new Error('Missing Skills path expression')
  const baseUrl = new URL('../packages/dev-workbench/package.json', import.meta.url).href
  const skillPath = new Function('process', 'baseUrl', `return (${skillPathExpression})`)(process, baseUrl)
  if (skillPath !== resolve(root, 'packages/dev-workbench/skills')) throw new Error('Incorrect Skills directory')
} catch (error) { errors.push(`Preset Skills path cannot load: ${error.message}`) }
const packedMetadata = spawnSync('tar', ['-xOf', archive, 'package/package.json'], { encoding: 'utf8' })
if (packedMetadata.status !== 0) throw new Error(packedMetadata.stderr || 'Cannot read packaged metadata')
const metadata = JSON.parse(packedMetadata.stdout)
if (metadata.name !== 'dsh-dev-workbench') errors.push('Unexpected package identity')
const checkExport = value => {
  if (typeof value === 'string' && value.startsWith('./') && !files.includes(value.slice(2))) errors.push(`Export target missing from package: ${value}`)
  else if (value && typeof value === 'object') Object.values(value).forEach(checkExport)
}
checkExport(metadata.exports)
// Every client half named in the load-order contract must also be a declared peer, so the injected
// package set cannot drift away from the dependencies that actually provide those services.
for (const name of metadata.dsh?.client?.inject ?? []) {
  if (!metadata.peerDependencies?.[name]) errors.push(`Client inject entry has no peer dependency: ${name}`)
}
console.log(`package: ${files.length} files, ${skills.length} Skills; ${errors.length} errors`)
errors.forEach(error => console.error(error))
process.exitCode = errors.length ? 1 : 0
