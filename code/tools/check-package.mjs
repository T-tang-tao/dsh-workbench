import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolveTaskTemp } from './task-temp.mjs'
import { packages, selectedPackages } from './packages.mjs'
import { validateSkillCatalog } from './check-skill-catalog.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const argument = process.argv[2] && !process.argv[2].startsWith('--package=') ? resolve(root, process.argv[2]) : undefined
const targets = argument ? packages : selectedPackages()

function inspect(archive, target) {
  const local = relative(process.cwd(), archive)
  const listing = spawnSync('tar', ['-tf', local], { encoding: 'utf8', cwd: root })
  if (listing.status !== 0) throw new Error(listing.stderr || 'Cannot read plugin archive')
  const files = listing.stdout.trim().split(/\r?\n/).map(path => path.replace(/^package\//, ''))
  const errors = []
  const required = target.runtime
    ? [
        'package.json', 'cordis.patch.yml', 'lib/host.js', 'lib/client.js',
        'lib/client-loader.js', 'lib/client.css', 'lib/typert.host.js',
        'lib/typert.remote-client.js', 'runtime/cli.py', 'runtime/dev_workbench/__main__.py',
        'runtime/core/pytest.ini', 'runtime/core/report/result_schema.json',
        'runtime/testrunner/__init__.py', 'runtime/testrunner/fixtures.py',
        'runtime/testrunner/api/__init__.py',
        'runtime/testrunner/perf/__init__.py',
        'runtime/requirements.txt', 'templates/projects/_template/TEST_PROJECT.yaml',
        'templates/projects/_template/README.md', 'templates/projects/_template/AGENTS.md',
        'templates/docs/product-document.md', 'templates/docs/engineering-architecture.md', 'icon.svg',
      ]
    : [
        'package.json', 'cordis.patch.yml', 'lib/host.js', 'lib/client.js',
        'lib/client-loader.js', 'lib/client.css', 'lib/typert.host.js',
        'lib/typert.remote-client.js', 'icon.svg',
      ]
  errors.push(...required.filter(path => !files.includes(path)).map(path => `Missing ${path}`))
  for (const path of files) {
    if (/(^|\/)(__pycache__|\.pytest_cache|node_modules)(\/|$)|\.(pyc|pyo|tsbuildinfo)$/.test(path)) errors.push(`Cache/dependency shipped: ${path}`)
    if (/^runtime\/(build|dist)\/|^runtime\/[^/]+\.egg-info\/|\.map$/.test(path)) errors.push(`Build artifact shipped: ${path}`)
    if (/(^|\/)run\.ya?ml$|(^|\/)(reports|acceptance-workspace)(\/|$)/.test(path)) errors.push(`Execution asset shipped: ${path}`)
  }

  const patch = spawnSync('tar', ['-xOf', local, 'package/cordis.patch.yml'], { encoding: 'utf8', cwd: root })
  if (patch.status !== 0 || !patch.stdout.includes('@deepseek-ai/dsh-agent-preset')) errors.push('Missing declarative Agent Preset')
  for (const preset of target.presets) {
    if (!patch.stdout.includes(`id: ${preset}`)) errors.push(`Missing Preset ${preset}`)
  }
  if (target.skills > 0) {
    const skills = files.filter(path => /^(?:skills|skills-ui)\/[^/]+\/SKILL\.md$/.test(path))
    if (skills.length !== target.skills) errors.push(`Expected ${target.skills} Skills, found ${skills.length}`)
    for (const skill of ['requirement-writing', 'product-doc-writing']) {
      if (!files.includes(`skills/${skill}/SKILL.md`)) errors.push(`Missing ${skill} Skill`)
    }
    const skillPathExpressions = [...patch.stdout.matchAll(/^\s+- !!js (.+resolve\('dsh-dev-workbench\/package\.json'\).+)$/gm)].map(match => match[1])
    try {
      if (skillPathExpressions.length !== 5) throw new Error(`Expected five Skills path expressions, found ${skillPathExpressions.length}`)
      const baseUrl = new URL('../packages/dev-workbench/package.json', import.meta.url).href
      const expected = [
        resolve(root, 'packages/dev-workbench/skills'),
        resolve(root, 'packages/dev-workbench/skills'),
        resolve(root, 'packages/dev-workbench/skills'),
        resolve(root, 'packages/dev-workbench/skills'),
        resolve(root, 'packages/dev-workbench/skills-ui'),
      ]
      for (const [index, expression] of skillPathExpressions.entries()) {
        const skillPath = new Function('process', 'baseUrl', `return (${expression})`)(process, baseUrl)
        if (skillPath !== expected[index]) throw new Error(`Incorrect Skills directory: ${skillPath}`)
      }
    } catch (error) { errors.push(`Preset Skills path cannot load: ${error.message}`) }
  }

  const packedMetadata = spawnSync('tar', ['-xOf', local, 'package/package.json'], { encoding: 'utf8', cwd: root })
  if (packedMetadata.status !== 0) throw new Error(packedMetadata.stderr || 'Cannot read packaged metadata')
  const metadata = JSON.parse(packedMetadata.stdout)
  if (metadata.name !== target.name) errors.push(`Unexpected package identity: ${metadata.name}`)
  const checkExport = value => {
    if (typeof value === 'string' && value.startsWith('./') && !files.includes(value.slice(2))) errors.push(`Export target missing from package: ${value}`)
    else if (value && typeof value === 'object') Object.values(value).forEach(checkExport)
  }
  checkExport(metadata.exports)
  for (const name of metadata.dsh?.client?.inject ?? []) {
    if (!metadata.peerDependencies?.[name]) errors.push(`Client inject entry has no peer dependency: ${name}`)
  }
  // 内容一致性：文件清单正确不代表装的是当前工作树；逐文件比 SHA256，拦住“打包早于源码改动”。
  const packageRoot = resolve(root, 'packages', target.dir)
  const staging = mkdtempSync(join(tmpdir(), 'dsh-pack-check-'))
  try {
    const extracted = spawnSync('tar', ['-xf', local, '-C', staging], { cwd: root })
    if (extracted.status !== 0) throw new Error(extracted.stderr?.toString() || 'Cannot extract plugin archive')
    const packedRoot = join(staging, 'package')
    if (target.skills > 0) errors.push(...validateSkillCatalog(packedRoot))
    if (target.runtime) {
      const presetBlocks = [...patch.stdout.matchAll(/^    - id: preset-([a-z0-9-]+)\r?\n([\s\S]*?)(?=^    - id: |$(?![\s\S]))/gm)]
      const baseUrl = pathToFileURL(join(packedRoot, 'package.json')).href
      for (const preset of target.presets) {
        const id = preset.replace(/^preset-/, '')
        const [, , config] = presetBlocks.find(block => block[1] === id) ?? []
        const expression = config?.match(/^ {14}prefix: !!js (.+)\r?$/m)?.[1]
        try {
          const expectedExpression = "process.getBuiltinModule('node:fs').readFileSync(process.getBuiltinModule('node:module').createRequire(baseUrl).resolve('dsh-dev-workbench/package.json').replace(/package\\.json$/, 'prompt-packs/presets/__PRESET__.md'), 'utf8').replace(/\\r\\n/g, '\\n')".replace('__PRESET__', id)
          if (expression !== expectedExpression) throw new Error('Invalid package-relative persona expression')
          const asset = join(packedRoot, 'prompt-packs', 'presets', `${id}.md`)
          const expected = readFileSync(asset, 'utf8').replace(/\r\n/g, '\n')
          if (!expected.trim()) throw new Error('Persona asset is empty')
          const actual = new Function('process', 'baseUrl', `return (${expression})`)(process, baseUrl)
          if (actual !== expected) throw new Error('Persona load differs from packaged asset')
        } catch (error) { errors.push(`Preset ${id} persona cannot load: ${error.message}`) }
      }
    }
    for (const file of readdirSync(packedRoot, { recursive: true })) {
      if (statSync(join(packedRoot, file)).isDirectory()) continue
      // pnpm pack 会重写 package.json 的结尾换行；其身份/导出已在上方单独校验。
      if (file === 'package.json') continue
      const source = join(packageRoot, file)
      if (!existsSync(source)) { errors.push(`Packaged file missing from working tree: ${file}`); continue }
      const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex')
      if (digest(join(packedRoot, file)) !== digest(source)) errors.push(`Packaged content differs from working tree: ${file}`)
    }
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
  console.log(`package ${target.name}: ${files.length} files; ${errors.length} errors`)
  return errors
}

const errors = []
for (const target of targets) {
  const archive = argument ?? resolve(resolveTaskTemp(root).directory, 'artifacts', `${target.name}.tgz`)
  if (!existsSync(archive)) {
    errors.push(`Missing archive for ${target.name}: ${archive}`)
    continue
  }
  errors.push(...inspect(archive, target))
}
errors.forEach(error => console.error(error))
process.exitCode = errors.length ? 1 : 0
