import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'

// Exercise the delivered ModuleLoader module, including read-only ESM exports.
const source = await readFile(new URL('../packages/dev-workbench/lib/client.js', import.meta.url), 'utf8')
let contribution
const styles = []
const disposers = []
runInNewContext(source, {
  window: { __ModuleLoader__: { load: entry => { contribution = entry } } },
  document: {
    createElement: () => ({ textContent: '', remove() { styles.splice(styles.indexOf(this), 1) } }),
    head: { append: node => styles.push(node) },
  },
})
const plugin = contribution.factory(name => {
  if (name === 'react' || name === 'react/jsx-runtime') return { Component: class {}, createElement: () => null, forwardRef: render => render }
  throw new Error(`Unexpected external dependency: ${name}`)
})
plugin.apply({
  effect: effect => { const dispose = effect(); if (typeof dispose === 'function') disposers.push(dispose) },
  inject: () => {},
  remote: { $mount: () => () => {} },
})
assert.equal(styles.length, 1, 'Plugin activation must attach its stylesheet')
assert.ok(styles[0].textContent.includes('.twb-page'), 'Delivered stylesheet must contain workbench styles')
for (const dispose of disposers.reverse()) dispose()
assert.equal(styles.length, 0, 'Plugin disposal must remove its stylesheet')
console.log('client delivery: ModuleLoader activation and stylesheet cleanup passed')
