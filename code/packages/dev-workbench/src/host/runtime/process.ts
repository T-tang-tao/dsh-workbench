import { spawn } from 'node:child_process'
import { RuntimeInstallError } from './errors.ts'

export interface RunProcessOptions {
  cwd?: string
  env?: NodeJS.ProcessEnv
  signal?: AbortSignal
  timeoutMs?: number
  maxStdout?: number
  maxStderr?: number
  onLog?: (line: string) => void
}

export interface RunProcessResult {
  code: number | null
  signal: NodeJS.Signals | null
  stdout: string
  stderr: string
  truncated: boolean
}

/** 受管子进程：有界输出、超时与取消都统一收口，避免安装日志无界增长。 */
export function runProcess(command: string, args: string[], options: RunProcessOptions = {}): Promise<RunProcessResult> {
  const maxStdout = options.maxStdout ?? 8 * 1024 * 1024
  const maxStderr = options.maxStderr ?? 2 * 1024 * 1024
  return new Promise((resolve, reject) => {
    let settled = false
    let timedOut = false
    let aborted = false
    let truncated = false
    let stdout = ''
    let stderr = ''
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const append = (chunk: Buffer, target: 'stdout' | 'stderr'): void => {
      const text = chunk.toString('utf8')
      if (target === 'stdout') {
        if (stdout.length + text.length > maxStdout) { truncated = true; return }
        stdout += text
      } else {
        if (stderr.length + text.length > maxStderr) { truncated = true; return }
        stderr += text
        for (const line of text.split(/\r?\n/)) if (line.trim()) options.onLog?.(line.trim())
      }
    }
    child.stdout?.on('data', (chunk: Buffer) => append(chunk, 'stdout'))
    child.stderr?.on('data', (chunk: Buffer) => append(chunk, 'stderr'))
    const finish = (result: RunProcessResult): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
      resolve(result)
    }
    const fail = (error: Error): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
      reject(error)
    }
    const onAbort = (): void => {
      aborted = true
      child.kill('SIGTERM')
      setTimeout(() => child.kill('SIGKILL'), 1500).unref()
    }
    const timer = options.timeoutMs
      ? setTimeout(() => {
          timedOut = true
          child.kill('SIGTERM')
          setTimeout(() => child.kill('SIGKILL'), 1500).unref()
        }, options.timeoutMs)
      : undefined
    timer?.unref()
    if (options.signal?.aborted) onAbort()
    else options.signal?.addEventListener('abort', onAbort, { once: true })
    child.on('error', error => fail(new RuntimeInstallError('RUNTIME_PROCESS_FAILED', `无法启动 ${command}：${error.message}`, { command })))
    child.on('close', code => {
      if (timedOut) {
        fail(new RuntimeInstallError('RUNTIME_PROCESS_TIMEOUT', `${command} 执行超时（${options.timeoutMs}ms）`, { command }))
        return
      }
      if (aborted) {
        fail(new RuntimeInstallError('RUNTIME_CANCELLED', `${command} 已取消`, { command }))
        return
      }
      finish({ code, signal: null, stdout, stderr, truncated })
    })
  })
}
