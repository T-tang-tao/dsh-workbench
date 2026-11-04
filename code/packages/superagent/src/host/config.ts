export interface SuperagentConfig {
  artifactsSubdir: string
  maxConcurrentWorkers: number
  defaultTimeoutMinutes: number
  maxAttempts: number
  permissionCeiling: 'read-only' | 'workspace-write' | 'danger-full-access'
  allowDangerFullAccess: boolean
  promptMaxBytes: number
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
