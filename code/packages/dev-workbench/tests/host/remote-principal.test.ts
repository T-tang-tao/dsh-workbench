import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'
import { TestWorkbench } from '../../src/host/index.ts'
import { Superagent } from '../../src/superagent/host/index.ts'

/** Discover the actual method name as well as its public alias, including runtimeStatusRemote. */
function endpoints(file: string, className: string) {
  const source = ts.createSourceFile(file, readFileSync(new URL(file, import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true)
  const owner = source.statements.find((node): node is ts.ClassDeclaration =>
    ts.isClassDeclaration(node) && node.name?.text === className)
  if (!owner) throw new Error('Missing Remote class ' + className)
  const rows: { name: string; method: string }[] = []
  for (const member of owner.members) {
    if (!ts.isMethodDeclaration(member)) continue
    for (const decorator of ts.getDecorators(member) ?? []) {
      const call = decorator.expression
      if (!ts.isCallExpression(call) || call.expression.getText(source) !== 'Remote') continue
      const alias = call.arguments[0]
      if (!alias || !ts.isStringLiteral(alias)) throw new Error('Expected a literal Remote alias')
      rows.push({ name: alias.text, method: member.name.getText(source) })
    }
  }
  if (!rows.length || new Set(rows.map(row => row.name)).size !== rows.length) throw new Error('Incomplete Remote inventory')
  return rows
}

// Exercise the decorated methods with a synthetic peer. No project, persistence,
// model, or real transport is attached. An unrelated argument error cannot pass.
for (const [name, service, file] of [
  ['TestWorkbench', TestWorkbench, '../../src/host/index.ts'],
  ['Superagent', Superagent, '../../src/superagent/host/index.ts'],
] as const) {
  const rows = endpoints(file, name)
  describe(name + ' direct Agent calls (' + rows.length + ' endpoints)', () => {
    it.each(rows)('denies $name before business dispatch', async ({ name: operation, method }) => {
      for (const sessionId of ['worker-fixture', undefined]) {
        const peer = { principal: { kind: 'agent', sessionId } }
        const touched = vi.fn(() => { throw new Error('Unexpected business dispatch') })
        const target = Object.assign(Object.create(service.prototype), {
          ctx: { invocation: { peer } },
          ready: async () => {},
          policy: { identity: () => sessionId ? { role: 'worker' } : undefined },
          service: new Proxy({}, { get: touched }),
          query: touched, payload: touched,
        })
        const denial = name === 'TestWorkbench'
          ? '不得直接调用 Work Remote ' + operation
          : sessionId ? '不得直接调用 Host Remote' : 'unknown-agent 未注册'
        await expect(Promise.resolve().then(() => target[method]())).rejects.toThrow(denial)
        expect(touched).not.toHaveBeenCalled()
      }
    })
  })
}
