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

it.skipIf(!existsSync(browser))('keeps invalid environment field edits and save gate across page remount and environment switching', async () => {
  const scratch = join(root, '..', 'tmp', '201-env-draft-validation', 'scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'draft-'))
  try {
    const bundle = await build({ stdin: { loader: 'jsx', resolveDir: join(root, 'packages/dev-workbench'), contents: `
      import React,{useSyncExternalStore} from 'react';import {createRoot} from 'react-dom/client';
      import {WorkbenchStore} from './src/client/store.ts';import {EnvironmentManager} from './src/client/modules/EnvironmentManager.tsx';
      const ok=value=>Promise.resolve({ok:true,value}), project={id:'demo',path:'C:/workspace/demo',name:'Demo'}, rows=[{id:'test',address:'localhost',isDefault:true},{id:'other',address:'localhost',isDefault:false}], data={http:{base_url:'http://localhost:8080',timeout:10,probe:{expected_status:[200]}},variables:{}}, writes=[];
      const api={workspace:()=>ok({configured:true,workspaceRoot:'C:/workspace',pythonExecutable:'python',runtimeRoot:'runtime',message:'',revision:'ws',projects:[project]}),project:()=>ok({project,environments:rows,cases:[],defaultEnv:'test',defaultSuite:'all',defaultLevel:'all',defaultReport:'json'}),environments:()=>ok({projectId:'demo',revision:'rev',defaultEnv:'test',environments:rows}),environmentDocument:(_p,id)=>ok({projectId:'demo',id,path:'C:/workspace/demo/test_data/env-'+id+'.yaml',raw:JSON.stringify(data),dataJson:JSON.stringify(data),error:'',revision:'rev',defaultEnv:'test'}),environmentOperation:req=>{writes.push(req);return Promise.resolve({ok:false,error:'unexpected write'})}};
      const store=new WorkbenchStore(api),mount=createRoot(document.querySelector('main'));const tick=()=>new Promise(r=>setTimeout(r,80));const until=async f=>{for(let i=0;i<80;i++){const v=f();if(v)return v;await tick()}throw Error('fixture timeout')};
      const button=t=>[...document.querySelectorAll('button')].find(e=>e.textContent.trim()===t), field=t=>[...document.querySelectorAll('label.twb-field')].find(e=>e.querySelector('span')?.textContent===t)?.querySelector('input'), state=(t)=>({value:field(t)?.value,invalid:field(t)?.getAttribute('aria-invalid'),saveDisabled:button('保存环境')?.disabled,discard:!!button('放弃草稿并重新读取'),alerts:[...document.querySelectorAll('[role=alert]')].map(x=>x.textContent)});
      const choose=async t=>{const b=await until(()=>button(t));b.click();await tick()}, set=async(t,v)=>{const e=await until(()=>field(t));Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,v);e.dispatchEvent(new Event('input',{bubbles:true}));await tick()};
      const View=()=>{const state=useSyncExternalStore(store.subscribe,store.getSnapshot,store.getSnapshot);return <EnvironmentManager store={store} state={state} navigate={()=>{}} onAgent={()=>{}} embedded/>};
      const show=async()=>{mount.render(<View/>);await until(()=>button('保存环境'));if(!field('HTTP 端口'))await choose('HTTP');await until(()=>field('HTTP 端口'))};
      const hide=async()=>{mount.render(<div>Another page</div>);await tick()};
      async function run(){await store.loadWorkspace();await show();
        await set('超时时间（秒）','11');await set('HTTP 端口','70000');const portInitial=state('HTTP 端口');await hide();await show();const portRestored=state('HTTP 端口');const timeoutAfter=field('超时时间（秒）').value;
        await set('HTTP 端口','8081');const corrected=state('HTTP 端口');
        await set('预期状态码','700');const statusInitial=state('预期状态码');await choose('参数');await choose('HTTP');const statusTab=state('预期状态码');document.querySelectorAll('.twb-env-list-item')[1].click();await until(()=>document.querySelector('.twb-env-list-item.is-active strong')?.textContent==='other');await tick();document.querySelectorAll('.twb-env-list-item')[0].click();await until(()=>field('预期状态码'));const statusEnv=state('预期状态码');
        await choose('放弃草稿并重新读取');await until(()=>button('重新读取'));if(!field('预期状态码'))await choose('HTTP');const discarded=state('预期状态码');
        await set('HTTP 端口','99999');const invalidOnly=state('HTTP 端口');await hide();await show();const invalidOnlyRestored=state('HTTP 端口');
        await choose('放弃草稿并重新读取');await until(()=>button('重新读取'));if(!field('HTTP 端口'))await choose('HTTP');const final=state('HTTP 端口');mount.unmount();
        document.querySelector('#result').textContent=JSON.stringify({portInitial,portRestored,timeoutAfter,corrected,statusInitial,statusTab,statusEnv,discarded,invalidOnly,invalidOnlyRestored,final,writes:writes.length})}
      run().catch(e=>{document.querySelector('#result').textContent=JSON.stringify({error:String(e)})});
      ` }, bundle: true, platform: 'browser', write: false, logLevel: 'silent' })
    const html = join(home, 'index.html')
    await writeFile(html, '<main></main><pre id="result"></pre><script>' + bundle.outputFiles[0].text + '</script>', 'utf8')
    const { stdout } = await promisify(execFile)(browser, ['--headless', '--disable-gpu', '--disable-logging', '--disable-extensions', '--disable-background-networking', '--virtual-time-budget=18000', '--user-data-dir=' + join(home,'profile'), '--dump-dom', pathToFileURL(html).href], { encoding: 'utf8', timeout: 45_000, maxBuffer: 4_000_000, windowsHide: true })
    const raw = stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1]
    expect(raw).toBeTruthy()
    const value = JSON.parse(raw!)
    expect(value.error).toBeUndefined()
    for (const field of ['portInitial','portRestored']) expect(value[field]).toMatchObject({value:'70000',invalid:'true',saveDisabled:true,discard:true})
    expect(value.timeoutAfter).toBe('11')
    expect(value.corrected).toMatchObject({value:'8081',invalid:'false',saveDisabled:false})
    for (const field of ['statusInitial','statusTab','statusEnv']) expect(value[field]).toMatchObject({value:'700',invalid:'true',saveDisabled:true,discard:true})
    expect(value.discarded).toMatchObject({value:'200',invalid:'false',saveDisabled:true,discard:false})
    for (const field of ['invalidOnly','invalidOnlyRestored']) expect(value[field]).toMatchObject({value:'99999',invalid:'true',saveDisabled:true,discard:true})
    expect(value.final).toMatchObject({value:'8080',invalid:'false',saveDisabled:true,discard:false})
    expect(value.writes).toBe(0)
  } finally { await rm(home, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 }) }
}, 60_000)
