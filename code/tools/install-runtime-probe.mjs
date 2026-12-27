import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { assertRuntimeReceipt } from './install-cycle.mjs'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const alive = child => child.exitCode === null && child.signalCode === null

/** Poll the new Host's actual Remote result, never its shared on-disk Runtime state. */
export async function waitForCurrentRuntime({ readStatus, boot, isAlive, timeout, log = () => {}, interval = 1000 }) {
  const deadline = Date.now() + timeout
  let last = ''
  while (Date.now() < deadline) {
    if (!isAlive()) throw new Error('当前宿主 Runtime 探测期间临时宿主已退出')
    const status = await readStatus()
    if (!isAlive()) throw new Error('当前宿主 Runtime 回执返回时临时宿主已退出')
    if (status) {
      const phase = [status.state, status.phase, status.version].join('/')
      if (phase !== last) { log('当前宿主 Runtime ' + phase); last = phase }
      if (status.state === 'failed') throw new Error('当前宿主 Runtime 准备失败 [' + (status.errorCode || '?') + '] ' + (status.error || ''))
      if (status.state === 'ready') {
        // An old ready or fallback is not success. Keep waiting for a genuinely current receipt.
        try { return assertRuntimeReceipt(status, boot) }
        catch { if (status.warning) throw new Error('当前宿主 Runtime 使用旧环境回退：' + status.warning) }
      }
    }
    await sleep(Math.min(interval, Math.max(0, deadline - Date.now())))
  }
  throw new Error('等待当前宿主 Runtime 就绪回执超时（' + timeout + 'ms）')
}

export function runtimeProbeBrowser() {
  const configured = process.env.DSH_INSTALL_SMOKE_BROWSER || process.env.DSH_LAYOUT_BROWSER
  const path = configured || (process.platform === 'win32'
    ? join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe')
    : '/usr/bin/chromium')
  if (!existsSync(path)) throw new Error('安装验收需要可用的 Chromium；请设置 DSH_INSTALL_SMOKE_BROWSER')
  return path
}

async function connectDebugger(port, child) {
  const pages = await fetch('http://127.0.0.1:' + port + '/json/list', { signal: AbortSignal.timeout(5000) }).then(r => r.json())
  const page = pages.find(item => item.type === 'page')
  if (!page?.webSocketDebuggerUrl || !page.webSocketDebuggerUrl.startsWith('ws://127.0.0.1:' + port + '/')) {
    throw new Error('未找到隔离浏览器调试页')
  }
  const socket = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('隔离浏览器调试连接超时')), 10000)
    socket.addEventListener('open', () => { clearTimeout(timer); resolve() }, { once: true })
    socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('隔离浏览器调试连接失败')) }, { once: true })
  })
  let id = 0
  const pending = new Map()
  socket.addEventListener('message', event => {
    const data = JSON.parse(event.data)
    const entry = pending.get(data.id)
    if (!entry) return
    pending.delete(data.id)
    clearTimeout(entry.timer)
    if (data.error) entry.reject(new Error(data.error.message))
    else entry.resolve(data.result)
  })
  socket.addEventListener('close', () => {
    for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(new Error('隔离浏览器调试连接已关闭')) }
    pending.clear()
  })
  return {
    call(method, params = {}) {
      if (!alive(child) || socket.readyState !== WebSocket.OPEN) throw new Error('隔离浏览器未运行')
      return new Promise((resolve, reject) => {
        const requestId = ++id
        const timer = setTimeout(() => { pending.delete(requestId); reject(new Error('浏览器请求超时：' + method)) }, 15000)
        pending.set(requestId, { resolve, reject, timer })
        socket.send(JSON.stringify({ id: requestId, method, params }))
      })
    },
    close: () => socket.close(),
  }
}

// A fresh browser talks to this boot's local authenticated UI. The old supported
// package may not emit a per-process file marker; its real Workbench Remote does
// expose runtimeStatus(), including this process's lastCheckedAt.
const runtimeExpression = `(async () => {
  const nodes = [...document.querySelectorAll('.twb-header, main.twb, .twb-runtime-setup')];
  for (const node of nodes) {
    let fiber = node[Object.keys(node).find(key => key.startsWith('__reactFiber$'))];
    while (fiber) {
      const store = fiber.memoizedProps?.store;
      if (store?.api && typeof store.api.runtimeStatus === 'function') {
        const reply = await store.api.runtimeStatus();
        return reply?.ok ? { status: reply.value } : { unavailable: reply?.error?.message || 'Remote unavailable' };
      }
      fiber = fiber.return;
    }
  }
  if (!nodes.length) {
    const button = [...document.querySelectorAll('button')].find(b =>
      ['开发工作台', 'Development Workbench', 'Dev Workbench'].includes(b.getAttribute('aria-label') || b.getAttribute('title') || b.textContent.trim())
        && !b.disabled && b.getBoundingClientRect().width > 0);
    if (button && !window.__workbenchSmokeOpened) { window.__workbenchSmokeOpened = true; button.click(); }
  }
  return { unavailable: 'Workbench Remote not mounted yet' };
})()`

export async function probeRuntimeInBrowser({ work, url, cookie, boot, timeout, hostAlive, stop, log }) {
  const target = new URL(url)
  if (target.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(target.hostname)) throw new Error('Runtime 探测只允许临时本地宿主')
  const eq = cookie.indexOf('=')
  if (eq < 1) throw new Error('无效的临时 Web 登录回执')
  const directory = join(work, 'runtime-browser')
  await mkdir(directory, { recursive: true })
  const profile = await mkdtemp(join(directory, 'boot-'))
  const child = spawn(runtimeProbeBrowser(), [
    '--headless', '--disable-gpu', '--disable-background-networking', '--disable-extensions', '--no-first-run',
    '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank',
  ], { cwd: work, windowsHide: true, detached: process.platform !== 'win32', stdio: 'ignore' })
  let launchError, cdp
  child.on('error', error => { launchError = error })
  try {
    const deadline = Date.now() + 60000
    let port
    while (Date.now() < deadline) {
      if (launchError) throw launchError
      if (!alive(child) || !hostAlive()) throw new Error('隔离 Runtime 浏览器或临时宿主提前退出')
      const value = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')
      const candidate = Number(value.split(/\r?\n/)[0])
      if (Number.isInteger(candidate) && candidate > 0 && candidate <= 65535) { port = candidate; break }
      await sleep(100)
    }
    if (!port) throw new Error('隔离 Runtime 浏览器调试端口未就绪')
    cdp = await connectDebugger(port, child)
    const auth = await cdp.call('Network.setCookie', { name: cookie.slice(0, eq), value: cookie.slice(eq + 1), url: target.href, httpOnly: true })
    if (!auth.success) throw new Error('隔离 Runtime 浏览器认证失败')
    await cdp.call('Page.navigate', { url: target.href })
    return await waitForCurrentRuntime({
      boot, timeout, log, isAlive: () => alive(child) && hostAlive(),
      async readStatus() {
        try {
          const result = await cdp.call('Runtime.evaluate', { expression: runtimeExpression, awaitPromise: true, returnByValue: true })
          return result.exceptionDetails ? undefined : result.result?.value?.status
        } catch (error) {
          if (!alive(child) || !hostAlive()) throw error
          // Navigation may replace the JavaScript context. Retry within the bounded boot probe.
          return undefined
        }
      },
    })
  } finally {
    cdp?.close()
    await stop(child)
  }
}