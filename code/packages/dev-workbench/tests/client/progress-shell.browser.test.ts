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

it.skipIf(!existsSync(browser))('switches panes at the real project progress shell width without a workspace page wrapper', async () => {
  const scratch = join(root, '..', 'tmp', 'workbench-progress-layout', 'scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'shell-'))
  try {
    const bundle = await build({ stdin: { loader: 'jsx', resolveDir: join(root, 'packages/dev-workbench'), contents: `
      import React from 'react'
      import {createRoot} from 'react-dom/client'
      import {WorkbenchModeShell} from './src/client/WorkbenchModeShell.tsx'
      import {ImmersiveProgress} from './src/superagent/client/ImmersiveProgress.tsx'
      const id = '3f2947de-9650-4a40-af45-97e30b62b12c'
      const work = { workId:id, title:'订单导出', status:'in_progress', projectLinks:[{projectId:'P',isPrimary:true}], mainControl:{sessionId:'sa-work-'+id, projectId:'P'} }
      const props = {
        api:{listWorkPage:async()=>({ok:true,value:{items:[work],total:1,hasMore:false}})},
        readWorkspace:async()=>({projects:[{id:'P',name:'订单中心'}],selectedProjectId:'P'}),
        readTickets:async()=>[{status:'REVIEW',links:[{kind:'work',id}]}],
        initialWorkId:id, workspaceProjectId:'P', preferredProject:()=> 'old', preferredWork:()=> 'previous', rememberProject:()=>{}, rememberWork:()=>{},
        renderBoard:()=> <div>验收标准</div>, manageWork:()=>{}, sessions:{}
      }
      const host = document.querySelector('main')
      createRoot(host).render(<WorkbenchModeShell mode={{subscribe:()=>()=>{},route:()=>'progress'}}
        renderProgress={()=> <ImmersiveProgress {...props}/>} />)
      const wait = () => new Promise(resolve=>setTimeout(resolve,80))
      const visible = el => !!el?.getClientRects().length
      const panes = () => ['list','board','chat'].filter(name=>visible(host.querySelector('.twb-progress-'+name)))
      const buttons = () => [...host.querySelectorAll('.twb-switcher button')].filter(visible)
      async function check(){
        for(let i=0;i<30 && !host.querySelector('.twb-progress-chat');i++) await wait()
        if(!host.textContent.includes('返回项目总览'))throw Error('missing project return')
        const rows = []
        for(const width of [1440,1024,740,390]){
          host.style.width = width+'px'
          await wait()
          if(width===1440){
            const toggle=host.querySelector('.twb-expand-chat')
            const chat=host.querySelector('.twb-progress-chat')
            toggle.click()
            await wait()
            if(panes().join()!=='list,chat'||chat.clientWidth<900) throw Error('workspace did not expand')
            toggle.click()
            await wait()
            if(host.querySelector('.twb-progress-chat')!==chat) throw Error('session remounted')
          }
          const actions = buttons()
          const views = []
          for(const button of actions){
            button.click()
            await wait()
            views.push(panes())
          }
          const body = host.querySelector('.twb-mode-body')
          rows.push({width,views,panes:panes(),overflow:body.scrollWidth>body.clientWidth+1})
        }
        document.querySelector('pre').textContent=JSON.stringify(rows)
      }
      check().catch(error=>document.querySelector('pre').textContent=String(error))
    ` }, bundle: true, platform: 'browser', format: 'iife', write: false })
    const styles = await Promise.all(['client', 'superagent/client'].map(name =>
      readFile(join(root, 'packages/dev-workbench/src', name, 'styles.css'), 'utf8')))
    const html = join(home, 'fixture.html')
    await writeFile(html, '<!doctype html><meta charset="utf-8"><style>'+styles.join('\n')+
      'main{height:760px}</style><main></main><pre id="result"></pre><script>'+bundle.outputFiles[0].text+'</script>')
    const { stdout } = await promisify(execFile)(browser, [
      '--headless', '--disable-gpu', '--disable-logging', '--disable-extensions', '--disable-background-networking',
      '--window-size=1500,900', '--virtual-time-budget=6000', '--user-data-dir='+join(home,'profile'),
      '--dump-dom', pathToFileURL(html).href,
    ], { encoding:'utf8', timeout:30000, maxBuffer:4_000_000, windowsHide:true })
    const raw = stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1]
    expect(JSON.parse(raw || 'null')).toEqual([
      {width:1440,views:[],panes:['list','board','chat'],overflow:false},
      {width:1024,views:[['list','board'],['list','chat']],panes:['list','chat'],overflow:false},
      ...[740,390].map(width=>({width,views:[['list'],['board'],['chat']],panes:['chat'],overflow:false})),
    ])
  } finally {
    await rm(home, { recursive:true, force:true, maxRetries:12, retryDelay:200 })
  }
}, 40_000)
