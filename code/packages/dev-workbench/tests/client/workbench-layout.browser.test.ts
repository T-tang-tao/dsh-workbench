import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const possibleBrowser = process.env.DSH_LAYOUT_BROWSER || (process.platform === 'win32'
  ? join(process.env['ProgramFiles(x86)'] ?? 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe')
  : '/usr/bin/chromium')
const browser = existsSync(possibleBrowser) ? possibleBrowser : undefined
if (process.env.DSH_LAYOUT_BROWSER && !browser) throw new Error('DSH_LAYOUT_BROWSER does not name an existing executable')
const renderFile = promisify(execFile)

it.skipIf(!browser)('keeps editor and horizontally scrollable lists inside a narrow host container', async () => {
  const task = process.env.DSH_TASK_ID || 'workbench-layout'
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(task)) throw new Error('Invalid DSH_TASK_ID')
  const scratch = join(root, '..', 'tmp', task, 'scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'layout-'))
  const css = await readFile(join(root, 'packages/dev-workbench/src/client/styles.css'), 'utf8')
  const table = '<div class="twb-table-scroll" tabindex="0"><table style="min-width:780px"><tr><th>资产</th><th>证据</th></tr></table></div>'
  const fixture = width => `
    <div class="twb-viewport" style="width:${width}px">
      <main class="twb twb-page"><div class="twb-shell">
        <div class="twb-section-bar"><div class="twb-section-tabs"><button>研发</button></div>
          <div class="twb-section-meta"><div class="twb-project-menu">
            <button aria-expanded="true">项目管理</button>
            <div class="twb-project-menu-panel"><button>新建 / 接入项目</button></div>
          </div></div>
        </div>
        <div class="twb-prototype-overview-toolbar"><div class="twb-overview-refresh">
          <details class="twb-more" open><summary>More</summary><div class="twb-more-menu"><button>New project</button></div></details>
        </div></div>
        <section class="twb-card twb-scenario-composition">
          <div class="twb-section-head"><h2>场景组合</h2></div>
          <div class="twb-config-body"><label class="twb-config-scope">配置范围<select><option>当前项目</option></select></label>
            <fieldset class="twb-scenario-options"><legend>启用场景</legend><label>测试</label><label>发布</label></fieldset>
          </div>
        </section>
        <section class="twb-card"><div class="twb-section-head"><h2>需求</h2><div class="twb-inline-actions">
          <details class="twb-more" open><summary>更多</summary><div class="twb-more-menu"><button>模块管理</button></div></details>
        </div></div><div style="height:140px"></div></section>
        <div class="twb-project-dialog twb-req-form twb-proposal-revise-dialog" style="max-height:350px">
          <div class="twb-project-heading">编辑方案正文</div><div class="twb-req-fields twb-project-dialog-body"><div style="min-height:650px">表单内容</div></div>
          <div class="twb-project-actions"><button>取消</button><button>保存修订</button></div>
        </div>
        <section class="twb-env-layout"><aside class="twb-env-list">环境</aside><div class="twb-env-editor">HTTP</div></section>
        <section class="twb-editor-panel"><fieldset class="twb-editor-fields"><div class="twb-editor twb-editor-structured">
          <div class="twb-request-line"><select aria-label="请求方法"><option>GET</option></select><input aria-label="接口路径" value="/api/health" /></div>
        </div></fieldset></section>
        ${table}
        <div class="twb-project-digest-wrap" style="max-width:${width > 500 ? 285 : 230}px">
          <div class="twb-project-digest"><button>需求覆盖</button><button>功能用例</button><button>未关闭缺陷</button></div>
        </div>
        <form class="twb-work-plan-form"><fieldset class="twb-step-dependencies"><div class="twb-step-dependency-list">
          <label><input type="checkbox" /><span>1. 核对前置步骤</span></label>
        </div></fieldset></form>
      </div></main>
    </div>`
  const html = join(home, 'layout.html')
  await writeFile(html, `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>
    ${fixture(1024)}${fixture(480)}<pre id="layout-results"></pre>
    <script>
    const rows = [...document.querySelectorAll('.twb-page')].map(page => {
      const box = selector => page.querySelector(selector).getBoundingClientRect();
      const region = page.querySelector('.twb-table-scroll');
      const editor = box('.twb-editor-panel');
      const inputs = [...page.querySelectorAll('.twb-request-line :is(input, select)')];
      const tableFits = region.getBoundingClientRect().right <= page.getBoundingClientRect().right;
      return {
        environmentStacked: box('.twb-env-editor').top >= box('.twb-env-list').bottom,
        menuCanEscapeToolbar: getComputedStyle(page.querySelector('.twb-section-meta')).overflowY === 'visible'
          && box('.twb-project-menu-panel').bottom > box('.twb-section-meta').bottom
          && box('.twb-project-menu-panel').right <= page.getBoundingClientRect().right,
        overviewMenuAnchored: Math.abs(box('.twb-prototype-overview-toolbar .twb-more-menu').right - box('.twb-prototype-overview-toolbar summary').right) <= 2
          && box('.twb-prototype-overview-toolbar .twb-more-menu').top - box('.twb-prototype-overview-toolbar summary').bottom >= 0
          && box('.twb-prototype-overview-toolbar .twb-more-menu').top - box('.twb-prototype-overview-toolbar summary').bottom <= 10,
        sectionMenuAnchored: Math.abs(box('.twb-section-head .twb-more-menu').right - box('.twb-section-head .twb-more > summary').right) <= 2
          && box('.twb-section-head .twb-more-menu').top - box('.twb-section-head .twb-more > summary').bottom >= 0
          && box('.twb-section-head .twb-more-menu').top - box('.twb-section-head .twb-more > summary').bottom <= 10,
        proposalFooterVisible: box('.twb-proposal-revise-dialog .twb-project-actions').bottom <= box('.twb-proposal-revise-dialog').bottom
          && page.querySelector('.twb-proposal-revise-dialog .twb-project-dialog-body').scrollHeight > page.querySelector('.twb-proposal-revise-dialog .twb-project-dialog-body').clientHeight,
        settingsInset: box('.twb-config-scope').left - box('.twb-scenario-composition').left >= 12,
        settingsGroupsSpaced: box('.twb-scenario-options').top - box('.twb-config-scope').bottom >= 12,
        settingsFits: box('.twb-scenario-options').right <= box('.twb-scenario-composition').right,
        tableFits,
        tableScrolls: region.scrollWidth > region.clientWidth,
        digestRows: new Set([...page.querySelectorAll('.twb-project-digest button')].map(button => button.getBoundingClientRect().top)).size,
        editorContainsInputs: inputs.every(input => input.getBoundingClientRect().right <= editor.right),
        dependencyIsInline: getComputedStyle(page.querySelector('.twb-step-dependency-list label')).flexDirection === 'row'
          && box('.twb-step-dependency-list input').width < 30
      };
    });
    document.querySelector('#layout-results').textContent = JSON.stringify(rows);
    </script></body></html>`, 'utf8')
  const { stdout } = await renderFile(browser!, [
    '--headless', '--disable-gpu', '--disable-background-networking', '--disable-extensions',
    '--no-first-run', '--window-size=1400,1000', '--user-data-dir=' + join(home, 'profile'),
    '--dump-dom', pathToFileURL(html).href,
  ], { encoding: 'utf8', timeout: 20_000, maxBuffer: 4_000_000, windowsHide: true }).finally(() => rm(home, { recursive: true, force: true, maxRetries: 3 }))
  const result = stdout.match(/<pre id="layout-results">(.*?)<\/pre>/)?.[1]
  expect(result, 'Chromium should report the computed geometry').toBeTruthy()
  const [wide, narrow] = JSON.parse(result!)
  expect(wide.environmentStacked).toBe(false)
  expect(wide.menuCanEscapeToolbar).toBe(true)
  expect(wide.sectionMenuAnchored).toBe(true)
  expect(wide.overviewMenuAnchored).toBe(true)
  expect(wide.proposalFooterVisible).toBe(true)
  expect(wide.digestRows).toBe(1)
  expect([wide.settingsInset, wide.settingsGroupsSpaced, wide.settingsFits]).toEqual([true, true, true])
  expect(narrow).toEqual({
    environmentStacked: true, menuCanEscapeToolbar: true, sectionMenuAnchored: true, overviewMenuAnchored: true, proposalFooterVisible: true, settingsInset: true, settingsGroupsSpaced: true, settingsFits: true, tableFits: true, tableScrolls: true, digestRows: 3, editorContainsInputs: true, dependencyIsInline: true,
  })
}, 25_000)

it.skipIf(!browser)('opens the approved prototype links inside its own preview document', async () => {
  const scratch = join(root, '..', 'tmp', 'scenario-packages-202', 'scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'studio-preview-'))
  const target = join(home, 'fixture.html')
  const source = join(root, 'packages/dev-workbench/src/client/modules/designStudioMetadata.ts')
  const built = await build({ entryPoints: [source], platform: 'browser', bundle: true, format: 'iife', globalName: 'studio', write: false })
  try {
    await writeFile(target, '<!doctype html><pre id="studio-result"></pre><script>' + built.outputFiles[0].text +
      '</script><script>const pages=[{name:"One", path:"index.html", source:"<a href=\\"two.html\\">next</a><a href=\\"https://example.invalid\\">outside</a>"},' +
      '{name:"Two",path:"two.html",source:"<p>second page</p>"}];' +
      'const view = document.createElement("iframe");' +
      'view.srcdoc = studio.studioPrototypeHtml(document, "sample", pages, true);' +
      'const out = document.querySelector("#studio-result");' +
      'view.onload = () => { const d=view.contentDocument, link=d.querySelector("#page-1 a");' +
      'const localOnly=[...d.querySelectorAll("a")].every(a=>a.getAttribute("href").startsWith("about:srcdoc#page-"));' +
      'link?.click(); setTimeout(()=>{const second = view.contentDocument?.querySelector("#page-2");' +
      'out.textContent=JSON.stringify({localOnly,selected: view.contentWindow.location.hash==="#page-2",shown: !!second && view.contentWindow.getComputedStyle(second).display!=="none"});},50); };' +
      'document.body.append(view);</script>', 'utf8')
    const { stdout } = await renderFile(browser!, ['--headless', '--disable-gpu', '--disable-background-networking', '--disable-extensions',
      '--no-first-run', '--virtual-time-budget=1000', '--user-data-dir=' + join(home, 'profile'), '--dump-dom', pathToFileURL(target).href],
    { encoding: 'utf8', timeout: 20_000, maxBuffer: 4_000_000, windowsHide: true })
    const measured = stdout.match(/<pre id="studio-result">(.*?)<\/pre>/)?.[1]
    expect(measured, 'Chromium should report the preview navigation result').toBeTruthy()
    expect(JSON.parse(measured!)).toEqual({ localOnly: true, selected: true, shown: true })
  } finally { await rm(home, { recursive: true, force: true, maxRetries: 3 }) }
}, 25_000)

it.skipIf(!browser)('shows the team flow automatically, switches enabled scenes and opens node details without saving', async () => {
  const work = join(root, 'packages/dev-workbench')
  const scratch = join(root, '..', 'tmp', 'scenario-packages-202', 'scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'team-scene-flow-'))
  const target = join(home, 'fixture.html')
  const css = await readFile(join(work, 'src/client/styles.css'), 'utf8')
  try {
    const built = await build({
      stdin: { loader: 'jsx', resolveDir: work, contents: [
        "import React from 'react'; import {createRoot} from 'react-dom/client';",
        "import {ProjectScenarioTeam} from './src/client/modules/agentCenter/ProjectScenarioTeam.tsx';",
        "import {RuntimeOverviewCanvas} from './src/client/modules/agentCenter/RuntimeOverviewCanvas.tsx';",
        "const config={workspaceRoot:'QA',projectId:'P',workspaceRevision:1,projectRevision:2,workspaceRequestedIds:null,projectRequestedIds:['requirements','ui-design'],effectiveRequestedIds:['requirements','ui-design'],enabled:['requirements','ui-design'],inherited:false,diagnostics:[],scenarioVersions:[]};",
        "let reads=0,writes=0;",
        "const api={getScenarioComposition:async()=>({ok:true,value:config}),saveScenarioComposition:async()=>{writes++}};",
        "const service={team:async()=>({agents:[]}),catalog:async()=>[],previewComposition:async input=>{reads++;const id=input.scenarioEntry;return {config,kind:input.kind,primaryScenarioIds:[id],requiredScenarioIds:[id],diagnostics:[],resolution:'resolved',steps:[{stepId:id+'1',title:id+' step one',stage:'analysis',agentId:'agent-product',scenarioIds:[id]},{stepId:id+'2',title:id+' step two',stage:'plan',agentId:'agent-uiux',scenarioIds:[id],dependsOn:[id+'1']}]}}};",
        "createRoot(document.querySelector('main')).render(<ProjectScenarioTeam api={api} service={service} workspaceRoot='QA' projectId='P' available embedded onRules={()=>{}}/>);",
        "const project={id:'P',name:'QA 项目',projectRoot:'fixture'};const ticket={ticketId:'T',title:'待办的 QA 任务',status:'READY'};const task={ticket,flowLabel:'需求',nodes:[{nodeId:'n1',title:'分析阶段',kind:'stage',roleLabel:'产品',status:'READY'},{nodeId:'n2',title:'方案阶段',kind:'stage',roleLabel:'方案',status:'PENDING'}],edges:[{from:'n1',to:'n2',kind:'dispatch'}],nextAction:{label:'开始分析'},currentStageLabel:'分析'};const board={project,revision:1,updatedAt:'Q',tickets:[{ticket}]};",
        "let boardReads=0;createRoot(document.querySelector('#run')).render(<RuntimeOverviewCanvas rows={[{project,board}]} stale={false} onTicket={()=>{}} onSession={()=>{}} loadBoard={async()=>{boardReads++;return {...board,tasks:[task]}}}/>);",
        "const graph=()=>document.querySelector('[aria-label=\"Agent 团队画布\"]');const run=()=>document.querySelector('[aria-label=\"运行总览画布\"]');",
        "const clickRun=s=>[...run().querySelectorAll('button')].find(b=>b.querySelector('strong').textContent===s).click();",
        "const finishRuntime=(team)=>{const g=run(); const first=[...g.querySelectorAll('button strong')].map(n=>n.textContent);clickRun('QA 项目');setTimeout(()=>{clickRun('未启动');setTimeout(()=>{clickRun('待办的 QA 任务');setTimeout(()=>{clickRun('方案阶段');setTimeout(()=>{const result={first,edges:g.querySelectorAll('svg path').length,details:document.querySelector('[aria-label=\"所选运行详情\"] h3').textContent,boardReads,selectedVisible:(()=>{const n=g.querySelector('.is-selected').getBoundingClientRect(),p=g.getBoundingClientRect();return n.left>=p.left&&n.right<=p.right;})(),detailsBelow:document.querySelector('[aria-label=\"所选运行详情\"]').getBoundingClientRect().top>=g.getBoundingClientRect().bottom,animated:g.querySelectorAll('path.is-running').length};document.querySelector('#result').textContent=JSON.stringify({...team,runtime:result});},40)},60)},50)},80)};",
        "const take=()=>{const g=graph();const n=[...g.querySelectorAll('button.twb-team-node')];return {inset:document.querySelector('.twb-team-scene-toolbar').getBoundingClientRect().left-document.querySelector('[aria-label=\"工作流程\"]').getBoundingClientRect().left,n:n.map(i=>i.querySelector('strong').textContent),leftToRight:n[1].getBoundingClientRect().left>n[0].getBoundingClientRect().right,edge:g.querySelectorAll('path.twb-team-edge').length,scroll:g.scrollWidth>g.clientWidth};};",
        "const checkSettings=(done)=>{const find=(s)=>[...document.querySelectorAll('button')].find(b=>b.textContent===s);find('配置场景组合').click();setTimeout(()=>{const form=document.querySelector('[aria-label=\"场景组合\"]');const back=find('返回工作流程');if(!back){done({hasBack:false});return}form.querySelectorAll('input[type=checkbox]')[2].click();setTimeout(()=>{const scope=form.querySelector('select');scope.value='workspace';scope.dispatchEvent(new Event('change',{bubbles:true}));setTimeout(()=>{const scopeHeld=scope.value==='project'&&!!find('继续编辑');find('继续编辑').click();setTimeout(()=>{find('返回工作流程').click();setTimeout(()=>{const closeHeld=!!find('确认放弃')&&!!document.querySelector('[aria-label=\"场景组合\"]');find('确认放弃').click();setTimeout(()=>done({hasBack:true,scopeHeld,closeHeld,closed:!document.querySelector('[aria-label=\"场景组合\"]')}),50)},40)},35)},40)},40)},40)};",
        "const ready=()=>{if(!graph()){setTimeout(ready,30);return}const first=take();const s=document.querySelector('[aria-label=\"团队画布场景\"]');s.value='ui-design';s.dispatchEvent(new Event('change',{bubbles:true}));setTimeout(()=>{const second=take();graph().querySelectorAll('button.twb-team-node')[1].click();setTimeout(()=>{const details=document.querySelector('[aria-label=\"场景与步骤详情\"] h3').textContent;const hasEditForm=!!document.querySelector('[aria-label=\"场景组合\"]');checkSettings(settings=>finishRuntime({first,second,details,reads,writes,options:[...s.options].map(o=>o.value),hasEditForm,settings}));},50)},70);};",
        "setTimeout(ready,30);",
      ].join('\n') },
      platform: 'browser', bundle: true, format: 'iife', write: false,
    })
    await writeFile(target, '<!doctype html><meta charset="utf-8"><style>' + css + '</style><div style="width:460px" class="twb-viewport"><main class="twb"></main><div id="run" class="twb"></div></div><pre id="result"></pre><script>' + built.outputFiles[0].text + '</script>', 'utf8')
    const { stdout } = await renderFile(browser!, ['--headless', '--disable-gpu', '--disable-background-networking', '--disable-extensions', '--virtual-time-budget=2500', '--user-data-dir=' + join(home, 'profile'), '--dump-dom', pathToFileURL(target).href],
      { encoding: 'utf8', timeout: 20_000, maxBuffer: 4_000_000, windowsHide: true })
    const measured = stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1]
    expect(measured, 'Chromium should report the interactive flow result').toBeTruthy()
    const result = JSON.parse(measured!)
    expect(result).toMatchObject({
      first: { inset: 15, n: ['requirements step one', 'requirements step two'], leftToRight: true, edge: 1, scroll: true },
      second: { n: ['ui-design step one', 'ui-design step two'], leftToRight: true, edge: 1, scroll: true },
      details: 'ui-design step two', reads: 2, writes: 0, options: ['requirements', 'ui-design'], hasEditForm: false,
      settings: { hasBack: true, scopeHeld: true, closeHeld: true, closed: true },
      runtime: { first: ['工作区','QA 项目'], edges: 5, details: '方案阶段', boardReads: 1, selectedVisible: true, detailsBelow: true, animated: 0 },
    })
  } finally { await rm(home, { recursive: true, force: true, maxRetries: 3 }) }
}, 25_000)

it.skipIf(!browser)('never syncs Issues with an unsaved repository selection', async () => {
  const work = join(root, 'packages/dev-workbench')
  const scratch = join(root, '..', 'tmp', 'scenario-packages-202', 'scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'issues-settings-'))
  const target = join(home, 'fixture.html')
  try {
    const built = await build({
      stdin: { loader: 'jsx', resolveDir: work, contents: [
        "import React from 'react'; import {createRoot} from 'react-dom/client';",
        "import {Feedback} from './src/client/modules/Feedback.tsx';",
        "let settings={mode:'manual',intervalMinutes:30,labels:[],repository:'qa/old'}, calls=[], reads=0, saves=0, protectedOnError=false;",
        "const view=()=>({ok:true,value:{settings,repositorySource:'configured',imported:0,skipped:0}});",
        "const store={getSnapshot:()=>({filters:{projectId:'qa-project'},loading:[]}),viewFilter:()=>({query:'',module:'',status:'',priority:''}),loadAssets:async()=>{},api:{issuesSettings:async()=>{if(++reads===1)throw Error('offline');return view()},setIssuesSettings:async({projectId,...next})=>{saves++;settings=next;return view()},syncIssues:async(id)=>{calls.push([id,settings.repository]);return view()}}};",
        "createRoot(document.querySelector('main')).render(<Feedback store={store} state={{filters:{projectId:'qa-project'},loading:[]}} onAgent={()=>{throw Error('unexpected dispatch')}}/>);",
        "const action=label=>[...document.querySelectorAll('.twb-issues-github button')].find(b=>b.textContent===label);",
        "const field=()=>document.querySelector('[aria-label=\"GitHub 仓库\"]');",
        "const ready=()=>{const retry=action('重新读取设置');if(retry&&reads===1){protectedOnError=field().disabled&&action('保存设置').disabled&&action('立即同步').disabled&&!document.querySelector('.twb-issues-github-meta');action('保存设置').click();action('立即同步').click();retry.click()}if(field()?.value!=='qa/old'){setTimeout(ready,25);return}document.querySelector('details.twb-issues-github').open=true;",
        "const initial=!action('立即同步').disabled;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field(),'qa/new');field().dispatchEvent(new Event('input',{bubbles:true}));",
        "setTimeout(()=>{const blocked=action('立即同步').disabled;action('立即同步').click();setTimeout(()=>{action('保存设置').click();setTimeout(()=>{const savedEnabled=!action('立即同步').disabled;action('立即同步').click();setTimeout(()=>{document.querySelector('#result').textContent=JSON.stringify({initial,blocked,savedEnabled,calls,protectedOnError,reads,saves});},50)},85)},65)},60);};setTimeout(ready,30);",
      ].join('\n') },
      platform: 'browser', bundle: true, format: 'iife', write: false,
    })
    await writeFile(target, '<!doctype html><meta charset="utf-8"><main></main><pre id="result"></pre><script>' + built.outputFiles[0].text + '</script>', 'utf8')
    const { stdout } = await renderFile(browser!, ['--headless', '--disable-gpu', '--disable-background-networking', '--disable-extensions', '--virtual-time-budget=2000', '--user-data-dir=' + join(home, 'profile'), '--dump-dom', pathToFileURL(target).href], { encoding: 'utf8', timeout: 20_000, maxBuffer: 4_000_000, windowsHide: true })
    const measured = stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1]
    expect(measured, 'Chromium should report the simulated save and sync attempts').toBeTruthy()
    expect(JSON.parse(measured!)).toEqual({ initial: true, blocked: true, savedEnabled: true, protectedOnError: true, reads: 2, saves: 1, calls: [['qa-project', 'qa/new']] })
  } finally { await rm(home, { recursive: true, force: true, maxRetries: 3 }) }
}, 25_000)


it.skipIf(!browser)('keeps workspace header and context controls from colliding at 520/720/1100 actual content widths', async () => {
  const scratch = join(root,'..','tmp','workbench-layout-230','scratch')
  await mkdir(scratch,{recursive:true})
  const home = await mkdtemp(join(scratch,'nav-'))
  const css = await readFile(join(root,'packages/dev-workbench/src/client/styles.css'),'utf8')
  const primary = ['概览','我的工作','版本','需求','文档','研发','测试','Git 管理'].map((text,index)=>`<button role="tab" aria-selected="${index===0}">${text}</button>`).join('')
  const controls = `<div class="twb-page-project-context"><label class="twb-project-select"><span>当前项目</span><select aria-label="当前项目"><option>一个较长的项目名称用于测试</option></select></label><div class="twb-project-menu"><button>新建 / 接入项目</button></div></div><label class="twb-scenario-select">研发场景<select><option>全部场景</option></select></label><button>刷新</button>`
  const fixture = (width:number) => `<div class="twb-viewport" style="width:${width}px"><main class="twb twb-page"><div class="twb-shell">
    <header class="twb-header twb-workspace-page-header twb-inline-workspace-tabs"><h1 class="twb-overview-sr-title">项目总览</h1><nav class="twb-primary-nav"><div class="twb-nav-scroll"><div class="twb-nav-tabs">${primary}</div></div></nav><div class="twb-header-actions">${controls}</div></header>
    <div class="twb-section-bar"><div class="twb-section-tabs"><button aria-selected="true">功能用例</button><button>自动化</button><button>执行记录</button></div><div class="twb-section-meta"><label class="twb-project-select"><span>当前项目</span><select><option>项目 A</option></select></label><label class="twb-environment-select"><span>当前环境</span><select><option>测试环境</option></select></label><button class="twb-nav-end">环境管理</button></div></div>
    <section class="twb-card" style="height:100px">内容</section></div></main></div>`
  const html=join(home,'nav.html')
  await writeFile(html,`<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>${[520,720,1100].map(fixture).join('')}<pre id="nav-results"></pre><script>
    const rows=[...document.querySelectorAll('.twb-page')].map(p=>{const h=p.querySelector('.twb-header'),b=p.querySelector('.twb-section-bar');const box=e=>e.getBoundingClientRect();const controls=[...p.querySelectorAll('.twb-header-actions button,.twb-header-actions select,.twb-section-meta button,.twb-section-meta select')];const headerBox=box(h),barBox=box(b),pageBox=box(p);const headerOverflow=Math.max(0,...[...h.querySelectorAll('.twb-header-actions button,.twb-header-actions select,.twb-primary-nav')].map(e=>box(e).bottom-headerBox.bottom));const sectionOverflow=Math.max(0,...[...b.querySelectorAll('.twb-section-meta button,.twb-section-meta select')].map(e=>box(e).bottom-barBox.bottom));return {headerOverflow,sectionOverflow,overlap:Math.max(0,headerBox.bottom-barBox.top),controlsReachable:controls.every(e=>box(e).width>0&&box(e).left>=pageBox.left-1&&box(e).right<=pageBox.right+1),pageOverflow:p.scrollWidth-p.clientWidth,offenders:[...p.querySelectorAll('*')].filter(e=>{const r=box(e),s=getComputedStyle(e);return r.right>pageBox.right+1||(s.overflowX==='visible'&&e.scrollWidth>e.clientWidth+1)}).map(e=>({cls:e.className||e.tagName,right:box(e).right-pageBox.right,scroll:e.scrollWidth,client:e.clientWidth,overflow:getComputedStyle(e).overflowX})).slice(0,15)};});document.querySelector('#nav-results').textContent=JSON.stringify(rows);
    </script></body></html>`,'utf8')
  const {stdout}=await renderFile(browser!,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--no-first-run','--window-size=1400,1000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(html).href],{encoding:'utf8',timeout:20_000,maxBuffer:4_000_000,windowsHide:true}).finally(()=>rm(home,{recursive:true,force:true,maxRetries:3}))
  const raw=stdout.match(/<pre id="nav-results">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy()
  const rows=JSON.parse(raw!)
  for(const [index,row] of rows.entries()){
    expect(row.headerOverflow,`header overflow at ${[520,720,1100][index]}`).toBeLessThanOrEqual(1)
    expect(row.sectionOverflow).toBeLessThanOrEqual(1)
    expect(row.overlap).toBeLessThanOrEqual(1)
    expect(row.controlsReachable).toBe(true)
    expect(row.pageOverflow, `page overflow at ${[520,720,1100][index]}: ${JSON.stringify(row.offenders)}`).toBeLessThanOrEqual(1)
  }
},25000)


it.skipIf(!browser)('searches only the current authorized project, discards late results and supports keyboard opening and Escape focus', async () => {
  const work = join(root,'packages/dev-workbench'), scratch=join(root,'..','tmp','workbench-search-233','scratch')
  await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'search-'));const target=join(home,'fixture.html')
  try {
    const built=await build({stdin:{loader:'jsx',resolveDir:work,contents:[
      "import React from 'react';import {createRoot} from 'react-dom/client';import {TopWorkSearch} from './src/client/TopWorkSearch.tsx';",
      "let opened=[],queries=[];const row=(id,p)=>({workId:id,title:'同名工作 '+id,status:'draft',projectLinks:[{projectId:p}]});",
      "const api={listWorkPage:request=>new Promise(resolve=>{queries.push(request);setTimeout(()=>resolve({ok:true,value:{items:[row(request.projectId+'-1',request.projectId),row(request.projectId+'-2',request.projectId)],total:2,hasMore:false}}),request.projectId==='A'?700:40)})};",
      "const root=createRoot(document.querySelector('main'));const render=p=>root.render(<TopWorkSearch api={api} projectId={p} projectName={'项目 '+p} onOpenWork={id=>opened.push(id)}/>);render('A');",
      "const trigger=()=>document.querySelector('[aria-label=\"搜索当前项目工作任务\"]');const input=()=>document.querySelector('[aria-label=\"按工作名称或编号搜索\"]');const set=v=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input(),v);input().dispatchEvent(new Event('input',{bubbles:true}));};",
      "const key=k=>input().dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true,cancelable:true}));",
      "const start=()=>{if(!trigger()){setTimeout(start,20);return}trigger().click();setTimeout(()=>{set('old');setTimeout(()=>{render('B');setTimeout(()=>set('同名'),35);setTimeout(()=>{const rows=[...document.querySelectorAll('[role=option]')].map(e=>e.textContent);key('ArrowDown');key('Enter');setTimeout(()=>{trigger().click();setTimeout(()=>{key('Escape');setTimeout(()=>{document.querySelector('#result').textContent=JSON.stringify({rows,opened,queries,restored:document.activeElement===trigger()});},50)},60)},60)},850)},300)},50)};setTimeout(start,30);",
    ].join('\n')},platform:'browser',bundle:true,format:'iife',write:false})
    await writeFile(target,'<!doctype html><meta charset="utf-8"><main></main><pre id="result"></pre><script>'+built.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await renderFile(browser!,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--virtual-time-budget=3000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(target).href],{encoding:'utf8',timeout:20000,maxBuffer:4000000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy();const result=JSON.parse(raw!)
    expect(result.rows).toHaveLength(2);expect(result.rows.every((row:string)=>row.includes('B-'))).toBe(true)
    expect(result.opened).toEqual(['B-2']);expect(result.restored).toBe(true)
    expect(result.queries).toContainEqual({projectId:'A',query:'old',queryMode:'title-id',limit:20})
    expect(result.queries).toContainEqual({projectId:'B',query:'同名',queryMode:'title-id',limit:20})
  }finally{await rm(home,{recursive:true,force:true,maxRetries:3})}
},25000)

it.skipIf(!browser)('drills project acceptance counts into exact tickets and rejects an old project board after switch', async () => {
  const work=join(root,'packages/dev-workbench'),scratch=join(root,'..','tmp','workbench-overview-232','scratch')
  await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'overview-'));const target=join(home,'fixture.html')
  try {
    const built=await build({stdin:{loader:'jsx',resolveDir:work,contents:[
      "import React from 'react';import {createRoot} from 'react-dom/client';import {CurrentProjectOverview} from './src/client/modules/CurrentProjectOverview.tsx';",
      "let opened=[];const row=(p,id,status,stage='delivery')=>({ticket:{projectId:p,ticketId:p+'-'+id,title:p+'-'+id,status,stage,priority:'P1',acceptance:[{status:'met'}]}});const board=(p)=>({project:{id:p},stats:{total:4},tickets:[row(p,'accepted','COMPLETED'),row(p,'pending','REVIEW'),row(p,'blocked','FAILED'),row(p,'cancelled','CANCELLED')],updatedAt:'2026-12-24T00:00:00Z'});",
      "const root=createRoot(document.querySelector('main'));const render=(p,board,loading=false)=>root.render(<CurrentProjectOverview key={p} projectId={p} name={'Project '+p} board={board} loading={loading} readError={false} onOpen={id=>opened.push(id)}/>);render('A',board('A'));",
      "const buttons=()=>[...document.querySelectorAll('.twb-project-metrics button')];const rows=()=>[...document.querySelectorAll('.twb-review-rows button')].map(e=>e.textContent);const clickRow=()=>document.querySelector('.twb-review-rows button').click();",
      "const start=()=>{if(!buttons().length){setTimeout(start,20);return}const blocked=rows();clickRow();buttons()[2].click();setTimeout(()=>{const pending=rows();clickRow();render('B',board('A'),true);setTimeout(()=>{const stale=document.querySelector('main').textContent;render('B',board('B'));setTimeout(()=>{const fresh=rows();clickRow();document.querySelector('#result').textContent=JSON.stringify({blocked,pending,stale,fresh,opened});},50)},50)},50)};setTimeout(start,30);",
    ].join('\n')},platform:'browser',bundle:true,format:'iife',write:false})
    const css=await readFile(join(root,'packages/dev-workbench/src/client/styles.css'),'utf8')
    await writeFile(target,'<!doctype html><meta charset="utf-8"><style>'+css+'</style><main class="twb"></main><pre id="result"></pre><script>'+built.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await renderFile(browser!,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--virtual-time-budget=1700','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(target).href],{encoding:'utf8',timeout:20000,maxBuffer:4000000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy();const result=JSON.parse(raw!)
    expect(result.blocked).toHaveLength(1);expect(result.blocked[0]).toContain('A-blocked')
    expect(result.pending).toHaveLength(1);expect(result.pending[0]).toContain('A-pending')
    expect(result.stale).toContain('Project B');expect(result.stale).not.toContain('A-')
    expect(result.fresh).toHaveLength(1);expect(result.fresh[0]).toContain('B-blocked')
    expect(result.opened).toEqual(['A-blocked','A-pending','B-blocked'])
  }finally{await rm(home,{recursive:true,force:true,maxRetries:3})}
},25000)

it.skipIf(!browser)('traps focus only in an active dialog, skips hidden and disabled controls and restores the trigger', async () => {
  const work=join(root,'packages/dev-workbench'),scratch=join(root,'..','tmp','workbench-dialog-217','scratch')
  await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'focus-'));const target=join(home,'fixture.html')
  try {
    const built=await build({stdin:{loader:'jsx',resolveDir:work,contents:[
      "import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {useDialogFocus,dialogKeys} from './src/client/ui.tsx';",
      "function Fixture(){const [open,setOpen]=useState(false);const ref=useDialogFocus(open);return <><button id='trigger' onClick={()=>setOpen(true)}>Open</button><button id='outside'>Outside</button>{open&&<form ref={ref} tabIndex={-1} role='dialog' aria-modal='true' onKeyDown={dialogKeys(ref,()=>setOpen(false))}><button type='button' id='close'>Close</button><input id='initial' data-dialog-initial-focus/><input id='hidden' hidden/><button id='disabled' disabled>Disabled</button><button type='button' id='last'>Last</button><button type='button' id='hiddenEnd' style={{display:'none'}}>Hidden</button></form>}</>}",
      "createRoot(document.querySelector('main')).render(<Fixture/>);const id=()=>document.activeElement.id;const el=id=>document.getElementById(id);const key=(k,shiftKey=false)=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:k,shiftKey,bubbles:true,cancelable:true}));",
      "const start=()=>{if(!el('trigger')){setTimeout(start,20);return}el('trigger').focus();el('trigger').click();setTimeout(()=>{const initial=id();el('last').focus();const forward=key('Tab');const afterLast=id();el('close').focus();const back=key('Tab',true);const afterFirst=id();key('Escape');setTimeout(()=>{document.querySelector('#result').textContent=JSON.stringify({initial,forward,afterLast,back,afterFirst,restored:id(),closed:!document.querySelector('[role=dialog]')});},50)},50)};setTimeout(start,30);",
    ].join('\n')},platform:'browser',bundle:true,format:'iife',write:false})
    await writeFile(target,'<!doctype html><meta charset="utf-8"><main></main><pre id="result"></pre><script>'+built.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await renderFile(browser!,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--virtual-time-budget=1700','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(target).href],{encoding:'utf8',timeout:20000,maxBuffer:4000000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy();const result=JSON.parse(raw!)
    expect(result).toEqual({initial:'initial',forward:false,afterLast:'close',back:false,afterFirst:'last',restored:'trigger',closed:true})
  }finally{await rm(home,{recursive:true,force:true,maxRetries:3})}
},25000)

it.skipIf(!browser)('keeps a docked ticket drawer nonmodal and traps keyboard only when the host narrows', async () => {
  const work=join(root,'packages/dev-workbench'),scratch=join(root,'..','tmp','workbench-drawer-217','scratch')
  await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'drawer-'));const target=join(home,'fixture.html')
  try {
    const built=await build({stdin:{loader:'jsx',resolveDir:work,contents:[
      "import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {TicketDetailDrawer} from './src/client/modules/agentCenter/TicketDetailDrawer.tsx';import {dialogFocusable} from './src/client/ui.tsx';",
      "const noop=()=>{};function Fixture(){const [open,setOpen]=useState(false);return <div className='twb-ac-with-drawer'><button id='trigger' onClick={()=>setOpen(true)}>Open ticket</button>{open&&<TicketDetailDrawer tab='overview' onTab={noop} onClose={()=>setOpen(false)} isHistory={false} detailLoading={true} onOpenSession={noop} onAction={noop} onRetry={noop} onStartReview={noop} onDecide={noop} onApprove={noop} onRefresh={noop} onReadOnlyHistory={noop}/>}</div>}",
      "createRoot(document.querySelector('main')).render(<Fixture/>);const drawer=()=>document.querySelector('.twb-ac-drawer');const trigger=()=>document.getElementById('trigger');const key=k=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true,cancelable:true}));",
      "const start=()=>{if(!trigger()){setTimeout(start,20);return}trigger().focus();trigger().click();setTimeout(()=>{const d=drawer();const docked=d.getAttribute('aria-modal');const initial=document.activeElement===d.querySelector('.twb-ac-drawer-close');dialogFocusable(d).at(-1).focus();const dockedTab=key('Tab');document.querySelector('main').style.width='700px';window.dispatchEvent(new Event('resize'));setTimeout(()=>{const modal=d.getAttribute('aria-modal');const controls=dialogFocusable(d);controls.at(-1).focus();const overlayTab=key('Tab');const loop=document.activeElement===controls[0];const shade=!!document.querySelector('.twb-ac-drawer-shade');key('Escape');setTimeout(()=>{document.querySelector('#result').textContent=JSON.stringify({docked,initial,dockedTab,modal,overlayTab,loop,shade,restored:document.activeElement===trigger(),closed:!drawer()});},50)},90)},90)};setTimeout(start,30);",
    ].join('\n')},platform:'browser',bundle:true,format:'iife',write:false})
    const css=await readFile(join(root,'packages/dev-workbench/src/client/styles.css'),'utf8')
    await writeFile(target,'<!doctype html><meta charset="utf-8"><style>'+css+'</style><main class="twb twb-page" style="width:1300px"></main><pre id="result"></pre><script>'+built.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await renderFile(browser!,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--window-size=1500,900','--virtual-time-budget=2000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(target).href],{encoding:'utf8',timeout:20000,maxBuffer:4000000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy();const result=JSON.parse(raw!)
    expect(result).toEqual({docked:null,initial:true,dockedTab:true,modal:'true',overlayTab:false,loop:true,shade:true,restored:true,closed:true})
  }finally{await rm(home,{recursive:true,force:true,maxRetries:3})}
},25000)

it.skipIf(!browser)('opens Work creation by keyboard, focuses the title and returns to the exact trigger on Escape', async () => {
  const work=join(root,'packages/dev-workbench'),scratch=join(root,'..','tmp','workbench-work-dialog-217','scratch')
  await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'workdialog-'));const target=join(home,'fixture.html')
  try {
    const built=await build({stdin:{loader:'jsx',resolveDir:work,contents:[
      "import React from 'react';import {createRoot} from 'react-dom/client';import {WorkCenter} from './src/client/WorkCenter.tsx';import {dialogFocusable} from './src/client/ui.tsx';",
      "const api={listWorkPage:async()=>({ok:true,value:{items:[],total:0,hasMore:false}})};createRoot(document.querySelector('main')).render(<WorkCenter api={api} workspaceRoot='fixture-only'/>);",
      "const trigger=()=>[...document.querySelectorAll('button')].find(e=>e.textContent==='创建第一个工作任务');const form=()=>document.querySelector('[aria-labelledby=twb-work-create-title]');const key=(k,shiftKey=false)=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:k,shiftKey,bubbles:true,cancelable:true}));",
      "const start=()=>{if(!trigger()){setTimeout(start,20);return}trigger().focus();trigger().click();setTimeout(()=>{const initial=document.activeElement===form().querySelector('input');const focusable=dialogFocusable(form());focusable.at(-1).focus();const trapped=!key('Tab')&&document.activeElement===focusable[0];key('Escape');setTimeout(()=>{document.querySelector('#result').textContent=JSON.stringify({initial,trapped,restored:document.activeElement===trigger(),closed:!form()});},60)},70)};setTimeout(start,30);",
    ].join('\n')},platform:'browser',bundle:true,format:'iife',write:false})
    const css=await readFile(join(root,'packages/dev-workbench/src/client/styles.css'),'utf8')
    await writeFile(target,'<!doctype html><meta charset="utf-8"><style>'+css+'</style><main class="twb twb-page"></main><pre id="result"></pre><script>'+built.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await renderFile(browser!,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--window-size=1200,800','--virtual-time-budget=2200','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(target).href],{encoding:'utf8',timeout:20000,maxBuffer:4000000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy();expect(JSON.parse(raw!)).toEqual({initial:true,trapped:true,restored:true,closed:true})
  }finally{await rm(home,{recursive:true,force:true,maxRetries:3})}
},25000)

it.skipIf(!browser)('requires explicit stop and replacement confirmation before submitting a handoff from the drawer', async () => {
  const work=join(root,'packages/dev-workbench'),scratch=join(root,'..','tmp','workbench-handoff-168','scratch')
  await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'handoff-'));const target=join(home,'fixture.html')
  try {
    const built=await build({stdin:{loader:'jsx',resolveDir:work,contents:[
      "import React from 'react';import {createRoot} from 'react-dom/client';import {VersionHandoffPanel} from './src/client/modules/agentCenter/drawer/VersionHandoffPanel.tsx';",
      "let calls=[];const ticket={ticketId:'SA-FIX',status:'BLOCKED',revision:7,versionHandoff:{state:'pending',checkpoint:'a'.repeat(40),previousWriter:'old',receivingHost:'new',requestedAt:'2026-12-24T00:00:00Z',previousWriterStoppedByHuman:true}};createRoot(document.querySelector('main')).render(<VersionHandoffPanel ticket={ticket} readOnly={false} busy={false} onConfirm={input=>calls.push(input)}/>);",
      "const form=()=>document.querySelector('form');const submit=()=>form().querySelector('button[type=submit]');const checks=()=>[...form().querySelectorAll('input[type=checkbox]')];const set=(v)=>{const el=form().querySelector('[aria-label=\"远端检查点 SHA\"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}));};",
      "const start=()=>{if(!form()){setTimeout(start,20);return}const initial=submit().disabled;set('b'.repeat(40));setTimeout(()=>{const replaced=checks().length===2;checks()[0].click();setTimeout(()=>{const stillBlocked=submit().disabled;checks()[1].click();setTimeout(()=>{const enabled=!submit().disabled;submit().click();setTimeout(()=>{document.querySelector('#result').textContent=JSON.stringify({initial,replaced,stillBlocked,enabled,calls});},40)},40)},40)},40)};setTimeout(start,30);",
    ].join('\n')},platform:'browser',bundle:true,format:'iife',write:false})
    const css=await readFile(join(root,'packages/dev-workbench/src/client/styles.css'),'utf8')
    await writeFile(target,'<!doctype html><meta charset="utf-8"><style>'+css+'</style><main class="twb" style="width:400px"></main><pre id="result"></pre><script>'+built.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await renderFile(browser!,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--virtual-time-budget=1500','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(target).href],{encoding:'utf8',timeout:20000,maxBuffer:4000000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy()
    expect(JSON.parse(raw!)).toEqual({initial:true,replaced:true,stillBlocked:true,enabled:true,calls:[{ticketId:'SA-FIX',expectedRevision:7,checkpoint:'b'.repeat(40),previousWriter:'old',receivingHost:'new',previousWriterStopped:true,replacePending:true}]})
  }finally{await rm(home,{recursive:true,force:true,maxRetries:3})}
},25000)

it.skipIf(!browser)('keeps real-length requirement and case IDs selectable without squeezing titles or pushing the page horizontally', async () => {
  const task = process.env.DSH_TASK_ID || 'workbench-long-asset-ids'
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(task)) throw new Error('Invalid DSH_TASK_ID')
  const scratch = join(root, '..', 'tmp', task, 'scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'long-id-'))
  const css = await readFile(join(root, 'packages/dev-workbench/src/client/styles.css'), 'utf8')
  const req = 'SMOKELONG-' + 'VERY-LONG-REQUIREMENT-DOMAIN-'.repeat(5) + '001'
  const cid = 'smokelong_demo_' + 'long_functional_case_identifier_'.repeat(5) + '01'
  const fixture = (width: number) => `<div style="width:${width}px"><main class="twb twb-page"><div class="twb-shell"><section class="twb-card">
    <div class="twb-object-list"><details class="twb-object" open><summary><div class="twb-object-heading"><strong>Long ID functional title</strong><small>demo</small></div><div class="twb-flags"><span class="twb-badge twb-tone-amber">待评审</span><span class="twb-badge twb-tone-blue">需求 ${req}</span><span class="twb-badge">P1</span></div></summary>
      <div class="twb-object-body"><details class="twb-identity" open><summary>用例信息</summary><code>${cid}</code></details>
      <div class="twb-ac-list"><div><span>验收要求</span><code>${req}</code><small>${cid}</small></div></div>
      <pre><code>line 1&#10;  line 2</code></pre><div class="twb-trace-list"><div class="twb-trace-row"><div><strong>功能用例</strong><code>${cid}</code><p>测试步骤</p></div><div><p>已有实现 <code>${req}</code></p></div></div></div></div></details></div>
      <details class="twb-req-history" open><summary>最近变更（1）</summary><div class="twb-req-history-list"><div class="twb-req-history-row"><span>2026-12-24</span><code>${req}</code><span>新建</span><span>保留可读变更摘要</span></div></div></details>
      <div class="twb-table-scroll"><table style="min-width:760px"><tr><th>编号</th><th>结果</th></tr><tr><td><code>${cid}</code></td><td>真实值</td></tr></table></div>
    </section></div></main></div>`
  const html = join(home, 'long-ids.html')
  try {
    await writeFile(html, `<!doctype html><meta charset="utf-8"><style>${css}</style>${[1100, 520, 420].map(fixture).join('')}<pre id="long-results"></pre><script>
    const rows=[...document.querySelectorAll('.twb-page')].map(p=>{const obj=p.querySelector('.twb-object'),heading=obj.querySelector('.twb-object-heading strong'),id=obj.querySelector('.twb-identity code'),history=p.querySelector('.twb-req-history-row'),table=p.querySelector('.twb-table-scroll'),region=p.getBoundingClientRect();const range=document.createRange(),selection=window.getSelection();range.selectNodeContents(id);selection.removeAllRanges();selection.addRange(range);const selectable=selection.toString()===id.textContent&&getComputedStyle(id).userSelect!=='none';selection.removeAllRanges();return {width:Math.round(region.width),pageOverflow:p.scrollWidth-p.clientWidth,objectOverflow:obj.scrollWidth-obj.clientWidth,historyOverflow:history.scrollWidth-history.clientWidth,historyTracks:getComputedStyle(history).gridTemplateColumns.split(" ").length,acTracks:getComputedStyle(obj.querySelector(".twb-ac-list > div")).gridTemplateColumns.split(" ").length,titleWidth:Math.round(heading.getBoundingClientRect().width),selectable,preSpace:getComputedStyle(obj.querySelector("pre code")).whiteSpace,idFits:id.getBoundingClientRect().right<=obj.getBoundingClientRect().right+1,tableFits:table.getBoundingClientRect().right<=region.right+1,tableScroll:table.scrollWidth-table.clientWidth}});document.querySelector('#long-results').textContent=JSON.stringify(rows);
    </script>`, 'utf8')
    const { stdout } = await renderFile(browser!, ['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--no-first-run','--window-size=1400,1000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(html).href], { encoding: 'utf8', timeout: 20_000, maxBuffer: 4_000_000, windowsHide: true })
    const raw = stdout.match(/<pre id="long-results">(.*?)<\/pre>/)?.[1]
    expect(raw).toBeTruthy()
    const rows = JSON.parse(raw!)
    for (const row of rows) {
      expect(row.pageOverflow, JSON.stringify(row)).toBeLessThanOrEqual(1)
      expect(row.objectOverflow, JSON.stringify(row)).toBeLessThanOrEqual(1)
      expect(row.historyOverflow, JSON.stringify(row)).toBeLessThanOrEqual(1)
      expect(row.titleWidth, JSON.stringify(row)).toBeGreaterThanOrEqual(90)
      expect(row.idFits).toBe(true)
      expect(row.selectable).toBe(true)
      expect(['pre','pre-wrap','break-spaces']).toContain(row.preSpace)
      expect(row.tableFits).toBe(true)
    }
    expect([rows[1].historyTracks, rows[2].historyTracks]).toEqual([2, 2])
    expect([rows[1].acTracks, rows[2].acTracks]).toEqual([1, 1])
    expect(rows[2].tableScroll).toBeGreaterThan(0)
    expect(rows[1].tableScroll).toBeGreaterThan(0)
  } finally { await rm(home, { recursive: true, force: true, maxRetries: 3 }) }
}, 25_000)

it.skipIf(!browser)('keeps first-run configuration keyboard focus inside and Escape dismisses without saving', async () => {
  const work=join(root,'packages/dev-workbench'),scratch=join(root,'..','tmp','workbench-first-run-201','scratch')
  await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'focus-'));const target=join(home,'fixture.html')
  try {
    const built=await build({stdin:{loader:'jsx',resolveDir:work,contents:[
      "import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {FirstRunSetup} from './src/client/modules/ConnectionSettings.tsx';import {dialogFocusable} from './src/client/ui.tsx';",
      "const snap={status:'ready',writable:true,value:{workspaceRoot:'D:/synthetic/project',pythonExecutable:'python'},revision:7};let writes=0,disposition=null;const form={getSnapshot:()=>snap,subscribe:()=>()=>{},mutate:async()=>{writes++;return true}};",
      "function Fixture(){const [open,setOpen]=useState(false);return <><button id='trigger' onClick={()=>setOpen(true)}>Open</button><button id='outside'>Outside</button>{open&&<FirstRunSetup form={form} onDone={saved=>{disposition=saved;setOpen(false)}}/>}</>}",
      "createRoot(document.querySelector('main')).render(<Fixture/>);const d=()=>document.querySelector('.twb-first-run-dialog');const el=id=>document.getElementById(id);const key=(k,shiftKey=false)=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:k,shiftKey,bubbles:true,cancelable:true}));",
      "const start=()=>{if(!el('trigger')){setTimeout(start,20);return}el('trigger').focus();el('trigger').click();setTimeout(()=>{const modal=d();const controls=dialogFocusable(modal);const initial=modal.contains(document.activeElement);controls.at(-1).focus();const forward=key('Tab');const wrapForward=document.activeElement===controls[0];controls[0].focus();const back=key('Tab',true);const wrapBack=document.activeElement===controls.at(-1);controls[0].focus();key('Escape');setTimeout(()=>{document.querySelector('#result').textContent=JSON.stringify({initial,forward,wrapForward,back,wrapBack,closed:!d(),restored:document.activeElement===el('trigger'),disposition,writes});},50)},90)};setTimeout(start,30);",
    ].join('\n')},platform:'browser',bundle:true,format:'iife',write:false})
    const css=await readFile(join(root,'packages/dev-workbench/src/client/styles.css'),'utf8')
    await writeFile(target,'<!doctype html><meta charset="utf-8"><style>'+css+'</style><main class="twb"></main><pre id="result"></pre><script>'+built.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await renderFile(browser!,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--virtual-time-budget=1700','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(target).href],{encoding:'utf8',timeout:20000,maxBuffer:4000000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy()
    expect(JSON.parse(raw!)).toEqual({initial:true,forward:false,wrapForward:true,back:false,wrapBack:true,closed:true,restored:true,disposition:false,writes:0})
  }finally{await rm(home,{recursive:true,force:true,maxRetries:3})}
},25000)

it.skipIf(!browser)('enters the empty project canvas directly from the Agent Center overview without opening a ticket or session', async () => {
  const scratch = join(root, '..', 'tmp', 'workbench-project-entry', 'scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'entry-'))
  const work = join(root, 'packages/dev-workbench')
  const target = join(home, 'fixture.html')
  try {
    const built = await build({
      stdin: { loader: 'jsx', resolveDir: work, contents: [
        "import React from 'react';import {createRoot} from 'react-dom/client';",
        "import {AgentCenterHome} from './src/client/modules/agentCenter/AgentCenterHome.tsx';",
        "const projects=[{id:'empty',name:'Empty project',projectRoot:'fixture/empty'},{id:'other',name:'Other project',projectRoot:'fixture/other'}];const reads=[],mutations=[];",
        "const board=p=>({project:p,autonomy:'confirm',tickets:[],tasks:[],stats:{total:0,running:0,queued:0,review:0,blocked:0,paused:0,completed:0,attention:0},health:{workers:0,maxWorkers:1,queue:0,effectsPending:0,effectsFailed:0},revision:1,updatedAt:'2026-12-24T00:00:00Z',orchestratorSessionId:''});",
        "const service={boards:async()=>projects.map(project=>({project,board:board(project)})),board:async id=>{reads.push(id);return board(projects.find(p=>p.id===id))},ticket:async id=>{mutations.push('ticket:'+id);throw Error('unexpected ticket')},openOrchestrator:async id=>{mutations.push('session:'+id)},action:async id=>{mutations.push('action:'+id)}};",
        "const store={consumeAgentCenterTarget:()=>undefined,fail:message=>mutations.push(message)};createRoot(document.querySelector('main')).render(<AgentCenterHome store={store} state={{filters:{projectId:'other'},workspace:{workspaceRoot:'fixture',configured:true}}} navigate={()=>{}} services={{agentCenter:service,uiWorkspace:{openSession:id=>mutations.push('session:'+id)}}}/>);",
        "const selector=()=>document.querySelector('select[aria-label=\"Agent 中心项目\"]');const label=()=>document.querySelector('section[aria-label=\"项目身份\"] h2')?.textContent;const btn=t=>[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===t);const out=document.querySelector('#result');",
        "const ready=()=>{if(!btn('项目画布')){setTimeout(ready,25);return}const sel=selector();if(!sel){out.textContent=JSON.stringify({selector:false});return}const before={options:[...sel.options].map(o=>o.value),readCount:reads.length,canvasDisabled:btn('项目画布').disabled};sel.value='empty';sel.dispatchEvent(new Event('change',{bubbles:true}));setTimeout(()=>{const selected={label:label(),value:selector()?.value,canvasEnabled:!btn('项目画布').disabled,runCenterEnabled:!btn('运行中心').disabled,scenariosEnabled:!btn('场景与团队').disabled};out.textContent=JSON.stringify({selector:true,before,selected,reads,mutations});},150)};setTimeout(ready,30);",
      ].join('\n') },
      platform: 'browser', bundle: true, format: 'iife', write: false,
    })
    await writeFile(target, '<!doctype html><meta charset="utf-8"><main></main><pre id="result"></pre><script>' + built.outputFiles[0].text + '</script>', 'utf8')
    const { stdout } = await renderFile(browser!, ['--headless', '--disable-gpu', '--disable-background-networking', '--disable-extensions', '--virtual-time-budget=2000', '--user-data-dir=' + join(home, 'profile'), '--dump-dom', pathToFileURL(target).href], { encoding: 'utf8', timeout: 20_000, maxBuffer: 4_000_000, windowsHide: true })
    const measured = stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1]
    expect(measured).toBeTruthy()
    expect(JSON.parse(measured!)).toEqual({ selector: true, before: { options: ['', 'empty', 'other'], readCount: 0, canvasDisabled: true }, selected: { label: 'Empty project', value: 'empty', canvasEnabled: true, runCenterEnabled: true, scenariosEnabled: true }, reads: ['empty'], mutations: [] })
  } finally { await rm(home, { recursive: true, force: true, maxRetries: 3 }) }
}, 25_000)
it.skipIf(!browser)('reveals the exact member profile when navigating from an extension planned association', async () => {
  const work=join(root,'packages/dev-workbench'),scratch=join(root,'..','tmp','workbench-extension-profile','scratch')
  await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'profile-'));const target=join(home,'fixture.html')
  try {
    const built=await build({stdin:{loader:'jsx',resolveDir:work,contents:[
      "import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {Extensions} from './src/client/modules/Extensions.tsx';import {TeamPolicy} from './src/client/modules/TeamPolicy.tsx';",
      "const agents=[{agentId:'agent-architect',name:'Architect',description:'',domain:'development',tags:[],assignable:true,enabled:true,runtimeStatus:'unknown',preset:'development-engineer'},{agentId:'agent-developer',name:'Developer',description:'',domain:'development',tags:[],assignable:true,enabled:true,runtimeStatus:'unknown',preset:'development-engineer'}];const extension={agentId:'agent-architect',preset:'development-engineer',skills:[{id:'skill:test',kind:'skill',name:'Test skill',status:'unknown',source:'skills'}],plugins:[],tools:[],coverage:{skills:'complete',plugins:'unknown',tools:'unknown'}};",
      "let target;const associations=[],mutations=[];const store={api:{},viewFilter:()=>({query:''}),openTeamAgent:id=>{target=id;associations.push(id)},consumeTeamAgentTarget:()=>{const id=target;target=undefined;return id},getSnapshot:()=>({assets:{}}),loadAssets:async()=>mutations.push('assets')};const service={team:async()=>({agents,extensions:[extension],capabilities:{},maxConcurrentWorkers:1}),prompts:async()=>({}),catalog:async()=>[],action:async()=>mutations.push('action'),openOrchestrator:async()=>mutations.push('session')};const services={agentCenter:service};const state={filters:{projectId:''},assets:{},workspace:{workspaceRoot:'',projects:[],configured:false}};",
      "const App=()=>{const [page,navigate]=useState('capabilities');const props={store,state,services,navigate};return page==='capabilities'?<Extensions {...props}/>:<TeamPolicy {...props}/>};createRoot(document.querySelector('main')).render(<App/>);",
      "const start=()=>{const link=document.querySelector('.twb-ext-usedby button');if(!link){setTimeout(start,25);return}link.click();setTimeout(()=>{const p=document.querySelector('.twb-team-profile');const d=p?.closest('details');const h=p?.querySelector('h2');const tab=p?.querySelector('[role=tab]');const r=tab?.getBoundingClientRect();const hit=r&&document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);const proof={selected:!!h&&h.textContent.includes('Architect'),open:!!d?.open,visible:!!hit&&(hit===tab||tab.contains(hit)),focused:document.activeElement===tab};d?.querySelector('summary').click();document.querySelector('[aria-label=\"重新读取团队\"]')?.click();setTimeout(()=>{document.querySelector('#result').textContent=JSON.stringify({...proof,staysClosed:!d?.open,associations,mutations});},120);},350)};setTimeout(start,25);",
    ].join('\n')},platform:'browser',bundle:true,format:'iife',write:false})
    const css=await readFile(join(root,'packages/dev-workbench/src/client/styles.css'),'utf8')
    await writeFile(target,'<!doctype html><meta charset="utf-8"><style>'+css+'\nmain{height:520px;overflow:auto;width:900px}</style><main class="twb twb-page"></main><pre id="result"></pre><script>'+built.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await renderFile(browser!,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--window-size=1100,700','--virtual-time-budget=2200','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(target).href],{encoding:'utf8',timeout:20000,maxBuffer:4000000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy()
    expect(JSON.parse(raw!)).toEqual({selected:true,open:true,visible:true,focused:true,staysClosed:true,associations:['agent-architect'],mutations:[]})
  }finally{await rm(home,{recursive:true,force:true,maxRetries:3})}
},25000)
it.skipIf(!browser)('keeps every ticket drawer tab physically clickable above tall artifact evidence at narrow and desktop widths', async () => {
  const scratch=join(root,'..','tmp','workbench-drawer-tab-overlap','scratch')
  await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'drawer-tabs-'));const target=join(home,'fixture.html')
  try {
    const css=await readFile(join(root,'packages/dev-workbench/src/client/styles.css'),'utf8')
    const child='<!doctype html><meta charset="utf-8"><style>'+css+'</style><main class="twb twb-page"><aside class="twb-ac-drawer" role="dialog"><header class="twb-ac-drawer-head"><div><span>需求详情</span><h2>隔离待办清单 Demo 支持标记待办已完成（重复操作幂等）</h2><p>SA-20261224-001 · 已暂停</p></div><button class="twb-ac-drawer-close" aria-label="关闭需求详情">×</button></header><div class="twb-ac-drawer-tabs" role="tablist">'+['总览','执行流程','成员','交付物','事件'].map(t=>'<button role="tab">'+t+'</button>').join('')+'</div><div class="twb-ac-drawer-body" role="tabpanel"><section style="min-height:8610px"><p>Evidence record</p></section></div></aside></main>'
    const js=`const widths=[1098,720,420];const all=[];const check=(f,w)=>{const d=f.contentDocument,body=d.querySelector('.twb-ac-drawer-body'),nav=d.querySelector('.twb-ac-drawer-tabs'),tabs=[...nav.querySelectorAll('button')],close=d.querySelector('.twb-ac-drawer-close');const hit=b=>{b.scrollIntoView({block:'nearest',inline:'nearest'});const r=b.getBoundingClientRect(),e=d.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return !!e&&(e===b||b.contains(e))};const before=tabs.map(hit);const y=nav.getBoundingClientRect().y;body.scrollTop=500;const scrolled=body.scrollTop>=500,stable=nav.getBoundingClientRect().y===y;const after=tabs.map(hit);return {width:w,before,after,scrolled,stable,close:hit(close),bodyIndependent:body.scrollHeight>body.clientHeight,nonoverlap:nav.getBoundingClientRect().bottom<=body.getBoundingClientRect().top+1}};let i=0;function next(){if(i===widths.length){document.querySelector('#result').textContent=JSON.stringify(all);return}const w=widths[i++],f=document.createElement('iframe');f.style.cssText='width:'+w+'px;height:600px;border:0';f.onload=()=>{all.push(check(f,w));f.remove();next()};f.srcdoc=${JSON.stringify(child)};document.body.append(f)}next();`
    await writeFile(target,'<!doctype html><meta charset="utf-8"><pre id="result"></pre><script>'+js+'</script>','utf8')
    const {stdout}=await renderFile(browser!,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--window-size=1300,800','--virtual-time-budget=2400','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(target).href],{encoding:'utf8',timeout:20000,maxBuffer:4000000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy()
    expect(JSON.parse(raw!)).toEqual([1098,720,420].map(width=>({width,before:[true,true,true,true,true],after:[true,true,true,true,true],scrolled:true,stable:true,close:true,bodyIndependent:true,nonoverlap:true})))
  }finally{await rm(home,{recursive:true,force:true,maxRetries:3})}
},25000)
it.skipIf(!browser)('reads native tool metadata on demand and pages matched results without opening a session',async()=>{
  const work=join(root,'packages/dev-workbench'),scratch=join(root,'..','tmp','workbench-native-tool-audit','scratch')
  await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'audit-'));const target=join(home,'fixture.html')
  try{
    const built=await build({stdin:{loader:'jsx',resolveDir:work,contents:[
      "import React from 'react';import {createRoot} from 'react-dom/client';import {TicketExecutionEvidence} from './src/client/modules/agentCenter/drawer/TicketExecutionEvidence.tsx';",
      "const sessions=['s1','s2','active'].map((id,i)=>({sessionId:id,ticketId:'t',assignmentId:'a',agentId:'agent',preset:'p',startedAt:'2026-12-2'+(9-i),status:id==='active'?'RUNNING':'SUCCEEDED',metrics:{toolCalls:26}}));const detail={ticket:{ticketId:'t',projectId:'p'},sessions,assignments:[{assignmentId:'a',ticketId:'t'}],reports:[],reviews:[],deliverables:[]};const reads=[];const audit=async(t,s)=>{reads.push([t,s]);if(s==='s2')throw Error('C:/secret');return {sessionId:s,state:'complete',metricsCalls:26,observedCalls:26,rows:Array.from({length:26},(_,i)=>({tool:'tool_'+i,callSeq:i*2,resultSeq:i*2+1,outcome:i===0?'error':'returned'}))}};createRoot(document.querySelector('main')).render(<TicketExecutionEvidence detail={detail} onToolAudit={audit}/>);",
      "const start=()=>{const groups=[...document.querySelectorAll('.twb-native-tool-audit')];if(groups.length!==2){setTimeout(start,20);return}const before=reads.length;groups[0].querySelector('button').click();setTimeout(()=>{const result=groups[0].querySelector('[data-audit-state]');const first=result.querySelectorAll('li').length;const errors=result.textContent.includes('错误返回 1');[...result.querySelectorAll('button')].find(b=>b.textContent==='下一页').click();setTimeout(()=>{const second=result.querySelectorAll('li').length;groups[1].querySelector('button').click();setTimeout(()=>{document.querySelector('#result').textContent=JSON.stringify({before,first,second,errors,state:result.dataset.auditState,reads,failed:!!groups[1].querySelector('[role=alert]'),raw:document.querySelector('main').innerText.includes('C:/secret')});},30)},30)},50)};setTimeout(start,30);",
    ].join('\n')},platform:'browser',bundle:true,format:'iife',write:false})
    await writeFile(target,'<!doctype html><meta charset="utf-8"><main></main><pre id="result"></pre><script>'+built.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await renderFile(browser!,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--virtual-time-budget=2000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(target).href],{encoding:'utf8',timeout:20000,maxBuffer:4000000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy();expect(JSON.parse(raw!)).toEqual({before:0,first:20,second:6,errors:true,state:'complete',reads:[['t','s1'],['t','s2']],failed:true,raw:false})
  }finally{await rm(home,{recursive:true,force:true,maxRetries:3})}
},25000)
it.skipIf(!browser)('distinguishes linked ticket plan from Work plan and refreshes a changed ticket without stale counts',async()=>{
  const work=join(root,'packages/dev-workbench'),scratch=join(root,'..','tmp','workbench-linked-plan','scratch')
  await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'plan-'));const target=join(home,'fixture.html')
  try {
    const built=await build({stdin:{loader:'jsx',resolveDir:work,contents:[
      "import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {WorkPlanSection} from './src/client/WorkPlanSection.tsx';",
      "const work={workId:'w',goal:'Goal',revision:1,plans:[],steps:[],planDecisions:[]};const plan=(revision,matchKind)=>({legacyPlanId:'legacy-plan:t',ticketId:'t',projectId:'p',title:'Linked Ticket',ticketRevision:revision,ticketStatus:'PAUSED',currentStage:'requirements',matchKind,steps:[{legacyStepId:'step-2',order:1,title:'Req',status:'RUNNING',role:'execute'}],stages:[{name:'requirements',status:'RUNNING'}],acceptance:[]});let calls=0,resolveNext;const api={listWorkLegacyPlans:async()=>++calls===1?{ok:true,value:[plan(19,'work_link')]}:new Promise(r=>resolveNext=r)};const App=()=>{const [refreshToken,setRefresh]=useState(0);return <><button id='refresh' onClick={()=>setRefresh(x=>x+1)}>Refresh</button><WorkPlanSection api={api} work={work} readOnly={false} onWorkUpdated={()=>{}} refreshToken={refreshToken}/></>};createRoot(document.querySelector('main')).render(<App/>);",
      "const start=()=>{const d=document.querySelector('.twb-work-legacy-plans');if(!d||!d.textContent.includes('v19')){setTimeout(start,20);return}d.querySelector('summary').click();const first={label:d.querySelector('summary').textContent,source:d.innerText.includes('直接关联'),paused:d.innerText.includes('已暂停'),step:d.innerText.includes('step-2'),stale:d.innerText.includes('任务单已暂停')};document.querySelector('#refresh').click();setTimeout(()=>{const loading=document.querySelector('.twb-work-legacy-plans');const unknown=loading?.querySelector('summary')?.textContent.includes('未上报'),oldVisible=loading?.innerText.includes('v19');if(resolveNext)resolveNext({ok:true,value:[plan(20,'shared_origin')]});setTimeout(()=>{const current=document.querySelector('.twb-work-legacy-plans');document.querySelector('#result').textContent=JSON.stringify({first,unknown,oldVisible,updated:current?.textContent.includes('v20'),shared:current?.textContent.includes('共享来源参考'),calls});},80)},50)};setTimeout(start,20);",
    ].join('\n')},platform:'browser',bundle:true,format:'iife',write:false})
    await writeFile(target,'<!doctype html><meta charset="utf-8"><main></main><pre id="result"></pre><script>'+built.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await renderFile(browser!,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--virtual-time-budget=2000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(target).href],{encoding:'utf8',timeout:20000,maxBuffer:4000000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy()
    expect(JSON.parse(raw!)).toEqual({first:{label:'关联任务单计划（只读 · 1）',source:true,paused:true,step:true,stale:true},unknown:true,oldVisible:false,updated:true,shared:true,calls:2})
  }finally{await rm(home,{recursive:true,force:true,maxRetries:3})}
},25000)
it.skipIf(!browser)('gates document intake on trimmed title and body before allowing any handoff',async()=>{
  const work=join(root,'packages/dev-workbench'),scratch=join(root,'..','tmp','workbench-intake-validation','scratch')
  await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'intake-'));const target=join(home,'fixture.html')
  try {
    const built=await build({stdin:{loader:'jsx',resolveDir:work,contents:[
      "import React from 'react';import {createRoot} from 'react-dom/client';import {RequirementIntakeDialog} from './src/client/modules/RequirementIntakeDialog.tsx';",
      "const handoffs=[];let closed=0;createRoot(document.querySelector('main')).render(<RequirementIntakeDialog onAgent={x=>handoffs.push(x)} onClose={()=>closed++} release={{releaseId:'R1',releaseName:'Release 1'}}/>);",
      "const dialog=()=>document.querySelector('[role=dialog]');const button=()=>dialog().querySelector('.twb-primary');const set=(el,v)=>{Object.getOwnPropertyDescriptor(el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}));};const delay=()=>new Promise(r=>setTimeout(r,30));",
      "const start=async()=>{if(!dialog()){setTimeout(start,20);return}const title=dialog().querySelector('input'),body=dialog().querySelector('textarea');const empty=button().disabled;set(title,'   ');set(body,'  '+ 'x'.repeat(20)+'  ');await delay();const whitespace=button().disabled;button().click();await delay();const blocked=handoffs.length===0&&closed===0;set(title,'  valid title  ');set(body,'  '+ 'x'.repeat(19)+'  ');await delay();const short=button().disabled;set(body,'  '+ 'x'.repeat(20)+'  ');await delay();const ready=!button().disabled;button().click();await delay();document.querySelector('#result').textContent=JSON.stringify({empty,whitespace,blocked,short,ready,closed,calls:handoffs.length,release:handoffs[0]?.releaseId,title:handoffs[0]?.documentIntake?.title,body:handoffs[0]?.documentIntake?.content});};setTimeout(start,20);",
    ].join('\n')},platform:'browser',bundle:true,format:'iife',write:false})
    await writeFile(target,'<!doctype html><meta charset="utf-8"><main></main><pre id="result"></pre><script>'+built.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await renderFile(browser!,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--virtual-time-budget=2000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(target).href],{encoding:'utf8',timeout:20000,maxBuffer:4000000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy()
    expect(JSON.parse(raw!)).toEqual({empty:true,whitespace:true,blocked:true,short:true,ready:true,closed:1,calls:1,release:'R1',title:'valid title',body:'x'.repeat(20)})
  }finally{await rm(home,{recursive:true,force:true,maxRetries:3})}
},25000)

it.skipIf(!browser)('uses current authoritative completion gate and requires explicit reason before completing a Work', async () => {
  const work=join(root,'packages/dev-workbench'),scratch=join(root,'..','tmp','workbench-completion-222','scratch')
  await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'completion-'));const target=join(home,'fixture.html')
  try {
    const built=await build({stdin:{loader:'jsx',resolveDir:work,contents:[
      "import React from 'react';import {createRoot} from 'react-dom/client';import {WorkCenter} from './src/client/WorkCenter.tsx';",
      "const id='00000000-0000-4000-8000-000000000001',at='2026-12-24T00:00:00Z';const work={workId:id,title:'Completion test',goal:'Completion test',description:'',status:'in_progress',priority:'normal',origin:{kind:'manual'},projectLinks:[],projectLinkHistory:[],plans:[],steps:[],planDecisions:[],runs:[],artifacts:[],artifactDecisions:[],artifactPromotions:[],createdBy:'user',createdAt:at,updatedAt:at,revision:5,statusHistory:[],labels:[]};",
      "let n=0,calls=[];const ok=value=>({ok:true,value}),api=new Proxy({getWork:async()=>ok(work),listWorkPage:async()=>ok({items:[],total:0,hasMore:false,executionLinks:[]}),workspace:async()=>ok({projects:[]}),listWorkRunsPage:async()=>ok({items:[],total:0,hasMore:false}),getUiDesignCapabilities:async()=>ok(undefined),getWorkCompletionGate:async()=>{n++;if(n===2)throw Error('fixture offline');return ok({workId:id,workRevision:n===3?4:5,canComplete:n!==1,blockers:n===1?[{code:'WORK_COMPLETION_PLAN_REQUIRED',message:'Work has no Plan to complete'}]:[],evaluatedAt:at})},transitionWork:async req=>{calls.push(req);throw Error('fixture revision conflict')}},{get:(o,k)=>o[k]??(async()=>ok([]))});",
      "createRoot(document.querySelector('main')).render(<WorkCenter api={api} initialWorkId={id} workspaceRoot='completion-fixture'/>);",
      "const sleep=ms=>new Promise(r=>setTimeout(r,ms)),button=label=>[...document.querySelectorAll('.twb-work-lifecycle button')].find(x=>x.textContent.trim()===label),complete=()=>button('完成工作任务'),refresh=()=>button('重新检查完成条件'),section=()=>document.querySelector('.twb-work-lifecycle'),setText=el=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'verified fixture reason');el.dispatchEvent(new Event('input',{bubbles:true}))};",
      "async function switchSections() {",
      "  const buttons = [...document.querySelectorAll('[aria-label=工作详情分区] button')]",
      "  const plan = document.querySelector('[role=region][aria-label=计划]')",
      "  if (buttons.map(b=>b.textContent).join('/') !== '计划/运行/成果/设计' || !plan || plan.hidden) return false",
      "  for (const button of buttons) {",
      "    button.click(); await sleep(30)",
      "    const visible = [...document.querySelectorAll('.twb-work-detail > [role=region]')].filter(node=>!node.hidden)",
      "    if (visible.length !== 1 || visible[0].ariaLabel !== button.textContent || button.ariaPressed !== 'true') return false",
      "  }",
      "  buttons[0].click(); await sleep(30); return plan.isConnected && !plan.hidden",
      "}",
      "const run=async()=>{for(let i=0;i<30&&!section();i++)await sleep(40);await sleep(150);const out={sections:await switchSections(),found:!!complete(),blocked:complete()?.disabled===true,blocker:section()?.innerText.includes('尚未创建计划')===true};if(!complete()||!refresh()){document.querySelector('#result').textContent=JSON.stringify(out);return}refresh().click();await sleep(120);out.offline=complete().disabled&&section().innerText.includes('fixture offline');refresh().click();await sleep(120);out.stale=complete().disabled&&section().innerText.includes('修订');refresh().click();await sleep(120);out.enabled=!complete().disabled;out.noAuto=calls.length===0;complete().click();await sleep(70);const form=document.querySelector('.twb-work-transition-dialog');out.dialog=!!form;const submit=form.querySelector('button[type=submit]');out.emptyDisabled=submit.disabled;setText(form.querySelector('textarea'));await sleep(70);submit.click();await sleep(120);out.calls=calls;out.failurePreserved=!!document.querySelector('.twb-work-transition-dialog')&&form.querySelector('textarea').value==='verified fixture reason'&&form.innerText.includes('fixture revision conflict');document.querySelector('#result').textContent=JSON.stringify(out)};setTimeout(()=>void run().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)})),50);",
    ].join('\n')},platform:'browser',bundle:true,format:'iife',write:false})
    const css=await readFile(join(root,'packages/dev-workbench/src/client/styles.css'),'utf8')
    await writeFile(target,'<!doctype html><meta charset="utf-8"><style>'+css+'</style><main class="twb twb-page"></main><pre id="result"></pre><script>'+built.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await renderFile(browser!,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--window-size=1200,800','--virtual-time-budget=3600','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(target).href],{encoding:'utf8',timeout:20000,maxBuffer:4000000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy()
    expect(JSON.parse(raw!)).toEqual({sections:true,found:true,blocked:true,blocker:true,offline:true,stale:true,enabled:true,noAuto:true,dialog:true,emptyDisabled:true,calls:[{workId:'00000000-0000-4000-8000-000000000001',expectedRevision:5,to:'completed',reason:'verified fixture reason'}],failurePreserved:true})
  }finally{await rm(home,{recursive:true,force:true,maxRetries:3})}
},25000)
it.skipIf(!browser)('transitions plans and steps without native window.prompt, with explicit reason and revision', async () => {
  const work=join(root,'packages/dev-workbench'),scratch=join(root,'..','tmp','workbench-plan-transition-201','scratch')
  await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'plan-reason-'));const target=join(home,'fixture.html')
  try {
    const built=await build({stdin:{loader:'jsx',resolveDir:work,contents:[
      "import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {WorkPlanSection} from './src/client/WorkPlanSection.tsx';",
      "let promptCalls=0,calls=[];window.prompt=()=>{promptCalls++;throw Error('prompt() is not supported')};const plan={planId:'plan-1',workId:'work-1',version:1,status:'draft',revision:2,goalSnapshot:'Fixture',acceptanceCriteria:['Evidence'],nonGoals:[]},step={stepId:'step-1',planId:'plan-1',revision:1,status:'pending',order:1,title:'Test step',objective:'Real test',acceptanceCriteria:['Pass'],dependsOn:[],statusHistory:[]};let current={workId:'work-1',revision:7,goal:'Fixture',plans:[plan],steps:[step],planDecisions:[]};const ok=value=>({ok:true,value});let reject=true;const api={listWorkLegacyPlans:async()=>ok([]),transitionWorkPlan:async req=>{calls.push(req);if(reject){reject=false;throw Error('fixture CAS conflict')}current={...current,revision:current.revision+1,plans:[{...current.plans[0],status:req.to,revision:current.plans[0].revision+1}]};return ok(current)},transitionWorkStep:async req=>{calls.push(req);current={...current,revision:9,steps:[{...step,status:'blocked',revision:2}]};return ok(current)}};",
      "function App(){const [w,setW]=useState(current);window.activate=()=>{current={...current,revision:10,activePlanId:'plan-1',plans:[{...plan,status:'active',revision:4}],steps:[{...step,status:'running',revision:3}]};setW(current)};return <WorkPlanSection api={api} work={w} onWorkUpdated={setW}/>};createRoot(document.querySelector('main')).render(<App/>);",
      "const sleep=ms=>new Promise(r=>setTimeout(r,ms)),btn=t=>[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===t),form=()=>document.querySelector('[role=dialog].twb-work-plan-transition'),submit=()=>form()?.querySelector('button[type=submit]'),fill=t=>{const e=form().querySelector('textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,t);e.dispatchEvent(new Event('input',{bubbles:true}));};",
      "const run=async()=>{for(let i=0;i<30&&!btn('提交审核');i++)await sleep(40);btn('提交审核').click();await sleep(100);const out={found:!!form(),promptCalls};if(!form()){document.querySelector('#result').textContent=JSON.stringify(out);return}out.blank=submit().disabled;out.noAuto=calls.length===0;fill('Submit real fixture plan');await sleep(70);submit().click();await sleep(120);out.preserved=!!form()&&form().querySelector('textarea').value==='Submit real fixture plan'&&form().innerText.includes('fixture CAS conflict');submit().click();await sleep(120);out.closed=!form()&&document.body.innerText.includes('待审核');btn('标记阻塞').click();await sleep(80);out.step=!!form()&&submit().disabled;fill('Real fixture step is blocked');await sleep(80);submit().click();await sleep(120);out.stepClosed=!form()&&document.body.innerText.includes('阻塞');window.activate();await sleep(80);btn('废弃并替代').click();await sleep(80);fill('Replan intent only');await sleep(80);out.dispositionRequired=submit().disabled;const choice=form().querySelector('select');choice.value='stop_and_replan';choice.dispatchEvent(new Event('change',{bubbles:true}));await sleep(80);out.dispositionReady=!submit().disabled;submit().click();await sleep(120);out.supersedeClosed=!form();out.calls=calls;out.promptCalls=promptCalls;document.querySelector('#result').textContent=JSON.stringify(out)};setTimeout(()=>void run().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)})),50);",
    ].join('\n')},platform:'browser',bundle:true,format:'iife',write:false})
    const css=await readFile(join(root,'packages/dev-workbench/src/client/styles.css'),'utf8')
    await writeFile(target,'<!doctype html><meta charset="utf-8"><style>'+css+'</style><main class="twb twb-page"></main><pre id="result"></pre><script>'+built.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await renderFile(browser!,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--window-size=1200,800','--virtual-time-budget=3500','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(target).href],{encoding:'utf8',timeout:20000,maxBuffer:4000000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy()
    const req={workId:'work-1',planId:'plan-1',expectedWorkRevision:7,expectedRevision:2,to:'proposed',reason:'Submit real fixture plan'}
    expect(JSON.parse(raw!)).toEqual({found:true,promptCalls:0,blank:true,noAuto:true,preserved:true,closed:true,step:true,stepClosed:true,dispositionRequired:true,dispositionReady:true,supersedeClosed:true,calls:[req,req,{workId:'work-1',planId:'plan-1',stepId:'step-1',expectedWorkRevision:8,expectedPlanRevision:3,expectedRevision:1,to:'blocked',reason:'Real fixture step is blocked'},{workId:'work-1',planId:'plan-1',expectedWorkRevision:10,expectedRevision:4,to:'superseded',reason:'Replan intent only',runtimeDisposition:'stop_and_replan'}]})
  }finally{await rm(home,{recursive:true,force:true,maxRetries:3})}
},25000)

it.skipIf(!browser)('accepts only the latest passed archived Work test using an explicit revision-bound reason', async () => {
  const work=join(root,'packages/dev-workbench'),scratch=join(root,'..','tmp','workbench-accept-run-180','scratch')
  await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'accept-run-'));const target=join(home,'fixture.html')
  try {
    const built=await build({stdin:{loader:'jsx',resolveDir:work,contents:[
      "import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {WorkRunSection} from './src/client/WorkRunSection.tsx';",
      "const at='2026-12-24T00:00:00Z',plan={planId:'p',status:'active',revision:6},step={stepId:'s',planId:'p',status:'ready',title:'Test step',order:1,revision:2,dependsOn:[],expectedArtifacts:[]};const run={runId:'r',workId:'w',stepId:'s',executorType:'test_engine',status:'succeeded',attempt:1,revision:3,archiveComplete:true,effectivePass:true,createdAt:at,updatedAt:at,metrics:{},logRefs:[],evidenceRefs:[{evidenceId:'e',kind:'test_result',sourceSystem:'python_runtime',sourceId:'result',locator:'python-runtime://runs/result',createdAt:at}],statusHistory:[]};let current={workId:'w',status:'in_progress',revision:28,activePlanId:'p',plans:[plan],steps:[step],runs:[run]},calls=[],reject=true;const ok=value=>({ok:true,value});const api={listWorkRuns:async()=>ok(current.runs),acceptWorkStep:async req=>{calls.push(req);if(reject){reject=false;throw Error('fixture offline')}current={...current,revision:29,plans:[{...plan,revision:7}],steps:[{...step,status:'succeeded',revision:3,acceptedRunId:'r'}]};return ok(current)}};",
      "function App(){const [w,setW]=useState(current),[readOnly,setReadOnly]=useState(false);window.change=mode=>{setReadOnly(mode==='readonly');current={...current,revision:28,steps:[step],runs:mode==='newer'?[run,{...run,runId:'r2',attempt:2,status:'failed'}]:mode==='incomplete'?[{...run,archiveComplete:false}]:[run]};setW({...current,revision:({positive:28,readonly:30,newer:31,incomplete:32})[mode]})};return <WorkRunSection api={api} work={w} readOnly={readOnly} onWorkUpdated={setW}/>};createRoot(document.querySelector('main')).render(<App/>);",
      "const sleep=ms=>new Promise(r=>setTimeout(r,ms)),btn=()=>[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='验收步骤'),form=()=>document.querySelector('[role=dialog].twb-work-run-accept'),submit=()=>form()?.querySelector('button[type=submit]'),fill=t=>{const e=form().querySelector('textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,t);e.dispatchEvent(new Event('input',{bubbles:true}))};",
      "const runTest=async()=>{await sleep(150);const out={found:!!btn()};if(!btn()){document.querySelector('#result').textContent=JSON.stringify({...out,body:document.body.innerText.slice(0,1000)});return}window.change('readonly');await sleep(100);out.readonly=!btn();window.change('newer');await sleep(100);out.newer=!btn();window.change('incomplete');await sleep(100);out.incomplete=!btn();window.change('positive');await sleep(100);btn().click();await sleep(80);out.blank=submit().disabled;out.noAuto=calls.length===0;form().querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await sleep(80);out.canceled=!form()&&calls.length===0;btn().click();await sleep(80);fill('Verified archived result');await sleep(70);submit().click();await sleep(120);out.preserved=!!form()&&form().querySelector('textarea').value==='Verified archived result'&&form().innerText.includes('fixture offline');submit().click();await sleep(120);out.closed=!form()&&!btn();out.calls=calls;document.querySelector('#result').textContent=JSON.stringify(out)};setTimeout(()=>void runTest().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)})),50);",
    ].join('\n')},platform:'browser',bundle:true,format:'iife',write:false})
    const css=await readFile(join(root,'packages/dev-workbench/src/client/styles.css'),'utf8')
    await writeFile(target,'<!doctype html><meta charset="utf-8"><style>'+css+'</style><main class="twb twb-page"></main><pre id="result"></pre><script>'+built.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await renderFile(browser!,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--window-size=1200,800','--virtual-time-budget=3500','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(target).href],{encoding:'utf8',timeout:20000,maxBuffer:4000000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy()
    const req={workId:'w',planId:'p',stepId:'s',runId:'r',expectedWorkRevision:28,expectedPlanRevision:6,expectedRevision:2,reason:'Verified archived result'}
    expect(JSON.parse(raw!)).toEqual({found:true,readonly:true,newer:true,incomplete:true,blank:true,noAuto:true,canceled:true,preserved:true,closed:true,calls:[req,req]})
  }finally{await rm(home,{recursive:true,force:true,maxRetries:3})}
},25000)


it.skipIf(!browser)('starts only an explicitly scoped Work case after native environment preflight', async () => {
  const work=join(root,'packages/dev-workbench'),scratch=join(root,'..','tmp','workbench-start-run-180','scratch')
  await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'start-run-'));const target=join(home,'fixture.html')
  try {
    const built=await build({stdin:{loader:'jsx',resolveDir:work,contents:[
      "import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {WorkRunSection} from './src/client/WorkRunSection.tsx';",
      "const step={stepId:'s',planId:'p',status:'ready',title:'Test step',order:1,revision:2,dependsOn:[],expectedArtifacts:[]},plan={planId:'p',status:'active',revision:6};let current={workId:'w',status:'in_progress',revision:9,activePlanId:'p',plans:[plan],steps:[step],runs:[],projectLinks:[{projectId:'demo'}]},preflights=[],calls=[],health=false,fail=true;const ok=value=>({ok:true,value});const project={project:{id:'demo'},environments:[{id:'local'},{id:'staging'}],cases:[{caseId:'demo_good',title:'Exact case',implemented:true},{caseId:'duplicate',title:'A',implemented:true},{caseId:'duplicate',title:'B',implemented:true},{caseId:'missing',title:'Not implemented',implemented:false}]};const at='2026-12-24T00:00:00Z',run={runId:'r',stepId:'s',executorType:'test_engine',status:'starting',attempt:1,createdAt:at,updatedAt:at,metrics:{},logRefs:[],evidenceRefs:[],statusHistory:[]};const api={listWorkRuns:async()=>ok(current.runs),project:async id=>{if(id!=='demo')throw Error('wrong project');return ok(project)},environmentHealth:async(...args)=>{preflights.push(args);return ok({passed:health,stale:false})},startWorkTestRun:async req=>{calls.push(req);if(fail){fail=false;throw Error('fixture offline')}current={...current,revision:13,runs:[run]};return ok(run)},getWork:async()=>ok(current)};",
      "function App(){const [w,setW]=useState(current),[readonly,setReadOnly]=useState(false);window.ro=v=>setReadOnly(v);return <WorkRunSection api={api} work={w} readOnly={readonly} onWorkUpdated={setW}/>};createRoot(document.querySelector('main')).render(<App/>);",
      "const sleep=ms=>new Promise(r=>setTimeout(r,ms)),button=t=>[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===t),form=()=>document.querySelector('.twb-work-test-start'),select=(label,v)=>{const e=form().querySelector('select[aria-label=\"'+label+'\"]');e.value=v;e.dispatchEvent(new Event('change',{bubbles:true}))},submit=()=>form().querySelector('button[type=submit]');",
      "const runTest=async()=>{await sleep(180);const out={found:!!button('发起测试')};if(!out.found){document.querySelector('#result').textContent=JSON.stringify({...out,body:document.body.innerText.slice(0,800)});return}window.ro(true);await sleep(80);out.readOnly=!button('发起测试');window.ro(false);await sleep(80);button('发起测试').click();await sleep(180);out.explicit=submit().disabled&&calls.length===0;out.cases=[...form().querySelector('select[aria-label=\"测试用例\"]').options].map(x=>x.value);select('测试环境','local');select('测试用例','demo_good');await sleep(100);submit().click();await sleep(150);out.healthBlocked=calls.length===0&&!!form()&&form().querySelector('select[aria-label=\"测试用例\"]').value==='demo_good';health=true;submit().click();await sleep(150);out.errorHeld=!!form()&&form().innerText.includes('fixture offline')&&calls.length===1;submit().click();await sleep(150);out.closed=!form()&&!button('发起测试')&&document.body.innerText.includes('启动中');out.sameKey=calls.length===2&&calls[0].idempotencyKey===calls[1].idempotencyKey&&calls[0].idempotencyKey.length>=8;out.calls=calls.map(({idempotencyKey,...req})=>req);out.preflights=preflights;document.querySelector('#result').textContent=JSON.stringify(out)};setTimeout(()=>void runTest().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)})),50);",
    ].join('\n')},platform:'browser',bundle:true,format:'iife',write:false})
    const css=await readFile(join(root,'packages/dev-workbench/src/client/styles.css'),'utf8')
    await writeFile(target,'<!doctype html><meta charset="utf-8"><style>'+css+'</style><main class="twb twb-page"></main><pre id="result"></pre><script>'+built.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await renderFile(browser!,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--window-size=1200,800','--virtual-time-budget=4000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(target).href],{encoding:'utf8',timeout:20000,maxBuffer:4000000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy()
    const req={workId:'w',stepId:'s',expectedWorkRevision:9,testRequest:{projectId:'demo',env:'local',suite:'all',level:'all',selection:'selected',caseIds:['demo_good'],nodeids:[],report:'json'}}
    expect(JSON.parse(raw!)).toEqual({found:true,readOnly:true,explicit:true,cases:['','demo_good'],healthBlocked:true,errorHeld:true,closed:true,sameKey:true,calls:[req,req],preflights:[['demo','local',true],['demo','local',true],['demo','local',true]]})
  }finally{await rm(home,{recursive:true,force:true,maxRetries:3})}
},25000)


it.skipIf(!browser)('keeps UI design dialog labels, cancellation and scoped submit after shared shell', async () => {
  const work=join(root,'packages/dev-workbench'),scratch=join(root,'..','tmp','workbench-start-run-180','scratch')
  await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'design-dialog-'));const target=join(home,'fixture.html')
  try {
    const built=await build({stdin:{loader:'jsx',resolveDir:work,contents:[
      "import React from 'react';import {createRoot} from 'react-dom/client';import {WorkUiDesignSection} from './src/client/WorkUiDesignSection.tsx';",
      "const w={workId:'w',revision:8,projectLinks:[{projectId:'demo'}],artifacts:[],artifactDecisions:[]},calls=[],ok=value=>({ok:true,value}),api={listUiDesignVersions:async()=>ok([]),getUiDesignCapabilities:async()=>ok(null),listUiDesignDrafts:async req=>{calls.push(['drafts',req]);return ok([])},recordUiImpact:async req=>{calls.push(['impact',req]);return ok({})},getWork:async()=>ok(w)};createRoot(document.querySelector('main')).render(<WorkUiDesignSection api={api} work={w} onWorkUpdated={()=>{}}/>);",
      "const sleep=ms=>new Promise(r=>setTimeout(r,ms)),btn=t=>[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===t),modal=()=>document.querySelector('[role=dialog]'),submit=()=>modal()?.querySelector('button[type=submit]');",
      "const run=async()=>{await sleep(200);btn('记录影响判定').click();await sleep(80);const out={impact:modal().getAttribute('aria-labelledby'),title:modal().querySelector('h2').innerText,blank:submit().disabled,submitLabel:submit().innerText};modal().querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await sleep(80);out.cancelled=!modal()&&calls.length===0;btn('记录影响判定').click();await sleep(80);const e=modal().querySelector('textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,'No UI change');e.dispatchEvent(new Event('input',{bubbles:true}));await sleep(80);submit().click();await sleep(150);out.saved=!modal();btn('登记版本').click();await sleep(130);out.register=modal().getAttribute('aria-labelledby');out.empty=submit().disabled&&modal().innerText.includes('没有可登记版本');out.registerLabel=submit().innerText;modal().querySelector('button[aria-label=关闭]').click();await sleep(80);out.closed=!modal();out.calls=calls;document.querySelector('#result').textContent=JSON.stringify(out)};setTimeout(()=>void run().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)})),50);",
    ].join('\n')},platform:'browser',bundle:true,format:'iife',write:false})
    const css=await readFile(join(root,'packages/dev-workbench/src/client/styles.css'),'utf8')
    await writeFile(target,'<!doctype html><meta charset="utf-8"><style>'+css+'</style><main class="twb twb-page"></main><pre id="result"></pre><script>'+built.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await renderFile(browser!,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--window-size=1200,800','--virtual-time-budget=3500','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(target).href],{encoding:'utf8',timeout:20000,maxBuffer:4000000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy()
    expect(JSON.parse(raw!)).toEqual({impact:'twb-ui-impact-title',title:'记录 UI 影响判定',blank:true,submitLabel:'保存判定',cancelled:true,saved:true,register:'twb-ui-register-title',empty:true,registerLabel:'登记版本',closed:true,calls:[['impact',{workId:'w',expectedWorkRevision:8,level:'unknown',reason:'No UI change'}],['drafts',{workId:'w',projectId:'demo'}]]})
  }finally{await rm(home,{recursive:true,force:true,maxRetries:3})}
},25000)


it.skipIf(!browser)('keeps floating status notices nonblocking while their close control stays clickable', async () => {
  const scratch=join(root,'..','tmp','workbench-toast-217','scratch');await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'toast-'))
  try {
    const css=await readFile(join(root,'packages/dev-workbench/src/client/styles.css'),'utf8'),target=join(home,'fixture.html')
    await writeFile(target,'<!doctype html><meta charset="utf-8"><style>'+css+'</style><main class="twb twb-page"><textarea id="target" aria-label="步骤目标" style="position:fixed;z-index:1;width:100px;height:40px"></textarea><div class="twb-toast" role="status"><span>已保存工作任务，继续编辑执行计划</span><button class="twb-toast-close" aria-label="关闭提示">×</button></div></main><pre id="result"></pre><script>const toast=document.querySelector(".twb-toast"),close=toast.querySelector("button"),target=document.querySelector("#target"),r=toast.querySelector("span").getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;target.style.left=(x-50)+"px";target.style.top=(y-20)+"px";const hit=document.elementFromPoint(x,y),c=close.getBoundingClientRect(),hitClose=document.elementFromPoint(c.x+c.width/2,c.y+c.height/2);let closed=false;close.addEventListener("click",()=>{closed=true;toast.remove()});close.focus();const focused=document.activeElement===close;hitClose?.click();document.querySelector("#result").textContent=JSON.stringify({hit:hit===target,close:hitClose===close,focused,closed,role:toast.getAttribute("role")});</script>','utf8')
    for(const width of [420,1100]){
      const {stdout}=await renderFile(browser!,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--window-size='+width+',700','--virtual-time-budget=1000','--user-data-dir='+join(home,'profile-'+width),'--dump-dom',pathToFileURL(target).href],{encoding:'utf8',timeout:20000,maxBuffer:4000000,windowsHide:true})
      const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy();expect(JSON.parse(raw!)).toEqual({hit:true,close:true,focused:true,closed:true,role:'status'})
    }
  }finally{await rm(home,{recursive:true,force:true,maxRetries:3})}
},25000)

// #233: existing browser success/stale-result regression does not exercise failure, retry or an empty result.
it.skipIf(!browser)('keeps scoped work search failure, permission denial, retry and empty results distinct at narrow width', async () => {
  const work=join(root,'packages/dev-workbench'),scratch=join(root,'..','tmp','ui-quickwins','scratch')
  await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'search-error-'));const target=join(home,'fixture.html')
  try {
    const built=await build({stdin:{loader:'jsx',resolveDir:work,contents:[
      "import React from 'react';import {createRoot} from 'react-dom/client';import {TopWorkSearch} from './src/client/TopWorkSearch.tsx';",
      "const sleep=ms=>new Promise(r=>setTimeout(r,ms));let calls=[],opened=[],attempt=0;const row={workId:'exact-001',title:'Fixture old task',status:'draft',projectLinks:[{projectId:'A'}]};",
      "const api={listWorkPage:async req=>{calls.push(req);await sleep(30);if(req.query==='retry'&&++attempt===1)return {ok:false,error:{message:'fixture offline'}};if(req.query==='denied')return {ok:false,error:{message:'fixture permission denied'}};const items=req.query==='empty'?[]:[row];return {ok:true,value:{items,total:items.length,hasMore:false}}}};",
      "createRoot(document.querySelector('#host')).render(<header className='twb-header'><TopWorkSearch api={api} projectId='A' projectName='Fixture A' onOpenWork={id=>opened.push(id)}/></header>);",
      "const root=()=>document.querySelector('.twb-top-work-search');const trigger=()=>root().querySelector('button');const input=()=>root().querySelector('input');const popup=()=>root().querySelector('[role=dialog]');const status=()=>root().querySelector('[role=status]')?.textContent;const alert=()=>root().querySelector('[role=alert]');const rows=()=>[...root().querySelectorAll('[role=option]')];const set=q=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input(),q);input().dispatchEvent(new Event('input',{bubbles:true}))};",
      "const until=async predicate=>{for(let i=0;i<80;i++){if(predicate())return;await sleep(25)}throw Error('fixture timeout: '+root()?.innerText)};",
      "const run=async()=>{await until(()=>!!root());trigger().click();await until(()=>!!input());const out={focused:document.activeElement===input()};set('retry');await until(()=>status()?.includes('正在'));out.loading=rows().length===0;await until(()=>!!alert());out.failed=alert().textContent.includes('fixture offline')&&rows().length===0&&!status()?.includes('没有匹配');alert().querySelector('button').click();await until(()=>rows().length===1);out.retried=rows()[0].textContent.includes('exact-001')&&!alert();set('denied');await until(()=>alert()?.textContent.includes('fixture permission denied'));out.denied=rows().length===0&&!status()?.includes('没有匹配');set('empty');await until(()=>status()?.includes('没有匹配'));out.empty=!alert()&&rows().length===0;for(const w of [420,1100]){const h=document.querySelector('#host');h.style.width=w+'px';const p=popup().getBoundingClientRect(),b=h.getBoundingClientRect();out['fits'+w]=p.left>=b.left-1&&p.right<=b.right+1}set('retry');await until(()=>rows().length===1);input().dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));await until(()=>!popup());out.opened=opened;trigger().click();await until(()=>!!input());input().dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));await until(()=>!popup());out.restored=document.activeElement===trigger();out.calls=calls;document.querySelector('#result').textContent=JSON.stringify(out)};setTimeout(()=>void run().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)})),50);",
    ].join('\n')},platform:'browser',bundle:true,format:'iife',write:false})
    const css=await readFile(join(work,'src/client/styles.css'),'utf8')
    await writeFile(target,'<!doctype html><meta charset="utf-8"><style>'+css+'</style><main id="host" class="twb twb-page" style="width:420px;max-width:none"></main><pre id="result"></pre><script>'+built.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await renderFile(browser!,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--window-size=1200,800','--virtual-time-budget=8500','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(target).href],{encoding:'utf8',timeout:20000,maxBuffer:4000000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy();const out=JSON.parse(raw!)
    expect(out).toMatchObject({focused:true,loading:true,failed:true,retried:true,denied:true,empty:true,fits420:true,fits1100:true,opened:['exact-001'],restored:true})
    expect(out.calls.map((r:{query:string})=>r.query)).toEqual(['retry','retry','denied','empty','retry'])
    expect(out.calls.every((r:{projectId:string,queryMode:string})=>r.projectId==='A'&&r.queryMode==='title-id')).toBe(true)
  }finally{await rm(home,{recursive:true,force:true,maxRetries:3})}
},25000)

it.skipIf(!browser)('keeps keyboard focus on the newly selected tab when the immersive workbench remounts its header', async () => {
  const work=join(root,'packages/dev-workbench'),scratch=join(root,'..','tmp','ui-quickwins','scratch')
  await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'nav-focus-'));const target=join(home,'fixture.html')
  try {
    const built=await build({stdin:{loader:'jsx',resolveDir:work,contents:[
      "import React from 'react';import {createRoot} from 'react-dom/client';import {WorkbenchStore} from './src/client/store.ts';import {Workbench} from './src/client/Workbench.tsx';",
      "const ok=value=>Promise.resolve({ok:true,value});const p={id:'demo',name:'Fixture',path:'C:/fixture/demo'};const counts={projects:1,pending:0,requirements:0,coveredRequirements:0,acceptanceCriteria:0,coveredAcceptanceCriteria:0,highRiskUncovered:0,functionalCases:0,automationCases:0,implementedCases:0,pendingReviews:0,apiDefinitions:0,apiCases:0,businessScenarios:0,testPlans:0,defects:0,openDefects:0,openFeedback:0,openProposals:0};const cockpit={generatedAt:'2026-12-25T00:00:00Z',projectIds:['demo'],ignoredProjectIds:[],projects:[{...p,summary:counts,pending:0,risks:[],errors:[],warnings:[]}],todos:[],summary:counts,errors:[],warnings:[]};",
      "const store=new WorkbenchStore({workspace:()=>ok({configured:true,workspaceRoot:'C:/fixture',pythonExecutable:'python',runtimeRoot:'runtime',message:'',projects:[p]}),project:()=>ok({project:p,environments:[],cases:[],defaultEnv:'',defaultSuite:'all',defaultLevel:'all',defaultReport:'json'}),cockpit:()=>ok(cockpit),tasks:()=>ok([]),assets:()=>ok({projectId:'demo',generatedAt:'',requirements:[],functionalCases:[],defects:[],proposals:[],modules:[],summary:counts,errors:[],warnings:[]})});",
      "const snap={status:'ready',value:{workspaceRoot:'C:/fixture',pythonExecutable:'python'},revision:1,writable:true};const form={getSnapshot:()=>snap,subscribe:()=>()=>{},mutate:async()=>{},set:async()=>{},unset:async()=>{}};const sleep=ms=>new Promise(r=>setTimeout(r,ms));const until=async f=>{for(let i=0;i<100;i++){const v=f();if(v)return v;await sleep(25)}throw Error('nav fixture timeout')};",
      "const tab=id=>document.querySelector('button[data-twb-primary-tab='+id+']');const selected=id=>tab(id)?.getAttribute('aria-selected')==='true';const key=(b,k)=>b.dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true,cancelable:true}));const focused=id=>document.activeElement===tab(id);",
      "const run=async()=>{await store.loadWorkspace();store.setSection('projects');createRoot(document.querySelector('#host')).render(<Workbench immersive store={store} domain='workspace' form={form} navigate={id=>store.setSection(id)} agentServices={{}}/>);await until(()=>selected('overview'));window.requestAnimationFrame=()=>1;const old=tab('overview');old.focus();key(old,'ArrowRight');await until(()=>selected('mine'));await sleep(150);const after={selected:store.getSnapshot().sections.workspace,focused:focused('mine'),remounted:!old.isConnected,project:store.getSnapshot().filters.projectId};const mine=tab('mine');mine.focus();key(mine,'ArrowLeft');await until(()=>selected('overview'));await sleep(150);document.querySelector('#result').textContent=JSON.stringify({after,back:{selected:store.getSnapshot().sections.workspace,focused:focused('overview'),remounted:!mine.isConnected,project:store.getSnapshot().filters.projectId}})};run().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)}));",
    ].join('\n')},platform:'browser',bundle:true,format:'iife',write:false})
    const css=await readFile(join(work,'src/client/styles.css'),'utf8')
    await writeFile(target,'<!doctype html><meta charset="utf-8"><style>'+css+'</style><div id="host" style="width:1100px"></div><pre id="result"></pre><script>'+built.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await renderFile(browser!,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--window-size=1200,800','--virtual-time-budget=6500','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(target).href],{encoding:'utf8',timeout:20000,maxBuffer:4000000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy();const result=JSON.parse(raw!)
    expect(result).toEqual({after:{selected:'cockpit',focused:true,remounted:true,project:'demo'},back:{selected:'projects',focused:true,remounted:true,project:'demo'}})
  }finally{await rm(home,{recursive:true,force:true,maxRetries:3})}
},25000)

it.skipIf(!browser)('keeps dedicated technical audit scope out of ordinary scene preview', async () => {
  const work = join(root, 'packages/dev-workbench')
  const scratch = join(root, '..', 'tmp', 'workbench-audit-preview', 'scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'dedicated-audit-'))
  try {
    const built = await build({
      stdin: { loader: 'jsx', resolveDir: work, contents: [
        "import React from 'react'; import {createRoot} from 'react-dom/client';",
        "import {ProjectScenarioTeam} from './src/client/modules/agentCenter/ProjectScenarioTeam.tsx';",
        "const config={workspaceRoot:'QA',projectId:'P',workspaceRevision:1,projectRevision:2,workspaceRequestedIds:null,projectRequestedIds:['review'],effectiveRequestedIds:['review'],enabled:['review'],inherited:false,diagnostics:[],scenarioVersions:[]};",
        "const calls=[];const api={getScenarioComposition:async()=>({ok:true,value:config}),saveScenarioComposition:async()=>{throw Error('write forbidden')}};",
        "const service={team:async()=>({agents:[]}),catalog:async()=>[],previewComposition:async input=>{calls.push(input.kind); if(input.kind==='technical-audit')throw Error('requires explicit scope');return {config,kind:input.kind,primaryScenarioIds:['review'],requiredScenarioIds:['review'],diagnostics:[],resolution:'resolved',steps:[]}}};",
        "const root1=createRoot(document.querySelector('main'));root1.render(<ProjectScenarioTeam api={api} service={service} workspaceRoot='QA' projectId='P' available embedded onRules={()=>{}}/>);",
        "const delay=ms=>new Promise(r=>setTimeout(r,ms)); const selectKind=()=>[...document.querySelectorAll('select')].find(s=>[...s.options].some(o=>o.value==='technical-audit'));",
        "async function run(){await delay(250);let s=selectKind();s.value='technical-audit';s.dispatchEvent(new Event('change',{bubbles:true}));await delay(200);const embedded={label:s.options[s.selectedIndex].text,guide:document.body.innerText.includes('只读技术审计需在项目主控会话的「只读审计」入口确认范围'),rpc:calls.includes('technical-audit'),error:document.body.innerText.includes('requires explicit scope')};root1.unmount();const root2=createRoot(document.querySelector('main'));root2.render(<ProjectScenarioTeam api={api} service={service} workspaceRoot='QA' projectId='P' available onRules={()=>{}}/>);await delay(150);[...document.querySelectorAll('[aria-label=场景筛选] button')].find(b=>b.innerText.startsWith('审核')).click();await delay(100);s=selectKind();s.value='technical-audit';s.dispatchEvent(new Event('change',{bubbles:true}));await delay(100);const button=[...document.querySelectorAll('button')].find(b=>b.textContent==='预览流程与团队');const standalone={hiddenOrDisabled:!button||button.disabled,guide:document.body.innerText.includes('只读技术审计需在项目主控会话的「只读审计」入口确认范围'),rpc:calls.includes('technical-audit')};document.querySelector('#result').textContent=JSON.stringify({embedded,standalone})}run().catch(e=>document.querySelector('#result').textContent=e.stack);",
      ].join('\n') }, bundle: true, write: false, platform: 'browser', define: { 'process.env.NODE_ENV': '"production"' },
    })
    const html = join(home, 'fixture.html')
    await writeFile(html, '<meta charset="utf-8"><main></main><pre id="result"></pre><script>'+built.outputFiles[0].text+'</script>')
    const {stdout}=await renderFile(browser!,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--no-first-run','--virtual-time-budget=5000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(html).href],{encoding:'utf8',timeout:20000,maxBuffer:4_000_000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy()
    expect(JSON.parse(raw!)).toEqual({embedded:{label:'只读技术审计',guide:true,rpc:false,error:false},standalone:{hiddenOrDisabled:true,guide:true,rpc:false}})
  } finally { await rm(home,{recursive:true,force:true,maxRetries:12,retryDelay:200}) }
}, 30000)
it.skipIf(!browser)('keeps the currently selected Work visible when an older restore resolves', async () => {
  const work=join(root,'packages/dev-workbench'),scratch=join(root,'..','tmp','workbench-mutation-selection-race','scratch')
  await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'restore-race-'));const target=join(home,'fixture.html')
  try {
    const built=await build({stdin:{loader:'jsx',resolveDir:work,contents:[
      "import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {WorkCenter} from './src/client/WorkCenter.tsx';",
      "const at='2026-12-24T00:00:00Z';const a={workId:'a',title:'Archived fixture A',goal:'A',description:'',status:'completed',priority:'normal',origin:{kind:'manual'},projectLinks:[],projectLinkHistory:[],plans:[],steps:[],planDecisions:[],runs:[],artifacts:[],artifactDecisions:[],artifactPromotions:[],createdBy:'user',createdAt:at,updatedAt:at,revision:5,statusHistory:[],labels:[],archivedAt:at};const b={...a,workId:'b',title:'Selected fixture B',archivedAt:undefined};let finish,calls=[];const ok=value=>({ok:true,value}),api=new Proxy({getWork:async id=>ok(id==='a'?a:b),listWorkPage:async()=>ok({items:[a,b],total:2,hasMore:false,executionLinks:[]}),workspace:async()=>ok({projects:[]}),listWorkRunsPage:async()=>ok({items:[],total:0,hasMore:false}),getUiDesignCapabilities:async()=>ok(undefined),restoreWork:req=>{calls.push(req);return new Promise(resolve=>finish=()=>resolve(ok({...a,archivedAt:undefined,revision:6}))) }},{get:(o,k)=>o[k]??(async()=>ok([]))});",
      "function App(){const [id,setId]=useState('a');window.selectB=()=>setId('b');return <WorkCenter api={api} initialWorkId={id} workspaceRoot='restore-race-fixture'/>};createRoot(document.querySelector('main')).render(<App/>);",
      "const sleep=ms=>new Promise(r=>setTimeout(r,ms)),restore=()=>[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='恢复工作任务'),detail=()=>document.querySelector('.twb-work-detail')?.textContent||'';const run=async()=>{for(let i=0;i<30&&!restore();i++)await sleep(40);if(!restore())throw Error('restore control missing');restore().click();await sleep(80);window.selectB();await sleep(200);const before=detail().includes('Selected fixture B');finish();await sleep(200);document.querySelector('#result').textContent=JSON.stringify({before,after:detail().includes('Selected fixture B'),oldVisible:detail().includes('Archived fixture A'),calls})};setTimeout(()=>void run().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)})),50);",
    ].join('\n')},platform:'browser',bundle:true,format:'iife',write:false})
    const css=await readFile(join(root,'packages/dev-workbench/src/client/styles.css'),'utf8')
    await writeFile(target,'<!doctype html><meta charset="utf-8"><style>'+css+'</style><main class="twb twb-page"></main><pre id="result"></pre><script>'+built.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await renderFile(browser!,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--window-size=1200,800','--virtual-time-budget=3500','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(target).href],{encoding:'utf8',timeout:20000,maxBuffer:4000000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy()
    expect(JSON.parse(raw!)).toEqual({before:true,after:true,oldVisible:false,calls:[{workId:'a',expectedRevision:5}]})
  }finally{await rm(home,{recursive:true,force:true,maxRetries:3})}
},25000)

it.skipIf(!browser)('checks source revision without leaking a previous project or assuming freshness', async () => {
  const work=join(root,'packages/dev-workbench'),scratch=join(root,'..','tmp','fix180ui','scratch')
  await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'source-'));const target=join(home,'fixture.html')
  try {
    const built=await build({stdin:{loader:'jsx',resolveDir:work,contents:[
      "import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {WorkCenter} from './src/client/WorkCenter.tsx';",
      `
      const calls = [], projects = [{id:'alpha'}, {id:'beta'}, {id:'duplicate'}, {id:'wrong'}], ok = value => ({ok:true,value})
      const data = { a:['alpha','1'], b:['beta','1'], c:['missing','1'], d:['beta',undefined], e:['beta','2'], f:['duplicate','2'], g:['wrong','2'] }
      const items = Object.entries(data).map(([id,[projectId,sourceRevision]])=>({
        workId:id, title:id, goal:id, description:'', status:'draft', priority:'normal',
        origin:{kind:'project_asset',sourceId:'R',sourceType:'requirement',sourceRevision,sourceRef:{assetId:'R',assetType:'requirement',projectId}},
        projectLinks:[{projectId,relationType:'source'}],projectLinkHistory:[],plans:[],steps:[],planDecisions:[],
        runs:[],artifacts:[],artifactDecisions:[],artifactPromotions:[],revision:1,statusHistory:[],labels:[],
        createdBy:'user',createdAt:'2026-12-24T00:00:00Z',updatedAt:'2026-12-24T00:00:00Z'
      }))
      let finish
      const api = new Proxy({
        getWork:async id=>ok(items.find(w=>w.workId===id)), listWorkPage:async()=>ok({items,total:items.length,hasMore:false,executionLinks:[]}),
        workspace:async()=>ok({projects}), listWorkRunsPage:async()=>ok({items:[],total:0,hasMore:false}), getUiDesignCapabilities:async()=>ok(undefined),
        assets:async projectId=>{
          calls.push(projectId)
          if(projectId==='alpha')await new Promise(resolve=>finish=resolve)
          if(projectId==='duplicate')return ok({projectId,requirements:[{id:'R',revision:2},{id:'R',revision:3}]})
          if(projectId==='wrong')return ok({projectId:'beta',requirements:[{id:'R',revision:2}]})
          return ok({projectId,requirements:[{id:'R',revision:projectId==='beta'?2:99}]})
        }
      },{get:(o,k)=>o[k]??(async()=>ok([]))})
      const root=createRoot(document.querySelector('main'))
      const show=async id=>{
        root.render(<WorkCenter api={api} projects={projects} initialWorkId={id} workspaceRoot="source-fixture"/>)
        await new Promise(resolve=>setTimeout(resolve,300))
      }
      const status=()=>document.querySelector('.twb-work-source-revision')?.textContent||''
      ;(async()=>{
        await show('a'); await show('b'); finish?.()
        await new Promise(resolve=>setTimeout(resolve,100))
        const stale=status()
        await show('c');const removed=status()
        await show('d');const legacy=status()
        await show('e');const same=status()
        await show('f');const duplicate=status()
        await show('g');const wrong=status()
        document.querySelector('#result').textContent=JSON.stringify({calls,stale,removed,legacy,same,duplicate,wrong})
      })()
      `,
    ].join('\n')},platform:'browser',bundle:true,format:'iife',write:false})
    const css=await readFile(join(root,'packages/dev-workbench/src/client/styles.css'),'utf8')
    await writeFile(target,'<!doctype html><meta charset="utf-8"><style>'+css+'</style><main class="twb twb-page"></main><pre id="result"></pre><script>'+built.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await renderFile(browser!,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--window-size=1200,800','--virtual-time-budget=5000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(target).href],{encoding:'utf8',timeout:20000,maxBuffer:4000000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy()
    const result = JSON.parse(raw!)
    expect(result.stale).toContain('来源已过期')
    expect(result.stale).toContain('1 → 2')
    expect(result.stale).not.toContain('99')
    expect(result.removed).toContain('未核实')
    expect(result.legacy).toContain('未记录')
    expect(result.same).toContain('修订一致')
    expect(result.duplicate).toContain('未核实')
    expect(result.wrong).toContain('未核实')
    expect(result.calls).toEqual(['alpha', 'beta', 'beta', 'duplicate', 'wrong'])
  } finally { await rm(home,{recursive:true,force:true,maxRetries:5}) }
}, 30000)

it.skipIf(!browser)('keeps real automation case titles readable and the narrow table locally keyboard-scrollable', async () => {
  const work = join(root, 'packages/dev-workbench'), scratch = join(root, '..', 'tmp', 'automation-table-width', 'scratch')
  await mkdir(scratch, { recursive: true }); const home = await mkdtemp(join(scratch, 'automation-table-')); const target = join(home, 'fixture.html')
  const css = await readFile(join(work, 'src/client/styles.css'), 'utf8')
  try {
    const built = await build({ stdin: { loader: 'jsx', resolveDir: work, contents: [
      "import React from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';import {Cases} from './src/client/modules/Cases.tsx';",
      "const id='width_acceptance_long_identifier_for_width_validation_001',title='SYNTHETIC automation asset 001 - long identifier table layout';const row={caseId:id,title,module:'acceptance-long-identifier-for-width-validation',priority:'P2',suite:'api',implemented:true,source:'testcases/width/data/width.yaml:2'};const state={caseTab:'automation',filters:{projectId:'fixture'},project:{cases:[row]},assets:{functionalCases:[],errors:[]},loading:[]};const store={loadAssets:async()=>{},viewFilter:()=>({query:'',module:'',priority:'',status:''}),setViewFilter:()=>{},setCaseTab:()=>{}};",
      "for(const host of document.querySelectorAll('.twb-page'))flushSync(()=>createRoot(host).render(<div className='twb-shell'><Cases store={store} state={state} navigate={()=>{}} onAgent={()=>{}}/></div>));",
      "const rows=[...document.querySelectorAll('.twb-page')].map(host=>{const w=host.querySelector('.twb-table-scroll'),r=w.querySelector('tbody tr'),t=r.cells[0].querySelector('strong'),c=r.cells[0].querySelector('code');w.focus();const focused=document.activeElement===w;w.scrollLeft=0;const key=(target,k)=>target.dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true,cancelable:true}));const rightCanceled=!key(w,'ArrowRight'),afterRight=w.scrollLeft;const child=r.querySelector('button');const childCanceled=!key(child,'ArrowRight'),childUnchanged=w.scrollLeft===afterRight;const leftCanceled=!key(w,'ArrowLeft'),afterLeft=w.scrollLeft;const sel=window.getSelection(),range=document.createRange();range.selectNodeContents(c);sel.removeAllRanges();sel.addRange(range);const selectable=sel.toString()===id;sel.removeAllRanges();return {width:host.clientWidth,globalOverflow:host.scrollWidth-host.clientWidth,localScroll:w.scrollWidth-w.clientWidth,wrapperFits:w.getBoundingClientRect().right<=host.getBoundingClientRect().right+1,titleWidth:t.getBoundingClientRect().width,titleHeight:t.getBoundingClientRect().height,rowHeight:r.getBoundingClientRect().height,focused,role:w.getAttribute('role'),label:w.getAttribute('aria-label'),tabIndex:w.tabIndex,selectable,rightCanceled,afterRight,childCanceled,childUnchanged,leftCanceled,afterLeft}});document.querySelector('#result').textContent=JSON.stringify(rows);"
    ].join('\n') }, bundle: true, write: false, platform: 'browser', define: { 'process.env.NODE_ENV': '"production"' } })
    await writeFile(target, '<!doctype html><meta charset="utf-8"><style>'+css+'</style>'+[390,420,1100].map(w=>`<main class="twb twb-page" style="width:${w}px;max-width:none"></main>`).join('')+'<pre id="result"></pre><script>'+built.outputFiles[0].text+'</script>', 'utf8')
    const { stdout } = await renderFile(browser!, ['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--no-first-run','--window-size=1400,1000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(target).href], { encoding:'utf8', timeout:20000, maxBuffer:4000000, windowsHide:true })
    const raw = stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1]; expect(raw).toBeTruthy()
    const rows = JSON.parse(raw!)
    expect(rows).toHaveLength(3)
    for (const row of rows) {
      expect(row.globalOverflow, JSON.stringify(row)).toBeLessThanOrEqual(1)
      expect(row.wrapperFits).toBe(true)
      expect(row.titleWidth, JSON.stringify(row)).toBeGreaterThanOrEqual(190)
      expect(row.titleHeight, JSON.stringify(row)).toBeLessThanOrEqual(81)
      expect(row.rowHeight, JSON.stringify(row)).toBeLessThanOrEqual(220)
      expect(row.selectable).toBe(true)
      expect(row.tabIndex).toBe(0)
      expect(row.role).toBe('region')
      expect(row.label).toBeTruthy()
      expect(row.focused).toBe(true)
      if(row.width<=420) {
        expect(row.localScroll).toBeGreaterThan(0)
        expect(row.rightCanceled).toBe(true)
        expect(row.afterRight, JSON.stringify(row)).toBeGreaterThan(0)
        expect(row.childCanceled).toBe(false)
        expect(row.childUnchanged).toBe(true)
        expect(row.leftCanceled).toBe(true)
        expect(row.afterLeft).toBe(0)
      }
    }
  } finally { await rm(home,{recursive:true,force:true,maxRetries:12,retryDelay:200}) }
},30000)

it.skipIf(!browser)('cycles and restores keyboard focus across standalone SuperAgent dialogs', async () => {
  const scratch = join(root, '..', 'tmp', 'scene-194', 'scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'focus-'))
  try {
    const pkg = join(root, 'packages/dev-workbench')
    const built = await build({
      entryPoints: [join(root, 'tools/scenario-ui/fixture.jsx')], nodePaths: [join(pkg, 'node_modules')],
      platform: 'browser', bundle: true, format: 'iife', jsx: 'automatic', write: false,
      define: { 'process.env.NODE_ENV': '"production"' },
    })
    const css = await readFile(join(pkg, 'src/superagent/client/styles.css'), 'utf8')
    const probe = async () => {
      const wait = () => new Promise(resolve => setTimeout(resolve, 80))
      const result = document.querySelector('#result')!
      await wait()
      const rows = []
      for (const selector of ['.sa-policy-head-btn', '.sa-write-btn', '.sa-app-tools button']) {
        const trigger = document.querySelector<HTMLButtonElement>(selector)!
        trigger.focus()
        trigger.click()
        await wait()
        const dialog = document.querySelector<HTMLElement>('[role=dialog]')!
        const initial = dialog.contains(document.activeElement)
        const controls = Array.from(dialog.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], summary, [tabindex]'))
          .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length && getComputedStyle(el).visibility === 'visible')
        const first = controls[0], last = controls.at(-1)!
        const key = (key: string, shiftKey = false) => document.activeElement!.dispatchEvent(
          new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }),
        )
        first.focus()
        key('Tab', true)
        const back = document.activeElement === last
        key('Tab')
        const forward = document.activeElement === first
        key('Escape')
        await wait()
        rows.push({ initial, back, forward, closed: !dialog.isConnected, restored: document.activeElement === trigger })
      }
      result.textContent = JSON.stringify(rows)
    }
    const target = join(home, 'board.html')
    await writeFile(target, '<!doctype html><meta charset="utf-8"><style>' + css +
      '</style><div id="surface"></div><pre id="result"></pre><script>' +
      built.outputFiles[0].text.replaceAll('</script', '<\\/script') +
      ';(' + probe.toString() + ')().catch(e => document.querySelector("#result").textContent = e.message)</script>')
    const { stdout } = await renderFile(browser!, ['--headless', '--disable-gpu', '--disable-background-networking', '--disable-extensions',
      '--virtual-time-budget=4000', '--window-size=390,900', '--user-data-dir=' + join(home, 'profile'), '--dump-dom',
      pathToFileURL(target).href + '#superagent'], { encoding: 'utf8', timeout: 20_000, maxBuffer: 8_000_000, windowsHide: true })
    const result = stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1]
    expect(result).toBe(JSON.stringify(Array(3).fill({ initial: true, back: true, forward: true, closed: true, restored: true })))
  } finally { await rm(home, { recursive: true, force: true, maxRetries: 3 }) }
}, 25_000)

it.skipIf(!browser)('renders every registered route at desktop and phone widths without fallback or page overflow', async () => {
  const scratch = join(root, '..', 'tmp', 'scene-194', 'scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'routes-'))
  try {
    const pkg = join(root, 'packages/dev-workbench')
    const built = await build({
      entryPoints: [join(root, 'tools/scenario-ui/fixture.jsx')], nodePaths: [join(pkg, 'node_modules')],
      platform: 'browser', bundle: true, format: 'iife', jsx: 'automatic', write: false,
      define: { 'process.env.NODE_ENV': '"production"' },
    })
    const pages = Object.keys(JSON.parse(await readFile(join(root, 'tools/scenario-ui/pages.json'), 'utf8')))
    const { domains } = await import('../../src/client/navigation.js')
    const ids = [...domains.flatMap(domain => domain.sections.map(section => section.id)), 'superagent']
    expect(pages.sort()).toEqual(ids.sort())
    const css = (await Promise.all(['client', 'superagent/client'].map(name =>
      readFile(join(pkg, 'src', name, 'styles.css'), 'utf8')))).join('\n')
    const measure = () => {
      const errors: string[] = []
      window.addEventListener('error', event => errors.push(event.message))
      window.addEventListener('unhandledrejection', event => errors.push(String(event.reason)))
      window.addEventListener('load', () => setTimeout(() => {
        const section = document.querySelector<HTMLElement>('[data-twb-section]')?.dataset.twbSection
          ?? (document.querySelector('.sa-hub') ? 'superagent' : null)
        const text = document.body.innerText
        const overflow = document.documentElement.scrollWidth - innerWidth
        if (section !== location.hash.slice(1)) errors.push('unexpected route ' + section)
        if (!text.trim() || /is not a function|原型载入失败|undefined|NaN/.test(text)
          || document.querySelector('[data-twb-render-error]')) errors.push('render error')
        if (overflow > 0) errors.push('overflow ' + overflow)
        parent.postMessage({ id: location.hash.slice(1), width: innerWidth, errors }, '*')
      }, 100))
    }
    await writeFile(join(home, 'bundle.js'), built.outputFiles[0].text)
    await writeFile(join(home, 'style.css'), css)
    await writeFile(join(home, 'page.html'), '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="style.css">' +
      '<style>body{margin:0;font:14px system-ui}#surface{height:100vh}</style><div id="surface"></div>' +
      '<script>(' + measure.toString() + ')()</script><script src="bundle.js"></script>')
    const run = (pages: string[]) => {
      const pending = pages.flatMap(id => [390, 1366].map(width => ({ id, width })))
      const failures: unknown[] = []
      let completed = 0
      const next = () => {
        const pair = pending.shift()
        if (!pair) return
        const frame = document.createElement('iframe')
        frame.width = String(pair.width)
        frame.height = '900'
        frame.src = 'page.html#' + pair.id
        const receive = (event: MessageEvent) => {
          if (event.source !== frame.contentWindow || !Array.isArray(event.data?.errors)) return
          window.removeEventListener('message', receive)
          if (event.data.id !== pair.id || event.data.width !== pair.width || event.data.errors.length) {
            failures.push({ pair, actual: event.data })
          }
          frame.remove()
          document.querySelector('pre')!.textContent = JSON.stringify({ completed: ++completed, failures })
          next()
        }
        window.addEventListener('message', receive)
        document.body.append(frame)
      }
      for (let i = 0; i < 3; i++) next()
    }
    const target = join(home, 'index.html')
    await writeFile(target, '<!doctype html><meta charset="utf-8"><body><pre></pre><script>(' +
      run.toString() + ')(' + JSON.stringify(ids) + ')</script>')
    const { stdout } = await renderFile(browser!, ['--headless', '--disable-gpu', '--disable-background-networking', '--disable-extensions',
      '--virtual-time-budget=30000', '--user-data-dir=' + join(home, 'profile'), '--dump-dom', pathToFileURL(target).href],
    { encoding: 'utf8', timeout: 70_000, maxBuffer: 2_000_000, windowsHide: true })
    expect(stdout.match(/<pre>(.*?)<\/pre>/)?.[1]).toBe(JSON.stringify({ completed: ids.length * 2, failures: [] }))
  } finally { await rm(home, { recursive: true, force: true, maxRetries: 3 }) }
}, 85_000)


it.skipIf(!browser)('drops delayed audit completion after a project roundtrip without hiding the new dialog', async () => {
  const scratch = join(root, '..', 'tmp', 'handoff-216-20261227', 'scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'board-dialog-'))
  try {
    const pkg = join(root, 'packages/dev-workbench')
    const built = await build({
      stdin: { resolveDir: pkg, loader: 'jsx', contents: [
        "import React from 'react';import {createRoot} from 'react-dom/client';import {SuperagentBoard} from './src/superagent/client/BoardPanel.tsx';",
        "const projects=[{id:'p1',name:'Project 1'},{id:'p2',name:'Project 2'}]; const listeners=new Set(); let epoch=0; let snap; const events=[]; const pending=[];",
        "const choose=id=>{epoch++;const project=projects.find(p=>p.id===id);snap={tickets:[],realtime:'polling',projectId:id,workspace:{projects},board:{project,tasks:[],agents:[],assignments:[],approvals:[]}};listeners.forEach(f=>f())};choose('p1');",
        "const idle=async()=>{}; const store={snapshot:()=>snap,subscribe:f=>{listeners.add(f);return()=>listeners.delete(f)},selectionGeneration:()=>epoch,projectGuard:()=>{const captured=epoch;return()=>captured===epoch},loadContext:idle,selectProject:async id=>choose(id),connect:idle,attachSession:idle,refresh:idle,canCreateScenarioTicket:()=>false,loadPolicy:idle,setAutonomy:idle,createFromDraft:input=>new Promise(resolve=>pending.push({input,resolve})),select:async id=>events.push(['select',id]),notify:message=>events.push(['notice',message])};",
        "window.fixture={choose,events,pending,complete:(i,id)=>pending[i].resolve({ticketId:id})};createRoot(document.querySelector('#surface')).render(<SuperagentBoard store={store} services={{}} sessionId='fixture'/>);",
      ].join('\n') },
      nodePaths: [join(pkg, 'node_modules')], platform: 'browser', bundle: true, format: 'iife', jsx: 'automatic', write: false,
      define: { 'process.env.NODE_ENV': '"production"' },
    })
    const css = await readFile(join(pkg, 'src/superagent/client/styles.css'), 'utf8')
    const probe = async () => {
      const wait = () => new Promise(resolve => setTimeout(resolve, 100))
      const fixture = (window as any).fixture
      const audit = () => Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(el => el.textContent === '只读审计')!
      const dialog = () => document.querySelector<HTMLElement>('[role=dialog][aria-labelledby=sa-audit-title]')
      const submit = async () => {
        for (const el of Array.from(dialog()!.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input:not([type=number]),textarea'))) {
          Object.getOwnPropertyDescriptor(el.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype, 'value')!.set!.call(el, 'fixture')
          el.dispatchEvent(new Event('input', { bubbles: true }))
        }
        await wait()
        dialog()!.querySelector<HTMLButtonElement>('button[type=submit]')!.click()
        await wait()
      }
      await wait()
      audit().click(); await wait(); await submit()
      fixture.choose('p2'); await wait()
      const left = !dialog()
      fixture.choose('p1'); await wait()
      audit().click(); await wait()
      const newer = dialog()
      fixture.complete(0,'obsolete'); await wait()
      const stale = { events: fixture.events.slice(), preserved: dialog() === newer }
      await submit(); fixture.complete(1,'current'); await wait()
      const closed = !dialog()
      audit().click(); await wait(); await submit()
      fixture.choose('p2'); fixture.choose('p1'); await wait()
      const batchedClosed = !dialog()
      fixture.complete(2,'batched-obsolete'); await wait()
      audit().click(); await wait(); await submit()
      document.querySelector<HTMLButtonElement>('.sa-write-btn')!.click(); await wait()
      const composer = document.querySelector('.sa-modal-backdrop.req')
      fixture.complete(3,'superseded'); await wait()
      const supersededPreserved = Boolean(composer && composer === document.querySelector('.sa-modal-backdrop.req'))
      document.querySelector('#result')!.textContent = JSON.stringify({ left, stale, batchedClosed, supersededPreserved, pending: fixture.pending.map((p: any) => p.input.projectId), events: fixture.events, closed })
    }
    const target = join(home, 'board.html')
    await writeFile(target, '<!doctype html><meta charset="utf-8"><style>' + css + '</style><div id="surface"></div><pre id="result"></pre><script>' +
      built.outputFiles[0].text.replaceAll('</script', '<\\/script') + ';(' + probe.toString() + ')().catch(e=>document.querySelector("#result").textContent=JSON.stringify({error:String(e)}))</script>')
    const { stdout } = await renderFile(browser!, ['--headless','--disable-gpu','--disable-background-networking','--disable-extensions',
      '--virtual-time-budget=5000','--window-size=1120,900','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(target).href],
      { encoding:'utf8',timeout:20_000,maxBuffer:8_000_000,windowsHide:true })
    const actual = JSON.parse(stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1] ?? '{}')
    expect(actual).toEqual({ left:true, stale:{events:[],preserved:true}, batchedClosed:true, supersededPreserved:true, pending:['p1','p1','p1','p1'],
      events:[['select','current'],['notice','只读审计已建单，确认后可从看板启动。']],closed:true })
  } finally { await rm(home, { recursive:true,force:true,maxRetries:3 }) }
}, 25_000)

it.skipIf(!browser)('preserves the actual Board requirement composer across binding and prompt failures before one successful retry', async () => {
  const scratch = join(root, '..', 'tmp', 'review-remediation-d5ff1771', 'scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'requirement-real-store-'))
  try {
    const pkg = join(root, 'packages/dev-workbench')
    const built = await build({
      stdin: { resolveDir: pkg, loader: 'jsx', contents: [
        "import React from 'react';import {createRoot} from 'react-dom/client';import {SuperagentBoard} from './src/superagent/client/BoardPanel.tsx';import {SuperagentStore} from './src/superagent/client/store.ts';",
        "const project={id:'p1',name:'Project 1',projectRoot:'/fixture/p1'};const workspace={workspaceRoot:'/fixture',projects:[project],selectedProjectId:'p1',agents:[],maxConcurrentWorkers:1};",
        "const ok=value=>({ok:true,value});const fail=message=>({ok:false,error:{message}});let mode='binding';const prompts=[];const api={workspace:async()=>ok(workspace),board:async()=>ok({project,tickets:[],tasks:[],agents:[],assignments:[],approvals:[]}),workflow:async()=>fail('no workflow'),projectPolicy:async()=>fail('no policy'),workbenchContext:async()=>ok([{kind:'requirement',id:'REQ-1',title:'Existing source',summary:'seed',moduleId:'core'}]),orchestratorId:async()=>ok({sessionId:'fixture'}),ensureOrchestrator:async(_,sessionId)=>mode==='binding'?fail('binding unavailable'):ok({sessionId,created:false})};",
        "const store=new SuperagentStore(api);const idle=async()=>{};const service={uiWorkspace:{openSession:()=>{},openWorkspace:idle},workspaces:{create:async()=>({workspaceId:'ws'}),sessionState:()=>({archived:new Set(),pinned:new Set()}),unarchiveSession:idle,pinSession:idle},sessions:{create:async x=>x.sessionId,refresh:idle,rename:idle,prompt:async(id,text)=>{prompts.push({id,text,mode});if(mode==='prompt')throw Error('prompt unavailable')}},openBoardTab:()=>{},openConversation:()=>{}};",
        "window.fixture={store,prompts,mode:x=>mode=x};createRoot(document.querySelector('#surface')).render(<SuperagentBoard store={store} services={service} sessionId='fixture'/>);",
      ].join('\n') },
      nodePaths: [join(pkg, 'node_modules')], platform: 'browser', bundle: true, format: 'iife', jsx: 'automatic', write: false,
      define: { 'process.env.NODE_ENV': '"production"' },
    })
    const css = await readFile(join(pkg, 'src/superagent/client/styles.css'), 'utf8')
    const probe = async () => {
      const wait = () => new Promise(resolve => setTimeout(resolve, 100))
      const fixture = (window as any).fixture
      const dialog = () => document.querySelector<HTMLElement>('[role=dialog][aria-labelledby=sa-req-title]')
      const intent = 'keep the original requirement draft'
      const ac = 'retry without losing content'
      const openAndFill = async () => {
        document.querySelector<HTMLButtonElement>('.sa-write-btn')!.click(); await wait()
        const inputs = dialog()!.querySelectorAll<HTMLTextAreaElement>('textarea')
        for (const [input, value] of [[inputs[0], intent], [inputs[1], ac]] as const) {
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, value)
          input.dispatchEvent(new Event('input', { bubbles: true }))
        }
        dialog()!.querySelector<HTMLInputElement>('input[type=checkbox]')!.click(); await wait()
      }
      const submit = async () => { dialog()!.querySelector<HTMLButtonElement>('button.primary')!.click(); await wait(); await wait() }
      const preserved = (original: HTMLElement | null, failure: string) => {
        const current=dialog()
        return Boolean(current && original===current && current.querySelectorAll('textarea')[0]?.value===intent &&
          current.querySelectorAll('textarea')[1]?.value===ac && current.querySelector<HTMLInputElement>('input[type=checkbox]')?.checked &&
          !current.querySelector<HTMLButtonElement>('button.primary')?.disabled && current.querySelector('.sa-app-error')?.textContent?.includes(failure))
      }
      await wait(); await wait(); await openAndFill()
      const original = dialog()
      await submit()
      const bindingPreserved = preserved(original, '主控会话创建失败')
      fixture.mode('prompt')
      if (!dialog()) await openAndFill()
      const promptDialog=dialog()
      await submit()
      const promptPreserved=preserved(promptDialog,'prompt unavailable')
      fixture.mode('success')
      if (!dialog()) await openAndFill()
      await submit()
      document.querySelector('#result')!.textContent=JSON.stringify({bindingPreserved,promptPreserved,closed:!dialog(),
        notice:document.querySelectorAll('.sa-app-notice').length, prompts:fixture.prompts.map((p:any)=>({mode:p.mode,id:p.id,hasDraft:p.text.includes(intent)&&p.text.includes(ac)&&p.text.includes('REQ-1')}))})
    }
    const target = join(home, 'board.html')
    await writeFile(target, '<!doctype html><meta charset="utf-8"><style>' + css + '</style><div id="surface"></div><pre id="result"></pre><script>' +
      built.outputFiles[0].text.replaceAll('</script', '<\\/script') + ';(' + probe.toString() + ')().catch(e=>document.querySelector("#result").textContent=JSON.stringify({error:String(e)}))</script>')
    const { stdout } = await renderFile(browser!, ['--headless','--disable-gpu','--disable-background-networking','--disable-extensions',
      '--virtual-time-budget=5000','--window-size=1120,900','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(target).href],
      { encoding:'utf8',timeout:20_000,maxBuffer:8_000_000,windowsHide:true })
    const actual = JSON.parse(stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1] ?? '{}')
    expect(actual).toEqual({bindingPreserved:true,promptPreserved:true,closed:true,notice:1,
      prompts:[{mode:'prompt',id:'fixture',hasDraft:true},{mode:'success',id:'fixture',hasDraft:true}]})
  } finally { await rm(home, { recursive:true,force:true,maxRetries:3 }) }
}, 25_000)
it.skipIf(!browser)('never applies a completed Work draft to a different Work or project and keeps the new draft actionable', async () => {
  const scratch = join(root, '..', 'tmp', 'review-remediation-d5ff1771', 'scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'work-draft-scope-'))
  try {
    const pkg=join(root,'packages/dev-workbench')
    const built=await build({stdin:{resolveDir:pkg,loader:'jsx',contents:`
      import React from 'react';import {createRoot} from 'react-dom/client';import {SuperagentBoard} from './src/superagent/client/BoardPanel.tsx';import {SuperagentStore} from './src/superagent/client/store.ts';
      const projects=['p1','p2'].map(id=>({id,name:id,projectRoot:'/fixture/'+id})),workspace={workspaceRoot:'/fixture',projects,selectedProjectId:'p1',agents:[],maxConcurrentWorkers:1}
      const ok=value=>({ok:true,value}),fail=message=>({ok:false,error:{message}}),reads=[],pending=[],drafts={}
      const project=id=>projects.find(p=>p.id===id),projectOf=id=>id==='w3'?'p2':'p1';
      const api={workspace:async()=>ok(workspace),board:async id=>ok({project:project(id),tickets:[],tasks:[],agents:[],assignments:[],approvals:[]}),workflow:async()=>fail('no workflow'),projectPolicy:async()=>fail('no policy'),ticket:async id=>{reads.push(id);return ok({ticket:{ticketId:id,projectId:'p1',projectRoot:'/fixture/p1'}})}}
      const store=new SuperagentStore(api),root=createRoot(document.querySelector('#surface')),readWorkProject=async sessionId=>projectOf(sessionId.replace('session-',''))
      const service={scenarioDraft:async id=>drafts[id]===null?null:({draftId:'draft-'+id,projectId:projectOf(id),title:'Draft '+id,goal:'goal',acceptance:[],instructions:[],preview:{resolution:'resolved',diagnostics:[]}}),
        confirmScenarioDraft:(id,draftId)=>new Promise(resolve=>pending.push({id,draftId,resolve}))}
      const services={};const render=id=>root.render(<SuperagentBoard store={store} services={services} sessionId={'session-'+id} workId={id} readWorkProject={readWorkProject} workDraftService={service}/>)
      window.fixture={store,reads,pending,render,complete:(index,id)=>{drafts[pending[index].id]=null;pending[index].resolve({ticketId:id})}};render('w1')
    `},nodePaths:[join(pkg,'node_modules')],platform:'browser',bundle:true,format:'iife',jsx:'automatic',write:false,define:{'process.env.NODE_ENV':'"production"'}})
    const probe=async()=>{
      const f=(window as any).fixture
      const tick=()=>new Promise(resolve=>setTimeout(resolve,70))
      const current=()=>document.querySelector<HTMLElement>('.sa-work-draft-preview')
      const title=()=>current()?.querySelector('h3')?.textContent
      const until=async (fn:()=>boolean)=>{for(let i=0;i<35;i++){if(fn())return;await tick()}throw Error('fixture timeout '+title())}
      const click=()=>current()!.querySelector<HTMLButtonElement>('button.primary')!.click()
      await until(()=>title()==='Draft w1'); click(); await tick()
      f.render('w2');await until(()=>title()==='Draft w2')
      const sameWorkEnabled=!current()!.querySelector<HTMLButtonElement>('button.primary')!.disabled
      f.complete(0,'old-w1');await tick();await tick()
      const sameWorkPreserved=title()==='Draft w2'&&!f.store.snapshot().selectedTicketId&&!document.querySelector('.sa-main .sa-app-notice')
      await until(()=>title()==='Draft w2');click();await tick()
      f.render('w3');await until(()=>title()==='Draft w3')
      const otherProjectEnabled=!current()!.querySelector<HTMLButtonElement>('button.primary')!.disabled
      f.complete(1,'old-w2');await tick();await tick()
      const otherProjectPreserved=title()==='Draft w3'&&!f.store.snapshot().selectedTicketId&&!document.querySelector('.sa-main .sa-app-notice')
      document.querySelector('#result')!.textContent=JSON.stringify({sameWorkEnabled,sameWorkPreserved,otherProjectEnabled,otherProjectPreserved,reads:f.reads,pending:f.pending.map((p:any)=>p.id)})
    }
    const css=await readFile(join(pkg,'src/superagent/client/styles.css'),'utf8'),target=join(home,'board.html')
    await writeFile(target,'<!doctype html><meta charset="utf-8"><style>'+css+'</style><div id="surface"></div><pre id="result"></pre><script>'+
      built.outputFiles[0].text.replaceAll('</script','<\\/script')+';('+probe.toString()+')().catch(e=>document.querySelector("#result").textContent=JSON.stringify({error:String(e)}))</script>')
    const {stdout}=await renderFile(browser!,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--virtual-time-budget=12000','--window-size=1120,900','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(target).href],{encoding:'utf8',timeout:25000,maxBuffer:8000000,windowsHide:true})
    expect(JSON.parse(stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1]??'{}')).toEqual({sameWorkEnabled:true,sameWorkPreserved:true,otherProjectEnabled:true,otherProjectPreserved:true,reads:[],pending:['w1','w2']})
  } finally {await rm(home,{recursive:true,force:true,maxRetries:3})}
},30000)
it.skipIf(!browser)('keeps GitHub sync scope bound and disables sync after a lost save receipt until authoritative reload',async()=>{
  const scratch=join(root,'..','tmp','review-remediation-d5ff1771','scratch');await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'issues-receipt-'))
  try {
    const pkg=join(root,'packages/dev-workbench')
    const built=await build({stdin:{loader:'jsx',resolveDir:pkg,contents:`
      import React from 'react';import {createRoot} from 'react-dom/client';import {Feedback} from './src/client/modules/Feedback.tsx';
      const root=createRoot(document.querySelector('main'));let project='A',generation=0,resolveSync;
      const settings={A:{mode:'manual',intervalMinutes:30,labels:[],repository:'qa/a'},B:{mode:'manual',intervalMinutes:30,labels:[],repository:'qa/b'}};
      const forced=[],syncs=[];const state=()=>({filters:{projectId:project},workspace:{workspaceRoot:'/fixture'},contextGeneration:generation,loading:[]});
      const view=(id,imported=0)=>({ok:true,value:{settings:settings[id],repositorySource:'configured',imported,skipped:0}});
      const store={getSnapshot:state,viewFilter:()=>({query:'',module:'',status:'',priority:''}),loadAssets:async force=>{if(force)forced.push(project)},
        api:{issuesSettings:async id=>view(id),syncIssues:async id=>{syncs.push(id);return id==='A'?new Promise(resolve=>resolveSync=()=>resolve(view(id,1))):view(id)},
        setIssuesSettings:async({projectId,...values})=>{settings[projectId]=values;throw Error('Host wrote settings, response lost')}}};
      const render=id=>{project=id;generation++;root.render(<Feedback store={store} state={state()} onAgent={()=>{}}/>)};
      window.fixture={render,complete:()=>resolveSync(),forced,syncs};render('A');
    `},platform:'browser',bundle:true,format:'iife',write:false})
    const probe=async()=>{
      const f=(window as any).fixture;const tick=()=>new Promise(resolve=>setTimeout(resolve,60))
      const field=()=>document.querySelector<HTMLInputElement>('[aria-label="GitHub 仓库"]')!
      const button=(label:string)=>Array.from(document.querySelectorAll<HTMLButtonElement>('.twb-issues-github button')).find(b=>b.textContent===label)
      const until=async(fn:()=>boolean)=>{for(let i=0;i<35;i++){if(fn())return;await tick()}throw Error('fixture timeout')}
      const edit=(repo:string)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(field(),repo);field().dispatchEvent(new Event('input',{bubbles:true}))}
      await until(()=>field()?.value==='qa/a');button('立即同步')!.click();await tick()
      f.render('B');await until(()=>field()?.value==='qa/b');f.complete();await tick()
      const stalePreserved=f.forced.length===0&&field().value==='qa/b'
      edit('qa/host-committed');await tick();button('保存设置')!.click();await tick();await tick()
      const uncertainBlocked=field().disabled&&button('立即同步')!.disabled&&button('保存设置')!.disabled
      const reload=button('重新读取设置')
      let authoritative=false
      if(reload){reload.click();await until(()=>field()?.value==='qa/host-committed'&&!field().disabled);authoritative=!button('立即同步')!.disabled}
      else {edit('qa/b');await tick();button('立即同步')!.click()}
      document.querySelector('#result')!.textContent=JSON.stringify({stalePreserved,uncertainBlocked,authoritative,forced:f.forced,syncs:f.syncs})
    }
    const target=join(home,'fixture.html')
    await writeFile(target,'<!doctype html><meta charset="utf-8"><main></main><pre id="result"></pre><script>'+built.outputFiles[0].text+
      ';('+probe.toString()+')().catch(e=>document.querySelector("#result").textContent=JSON.stringify({error:String(e)}))</script>')
    const {stdout}=await renderFile(browser!,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--virtual-time-budget=5000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(target).href],{encoding:'utf8',timeout:20000,maxBuffer:4000000,windowsHide:true})
    expect(JSON.parse(stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1]??'{}')).toEqual({stalePreserved:true,uncertainBlocked:true,authoritative:true,forced:[],syncs:['A']})
  }finally{await rm(home,{recursive:true,force:true,maxRetries:3})}
},25000)

