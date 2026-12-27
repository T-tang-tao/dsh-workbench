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
        const f=fixture();await tick();await tick();const initial={binds:[...f.binds],retained:[...f.retained],visible:f.visible()};
        f.pending[0]?.reject(new Error('blocked'));await tick();const retry=[...f.node.querySelectorAll('button')].find(e=>e.textContent==='重试恢复主控');
        const failure={retry:!!retry,retained:[...f.retained],visible:f.visible()};retry?.click();await tick();if(f.pending[1])f.pending[1].resolve('sa-work-'+A);await tick();await tick();
        const recovered={binds:[...f.binds],retained:[...f.retained],visible:f.visible()};f.root.unmount();f.node.remove();
        const g=fixture();await tick();await tick();[...g.node.querySelectorAll('.twb-progress-work')].find(e=>e.title==='Work B')?.click();await tick();await tick();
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
      async function run(){await until(()=>requests.some(r=>r.query==='903cfcb9-effb-4f34-90ca-0e91a745d121')&&rows().includes('First'));await pause(150);const out={exact:requests.some(r=>r.projectId==='P'&&r.query==='903cfcb9-effb-4f34-90ca-0e91a745d121'),ownerOnly:!rows().includes('Foreign'),noEarlySession:held.length===0&&binds.length===0&&!document.querySelector('[data-board]')};resolveTicket([{status:'COMPLETED',links:[{kind:'work',id:'903cfcb9-effb-4f34-90ca-0e91a745d121'}]}]);await until(()=>document.querySelector('[data-session]'));out.historyNoBind=binds.length===0;btn('加载更多').click();await until(()=>document.querySelector('.twb-progress-list [role=alert]'));out.errorRetained=rows().includes('First')&&!document.querySelector('.twb-progress-list').innerText.includes('暂无工作');btn('重试').click();await until(()=>rows().includes('Old 121'));out.retried=requests.filter(r=>r.cursor==='second').length===2;set(search(),'wait');await until(()=>!!resolveStale);const sel=document.querySelector('.twb-progress-list select');sel.value='Q';sel.dispatchEvent(new Event('change',{bubbles:true}));await until(()=>requests.some(r=>r.projectId==='Q'));resolveStale();await pause(250);out.staleIgnored=rows().length===0&&!document.querySelector('[data-session]')&&!document.querySelector('[data-board]');out.noCrossDetails=!details.includes('foreign')&&!requests.some(r=>r.query==='foreign');document.querySelector('#result').textContent=JSON.stringify(out)};run().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)}));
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
      async function run(){await until(()=>rows().length===3&&board().querySelector('[role=alert]'));const out={unknownGroup:!!group('状态未知'),detailRetry:!!retry(),noInitialGrant:!binds.length&&!held.length};if(!retry()){document.querySelector('#result').textContent=JSON.stringify(out);return}retry().click();await until(()=>detailReads===2&&ticketReads===2&&board().querySelector('[role=alert]'));out.ticketRetry=!!retry()&&board().innerText.includes('执行状态');out.noUnverified=binds.length===0&&held.length===0&&!board().querySelector('[data-board]');retry().click();await until(()=>document.querySelector('[data-session]'));out.recovered=held[0]==='sa-work-'+A&&binds.length===1;out.labels=read('Waiting work').includes('待我处理')&&read('Draft work').includes('草稿')&&read('Failed work').includes('执行失败');out.noUnknownAfter=!group('状态未知');out.noScopeChange=rows().find(e=>e.title==='Waiting work').getAttribute('aria-current')==='true';document.querySelector('#result').textContent=JSON.stringify(out)};run().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)}));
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
      async function run(){const sa='sa-work-'+A,sb='sa-work-'+B;await until(()=>session()===sa&&board()===sa);project('Q');await until(()=>row('Q')&&!session()&&!board());const out={cleared:!row('P')&&released.includes(sa)};row('Q').click();await until(()=>session()===sb&&board()===sb);out.qOnly=!document.querySelector('.twb-progress-board').innerText.includes(sa)&&document.querySelector('.twb-progress-board').innerText.includes(sb);project('P');await until(()=>row('P')&&!session()&&!board());row('P').click();await until(()=>session()===sa&&board()===sa);out.reopened=!document.querySelector('.twb-progress-board').innerText.includes(sb)&&released.includes(sb);out.retained=retained;out.binds=binds;document.querySelector('#result').textContent=JSON.stringify(out)};run().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)}));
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