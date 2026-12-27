import { AsyncLocalStorage } from 'node:async_hooks'
import type { RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'

/**
 * 调用身份来自三个互不重叠的来源，判定顺序固定：
 *
 * 1. `ctx.invocation`：真实的 Typert Remote 调用。`invocation.peer.principal` 由 Host 代码
 *    在建立 Peer 时固定，线上字段改不了它 —— 这是唯一不可伪造的 Remote 身份。
 * 2. 工具桥标记：注册的 Agent Tool 在进程内直接调服务方法，没有 invocation，但调用栈上有
 *    发起者会话与「可信工具桥」标记。
 * 3. 都没有：Host 内部代码（初始化、恢复、后台任务），视为受信任的进程内调用。
 *
 * 任何「有会话标识但不是工具桥、也不是人类 Remote」的调用都必须拒绝：Agent 只能走工具面。
 */
const storage = new AsyncLocalStorage<string>()
const toolBridge = new AsyncLocalStorage<boolean>()
const scopedTool = new AsyncLocalStorage<import('../shared/ports.ts').WorkbenchToolScope>()

/** Tool-only immutable grant bound by the registered bridge, not from parameters. */
export function withWorkbenchToolScope<T>(scope: import('../shared/ports.ts').WorkbenchToolScope, run: () => T): T { return scopedTool.run(scope, run) }
export function currentWorkbenchToolScope(): import('../shared/ports.ts').WorkbenchToolScope | undefined { return scopedTool.getStore() }

/** Principal 由 Host 建立 Peer 时固定；这里只读 `kind` 与会话标识，不做任何推断。 */
interface RemotePrincipal { readonly kind?: string; readonly sessionId?: string }

function principalOfInvocation(invocation: RemoteInvocation | undefined): RemotePrincipal | undefined {
  return invocation?.peer?.principal as unknown as RemotePrincipal | undefined
}

/** Agent 直连 Remote 的会话标识：只有 principal.kind === 'agent' 才算。 */
export function agentSessionOf(invocation: RemoteInvocation | undefined): string | undefined {
  const principal = principalOfInvocation(invocation)
  if (principal?.kind !== 'agent') return undefined
  return typeof principal.sessionId === 'string' && principal.sessionId ? principal.sessionId : 'unknown-agent'
}

export function withCallerSession<T>(sessionId: string | undefined, run: () => T): T {
  if (!sessionId) return run()
  return storage.run(sessionId, () => toolBridge.run(true, run))
}

/**
 * 测试与本地适配层用：模拟一个 Agent 直连 Remote 的调用栈。
 * 真实分发路径不经过这里 —— 它读 `ctx.invocation`，见 {@link assertAgentRemoteCall}。
 */
export function withRemoteCaller<T>(sessionId: string, run: () => T): T {
  return storage.run(sessionId, run)
}

export function callerSessionId(): string | undefined {
  return storage.getStore()
}

/** 服务方法内部拿调用方会话：优先真实 Remote 的 principal，其次工具桥。 */
export function callerSessionOf(ctx: { invocation?: RemoteInvocation } | undefined): string | undefined {
  return agentSessionOf(ctx?.invocation) ?? storage.getStore()
}

/**
 * Workbench Remote 与 SuperAgent Remote 采用同一条边界规则：Agent 只能通过注册的工具面
 * 执行操作，不得绕过工具策略直接调用 Remote；人类/UI 的 Remote 调用与 Host 内部调用放行。
 * @param operation - Remote 端点名，用于拒绝信息。
 * @param ctx - 传入 `this.ctx`：有 `invocation` 说明是真实 Remote 调用。
 */
export function assertAgentRemoteCall(operation: string, ctx?: { invocation?: RemoteInvocation }): void {
  const agentSession = agentSessionOf(ctx?.invocation)
  if (agentSession) throw new Error(`Agent Session ${agentSession} 不得直接调用 Work Remote ${operation}`)
  if (ctx?.invocation) return
  const sessionId = storage.getStore()
  if (!sessionId) return
  if (toolBridge.getStore() === true) return
  throw new Error(`Agent Session ${sessionId} 不得直接调用 Work Remote ${operation}`)
}
