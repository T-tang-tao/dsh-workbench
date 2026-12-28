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
it.skipIf(!existsSync(browser)).each([false,true])('keeps lifecycle actions available with collapsed details (risk: %s)',async(risk)=>{
 const scratch=join(root,'..','tmp','overview-dedup','scratch');await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'overview-'))
 try{
 const bundle=await build({stdin:{loader:'jsx',resolveDir:join(root,'packages/dev-workbench'),contents:`
 import React from 'react';import {createRoot} from 'react-dom/client';import {ProjectLifecycle} from './src/client/modules/ProjectLifecycle.tsx'
 const risk=${JSON.stringify(risk)},project={id:'P',name:'Project P',path:'/fixture/P'},calls=[]
 const summary={requirements:0,coveredRequirements:0,acceptanceCriteria:0,coveredAcceptanceCriteria:0,highRiskUncovered:0,functionalCases:0,automationCases:0,implementedCases:0,pendingReviews:0,apiDefinitions:0,apiCases:0,businessScenarios:0,testPlans:0,defects:risk?1:0,openDefects:risk?1:0,openFeedback:0,openProposals:0}
 const state={workspace:{configured:true,workspaceRoot:'/fixture',projects:[project]},project:{project,environments:[]},filters:{projectId:'P'},assets:{projectId:'P',summary,requirements:[],functionalCases:[],defects:[],proposals:[],feedback:[],modules:[],errors:[],warnings:[],changes:[]},documents:{projectId:'P',documents:[]},loading:[]}
 const store={getSnapshot:()=>state,setViewFilter:(...args)=>calls.push(args),selectProject:async()=>{},setCaseTab:()=>{},setAutomationTab:()=>{},loadAssets:async()=>{},loadDocuments:async()=>{}}
 createRoot(document.querySelector('main')).render(<ProjectLifecycle store={store} state={state} navigate={x=>calls.push(x)}/>)
 const wait=ms=>new Promise(r=>setTimeout(r,ms)),visible=e=>!!e&&e.getClientRects().length>0;
 const hiddenFromKeyboard=e=>{e?.focus();return !!e&&document.activeElement!==e};
 const button=(t,scope=document)=>[...scope.querySelectorAll('button')].find(e=>e.textContent.trim().startsWith(t));
 async function run(){await wait(200);const d=document.querySelector('details[aria-label="详细资产统计"]'),w=document.querySelector('details[aria-label="接手与工作入口"]'),r=document.querySelector('[aria-label="风险与待处理"]'),next=document.querySelector('button[aria-label^="当前阶段下一步"]');
 const test={collapsed:!!d&&!d.open&&!!w&&!w.open,detailsHidden:hiddenFromKeyboard(button('功能用例',d))&&hiddenFromKeyboard(button('需求与产品设计',w)),next:visible(next),riskVisible:visible(r)&&r.textContent.includes(risk?'1 个缺陷未关闭':'当前没有待处理风险'),quiet:r.classList.contains('twb-overview-compact'),historyCompact:document.querySelector('[aria-label="最近变更"]').classList.contains('twb-overview-compact'),sizes:[]};
 for(const width of [320,390,768,1200]){const host=document.querySelector('main');host.style.width=width+'px';await wait(25);test.sizes.push(host.scrollWidth-host.clientWidth)}
 d.querySelector('summary').click();w.querySelector('summary').click();await wait(80);test.visibleAfter=visible(button('功能用例',d))&&visible(button('需求与产品设计'));button('功能用例',d).click();button('需求与产品设计').click();test.calls=calls;document.querySelector('#result').textContent=JSON.stringify(test)}
 run().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)}))
 `},bundle:true,platform:'browser',format:'iife',write:false})
 const css=await readFile(join(root,'packages/dev-workbench/src/client/styles.css'),'utf8'),html=join(home,'fixture.html')
 await writeFile(html,'<!doctype html><meta charset="utf-8"><style>'+css+'\nbody{margin:0}.twb-page{box-sizing:border-box;padding:0;max-width:none;height:800px}</style><main class="twb twb-page"></main><pre id="result"></pre><script>'+bundle.outputFiles[0].text+'</script>','utf8')
 const {stdout}=await promisify(execFile)(browser,['--headless','--disable-gpu','--disable-logging','--disable-extensions','--disable-background-networking','--virtual-time-budget=5000','--window-size=1400,1000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(html).href],{encoding:'utf8',timeout:30000,maxBuffer:4_000_000,windowsHide:true})
 const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy();const result=JSON.parse(raw!)
 expect(result,raw!).toMatchObject({collapsed:true,detailsHidden:true,next:true,riskVisible:true,quiet:!risk,historyCompact:true,visibleAfter:true,calls:['cases',['project-work',{query:'requirement-design'}],'home']})
 for(const overflow of result.sizes)expect(overflow).toBeLessThanOrEqual(1)
 }finally{await rm(home,{recursive:true,force:true,maxRetries:12,retryDelay:200})}
},40_000)