it.skipIf(!browser)('confirms unsaved dialog drafts inline without window.confirm, restores focus and blocks close while busy', async () => {
  const work=join(root,'packages/dev-workbench'),scratch=join(root,'..','tmp','workbench-draft-close-201','scratch')
  await mkdir(scratch,{recursive:true});const home=await mkdtemp(join(scratch,'draftclose-'));const target=join(home,'fixture.html')
  try {
    const built=await build({stdin:{loader:'jsx',resolveDir:work,contents:[
      "import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {useDialogFocus,dialogKeys,useDraftClose} from './src/client/ui.tsx';",
      "let confirmCalls=0;window.confirm=()=>{confirmCalls++;return true};",
      "function DraftDialog({onClose}){const [text,setText]=useState('');const [busy,setBusy]=useState(false);const ref=useDialogFocus(true);const {close,markChanged,confirmPrompt}=useDraftClose(onClose,busy);return <div ref={ref} onChangeCapture={markChanged} tabIndex={-1} role='dialog' aria-modal='true' onKeyDown={dialogKeys(ref,close)}><input id='draft' value={text} onChange={e=>setText(e.target.value)}/><button type='button' id='toggle-busy' onClick={()=>setBusy(v=>!v)}>Busy</button>{confirmPrompt}<button type='button' id='cancel' onClick={close}>取消</button></div>}",
      "function Fixture(){const [open,setOpen]=useState(false);return <><button type='button' id='trigger' onClick={()=>setOpen(true)}>Open</button>{open&&<DraftDialog onClose={()=>setOpen(false)}/>}</>}",
      "createRoot(document.querySelector('main')).render(<Fixture/>);",
      "const el=id=>document.getElementById(id);const key=k=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true,cancelable:true}));",
      "const btn=label=>[...document.querySelectorAll('button')].find(b=>b.textContent===label);",
      "const setVal=v=>{const input=el('draft');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,v);input.dispatchEvent(new Event('input',{bubbles:true}));};",
      "const start=()=>{if(!el('trigger')){setTimeout(start,20);return}el('trigger').focus();el('trigger').click();setTimeout(()=>{setVal('未保存草稿');setTimeout(()=>{el('draft').focus();key('Escape');setTimeout(()=>{const alertText=document.querySelector('[role=alert]')?.textContent||'';const singleDialog=document.querySelectorAll('[role=dialog]').length===1;const defaultFocus=document.activeElement?.textContent==='继续编辑';key('Escape');setTimeout(()=>{const escCancelled=!document.querySelector('[role=alert]')&&el('draft')?.value==='未保存草稿'&&document.activeElement===el('draft');key('Escape');setTimeout(()=>{btn('继续编辑').click();setTimeout(()=>{const btnCancelled=!document.querySelector('[role=alert]')&&el('draft')?.value==='未保存草稿'&&document.activeElement===el('draft');el('toggle-busy').click();setTimeout(()=>{el('draft').focus();key('Escape');setTimeout(()=>{const busyBlocked=!!document.querySelector('[role=dialog]')&&!document.querySelector('[role=alert]');el('toggle-busy').click();setTimeout(()=>{el('draft').focus();key('Escape');setTimeout(()=>{btn('放弃修改').click();setTimeout(()=>{document.querySelector('#result').textContent=JSON.stringify({alertText:alertText.includes('有未保存的修改。'),singleDialog,defaultFocus,escCancelled,btnCancelled,busyBlocked,closed:!document.querySelector('[role=dialog]'),restored:document.activeElement===el('trigger'),confirmCalls});},40)},40)},40)},40)},40)},40)},40)},40)},40)},40)},40)};setTimeout(start,30);",
    ].join('\n')},platform:'browser',bundle:true,format:'iife',write:false})
    const css=await readFile(join(work,'src/client/styles.css'),'utf8')
    await writeFile(target,'<!doctype html><meta charset="utf-8"><style>'+css+'</style><main class="twb twb-page"></main><pre id="result"></pre><script>'+built.outputFiles[0].text+'</script>','utf8')
    const {stdout}=await renderFile(browser!,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--virtual-time-budget=2500','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(target).href],{encoding:'utf8',timeout:20000,maxBuffer:4000000,windowsHide:true})
    const raw=stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1];expect(raw).toBeTruthy()
    expect(JSON.parse(raw!)).toEqual({alertText:true,singleDialog:true,defaultFocus:true,escCancelled:true,btnCancelled:true,busyBlocked:true,closed:true,restored:true,confirmCalls:0})
  }finally{await rm(home,{recursive:true,force:true,maxRetries:3})}
},25000)

