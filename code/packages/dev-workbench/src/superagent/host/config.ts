export interface SuperagentConfig {
  artifactsSubdir: string
  maxConcurrentWorkers: number
  defaultTimeoutMinutes: number
  maxAttempts: number
  permissionCeiling: 'read-only' | 'workspace-write' | 'danger-full-access'
  allowDangerFullAccess: boolean
  /** Opt-in bounded tools; Windows workspace-write alone does not isolate reads. */
  strictNativeToolScope: boolean
  promptMaxBytes: number
  /** 等待 Runtime 给出停止确认的上限；超时进入 quarantine。 */
  stopTimeoutMs: number
  /** 停止观察轮询间隔。 */
  stopPollMs: number
  /** 平台声明 Agent Session 与 Host 进程同生命周期时，旧 epoch 的 absent 才可判为已停止。 */
  sessionsProcessScoped: boolean
}

/** Normalize a project timeout into the only range the host accepts. */
export function effectiveTimeoutMinutes(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 1440) return value
  return Number.isInteger(fallback) && fallback >= 1 && fallback <= 1440 ? fallback : 120
}

export const DEFAULT_CONFIG: SuperagentConfig = {
  artifactsSubdir: '.dev-workbench/superagent',
  maxConcurrentWorkers: 1,
  defaultTimeoutMinutes: 120,
  maxAttempts: 3,
  permissionCeiling: 'workspace-write',
  allowDangerFullAccess: false,
  strictNativeToolScope: false,
  promptMaxBytes: 65536,
  stopTimeoutMs: 15_000,
  stopPollMs: 250,
  sessionsProcessScoped: false,
}
