import { AsyncLocalStorage } from 'node:async_hooks'

const storage = new AsyncLocalStorage<string | undefined>()

export function withCallerSession<T>(sessionId: string | undefined, run: () => T): T {
  return storage.run(sessionId, run)
}

export function callerSessionId(): string | undefined {
  return storage.getStore()
}
