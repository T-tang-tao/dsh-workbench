import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { build } from 'esbuild'
import { expect, it } from 'vitest'

const browser = process.env.DSH_LAYOUT_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'

it.skipIf(!existsSync(browser))('submits the displayed decision from both real review surfaces without refreshing or falling back', async () => {
  const scratch = resolve('../tmp/269/scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'decision-'))
  try {
    const bundle = await build({ stdin: { loader: 'jsx', resolveDir: resolve('packages/dev-workbench'), contents: `
      import React from 'react'
      import {createRoot} from 'react-dom/client'
      import {TicketModal} from './src/superagent/client/TicketModal.tsx'
      import {SuperagentStore} from './src/superagent/client/store.ts'
      import {createAgentCenterService} from './src/superagent/client/agentCenter.ts'
      import {TicketOverviewTab} from './src/client/modules/agentCenter/drawer/TicketOverviewTab.tsx'
      const output = document.querySelector('pre')
      window.onerror = message => output.textContent = String(message)
      const calls = []
      const ticket = {ticketId:'T',projectId:'P',projectRoot:'/demo',status:'REVIEW',stage:'testing',revision:6,
        title:'验收',goal:'核对',links:[],acceptance:[],stages:[],plan:[],updatedAt:'2026-12-28'}
      const decisionContext = {...ticket,policyRevision:1,contextHash:'a'.repeat(64)}
      const detail = {ticket,decisionContext,reports:[],sessions:[],assignments:[],approvals:[],events:[],reviews:[],deliverables:[],messages:[],mandates:[]}
      const api = {decideTicketV2:async input=>{
        calls.push([input.ticketId,input.expectedRevision,input.contextHash,input.decision])
        return {ok:true,value:{ticket:{...ticket,revision:7},receipt:{decidedBy:'owner',...input,projectRoot:'/demo',projectId:'P',
          resultRevision:7,revisionBefore:6,stageBefore:'testing',resultStage:'testing',resultStatus:'REVIEW',decidedAt:'2026-12-28'}}}
      }}
      const store = new SuperagentStore(api)
      store.select = async()=>{}
      store.refreshSelection = async()=>{}
      store.update({selectedTicketId:'T',detail,projectId:'P'})
      const service = createAgentCenterService(api,store,{})
      const task = {ticket,nextAction:{kind:'none'},nodes:[],edges:[],attempts:[],events:[],stages:[]}
      const pod = {participants:[],attention:[],conflicts:[],progress:{},stages:[]}
      const tick = ()=>new Promise(resolve=>setTimeout(resolve,100))
      async function run(){
        for(const native of [true,false]){
          const node = document.createElement('div')
          document.body.append(node)
          const root = createRoot(node)
          root.render(native ? <TicketModal store={store} services={{}} ticketId="T" onClose={()=>{}}/> :
            <TicketOverviewTab detail={detail} task={task} pod={pod} isHistory={false}
              onDecide={(decision,note)=>service.decide(detail,decision,note)}/>)
          await tick()
          if(!node.textContent.includes(decisionContext.contextHash))throw Error('no digest: '+node.textContent.slice(0,80))
          const buttons = [...node.querySelectorAll('button')]
          if(!buttons.find(b=>b.textContent==='通过')?.disabled)throw Error('missing Eval must block PASS')
          if(!buttons.find(b=>b.textContent==='不通过')?.disabled)throw Error('reason gate')
          const button = buttons.find(b=>b.textContent.endsWith('复核'))
          button.click()
          button.click()
          await tick()
          root.unmount()
        }
        output.textContent = JSON.stringify(calls)
      }
      run().catch(e=>{if(!output.textContent)output.textContent=String(e)})
    ` }, bundle: true, platform: 'browser', format: 'iife', write: false })
    const file = join(home, 'index.html')
    await writeFile(file, '<!doctype html><meta charset="utf-8"><pre></pre><script>'+bundle.outputFiles[0].text+'</script>')
    const { stdout } = await promisify(execFile)(browser, ['--headless','--disable-gpu','--disable-background-networking',
      '--virtual-time-budget=7000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(file).href],
      { encoding:'utf8', timeout:30000, maxBuffer:12000000, windowsHide:true })
    const call = ['T',6,'a'.repeat(64),'NEEDS_REVIEW']
    expect(stdout.match(/<pre>(.*?)<\/pre>/)?.[1]).toBe(JSON.stringify([call,call]))
  } finally {
    await rm(home, {recursive:true,force:true,maxRetries:5,retryDelay:250})
  }
})
