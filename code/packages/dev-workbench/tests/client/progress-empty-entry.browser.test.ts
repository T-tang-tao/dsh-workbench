import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..')
const browser=process.env.DSH_LAYOUT_BROWSER||(process.platform==='win32'?join(process.env['ProgramFiles(x86)']??'C:/Program Files (x86)','Microsoft/Edge/Application/msedge.exe'):'/usr/bin/chromium')
it.skipIf(!existsSync(browser)).each([{registered:false,handoff:false},{registered:true,handoff:false},{registered:true,handoff:true},{registered:true,handoff:true,missing:true}])('renders a usable no-Work entry (registered project and initialization handoff: %j) without retaining or binding a session',async({registered,handoff,missing=false})=>{
 const scratch=join(root,'..','tmp','272-ui-entry','scratch');await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'entry-'))
 try{
 const bundle=await build({stdin:{loader:'jsx',resolveDir:join(root,'packages/dev-workbench'),contents:`
 import React from 'react';import {createRoot} from 'react-dom/client';import {ImmersiveProgress} from './src/superagent/client/ImmersiveProgress.tsx';
 const calls=[],ok=value=>Promise.resolve({ok:true,value}),registered=${JSON.stringify(registered)},handoff=${JSON.stringify(handoff)},missing=${JSON.stringify(missing)};let reads=0;
 const props={api:{listWorkPage:req=>{calls.push('list:'+req.projectId);return ok({items:[],total:0,hasMore:false})}},readWorkspace:()=>{reads++;return Promise.resolve({projects:registered?[...(handoff?[{id:'old',name:'Old Project'}]:[]),...(missing&&reads===1?[]:[{id:'P',name:'Project P'}])]:[],selectedProjectId:handoff?'old':registered?'P':'stale'})},readTickets:id=>{calls.push('tickets:'+id);return Promise.resolve([])},sessions:{retain:()=>{calls.push('retain');throw Error('unexpected retain')}},bindController:()=>{calls.push('bind');return Promise.resolve('')},SessionProvider:()=>null,renderConversation:()=>null,renderBoard:()=>{calls.push('board');return null},initialProjectId:handoff?'P':undefined,consumeInitialProject:()=>{},preferredProject:()=> handoff?'old':'stale',rememberProject:()=>{},preferredWork:()=> registered&&!handoff?'':'stale-work',rememberWork:()=>{},manageWork:()=>calls.push('manage-work'),openProjects:()=>calls.push('projects'),openWorkEntry:()=>calls.push('work-entry'),initializations:<details aria-label="项目初始化历史"><summary>项目初始化历史 (1)</summary><button onClick={()=>calls.push('history')}>已有初始化</button></details>};
 createRoot(document.querySelector('main')).render(<ImmersiveProgress {...props}/>);
 const wait=ms=>new Promise(r=>setTimeout(r,ms));const visible=e=>!!e&&e.getClientRects().length>0;const button=label=>[...document.querySelectorAll('button')].find(e=>e.textContent.trim()===label);
 async function run(){await wait(300);let missingOk=true;if(missing){missingOk=document.body.textContent.includes('新项目列表尚未同步')&&calls.length===0;button('重新读取项目列表')?.click();await wait(300);}const main=document.querySelector('[aria-label="项目推进起始页"]');const history=document.querySelector('details[aria-label="项目初始化历史"]');const project=button(registered?'提出工作目标':'新建或接入项目'),manage=button('查看全部工作');const result={guide:!!main&&visible(main)&&main.textContent.includes(registered?'当前项目还没有工作':'还没有登记项目'),projectAction:visible(project),manageAction:visible(manage),historyCollapsed:!!history&&!history.open,oldProjectSelector:!!document.querySelector('select[aria-label="当前项目"]'),oldFlow:document.body.textContent.includes('选择工作，查看流程与主控对话。')};project?.click();manage?.click();if(history){history.open=true;await wait(80);button('已有初始化')?.click()}result.calls=calls;if(missing)result.missingOk=missingOk;document.querySelector('#result').textContent=JSON.stringify(result)}run().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)}));
 `},bundle:true,platform:'browser',format:'iife',write:false});
 const css=await readFile(join(root,'packages/dev-workbench/src/client/styles.css'),'utf8');const html=join(home,'fixture.html');await writeFile(html,'<!doctype html><meta charset="utf-8"><style>'+css+'</style><main style="height:700px;width:420px"></main><pre id="result"></pre><script>'+bundle.outputFiles[0].text+'</script>','utf8');
 const {stdout}=await promisify(execFile)(browser,['--headless','--disable-gpu','--disable-logging','--disable-extensions','--disable-background-networking','--window-size=460,800','--virtual-time-budget=5000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(html).href],{encoding:'utf8',timeout:30000,maxBuffer:4_000_000,windowsHide:true});
 const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy();expect(JSON.parse(raw!)).toEqual({guide:true,projectAction:true,manageAction:true,historyCollapsed:true,oldProjectSelector:registered,oldFlow:false,calls:registered?['tickets:P','list:P','work-entry','manage-work','history']:['projects','manage-work','history'],...(missing?{missingOk:true}:{})});
 }finally{await rm(home,{recursive:true,force:true,maxRetries:12,retryDelay:200})}
},40_000)


