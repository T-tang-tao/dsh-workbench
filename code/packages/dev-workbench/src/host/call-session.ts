import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * 工具调用在发起者会话里执行，服务方法拿不到那次调用的上下文。
 * 这里把调用方会话带到调用栈上，让需要记归属的宿主服务（例如任务账）能如实落盘。
 */
const storage = new AsyncLocalStorage<string>()

export function withCallerSession<T>(sessionId: string | undefined, run: () => T): T {
  return sessionId ? storage.run(sessionId, run) : run()
}

export function callerSessionId(): string | undefined {
  return storage.getStore()
}
