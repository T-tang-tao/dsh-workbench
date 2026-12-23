import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { RuntimeInstallError } from './errors.ts'

export interface DownloadOptions {
  signal?: AbortSignal
  timeoutMs?: number
  retries?: number
  onProgress?: (received: number, total?: number) => void
  fetchImpl?: typeof fetch
}

/** 网络代理使用 Node 24+ 的标准环境变量支持；只在用户已配置代理时启用。 */
export function enableEnvironmentProxy(): void {
  const env = process.env
  if ((env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy) && !env.NODE_USE_ENV_PROXY) {
    env.NODE_USE_ENV_PROXY = '1'
  }
}

export function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(path)
    stream.on('data', chunk => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

export function fetchText(url: string, options: DownloadOptions = {}): Promise<string> {
  return withRetry(url, options, async signal => {
    const response = await (options.fetchImpl ?? fetch)(url, { signal, redirect: 'follow' })
    if (!response.ok) throw new RuntimeInstallError('RUNTIME_DOWNLOAD_FAILED', `下载返回 HTTP ${response.status}`, { url, status: response.status })
    return response.text()
  })
}

export async function downloadFile(url: string, destination: string, options: DownloadOptions = {}): Promise<void> {
  await mkdir(dirname(destination), { recursive: true })
  await withRetry(url, options, async signal => {
    const response = await (options.fetchImpl ?? fetch)(url, { signal, redirect: 'follow' })
    if (!response.ok) throw new RuntimeInstallError('RUNTIME_DOWNLOAD_FAILED', `下载返回 HTTP ${response.status}`, { url, status: response.status })
    const total = Number(response.headers.get('content-length')) || undefined
    let received = 0
    options.onProgress?.(0, total)
    const counter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        received += chunk.length
        options.onProgress?.(received, total)
        callback(null, chunk)
      },
    })
    // A host crash cannot leave an incomplete download at the cache path used by the provisioner.
    const partial = `${destination}.part-${randomUUID()}`
    try {
      await pipeline(Readable.fromWeb(response.body as never), counter, createWriteStream(partial, { flags: 'wx' }))
      if (total && received !== total) {
        throw new RuntimeInstallError('RUNTIME_DOWNLOAD_INCOMPLETE', `下载不完整：期望 ${total} 字节，实际 ${received} 字节`, { url, total, received })
      }
      await rename(partial, destination)
    } catch (error) {
      if (error instanceof RuntimeInstallError) throw error
      throw new RuntimeInstallError('RUNTIME_DOWNLOAD_FAILED', `下载 Python Runtime 失败：${messageOf(error)}`, { url })
    } finally {
      await rm(partial, { force: true })
    }
  })
}

async function withRetry<T>(url: string, options: DownloadOptions, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  enableEnvironmentProxy()
  const retries = options.retries ?? 4
  let lastError: unknown
  for (let attempt = 1; attempt <= retries; attempt++) {
    if (options.signal?.aborted) throw new RuntimeInstallError('RUNTIME_CANCELLED', 'Runtime 下载已取消', { url })
    const controller = new AbortController()
    const relay = (): void => controller.abort(options.signal?.reason)
    options.signal?.addEventListener('abort', relay, { once: true })
    // 单次尝试限时 2 分钟：慢网会失败后重试，而不是一次连接挂满整个安装窗口。
    const timer = setTimeout(() => controller.abort(new Error('download timeout')), options.timeoutMs ?? 120_000)
    timer.unref()
    try {
      return await run(controller.signal)
    } catch (error) {
      lastError = error
      if (options.signal?.aborted) throw new RuntimeInstallError('RUNTIME_CANCELLED', 'Runtime 下载已取消', { url })
      if (attempt < retries) await new Promise(resolve => setTimeout(resolve, Math.min(10_000, attempt * 2000)))
    } finally {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', relay)
    }
  }
  throw lastError instanceof RuntimeInstallError
    ? lastError
    : new RuntimeInstallError('RUNTIME_DOWNLOAD_FAILED', `下载 Python Runtime 失败：${messageOf(lastError)}`, { url })
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
