import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..')
const browser=process.env.DSH_LAYOUT_BROWSER||(process.platform==='win32'?join(process.env['ProgramFiles(x86)']??'C:/Program Files (x86)','Microsoft/Edge/Application/msedge.exe'):'/usr/bin/chromium')
const run=promisify(execFile)
it.skipIf(!existsSync(browser))('loads requirement trace only when expanded and never promotes an old version or stale project',async()=>{
  const scratch=join(root,'..','tmp','workbench-issue-trace-218','scratch');await mkdir(scratch,{recursive:true})
  const home=await mkdtemp(join(scratch,'trace-'));const html=join(home,'fixture.html')
  try{
    const bundle=await build({stdin:{loader:'jsx',resolveDir:join(root,'packages/dev-workbench'),contents:`
      import React from 'react';import {createRoot} from 'react-dom/client';import {RequirementTracePanel} from './src/client/modules/RequirementTracePanel.tsx';
      let project='A',calls=[],opened=[];const row=p=>({ticketId:p+'-ticket',title:'Synthetic trace '+p+' '+('long-ticket-title-'.repeat(10)),status:'BLOCKED',verifiedVersions:[{versionId:'V1',evalId:'E1',assignmentId:'A1',recordedAt:'2026-12-24'}],reportedVersions:['V3'],acceptance:[{acId:'AC1',text:'criterion',status:'met'}],runs:[{reference:'R1',kind:'formal-task',status:'passed',acIds:['AC1'],versionBinding:'unknown'}],pullRequest:{number:7,branch:'sa/demo',base:'release/v1',state:'OPEN',versionBinding:'unknown'}});
      const store={getSnapshot:()=>({filters:{projectId:project}}),api:{requirementDeliveryTrace:(p,r)=>new Promise(resolve=>{calls.push([p,r]);setTimeout(()=>resolve({ok:true,value:{projectId:p,requirementId:r,total:1,tickets:[row(p)],assetDiagnosticsCount:2}}),p==='A'?80:40)})}};
      const versions=[{requirementVersionId:'V1',status:'superseded'},{requirementVersionId:'V2',status:'active'}];const root=createRoot(document.querySelector('main'));const render=(p,initiallyOpen=false)=>root.render(<RequirementTracePanel key={p} store={store} projectId={p} requirementId='REQ-1' versions={versions} initiallyOpen={initiallyOpen} onOpenTicket={id=>opened.push(id)}/>);render('A');
      const summary=()=>document.querySelector('summary');const text=()=>document.querySelector('main').innerText;const pick=()=>document.querySelector('select');
      const start=()=>{if(!summary()){setTimeout(start,20);return}const lazy=calls.length===0;summary().click();setTimeout(()=>{const old=text().includes('有其他版本需求登记，未核验所选版本')&&pick()?.value==='V2';const unknown=text().includes('版本归属未核验')&&text().includes('报告声明版本（非核验）');const diagnostics=text().includes('2 项资产诊断');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(pick(),'V1');pick().dispatchEvent(new Event('change',{bubbles:true}));setTimeout(()=>{const exact=text().includes('该版本需求登记已核验')&&text().includes('版本归属未核验');[...document.querySelectorAll('button')].find(e=>e.textContent.includes('A-ticket')).click();[...document.querySelectorAll('button')].find(e=>e.textContent==='刷新').click();setTimeout(()=>{project='B';render('B',true);setTimeout(()=>{setTimeout(()=>{const scoped=text().includes('B-ticket')&&!text().includes('A-ticket');const panel=document.querySelector('main>details');const ticket=[...panel.querySelectorAll('button')].find(e=>e.textContent.includes('B-ticket'));const bounds=panel.getBoundingClientRect(),button=ticket.getBoundingClientRect();const fits=panel.scrollWidth<=panel.clientWidth+1&&button.right<=bounds.right+1&&getComputedStyle(panel).display==='block';document.querySelector('#result').textContent=JSON.stringify({lazy,old,unknown,diagnostics,exact,scoped,fits,opened,calls});},180)},30)},15)},40)},160)};setTimeout(start,30);`},bundle:true,platform:'browser',format:'iife',write:false})
    const css=await readFile(join(root,'packages/dev-workbench/src/client/styles.css'),'utf8');await writeFile(html,'<!doctype html><meta charset="utf-8"><style>'+css+'</style><main class="twb twb-page" style="width:520px;max-width:520px"></main><pre id="result"></pre><script>'+bundle.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await run(browser,['--headless','--disable-gpu','--disable-logging','--disable-extensions','--disable-background-networking','--virtual-time-budget=1800','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(html).href],{encoding:'utf8',timeout:30000,maxBuffer:4000000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy()
    expect(JSON.parse(raw!)).toEqual({lazy:true,old:true,unknown:true,diagnostics:true,exact:true,scoped:true,fits:true,opened:['A-ticket'],calls:[['A','REQ-1'],['A','REQ-1'],['B','REQ-1']]})
  }finally{await rm(home,{recursive:true,force:true,maxRetries:5,retryDelay:100})}
},40_000)
