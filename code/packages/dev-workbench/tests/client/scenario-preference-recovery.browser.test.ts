import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { build } from 'esbuild'
import { expect, it } from 'vitest'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const browser = process.env.DSH_LAYOUT_BROWSER || '/usr/bin/chromium'
it.skipIf(!existsSync(browser))('restores legacy empty preferences in both views, including failed storage writes', async () => {
  const scratch = join(root, '..', 'tmp', 'issue-202', 'scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'preferences-'))
  try {
    const entry = join(home, 'fixture.tsx')
    await writeFile(entry, `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { useScenarioPreferences } from ${JSON.stringify(join(root, 'packages/dev-workbench/src/scenarios/client/useScenarioPreferences.ts'))}
import { ScenarioVisibilityPreferences } from ${JSON.stringify(join(root, 'packages/dev-workbench/src/scenarios/client/controls.tsx'))}
const results = []
function View({ name, revealScenario, onRevealHandled }) {
  const p = useScenarioPreferences('legacy', 'A')
  return <section id={name}><output>{p.preferences.enabled.join(',')}</output><ScenarioVisibilityPreferences {...p} revealScenario={revealScenario} onRevealHandled={onRevealHandled} /></section>
}
const tick = () => new Promise(resolve => setTimeout(resolve, 40))
async function run() {
 for (const scope of ['workspace', 'project']) for (const failed of [false, true]) {
  localStorage.clear()
  localStorage.setItem(scope === 'workspace' ? 'dsh.workbench.scenarios.v1:legacy' : 'dsh.workbench.scenarios.project.v1:' + JSON.stringify(['legacy','A']), JSON.stringify({schemaVersion:1,enabled:[]}))
  const original = Storage.prototype.setItem
  if (failed) Storage.prototype.setItem = () => { throw new Error('quota') }
  const node = document.createElement('div'); document.body.append(node)
  const root = createRoot(node); root.render(<><View name="home"/><View name="navigation"/></>); await tick()
  const before = [...node.querySelectorAll('output')].map(e => e.textContent)
  const select = node.querySelector('select'); select.value = scope; select.dispatchEvent(new Event('change', {bubbles:true})); await tick()
  ;[...node.querySelectorAll('#home button')].find(e => e.textContent === '恢复全部场景').click(); await tick()
  const after = [...node.querySelectorAll('output')].map(e => e.textContent)
  results.push({scope,failed,before,after,warning:node.textContent.includes('保存失败')})
  // A successful reset clears the failed-write fallback before the next legacy fixture.
  Storage.prototype.setItem = original
  ;[...node.querySelectorAll('#home button')].find(e => e.textContent === '恢复全部场景').click(); await tick()
  root.unmount(); node.remove()
 }
 // A hidden-page recovery target should open and focus exactly the hidden scene without changing preferences.
 localStorage.clear()
 localStorage.setItem('dsh.workbench.scenarios.project.v1:' + JSON.stringify(['legacy','A']), JSON.stringify({schemaVersion:1,enabled:['requirements','ui-design','development','review','release']}))
 const container = document.createElement('div'); container.style.cssText='height:180px;overflow:auto'; document.body.append(container)
 const style=document.createElement('style');style.textContent='#recovery .twb-scenario-option {display:flex;height:54px;align-items:center}';document.head.append(style)
 const rendered = createRoot(container)
 let handled = 0
 const onRevealHandled = () => { handled++; rendered.render(<View name="recovery" onRevealHandled={onRevealHandled}/>) }
 rendered.render(<View name="recovery" revealScenario="testing" onRevealHandled={onRevealHandled}/>)
 await tick()
 const details = container.querySelector('details')
 const testing = [...details.querySelectorAll('input')].find(x=>x.parentElement.textContent.startsWith('测试'))
 const labelRect=testing.closest('label').getBoundingClientRect();const viewport=container.getBoundingClientRect()
 const recovery = {open:details.open,focused:document.activeElement===testing,checked:testing.checked,handled,scope:details.querySelector('select').value,before:container.querySelector('output').textContent,labelVisible:labelRect.top>=viewport.top-1&&labelRect.bottom<=viewport.bottom+1}
 details.querySelector('summary').click(); await tick()
 recovery.closedByUser = !details.open
 rendered.unmount(); container.remove();style.remove()
 const ordinary = document.createElement('div'); document.body.append(ordinary)
 const ordinaryRoot=createRoot(ordinary); ordinaryRoot.render(<View name="regular"/>); await tick()
 recovery.ordinaryClosed=!ordinary.querySelector('details').open
 ordinaryRoot.unmount(); ordinary.remove()
 document.querySelector('#results').textContent = JSON.stringify({rows:results,recovery})
}
run().catch(error => { document.querySelector('#results').textContent = error.stack })
`)
    await build({ entryPoints: [entry], bundle: true, outfile: join(home, 'fixture.js'), platform: 'browser', nodePaths: [join(root, 'packages/dev-workbench/node_modules'), join(root, 'node_modules')], define: { 'process.env.NODE_ENV': '"production"' } })
    const html = join(home, 'fixture.html')
    await writeFile(html, '<meta charset="utf-8"><pre id="results"></pre><script src="fixture.js"></script>')
    const { stdout } = await promisify(execFile)(browser, ['--headless', '--no-sandbox', '--disable-gpu', '--disable-logging', '--virtual-time-budget=5000', '--user-data-dir=' + join(home, 'profile'), '--dump-dom', pathToFileURL(html).href], { timeout: 20000, maxBuffer: 4_000_000, windowsHide: true })
    const result = JSON.parse(stdout.match(/<pre id="results">(.*?)<\/pre>/)?.[1] ?? 'null')
    const { rows, recovery } = result
    expect(rows).toHaveLength(4)
    expect(recovery).toMatchObject({ open: true, focused: true, checked: false, handled: 1, scope: 'project', before: 'requirements,ui-design,development,review,release', closedByUser: true, ordinaryClosed: true, labelVisible: true })
    for (const row of rows) {
      expect(row.before).toEqual(['', ''])
      expect(row.after[0].split(',')).toHaveLength(6)
      expect(row.after[1]).toBe(row.after[0])
      expect(row.warning).toBe(row.failed)
    }
  } finally {
    // Windows Chromium subprocesses may retain profile logs briefly after the main process exits.
    await rm(home, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 })
  }
}, 30000)
