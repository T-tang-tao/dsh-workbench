import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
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
        const props={api:{listWorkPage:req=>{const items=[work(A),work(B)].filter(w=>!req.query||w.workId===req.query);return ok({items,total:items.length,hasMore:false})},getWork:id=>ok(work(id))},readWorkspace:()=>Promise.resolve({projects:[{id:'P',name:'Synthetic'}],selectedProjectId:'P'}),readTickets:()=>Promise.resolve([A,B].map(id=>({status:'READY',links:[{kind:'work',id}]}))),sessions:{retain:(id)=>{retained.push(id);return {sessionId:id,ready:Promise.resolve(),release(){}}}},SessionProvider:({session,children})=><section data-session={session.sessionId}>{children}</section>,renderConversation:()=> <span data-composer>native conversation</span>,renderBoard:()=> <div>board</div>,preferredProject:()=> 'P',rememberProject:()=>{},preferredWork:()=> A,rememberWork:()=>{},manageWork:()=>{},bindController:(id,sessionId)=>new Promise((resolve,reject)=>{binds.push([id,sessionId]);pending.push({id,sessionId,resolve,reject})})};
        root.render(<ImmersiveProgress {...props}/>);return {node,root,binds,retained,pending,visible:()=>node.querySelector('[data-session]')?.getAttribute('data-session')??null};
      };
      async function run(){
        const f=fixture();await tick();await tick();[...f.node.querySelectorAll('button')].find(e=>e.textContent==='打开主控对话')?.click();await tick();const initial={binds:[...f.binds],retained:[...f.retained],visible:f.visible()};
        f.pending[0]?.reject(new Error('blocked'));await tick();const retry=[...f.node.querySelectorAll('button')].find(e=>e.textContent==='重试恢复主控');
        const failure={retry:!!retry,retained:[...f.retained],visible:f.visible()};retry?.click();await tick();if(f.pending[1])f.pending[1].resolve('sa-work-'+A);await tick();await tick();
        const recovered={binds:[...f.binds],retained:[...f.retained],visible:f.visible()};f.root.unmount();f.node.remove();
        const g=fixture();await tick();await tick();[...g.node.querySelectorAll('button')].find(e=>e.textContent==='打开主控对话')?.click();await tick();[...g.node.querySelectorAll('.twb-progress-work')].find(e=>e.title==='Work B')?.click();await tick();await tick();[...g.node.querySelectorAll('button')].find(e=>e.textContent==='打开主控对话')?.click();await tick();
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
it.skipIf(!existsSync(browser))('finds an older authorized Work beyond the first 100 in native project progress, with search and cursor paging', async () => {
  const scratch = join(root, '..', 'tmp', 'workbench-optimization-p58-progress', 'scratch')
  await mkdir(scratch,{recursive:true}); const home=await mkdtemp(join(scratch,'progress-'))
  try {
    const bundle=await build({stdin:{loader:'jsx',resolveDir:join(root,'packages/dev-workbench'),contents:`
      import React from 'react';import {createRoot} from 'react-dom/client';import {ImmersiveProgress} from './src/superagent/client/ImmersiveProgress.tsx';
      const id=n=>'w-'+String(n).padStart(3,'0'),all=Array.from({length:121},(_,i)=>({workId:id(i+1),title:'Work '+String(i+1).padStart(3,'0'),status:'draft',projectLinks:[{projectId:'P',isPrimary:true}]}));const calls=[],details=[],remembered=[],ok=value=>Promise.resolve({ok:true,value});const pause=ms=>new Promise(r=>setTimeout(r,ms)),until=async f=>{for(let i=0;i<100;i++){const v=f();if(v)return v;await pause(30)}throw Error('fixture timeout')};
      const api={listProjectWorks:({limit})=>ok(all.slice(0,limit)),listWorkPage:req=>{calls.push(req);const found=all.filter(w=>req.projectId==='P'&&(!req.query||w.title.includes(req.query)||w.workId===req.query)),offset=Number(req.cursor||0),items=found.slice(offset,offset+req.limit),next=offset+items.length;return ok({items,total:found.length,hasMore:next<found.length,nextCursor:next<found.length?String(next):undefined})},getWork:workId=>{details.push(workId);return ok(all.find(w=>w.workId===workId))}};
      const props={api,readWorkspace:()=>Promise.resolve({projects:[{id:'P',name:'Project P'},{id:'Q',name:'Project Q'}],selectedProjectId:'P'}),readTickets:()=>Promise.resolve(all.map(w=>({status:'READY',links:[{kind:'work',id:w.workId}]}))),sessions:{retain:()=>{throw Error('unexpected session')}},SessionProvider:()=>null,renderConversation:()=>null,renderBoard:()=>null,preferredProject:()=> 'P',rememberProject:()=>{},preferredWork:()=>'',rememberWork:id=>remembered.push(id),manageWork:()=>{},bindController:()=>{throw Error('unexpected binding')}};
      createRoot(document.querySelector('main')).render(<ImmersiveProgress {...props}/>);const rows=()=>[...document.querySelectorAll('.twb-progress-work')],row=n=>rows().find(x=>x.title==='Work '+String(n).padStart(3,'0')),search=()=>document.querySelector('.twb-progress-list input[aria-label="搜索工作"]'),more=()=>[...document.querySelectorAll('.twb-progress-list button')].find(x=>x.innerText==='加载更多'),set=(e,v)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,v);e.dispatchEvent(new Event('input',{bubbles:true}))};
      async function run(){await until(()=>rows().length===100);const out={initial:rows().length,oldInitially:!!row(121),hasSearch:!!search(),hasMore:!!more()};if(!out.hasSearch||!out.hasMore){document.querySelector('#result').textContent=JSON.stringify(out);return}set(search(),'Work 121');await until(()=>rows().length===1&&row(121));out.searched=row(121).title;row(121).click();await until(()=>row(121).getAttribute('aria-current')==='true');out.selected=row(121).getAttribute('aria-current');set(search(),'');await until(()=>rows().length===100);out.preserved=calls.filter(r=>r.query==='w-121').length===1;more().click();await until(()=>rows().length===121);out.paged=rows().length;out.selectedAfterPage=row(121).getAttribute('aria-current');out.validScopes=calls.every(r=>r.projectId==='P'&&r.queryMode==='title-id');out.usedCursor=calls.some(r=>r.cursor==='100');out.remembered=remembered;document.querySelector('#result').textContent=JSON.stringify(out)};run().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)}));
    `},bundle:true,platform:'browser',format:'iife',write:false});
    const html=join(home,'fixture.html');await writeFile(html,'<!doctype html><meta charset="utf-8"><main></main><pre id="result"></pre><script>'+bundle.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await promisify(execFile)(browser,['--headless','--disable-gpu','--disable-logging','--disable-extensions','--disable-background-networking','--virtual-time-budget=12000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(html).href],{encoding:'utf8',timeout:30000,maxBuffer:4_000_000,windowsHide:true});
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy()
    expect(JSON.parse(raw!)).toEqual({initial:100,oldInitially:false,hasSearch:true,hasMore:true,searched:'Work 121',selected:'true',preserved:true,paged:121,selectedAfterPage:'true',validScopes:true,usedCursor:true,remembered:['w-121']})
  } finally {await rm(home,{recursive:true,force:true,maxRetries:12,retryDelay:200})}
},40_000)

it.skipIf(!existsSync(browser))('restores an older preferred Work only in its owner project, ignores stale results and distinguishes paging errors', async () => {
  const scratch=join(root,'..','tmp','workbench-optimization-p58-progress','scratch');await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'progress-scope-'))
  try {
    const bundle=await build({stdin:{loader:'jsx',resolveDir:join(root,'packages/dev-workbench'),contents:`
      import React from 'react';import {createRoot} from 'react-dom/client';import {ImmersiveProgress} from './src/superagent/client/ImmersiveProgress.tsx';
      const old={workId:'903cfcb9-effb-4f34-90ca-0e91a745d121',title:'Old 121',status:'in_progress',mainControl:{sessionId:'sa-work-903cfcb9-effb-4f34-90ca-0e91a745d121',projectId:'P'},projectLinks:[{projectId:'P',isPrimary:true}]},foreign={workId:'foreign',title:'Foreign',status:'draft',projectLinks:[{projectId:'Q',isPrimary:true},{projectId:'P',isPrimary:false}]},first={workId:'first',title:'First',status:'draft',projectLinks:[{projectId:'P',isPrimary:true}]};let resolveTicket,resolveStale,fail=true;const held=[],binds=[],details=[],requests=[],ok=value=>Promise.resolve({ok:true,value}),page=(items,hasMore=false,nextCursor)=>({items,total:items.length,hasMore,nextCursor}),pause=ms=>new Promise(r=>setTimeout(r,ms)),until=async f=>{for(let i=0;i<100;i++){const v=f();if(v)return v;await pause(30)}throw Error('fixture timeout')};
      const api={listWorkPage:req=>{requests.push(req);if(req.projectId==='Q')return ok(page([]));if(req.query==='903cfcb9-effb-4f34-90ca-0e91a745d121')return ok(page([old]));if(req.query==='wait')return new Promise(r=>{resolveStale=()=>r({ok:true,value:page([old,foreign])})});if(req.cursor==='second'){if(fail){fail=false;return Promise.reject(Error('offline'))}return ok(page([old]))};return ok(page([first,foreign],true,'second'))},getWork:id=>{details.push(id);return ok(id===old.workId?old:first)}};
      const props={api,readWorkspace:()=>Promise.resolve({projects:[{id:'P',name:'Project P'},{id:'Q',name:'Project Q'}],selectedProjectId:'P'}),readTickets:p=>p==='P'?new Promise(r=>{resolveTicket=r}):Promise.resolve([]),sessions:{retain:id=>{held.push(id);return {sessionId:id,ready:Promise.resolve(),release(){}}}},SessionProvider:({session,children})=><section data-session={session.sessionId}>{children}</section>,renderConversation:()=> <span>native conversation</span>,renderBoard:()=> <div data-board>board</div>,preferredProject:()=> 'P',rememberProject:()=>{},preferredWork:()=> '903cfcb9-effb-4f34-90ca-0e91a745d121',rememberWork:()=>{},manageWork:()=>{},bindController:(workId,sessionId)=>{binds.push(workId);return Promise.resolve(sessionId)}};
      createRoot(document.querySelector('main')).render(<ImmersiveProgress {...props}/>);const rows=()=>[...document.querySelectorAll('.twb-progress-work')].map(x=>x.title),search=()=>document.querySelector('.twb-progress-search'),btn=t=>[...document.querySelectorAll('.twb-progress-list button')].find(x=>x.innerText===t),set=(e,v)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,v);e.dispatchEvent(new Event('input',{bubbles:true}))};
      async function run(){await until(()=>requests.some(r=>r.query==='903cfcb9-effb-4f34-90ca-0e91a745d121')&&rows().includes('First'));await pause(150);const out={exact:requests.some(r=>r.projectId==='P'&&r.query==='903cfcb9-effb-4f34-90ca-0e91a745d121'),ownerOnly:!rows().includes('Foreign'),noEarlySession:held.length===0&&binds.length===0&&!document.querySelector('[data-board]')};resolveTicket([{status:'COMPLETED',links:[{kind:'work',id:'903cfcb9-effb-4f34-90ca-0e91a745d121'}]}]);await until(()=>document.querySelector('[data-board]'));[...document.querySelectorAll('button')].find(e=>e.textContent==='查看历史主控记录')?.click();await until(()=>document.querySelector('[data-readonly-session]'));out.historyNoBind=binds.length===0&&held.length===0&&!document.querySelector('[data-session]');btn('加载更多').click();await until(()=>document.querySelector('.twb-progress-list [role=alert]'));out.errorRetained=rows().includes('First')&&!document.querySelector('.twb-progress-list').innerText.includes('暂无工作');btn('重试').click();await until(()=>rows().includes('Old 121'));out.retried=requests.filter(r=>r.cursor==='second').length===2;set(search(),'wait');await until(()=>!!resolveStale);const sel=document.querySelector('.twb-progress-list select');sel.value='Q';sel.dispatchEvent(new Event('change',{bubbles:true}));await until(()=>requests.some(r=>r.projectId==='Q'));resolveStale();await pause(250);out.staleIgnored=rows().length===0&&!document.querySelector('[data-session]')&&!document.querySelector('[data-board]');out.noCrossDetails=!details.includes('foreign')&&!requests.some(r=>r.query==='foreign');document.querySelector('#result').textContent=JSON.stringify(out)};run().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)}));
    `},bundle:true,platform:'browser',format:'iife',write:false})
    const html=join(home,'fixture.html');await writeFile(html,'<!doctype html><meta charset="utf-8"><main></main><pre id="result"></pre><script>'+bundle.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await promisify(execFile)(browser,['--headless','--disable-gpu','--disable-logging','--disable-extensions','--disable-background-networking','--virtual-time-budget=12000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(html).href],{encoding:'utf8',timeout:30000,maxBuffer:4_000_000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy()
    expect(JSON.parse(raw!)).toEqual({exact:true,ownerOnly:true,noEarlySession:true,historyNoBind:true,errorRetained:true,retried:true,staleIgnored:true,noCrossDetails:true})
  } finally {await rm(home,{recursive:true,force:true,maxRetries:12,retryDelay:200})}
},40_000)
it.skipIf(!existsSync(browser))('keeps the original fleet graph and alternate team list in one selection and returns keyboard focus from Ticket details', async () => {
  const scratch=join(root,'..','tmp','workbench-optimization-p58-progress','scratch');await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'fleet-'))
  try {
    const bundle=await build({stdin:{loader:'jsx',resolveDir:join(root,'packages/dev-workbench'),contents:`
      import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {AgentGraph} from './src/superagent/client/fleet/AgentGraph.tsx';import {AgentTeam} from './src/superagent/client/fleet/AgentTeam.tsx';import {AgentInspector} from './src/superagent/client/fleet/AgentInspector.tsx';import {buildFleetForest} from './src/superagent/client/fleet/fleetForest.ts';import {TicketModal} from './src/superagent/client/TicketModal.tsx';
      const node=(nodeId,roleLabel,stage)=>({nodeId,roleLabel,role:roleLabel,kind:'stage',stage,title:roleLabel,summary:'Result '+roleLabel,status:'PASSED',artifacts:[],canOpenSession:false});const nodes=[node('dev','Developer','development'),node('test','Tester','testing')],ticket={ticketId:'SA-FIXTURE',goal:'demo',plan:[{id:'dev',stage:'development',instruction:'Expected development'},{id:'test',stage:'testing',instruction:'Expected testing'}]},task={ticket,nodes,edges:[],nextAction:{kind:'none'},updatedAt:'2026-12-25T00:00:00Z'},forest=buildFleetForest(task);
      const assignment=(id,stage)=>({assignmentId:id,ticketId:ticket.ticketId,stage,expectedOutput:'Expected '+id,sessionIds:[]}),report=(id)=>({reportId:id,ticketId:ticket.ticketId,assignmentId:id,state:'ready',summary:'Delivered '+id,createdAt:'2026-12-25T00:00:00Z',evidence:[{acId:'AC-'+id,locator:id+'.txt',note:'verified'}],unresolved:[]});const snap={detail:{ticket,assignments:[assignment('dev','development'),assignment('test','testing')],reports:[report('dev'),report('test')]}};const store={snapshot:()=>snap},modalSnap={},modalStore={snapshot:()=>modalSnap,subscribe:()=>()=>{},select:()=>Promise.resolve()};let openings=0,actions=0;
      function App(){const [selectedNodeId,setSelected]=useState(null),[open,setOpen]=useState(false),p={task,store,services:{},selectedNodeId,onFocus:setSelected,forest};return <><AgentGraph {...p} showNodeActions={false} onOpen={()=>actions++} onSelect={()=>{openings++;setOpen(true)}} onAct={()=>actions++} onProvide={()=>actions++}/><AgentTeam {...p} showInspector={false}/>{selectedNodeId&&<AgentInspector {...p} node={forest.byId.get(selectedNodeId).node}/ >}{open&&<TicketModal store={modalStore} services={{}} ticketId="SA-FIXTURE" onClose={()=>setOpen(false)}/>}</>}
      createRoot(document.querySelector('main')).render(<App/>);const pause=ms=>new Promise(r=>setTimeout(r,ms)),until=async f=>{for(let i=0;i<100;i++){const v=f();if(v)return v;await pause(25)}throw Error('fixture timeout')},graph=role=>[...document.querySelectorAll('.fleet-node[role=button]')].find(x=>x.getAttribute('aria-label').includes(role)),team=role=>[...document.querySelectorAll('.fleet-team-card')].find(x=>x.innerText.includes(role)),inspect=()=>document.querySelector('.fleet-inspector'),modal=()=>document.querySelector('.sa-modal'),press=(e,key,shiftKey=false)=>e.dispatchEvent(new KeyboardEvent('keydown',{key,shiftKey,bubbles:true,cancelable:true}));
      async function run(){await until(()=>graph('Developer')&&team('Tester'));graph('Developer').focus();press(graph('Developer'),'Enter');await until(()=>inspect()?.innerText.includes('Delivered dev'));const out={graphToList:team('Developer').getAttribute('aria-pressed')==='true',scopedDev:inspect().innerText.includes('Expected dev')&&inspect().innerText.includes('dev.txt')&&!inspect().innerText.includes('test.txt')};team('Tester').click();await until(()=>inspect()?.innerText.includes('Delivered test'));out.listToGraph=graph('Tester').getAttribute('aria-pressed')==='true';out.scopedTest=inspect().innerText.includes('Expected test')&&inspect().innerText.includes('test.txt')&&!inspect().innerText.includes('dev.txt');const trigger=graph('Tester').querySelector('.fleet-node-actions button');trigger.focus();out.nestedEnterAllowed=press(trigger,'Enter');trigger.click();await until(()=>modal());out.focused=document.activeElement===modal().querySelector('.sa-modal-close');const closer=modal().querySelector('.sa-modal-close');out.tabTrapped=!press(closer,'Tab')&&document.activeElement===closer;press(closer,'Escape');await until(()=>!modal());out.focusReturned=document.activeElement===trigger;out.openings=openings;out.actions=actions;const graphBox=document.querySelector('.fleet-graph-scroll').getBoundingClientRect(),r=trigger.getBoundingClientRect();out.narrow=graphBox.width<=420&&r.width>0&&r.left>=graphBox.left&&r.right<=graphBox.right;document.querySelector('#result').textContent=JSON.stringify(out)};run().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)}));
    `},bundle:true,platform:'browser',format:'iife',write:false})
    const css=await readFile(join(root,'packages/dev-workbench/src/superagent/client/styles.css'),'utf8');const html=join(home,'fixture.html');await writeFile(html,'<!doctype html><meta charset="utf-8"><style>body{margin:0}main{width:420px}'+css+'</style><main class="sa-hub"></main><pre id="result"></pre><script>'+bundle.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await promisify(execFile)(browser,['--headless','--disable-gpu','--disable-logging','--disable-extensions','--disable-background-networking','--window-size=460,800','--virtual-time-budget=8000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(html).href],{encoding:'utf8',timeout:30000,maxBuffer:4_000_000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy()
    expect(JSON.parse(raw!)).toEqual({graphToList:true,scopedDev:true,listToGraph:true,scopedTest:true,nestedEnterAllowed:true,focused:true,tabTrapped:true,focusReturned:true,openings:1,actions:0,narrow:true})
  } finally {await rm(home,{recursive:true,force:true,maxRetries:12,retryDelay:200})}
},40_000)
it.skipIf(!existsSync(browser))('shows scoped unknown, waiting, draft and failed states and retries detail or ticket reads without opening an unverified conversation', async () => {
  const scratch=join(root,'..','tmp','workbench-optimization-p60-recovery','scratch');await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'recovery-'))
  try {
    const bundle=await build({stdin:{loader:'jsx',resolveDir:join(root,'packages/dev-workbench'),contents:`
      import React from 'react';import {createRoot} from 'react-dom/client';import {ImmersiveProgress} from './src/superagent/client/ImmersiveProgress.tsx';
      const A='1be4ca2d-75a1-44dd-a063-4a6db1a13001',works=[{workId:A,title:'Waiting work',status:'waiting_human',mainControl:{projectId:'P',sessionId:'sa-work-'+A},projectLinks:[{projectId:'P',isPrimary:true}]},{workId:'draft',title:'Draft work',status:'draft',projectLinks:[{projectId:'P',isPrimary:true}]},{workId:'failed',title:'Failed work',status:'failed',projectLinks:[{projectId:'P',isPrimary:true}]}];let detailReads=0,ticketReads=0;const binds=[],held=[],ok=value=>Promise.resolve({ok:true,value}),page=items=>ok({items,total:items.length,hasMore:false});const api={listWorkPage:req=>{if(req.query===A){detailReads++;if(detailReads===1)return Promise.reject(Error('detail offline'));return page([works[0]])}return page(works)}};
      const props={api,readWorkspace:()=>Promise.resolve({projects:[{id:'P',name:'Project P'}],selectedProjectId:'P'}),readTickets:()=>{ticketReads++;return ticketReads<3?Promise.reject(Error('ticket offline')):Promise.resolve([])},sessions:{retain:id=>{held.push(id);return {sessionId:id,ready:Promise.resolve(),release(){}}}},SessionProvider:({session,children})=><section data-session={session.sessionId}>{children}</section>,renderConversation:()=> <span>native conversation</span>,renderBoard:()=> <div data-board>Next step</div>,preferredProject:()=> 'P',rememberProject:()=>{},preferredWork:()=>A,rememberWork:()=>{},manageWork:()=>{},bindController:(workId,sessionId)=>{binds.push(workId);return Promise.resolve(sessionId)}};
      createRoot(document.querySelector('main')).render(<ImmersiveProgress {...props}/>);const pause=ms=>new Promise(r=>setTimeout(r,ms)),until=async f=>{for(let i=0;i<100;i++){const v=f();if(v)return v;await pause(30)}throw Error('fixture timeout')},board=()=>document.querySelector('.twb-progress-board'),retry=()=>[...board().querySelectorAll('button')].find(e=>e.innerText==='重试'),rows=()=>[...document.querySelectorAll('.twb-progress-work')],group=title=>[...document.querySelectorAll('.twb-progress-list summary')].find(e=>e.innerText.includes(title)),read=title=>rows().find(e=>e.title===title)?.textContent;
      async function run(){await until(()=>rows().length===3&&board().querySelector('[role=alert]'));const out={unknownGroup:!!group('状态未知'),detailRetry:!!retry(),noInitialGrant:!binds.length&&!held.length};if(!retry()){document.querySelector('#result').textContent=JSON.stringify(out);return}retry().click();await until(()=>detailReads===2&&ticketReads===2&&board().querySelector('[role=alert]'));out.ticketRetry=!!retry()&&board().innerText.includes('执行状态');out.noUnverified=binds.length===0&&held.length===0&&!board().querySelector('[data-board]');retry().click();await until(()=>document.querySelector('[data-board]'));[...document.querySelectorAll('button')].find(e=>e.textContent==='打开主控对话')?.click();await until(()=>document.querySelector('[data-session]'));out.recovered=held[0]==='sa-work-'+A&&binds.length===1;out.labels=read('Waiting work').includes('待我处理')&&read('Draft work').includes('草稿')&&read('Failed work').includes('执行失败');out.noUnknownAfter=!group('状态未知');out.noScopeChange=rows().find(e=>e.title==='Waiting work').getAttribute('aria-current')==='true';document.querySelector('#result').textContent=JSON.stringify(out)};run().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)}));
    `},bundle:true,platform:'browser',format:'iife',write:false})
    const html=join(home,'fixture.html');await writeFile(html,'<!doctype html><meta charset="utf-8"><main></main><pre id="result"></pre><script>'+bundle.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await promisify(execFile)(browser,['--headless','--disable-gpu','--disable-logging','--disable-extensions','--disable-background-networking','--virtual-time-budget=10000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(html).href],{encoding:'utf8',timeout:30000,maxBuffer:4_000_000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy()
    expect(JSON.parse(raw!)).toEqual({unknownGroup:true,detailRetry:true,noInitialGrant:true,ticketRetry:true,noUnverified:true,recovered:true,labels:true,noUnknownAfter:true,noScopeChange:true})
  } finally {await rm(home,{recursive:true,force:true,maxRetries:12,retryDelay:200})}
},40_000)
it.skipIf(!existsSync(browser))('switches project and reopens the exact Work without retaining the previous board or conversation', async () => {
  const scratch=join(root,'..','tmp','workbench-optimization-p60-recovery','scratch');await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'project-switch-'))
  try {
    const bundle=await build({stdin:{loader:'jsx',resolveDir:join(root,'packages/dev-workbench'),contents:`
      import React from 'react';import {createRoot} from 'react-dom/client';import {ImmersiveProgress} from './src/superagent/client/ImmersiveProgress.tsx';const A='9b75b7e1-e233-47e6-8b53-3da0ec210001',B='9b75b7e1-e233-47e6-8b53-3da0ec210002',work=(id,p)=>({workId:id,title:'Work '+p,status:'in_progress',mainControl:{sessionId:'sa-work-'+id,projectId:p},projectLinks:[{projectId:p,isPrimary:true}]}),works=[work(A,'P'),work(B,'Q')],retained=[],released=[],binds=[];const ok=value=>Promise.resolve({ok:true,value}),scope=projectId=>works.filter(w=>w.projectLinks[0].projectId===projectId);const api={listWorkPage:req=>{const items=scope(req.projectId).filter(w=>!req.query||w.workId===req.query);return ok({items,total:items.length,hasMore:false})}},renderBoard=id=><section data-board={id}><strong>Next step {id}</strong><p>Evidence {id}</p></section>,props={api,readWorkspace:()=>Promise.resolve({projects:[{id:'P',name:'Project P'},{id:'Q',name:'Project Q'}],selectedProjectId:'P'}),readTickets:p=>Promise.resolve(scope(p).map(w=>({status:'READY',links:[{kind:'work',id:w.workId}]}))),sessions:{retain:id=>{retained.push(id);return {sessionId:id,ready:Promise.resolve(),release:()=>released.push(id)}}},SessionProvider:({session,children})=><section data-session={session.sessionId}>{children}</section>,renderConversation:()=> <span>native conversation</span>,renderBoard,preferredProject:()=> 'P',rememberProject:()=>{},preferredWork:()=>A,rememberWork:()=>{},manageWork:()=>{},bindController:(id,sessionId)=>{binds.push([id,sessionId]);return Promise.resolve(sessionId)}};
      createRoot(document.querySelector('main')).render(<ImmersiveProgress {...props}/>);const pause=ms=>new Promise(r=>setTimeout(r,ms)),until=async f=>{for(let i=0;i<100;i++){const v=f();if(v)return v;await pause(30)}throw Error('fixture timeout')},session=()=>document.querySelector('[data-session]')?.getAttribute('data-session'),board=()=>document.querySelector('[data-board]')?.getAttribute('data-board'),project=p=>{const e=document.querySelector('.twb-progress-list select');e.value=p;e.dispatchEvent(new Event('change',{bubbles:true}))},row=p=>[...document.querySelectorAll('.twb-progress-work')].find(e=>e.title==='Work '+p);
      async function run(){const sa='sa-work-'+A,sb='sa-work-'+B;await until(()=>board()===sa);[...document.querySelectorAll('button')].find(e=>e.textContent==='打开主控对话')?.click();await until(()=>session()===sa&&board()===sa);project('Q');await until(()=>row('Q')&&!session()&&!board());const out={cleared:!row('P')&&released.includes(sa)};row('Q').click();await until(()=>board()===sb);[...document.querySelectorAll('button')].find(e=>e.textContent==='打开主控对话')?.click();await until(()=>session()===sb&&board()===sb);out.qOnly=!document.querySelector('.twb-progress-board').innerText.includes(sa)&&document.querySelector('.twb-progress-board').innerText.includes(sb);project('P');await until(()=>row('P')&&!session()&&!board());row('P').click();await until(()=>board()===sa);[...document.querySelectorAll('button')].find(e=>e.textContent==='打开主控对话')?.click();await until(()=>session()===sa&&board()===sa);out.reopened=!document.querySelector('.twb-progress-board').innerText.includes(sb)&&released.includes(sb);out.retained=retained;out.binds=binds;document.querySelector('#result').textContent=JSON.stringify(out)};run().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)}));
    `},bundle:true,platform:'browser',format:'iife',write:false})
    const html=join(home,'fixture.html');await writeFile(html,'<!doctype html><meta charset="utf-8"><main></main><pre id="result"></pre><script>'+bundle.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await promisify(execFile)(browser,['--headless','--disable-gpu','--disable-logging','--disable-extensions','--disable-background-networking','--virtual-time-budget=10000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(html).href],{encoding:'utf8',timeout:30000,maxBuffer:4_000_000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy()
    const a='9b75b7e1-e233-47e6-8b53-3da0ec210001',b='9b75b7e1-e233-47e6-8b53-3da0ec210002',sa='sa-work-'+a,sb='sa-work-'+b
    expect(JSON.parse(raw!)).toEqual({cleared:true,qOnly:true,reopened:true,retained:[sa,sb,sa],binds:[[a,sa],[b,sb],[a,sa]]})
  } finally {await rm(home,{recursive:true,force:true,maxRetries:12,retryDelay:200})}
},40_000)

it.skipIf(!existsSync(browser))('retries only the retained initialization conversation and drops stale session references', async () => {
  const scratch = join(root, '..', 'tmp', 'remaining216', 'scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'init-session-'))
  try {
    const bundle = await build({ stdin: { loader: 'jsx', resolveDir: join(root, 'packages/dev-workbench'), contents: `
      import React from 'react'
      import { createRoot } from 'react-dom/client'
      import { WorkConversation } from './src/superagent/client/ImmersiveProgress.tsx'
      const retained = [], released = [], pending = [], shown = []
      const sessions = { retain(id, options) {
        if (!options.facets.conversation) throw Error('missing conversation facet')
        const i = retained.push(id) - 1
        return {
          sessionId: i === 3 ? 'wrong' : id,
          ready: new Promise((resolve, reject) => pending.push({resolve, reject})),
          release: () => released.push(i),
        }
      } }
      const root = createRoot(document.querySelector('main'))
      const Provider = ({session, children}) => { shown.push(session.sessionId); return <section>{children}</section> }
      const render = id => root.render(<WorkConversation sessions={sessions} sessionId={id}
        SessionProvider={Provider} renderConversation={() => 'first turn'} />)
      const tick = () => new Promise(resolve => setTimeout(resolve, 70))
      async function test() {
        render('init-a'); await tick()
        pending[0].reject(Error('offline')); await tick()
        document.querySelector('[role=alert] button').click(); await tick()
        pending[1].resolve(); await tick()
        const first = document.querySelector('main').textContent
        render('init-b'); await tick()
        const cleared = !document.querySelector('main section')
        render('init-c'); await tick()
        pending[2].resolve(); pending[3].resolve(); await tick()
        const rejected = !!document.querySelector('[role=alert] button')
        root.unmount()
        document.querySelector('pre').textContent = JSON.stringify({retained, released, shown, first, cleared, rejected})
      }
      test().catch(e => document.querySelector('pre').textContent = e.message)
    ` }, platform: 'browser', bundle: true, format: 'iife', write: false })
    const file = join(home, 'init.html')
    await writeFile(file, '<!doctype html><meta charset="utf-8"><main></main><pre></pre><script>' + bundle.outputFiles[0].text + '</script>')
    const { stdout } = await promisify(execFile)(browser, ['--headless', '--disable-gpu', '--disable-extensions',
      '--disable-background-networking', '--virtual-time-budget=3000', '--user-data-dir=' + join(home, 'profile'),
      '--dump-dom', pathToFileURL(file).href], { encoding: 'utf8', timeout: 20_000, maxBuffer: 5_000_000, windowsHide: true })
    expect(stdout.match(/<pre>(.*?)<\/pre>/)?.[1]).toBe(JSON.stringify({
      retained: ['init-a', 'init-a', 'init-b', 'init-c'], released: [0, 1, 2, 3], shown: ['init-a'],
      first: 'first turn', cleared: true, rejected: true,
    }))
  } finally { await rm(home, { recursive: true, force: true, maxRetries: 3 }) }
}, 25_000)

it.skipIf(!existsSync(browser))('never renders a released A1 reference during an A to B to A retain roundtrip', async () => {
  const scratch = join(root, '..', 'tmp', 'review-remediation-d5ff1771', 'scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'session-aba-'))
  try {
    const bundle = await build({ stdin: { loader: 'jsx', resolveDir: join(root, 'packages/dev-workbench'), contents: `
      import React from 'react'; import {createRoot} from 'react-dom/client'
      import {WorkConversation} from './src/superagent/client/ImmersiveProgress.tsx'
      const retained=[], released=[], pending=[], shown=[]; let creates=0,prompts=0;
      const sessions={create(){creates++},prompt(){prompts++},retain(id){
        const index=retained.push(id)-1;
        const ref={sessionId:id,index,ready:new Promise(resolve=>pending.push(resolve)),release(){released.push(index)}};
        return ref
      }};
      const root=createRoot(document.querySelector('main'));
      const Provider=({session,children})=>{shown.push(session.index);return <section data-reference={session.index}>{children}</section>}
      const render=id=>root.render(<WorkConversation sessionId={id} sessions={sessions} SessionProvider={Provider} renderConversation={()=>'native conversation'}/>);
      const tick=()=>new Promise(resolve=>setTimeout(resolve,70));
      const visible=()=>document.querySelector('[data-reference]')?.getAttribute('data-reference')??null;
      async function test(){render('A');await tick();pending[0]();await tick();const first=visible();
        render('B');await tick();const bBefore=visible();render('A');await tick();const aBefore=visible();
        pending[1]();await tick();const afterOldB=visible();pending[2]();await tick();const last=visible();root.unmount();
        document.querySelector('pre').textContent=JSON.stringify({first,bBefore,aBefore,afterOldB,last,retained,released,shown,creates,prompts})}
      test().catch(e=>document.querySelector('pre').textContent=JSON.stringify({error:String(e)}))
    ` }, platform:'browser', bundle:true, format:'iife', write:false })
    const file=join(home,'session.html')
    await writeFile(file,'<!doctype html><meta charset="utf-8"><main></main><pre></pre><script>'+bundle.outputFiles[0].text+'</script>')
    const { stdout }=await promisify(execFile)(browser,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions',
      '--virtual-time-budget=3000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(file).href],
      {encoding:'utf8',timeout:20000,maxBuffer:5000000,windowsHide:true})
    expect(JSON.parse(stdout.match(/<pre>(.*?)<\/pre>/)?.[1]??'{}')).toEqual({
      first:'0',bBefore:null,aBefore:null,afterOldB:null,last:'2',retained:['A','B','A'],released:[0,1,2],shown:[0,2],creates:0,prompts:0,
    })
  } finally { await rm(home,{recursive:true,force:true,maxRetries:3}) }
},25000)

it.skipIf(!existsSync(browser))('clears and releases old worker on immersive task switch, returns to Work controller, keeps single project selector, and rejects stale/invalid sources', async () => {
  const scratch = join(root, '..', 'tmp', 'workbench-optimization-d2a-immersive', 'scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'task-switch-'))
  try {
    const bundle = await build({ stdin: { loader: 'jsx', resolveDir: join(root, 'packages/dev-workbench'), contents: `
      import React from 'react'
      import { createRoot } from 'react-dom/client'
      import { ImmersiveProgress } from './src/superagent/client/ImmersiveProgress.tsx'
      import { SuperagentBoard } from './src/superagent/client/BoardPanel.tsx'
      import { controlBoardScope, resolveImmersiveConversationTarget } from './src/superagent/client/controlBoardScope.ts'

      const uncaught = []
      window.addEventListener('error', event => { uncaught.push(String(event.error ?? event.message)) })
      window.addEventListener('unhandledrejection', event => { uncaught.push(String(event.reason)) })

      const W = 'a1b2c3d4-1111-4222-8333-444455556666'
      const CTRL = 'sa-work-' + W
      const ORCH = 'sa-orchestrator-P'
      const W1 = 'exec-worker-1'
      const W2 = 'exec-worker-2'
      const W3 = 'exec-worker-3'
      const makeTask = (ticketId, title, sessionId) => ({
        ticket: {
          ticketId,
          projectId: 'P',
          projectRoot: '/repo',
          title,
          goal: 'Goal ' + title,
          kind: 'feature',
          sourceKind: 'text',
          status: 'IN_PROGRESS',
          stage: 'development',
          stages: [{ name: 'development', status: 'RUNNING' }],
          acceptance: [],
          plan: [],
          autonomy: 'confirm',
          priority: 'P1',
          mode: 'async',
          attempt: 1,
          maxAttempts: 3,
          dependsOn: [],
          waitingOn: 'none',
          revision: 1,
          createdBy: 'orchestrator',
          createdAt: '2026-12-28T00:00:00Z',
          updatedAt: '2026-12-28T00:00:00Z',
          links: [{ kind: 'work', id: W }],
          importedStages: [],
          contextStatus: 'complete',
          contextMissing: [],
        },
        nodes: [{
          nodeId: 'node-' + ticketId,
          kind: 'stage',
          role: 'developer',
          roleLabel: '开发',
          stage: 'development',
          status: 'RUNNING',
          title: 'Dev ' + ticketId,
          summary: 'Implementing ' + title,
          agentId: 'dev-agent',
          agentName: 'Developer',
          sessionId,
          attempt: 1,
          attempts: [{
            assignmentId: 'asgn-' + ticketId,
            role: 'execute',
            roleLabel: '开发',
            agentId: 'dev-agent',
            agentName: 'Developer',
            sessionId,
            status: 'RUNNING',
            attempt: 1,
            startedAt: '2026-12-28T00:00:00Z',
          }],
          artifacts: [],
          canOpenSession: true,
        }],
        edges: [],
        currentStage: 'development',
        currentStageLabel: '开发',
        flowLabel: '标准流程',
        nextAction: { kind: 'wait', label: '等待执行' },
        context: {
          status: 'complete',
          importedStages: [],
          requirements: [],
          items: [],
          missing: [],
          stale: [],
          canContinue: true,
        },
        progress: { passed: 0, total: 1, percent: 0 },
        stats: { stagesPassed: 0, stagesTotal: 1, participantAgents: 1, runningWorkers: 1 },
        pendingApprovals: 0,
        updatedAt: '2026-12-28T00:00:00Z',
      })
      let taskList = [makeTask('T-1', 'Task One', W1), makeTask('T-2', 'Task Two', W2)]
      const listeners = new Set()
      let selectedTicketId = 'T-1'
      let pendingSelectResolve = null
      let holdSelect = false
      let scopeReady = true
      let workspaceRoot = '/repo'
      let projectRoot = '/repo'
      let resolvedWorkProject = 'P'
      let forcedConnects = 0
      const selectProjectCalls = []
      const readWorkProject = () => Promise.resolve(resolvedWorkProject)
      const makeSnap = () => ({
        projectId: 'P',
        selectedTicketId,
        realtime: 'polling',
        loading: false,
        creating: false,
        tickets: scopeReady ? taskList.map(task => task.ticket) : [],
        contextItems: [],
        workspace: {
          projects: [
            { id: 'P', name: 'Project P', projectRoot },
            { id: 'Q', name: 'Project Q', projectRoot: '/repo-q' },
          ],
          selectedProjectId: 'P',
          agents: [],
          workspaceRoot,
        },
        workflow: scopeReady ? { project: { id: 'P', name: 'Project P' }, orchestratorSessionId: ORCH, autonomy: 'confirm', tasks: taskList, revision: 1, updatedAt: '2026-12-28T00:00:00Z' } : undefined,
        board: scopeReady ? { project: { id: 'P', name: 'Project P' }, autonomy: 'confirm', tasks: taskList } : undefined,
      })
      let snap = makeSnap()
      const emit = () => { snap = makeSnap(); listeners.forEach(fn => fn()) }
      const store = {
        subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn) },
        snapshot: () => snap,
        connect: force => {
          if (force) forcedConnects++
          return Promise.resolve()
        },
        refresh: () => Promise.resolve(),
        selectProject: id => {
          selectProjectCalls.push(id)
          if (id !== 'P') return Promise.reject(new Error('unexpected project ' + id))
          scopeReady = true
          emit()
          return Promise.resolve()
        },
        select: id => new Promise(resolve => {
          const finish = () => { selectedTicketId = id; emit(); resolve() }
          if (holdSelect) pendingSelectResolve = finish
          else finish()
        }),
        selectionGeneration: () => 1,
        projectGuard: () => () => true,
        canCreateScenarioTicket: () => false,
        notify: () => {},
      }
      const retained = [], released = [], binds = []; let draft = ""
      const sessions = {
        retain: id => {
          retained.push(id)
          return { sessionId: id, ready: Promise.resolve(), release: () => released.push(id) }
        },
      }
      let activeImmersiveBoard
      let selectedImmersiveTask
      let capturedOpenConversation = null
      const workItem = { workId: W, title: 'Work W', status: 'in_progress', projectLinks: [{ projectId: 'P', isPrimary: true }], mainControl: { sessionId: CTRL, projectId: 'P' } }
      const api = { listWorkPage: () => Promise.resolve({ ok: true, value: { items: [workItem], total: 1, hasMore: false } }) }
      const props = {
        api,
        readWorkspace: () => Promise.resolve({ projects: [{ id: 'P', name: 'Project P' }, { id: 'Q', name: 'Project Q' }], selectedProjectId: 'P' }),
        readTickets: () => Promise.resolve([{ status: 'IN_PROGRESS', links: [{ kind: 'work', id: W }] }]),
        sessions,
        bindController: (_, sessionId) => { binds.push(sessionId); return Promise.resolve(sessionId) },
        SessionProvider: ({ session, children }) => <section data-session={session.sessionId}>{children}</section>,
        renderConversation: () => <textarea data-native-composer defaultValue={draft} onInput={e => { draft = e.currentTarget.value }}/>,
        preferredProject: () => 'P',
        rememberProject: () => {},
        preferredWork: () => W,
        rememberWork: () => {},
        manageWork: () => {},
        renderBoard: (sessionId, open, onSelectTask) => {
          const scope = controlBoardScope(sessionId)
          if (!scope || scope.kind !== 'work') {
            activeImmersiveBoard = undefined
            selectedImmersiveTask = undefined
            return null
          }
          activeImmersiveBoard = { sessionId, workId: scope.workId }
          if (selectedImmersiveTask && (selectedImmersiveTask.sessionId !== sessionId || selectedImmersiveTask.workId !== scope.workId)) {
            selectedImmersiveTask = undefined
          }
          const isCurrentBoard = () =>
            activeImmersiveBoard?.sessionId === sessionId && activeImmersiveBoard?.workId === scope.workId
          const openScopedConversation = target => {
            if (!isCurrentBoard()) return
            const activeTicketId = selectedImmersiveTask?.sessionId === sessionId && selectedImmersiveTask.workId === scope.workId
              ? selectedImmersiveTask.ticketId
              : undefined
            const allowed = resolveImmersiveConversationTarget({
              controllerSessionId: sessionId,
              targetSessionId: target,
              snapshot: store.snapshot(),
              activeTicketId,
            })
            if (allowed) open(allowed)
          }
          capturedOpenConversation = openScopedConversation
          return <SuperagentBoard
            key={sessionId}
            store={store}
            services={{ openConversation: openScopedConversation, openBoardTab: () => { if (isCurrentBoard()) open(sessionId) } }}
            sessionId={sessionId}
            workId={scope.workId}
            readWorkProject={readWorkProject}
            immersive={true}
            onSelectTask={ticketId => {
              if (!isCurrentBoard()) return
              selectedImmersiveTask = { sessionId, workId: scope.workId, ticketId }
              onSelectTask?.(ticketId)
            }}
          />
        },
      }
      const root = createRoot(document.querySelector('main'))
      root.render(<ImmersiveProgress {...props} />)
      const pause = ms => new Promise(r => setTimeout(r, ms))
      let currentPhase = 'init'
      const until = async (phase, fn) => {
        currentPhase = phase
        for (let i = 0; i < 100; i++) {
          const v = fn()
          if (v) return v
          await pause(25)
        }
        throw Error('fixture timeout [' + phase + ']' + (uncaught.length ? ': ' + uncaught.join('; ') : ''))
      }
      const visible = () => document.querySelector('[data-session]')?.getAttribute('data-session') ?? document.querySelector('[data-readonly-session]')?.getAttribute('data-readonly-session') ?? null
      const taskBtn = title => [...document.querySelectorAll('.sa-taskcard')].find(el => el.textContent?.includes(title))
      const execBtn = () => [...document.querySelectorAll('button')].find(el => el.textContent?.trim() === '查看执行记录')
      const returnBtn = () => document.querySelector('button[aria-label="回到主控会话"]')

      async function run() {
        await until('initial-render', () => visible() === null && taskBtn('Task Two') && execBtn())
        const resultFirst = Boolean(document.querySelector('.sa-result-summary')?.compareDocumentPosition(document.querySelector('.sa-trace')) & Node.DOCUMENT_POSITION_FOLLOWING)
        const singleProjectSelector = document.querySelectorAll('select[aria-label="当前项目"]').length === 1
          && document.querySelectorAll('.sa-project-select, select[aria-label="切换项目"]').length === 0
        capturedOpenConversation(CTRL)
        await until('draft-controller-open', () => visible() === CTRL && document.querySelector('[data-native-composer]'))
        const composer = document.querySelector('[data-native-composer]')
        composer.value = 'unsent T1 draft with a reference'; composer.dispatchEvent(new Event('input', {bubbles:true}))
        const beforeSwitch = binds.length
        taskBtn('Task Two').click()
        await until('draft-task-two-selected', () => store.snapshot().selectedTicketId === 'T-2')
        await pause(60)
        const draftHiddenOnSwitch = visible() === null && !document.querySelector('[data-native-composer]') && released.includes(CTRL) && binds.length === beforeSwitch
        const warnsBeforeReopen = document.querySelector('.twb-progress-chat').textContent.includes('草稿')
        taskBtn('Task One').click()
        await until('draft-task-one-restored', () => store.snapshot().selectedTicketId === 'T-1')
        const noAutoOpenOnReturn = visible() === null && binds.length === beforeSwitch
        capturedOpenConversation(CTRL)
        await until('draft-explicit-reopen', () => visible() === CTRL && document.querySelector('[data-native-composer]'))
        const originalDraftPreserved = document.querySelector('[data-native-composer]').value === 'unsent T1 draft with a reference' && binds.length === beforeSwitch + 1 && binds.every(id => id === CTRL)
        execBtn().click()
        await until('open-worker-1', () => visible() === W1)
        const openedW1 = visible() === W1 && !retained.includes(W1) && !document.querySelector('[data-session]')
        holdSelect = true
        taskBtn('Task Two').click()
        await until('switch-task-clears-worker-1', () => visible() === null && !retained.includes(W1)&&!released.includes(W1))
        const releasedBeforeStoreResolve = !retained.includes(W1)&&!released.includes(W1) && visible() === null && store.snapshot().selectedTicketId === 'T-1'
        capturedOpenConversation(W1)
        capturedOpenConversation(ORCH)
        await pause(60)
        const staleRejectedWhilePending = visible() === null && !retained.includes(ORCH)
        pendingSelectResolve?.()
        holdSelect = false
        await until('select-task-2-resolved', () => store.snapshot().selectedTicketId === 'T-2')
        capturedOpenConversation(W1)
        await pause(60)
        const staleRejectedAfterResolve = visible() === null
        execBtn().click()
        await until('open-worker-2', () => visible() === W2)
        returnBtn().click()
        await until('return-to-controller', () => visible() === CTRL && !retained.includes(W2)&&!released.includes(W2))
        const innerReturnWorkController = visible() === CTRL && !retained.includes(W2)&&!released.includes(W2) && !retained.includes(ORCH)
        execBtn().click()
        await until('reopen-worker-2', () => visible() === W2)
        taskList = [makeTask('T-1', 'Task One', W1)]
        emit()
        await until('disappeared-task-clears-worker', () => visible() === null && !retained.includes(W2)&&!released.includes(W2) && document.querySelector('.sa-main [role="alert"]'))
        const alertEl = document.querySelector('.sa-main [role="alert"]')
        capturedOpenConversation(W1)
        await pause(60)
        const invalidNoSubstitute = !document.querySelector('.sa-main h1')
          && Boolean(alertEl?.querySelector('button'))
          && !alertEl.textContent.includes('T-2')
          && visible() === null
        taskList = [makeTask('T-1', 'Task One', W1), makeTask('T-2', 'Task Two', W2)]
        emit()
        await until('restore-tasks', () => taskBtn('Task One'))
        taskBtn('Task One').click()
        await until('select-task-1-synced', () => store.snapshot().selectedTicketId === 'T-1' && document.querySelector('.sa-main h1')?.textContent === 'Task One')
        execBtn().click()
        await until('reopen-worker-1', () => visible() === W1)
        selectedTicketId = 'T-2'
        emit()
        await until('remote-ticket-change-clears-worker', () => visible() === null && document.querySelector('.sa-main h1')?.textContent === 'Task Two')
        const remoteSwitchClearedWorker = visible() === null && !retained.includes(W1)&&!released.includes(W1)
        execBtn().click()
        await until('reopen-worker-2-before-attempt-rotation', () => visible() === W2)
        const staleExecBtn = execBtn()
        const reactPropsKey = staleExecBtn && Object.keys(staleExecBtn).find(k => k.startsWith('__reactProps$'))
        const staleExecOnClick = reactPropsKey ? staleExecBtn[reactPropsKey]?.onClick : undefined
        if (typeof staleExecOnClick !== 'function') throw Error('missing rendered exec button onClick handler')
        const w2RetainsBeforeRotation = retained.filter(id => id === W2).length
        const w2ReleasesBeforeRotation = released.filter(id => id === W2).length
        const rotatedT2 = makeTask('T-2', 'Task Two', W3)
        rotatedT2.ticket.attempt = 2
        rotatedT2.nodes[0].attempt = 2
        rotatedT2.nodes[0].attempts = [
          {
            assignmentId: 'asgn-T-2-prev',
            role: 'execute',
            roleLabel: '开发',
            agentId: 'dev-agent',
            agentName: 'Developer',
            sessionId: W2,
            status: 'FAILED',
            attempt: 1,
            startedAt: '2026-12-28T00:00:00Z',
          },
          {
            ...rotatedT2.nodes[0].attempts[0],
            assignmentId: 'asgn-T-2-2',
            attempt: 2,
          },
        ]
        taskList = [makeTask('T-1', 'Task One', W1), rotatedT2]
        emit()
        await until('same-ticket-attempt-rotation-clears-worker', () => visible() === null
          && released.filter(id => id === W2).length === w2ReleasesBeforeRotation && !retained.includes(W2))
        const sameTicketAttemptRotationReleased = visible() === null
          && released.filter(id => id === W2).length === w2ReleasesBeforeRotation && !retained.includes(W2)
        staleExecOnClick()
        await pause(60)
        const staleAttemptHandlerRejected = visible() === null
          && retained.filter(id => id === W2).length === w2RetainsBeforeRotation
        execBtn().click()
        await until('open-rotated-worker-3', () => visible() === W3)
        const newAttemptOpened = visible() === W3
        const w3ReleasesBeforeRestore = released.filter(id => id === W3).length
        taskList = [makeTask('T-1', 'Task One', W1), makeTask('T-2', 'Task Two', W2)]
        emit()
        await until('restore-t2-worker-2', () => visible() === null
          && released.filter(id => id === W3).length === w3ReleasesBeforeRestore && !retained.includes(W3))
        execBtn().click()
        await until('reopen-worker-2-before-scope-loss', () => visible() === W2)
        const w2ReleasesBeforeScopeLoss = released.filter(id => id === W2).length
        const w2RetainsBeforeScopeLoss = retained.filter(id => id === W2).length
        scopeReady = false
        emit()
        await until('scope-loss-clears-worker', () => visible() === null
          && released.filter(id => id === W2).length === w2ReleasesBeforeScopeLoss && !retained.includes(W2)
          && Boolean(document.querySelector('.sa-app-empty')?.textContent?.includes('当前工作台看板暂不可用')))
        const scopeLossClearedWorker = visible() === null
          && released.filter(id => id === W2).length === w2ReleasesBeforeScopeLoss && !retained.includes(W2)
          && Boolean(document.querySelector('.sa-app-empty')?.textContent?.includes('当前工作台看板暂不可用'))
          && !execBtn()
          && document.querySelectorAll('.sa-taskcard').length === 0
          && !document.querySelector('.sa-side')
        capturedOpenConversation(W2)
        await pause(60)
        const scopeLossRejectedWorkerOpen = visible() === null
          && retained.filter(id => id === W2).length === w2RetainsBeforeScopeLoss
        workspaceRoot = '/moved-repo'
        emit()
        document.querySelector('.sa-app-empty button').click()
        await until('retry-moved-workspace-root', () => forcedConnects === 1)
        await pause(60)
        const movedRootRetryRejected = selectProjectCalls.length === 0
          && visible() === null
          && Boolean(document.querySelector('.sa-app-empty'))
          && !execBtn()
          && document.querySelectorAll('.sa-taskcard').length === 0
          && !document.querySelector('.sa-side')
        workspaceRoot = '/repo'
        projectRoot = '/repo-moved'
        emit()
        document.querySelector('.sa-app-empty button').click()
        await until('retry-moved-project-root', () => forcedConnects === 2)
        await pause(60)
        const movedProjectRootRetryRejected = selectProjectCalls.length === 0
          && visible() === null
          && Boolean(document.querySelector('.sa-app-empty'))
          && !execBtn()
          && document.querySelectorAll('.sa-taskcard').length === 0
          && !document.querySelector('.sa-side')
        projectRoot = '/repo'
        resolvedWorkProject = 'Q'
        emit()
        document.querySelector('.sa-app-empty button').click()
        await until('retry-neighbor-work-project', () => forcedConnects === 3)
        await pause(60)
        const neighborProjectRetryRejected = selectProjectCalls.length === 0
          && !selectProjectCalls.includes('Q')
          && visible() === null
          && Boolean(document.querySelector('.sa-app-empty'))
          && !document.querySelector('.sa-app-empty')?.textContent?.includes('Project Q')
          && !execBtn()
          && document.querySelectorAll('.sa-taskcard').length === 0
          && !document.querySelector('.sa-side')
        resolvedWorkProject = 'P'
        taskList = []
        document.querySelector('.sa-app-empty button').click()
        await until('restore-empty-scope', () => Boolean(document.querySelector('.sa-main .sa-app-empty')?.textContent?.includes('这条工作还没有执行单')))
        const restoredEmptyScope = visible() === null
          && Boolean(document.querySelector('.sa-main .sa-app-empty')?.textContent?.includes('这条工作还没有执行单'))
          && !document.querySelector('.sa-app-empty')?.textContent?.includes('当前工作台看板暂不可用')
          && !execBtn()
          && document.querySelectorAll('.sa-taskcard').length === 0
        const retriedOriginalProjectOnce = forcedConnects === 4
          && selectProjectCalls.length === 1
          && selectProjectCalls[0] === 'P'
          && visible() === null
        root.unmount()
        document.querySelector('#result').textContent = JSON.stringify({
          singleProjectSelector,
          resultFirst,
          draftHiddenOnSwitch, warnsBeforeReopen, noAutoOpenOnReturn, originalDraftPreserved,
          openedW1,
          releasedBeforeStoreResolve,
          staleRejectedWhilePending,
          staleRejectedAfterResolve,
          innerReturnWorkController,
          invalidNoSubstitute,
          remoteSwitchClearedWorker,
          sameTicketAttemptRotationReleased,
          staleAttemptHandlerRejected,
          newAttemptOpened,
          scopeLossClearedWorker,
          scopeLossRejectedWorkerOpen,
          movedRootRetryRejected,
          movedProjectRootRetryRejected,
          neighborProjectRetryRejected,
          restoredEmptyScope,
          retriedOriginalProjectOnce,
          uncaughtCount: uncaught.length,
        })
      }
      run().catch(e => { document.querySelector('#result').textContent = JSON.stringify({ phase: currentPhase, error: String(e), uncaught }) })
    ` }, bundle: true, platform: 'browser', format: 'iife', write: false })
    const html = join(home, 'fixture.html')
    await writeFile(html, '<!doctype html><meta charset="utf-8"><main></main><pre id="result"></pre><script>' + bundle.outputFiles[0].text + '</script>', 'utf8')
    const { stdout } = await promisify(execFile)(browser, ['--headless', '--disable-gpu', '--disable-logging', '--disable-extensions', '--disable-background-networking', '--virtual-time-budget=12000', '--user-data-dir=' + join(home, 'profile'), '--dump-dom', pathToFileURL(html).href], { encoding: 'utf8', timeout: 30000, maxBuffer: 4_000_000, windowsHide: true })
    const raw = stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1]
    expect(raw).toBeTruthy()
    expect(JSON.parse(raw!)).toEqual({
      singleProjectSelector: true,
      resultFirst: true,
      draftHiddenOnSwitch: true, warnsBeforeReopen: true, noAutoOpenOnReturn: true, originalDraftPreserved: true,
      openedW1: true,
      releasedBeforeStoreResolve: true,
      staleRejectedWhilePending: true,
      staleRejectedAfterResolve: true,
      innerReturnWorkController: true,
      invalidNoSubstitute: true,
      remoteSwitchClearedWorker: true,
      sameTicketAttemptRotationReleased: true,
      staleAttemptHandlerRejected: true,
      newAttemptOpened: true,
      scopeLossClearedWorker: true,
      scopeLossRejectedWorkerOpen: true,
      movedRootRetryRejected: true,
      movedProjectRootRetryRejected: true,
      neighborProjectRetryRejected: true,
      restoredEmptyScope: true,
      retriedOriginalProjectOnce: true,
      uncaughtCount: 0,
    })
  } finally { await rm(home, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 }) }
}, 40_000)
it.skipIf(!existsSync(browser))('requires explicit main-control open and never mounts native input for Worker or terminal history', async () => {
  const scratch = join(root, '..', 'tmp', '270', 'scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'readonly-'))
  try {
    const bundle = await build({ stdin: { loader: 'jsx', resolveDir: join(root, 'packages/dev-workbench'), contents: `
      import React from 'react'
      import {createRoot} from 'react-dom/client'
      import {ImmersiveProgress} from './src/superagent/client/ImmersiveProgress.tsx'
      const A='1f2947de-9650-4a40-af45-97e30b62b12c', B='2f2947de-9650-4a40-af45-97e30b62b12c'
      const SA='sa-work-'+A, SB='sa-work-'+B, W='worker-attempt'
      const works=[{workId:A,title:'Active Work',status:'in_progress',projectLinks:[{projectId:'P',isPrimary:true}],mainControl:{sessionId:SA,projectId:'P'}},{workId:B,title:'History Work',status:'completed',archivedAt:'2026-12-28',projectLinks:[{projectId:'P',isPrimary:true}],mainControl:{sessionId:SB,projectId:'P'}}]
      const calls={binds:[],retains:[],releases:[]}, ok=value=>Promise.resolve({ok:true,value})
      const props={api:{listWorkPage:req=>{const items=works.filter(w=>!req.query||w.workId===req.query);return ok({items,total:items.length,hasMore:false})}},readWorkspace:()=>Promise.resolve({projects:[{id:'P',name:'Project'}],selectedProjectId:'P'}),readTickets:()=>Promise.resolve(works.map(w=>({status:w.workId===B?'COMPLETED':'IN_PROGRESS',links:[{kind:'work',id:w.workId}]}))),sessions:{retain:id=>{calls.retains.push(id);return {sessionId:id,ready:Promise.resolve(),release:()=>calls.releases.push(id)}}},bindController:(id,s)=>{calls.binds.push(s);return Promise.resolve(s)},SessionProvider:({session,children})=><section data-session={session.sessionId}>{children}</section>,renderConversation:()=> <textarea data-native-composer/>,renderBoard:(session,open)=><section data-board={session}><button onClick={()=>open(session)}>Fixture controller</button><button onClick={()=>open(W)}>Fixture worker</button></section>,preferredProject:()=> 'P',preferredWork:()=>A,rememberProject:()=>{},rememberWork:()=>{},manageWork:()=>{}}
      createRoot(document.querySelector('main')).render(<ImmersiveProgress {...props}/>)
      const tick=()=>new Promise(r=>setTimeout(r,150)), button=t=>[...document.querySelectorAll('button')].find(e=>e.textContent===t), composer=()=>Boolean(document.querySelector('[data-native-composer]'))
      async function run() {
        await tick();await tick();const initial={binds:calls.binds.length,retains:calls.retains.length,composer:composer()}
        button('Fixture controller')?.click();await tick();await tick();const active={binds:[...calls.binds],retains:[...calls.retains],composer:composer()}
        button('Fixture worker')?.click();await tick();const worker={retains:[...calls.retains],releases:[...calls.releases],composer:composer()}
        document.querySelector('[title="History Work"]')?.click();await tick();await tick();button('Fixture controller')?.click();await tick();const history={binds:[...calls.binds],retains:[...calls.retains],composer:composer()}
        document.querySelector('#result').textContent=JSON.stringify({initial,active,worker,history})
      }
      run().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)}))
    ` }, bundle:true,platform:'browser',format:'iife',write:false })
    const html=join(home,'fixture.html')
    await writeFile(html,'<!doctype html><meta charset="utf-8"><main></main><pre id="result"></pre><script>'+bundle.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await promisify(execFile)(browser,['--headless','--disable-gpu','--disable-logging','--disable-extensions','--disable-background-networking','--virtual-time-budget=5000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(html).href],{encoding:'utf8',timeout:30000,maxBuffer:4_000_000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1]
    expect(raw).toBeTruthy()
    const sa='sa-work-1f2947de-9650-4a40-af45-97e30b62b12c'
    expect(JSON.parse(raw!)).toEqual({initial:{binds:0,retains:0,composer:false},active:{binds:[sa],retains:[sa],composer:true},worker:{retains:[sa],releases:[sa],composer:false},history:{binds:[sa],retains:[sa],composer:false}})
  } finally {
    await rm(home,{recursive:true,force:true,maxRetries:12,retryDelay:200})
  }
},40_000)

it.skipIf(!existsSync(browser))('keeps the result and read-only evidence panes usable at six host widths and dark/200% zoom', async () => {
  const scratch=join(root,'..','tmp','270','scratch')
  await mkdir(scratch,{recursive:true})
  const home=await mkdtemp(join(scratch,'result-layout-'))
  try {
    const bundle=await build({stdin:{loader:'jsx',resolveDir:join(root,'packages/dev-workbench'),contents:`
      import React from 'react'
      import {createRoot} from 'react-dom/client'
      import {ImmersiveProgress} from './src/superagent/client/ImmersiveProgress.tsx'
      import {TaskResultSummary} from './src/superagent/client/TaskResultSummary.tsx'
      const W='1f2947de-9650-4a40-af45-97e30b62b12c', S='sa-work-'+W, worker='worker-with-long-identifier-'+'abc'.repeat(40)
      const work={workId:W,title:'A project Work with a long title',status:'in_progress',mainControl:{sessionId:S,projectId:'P'},projectLinks:[{projectId:'P',isPrimary:true}]}
      const ticket={ticketId:'T1',projectId:'P',projectRoot:'/project',revision:7,links:[{kind:'work',id:W}],activeAssignmentId:'A1',latestEvalId:'E1',acceptance:[{acId:'AC-01',text:'验收真实成果 long-identifier-'+('xyz'.repeat(50)),status:'pending'}]}
      const task={ticket,nodes:[{kind:'stage',stage:'development',nodeId:'N1',sessionId:worker,attempts:[{assignmentId:'A1',sessionId:worker,agentId:'DEV',roleLabel:'开发',attempt:1,status:'FAILED'}]}],currentStage:'development',currentStageLabel:'开发',nextAction:{kind:'review',label:'查看阶段验收'}}
      const detail={ticket,assignments:[{assignmentId:'A1',ticketId:'T1',agentId:'DEV',sessionIds:[worker],expectedOutput:'预期报告'}],sessions:[{ticketId:'T1',sessionId:worker,assignmentId:'A1',agentId:'DEV',status:'FAILED'}],reports:[{reportId:'R1',ticketId:'T1',assignmentId:'A1',sessionId:worker,receiptState:'applied',summary:'真实执行报告摘要',evidence:[{acId:'AC-01',kind:'test',locator:'proof.txt',note:'已核对'}],unresolved:[],createdAt:'2026-12-28'}],deliverables:[],eval:{evalId:'E1',ticketId:'T1',assignmentId:'A1',gate:'INCOMPLETE',checks:[]}}
      const live={projectId:'P',selectedTicketId:'T1',workflow:{project:{id:'P'},tasks:[task]},detail}
      let snapshot=live;const listeners=new Set(),emit=s=>{snapshot=s;listeners.forEach(f=>f())}
      const source={activeTicketId:'T1',subscribe:f=>{listeners.add(f);return()=>listeners.delete(f)},snapshot:()=>snapshot}
      function FixtureBoard({open,inspect,directory}){
        const ref=React.useRef({open,directory});ref.current={open,directory}
        React.useLayoutEffect(()=>{ref.current.directory({subscribe:source.subscribe,snapshot:source.snapshot,open:(ticketId,id)=>ref.current.open(id,source)});return()=>ref.current.directory(undefined)},[])
        return <div className="sa-hub"><TaskResultSummary task={task} detail={detail} onInspect={id=>inspect(source,id)}/><button className="sa-btn" onClick={()=>open(worker,source)}>查看执行记录</button></div>
      }
      const ok=value=>Promise.resolve({ok:true,value}),props={api:{listWorkPage:()=>ok({items:[work],total:1,hasMore:false})},readWorkspace:()=>Promise.resolve({projects:[{id:'P',name:'测试项目'}],selectedProjectId:'P'}),readTickets:()=>Promise.resolve([{status:'REVIEW',links:[{kind:'work',id:W}]}]),sessions:{retain(){throw Error('unexpected native retain')}},bindController(){throw Error('unexpected bind')},SessionProvider:()=>null,renderConversation:()=>null,renderBoard:(session,open,onSelectTask,inspect,directory)=><FixtureBoard open={open} inspect={inspect} directory={directory}/>,preferredProject:()=> 'P',preferredWork:()=>W,rememberProject:()=>{},rememberWork:()=>{},manageWork:()=>{}}
      const host=document.querySelector('#host'),root=createRoot(host)
      root.render(<ImmersiveProgress {...props}/>)
      const pause=ms=>new Promise(r=>setTimeout(r,ms)),rect=e=>e.getBoundingClientRect(),btn=text=>[...host.querySelectorAll('button')].find(e=>e.textContent===text)
      async function run(){
        await pause(400)
        const search=host.querySelector('input[aria-label="搜索执行记录"]')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(search,'not-found');search.dispatchEvent(new Event('input',{bubbles:true}));await pause(80)
        const directorySearch=host.querySelector('.twb-execution-directory').textContent.includes('没有匹配')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(search,'worker-with-long');search.dispatchEvent(new Event('input',{bubbles:true}));await pause(80)
        host.querySelector('.twb-execution-directory li button').click();await pause(80)
        const directoryOpened=host.querySelector('[data-readonly-session]')?.textContent.includes('真实执行报告摘要')&&!host.querySelector('[data-session]')
        btn('返回成果').click();await pause(60)
        const ac=btn('AC-01 查看依据');ac.focus();ac.click();await pause(100)
        const readEvidence=()=>host.querySelector('[aria-label="验收依据"]')
        const exactEvidence=readEvidence()?.textContent.includes('proof.txt')&&readEvidence()?.textContent.includes('R1')&&!host.querySelector('[data-session]')
        emit({...live,selectedTicketId:'T2'});await pause(80)
        const staleEvidenceHidden=!host.querySelector('.twb-progress-chat')?.textContent.includes('proof.txt')
        emit(live)
        const back=btn('返回成果');back.focus();back.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));await pause(80)
        const escapeFocus=document.activeElement===ac&&!readEvidence();const escapeDetail={active:document.activeElement?.outerHTML?.slice(0,230),acConnected:ac.isConnected,record:!!readEvidence()}
        const rows=[]
        for(const dark of [false,true]){
          host.classList.toggle('dark-fixture',dark)
          for(const width of [320,390,520,768,1100,1440]){
            host.style.width=width+'px';host.style.zoom='1';await pause(100)
            let listOnly=true
            if(width<=720){
              const listButton=btn('工作列表');listButton?.click();await pause(40)
              listOnly=Boolean(listButton)&&rect(host.querySelector('.twb-progress-list')).width>0&&rect(host.querySelector('.twb-progress-board')).width===0
              host.querySelector('.twb-progress-work')?.click();await pause(40)
            }
            btn('流程看板')?.click();await pause(30)
            const result=host.querySelector('.sa-result-summary'),r=rect(result),board=host.querySelector('.twb-progress-board')
            const boardOverflow=Math.max(0,board.scrollWidth-board.clientWidth)
            const boardWidth=board.clientWidth
            const boardVisible=r.width>0
            btn('查看执行记录')?.click();await pause(40)
            const panel=host.querySelector('.twb-progress-chat'),record=host.querySelector('[data-readonly-session]')
            rows.push({width,dark,listOnly,boardWidth,boardOverflow,boardVisible,recordContent:record.textContent.includes('真实执行报告摘要'),pageOverflow:Math.max(host.scrollWidth-host.clientWidth,0),readOnlyVisible:rect(record).width>0,readOnlyOverflow:Math.max(panel.scrollWidth-panel.clientWidth,0)})
            btn('返回成果')?.click();await pause(30)
          }
        }
        host.style.width='640px';host.style.zoom='2';btn('流程看板')?.click();await pause(100)
        const board=host.querySelector('.twb-progress-board')
        document.querySelector('#result').textContent=JSON.stringify({rows,exactEvidence,staleEvidenceHidden,escapeFocus,escapeDetail,directorySearch,directoryOpened,zoomOverflow:Math.max(0,board.scrollWidth-board.clientWidth),zoomPageOverflow:Math.max(0,host.scrollWidth-host.clientWidth)})
      }
      run().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)}))
    `},bundle:true,platform:'browser',format:'iife',write:false})
    const css=[await readFile(join(root,'packages/dev-workbench/src/client/styles.css'),'utf8'),await readFile(join(root,'packages/dev-workbench/src/superagent/client/styles.css'),'utf8')].join('\n')
    const html=join(home,'fixture.html')
    await writeFile(html,'<!doctype html><meta charset="utf-8"><style>'+css+'\nbody{margin:0}.twb-page{padding:0;height:760px;box-sizing:border-box;max-width:none}.dark-fixture{--dsw-alias-bg-base:#171717;--dsw-alias-label-secondary:#bbb;--dsw-alias-border-l4:#414141;color:#eee;background:#171717}</style><main id="host" class="twb twb-page"></main><pre id="result"></pre><script>'+bundle.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await promisify(execFile)(browser,['--headless','--disable-gpu','--disable-logging','--disable-extensions','--disable-background-networking','--virtual-time-budget=10000','--window-size=1600,1000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(html).href],{encoding:'utf8',timeout:30000,maxBuffer:4_000_000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1]
    expect(raw).toBeTruthy()
    const result=JSON.parse(raw!)
    expect(result.error).toBeUndefined()
    expect(result.escapeFocus,JSON.stringify(result.escapeDetail)).toBe(true)
    expect(result).toMatchObject({exactEvidence:true,staleEvidenceHidden:true,directorySearch:true,directoryOpened:true})
    expect(result.rows).toHaveLength(12)
    for(const row of result.rows){
      expect(row.listOnly,JSON.stringify(row)).toBe(true)
      expect(row.boardVisible,JSON.stringify(row)).toBe(true)
      expect(row.boardWidth,JSON.stringify(row)).toBeGreaterThanOrEqual(Math.min(row.width-20, 270))
      expect(row.boardOverflow,JSON.stringify(row)).toBeLessThanOrEqual(1)
      expect(row.pageOverflow,JSON.stringify(row)).toBeLessThanOrEqual(1)
      expect(row.readOnlyVisible,JSON.stringify(row)).toBe(true)
      expect(row.recordContent,JSON.stringify(row)).toBe(true)
      expect(row.readOnlyOverflow,JSON.stringify(row)).toBeLessThanOrEqual(1)
    }
    expect(result.zoomOverflow).toBeLessThanOrEqual(1)
    expect(result.zoomPageOverflow).toBeLessThanOrEqual(1)
  }finally{await rm(home,{recursive:true,force:true,maxRetries:12,retryDelay:200})}
},40_000)
