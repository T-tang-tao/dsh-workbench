import { spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const browser = process.env.DSH_INSTALL_SMOKE_BROWSER || process.env.DSH_LAYOUT_BROWSER || (process.platform === 'win32'
  ? join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe') : '/usr/bin/chromium')

async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return
  const exiting=new Promise<void>(resolve => child.once('exit',()=>resolve()))
  if (process.platform === 'win32') spawnSync('taskkill',['/PID',String(child.pid),'/T','/F'],{stdio:'ignore',windowsHide:true})
  else if (child.pid) process.kill(-child.pid,'SIGTERM')
  await exiting
}

it.skipIf(!existsSync(browser))('authenticates a fresh headless browser to the current local host and obtains a fresh Remote receipt, not a prior ready',async()=>{
  const { probeRuntimeInBrowser }=await import('../../../../tools/install-runtime-probe.mjs')
  const work=mkdtempSync(join(tmpdir(),'wb-live-runtime-probe-')), executable=join(work,'existing-python')
  writeFileSync(executable,'fixture interpreter, reused without modification')
  const requests:{auth:boolean,path:string}[]=[]
  const server=createServer((req,res)=>{
    const authorized=req.headers.cookie?.split(';').some(item=>item.trim()==='smoke=fixture')??false
    requests.push({auth:authorized,path:req.url??''})
    if(!authorized){res.writeHead(401).end();return}
    res.setHeader('Content-Type','text/html; charset=utf-8')
    res.end('<!doctype html><meta charset="utf-8"><main class="twb"><header class="twb-header"></header></main><script>'+
      'let reads=0;const status={state:"ready",phase:"idle",managed:true,version:"1.0.0",executable:'+JSON.stringify(executable)+'};'+
      'document.querySelector(".twb-header").__reactFiber$fixture={memoizedProps:{store:{api:{runtimeStatus:async()=>({ok:true,value:{...status,lastCheckedAt:++reads===1?"2020-01-01T00:00:00Z":new Date().toISOString()}})}}}};</script>')
  })
  try {
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
    const address=server.address()
    if (!address || typeof address==='string') throw Error('fixture listener missing')
    const boot={version:'1.0.0',bootStartedAt:Date.now()}
    const result=await probeRuntimeInBrowser({work,url:'http://127.0.0.1:'+address.port+'/',cookie:'smoke=fixture',boot,timeout:15000,
      hostAlive:()=>server.listening,stop,log:()=>{}})
    expect(result.executable).toBe(executable)
    expect(Date.parse(result.lastCheckedAt)).toBeGreaterThanOrEqual(boot.bootStartedAt)
    expect(requests.some(r=>r.auth && r.path==='/')).toBe(true)
  } finally {
    await new Promise<void>(resolve=>server.close(()=>resolve()))
    rmSync(work,{recursive:true,force:true,maxRetries:6,retryDelay:100})
  }
},30000)