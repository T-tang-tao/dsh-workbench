export interface SuperagentConfig {
  artifactsSubdir: string
  maxConcurrentWorkers: number
  defaultTimeoutMinutes: number
  maxAttempts: number
  permissionCeiling: 'read-only' | 'workspace-write' | 'danger-full-access'
  allowDangerFullAccess: boolean
  promptMaxBytes: number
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
  promptMaxBytes: 65536,
}