it.skipIf(!existsSync(browser))('opens the exact selected draft from project progress without dispatching an Agent',async()=>{
 const scratch=join(root,'..','tmp','272-ui-entry','scratch');await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'draft-link-'))
 try{
 const bundle=await build({stdin:{loader:'jsx',resolveDir:join(root,'packages/dev-workbench'),contents:`
 import React from 'react';import {createRoot} from 'react-dom/client';import {ImmersiveProgress} from './src/superagent/client/ImmersiveProgress.tsx';
 const A='3f2947de-9650-4a40-af45-97e30b62b12c',B='b897a902-a2df-48be-b3e4-a865e792ed58',works=[{workId:A,title:'Draft A',status:'draft',projectLinks:[{projectId:'P',isPrimary:false}]},{workId:B,title:'Draft B',status:'draft',projectLinks:[{projectId:'P',isPrimary:false}]}],calls=[];
 const ok=value=>Promise.resolve({ok:true,value}),props={api:{listWorkPage:req=>{const items=works.filter(w=>!req.query||w.workId===req.query);return ok({items,total:items.length,hasMore:false})}},readWorkspace:()=>Promise.resolve({projects:[{id:'P',name:'Project P'}],selectedProjectId:'P'}),readTickets:()=>Promise.resolve([]),sessions:{retain:()=>{calls.push('retain');throw Error('unexpected retain')}},bindController:()=>{calls.push('bind');return Promise.resolve('')},SessionProvider:()=>null,renderConversation:()=>null,renderBoard:()=>null,preferredProject:()=> 'P',rememberProject:()=>{},preferredWork:()=> A,rememberWork:()=>{},manageWork:id=>calls.push(typeof id==='string'?id:'all'),openProjects:()=>{},openWorkEntry:()=>{}};
 createRoot(document.querySelector('main')).render(<ImmersiveProgress {...props}/>);
 const tick=()=>new Promise(r=>setTimeout(r,150));const button=text=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===text),row=text=>[...document.querySelectorAll('button')].find(b=>b.textContent.includes(text));
 async function run(){await tick();row('Draft B')?.click();await tick();await tick();const direct=button('打开当前工作详情');const hasButton=!!direct;direct?.click();button('管理工作')?.click();document.querySelector('#result').textContent=JSON.stringify({hasButton,calls})}run().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)}));
 `},bundle:true,platform:'browser',format:'iife',write:false});
 const css=await readFile(join(root,'packages/dev-workbench/src/client/styles.css'),'utf8');const html=join(home,'fixture.html');await writeFile(html,'<!doctype html><meta charset="utf-8"><style>'+css+'</style><main style="height:700px;width:1280px"></main><pre id="result"></pre><script>'+bundle.outputFiles[0].text+'</script>','utf8');
 const {stdout}=await promisify(execFile)(browser,['--headless','--disable-gpu','--disable-logging','--disable-extensions','--disable-background-networking','--window-size=1280,800','--virtual-time-budget=5000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(html).href],{encoding:'utf8',timeout:30000,maxBuffer:4_000_000,windowsHide:true});
 const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy();expect(JSON.parse(raw!)).toEqual({hasButton:true,calls:['b897a902-a2df-48be-b3e4-a865e792ed58','all']});
 }finally{await rm(home,{recursive:true,force:true,maxRetries:12,retryDelay:200})}
},40_000)

