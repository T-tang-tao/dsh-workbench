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
it.skipIf(!existsSync(browser))('shows actual status groups, opens exact tasks, and removes stale rows',async()=>{
 const scratch=join(root,'..','tmp','285','scratch');await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'task-overview-'))
 try {
 const bundle=await build({stdin:{loader:'jsx',resolveDir:join(root,'packages/dev-workbench'),contents:`
 import React from 'react';import {createRoot} from 'react-dom/client';import {ProjectOverview} from './src/client/modules/Cockpit.tsx'
 const projects=['P','Q'].map(id=>({id,name:'Project '+id,path:'/fixture/'+id,projectRoot:'/fixture/'+id})),calls=[],p=projects[0],q=projects[1];let stale=false
 const make=(projectId,ticketId,status,active=false)=>({ticket:{projectId,ticketId,title:ticketId,status,revision:1,updatedAt:'2026-12-28T01:00:00Z',acceptance:[]},progress:{passed:1,total:2,percent:50},pendingApprovals:0,...(active?{activeAgent:{sessionId:'worker',name:'Worker'}}:{})})
 const board=(project,tickets)=>({project,tickets,stats:{},revision:1,updatedAt:'2026-12-28T01:00:00Z'})
 const summaries=[{project:p,board:board(p,[make('P','Live task','IN_PROGRESS',true),make('P','Queue task','ASSIGNED'),make('P','Cancelled task','CANCELLED')])},{project:q,board:board(q,[make('Q','Done task','COMPLETED')])}]
 const state={workspace:{configured:true,workspaceRoot:'/fixture',projects},filters:{projectId:''},loading:[],cockpit:{generatedAt:'2026-12-28T01:00:00Z',projects:projects.map(project=>({...project,summary:null,pending:0,risks:[],warnings:[],errors:[]})),todos:[],errors:[],warnings:[],ignoredProjectIds:[]}}
 const store={getSnapshot:()=>state,api:{listWorkPage:async()=>({ok:true,value:{items:[],total:0,hasMore:false}})},selectProject:async id=>{state.filters.projectId=id;calls.push(['select',id])},openAgentCenter:(...a)=>calls.push(['open',...a]),loadCockpit:async()=>{},fail:x=>calls.push(['fail',x])}
 const services={agentCenter:{boards:async()=>stale?[summaries[0],{project:q,error:'offline'}]:summaries},superagentProject:{workflow:async()=>[]}}
 createRoot(document.querySelector('main')).render(<ProjectOverview store={store} state={state} services={services} navigate={x=>calls.push(['nav',x])} />)
 const wait=ms=>new Promise(r=>setTimeout(r,ms)),find=t=>document.querySelector('button[aria-label="'+t+'"]'),panel=()=>document.querySelector('[aria-label="概览任务单"]'),rows=()=>[...panel().querySelectorAll('button[data-overview-ticket]')].map(e=>e.getAttribute('data-overview-ticket'))
 async function run(){for(let i=0;i<80&&!panel()?.textContent.includes('Live task');i++)await wait(30);if(!panel()){document.querySelector('#result').textContent=JSON.stringify({missing:true});return} const result={running:rows(),counts:[...panel().querySelectorAll('[aria-pressed]')].map(e=>e.textContent.trim()),sizes:[],projectRows:[]};const queued=find('查看排队任务单');queued.focus();queued.click();await wait(80);result.queued=rows();result.focus=document.activeElement===queued;find('查看已完成任务单').click();await wait(80);result.completed=rows();find('查看任务：Done task').click();await wait(80);result.calls=calls.slice();for(const width of [320,390,768,1200]){const host=document.querySelector('main');host.style.width=width+'px';await wait(30);result.sizes.push(host.scrollWidth-host.clientWidth)
    const row=host.querySelector('[aria-label="项目状态"] tbody tr')
    const name=row.querySelector('strong'), action=row.querySelector('button[aria-label^="进入项目"]')
    const viewport=row.closest('.twb-table-scroll')
    result.projectRows.push({
      width,
      nameFits:name.getBoundingClientRect().height<=parseFloat(getComputedStyle(name).lineHeight)+1,
      actionFits:action.getBoundingClientRect().right<=viewport.getBoundingClientRect().right+1
    })
  }stale=true;find('重新汇总').click();await wait(300);result.stale=rows().length===0&&panel().textContent.includes('暂不可用');document.querySelector('#result').textContent=JSON.stringify(result)}
 run().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)}))
 `},bundle:true,platform:'browser',format:'iife',write:false})
 const css=await readFile(join(root,'packages/dev-workbench/src/client/styles.css'),'utf8'),html=join(home,'fixture.html');await writeFile(html,'<!doctype html><meta charset="utf-8"><style>'+css+'\nbody{margin:0}.twb-page{box-sizing:border-box;padding:0;max-width:none;height:800px}</style><main class="twb twb-page"></main><pre id="result"></pre><script>'+bundle.outputFiles[0].text+'</script>','utf8')
 const {stdout}=await promisify(execFile)(browser,['--headless','--disable-gpu','--disable-logging','--disable-extensions','--disable-background-networking','--virtual-time-budget=7000','--window-size=1400,1000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(html).href],{encoding:'utf8',timeout:30000,maxBuffer:4000000,windowsHide:true})
 const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy();const result=JSON.parse(raw!)
 expect(result,raw!).toMatchObject({running:['Live task'],queued:['Queue task'],completed:['Done task'],focus:true,calls:[['select','Q'],['open','Q','Done task'],['nav','agent-center']],stale:true})
 expect(result.projectRows).toEqual([320,390,768,1200].map(width=>({width,nameFits:true,actionFits:true})))
 expect(result.counts).toEqual(['进行中1','排队中1','已完成1']);for(const overflow of result.sizes)expect(overflow).toBeLessThanOrEqual(1)
 }finally{await rm(home,{recursive:true,force:true,maxRetries:12,retryDelay:200})}
},40000)
