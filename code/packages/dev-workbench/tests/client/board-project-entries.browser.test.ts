import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { build } from 'esbuild'
import { expect, it } from 'vitest'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const browser = process.env.DSH_LAYOUT_BROWSER || (process.platform === 'win32' ? join(process.env['ProgramFiles(x86)'] ?? 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe') : '/usr/bin/chromium')

it.skipIf(!existsSync(browser))('keeps project-wide actions out of immersive Work without losing the manual-mode settings action', async () => {
  const scratch = join(root, '..', 'tmp', 'agy-flow-scope-check', 'scratch')
  await mkdir(scratch, {recursive:true}); const home = await mkdtemp(join(scratch, 'toolbar-'))
  try {
    const bundle = await build({stdin:{loader:'jsx', resolveDir:join(root, 'packages/dev-workbench'), contents:`
      import React from 'react'; import {createRoot} from 'react-dom/client';
      import {SuperagentBoard} from './src/superagent/client/BoardPanel.tsx';
      const project={id:'P',name:'Synthetic owner project',projectRoot:'/p'};
      let snap={projectId:'P',realtime:'polling',loading:false,creating:false,tickets:[],contextItems:[],workspace:{projects:[project],agents:[],selectedProjectId:'P',workspaceRoot:'/ws',maxConcurrentWorkers:1},workflow:{project,autonomy:'confirm',orchestratorSessionId:'orchestrator-P',tasks:[],revision:1},board:{project,autonomy:'confirm',tasks:[]}};
      const listeners=new Set(), calls={policy:0,refresh:0,run:0,conversation:[],autonomy:[]};
      const store={snapshot:()=>snap,subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn)},projectGuard:()=>()=>true,selectionGeneration:()=>1,canCreateScenarioTicket:()=>true,connect:()=>Promise.resolve(),attachSession:()=>Promise.resolve(),refresh:()=>{calls.refresh++;return Promise.resolve()},notify:()=>{},loadPolicy:()=>{calls.policy++;return Promise.resolve()},loadRunCenter:()=>{calls.run++;return Promise.resolve()},setAutonomy:next=>{calls.autonomy.push(next);return Promise.resolve()}};
      const services={openConversation:id=>calls.conversation.push(id),openBoardTab:()=>{}};
      const host=document.querySelector('main'), root=createRoot(host), render=immersive=>root.render(<SuperagentBoard store={store} services={services} sessionId="work-controller" immersive={immersive}/>);
      const tick=()=>new Promise(r=>setTimeout(r,60)), until=async f=>{for(let i=0;i<40;i++){if(f())return;await tick()}throw Error('fixture timeout')};
      const button=label=>[...host.querySelectorAll('button')].find(x=>x.textContent.trim()===label), byLabel=label=>host.querySelector('[aria-label="'+label+'"]');
      const projectControls=()=>['只读审计','新建场景任务','运行中心','＋ 写需求','团队运行设置','写一条需求'].map(label=>!!button(label));
      const policy=()=>host.querySelector('[role="dialog"][aria-label="团队运行设置"]');const runDialog=()=>host.querySelector('dialog[aria-label="运行中心"]');
      const emit=()=>listeners.forEach(fn=>fn());
      async function run(){
        render(false); await until(()=>button('只读审计')&&button('运行中心'));
        const out={standard:projectControls(),standardProject:!!byLabel('切换项目'),standardPolicyCount:host.querySelectorAll('button[aria-label="打开团队运行设置"]').length};
        button('运行中心').click(); await until(()=>runDialog()?.open);out.openedRun=!!runDialog()?.open&&calls.run>0;
        render(true);await tick();out.hiddenRun=!runDialog();out.immersive=projectControls();out.immersiveProject=!byLabel('切换项目');out.immersivePolicyCount=host.querySelectorAll('button[aria-label="打开团队运行设置"]').length;
        render(false);await tick();out.noRevivedRun=!runDialog();if(runDialog())runDialog().querySelector('button')?.click();await tick();
        render(true);await tick();out.keptRefresh=!!byLabel('刷新任务');out.keptController=!!byLabel('回到主控会话')&&!byLabel('回到主控会话').disabled;out.keptAutonomy=!!host.querySelector('.sa-autonomy');
        byLabel('回到主控会话').click();out.exactController=calls.conversation.at(-1)==='work-controller';
        snap={...snap,workflow:{...snap.workflow,autonomy:'manual'},board:{...snap.board,autonomy:'manual'}};emit();await tick();const before=calls.policy;host.querySelector('.sa-autonomy')?.click();await tick();out.manualPolicy=Boolean(policy())&&calls.policy===before+1;out.noAutoMutation=calls.autonomy.length===0;
        render(false);await tick();out.noStalePolicy=!policy();root.unmount();document.querySelector('#result').textContent=JSON.stringify(out);
      }run().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)}));
    `},bundle:true,platform:'browser',format:'iife',write:false})
    const html=join(home,'fixture.html');await writeFile(html,'<!doctype html><meta charset="utf-8"><main></main><pre id="result"></pre><script>'+bundle.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await promisify(execFile)(browser,['--headless','--disable-gpu','--disable-logging','--disable-extensions','--disable-background-networking','--virtual-time-budget=5000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(html).href],{encoding:'utf8',timeout:30000,maxBuffer:4000000,windowsHide:true})
    const result=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(result).toBeTruthy();expect(JSON.parse(result!)).toEqual({standard:[true,true,true,true,true,true],standardProject:true,standardPolicyCount:2,openedRun:true,hiddenRun:true,immersive:[false,false,false,false,false,false],immersiveProject:true,immersivePolicyCount:0,noRevivedRun:true,keptRefresh:true,keptController:true,keptAutonomy:true,exactController:true,manualPolicy:true,noAutoMutation:true,noStalePolicy:true})
  } finally { await rm(home,{recursive:true,force:true,maxRetries:12,retryDelay:200}) }
},40000)