it.skipIf(!browser)('keeps EvidenceImage media frames and diff slots height-stable across loading, loaded, 1x1 placeholder, error and responsive widths', async () => {
  const work = join(root, 'packages/dev-workbench')
  const scratch = join(root, '..', 'tmp', 'workbench-design-assets-201', 'scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'media-frame-'))
  const target = join(home, 'fixture.html')
  try {
    const built = await build({
      stdin: {
        loader: 'jsx',
        resolveDir: work,
        contents: [
          "import React, { useState } from 'react';",
          "import { createRoot } from 'react-dom/client';",
          "import { EvidenceImage } from './src/client/WorkUiDesignSection.tsx';",
          "const WIDE_IMG = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"320\" height=\"200\"><rect width=\"320\" height=\"200\" fill=\"#4a90e2\"/></svg>');",
          "const TALL_IMG = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"180\" height=\"360\"><rect width=\"180\" height=\"360\" fill=\"#27ae60\"/></svg>');",
          "const ONE_PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';",
          "function Fixture() {",
          "  const [phase, setPhase] = useState('loading');",
          "  window.setPhase = setPhase;",
          "  const shotProps = phase === 'loading' ? { loading: true, emptyLabel: '未加载' }",
          "    : phase === 'loaded' ? { src: WIDE_IMG }",
          "    : phase === 'placeholder' ? { src: ONE_PX }",
          "    : phase === 'recovered' ? { src: TALL_IMG }",
          "    : { error: '截图读取失败（无有效证据）' };",
          "  const diffLoading = phase === 'loading';",
          "  const diffError = phase === 'error' ? '对比读取失败' : undefined;",
          "  return <div id='wrap' style={{ width: '640px' }}>",
          "    <section className='twb-studio-evidence'>",
          "      <EvidenceImage className='twb-studio-media-frame' alt='确认版截图' {...shotProps} />",
          "      <button type='button' id='below-shot'>截图下方按钮</button>",
          "    </section>",
          "    <div className='twb-studio-visual-diff'>",
          "      <figure><figcaption>上一确认版</figcaption><EvidenceImage className='twb-studio-diff-frame' alt='上一确认版' src={phase === 'loaded' ? WIDE_IMG : undefined} loading={diffLoading} error={diffError} emptyLabel='正在读取上一确认版截图…' /></figure>",
          "      <figure><figcaption>当前确认版</figcaption><EvidenceImage className='twb-studio-diff-frame' alt='当前确认版' src={phase === 'loaded' ? TALL_IMG : undefined} loading={diffLoading} error={diffError} emptyLabel='正在读取当前确认版截图…' /></figure>",
          "    </div>",
          "    <button type='button' id='below-diff'>对比下方按钮</button>",
          "  </div>;",
          "}",
          "createRoot(document.querySelector('main')).render(<Fixture />);",
          "const wait = ms => new Promise(resolve => setTimeout(resolve, ms));",
          "const until = async fn => { for (let i = 0; i < 40; i++) { if (fn()) return; await wait(30); } throw new Error('timeout'); };",
          "const measure = () => {",
          "  const frame = document.querySelector('.twb-studio-media-frame');",
          "  const diffs = [...document.querySelectorAll('.twb-studio-diff-frame')];",
          "  const wrap = document.getElementById('wrap');",
          "  return {",
          "    state: frame.getAttribute('data-shot-state'),",
          "    text: frame.textContent,",
          "    frameW: Math.round(frame.getBoundingClientRect().width),",
          "    frameH: Math.round(frame.getBoundingClientRect().height),",
          "    belowShotTop: Math.round(document.getElementById('below-shot').getBoundingClientRect().top),",
          "    diffHeights: diffs.map(node => Math.round(node.getBoundingClientRect().height)),",
          "    belowDiffTop: Math.round(document.getElementById('below-diff').getBoundingClientRect().top),",
          "    fitsWrap: frame.getBoundingClientRect().right <= wrap.getBoundingClientRect().right + 1,",
          "  };",
          "};",
          "(async () => {",
          "  await until(() => !!document.querySelector('.twb-studio-media-frame'));",
          "  const loading = measure();",
          "  window.setPhase('loaded');",
          "  await until(() => { const img = document.querySelector('.twb-studio-media-frame img'); return !!img && img.complete && img.naturalWidth > 1; });",
          "  const loaded = measure();",
          "  window.setPhase('placeholder');",
          "  await until(() => document.querySelector('.twb-studio-media-frame')?.getAttribute('data-shot-state') === 'placeholder');",
          "  const placeholder = measure();",
          "  window.setPhase('recovered');",
          "  await until(() => { const img = document.querySelector('.twb-studio-media-frame img'); return !!img && img.complete && img.naturalWidth > 1; });",
          "  const recovered = measure();",
          "  window.setPhase('error');",
          "  await until(() => document.querySelector('.twb-studio-media-frame')?.getAttribute('data-shot-state') === 'error');",
          "  const errored = measure();",
          "  document.getElementById('wrap').style.width = '320px';",
          "  await wait(40);",
          "  const narrow = measure();",
          "  document.querySelector('#result').textContent = JSON.stringify({ loading, loaded, placeholder, recovered, errored, narrow });",
          "})().catch(err => { document.querySelector('#result').textContent = JSON.stringify({ error: String(err) }); });",
        ].join('\n'),
      },
      platform: 'browser',
      bundle: true,
      format: 'iife',
      write: false,
    })
    const css = await readFile(join(work, 'src/client/styles.css'), 'utf8')
    await writeFile(target, '<!doctype html><meta charset="utf-8"><style>' + css + '</style><main class="twb twb-page"></main><pre id="result"></pre><script>' + built.outputFiles[0].text + '</script>', 'utf8')
    const { stdout } = await renderFile(browser!, [
      '--headless', '--disable-gpu', '--disable-background-networking', '--disable-extensions',
      '--virtual-time-budget=3000', '--user-data-dir=' + join(home, 'profile'),
      '--dump-dom', pathToFileURL(target).href,
    ], { encoding: 'utf8', timeout: 20_000, maxBuffer: 4_000_000, windowsHide: true })
    const raw = stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1]
    expect(raw, 'Chromium should report media frame measurements').toBeTruthy()
    const result = JSON.parse(raw!)
    expect(result.error).toBeUndefined()
    expect(result.loading.state).toBe('loading')
    expect(result.loaded.state).toBe('image')
    expect(result.placeholder.state).toBe('placeholder')
    expect(result.placeholder.text).toContain('无有效证据')
    expect(result.recovered.state).toBe('image')
    expect(result.errored.state).toBe('error')
    expect(result.loading.frameH).toBeGreaterThan(100)
    for (const sample of [result.loaded, result.placeholder, result.recovered, result.errored]) {
      expect(Math.abs(sample.frameH - result.loading.frameH)).toBeLessThanOrEqual(1)
      expect(Math.abs(sample.belowShotTop - result.loading.belowShotTop)).toBeLessThanOrEqual(1)
    }
    expect(result.loading.diffHeights).toHaveLength(2)
    expect(result.loading.diffHeights[0]).toBeGreaterThan(100)
    expect(result.loading.diffHeights[0]).toBe(result.loading.diffHeights[1])
    expect(Math.abs(result.loaded.diffHeights[0] - result.loading.diffHeights[0])).toBeLessThanOrEqual(1)
    expect(Math.abs(result.loaded.diffHeights[1] - result.loading.diffHeights[1])).toBeLessThanOrEqual(1)
    expect(Math.abs(result.loaded.belowDiffTop - result.loading.belowDiffTop)).toBeLessThanOrEqual(1)
    expect(Math.abs(result.errored.belowDiffTop - result.loading.belowDiffTop)).toBeLessThanOrEqual(1)
    expect(result.narrow.fitsWrap).toBe(true)
    expect(result.narrow.frameW).toBeLessThan(result.loaded.frameW)
    expect(result.narrow.frameH).toBeGreaterThan(0)
    expect(result.narrow.frameH).toBeLessThan(result.loaded.frameH)
  } finally {
    await rm(home, { recursive: true, force: true, maxRetries: 3 })
  }
}, 25_000)