it.skipIf(!existsSync(browser))('updates the current Work status and sidebar when its board creates a linked ticket without remounting',async()=>{
 const scratch=join(root,'..','tmp','272-ui-entry','scratch');await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'live-ticket-'))
 try{
 const bundle=await build({stdin:{loader:'jsx',resolveDir:join(root,'packages/dev-workbench'),contents:`
 import React,{useEffect} from 'react';import {createRoot} from 'react-dom/client';import {ImmersiveProgress} from './src/superagent/client/ImmersiveProgress.tsx';
 const A='3f2947de-9650-4a40-af45-97e30b62b12c',work={workId:A,title:'Draft A',status:'draft',projectLinks:[{projectId:'P',isPrimary:true}],mainControl:{sessionId:'sa-work-'+A,projectId:'P'}};
 const listeners=new Set();let snapshot={projectId:'P',tickets:[],board:{project:{id:'P'},tickets:[],tasks:[]}};
 const source={subscribe:listener=>{listeners.add(listener);return()=>listeners.delete(listener)},snapshot:()=>snapshot,open:()=>{}};
 function Board({directory}){useEffect(()=>{directory(source);return()=>directory(undefined)},[]);return <div data-board>board</div>}
 const ok=value=>Promise.resolve({ok:true,value}),props={api:{listWorkPage:()=>ok({items:[work],total:1,hasMore:false})},readWorkspace:()=>Promise.resolve({projects:[{id:'P',name:'Project P'}],selectedProjectId:'P'}),readTickets:()=>Promise.resolve([]),sessions:{retain:()=>{throw Error('unexpected retain')}},bindController:()=>{throw Error('unexpected bind')},SessionProvider:()=>null,renderConversation:()=>null,renderBoard:(session,open,select,inspect,directory)=><Board directory={directory}/>,preferredProject:()=> 'P',rememberProject:()=>{},preferredWork:()=> A,rememberWork:()=>{},manageWork:()=>{},openProjects:()=>{},openWorkEntry:()=>{}};
 createRoot(document.querySelector('main')).render(<ImmersiveProgress {...props}/>);const tick=()=>new Promise(r=>setTimeout(r,150));const status=()=>document.querySelector('.twb-progress-board')?.textContent.includes('尚未创建执行单');const draftGroup=()=>[...document.querySelectorAll('summary')].some(e=>e.textContent.includes('未创建执行单'));const label=()=>document.querySelector('.twb-progress-work small')?.textContent;
 async function run(){await tick();await tick();const before={draft:status(),group:draftGroup()};const ticket={ticketId:'T',title:'Synthetic ticket',projectId:'P',revision:1,status:'READY',links:[{kind:'work',id:A}]};snapshot={projectId:'P',tickets:[ticket],board:{project:{id:'P'},tickets:[{ticket}],tasks:[{ticket,nodes:[]}]}};listeners.forEach(f=>f());await tick();await tick();document.querySelector('#result').textContent=JSON.stringify({before,after:{draft:status(),group:draftGroup(),linked:label()?.includes('执行单'),staleDraft:label()?.includes('草稿')}})}run().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)}));
 `},bundle:true,platform:'browser',format:'iife',write:false});
 const html=join(home,'fixture.html');await writeFile(html,'<!doctype html><meta charset="utf-8"><main></main><pre id="result"></pre><script>'+bundle.outputFiles[0].text+'</script>','utf8');
 const {stdout}=await promisify(execFile)(browser,['--headless','--disable-gpu','--disable-logging','--disable-extensions','--disable-background-networking','--window-size=1280,800','--virtual-time-budget=5000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(html).href],{encoding:'utf8',timeout:30000,maxBuffer:4_000_000,windowsHide:true});
 const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy();expect(JSON.parse(raw!)).toEqual({before:{draft:true,group:true},after:{draft:false,group:false,linked:true,staleDraft:false}});
 }finally{await rm(home,{recursive:true,force:true,maxRetries:12,retryDelay:200})}
},40_000)

it.skipIf(!existsSync(browser))('honors the workspace-selected project on progress entry and shares subsequent project selection',async()=>{
 const scratch=join(root,'..','tmp','272-ui-entry','scratch');await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'project-follow-'))
 try{
 const bundle=await build({stdin:{loader:'jsx',resolveDir:join(root,'packages/dev-workbench'),contents:`
 import React from 'react';import {createRoot} from 'react-dom/client';import {ImmersiveProgress} from './src/superagent/client/ImmersiveProgress.tsx';
 const calls=[],changes=[],ok=value=>Promise.resolve({ok:true,value});const props={api:{listWorkPage:req=>{calls.push(req.projectId);return ok({items:[],total:0,hasMore:false})}},readWorkspace:()=>Promise.resolve({projects:[{id:'P',name:'Old Project'},{id:'Q',name:'Current Project'}],selectedProjectId:'P'}),readTickets:()=>Promise.resolve([]),sessions:{retain:()=>{throw Error('unexpected retain')}},bindController:()=>{throw Error('unexpected bind')},SessionProvider:()=>null,renderConversation:()=>null,renderBoard:()=>null,workspaceProjectId:'Q',rememberWorkspaceProject:id=>changes.push(id),preferredProject:()=> 'P',rememberProject:()=>{},preferredWork:()=>'',rememberWork:()=>{},manageWork:()=>{},openProjects:()=>{},openWorkEntry:()=>{}};
 createRoot(document.querySelector('main')).render(<ImmersiveProgress {...props}/>);const tick=()=>new Promise(r=>setTimeout(r,150));const select=()=>document.querySelector('select[aria-label="当前项目"]');
 async function run(){await tick();await tick();const initial=select()?.value;const field=select();field.value='P';field.dispatchEvent(new Event('change',{bubbles:true}));await tick();await tick();document.querySelector('#result').textContent=JSON.stringify({initial,switched:select()?.value,calls,changes})}run().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)}));
 `},bundle:true,platform:'browser',format:'iife',write:false});
 const html=join(home,'fixture.html');await writeFile(html,'<!doctype html><meta charset="utf-8"><main></main><pre id="result"></pre><script>'+bundle.outputFiles[0].text+'</script>','utf8');
 const {stdout}=await promisify(execFile)(browser,['--headless','--disable-gpu','--disable-logging','--disable-extensions','--disable-background-networking','--window-size=1280,800','--virtual-time-budget=5000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(html).href],{encoding:'utf8',timeout:30000,maxBuffer:4_000_000,windowsHide:true});
 const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy();expect(JSON.parse(raw!)).toEqual({initial:'Q',switched:'P',calls:['Q','P'],changes:['P']});
 }finally{await rm(home,{recursive:true,force:true,maxRetries:12,retryDelay:200})}
},40_000)
