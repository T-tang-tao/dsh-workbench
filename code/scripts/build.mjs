import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { mkdir, writeFile, readdir, readFile, rm, unlink } from 'node:fs/promises'
import { build } from 'esbuild'
import { WorkspaceAnalyzer, FaceModelEmitter, writeWorkspaceArtifacts } from '@deepseek-ai/dsh-typert-generator'
import { resolveTaskTemp } from '../tools/task-temp.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const pkg = join(root, 'packages/dev-workbench')
const taskTemp = resolveTaskTemp(root)
const buildCache = join(taskTemp.directory, 'cache')
await mkdir(buildCache, { recursive: true })
for (const file of [
  join(root, 'packages/.typert-protocol/lib/tsconfig.host.tsbuildinfo'),
  join(pkg, 'lib/host.tsbuildinfo'),
  join(pkg, 'lib/client.tsbuildinfo'),
]) {
  await rm(file, { force: true })
}
// rc.2 identifies decorators by registered workspace ownership. Reflect its exact
// published declarations in an authoring-only project; runtime imports remain external.
const protocol = join(root, 'packages/.typert-protocol')
await mkdir(join(protocol,'src'),{recursive:true})
const declarations = join(pkg,'node_modules/@deepseek-ai/dsh-typert-protocol/lib/types')
for(const file of await readdir(join(protocol,'src')))if(!file.endsWith('.d.ts'))await unlink(join(protocol,'src',file))
for (const file of await readdir(declarations)) {
  if(file.endsWith('.d.ts')) await writeFile(join(protocol,'src',file), await readFile(join(declarations,file),'utf8'))
}
await writeFile(join(protocol,'package.json'), JSON.stringify({name:'@deepseek-ai/dsh-typert-protocol',private:true,type:'module',exports:{'.':{types:'./src/index.d.ts'},'./types':{types:'./src/types.d.ts'}}}))
await writeFile(join(protocol,'tsconfig.host.json'), JSON.stringify({extends:'../../tsconfig.base.json',compilerOptions:{rootDir:'src',outDir:'lib/types'},include:['src/**/*.ts']}))
function compile(config, buildInfo) {
  const r = spawnSync(process.execPath, [
    join(root, 'node_modules/typescript/bin/tsc'),
    '-p',
    config,
    '--tsBuildInfoFile',
    join(buildCache, buildInfo),
  ], { stdio: 'inherit' })
  if (r.error) throw r.error
  if(r.status) process.exit(r.status)
}
function tsc(face) {
  if (face === 'host') compile(join(protocol, 'tsconfig.host.json'), 'protocol-host.tsbuildinfo')
  compile(join(pkg, `tsconfig.${face}.json`), `${face}.tsbuildinfo`)
}
console.log('Host types');tsc('host')
console.log('Generate strict Remote')
const model = new WorkspaceAnalyzer({root,packages:['dsh-dev-workbench'],faces:['host']}).analyze()
const artifacts = model.faces.flatMap(face => face.packages.map(pkg => ({...new FaceModelEmitter(face).emit(pkg.name),packageRoot:pkg.root})))
await writeWorkspaceArtifacts(root, artifacts)
const hostOutput=join(pkg,'lib/host.js')
await build({entryPoints:[join(pkg,'src/host/index.ts')],outfile:hostOutput,bundle:true,platform:'node',target:'node22',format:'esm',packages:'external',sourcemap:false})
console.log('Host runtime syntax')
const syntax=spawnSync(process.execPath,['--check',hostOutput],{stdio:'inherit'})
if(syntax.error)throw syntax.error
if(syntax.status!==0)process.exit(syntax.status??1)
if (!process.argv.includes('--host')) {
  console.log('Client types');tsc('client')
  if (!process.argv.includes('--typecheck')) {
    await writeFile(join(pkg,'lib/client-loader.js'),'// Browser delivery is declared by dsh.client; no Host-side UI behavior.\nexport function apply() {}\n')
    console.log('Browser bundle')
    const result = await build({entryPoints:[join(pkg,'src/client/index.ts')],bundle:true,platform:'browser',format:'cjs',external:['react','react-dom','react/jsx-runtime','@deepseek-ai/cordis'],write:false,sourcemap:false,loader:{'.css':'text'},outfile:'client.js'})
    const js = result.outputFiles.find(f=>f.path.endsWith('.js')).text
    const css = await readFile(join(pkg,'src/client/styles.css'),'utf8')
    await mkdir(join(pkg,'lib'),{recursive:true})
    const clientOutput=join(pkg,'lib/client.js')
    await writeFile(clientOutput, `window.__ModuleLoader__.load({id:'dsh-dev-workbench', factory:(require) => { const module = {exports:{}}; const exports = module.exports;\n${js}\nreturn module.exports;\n}});\n`)
    console.log('Client runtime syntax')
    const clientSyntax=spawnSync(process.execPath,['--check',clientOutput],{stdio:'inherit'})
    if(clientSyntax.error)throw clientSyntax.error
    if(clientSyntax.status!==0)process.exit(clientSyntax.status??1)
    await writeFile(join(pkg,'lib/client.css'), css)
  }
}
console.log(`Built ${artifacts.length} generated Typert contribution(s).`)

