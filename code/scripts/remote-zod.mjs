import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import ts from 'typescript'

// The pinned 0.3.0-rc.5 RemoteInfo only accesses zod.strictObject when it
// constructs named inputs. Passing the complete namespace escapes esbuild's
// tree shaking and retains every locale and unused schema API. Bind the
// constructor without changing any generated codecs, host artifact or RPC.
const REMOTE_INFO_SHA = 'b09ccf25e7e8e625bebb42daa3cea5a407bc2db966ade815f0b2888413d48f76'
export function narrowRemoteZod(source) {
  const tail = /\}, z\)(?=\r?\n\r?\nexport default TYPERT_REMOTE\s*$)/
  if (!tail.test(source) || !source.includes('createTypertRemoteInfo(')) throw new Error('Unexpected generated Remote invocation')
  source = source.replace(tail, '}, { strictObject: z.strictObject })')
  if (source.includes('__typertZod_')) throw new Error('Unexpected generated Remote name collision')
  const file = ts.createSourceFile('typert.remote-client.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  if (file.parseDiagnostics.length) throw new Error('Invalid generated Remote syntax')
  const imports = file.statements.filter(node => ts.isImportDeclaration(node) && node.moduleSpecifier.text === 'zod')
  const declaration = imports[0]
  if (imports.length !== 1 || !/^import \{ z \} from 'zod'\s*;?$/.test(declaration.getText(file))) throw new Error('Unexpected generated Remote import')
  const names = new Set()
  const edits = []
  const visit = node => {
    if (node === declaration) return
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'z') {
      const key = node.name.text
      names.add(key)
      edits.push([node.getStart(file), node.end, `__typertZod_${key}`])
      return
    }
    if (ts.isIdentifier(node) && node.text === 'z' && !(ts.isPropertyAssignment(node.parent) && node.parent.name === node)) throw new Error('Unexpected generated Zod namespace use')
    ts.forEachChild(node, visit)
  }
  visit(file)
  edits.push([declaration.getStart(file), declaration.end, `import { ${[...names].sort().map(name => `${name} as __typertZod_${name}`).join(', ')} } from 'zod'`])
  const chunks = []
  let cursor = 0
  for (const [start, end, value] of edits.sort((a, b) => a[0] - b[0])) {
    chunks.push(source.slice(cursor, start), value)
    cursor = end
  }
  return chunks.join('') + source.slice(cursor)
}
export function remoteZodPlugin(pkg) {
  return {
    name: 'narrow-generated-remote-zod',
    setup(builder) {
      builder.onLoad({ filter: /[\\/]lib[\\/]typert\.remote-client\.js$/ }, async ({ path }) => {
        const require = createRequire(join(pkg, 'package.json'))
        const info = require.resolve('@deepseek-ai/dsh-typert-protocol/remote-info')
        const contract = (await readFile(info, 'utf8')).replace(/\r\n/g, '\n')
        if (createHash('sha256').update(contract).digest('hex') !== REMOTE_INFO_SHA) {
          throw new Error('RemoteInfo contract changed; review browser Zod adapter before building')
        }
        return { contents: narrowRemoteZod(await readFile(path, 'utf8')), loader: 'js', watchFiles: [path, info] }
      })
    },
  }
}
