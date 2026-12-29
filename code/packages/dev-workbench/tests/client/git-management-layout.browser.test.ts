import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, relative, isAbsolute } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { build } from 'esbuild'
import { expect, it } from 'vitest'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const browser = process.env.DSH_LAYOUT_BROWSER || (process.platform === 'win32' ? join(process.env['ProgramFiles(x86)'] ?? 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe') : '/usr/bin/chromium')
it.skipIf(!existsSync(browser))('keeps Git diagnostics compact and proxy values readable at desktop and narrow widths', async () => {
  const scratch = join(root, '..', 'tmp', 'git-management-layout-20261229', 'scratch')
  await mkdir(scratch, { recursive: true })
  const home = await mkdtemp(join(scratch, 'fixture-'))
  try {
    const bundle = await build({ stdin: { loader: 'jsx', resolveDir: join(root, 'packages/dev-workbench'), contents: `
      import React from 'react'; import {createRoot} from 'react-dom/client'; import {GitEnvironment} from './src/client/modules/GitEnvironment.tsx';
      const tool = {installed:true,version:'git version 2.52.0',path:'C:/Program Files/Fixture/bin/git.exe',error:''};
      const proxy = 'http://127.0.0.1:7897'; const bypass = ['localhost','127.*','192.168.*',...Array.from({length:16},(_,i)=>'172.'+(16+i)+'.*'),'<local>'].join(';');
      const snap = {checkedAt:'2026-12-29T13:00:00Z',durationMs:300,platform:'win32',git:tool,gh:{...tool,version:'gh version 2.104.0',path:'C:/Fixture/gh.exe'},systemProxy:{supported:true,enabled:true,server:'127.0.0.1:7897',bypass,error:''},gitProxy:{effective:proxy,source:'http.proxy',sources:[{key:'http.proxy',value:proxy,origin:'fixture-config',selected:true}],noProxy:'',error:''},login:{installed:true,loggedIn:true,accounts:[{host:'github.com',account:'fixture',protocol:'https',scopes:['repo','read:org'],tokenMasked:'****',active:true}],error:''},mismatch:false,proxyCommand:''};
      let reads=0; const repositories=Array.from({length:7},(_,i)=>({nameWithOwner:'fixture/repo-'+i,owner:'fixture',isPrivate:false,defaultBranch:'main',updatedAt:snap.checkedAt}));
      const ok=value=>Promise.resolve({ok:true,value}); const store={api:{gitEnvCheck:()=>ok(snap),gitEnvRepositories:()=>{reads++;return ok({loggedIn:true,repositories,error:''})}}};
      const host=document.querySelector('main');createRoot(host.querySelector('.twb-shell')).render(<GitEnvironment store={store}/>);
      const wait=ms=>new Promise(r=>setTimeout(r,ms));
      async function run(){for(let i=0;i<60&&host.querySelectorAll('table').length!==4;i++)await wait(35);const tables=[...host.querySelectorAll('table')];if(tables.length!==4)throw new Error('missing diagnostics tables: '+tables.length);const results=[];
       for(const width of [1200,960,768,360]){host.style.width=width+'px';await wait(50);const wraps=tables.map(t=>t.parentElement);const gaps=tables.map((t,i)=>Math.round(wraps[i].clientHeight-t.getBoundingClientRect().height));const cells=[...tables[1].querySelectorAll('tbody td:nth-child(3) code')];const lineCounts=cells.map(e=>{const r=document.createRange();r.selectNodeContents(e);return r.getClientRects().length});results.push({width,gaps,lineCounts,pageOverflow:host.scrollWidth-host.clientWidth,proxyScroll:wraps[1].scrollWidth-wraps[1].clientWidth,proxyValue:cells[1].textContent,bypassVisible:tables[1].textContent.includes(bypass),rows:tables[3].querySelectorAll('tbody tr').length})}
       document.querySelector('#result').textContent=JSON.stringify({results,reads})}
      run().catch(e=>document.querySelector('#result').textContent=JSON.stringify({error:String(e)}))
    ` }, bundle: true, platform: 'browser', format: 'iife', write: false })
    const css = await readFile(join(root, 'packages/dev-workbench/src/client/styles.css'), 'utf8')
    const html = join(home, 'fixture.html')
    await writeFile(html, '<!doctype html><meta charset="utf-8"><style>'+css+'\nbody{margin:0}.twb-page{padding:0;height:900px}</style><main class="twb twb-page"><div class="twb-shell"></div></main><pre id="result"></pre><script>'+bundle.outputFiles[0].text+'</script>', 'utf8')
    const { stdout } = await promisify(execFile)(browser, ['--headless','--disable-gpu','--disable-logging','--disable-extensions','--disable-background-networking','--virtual-time-budget=6000','--window-size=1400,1000','--user-data-dir='+join(home,'profile'),'--dump-dom',pathToFileURL(html).href], {encoding:'utf8',timeout:30000,maxBuffer:4_000_000,windowsHide:true})
    const raw = stdout.match(/<pre id="result">(.*?)<\/pre>/)?.[1]; expect(raw).toBeTruthy()
    const result = JSON.parse(raw!); expect(result.error, raw!).toBeUndefined(); expect(result.reads).toBe(1); expect(result.results).toHaveLength(4)
    for (const r of result.results) {
      expect(r.gaps[0], JSON.stringify(r)).toBeLessThanOrEqual(2)
      expect(r.gaps[2], JSON.stringify(r)).toBeLessThanOrEqual(2)
      expect(r.lineCounts, JSON.stringify(r)).toEqual([1,1])
      expect(r.pageOverflow, JSON.stringify(r)).toBeLessThanOrEqual(1)
      expect(r.proxyValue).toBe('http://127.0.0.1:7897'); expect(r.bypassVisible).toBe(true); expect(r.rows).toBe(7)
      if (r.width===360) expect(r.proxyScroll).toBeGreaterThan(0)
      else expect(r.proxyScroll, JSON.stringify(r)).toBeLessThanOrEqual(1)
    }
  } finally {
    const r = relative(resolve(scratch), resolve(home)); if (r && !r.startsWith('..') && !isAbsolute(r)) await rm(home, {recursive:true,force:true,maxRetries:12,retryDelay:200})
  }
}, 40_000)
