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
it.skipIf(!existsSync(browser))('previews local contracts, separates agent scope from executable cases and never auto-starts',async()=>{
 const scratch=join(root,'..','tmp','automation-intake','scratch');await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'overview-'))
 try{
 const bundle=await build({stdin:{loader:'jsx',resolveDir:join(root,'packages/dev-workbench'),contents:`
 import React from 'react';import {createRoot} from 'react-dom/client';import {Automation} from './src/client/modules/Automation.tsx'
 const root=createRoot(document.querySelector('main'))
 const calls=[]
 const data={apis:[],apiCases:[],scenarios:[],errors:[],warnings:[]}
 const state={filters:{projectId:'P'},loading:[],automation:data,automationTab:'api'}
 const store={
  loadAutomation(){},editorDraft:(k,v)=>v,viewFilter:()=>({query:''}),setAutomationTab(t){state.automationTab=t;show()},
  clearOpenApiPreview(){},saveEditorDraft(){},importOpenApi(text,confirm){calls.push([text,confirm])},
  async selectCaseIds(ids){calls.push(ids);return true}
 }
 function show(){root.render(<Automation state={state} store={store} navigate={page=>calls.push(page)} onAgent={x=>calls.push(x.caseIds)}/>)}
 const wait=()=>new Promise(r=>setTimeout(r,100))
 async function click(label){
   const button=[...document.querySelectorAll('button')].find(b=>b.textContent.includes(label))
   if(!button)throw Error(label)
   button.click();await wait()
 }
 async function run(){
   show();await wait();await click('选择接口资料')
   const input=document.querySelector('input[type=file]')
   const transfer=new DataTransfer()
   transfer.items.add(new File(['openapi: 3.0.3'],'api.yaml'))
   input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}))
   await wait();await click('预览变更');await click('导入 OpenAPI')
   data.apis.push({id:'api',method:'GET',name:'查询',path:'/list',module:'库存'})
   data.apiCases=['ready','draft','disabled'].map(caseId=>({caseId,title:caseId,priority:'P1',module:'库存',apiId:'api',enabled:caseId!=='disabled',reviewed:caseId!=='draft'}))
   show();await wait();await click('让 Agent 补齐方案');await click('准备执行已评审')
   document.querySelector('#result').textContent=JSON.stringify(calls)
 }
 run().catch(e=>document.querySelector('#result').textContent=JSON.stringify(String(e)))
 `},bundle:true,platform:'browser',format:'iife',write:false})
 const css=await readFile(join(root,'packages/dev-workbench/src/client/styles.css'),'utf8'),html=join(home,'fixture.html')
 await writeFile(html,'<!doctype html><meta charset="utf-8"><style>'+css+'\nbody{margin:0}.twb-page{box-sizing:border-box;padding:0;max-width:none;height:800px}</style><main class="twb twb-page"></main><pre id="result"></pre><script>'+bundle.outputFiles[0].text+'</script>','utf8')
 const {stdout}=await promisify(execFile)(browser,['--headless','--disable-gpu','--disable-logging','--disable-extensions','--disable-background-networking','--virtual-time-budget=5000','--window-size=1400,1000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(html).href],{encoding:'utf8',timeout:30000,maxBuffer:4_000_000,windowsHide:true})
 const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1]
 expect(JSON.parse(raw||'null')).toEqual([['openapi: 3.0.3',false],['ready','draft','disabled'],['ready'],'execution'])
 }finally{await rm(home,{recursive:true,force:true,maxRetries:12,retryDelay:200})}
},40_000)
