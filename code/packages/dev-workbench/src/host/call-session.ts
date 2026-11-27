import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * 工具调用在发起者会话里执行，服务方法拿不到那次调用的上下文。
 * 这里把调用方会话带到调用栈上，让需要记归属的宿主服务（例如任务账）能如实落盘。
 */
const storage = new AsyncLocalStorage<string>()
/** 标记当前调用来自已注册的工具桥（可信），而不是 Agent 直接打在 Remote 上。 */
const toolBridge = new AsyncLocalStorage<boolean>()

export function withCallerSession<T>(sessionId: string | undefined, run: () => T): T {
  if (!sessionId) return run()
  return storage.run(sessionId, () => toolBridge.run(true, run))
}

/** 框架在 Remote 分发时把调用方会话放到栈上；这条路径不带工具桥标记。 */
export function withRemoteCaller<T>(sessionId: string, run: () => T): T {
  return storage.run(sessionId, run)
}

export function callerSessionId(): string | undefined {
  return storage.getStore()
}

/**
 * Workbench Remote 与 SuperAgent Remote 采用同一条边界规则：Agent Session
 * 只能通过注册的工具面执行操作，不得绕过工具策略直接调用 Remote。
 * 人类/UI 调用没有调用方会话，保持放行。
 */
export function assertAgentRemoteCall(operation: string): void {
  const sessionId = storage.getStore()
  if (!sessionId || toolBridge.getStore() === true) return
  throw new Error(`Agent Session ${sessionId} 不得直接调用 Work Remote ${operation}`)
}
