import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { selectedPackages } from './packages.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
/** 首屏属于每次插件加载的固定成本；超预算说明又把页面/大组件塞回了单 bundle。 */
const MAX_CLIENT_BYTES = 4_000_000

for (const target of selectedPackages()) {
  // Exercise the delivered ModuleLoader module, including read-only ESM exports.
  const source = await readFile(join(root, 'packages', target.dir, 'lib/client.js'), 'utf8')
  const bytes = Buffer.byteLength(source, 'utf8')
  assert.ok(bytes <= MAX_CLIENT_BYTES, `${target.name} client.js exceeds ${MAX_CLIENT_BYTES} bytes: ${bytes}`)
  let contribution
  const styles = []
  const disposers = []
  const mounted = []
  runInNewContext(source, {
    window: { __ModuleLoader__: { load: entry => { contribution = entry } } },
    document: {
      createElement: () => ({ textContent: '', remove() { styles.splice(styles.indexOf(this), 1) } }),
      head: { append: node => styles.push(node) },
    },
  })
  const plugin = contribution.factory(name => {
    if (name === 'react' || name === 'react/jsx-runtime') return {
      Component: class {},
      createElement: () => null,
      createContext: value => ({ Provider: () => value }),
      forwardRef: render => render,
    }
    // The desktop host provides React DOM for the prototype navigation portal.
    if (name === 'react-dom') return { createPortal: () => null }
    throw new Error(`Unexpected external dependency: ${name}`)
  })
  plugin.apply({
    effect: effect => { const dispose = effect(); if (typeof dispose === 'function') disposers.push(dispose) },
    inject: () => {},
    remote: { $mount: info => { mounted.push(info); return () => {} } },
  })
  // Exercise the actual optimized Remote mounted by the delivered browser code.
  const board = mounted.map(info => info.methods?.['superagent/board']).find(Boolean)
  assert.ok(board, 'missing delivered named-input Remote')
  for (const strict of [false, true]) {
    const input = board.input({ strict }).create()
    assert.ok(input.safeParse({ projectId: 'synthetic' }).success)
    assert.ok(input.safeParse({ projectId: 'synthetic', summary: true }).success)
    assert.equal(input.safeParse({ projectId: 42 }).success, false)
    assert.equal(input.safeParse({ projectId: 'synthetic', unknown: true }).success, false)
  }
  const markers = target.markers ?? [target.marker]
  assert.equal(styles.length, markers.length, `${target.name} activation must attach one stylesheet per internal module`)
  for (const marker of markers) {
    assert.ok(styles.some(style => style.textContent.includes(marker)), `${target.name} stylesheet must contain ${marker}`)
  }
  for (const dispose of disposers.reverse()) dispose()
  assert.equal(styles.length, 0, `${target.name} disposal must remove its stylesheet`)
  console.log(`client delivery (${target.name}): ModuleLoader activation and stylesheet cleanup passed`)
}