it.skipIf(!browser)('keeps Agent Center Overview skeleton geometry aligned with loaded layout at desktop and phone widths and avoids duplicate card actions', async () => {
  const work = join(root, 'packages/dev-workbench')
  const scratch = join(root, '..', 'tmp', 'workbench-overview-201', 'scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'ac-overview-'))
  const target = join(home, 'fixture.html')
  try {
    const built = await build({
      stdin: {
        loader: 'jsx',
        resolveDir: work,
        contents: [
          "import React, { useState } from 'react';",
          "import { createRoot } from 'react-dom/client';",
          "import { Overview, EMPTY_OVERVIEW_FILTER } from './src/client/modules/agentCenter/Overview.tsx';",
          "const makeView = (id, name, workTitle) => ({",
          "  projectId: id, name, root: 'H:/workspace/' + id, stale: false, updatedAt: '2026-12-28T00:00:00Z', level: 'ok', reasons: [],",
          "  counts: { total: 2, active: 1, running: 1, queued: 0, review: 0, blocked: 0, paused: 0, ready: 0, failed: 0, completed: 1, cancelled: 0, pendingApprovals: 0, attention: 0 },",
          "  current: { ticketId: id + '-T1', title: workTitle, statusLabel: '进行中', stageLabel: '开发', agentName: '开发 Agent', updatedAt: '2026-12-28T00:00:00Z' },",
          "});",
          "const normalViews = [makeView('p1', '项目甲', '总览骨架对齐'), makeView('p2', '项目乙', '卡片动作收敛'), makeView('p3', '项目丙', '移动端适配')];",
          "const emptyHealth = { projects: 0, failedProjects: 0, tickets: 0, runningSlots: 0, maxSlots: 0, queue: 0, pendingHuman: 0, pendingApprovals: 0, failed: 0, effectsFailed: 0, stale: false, workerMismatch: false };",
          "const loadedHealth = { projects: 3, failedProjects: 0, tickets: 6, runningSlots: 1, maxSlots: 2, queue: 1, pendingHuman: 0, pendingApprovals: 0, failed: 0, effectsFailed: 0, updatedAt: '2026-12-28T00:00:00Z', stale: false, workerMismatch: false };",
          "const openedProjects = []; const openedOrch = []; let refreshCalls = 0;",
          "function Fixture() {",
          "  const [phase, setPhase] = useState('loading');",
          "  const [width, setWidth] = useState(1200);",
          "  window.setFixture = (nextPhase, nextWidth) => { if (nextWidth !== undefined) setWidth(nextWidth); setPhase(nextPhase); };",
          "  const views = phase === 'loaded' ? normalViews : [];",
          "  const health = phase === 'loaded' ? loadedHealth : emptyHealth;",
          "  const loading = phase === 'loading';",
          "  const error = phase === 'error' ? '主机连接超时' : undefined;",
          "  return <div id='vp' className='twb-viewport' style={{ width: width + 'px' }}><main className='twb twb-page'><div className='twb-shell'>",
          "    <Overview views={views} health={health} loading={loading} error={error} query='' onQuery={() => {}} filter={EMPTY_OVERVIEW_FILTER} onFilter={() => {}} sort='risk' onSort={() => {}} onOpenProject={id => openedProjects.push(id)} onOpenOrchestrator={id => openedOrch.push(id)} onRefresh={() => { refreshCalls += 1; }} onOpenProjects={() => {}} onOpenConfig={() => {}} />",
          "  </div></main></div>;",
          "}",
          "createRoot(document.querySelector('#app')).render(<Fixture />);",
          "const wait = ms => new Promise(resolve => setTimeout(resolve, ms));",
          "const until = async fn => { for (let i = 0; i < 40; i++) { if (fn()) return; await wait(30); } throw new Error('timeout'); };",
          "const uniqueCols = nodes => new Set([...nodes].map(node => Math.round(node.getBoundingClientRect().left))).size;",
          "const measure = () => {",
          "  const page = document.querySelector('.twb-page');",
          "  const overview = document.querySelector('.twb-ac-overview');",
          "  const originTop = overview.getBoundingClientRect().top;",
          "  const health = overview.querySelector('.twb-ac-health');",
          "  const toolbar = overview.querySelector('.twb-ac-toolbar');",
          "  const cards = [...overview.querySelectorAll('.twb-ac-grid > *')];",
          "  const firstCard = cards[0];",
          "  return {",
          "    busy: overview.getAttribute('aria-busy'),",
          "    statusCount: overview.querySelectorAll('[role=\"status\"]').length,",
          "    statusText: overview.querySelector('[role=\"status\"]')?.textContent || '',",
          "    text: overview.textContent?.trim() || '',",
          "    hasLoadingBlock: !!overview.querySelector('.twb-ac-loading, .twb-inline-loading'),",
          "    interactiveCount: overview.querySelectorAll('button, input, select, a[href], [role=\"button\"], [tabindex]').length,",
          "    hasAlert: !!overview.querySelector('[role=\"alert\"]'),",
          "    healthCols: health ? uniqueCols(health.querySelectorAll('.twb-ac-health-item')) : 0,",
          "    gridCols: uniqueCols(cards),",
          "    healthH: health ? Math.round(health.getBoundingClientRect().height) : 0,",
          "    toolbarH: toolbar ? Math.round(toolbar.getBoundingClientRect().height) : 0,",
          "    firstCardTop: firstCard ? Math.round(firstCard.getBoundingClientRect().top - originTop) : -1,",
          "    overflowX: Math.round(page.scrollWidth - page.clientWidth),",
          "  };",
          "};",
          "(async () => {",
          "  await until(() => !!document.querySelector('.twb-ac-overview-loading'));",
          "  const desktopLoading = measure();",
          "  window.setFixture('loaded', 1200);",
          "  await until(() => document.querySelectorAll('article.twb-ac-project').length === 3);",
          "  const desktopLoaded = measure();",
          "  const articles = [...document.querySelectorAll('article.twb-ac-project')];",
          "  const cardTitleTags = articles.map(card => card.querySelector('.twb-ac-project-title')?.tagName);",
          "  const canvasActionCounts = articles.map(card => card.querySelectorAll('button[aria-label^=\"打开项目画布：\"]').length);",
          "  const orchActionCounts = articles.map(card => card.querySelectorAll('button[aria-label^=\"打开主控会话：\"]').length);",
          "  const footerText = document.querySelector('.twb-ac-overview-foot')?.textContent || '';",
          "  const targetCard = articles.find(card => card.getAttribute('aria-label') === '项目 项目甲 的运行摘要');",
          "  if (!targetCard) throw new Error('missing 项目甲 article; found aria-labels: ' + JSON.stringify(articles.map(card => card.getAttribute('aria-label'))));",
          "  const targetTitle = targetCard.querySelector('.twb-ac-project-title');",
          "  if (!targetTitle) throw new Error('missing .twb-ac-project-title in 项目甲 article');",
          "  targetTitle.click();",
          "  await wait(20);",
          "  const afterTitleClick = { projects: [...openedProjects], orch: [...openedOrch] };",
          "  const targetCanvasBtn = targetCard.querySelector('button[aria-label=\"打开项目画布：项目甲\"]');",
          "  if (!targetCanvasBtn) throw new Error('missing canvas action button in 项目甲 article');",
          "  const targetOrchBtn = targetCard.querySelector('button[aria-label=\"打开主控会话：项目甲\"]');",
          "  if (!targetOrchBtn) throw new Error('missing orchestrator action button in 项目甲 article');",
          "  targetCanvasBtn.click();",
          "  targetOrchBtn.click();",
          "  await wait(20);",
          "  window.setFixture('loading', 390);",
          "  await until(() => !!document.querySelector('.twb-ac-overview-loading') && Math.round(document.getElementById('vp').getBoundingClientRect().width) === 390);",
          "  const phoneLoading = measure();",
          "  window.setFixture('loaded', 390);",
          "  await until(() => document.querySelectorAll('article.twb-ac-project').length === 3);",
          "  const phoneLoaded = measure();",
          "  window.setFixture('empty', 1200);",
          "  await until(() => (document.querySelector('.twb-ac-overview')?.textContent || '').includes('工作区还没有项目'));",
          "  const emptyState = { busy: document.querySelector('.twb-ac-overview').getAttribute('aria-busy'), hasAlert: !!document.querySelector('[role=\"alert\"]'), hasWorkspaceBtn: [...document.querySelectorAll('button')].some(b => b.textContent.includes('去工作空间')) };",
          "  window.setFixture('error', 1200);",
          "  await until(() => !!document.querySelector('[role=\"alert\"]'));",
          "  const retryBtn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('重新读取'));",
          "  retryBtn?.click();",
          "  await wait(20);",
          "  const errorState = { busy: document.querySelector('.twb-ac-overview').getAttribute('aria-busy'), hasAlert: !!document.querySelector('[role=\"alert\"]'), text: document.querySelector('.twb-ac-overview')?.textContent || '', refreshCalls };",
          "  document.querySelector('#result').textContent = JSON.stringify({ desktopLoading, desktopLoaded, cardTitleTags, canvasActionCounts, orchActionCounts, footerText, afterTitleClick, openedProjects, openedOrch, phoneLoading, phoneLoaded, emptyState, errorState });",
          "})().catch(err => { document.querySelector('#result').textContent = JSON.stringify({ error: String(err) }); });",
        ].join('\n'),
      },
      platform: 'browser',
      bundle: true,
      format: 'iife',
      write: false,
    })
    const css = await readFile(join(work, 'src/client/styles.css'), 'utf8')
    await writeFile(target, '<!doctype html><meta charset="utf-8"><style>' + css + '</style><div id="app"></div><pre id="result"></pre><script>' + built.outputFiles[0].text + '</script>', 'utf8')
    const { stdout } = await renderFile(browser!, [
      '--headless', '--disable-gpu', '--disable-background-networking', '--disable-extensions',
      '--no-first-run', '--window-size=1400,1200', '--virtual-time-budget=3000',
      '--user-data-dir=' + join(home, 'profile'), '--dump-dom', pathToFileURL(target).href,
    ], { encoding: 'utf8', timeout: 20_000, maxBuffer: 4_000_000, windowsHide: true })
    const raw = stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1]
    expect(raw, 'Chromium should report Overview skeleton and card measurements').toBeTruthy()
    const result = JSON.parse(raw!)
    expect(result.error).toBeUndefined()
    for (const sample of [result.desktopLoading, result.phoneLoading]) {
      expect(sample.busy).toBe('true')
      expect(sample.statusCount).toBe(1)
      expect(sample.statusText).toBe('正在读取各项目的运行状态…')
      expect(sample.text).toBe('正在读取各项目的运行状态…')
      expect(sample.hasLoadingBlock).toBe(false)
      expect(sample.interactiveCount).toBe(0)
      expect(sample.hasAlert).toBe(false)
      expect(sample.overflowX, JSON.stringify(sample)).toBeLessThanOrEqual(1)
    }
    const desktopDiag = JSON.stringify({ desktopLoading: result.desktopLoading, desktopLoaded: result.desktopLoaded })
    expect(result.desktopLoading.healthCols, desktopDiag).toBe(result.desktopLoaded.healthCols)
    expect(result.desktopLoading.gridCols, desktopDiag).toBe(result.desktopLoaded.gridCols)
    expect(Math.abs(result.desktopLoading.toolbarH - result.desktopLoaded.toolbarH), desktopDiag).toBeLessThanOrEqual(12)
    expect(Math.abs(result.desktopLoading.firstCardTop - result.desktopLoaded.firstCardTop), desktopDiag).toBeLessThanOrEqual(24)
    expect(result.desktopLoaded.overflowX, desktopDiag).toBeLessThanOrEqual(1)

    const phoneDiag = JSON.stringify({ phoneLoading: result.phoneLoading, phoneLoaded: result.phoneLoaded })
    expect(result.phoneLoading.healthCols, phoneDiag).toBe(result.phoneLoaded.healthCols)
    expect(result.phoneLoading.gridCols, phoneDiag).toBe(1)
    expect(result.phoneLoaded.gridCols, phoneDiag).toBe(1)
    expect(Math.abs(result.phoneLoading.toolbarH - result.phoneLoaded.toolbarH), phoneDiag).toBeLessThanOrEqual(16)
    expect(Math.abs(result.phoneLoading.firstCardTop - result.phoneLoaded.firstCardTop), phoneDiag).toBeLessThanOrEqual(48)
    expect(result.phoneLoaded.overflowX, phoneDiag).toBeLessThanOrEqual(1)

    expect(result.cardTitleTags).toEqual(['H2', 'H2', 'H2'])
    expect(result.canvasActionCounts).toEqual([1, 1, 1])
    expect(result.orchActionCounts).toEqual([1, 1, 1])
    expect(result.footerText).toContain('共 3 个项目。')
    expect(result.footerText).not.toContain('点项目卡进入项目画布')
    expect(result.afterTitleClick).toEqual({ projects: [], orch: [] })
    expect(result.openedProjects).toEqual(['p1'])
    expect(result.openedOrch).toEqual(['p1'])

    expect(result.emptyState).toEqual({ busy: null, hasAlert: false, hasWorkspaceBtn: true })
    expect(result.errorState.busy).toBeNull()
    expect(result.errorState.hasAlert).toBe(true)
    expect(result.errorState.text).toContain('工作区运行状态读取失败')
    expect(result.errorState.text).toContain('主机连接超时')
    expect(result.errorState.refreshCalls).toBe(1)
  } finally {
    await rm(home, { recursive: true, force: true, maxRetries: 3 })
  }
}, 25_000)

