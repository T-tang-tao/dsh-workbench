import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import ts from 'typescript'

// Read-only source evidence. Not a permission decision or a runtime coverage claim.
const base = fileURLToPath(new URL('../packages/dev-workbench/', import.meta.url))
const rel = path => relative(base, path).replaceAll('\\', '/')
const parse = (path, text = readFileSync(path, 'utf8')) =>
  ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
const line = (source, node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
const walk = (node, visit) => { visit(node); ts.forEachChild(node, child => walk(child, visit)) }
const unique = rows => [...new Set(rows)]
const literal = node => node && ts.isStringLiteralLike(node) ? node.text : undefined
const compact = value => value.replace(/\s+/g, ' ').trim()
const cell = value => String(value ?? '—').replaceAll('|', '\\|').replaceAll('\n', ' ')
const callPath = (expression, source) => {
  const value = ts.isNonNullExpression(expression) ? expression.expression : expression
  return compact(value.getText(source)).replaceAll('!', '')
}
function remoteMethods(source) {
  const methods = []
  walk(source, node => {
    if (!ts.isMethodDeclaration(node) || !node.body) return
    for (const decorator of ts.getDecorators(node) ?? []) {
      const expression = decorator.expression
      if (!ts.isCallExpression(expression) || expression.expression.getText(source) !== 'Remote') continue
      const name = literal(expression.arguments[0])
      assert.ok(name, 'Remote requires a literal name')
      methods.push({ name, node })
    }
  })
  return methods
}
function callsOf(source, body) {
  const calls = []
  walk(body, node => {
    if (!ts.isCallExpression(node)) return
    const path = callPath(node.expression, source)
    const args = node.arguments
    const operations = []
    for (const arg of args) {
      if (ts.isObjectLiteralExpression(arg)) {
        for (const prop of arg.properties) {
          if (ts.isPropertyAssignment(prop) && prop.name.getText(source) === 'action') {
            const action = literal(prop.initializer)
            if (action) operations.push('action=' + action)
          }
        }
      }
    }
    const first = literal(args[0])
    calls.push({ path, first, actions: operations, line: line(source, node) })
  })
  return calls
}
const operationPaths = new Set(['this.payload', 'this.query', 'this.cachedQuery',
  'this.ledgerWrite', 'this.uploadPayload', 'this.projectMutation', 'this.dynamicWorkspaceQuery'])
// Follow only explicit this.method() edges in the declaring class. Record one
// shortest path per destination, including where a dynamic operation needs review.
function delegationPaths(source, entry) {
  const methods = new Map(entry.parent.members.filter(m => ts.isMethodDeclaration(m) && m.body)
    .map(m => [m.name.getText(source), m]))
  const seen = new Set([entry])
  const queue = [{ method: entry, via: [] }]
  const paths = new Map()
  for (const { method, via } of queue) {
    for (const call of callsOf(source, method.body)) {
      const path = call.path.replaceAll('?.', '.')
      // Initialization and scheduled work are shared lifecycle paths, not
      // business operations attributable to every Remote that awaits ready().
      if (path === 'this.invalidate') {
        if (method === entry) paths.set(path, 'invalidate cache:' + call.line)
        continue
      }
      if (['this.ready', 'this.initialize', 'this.uiDesignService', 'this.promotion', 'this.scheduleSoon', 'this.scheduleTick'].includes(path)) continue
      const local = /^this\.(\w+)$/.exec(path)
      const next = local && methods.get(local[1])
      let destination
      if (operationPaths.has(path)) destination = 'CLI ' + (call.first || '[dynamic]')
      else if (/^this\.(service|workService|compositions|pythonRuntime|manager|initRecords|uiDesignService\(\)|promotion\(\)|githubRepositories|gitEnvironment|ctx\.subprocess)\.\w+$/.test(path)) destination = path.slice(5)
      else if (path === 'runCommand') destination = 'build run command'
      else if (next && !seen.has(next)) {
        seen.add(next)
        queue.push({ method: next, via: [...via, local[1] + ':' + call.line] })
      }
      if (destination && !paths.has(destination)) {
        paths.set(destination, [...via, destination + ':' + call.line].join(' → '))
      }
    }
  }
  return [...paths.values()]
}

function checkDelegation() {
  const source = parse('fixture.ts', `class A {
    @Remote('read') read(){ this.helper(); this.service!.get(); this.ready() }
    helper(){ this.read(); this.query('assets'); this.payload(variable) }
    ready(){ this.query('secret') }
  }`)
  assert.deepEqual(delegationPaths(source, remoteMethods(source)[0].node),
    ['service.get:2', 'helper:2 → CLI assets:3', 'helper:2 → CLI [dynamic]:3'])
}

function callSummary(calls) {
  return unique(calls.filter(c => c.path.startsWith('this.') &&
    !['this.assertHumanRemote', 'this.ready', 'this.snapshot', 'this.run'].includes(c.path))
    .map(c => c.path + (operationPaths.has(c.path) && c.first ? ':' + c.first : '') +
      (c.actions.length ? ' [' + c.actions.join(', ') + ']' : '')))
}
function list(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? list(path) : /\.tsx?$/.test(entry.name) ? [path] : []
  })
}
const clientReceiver = /^(?:api|remote|store|services?|props\.(?:api|store|service)|this\.(?:api|remote|service))(?:\.\w+)*$/
function references(paths, names, client) {
  const found = new Map()
  for (const path of paths) {
    const source = parse(path)
    walk(source, node => {
      if (!ts.isCallExpression(node)) return
      const expression = ts.isNonNullExpression(node.expression) ? node.expression.expression : node.expression
      if (!ts.isPropertyAccessExpression(expression) || !names.has(expression.name.text)) return
      if (client && !clientReceiver.test(callPath(expression.expression, source))) return
      const name = expression.name.text
      if (!found.has(name)) found.set(name, new Map())
      const file = rel(path), rows = found.get(name)
      if (!rows.has(file)) rows.set(file, line(source, node))
    })
  }
  return found
}
function refsText(map, name) {
  return [...(map.get(name) ?? [])].sort(([a], [b]) => a.localeCompare(b))
    .map(([path, at]) => path + ':' + at).join(', ') || '—'
}
function guard(source, name, node, namespace) {
  const statements = node.body.statements
  const first = statements[0]?.getText(source) ?? ''
  if (namespace === 'Workbench') {
    const statement = statements[0]
    const call = statement && ts.isExpressionStatement(statement) ? statement.expression : undefined
    assert.ok(call && ts.isCallExpression(call) && call.expression.getText(source) === 'assertAgentRemoteCall'
      && literal(call.arguments[0]) === name && call.arguments[1]?.getText(source) === 'this.ctx',
    'Workbench guard must be the first statement in ' + name)
    return 'assertAgentRemoteCall (direct)'
  }
  if (/^return this\.run\(/.test(first)) {
    const wrapper = node.parent.members.find(m => ts.isMethodDeclaration(m) && m.name.getText(source) === 'run')
    const block = wrapper?.body?.statements[0]
    assert.ok(block && ts.isTryStatement(block), 'Missing guarded run wrapper')
    const steps = block.tryBlock.statements.map(s => compact(s.getText(source)).replace(/;$/, ''))
    assert.deepEqual(steps.slice(0, 3), ['await this.ready()', 'this.assertHumanRemote(operation)', 'return await action()'],
      'SuperAgent wrapper must guard before invoking the callback')
    return 'run → assertHumanRemote'
  }
  assert.ok(/^await this\.ready\(\)/.test(first) &&
    statements[1]?.getText(source).startsWith("this.assertHumanRemote('" + name + "')"),
  'SuperAgent missing direct guard before action: ' + name)
  return 'ready → assertHumanRemote (direct)'
}
export function printMethodAudit(workbenchRows, superagentRows) {
  checkDelegation()
  // Negative control: a guard in the next method cannot cover the preceding method.
  const bad = parse('fixture.ts', "class A { @Remote('bad') bad(){ return 1 } good(){ assertAgentRemoteCall('bad', this.ctx) } }")
  assert.throws(() => guard(bad, 'bad', remoteMethods(bad)[0].node, 'Workbench'))
  const late = parse('fixture.ts', `class A {
    @Remote('bad') bad(){ return this.run(f) }
    async run(action){ try { await this.ready(); return await action(); this.assertHumanRemote(operation) } catch {} }
  }`)
  assert.throws(() => guard(late, 'bad', remoteMethods(late)[0].node, 'SuperAgent'), /guard before invoking/)
  const specs = [
    ['Workbench', 'src/host/index.ts', workbenchRows],
    ['SuperAgent', 'src/superagent/host/index.ts', superagentRows],
  ]
  const names = new Set([...workbenchRows.map(r => r.key), ...superagentRows.map(r => r.name)])
  const clientRefs = references(['src/client', 'src/superagent/client', 'src/scenarios/client']
    .flatMap(folder => list(join(base, folder))), names, true)
  const hostRefs = references(['src/host', 'src/superagent/host', 'src/work', 'src/context'].flatMap(folder => list(join(base, folder))), names, false)
  const tests = references(list(join(base, 'tests')), names, false)
  console.log('\n## Per-method source evidence (AST, static only)\n')
  console.log('Client, internal Host and test references are candidates by exact property name, not resolved call targets or test coverage. Shared names can match both services. A dash is an unresolved edge, not evidence of no callers. Calls list only visible this.* paths with literal operation/action where present; helpers are not executed. Paths show one shortest same-class route per recognized destination, including service boundaries, command construction and direct cache invalidation. Initialization, scheduling and factory internals are excluded. Lines identify calls, not runtime traces.\n')
  console.log('| Namespace / owner | Remote and location | Parameters → return | First guard | Business effect | Authority | Negative case to verify (not a test result) | Direct delegation / operation | Same-class paths to named destinations (call sites) | Client reference candidates (first per file) | Host/internal reference candidates (first per file) | Test reference candidates (first per file) |')
  console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
  let total = 0, resolved = 0, dynamic = 0
  for (const [namespace, path, inventory] of specs) {
    const source = parse(join(base, path))
    const byName = new Map(inventory.map(r => [r.key ?? r.name, r]))
    const methods = remoteMethods(source)
    assert.equal(methods.length, byName.size, namespace + ' AST/inventory number mismatch')
    for (const { name, node } of methods) {
      const row = byName.get(name)
      assert.ok(row, namespace + ' unclassified ' + name)
      const gate = guard(source, name, node, namespace)
      const calls = callSummary(callsOf(source, node.body))
      const paths = delegationPaths(source, node)
      if (name === 'saveScenarioComposition') assert.ok(paths.some(p => p.startsWith('compositions.write:')))
      if (name === 'getScenarioComposition') assert.ok(paths.some(p => p.startsWith('compositions.read:')))
      if (paths.some(p => !p.includes('[dynamic]'))) resolved++
      if (paths.some(p => p.includes('[dynamic]'))) dynamic++
      const signature = node.parameters.map(p => compact(p.getText(source))).join(', ') + ' → ' + compact(node.type?.getText(source) ?? 'inferred')
      const owner = row.owner ?? row.group
      const tool = namespace === 'Workbench' ? (row.tool ?? 'explicit tool exclusion') : 'separate SuperAgent tool surface'
      const values = [namespace + ' / ' + owner, name + ' (' + path + ':' + line(source, node) + '); ' + tool,
        signature, gate, row.contract.effect, row.contract.authority, row.contract.negative, calls.join(', ') || '— (inspect method body)', paths.join(', ') || '—', refsText(clientRefs, name), refsText(hostRefs, name), refsText(tests, name)]
      console.log('| ' + values.map(cell).join(' | ') + ' |')
      total++
    }
  }
  console.log('\nAST method rows: ' + total)
  console.log('Named destination: ' + resolved + ', without named path: ' + (total - resolved) + ', dynamic CLI (may overlap): ' + dynamic)
}