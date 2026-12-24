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

it.skipIf(!existsSync(browser))('rebinds an existing Work before exposing its native conversation; fails closed and ignores stale bindings', async () => {
  const scratch = join(root, '..', 'tmp', 'workbench-optimization-p18-control-recovery', 'scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'control-'))
  try {
    const bundle = await build({ stdin: { loader: 'jsx', resolveDir: join(root, 'packages/dev-workbench'), contents: `
      import React from 'react'; import {createRoot} from 'react-dom/client';
      import {ImmersiveProgress} from './src/superagent/client/ImmersiveProgress.tsx';
      const A='3f2947de-9650-4a40-af45-97e30b62b12c', B='b897a902-a2df-48be-b3e4-a865e792ed58';
      const work=id=>({workId:id,title:id===A?'Work A':'Work B',status:'in_progress',projectLinks:[{projectId:'P',isPrimary:true}],mainControl:{sessionId:'sa-work-'+id,projectId:'P'}});
      const ok=value=>Promise.resolve({ok:true,value}), tick=()=>new Promise(r=>setTimeout(r,100));
      const fixture=()=>{
        const binds=[],retained=[],pending=[];const node=document.createElement('div');document.body.append(node);const root=createRoot(node);
        const props={api:{listProjectWorks:()=>ok([work(A),work(B)]),getWork:id=>ok(work(id))},readWorkspace:()=>Promise.resolve({projects:[{id:'P',name:'Synthetic'}],selectedProjectId:'P'}),readTickets:()=>Promise.resolve([A,B].map(id=>({status:'READY',links:[{kind:'work',id}]}))),sessions:{retain:(id)=>{retained.push(id);return {sessionId:id,ready:Promise.resolve(),release(){}}}},SessionProvider:({session,children})=><section data-session={session.sessionId}>{children}</section>,renderConversation:()=> <span data-composer>native conversation</span>,renderBoard:()=> <div>board</div>,preferredProject:()=> 'P',rememberProject:()=>{},preferredWork:()=> A,rememberWork:()=>{},manageWork:()=>{},bindController:(id,sessionId)=>new Promise((resolve,reject)=>{binds.push([id,sessionId]);pending.push({id,sessionId,resolve,reject})})};
        root.render(<ImmersiveProgress {...props}/>);return {node,root,binds,retained,pending,visible:()=>node.querySelector('[data-session]')?.getAttribute('data-session')??null};
      };
      async function run(){
        const f=fixture();await tick();await tick();const initial={binds:[...f.binds],retained:[...f.retained],visible:f.visible()};
        f.pending[0]?.reject(new Error('blocked'));await tick();const retry=[...f.node.querySelectorAll('button')].find(e=>e.textContent==='重试恢复主控');
        const failure={retry:!!retry,retained:[...f.retained],visible:f.visible()};retry?.click();await tick();if(f.pending[1])f.pending[1].resolve('sa-work-'+A);await tick();await tick();
        const recovered={binds:[...f.binds],retained:[...f.retained],visible:f.visible()};f.root.unmount();f.node.remove();
        const g=fixture();await tick();await tick();[...g.node.querySelectorAll('button')].find(e=>e.textContent==='Work B')?.click();await tick();await tick();
        g.pending[0]?.resolve('sa-work-'+A);await tick();const stale={retained:[...g.retained],visible:g.visible()};g.pending.find(p=>p.id===B)?.resolve('sa-work-'+B);await tick();await tick();
        const switched={binds:[...g.binds],retained:[...g.retained],visible:g.visible()};g.root.unmount();g.node.remove();
        document.querySelector('#result').textContent=JSON.stringify({initial,failure,recovered,stale,switched});
      }run().catch(e=>{document.querySelector('#result').textContent=JSON.stringify({error:String(e)})});
    ` }, bundle: true, platform: 'browser', format: 'iife', write: false })
    const html = join(home, 'fixture.html')
    await writeFile(html, '<!doctype html><meta charset="utf-8"><pre id="result"></pre><script>'+bundle.outputFiles[0].text+'</script>', 'utf8')
    const { stdout } = await promisify(execFile)(browser, ['--headless', '--disable-gpu', '--disable-logging', '--disable-extensions', '--disable-background-networking', '--virtual-time-budget=5000', '--user-data-dir='+join(home,'profile'), '--dump-dom', pathToFileURL(html).href], { encoding: 'utf8', timeout: 30000, maxBuffer: 4_000_000, windowsHide: true })
    const raw = stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1]
    expect(raw).toBeTruthy()
    const a='3f2947de-9650-4a40-af45-97e30b62b12c', b='b897a902-a2df-48be-b3e4-a865e792ed58', sa='sa-work-'+a, sb='sa-work-'+b
    expect(JSON.parse(raw!)).toEqual({initial:{binds:[[a,sa]],retained:[],visible:null},failure:{retry:true,retained:[],visible:null},recovered:{binds:[[a,sa],[a,sa]],retained:[sa],visible:sa},stale:{retained:[],visible:null},switched:{binds:[[a,sa],[b,sb]],retained:[sb],visible:sb}})
  } finally { await rm(home, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 }) }
}, 40_000)
