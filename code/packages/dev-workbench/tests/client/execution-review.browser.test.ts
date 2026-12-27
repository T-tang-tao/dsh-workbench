import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const browser = process.env.DSH_LAYOUT_BROWSER || (process.platform === 'win32' ? join(process.env['ProgramFiles(x86)'] ?? 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe') : '/usr/bin/chromium')

it.skipIf(!existsSync(browser))('requires a fresh review before starting a test run', async () => {
  const scratch = join(root, '..', 'tmp', '201-run-review', 'scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'draft-'))
  try {
    const bundle = await build({ stdin: { loader: 'jsx', resolveDir: join(root, 'packages/dev-workbench'), contents: `
      import React from 'react'
      import {createRoot} from 'react-dom/client'
      import {flushSync} from 'react-dom'
      import {Execution} from './src/client/modules/Execution.tsx'
      const mount = createRoot(document.querySelector('main'))
      const starts = []
      const store = {
        getSnapshot: () => state, collectionCurrent: () => true,
        api: {historyPage: async () => ({ok:true, value:{items:[]}})},
        start: () => starts.push(state.filters.env),
      }
      let state = {
        loading: [], selected: ['one'], selection: 'selected', logs: {text: ''},
        project: {project:{name:'Demo'}}, filters: {projectId:'demo',env:'test',suite:'api',level:'all',keyword:'',report:'json',output:''},
        collection: {key:'sample',request:{env:'test',suite:'api'},value:{items:[{nodeid:'one',title:'One',priority:'P0',suite:'api'}],errors:[]}},
      }
      function render() { flushSync(() => mount.render(<Execution state={state} store={store} />)) }
      function press(label) {
        const b = Array.from(document.querySelectorAll('button')).find(b=>b.textContent===label)
        if (!b || b.disabled) throw Error('Button unavailable: '+label)
        b.focus()
        flushSync(() => b.click())
      }
      const out = {}
      try {
        render()
        press('核对运行范围')
        out.open = !!document.querySelector('dialog[open]')
        press('返回修改')
        out.cancelled = starts.length
        out.focus = document.activeElement.textContent
        press('核对运行范围')
        state = {...state,filters:{...state.filters,env:'other'}}
        render()
        out.stale = !!document.querySelector('dialog[open]')
        press('核对运行范围')
        out.correct = document.querySelector('dialog').textContent.includes('环境：other')
        press('确认运行')
        out.starts = starts
      } catch (error) { out.error = String(error) }
      document.querySelector('#result').textContent = JSON.stringify(out)
      ` }, bundle: true, platform: 'browser', write: false, logLevel: 'silent' })
    const html = join(home, 'index.html')
    await writeFile(html, '<main></main><pre id="result"></pre><script>' + bundle.outputFiles[0].text + '</script>', 'utf8')
    const { stdout } = await promisify(execFile)(browser, ['--headless', '--disable-gpu', '--disable-logging', '--disable-extensions', '--disable-background-networking', '--virtual-time-budget=18000', '--user-data-dir=' + join(home,'profile'), '--dump-dom', pathToFileURL(html).href], { encoding: 'utf8', timeout: 45_000, maxBuffer: 4_000_000, windowsHide: true })
    const raw = stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1]
    expect(raw).toBeTruthy()
    const value = JSON.parse(raw!)
    expect(value.error).toBeUndefined()
    expect(value).toEqual({ open: true, cancelled: 0, focus: '核对运行范围', stale: false, correct: true, starts: ['other'] })
  } finally { await rm(home, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 }) }
}, 60_000)
