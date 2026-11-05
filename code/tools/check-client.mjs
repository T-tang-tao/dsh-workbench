import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { selectedPackages } from './packages.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))

for (const target of selectedPackages()) {
  // Exercise the delivered ModuleLoader module, including read-only ESM exports.
  const source = await readFile(join(root, 'packages', target.dir, 'lib/client.js'), 'utf8')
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
  // 业务样式与宿主外壳修正可以分成多个 <style>：至少挂一个、其中一个含业务 marker，并且全部可回收。
  assert.ok(styles.length >= 1, `${target.name} activation must attach its stylesheet`)
  assert.ok(styles.some(node => node.textContent.includes(target.marker)), `${target.name} stylesheet must contain ${target.marker}`)
  for (const dispose of disposers.reverse()) dispose()
  assert.equal(styles.length, 0, `${target.name} disposal must remove its stylesheets`)
  console.log(`client delivery (${target.name}): ModuleLoader activation and stylesheet cleanup passed`)
}
