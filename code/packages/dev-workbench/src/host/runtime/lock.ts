import { open, readFile, rm, stat } from 'node:fs/promises'
import { RuntimeInstallError } from './errors.ts'

export interface RuntimeLockOptions {
  signal?: AbortSignal
  waitMs?: number
  staleMs?: number
  now?: () => number
}

interface LockRecord {
  pid: number
  startedAt: string
}

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

function alive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

async function stale(path: string, staleMs: number, now: () => number): Promise<boolean> {
  try {
    const info = await stat(path)
    if (now() - info.mtimeMs > staleMs) return true
    const record = JSON.parse(await readFile(path, 'utf8')) as LockRecord
    return !alive(record.pid)
  } catch {
    // 读不到内容时按「可能是别人刚创建」处理，等下一轮再看；文件消失则视为已释放。
    return false
  }
}

/** 跨进程安装锁：同一时间只允许一个 Runtime 安装流程，崩溃遗留锁按 PID/时间判定失效。 */
export async function acquireRuntimeLock(path: string, options: RuntimeLockOptions = {}): Promise<() => Promise<void>> {
  const waitMs = options.waitMs ?? 60_000
  const staleMs = options.staleMs ?? 15 * 60_000
  const now = options.now ?? Date.now
  const deadline = now() + waitMs
  while (true) {
    if (options.signal?.aborted) throw new RuntimeInstallError('RUNTIME_CANCELLED', 'Runtime 安装已取消', { lock: path })
    try {
      const handle = await open(path, 'wx')
      try {
        const record: LockRecord = { pid: process.pid, startedAt: new Date(now()).toISOString() }
        await handle.writeFile(`${JSON.stringify(record)}\n`, 'utf8')
      } finally {
        await handle.close()
      }
      return async () => { await rm(path, { force: true }) }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      if (await stale(path, staleMs, now)) {
        await rm(path, { force: true })
        continue
      }
      if (now() >= deadline) throw new RuntimeInstallError('RUNTIME_LOCKED', '另一个 Workbench 进程正在准备 Python Runtime，请稍后重试。', { lock: path })
      await sleep(250)
    }
  }
}
