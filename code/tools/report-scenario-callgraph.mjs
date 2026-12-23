// Read-only source inventory. This is not a runtime permission verifier.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { resolveTaskTemp } from './task-temp.mjs'

const code = fileURLToPath(new URL('../', import.meta.url))
const repo = resolve(code, '..')
const destination = resolveTaskTemp(code).directory
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim()
const sourceOf = file => ts.createSourceFile(file, readFileSync(join(code, file), 'utf8'), ts.ScriptTarget.Latest, true)
const classification = sourceOf('tools/check-scenario-boundaries.mjs')
const owners = new Map()
for (const node of classification.statements) {
  if (!ts.isVariableStatement(node)) continue
  for (const declaration of node.declarationList.declarations) {
    if (declaration.name.getText(classification) !== 'owners' || !declaration.initializer || !ts.isObjectLiteralExpression(declaration.initializer)) continue
    for (const property of declaration.initializer.properties) {
      if (ts.isPropertyAssignment(property) && ts.isStringLiteral(property.initializer)) {
        const owner = property.name.text
        for (const remote of property.initializer.text.split(/\s+/).filter(Boolean)) owners.set(remote, owner)
      }
    }
  }
}
const result = []
for (const file of ['packages/dev-workbench/src/host/index.ts', 'packages/dev-workbench/src/superagent/host/index.ts']) {
  const source = sourceOf(file), methods = new Map()
  function collect(n) { if (ts.isMethodDeclaration(n) && n.body && n.name) methods.set(n.name.getText(source), n); ts.forEachChild(n, collect) }
  collect(source)
  const calls = n => {
    const out = []
    function walk(x) {
      if (ts.isCallExpression(x)) {
        const callee = x.expression.getText(source)
        if (/^this\.|^assert|^require|^check/i.test(callee)) out.push({ callee, literalArgs: x.arguments.flatMap((arg, position) => ts.isStringLiteral(arg) ? [{ position, value: arg.text }] : []) })
      }
      ts.forEachChild(x, walk)
    }
    walk(n); return out
  }
  const descend = (n, seen) => {
    const edges = calls(n.body), found = [...edges]
    for (const edge of edges) {
      const target = /^this\.([A-Za-z_$][\w$]*)$/.exec(edge.callee)?.[1]
      if (target && methods.has(target) && !seen.has(target)) { seen.add(target); found.push(...descend(methods.get(target), seen)) }
    }
    return found
  }
  for (const [method, n] of methods) {
    const remote = (ts.getDecorators(n) || []).find(d => ts.isCallExpression(d.expression) && d.expression.expression.getText(source) === 'Remote')
    if (!remote) continue
    const name = remote.expression.arguments[0]?.text || method
    result.push({ remote: name, method, owner: file.includes('/superagent/') ? 'shared-superagent' : owners.get(name) || 'UNCLASSIFIED', file, line: source.getLineAndCharacterOfPosition(n.getStart(source)).line + 1,
      directCalls: calls(n.body), potentialSameClassCalls: [...new Set(descend(n, new Set([method])).map(edge => edge.callee))].sort() })
  }
}
const counts = {}; for (const entry of result) counts[entry.owner] = (counts[entry.owner] || 0) + 1
const limitations = 'Static syntactic direct calls and same-class method descent only: branches and callbacks may not execute, indirect aliases/external provider semantics are not resolved, and runtime authority or actual execution is not proven.'
mkdirSync(destination, { recursive: true })
const output = join(destination, `scene-remote-callgraph-${commit.slice(0,8)}.json`)
writeFileSync(output, JSON.stringify({ commit, counts, limitations, result }, null, 2))
console.log(JSON.stringify({ commit, count: result.length, counts, output }))
if (counts.UNCLASSIFIED) process.exitCode = 1
