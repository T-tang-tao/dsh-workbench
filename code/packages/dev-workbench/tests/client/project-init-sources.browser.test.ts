import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, relative, isAbsolute } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..')
const browser=process.env.DSH_LAYOUT_BROWSER||(process.platform==='win32'?join(process.env['ProgramFiles(x86)']??'C:/Program Files (x86)','Microsoft/Edge/Application/msedge.exe'):'/usr/bin/chromium')
it.skipIf(!existsSync(browser))('uses real modal controls to hand off local and remote-only sources without hidden fields',async()=>{
  const scratch=join(root,'..','tmp','project-init-source-contract-20261229','scratch');await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'fixture-'))
  try {
    const bundle=await build({stdin:{loader:'jsx',resolveDir:join(root,'packages/dev-workbench'),contents:`
      import React,{useSyncExternalStore} from 'react';import {createRoot} from 'react-dom/client';import {ProjectModal} from './src/client/Projects.tsx';import {WorkbenchStore} from './src/client/store.ts';
      const ok=value=>Promise.resolve({ok:true,value}),prompts=[],scans=[],sessions=[];
      const store=new WorkbenchStore({workspace:()=>ok({configured:true,workspaceRoot:'C:/assets',pythonExecutable:'python',runtimeRoot:'',message:'',revision:'workspace-1',projects:[],defaultProjectId:''}),inspectProjectInit:req=>{scans.push(req.sourcePath);return ok({configured:true,workspaceRoot:'C:/assets',expectedRevision:'workspace-1',projects:[],warnings:[],source:{path:req.sourcePath,exists:true,isDirectory:true,manifestPath:'',projectId:'',projectRoot:'C:/assets/demo',assetsDir:'',codeDir:req.sourcePath,workspaceDir:'',hasCode:true,hasWorkspace:false,git:{isRepository:true,dirty:false,branch:'main'}}})}});
      const services={uiWorkspace:{pickDirectory:async()=> 'C:/assets/demo/code'},workspaces:{create:async()=>({workspaceId:'fixture'})},sessions:{create:async req=>{sessions.push(req.agentPreset);return 'fixture-session-'+sessions.length},using:async(_id,_opts,cb)=>cb({binding:{session:{prompt:async message=>{prompts.push(message[0].text);return {ok:true,value:{accepted:true}}}}}})}};
      function UI(){const state=useSyncExternalStore(store.subscribe,store.getSnapshot);return state.projectDialog?<ProjectModal store={store} state={state} services={services} dialog={state.projectDialog} busy={false}/>:null}
      createRoot(document.querySelector('main')).render(<UI/>);const wait=()=>new Promise(r=>setTimeout(r,150));const submit=()=>document.querySelector('.twb-project-actions .twb-primary');const byText=t=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===t);
      async function run(){
       await store.loadWorkspace();store.openProjectInit();store.updateProjectDialog({source:'repository',codeSource:'local',assetSource:'preserve',id:'demo',remoteUrl:'https://example.invalid/stale',branch:'stale-branch',assetRemoteUrl:'https://example.invalid/stale-assets',assetsDir:'C:/assets/demo/workspace'});await wait();
       const localBlocked=submit().disabled;const localInput=!!document.querySelector('input[aria-label="\u672c\u5730\u4ee3\u7801\u76ee\u5f55"]');byText('\u9009\u62e9\u76ee\u5f55').click();await wait();await wait();const localReady=!submit().disabled;submit().click();await wait();const local=store.getSnapshot().projectInit;
       store.openProjectInit();store.updateProjectDialog({source:'repository',codeSource:'remote-only',assetSource:'skeleton',id:'remote',remoteUrl:'https://example.invalid/new',branch:'main',path:'C:/assets/stale-code',assetRemoteUrl:'https://example.invalid/stale-assets',assetBranch:'stale-assets-branch',assetsDir:'C:/assets/stale-assets'});await wait();const remoteReady=!submit().disabled;submit().click();await wait();const remote=store.getSnapshot().projectInit;
       document.querySelector('#result').textContent=JSON.stringify({localBlocked,localInput,localReady,remoteReady,scans,sessions,localPath:local?.path,localCodePath:local?.localCodePath,localRemote:local?.remoteUrl,localAssets:local?.assetsDir,localTopology:local?.gitTopology,remotePath:remote?.path,remoteUrl:remote?.remoteUrl,remoteCode:remote?.localCodePath||null,remoteAssets:remote?.assetsDir,remoteTopology:remote?.gitTopology,localPrompt:prompts[0]?.includes('acquisition: local-existing')&&prompts[0]?.includes('localCodePath: C:/assets/demo/code')&&!prompts[0]?.includes('example.invalid/stale'),remotePrompt:prompts[1]?.includes('acquisition: remote-only')&&prompts[1]?.includes('https://example.invalid/new')&&!prompts[1]?.includes('stale-assets')&&!prompts[1]?.includes('stale-code')})
      }run().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)}))
    `},bundle:true,platform:'browser',format:'iife',write:false})
    const html=join(home,'fixture.html');await writeFile(html,'<!doctype html><meta charset="utf-8"><main></main><pre id="result"></pre><script>'+bundle.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await promisify(execFile)(browser,['--headless','--disable-gpu','--disable-logging','--disable-extensions','--disable-background-networking','--window-size=1280,800','--virtual-time-budget=5000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(html).href],{encoding:'utf8',timeout:30000,maxBuffer:4_000_000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy();expect(JSON.parse(raw!)).toEqual({localBlocked:true,localInput:true,localReady:true,remoteReady:true,scans:['C:/assets/demo/code'],sessions:['project-init','project-init'],localPath:'C:/assets/demo',localCodePath:'C:/assets/demo/code',localRemote:'',localAssets:'C:/assets/demo/workspace',localTopology:'preserve',remotePath:'C:/assets/remote',remoteUrl:'https://example.invalid/new',remoteCode:null,remoteAssets:'',remoteTopology:'skip',localPrompt:true,remotePrompt:true})
  }finally{const r=relative(resolve(scratch),resolve(home));if(r&&!r.startsWith('..')&&!isAbsolute(r))await rm(home,{recursive:true,force:true,maxRetries:12,retryDelay:200})}
},40_000)