it.skipIf(!browser)('distinguishes unknown vs refused Home handoff recovery without duplicate Works or raw errors', async () => {
  const work = join(root, 'packages/dev-workbench')
  const scratch = join(root, '..', 'tmp', 'workbench-home-recovery', 'scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'home-recovery-'))
  const target = join(home, 'fixture.html')
  try {
    const built = await build({
      stdin: {
        loader: 'jsx',
        resolveDir: work,
        contents: [
          "import React, { useState } from 'react';",
          "import { createRoot } from 'react-dom/client';",
          "import { Home } from './src/client/modules/Home.tsx';",
          "const works = []; const created = []; const openCalls = []; const notifications = []; const filters = []; const navigated = [];",
          "let seq = 0; let openMode = 'unknown'; let notifyThrows = false;",
          "const store = {",
          "  api: {",
          "    listWorks: async () => ({ ok: true, value: [...works] }),",
          "    createWork: async (input) => {",
          "      const workId = 'work-raw-id-' + (++seq);",
          "      const row = { workId, title: input.title, goal: input.goal, status: 'draft', priority: input.priority || 'normal' };",
          "      works.push(row);",
          "      created.push({ workId, title: input.title, idempotencyKey: input.idempotencyKey });",
          "      return { ok: true, value: { work: row } };",
          "    },",
          "  },",
          "  notify: (msg) => { if (notifyThrows) { throw new Error('toast host failed'); } notifications.push(msg); },",
          "  setViewFilter: (view, filter) => filters.push({ view, filter }),",
          "};",
          "const services = {",
          "  superagentWorkControl: {",
          "    open: async (workId, options) => {",
          "      openCalls.push({ workId, options });",
          "      if (openMode === 'unknown') { const err = new Error('ETIMEDOUT transport dropped'); err.kickoffOutcome = 'unknown'; throw err; }",
          "      if (openMode === 'accepted-nav-fail') { const err = new Error('E_PANEL_MOUNT nav failed'); err.kickoffOutcome = 'accepted'; throw err; }",
          "      if (openMode === 'refused-then-accept') { openMode = 'accept'; const err = new Error('ECONNREFUSED socket closed'); err.kickoffOutcome = 'refused'; throw err; }",
          "      if (openMode === 'preinvoke-fail') { throw new Error('EHOSTUNREACH raw error'); }",
          "      return { kickoffOutcome: 'accepted' };",
          "    },",
          "  },",
          "};",
          "function Fixture() {",
          "  const [projectId, setProjectId] = useState('proj-1');",
          "  return <main className='twb twb-page'><Home store={store} state={{ workspace: { projects: [{ id: 'proj-1', name: '示例项目' }] } }} navigate={view => navigated.push(view)} services={services} projectId={projectId} onProjectChange={setProjectId} /></main>;",
          "}",
          "createRoot(document.querySelector('#app')).render(<Fixture />);",
          "const wait = ms => new Promise(resolve => setTimeout(resolve, ms));",
          "const until = async fn => { for (let i = 0; i < 60; i++) { if (fn()) return; await wait(25); } throw new Error('timeout'); };",
          "const goalInput = () => document.querySelector('[data-home-goal]');",
          "const findBtn = (rootEl, label) => [...rootEl.querySelectorAll('button')].find(b => b.textContent.includes(label));",
          "const setGoal = text => { const el = goalInput(); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, text); el.dispatchEvent(new Event('input', { bubbles: true })); };",
          "(async () => {",
          "  await until(() => !!goalInput() && !goalInput().disabled);",
          "  setGoal('分析登录超时');",
          "  await until(() => !findBtn(document, '交给主控安排').disabled);",
          "  findBtn(document, '交给主控安排').click();",
          "  await until(() => !!document.querySelector('[role=\"alert\"]'));",
          "  const unknownAlert = document.querySelector('[role=\"alert\"]');",
          "  const unknownButtons = [...unknownAlert.querySelectorAll('button')].map(b => b.textContent);",
          "  const unknownState = { text: unknownAlert.textContent, buttons: unknownButtons, locked: goalInput().disabled, createdCount: created.length, openCalls: [...openCalls], notifications: [...notifications] };",
          "  findBtn(unknownAlert, '查看已创建工作').click();",
          "  await wait(20);",
          "  const afterUnknownView = { filters: [...filters], navigated: [...navigated], openCallsCount: openCalls.length, createdCount: created.length };",
          "  findBtn(unknownAlert, '暂不交接，继续新建').click();",
          "  await until(() => !document.querySelector('[role=\"alert\"]') && !goalInput().disabled);",
          "  const afterUnknownDismiss = { unlocked: !goalInput().disabled, worksCount: works.length, createdCount: created.length, openCallsCount: openCalls.length };",
          "  openMode = 'refused-then-accept';",
          "  setGoal('修复支付回调幂等');",
          "  await until(() => !findBtn(document, '交给主控安排').disabled);",
          "  findBtn(document, '交给主控安排').click();",
          "  await until(() => !!document.querySelector('[role=\"alert\"]'));",
          "  const refusedAlert = document.querySelector('[role=\"alert\"]');",
          "  const refusedButtons = [...refusedAlert.querySelectorAll('button')].map(b => b.textContent);",
          "  const refusedState = { text: refusedAlert.textContent, buttons: refusedButtons, locked: goalInput().disabled, createdCount: created.length, lastOpen: openCalls.at(-1) };",
          "  findBtn(refusedAlert, '查看已创建工作').click();",
          "  await wait(20);",
          "  findBtn(refusedAlert, '重试发送规划请求').click();",
          "  await until(() => !document.querySelector('[role=\"alert\"]') && notifications.length === 1);",
          "  const afterRetryAccepted = { unlocked: !goalInput().disabled, createdCount: created.length, lastOpen: openCalls.at(-1), notifications: [...notifications] };",
          "  openMode = 'preinvoke-fail';",
          "  setGoal('补齐边界单测');",
          "  await until(() => !findBtn(document, '交给主控安排').disabled);",
          "  findBtn(document, '交给主控安排').click();",
          "  await until(() => !!document.querySelector('[role=\"alert\"]'));",
          "  const preinvokeAlert = document.querySelector('[role=\"alert\"]');",
          "  const preinvokeText = preinvokeAlert.textContent;",
          "  findBtn(preinvokeAlert, '暂不交接，继续新建').click();",
          "  await until(() => !document.querySelector('[role=\"alert\"]') && !goalInput().disabled);",
          "  openMode = 'accept';",
          "  setGoal('继续新建的工作');",
          "  await until(() => !findBtn(document, '交给主控安排').disabled);",
          "  findBtn(document, '交给主控安排').click();",
          "  await until(() => notifications.length === 2);",
          "  const afterContinueNew = { createdIds: created.map(item => item.workId), lastOpen: openCalls.at(-1), notifications: [...notifications], filters: [...filters], navigated: [...navigated] };",
          "  openMode = 'accepted-nav-fail';",
          "  setGoal('验证已受理但页面未打开');",
          "  await until(() => !findBtn(document, '交给主控安排').disabled);",
          "  findBtn(document, '交给主控安排').click();",
          "  await until(() => !!document.querySelector('[role=\"alert\"]'));",
          "  const acceptedNavAlert = document.querySelector('[role=\"alert\"]');",
          "  const acceptedNavButtons = [...acceptedNavAlert.querySelectorAll('button')].map(b => b.textContent);",
          "  const acceptedNavState = { text: acceptedNavAlert.textContent, buttons: acceptedNavButtons, locked: goalInput().disabled, createdCount: created.length, openCallsCount: openCalls.length, lastOpen: openCalls.at(-1), notificationsCount: notifications.length };",
          "  findBtn(acceptedNavAlert, '查看已创建工作').click();",
          "  await wait(20);",
          "  const afterAcceptedNavView = { lastFilter: filters.at(-1), navigatedCount: navigated.length, openCallsCount: openCalls.length, createdCount: created.length };",
          "  findBtn(acceptedNavAlert, '继续新建').click();",
          "  await until(() => !document.querySelector('[role=\"alert\"]') && !goalInput().disabled);",
          "  const afterAcceptedNavDismiss = { unlocked: !goalInput().disabled, createdCount: created.length, openCallsCount: openCalls.length };",
          "  openMode = 'accept'; notifyThrows = true;",
          "  setGoal('验证通知异常不误报未发送');",
          "  await until(() => !findBtn(document, '交给主控安排').disabled);",
          "  findBtn(document, '交给主控安排').click();",
          "  await until(() => openCalls.length === 7 && !goalInput().disabled);",
          "  await wait(30);",
          "  const afterNotifyThrow = { hasAlert: !!document.querySelector('[role=\"alert\"]'), unlocked: !goalInput().disabled, createdCount: created.length, openCallsCount: openCalls.length, lastOpen: openCalls.at(-1) };",
          "  document.querySelector('#result').textContent = JSON.stringify({ unknownState, afterUnknownView, afterUnknownDismiss, refusedState, afterRetryAccepted, preinvokeText, afterContinueNew, acceptedNavState, afterAcceptedNavView, afterAcceptedNavDismiss, afterNotifyThrow });",
          "})().catch(err => { document.querySelector('#result').textContent = JSON.stringify({ error: String(err) }); });",
        ].join('\n'),
      },
      platform: 'browser',
      bundle: true,
      format: 'iife',
      write: false,
    })
    const css = await readFile(join(work, 'src/client/styles.css'), 'utf8')
    await writeFile(target, '<!doctype html><meta charset="utf-8"><style>' + css + '</style><div id="app"></div><pre id="result"></pre><script>' + built.outputFiles[0].text + '</script>', 'utf8')
    const { stdout } = await renderFile(browser!, [
      '--headless', '--disable-gpu', '--disable-background-networking', '--disable-extensions',
      '--no-first-run', '--window-size=1200,900', '--virtual-time-budget=3000',
      '--user-data-dir=' + join(home, 'profile'), '--dump-dom', pathToFileURL(target).href,
    ], { encoding: 'utf8', timeout: 20_000, maxBuffer: 4_000_000, windowsHide: true })
    const raw = stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1]
    expect(raw, 'Chromium should report Home recovery flow results').toBeTruthy()
    const result = JSON.parse(raw!)
    expect(result.error).toBeUndefined()

    expect(result.unknownState.text).toContain('规划请求结果待核对')
    expect(result.unknownState.text).not.toContain('work-raw-id-1')
    expect(result.unknownState.text).not.toContain('ETIMEDOUT')
    expect(result.unknownState.buttons).toEqual(['查看已创建工作', '暂不交接，继续新建'])
    expect(result.unknownState.locked).toBe(true)
    expect(result.unknownState.createdCount).toBe(1)
    expect(result.unknownState.openCalls).toEqual([{ workId: 'work-raw-id-1', options: { kickoff: true } }])
    expect(result.unknownState.notifications).toEqual([])
    expect(result.afterUnknownView).toEqual({
      filters: [{ view: 'work-center', filter: { query: 'work-raw-id-1' } }],
      navigated: ['work-center'],
      openCallsCount: 1,
      createdCount: 1,
    })
    expect(result.afterUnknownDismiss).toEqual({ unlocked: true, worksCount: 1, createdCount: 1, openCallsCount: 1 })

    expect(result.refusedState.text).toContain('工作已创建，规划未发送')
    expect(result.refusedState.text).not.toContain('work-raw-id-2')
    expect(result.refusedState.text).not.toContain('ECONNREFUSED')
    expect(result.refusedState.buttons).toEqual(['重试发送规划请求', '查看已创建工作', '暂不交接，继续新建'])
    expect(result.refusedState.locked).toBe(true)
    expect(result.refusedState.createdCount).toBe(2)
    expect(result.refusedState.lastOpen).toEqual({ workId: 'work-raw-id-2', options: { kickoff: true } })
    expect(result.afterRetryAccepted).toEqual({
      unlocked: true,
      createdCount: 2,
      lastOpen: { workId: 'work-raw-id-2', options: { kickoff: true } },
      notifications: ['工作已创建，主控已受理规划请求。'],
    })

    expect(result.preinvokeText).toContain('工作已创建，规划未发送')
    expect(result.preinvokeText).not.toContain('work-raw-id-3')
    expect(result.preinvokeText).not.toContain('EHOSTUNREACH')
    expect(result.afterContinueNew.createdIds).toEqual(['work-raw-id-1', 'work-raw-id-2', 'work-raw-id-3', 'work-raw-id-4'])
    expect(result.afterContinueNew.lastOpen).toEqual({ workId: 'work-raw-id-4', options: { kickoff: true } })
    expect(result.afterContinueNew.notifications).toEqual(['工作已创建，主控已受理规划请求。', '工作已创建，主控已受理规划请求。'])
    expect(result.afterContinueNew.filters).toEqual([
      { view: 'work-center', filter: { query: 'work-raw-id-1' } },
      { view: 'work-center', filter: { query: 'work-raw-id-2' } },
    ])
    expect(result.afterContinueNew.navigated).toEqual(['work-center', 'work-center'])

    expect(result.acceptedNavState.text).toContain('规划请求已受理，主控页面未打开')
    expect(result.acceptedNavState.text).not.toContain('work-raw-id-5')
    expect(result.acceptedNavState.text).not.toContain('E_PANEL_MOUNT')
    expect(result.acceptedNavState.buttons).toEqual(['查看已创建工作', '继续新建'])
    expect(result.acceptedNavState.locked).toBe(true)
    expect(result.acceptedNavState.createdCount).toBe(5)
    expect(result.acceptedNavState.openCallsCount).toBe(6)
    expect(result.acceptedNavState.lastOpen).toEqual({ workId: 'work-raw-id-5', options: { kickoff: true } })
    expect(result.acceptedNavState.notificationsCount).toBe(2)
    expect(result.afterAcceptedNavView).toEqual({
      lastFilter: { view: 'work-center', filter: { query: 'work-raw-id-5' } },
      navigatedCount: 3,
      openCallsCount: 6,
      createdCount: 5,
    })
    expect(result.afterAcceptedNavDismiss).toEqual({ unlocked: true, createdCount: 5, openCallsCount: 6 })
    expect(result.afterNotifyThrow).toEqual({
      hasAlert: false,
      unlocked: true,
      createdCount: 6,
      openCallsCount: 7,
      lastOpen: { workId: 'work-raw-id-6', options: { kickoff: true } },
    })
  } finally {
    await rm(home, { recursive: true, force: true, maxRetries: 3 })
  }
}, 25_000)