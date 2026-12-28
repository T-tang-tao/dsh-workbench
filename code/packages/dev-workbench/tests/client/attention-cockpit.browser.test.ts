import {execFile} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdir,mkdtemp,rm,writeFile,readFile} from 'node:fs/promises'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {promisify} from 'node:util'
import {build} from 'esbuild'
import {expect,it} from 'vitest'

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..')
const browser=process.env.DSH_LAYOUT_BROWSER||(process.platform==='win32'?join(process.env['ProgramFiles(x86)']??'C:/Program Files (x86)','Microsoft/Edge/Application/msedge.exe'):'/usr/bin/chromium')
it.skipIf(!existsSync(browser))('preserves healthy project attention, refreshes each ticket revision, and opens the exact owner',async()=>{
  const scratch=join(root,'..','tmp','271','scratch');await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'attention-'))
  try{
    const bundle=await build({stdin:{loader:'jsx',resolveDir:join(root,'packages/dev-workbench'),contents:`
      import React from 'react';import {createRoot} from 'react-dom/client';import {Cockpit,ProjectOverview} from './src/client/modules/Cockpit.tsx'
      const projects=[{id:'P',name:'Project P'},{id:'Q',name:'Project Q'}],row=(p,id,revision,status='REVIEW')=>({projectId:p,ticketId:id,title:id,revision,status,waitingOn:'review',pendingApprovals:0,updatedAt:'2026-12-28T01:00:00Z'})
      let phase=0;const calls=[],opened=[],navigated=[]
      const work={workId:'W-plan',title:'Work Plan',status:'in_progress',priority:'normal',revision:7,updatedAt:'2026-12-28T00:30:00Z',projectLinks:[{projectId:'P',isPrimary:true}],plans:[{workId:'W-plan',planId:'plan-1',version:1,revision:2,status:'proposed'}],artifacts:[],artifactDecisions:[]}
      const filters=[]
      const state={workspace:{workspaceRoot:'/fixture',projects},filters:{projectId:'P'},loading:[],tasks:[],cockpit:{generatedAt:'2026-12-28T01:00:00Z',projects:projects.map(p=>({...p,path:'/fixture/'+p.id,pending:0,errors:[],warnings:[],risks:[],summary:{requirements:0,coveredRequirements:0,functionalCases:0,openDefects:0}})),todos:[],summary:{},errors:[],warnings:[],ignoredProjectIds:[]}}
      const store={getSnapshot:()=>state,api:{listWorkPage:req=>Promise.resolve({ok:true,value:{items:req.projectId==='P'?[work]:[],total:req.projectId==='P'?1:0,hasMore:false}}),getWork:id=>Promise.resolve({ok:true,value:work})},loadCockpit:async()=>{},loadTasks:async()=>{},selectProject:async id=>{state.filters.projectId=id},openAgentCenter:(p,t)=>opened.push([p,t]),setViewFilter:(view,filter)=>filters.push([view,filter]),fail:e=>opened.push(['error',e])}
      const services={superagentProject:{workflow:async p=>{calls.push([p,phase]);if(p==='Q'&&phase===0)throw Error('Q offline');return p==='P'? [row('P','Ticket A',20),row('P','Ticket B',phase===0?2:3,phase===0?'REVIEW':'COMPLETED'),{...row('P','linked 1',1),workIds:['W-plan']},{...row('P','linked 2',1),workIds:['W-plan']}]:[row('Q','Ticket Q',1)]}}}
      const app=createRoot(document.querySelector('main'));app.render(<Cockpit store={store} state={state} services={services} navigate={id=>navigated.push(id)} onAgent={()=>{}}/>)
      const wait=ms=>new Promise(r=>setTimeout(r,ms)),text=()=>document.querySelector('main').textContent,btn=t=>[...document.querySelectorAll('button')].find(e=>e.textContent.includes(t))
      async function run(){for(let i=0;i<80&&!document.querySelector('[role=alert]');i++)await wait(30);await wait(80);const initial={workCount:[...document.querySelectorAll('.twb-action-list li')].filter(e=>e.textContent.includes('Work Plan')).length,linkedHidden:!text().includes('linked 1')&&!text().includes('linked 2'),raw:text(),calls:[...calls],a:text().includes('Ticket A'),b:text().includes('Ticket B'),qUnknown:text().includes('Project Q'),noFalseEmpty:!text().includes('目前没有待处理事项')};phase=1;btn('重新汇总')?.click();await wait(500);const final={a:text().includes('Ticket A'),b:text().includes('Ticket B'),q:text().includes('Ticket Q')};const q=[...document.querySelectorAll('button')].find(e=>e.getAttribute('aria-label')?.includes('Ticket Q'));q?.click();await wait(100);const workButton=[...document.querySelectorAll('button')].find(e=>e.getAttribute('aria-label')?.includes('Work Plan'));workButton?.click();await wait(100);app.render(<ProjectOverview store={store} state={state} services={services} navigate={id=>navigated.push(id)} onAgent={()=>{}}/>);for(let i=0;i<80&&!document.querySelector('.twb-prototype-todo-list')?.textContent.includes('Work Plan');i++)await wait(30);await wait(100)
      const overview={actions:document.querySelectorAll('button[aria-label="查看待办"]').length,count:document.querySelector('.twb-overview-count')?.textContent,rows:[...document.querySelectorAll('.twb-prototype-todo-list li')].map(e=>e.querySelector('strong')?.textContent).sort()}
      const host=document.querySelector('main'),sizes=[]
      for(const width of [320,390,520,768,1100,1440]){host.style.width=width+'px';await wait(30);sizes.push({width,overflow:host.scrollWidth-host.clientWidth})}
      document.querySelector('#result').textContent=JSON.stringify({initial,final,opened,navigated,filters,calls,overview,sizes})}
      run().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)}))
    `},bundle:true,platform:'browser',format:'iife',write:false})
    const css=await readFile(join(root,'packages/dev-workbench/src/client/styles.css'),'utf8');const html=join(home,'fixture.html');await writeFile(html,'<!doctype html><meta charset="utf-8"><style>'+css+'\nbody{margin:0}.twb-page{box-sizing:border-box;padding:0;max-width:none;height:800px}</style><main class="twb twb-page"></main><pre id="result"></pre><script>'+bundle.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await promisify(execFile)(browser,['--headless','--disable-gpu','--disable-logging','--disable-extensions','--disable-background-networking','--virtual-time-budget=10000','--window-size=1600,1000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(html).href],{encoding:'utf8',timeout:30000,maxBuffer:4_000_000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy()
    const result=JSON.parse(raw!);expect(result,raw!).toMatchObject({initial:{a:true,b:true,qUnknown:true,noFalseEmpty:true,workCount:1,linkedHidden:true},final:{a:true,b:false,q:true},opened:[['Q','Ticket Q']],navigated:['agent-center','work-center'],filters:[['work-center',{query:'W-plan',module:JSON.stringify({workId:'W-plan',workRevision:7,planId:'plan-1',planRevision:2})}]],overview:{actions:1,count:'3',rows:['Ticket A','Ticket Q','Work Plan']}})
    for(const sample of result.sizes)expect(sample.overflow,JSON.stringify(sample)).toBeLessThanOrEqual(1)
  }finally{await rm(home,{recursive:true,force:true,maxRetries:12,retryDelay:200})}
},40_000)

it.skipIf(!existsSync(browser))('returns to the exact Work plan revision and blocks a stale open approval dialog',async()=>{
 const scratch=join(root,'..','tmp','271','scratch');await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'plan-attention-'))
 try{
  const bundle=await build({stdin:{loader:'jsx',resolveDir:join(root,'packages/dev-workbench'),contents:`
   import React from 'react';import {createRoot} from 'react-dom/client';import {WorkPlanSection} from './src/client/WorkPlanSection.tsx'
   const work={workId:'W',title:'Work',goal:'Goal',status:'in_progress',revision:7,plans:[{planId:'P1',workId:'W',version:1,revision:2,status:'proposed',goalSnapshot:'Plan goal',acceptanceCriteria:['Test'],nonGoals:[]}],steps:[],planDecisions:[]}
   const target={workId:'W',workRevision:7,planId:'P1',planRevision:2};const writes=[],updates=[],ok=value=>Promise.resolve({ok:true,value})
   const api={listWorkLegacyPlans:()=>ok([]),transitionWorkPlan:req=>{writes.push(req);return ok({...work,revision:8})}}
   const root=createRoot(document.querySelector('main')),render=(w)=>root.render(<WorkPlanSection api={api} work={w} focusTarget={target} onWorkUpdated={w=>updates.push(w)}/>)
   render(work)
   const pause=ms=>new Promise(r=>setTimeout(r,ms)),btn=t=>[...document.querySelectorAll('button')].find(e=>e.textContent===t)
   async function run(){for(let i=0;i<80&&!document.querySelector('.twb-work-plan-card');i++)await pause(30);await pause(100);const focused=document.activeElement?.classList.contains('twb-work-plan-card')===true;btn('批准计划').click();await pause(80);const dialog=document.querySelector('.twb-work-plan-transition');const reason=dialog.querySelector('textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(reason,'Verified test evidence');reason.dispatchEvent(new Event('input',{bubbles:true}));await pause(80);const before=dialog.querySelector('button[type="submit"]').disabled===false;render({...work,plans:[{...work.plans[0],revision:3}]});await pause(80);const submit=dialog.querySelector('button[type="submit"]');const stale=before&&dialog.textContent.includes('修订已变化')&&submit.disabled;submit.click();await pause(60);const notice=document.querySelector('.twb-work-plans [role=status]')?.textContent.includes('计划版本已更新');document.querySelector('#result').textContent=JSON.stringify({focused,stale,notice,writes:writes.length,updates:updates.length})}
   run().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)}))
  `},bundle:true,platform:'browser',format:'iife',write:false})
  const html=join(home,'fixture.html');await writeFile(html,'<!doctype html><meta charset="utf-8"><main></main><pre id="result"></pre><script>'+bundle.outputFiles[0].text+'</script>','utf8')
  const {stdout}=await promisify(execFile)(browser,['--headless','--disable-gpu','--disable-logging','--disable-extensions','--disable-background-networking','--virtual-time-budget=5000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(html).href],{encoding:'utf8',timeout:30000,maxBuffer:4_000_000,windowsHide:true})
  const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy()
  expect(JSON.parse(raw!),raw!).toEqual({focused:true,stale:true,notice:true,writes:0,updates:0})
 }finally{await rm(home,{recursive:true,force:true,maxRetries:12,retryDelay:200})}
},40_000)


it.skipIf(!existsSync(browser))('keeps focused attention during read refresh, defers only nonblocking exact Work versions and restores upgraded risks',async()=>{
 const scratch=join(root,'..','tmp','272','scratch');await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'attention-later-'))
 try{
  const bundle=await build({stdin:{loader:'jsx',resolveDir:join(root,'packages/dev-workbench'),contents:`
   import React from 'react';import {createRoot} from 'react-dom/client';import {Cockpit} from './src/client/modules/Cockpit.tsx'
   const projects=[{id:'P',name:'Project P'}], row={projectId:'P',ticketId:'T',title:'Blocking approval',revision:1,status:'REVIEW',waitingOn:'approval',pendingApprovals:1,updatedAt:'2026-12-28T01:00:00Z'}
   let work={workId:'W',title:'Ready Work',status:'ready',priority:'normal',revision:1,updatedAt:'2026-12-28T01:00:00Z',projectLinks:[{projectId:'P',isPrimary:true}],plans:[],artifacts:[],artifactDecisions:[]};let hold=false,release=[];const writes=[],ok=value=>Promise.resolve({ok:true,value}), controlled=value=>hold?new Promise(r=>release.push(()=>r(value))):Promise.resolve(value)
   const state={workspace:{workspaceRoot:'/fixture',projects},filters:{projectId:'P'},loading:[],tasks:[],cockpit:{generatedAt:'2026-12-28T01:00:00Z',projects:projects.map(p=>({...p,path:'/fixture/P',pending:0,errors:[],warnings:[],risks:[],summary:{}})),todos:[],summary:{},errors:[],warnings:[],ignoredProjectIds:[]}}
   const store={getSnapshot:()=>state,api:{listWorkPage:()=>controlled({ok:true,value:{items:[work],total:1,hasMore:false}}),getWork:()=>{writes.push('getWork');return ok(work)}},loadCockpit:async()=>{},loadTasks:async()=>{},selectProject:async()=>writes.push('select'),openAgentCenter:()=>writes.push('open'),setViewFilter:()=>writes.push('filter'),fail:()=>{}}
   const services={superagentProject:{workflow:()=>controlled([row])}},root=createRoot(document.querySelector('main'));root.render(<Cockpit store={store} state={state} services={services} navigate={()=>writes.push('navigate')} onAgent={()=>{}}/>)
   const wait=ms=>new Promise(r=>setTimeout(r,ms)),until=async f=>{for(let i=0;i<100;i++){const v=f();if(v)return v;await wait(30)}throw Error('timeout')},find=t=>[...document.querySelectorAll('button')].find(e=>e.getAttribute('aria-label')===t),later=()=>find('稍后处理：Ready Work'),active=()=>[...document.querySelectorAll('.twb-todo-group li')].some(e=>e.textContent.includes('Ready Work')),refresh=()=>[...document.querySelectorAll('button')].find(e=>e.textContent.includes('重新汇总')),finish=()=>{hold=false;release.splice(0).forEach(f=>f())}
   async function run(){const approval=await until(()=>[...document.querySelectorAll('button')].find(e=>e.getAttribute('aria-label')?.includes('Blocking approval')));approval.focus();hold=true;refresh().click();await wait(150);const refreshFocus=document.activeElement===approval&&approval.isConnected&&approval.getAttribute('aria-disabled')==='true';approval.click();const noStaleOpen=writes.length===0;finish();await wait(250);const sameFocus=document.activeElement===approval&&approval.isConnected;const criticalNotDeferred=!find('稍后处理：Blocking approval');const defer=later();if(!defer){document.querySelector('#result').textContent=JSON.stringify({refreshFocus,noStaleOpen,sameFocus,criticalNotDeferred,hasDefer:false});return}defer.click();await wait(80);const deferred=!active()&&document.querySelector('.twb-deferred-attention')?.textContent.includes('Ready Work');refresh().click();await wait(300);const sameVersionStaysLater=!active()&&document.querySelector('.twb-deferred-attention')?.textContent.includes('Ready Work');work={...work,revision:2,status:'blocked',priority:'urgent'};refresh().click();await wait(300);const riskVisible=active()&&!later()&&!document.querySelector('.twb-deferred-attention')?.textContent.includes('Ready Work');const notice=document.querySelector('[data-attention-update]')?.textContent;refresh().click();await wait(300);const stableNotice=notice===document.querySelector('[data-attention-update]')?.textContent;document.querySelector('#result').textContent=JSON.stringify({refreshFocus,noStaleOpen,sameFocus,criticalNotDeferred,hasDefer:true,deferred,sameVersionStaysLater,riskVisible,notice:!!notice,stableNotice,writes})}
   run().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)}))
  `},bundle:true,platform:'browser',format:'iife',write:false})
  const html=join(home,'fixture.html');await writeFile(html,'<!doctype html><meta charset="utf-8"><main></main><pre id="result"></pre><script>'+bundle.outputFiles[0].text+'</script>','utf8')
  const {stdout}=await promisify(execFile)(browser,['--headless','--disable-gpu','--disable-logging','--disable-extensions','--disable-background-networking','--virtual-time-budget=10000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(html).href],{encoding:'utf8',timeout:30000,maxBuffer:4_000_000,windowsHide:true})
  const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy()
  expect(JSON.parse(raw!),raw!).toEqual({refreshFocus:true,noStaleOpen:true,sameFocus:true,criticalNotDeferred:true,hasDefer:true,deferred:true,sameVersionStaysLater:true,riskVisible:true,notice:true,stableNotice:true,writes:[]})
 }finally{await rm(home,{recursive:true,force:true,maxRetries:12,retryDelay:200})}
},40_000)
