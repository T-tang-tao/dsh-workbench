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

it.skipIf(!existsSync(browser))('does not read nonexistent default environment and reconciles authoritative environment list', async () => {
  const scratch = join(root, '..', 'tmp', 'environment-empty-040', 'scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'fixture-'))
  try {
    const bundle = await build({ stdin: { loader: 'jsx', resolveDir: join(root, 'packages/dev-workbench'), contents: `
      import React,{useSyncExternalStore} from 'react';import {createRoot} from 'react-dom/client';
      import {WorkbenchStore} from './src/client/store.ts';import {Environments} from './src/client/modules/Environments.tsx';
      const ok=value=>Promise.resolve({ok:true,value}), project={id:'demo',path:'C:/workspace/demo',name:'Demo'}, calls=[], healthCalls=[];
      let rows=[];const api={workspace:()=>ok({configured:true,workspaceRoot:'C:/workspace',pythonExecutable:'python',runtimeRoot:'runtime',message:'',revision:'ws',projects:[project]}),project:()=>ok({project,environments:rows,cases:[],defaultEnv:'test',defaultSuite:'all',defaultLevel:'all',defaultReport:'json'}),environments:()=>ok({projectId:'demo',revision:'rev',defaultEnv:'test',environments:rows}),environmentDocument:(_p,id)=>{calls.push(id);return rows.some(r=>r.id===id)?ok({projectId:'demo',id,path:'C:/workspace/demo/test_data/env-'+id+'.yaml',raw:'{}',dataJson:'{}',error:'',revision:'rev',defaultEnv:'test'}):Promise.resolve({ok:false,error:'Environment does not exist: '+id})},environmentHealth:(_p,id)=>{healthCalls.push(id);return Promise.resolve({ok:false,error:'unexpected probe'})}};
      const store=new WorkbenchStore(api),mount=createRoot(document.querySelector('main'));const tick=()=>new Promise(r=>setTimeout(r,120));
      const View=()=>{const state=useSyncExternalStore(store.subscribe,store.getSnapshot,store.getSnapshot);return <Environments store={store} state={state} navigate={()=>{}} onAgent={()=>{}}/>};
      const snapshot=()=>({calls:[...calls],healthCalls:[...healthCalls],env:store.getSnapshot().filters.env,selected:[...document.querySelectorAll('.twb-env-list-item[aria-pressed="true"]')].map(x=>x.querySelector('strong')?.textContent),healthDisabled:[...document.querySelectorAll('.twb-env-health button')].map(x=>x.disabled),error:store.getSnapshot().error,body:document.querySelector('main').innerText.slice(0,600)});
      async function run(){await store.loadWorkspace();mount.render(<View/>);await tick();await tick();const empty=snapshot();rows=[{id:'other',address:'localhost',isDefault:false}];await store.loadEnvironments(true);await tick();await tick();const added=snapshot();rows=[...rows,{id:'third',address:'localhost',isDefault:false}];await store.loadEnvironments(true);store.updateFilters({env:'third'});await tick();await tick();const changed=snapshot();rows=[];await store.loadEnvironments(true);await tick();await tick();const removed=snapshot();mount.unmount();document.querySelector('#result').textContent=JSON.stringify({empty,added,changed,removed})}
      run().catch(e=>{document.querySelector('#result').textContent=JSON.stringify({error:String(e)})});
      ` }, bundle: true, platform: 'browser', write: false, logLevel: 'silent' })
    const html = join(home, 'index.html')
    await writeFile(html, '<main></main><pre id="result"></pre><script>' + bundle.outputFiles[0].text + '</script>', 'utf8')
    const { stdout } = await promisify(execFile)(browser, ['--headless', '--disable-gpu', '--disable-logging', '--disable-extensions', '--disable-background-networking', '--virtual-time-budget=10000', '--user-data-dir=' + join(home,'profile'), '--dump-dom', pathToFileURL(html).href], { encoding: 'utf8', timeout: 45_000, maxBuffer: 4_000_000, windowsHide: true })
    const raw = stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1]
    expect(raw).toBeTruthy()
    const value = JSON.parse(raw!)
    expect(value.error).toBeUndefined()
    expect(value.empty).toMatchObject({calls:[],healthCalls:[],env:'',selected:[],healthDisabled:[true,true],error:''})
    expect(value.added).toMatchObject({calls:['other'],env:'other',selected:['other'],healthDisabled:[false,false],error:''})
    expect(value.changed).toMatchObject({calls:['other','third'],env:'third',selected:['third'],error:''})
    expect(value.removed).toMatchObject({calls:['other','third'],healthCalls:[],env:'',selected:[],healthDisabled:[true,true],error:''})
  } finally { await rm(home, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 }) }
}, 60_000)
