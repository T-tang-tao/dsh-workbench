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
it.skipIf(!existsSync(browser))('refreshes a second client on focus without silently rebasing unsaved edits', async () => {
  const scratch = join(root, '..', 'tmp', 'issue-195', 'scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'focus-'))
  try {
    const entry = join(home, 'fixture.tsx')
    await writeFile(entry, `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { useScenarioComposition } from ${JSON.stringify(join(root, 'packages/dev-workbench/src/scenarios/client/useScenarioComposition.ts'))}
import { ScenarioCompositionSettings } from ${JSON.stringify(join(root, 'packages/dev-workbench/src/scenarios/client/ScenarioCompositionSettings.tsx'))}
let view = {projectId:'A',projectRevision:1,workspaceRevision:0,projectRequestedIds:['requirements'],enabled:['requirements'],diagnostics:[]}
let writes = 0
const api = {
 getScenarioComposition: async () => ({ok:true,value:view}),
 saveScenarioComposition: async input => {
   if (input.expectedProjectRevision !== view.projectRevision) throw Error('stale')
   writes++
   view = {...view,projectRevision:view.projectRevision+1,projectRequestedIds:input.requestedIds,enabled:input.requestedIds}
   return {ok:true,value:view}
 }
}
function Client() {
 const resource = useScenarioComposition(api,'workspace','A',true)
 return <><output>{resource.view?.projectRevision}</output><ScenarioCompositionSettings resource={resource} projectId="A"/></>
}
const tick = () => new Promise(resolve => setTimeout(resolve,80))
async function run() {
 const [first,second] = [1,2].map(() => {
   const el = document.body.appendChild(document.createElement('section'))
   createRoot(el).render(<Client/>)
   return el
 })
 await tick()
 const save = el => el.querySelector('.twb-primary')
 second.querySelectorAll('input')[1].click()
 first.querySelectorAll('input')[2].click()
 await tick()
 save(first).click()
 await tick()
 window.dispatchEvent(new Event('focus'))
 await tick()
 const before = {revision:second.querySelector('output').textContent, retained:second.querySelectorAll('input')[1].checked,
   locked:save(second).disabled, warning:!!second.querySelector('[role=alert]')}
 save(second).click()
 await tick()
 const reset = [...second.querySelectorAll('button')].find(b=>b.textContent.includes('放弃草稿'))
 reset?.click()
 await tick()
 document.querySelector('#results').textContent = JSON.stringify({...before,writes,updated:second.querySelectorAll('input')[2].checked})
}
run().catch(error => { document.querySelector('#results').textContent = error.stack })
`)
    await build({ entryPoints: [entry], bundle: true, outfile: join(home, 'fixture.js'), platform: 'browser', nodePaths: [join(root, 'packages/dev-workbench/node_modules'), join(root, 'node_modules')], define: { 'process.env.NODE_ENV': '"production"' } })
    const html = join(home, 'fixture.html')
    await writeFile(html, '<meta charset="utf-8"><pre id="results"></pre><script src="fixture.js"></script>')
    const { stdout } = await promisify(execFile)(browser, ['--headless', '--no-sandbox', '--disable-gpu', '--disable-logging', '--virtual-time-budget=5000', '--user-data-dir=' + join(home, 'profile'), '--dump-dom', pathToFileURL(html).href], { timeout: 20000, maxBuffer: 4_000_000, windowsHide: true })
    const result = JSON.parse(stdout.match(/<pre id="results">(.*?)<\/pre>/)?.[1] ?? 'null')
    expect(result).toEqual({ revision: '2', retained: true, locked: true, warning: true, writes: 1, updated: true })
  } finally {
    // Windows Chromium subprocesses may retain profile logs briefly after the main process exits.
    await rm(home, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 })
  }
}, 30000)
