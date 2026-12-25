import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { mkdir, writeFile, readdir, readFile, rm, unlink } from 'node:fs/promises'
import { build } from 'esbuild'
import { cssTextPlugin } from './css-text.mjs'
import { remoteZodPlugin } from './remote-zod.mjs'
import { WorkspaceAnalyzer, FaceModelEmitter, writeWorkspaceArtifacts } from '@deepseek-ai/dsh-typert-generator'
import { resolveTaskTemp } from '../tools/task-temp.mjs'
import { selectedPackages } from '../tools/packages.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const targets = selectedPackages()
const taskTemp = resolveTaskTemp(root)
const buildCache = join(taskTemp.directory, 'cache')
await mkdir(buildCache, { recursive: true })

function compile(config, buildInfo) {
  const r = spawnSync(process.execPath, [
    join(root, 'node_modules/typescript/bin/tsc'),
    '-p',
    config,
    '--tsBuildInfoFile',
    join(buildCache, buildInfo),
  ], { stdio: 'inherit' })
  if (r.error) throw r.error
  if (r.status) process.exit(r.status)
}

/** 生成文件必须能对应到现存 src/ 源文件；不对应的就是删源后的陈旧产物。 */
async function staleOutputs(pkg) {
  const stale = []
  for (const dir of ['lib/types', 'lib/types-client']) {
    const base = join(pkg, dir)
    if (!existsSync(base)) continue
    for (const file of await readdir(base, { recursive: true })) {
      if (!file.endsWith('.js') && !file.endsWith('.d.ts')) continue
      const stem = file.replace(/\.d\.ts$/, '').replace(/\.js$/, '')
      const candidates = [`${stem}.ts`, `${stem}.tsx`, `${stem}.d.ts`, `${stem}.js`]
      if (!candidates.some(candidate => existsSync(join(pkg, 'src', candidate)))) stale.push(join(dir, file))
    }
  }
  return stale
}

/** 构建前删除陈旧产物；产物目录缺失时同时作废 tsc 缓存，强制重新生成。 */
async function prepareOutputs(pkg, target) {
  for (const file of await staleOutputs(pkg)) await rm(join(pkg, file), { force: true })
  if (!existsSync(join(pkg, 'lib/types/host/index.d.ts'))) {
    for (const info of [`${target.dir}-host.tsbuildinfo`, `${target.dir}-client.tsbuildinfo`]) {
      await rm(join(buildCache, info), { force: true })
    }
  }
}

/** 编译后兜底校验：仍有陈旧产物就失败，不静默放过。 */
async function assertNoStaleOutputs(pkg, target) {
  const stale = await staleOutputs(pkg)
  if (stale.length) throw new Error(`Stale build outputs for ${target.name}: ${stale.join(', ')}`)
}

const protocol = join(root, 'packages/.typert-protocol')
await mkdir(join(protocol, 'src'), { recursive: true })
const declarations = join(root, 'packages/dev-workbench/node_modules/@deepseek-ai/dsh-typert-protocol/lib/types')
for (const file of await readdir(join(protocol, 'src'))) {
  if (!file.endsWith('.d.ts')) await unlink(join(protocol, 'src', file))
}
for (const file of await readdir(declarations)) {
  if (file.endsWith('.d.ts')) await writeFile(join(protocol, 'src', file), await readFile(join(declarations, file), 'utf8'))
}
await writeFile(join(protocol, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-typert-protocol', private: true, type: 'module', exports: { '.': { types: './src/index.d.ts' }, './types': { types: './src/types.d.ts' } } }))
await writeFile(join(protocol, 'tsconfig.host.json'), JSON.stringify({ extends: '../../tsconfig.base.json', compilerOptions: { rootDir: 'src', outDir: 'lib/types' }, include: ['src/**/*.ts'] }))
console.log('Host types')
compile(join(protocol, 'tsconfig.host.json'), 'protocol-host.tsbuildinfo')

let generated = 0
for (const target of targets) {
  const pkg = join(root, 'packages', target.dir)
  await prepareOutputs(pkg, target)
  for (const file of [
    join(pkg, 'lib/host.tsbuildinfo'),
    join(pkg, 'lib/client.tsbuildinfo'),
  ]) {
    await rm(file, { force: true })
  }

  compile(join(pkg, 'tsconfig.host.json'), `${target.dir}-host.tsbuildinfo`)
  console.log(`Generate strict Remote (${target.name})`)
  const model = new WorkspaceAnalyzer({ root, packages: [target.name], faces: ['host'] }).analyze()
  const artifacts = model.faces.flatMap(face => face.packages.map(item => ({ ...new FaceModelEmitter(face).emit(item.name), packageRoot: item.root })))
  await writeWorkspaceArtifacts(root, artifacts)
  generated += artifacts.length

  const hostOutput = join(pkg, 'lib/host.js')
  await build({ entryPoints: [join(pkg, 'src/host/index.ts')], outfile: hostOutput, bundle: true, platform: 'node', target: 'node22', format: 'esm', packages: 'external', sourcemap: false })
  console.log('Host runtime syntax')
  const syntax = spawnSync(process.execPath, ['--check', hostOutput], { stdio: 'inherit' })
  if (syntax.error) throw syntax.error
  if (syntax.status !== 0) process.exit(syntax.status ?? 1)

  if (!process.argv.includes('--host')) {
    console.log(`Client types (${target.name})`)
    compile(join(pkg, 'tsconfig.client.json'), `${target.dir}-client.tsbuildinfo`)
    if (!process.argv.includes('--typecheck')) {
      await writeFile(join(pkg, 'lib/client-loader.js'), '// Browser delivery is declared by dsh.client; no Host-side UI behavior.\nexport function apply() {}\n')
      console.log('Browser bundle')
      const result = await build({ entryPoints: [join(pkg, 'src/client/index.ts')], bundle: true, platform: 'browser', format: 'cjs', external: ['react', 'react-dom', 'react/jsx-runtime', '@deepseek-ai/cordis'], write: false, sourcemap: false, minify: true, charset: 'utf8', legalComments: 'none', plugins: [cssTextPlugin(), remoteZodPlugin(pkg)], outfile: 'client.js' })
      const js = result.outputFiles.find(file => file.path.endsWith('.js')).text
      const css = await readFile(join(pkg, 'src/client/styles.css'), 'utf8')
      await mkdir(join(pkg, 'lib'), { recursive: true })
      const clientOutput = join(pkg, 'lib/client.js')
      await writeFile(clientOutput, `window.__ModuleLoader__.load({id:'${target.name}', factory:(require) => { const module = {exports:{}}; const exports = module.exports;\n${js}\nreturn module.exports;\n}});\n`)
      console.log('Client runtime syntax')
      const clientSyntax = spawnSync(process.execPath, ['--check', clientOutput], { stdio: 'inherit' })
      if (clientSyntax.error) throw clientSyntax.error
      if (clientSyntax.status !== 0) process.exit(clientSyntax.status ?? 1)
      await writeFile(join(pkg, 'lib/client.css'), css)
    }
  }
  await assertNoStaleOutputs(pkg, target)
}
console.log(`Built ${generated} generated Typert contribution(s) for ${targets.length} package(s).`)
